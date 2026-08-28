/**
 * Durable evidence for every real verification.
 *
 * Append-only JSONL. Track 3 counts real usage, so a metric that cannot be
 * traced back to a line in this file is a metric we do not report.
 *
 * Two rules, both enforced by tests:
 *   1. Only fields that genuinely exist are written. Nothing is invented.
 *   2. Nothing secret is ever written. Redaction runs on every record, so a
 *      key that leaks into a payload upstream still cannot reach disk.
 */
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";

export type EvidenceStatus = "success" | "provider_failed" | "rejected";

export interface EvidenceRecord {
  timestamp: string;
  intent: string;
  status: EvidenceStatus;
  /** Correlates every provider call in one verification run. */
  run_id: string;
  miner?: string;
  miner_id?: string;
  request_id?: string;
  signal_hash?: string;
  /** x402 authorization nonce — public, and how a settlement is matched later. */
  payment_reference?: string;
  latency_ms?: number;
  cost_usd?: number;
  input?: unknown;
  response?: unknown;
  error_code?: string;
  error_message?: string;
  /** Set on fixtures so test data can never be mistaken for a real run. */
  fixture?: true;
}

/** Key names whose values are replaced wholesale, at any depth. */
const SECRET_KEYS = /(private_?key|secret|seed|mnemonic|passphrase|api_?key|authorization|password|token|credential)/i;
/** Value shapes that look like key material regardless of their key name. */
const SECRET_VALUES: RegExp[] = [
  /^0x[0-9a-fA-F]{64}$/,               // 32-byte hex — a private key
  /\b[a-z]+(?:\s+[a-z]+){11,23}\b/i,   // 12-24 word mnemonic
];

export const REDACTED = "[REDACTED]";

/** Deep-redact secrets. Applied to every record before it is written. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 12) return value;
  if (typeof value === "string") {
    return SECRET_VALUES.some(re => re.test(value)) ? REDACTED : value;
  }
  if (Array.isArray(value)) return value.map(v => redact(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.test(k) ? REDACTED : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

export function serialize(record: EvidenceRecord): string {
  return JSON.stringify(redact(record));
}

export class EvidenceLog {
  constructor(private readonly path: string) {}

  async append(record: EvidenceRecord): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    await appendFile(this.path, serialize(record) + "\n", "utf8");
  }

  /** Read every record back. Malformed lines are skipped, not fatal. */
  async readAll(): Promise<EvidenceRecord[]> {
    let text: string;
    try {
      text = await readFile(this.path, "utf8");
    } catch {
      return [];
    }
    return text.split("\n").filter(l => l.trim() !== "").flatMap(line => {
      try { return [JSON.parse(line) as EvidenceRecord]; } catch { return []; }
    });
  }

  /** Counts over real runs only — fixtures are excluded by construction. */
  async summary(): Promise<{ total: number; success: number; provider_failed: number; rejected: number }> {
    const real = (await this.readAll()).filter(r => r.fixture !== true);
    return {
      total: real.length,
      success: real.filter(r => r.status === "success").length,
      provider_failed: real.filter(r => r.status === "provider_failed").length,
      rejected: real.filter(r => r.status === "rejected").length,
    };
  }
}
