/**
 * Field Integrity Sentinel — verification orchestrator.
 *
 * Sequence, and the separation that matters:
 *
 *   observation -> client (intelligence) -> normalize -> decision engine (verdict) -> evidence
 *
 * The Telegraph client returns intelligence. It never returns ALLOW. The
 * decision engine is the sole authority on the operational state, so a change
 * to protocol plumbing can never quietly change a verdict.
 *
 * A provider that fails is carried through as an UNUSABLE signal rather than
 * dropped. It stays visible in the assessment, and because it is unusable it
 * counts toward INSUFFICIENT_EVIDENCE — never toward agreement.
 */
import { randomUUID } from "node:crypto";
import type { FieldObservation } from "./observation.js";
import { assess, type IntegrityAssessment, type Thresholds } from "./decision.js";
import type { ProviderSignal } from "./signals.js";
import { TelegraphClient } from "../../../packages/telegraph/client.js";
import { toProviderSignal } from "../../../packages/telegraph/normalize.js";
import { TelegraphError } from "../../../packages/telegraph/errors.js";
import type { EvidenceLog, EvidenceRecord } from "../../../packages/telegraph/evidence.js";

export const WEATHER_CHECK = "WEATHER_CHECK";

export interface ProviderTarget {
  /** Numeric miner id from discovery. Never hardcode — ids are not stable. */
  minerId: string;
  /** Slug, for display and evidence. */
  slug: string;
  /** Upstream path this miner declares, e.g. "/v1/weather-check". */
  endpoint: string;
}

export interface VerificationResult {
  run_id: string;
  assessment: IntegrityAssessment;
  providers: {
    slug: string;
    minerId: string;
    ok: boolean;
    error_code?: string;
    error_message?: string;
    signal_hash?: string;
    latency_ms?: number;
    cost_usd?: number;
  }[];
  evidence: EvidenceRecord[];
}

/** An unusable placeholder for a provider that failed. All values null. */
function unusableSignal(slug: string, minerId: string): ProviderSignal {
  return {
    provider: slug, provider_id: minerId,
    condition_text: null, temperature_c: null, feels_like_c: null,
    precipitation_probability_pct: null, observed_at: null,
  };
}

export interface VerifyOptions {
  thresholds?: Thresholds;
  now?: Date;
  evidenceLog?: EvidenceLog;
  signal?: AbortSignal;
}

export async function verifyObservation(
  client: TelegraphClient,
  observation: FieldObservation,
  targets: ProviderTarget[],
  opts: VerifyOptions = {},
): Promise<VerificationResult> {
  const runId = randomUUID();
  const now = opts.now ?? new Date();

  // Providers are queried concurrently: two sequential paid round-trips would
  // be visibly slow, and one failing must never cancel the other.
  const outcomes = await Promise.all(targets.map(async (target) => {
    const payload = {
      method: "GET" as const,
      endpoint: target.endpoint,
      payload: { latitude: observation.latitude, longitude: observation.longitude },
    };
    try {
      const result = await client.askMiner(target.minerId, payload, opts.signal);
      const signalHash = result.response.signal_hash;
      const signal = toProviderSignal({
        provider: target.slug,
        providerId: target.minerId,
        result: result.response.result,
        ...(signalHash ? { signalHash } : {}),
        latencyMs: result.latency_ms,
      });

      const record: EvidenceRecord = {
        timestamp: new Date().toISOString(), intent: WEATHER_CHECK, status: "success",
        run_id: runId, miner: target.slug, miner_id: target.minerId,
        latency_ms: result.latency_ms,
        input: { latitude: observation.latitude, longitude: observation.longitude },
        response: result.raw,
      };
      if (signalHash) record.signal_hash = signalHash;
      if (result.payment_reference) record.payment_reference = result.payment_reference;
      if (typeof result.response.cost_usd === "number") record.cost_usd = result.response.cost_usd;

      return { target, signal, record, ok: true as const, latency: result.latency_ms,
               ...(signalHash ? { signalHash } : {}),
               ...(typeof result.response.cost_usd === "number" ? { cost: result.response.cost_usd } : {}) };
    } catch (err) {
      const te = err instanceof TelegraphError
        ? err
        : new TelegraphError("UNKNOWN_PROTOCOL_ERROR", (err as Error).message);
      const record: EvidenceRecord = {
        timestamp: new Date().toISOString(), intent: WEATHER_CHECK, status: "provider_failed",
        run_id: runId, miner: target.slug, miner_id: target.minerId,
        input: { latitude: observation.latitude, longitude: observation.longitude },
        error_code: te.code, error_message: te.message,
      };
      // Carried through as unusable — visible, but never counted as agreement.
      return { target, signal: unusableSignal(target.slug, target.minerId), record, ok: false as const,
               errorCode: te.code, errorMessage: te.message };
    }
  }));

  const assessment = assess(observation, outcomes.map(o => o.signal), {
    ...(opts.thresholds ? { thresholds: opts.thresholds } : {}),
    now,
  });

  const evidence = outcomes.map(o => o.record);
  if (opts.evidenceLog) {
    for (const record of evidence) await opts.evidenceLog.append(record);
  }

  return {
    run_id: runId,
    assessment,
    providers: outcomes.map(o => ({
      slug: o.target.slug, minerId: o.target.minerId, ok: o.ok,
      ...("errorCode" in o && o.errorCode ? { error_code: o.errorCode } : {}),
      ...("errorMessage" in o && o.errorMessage ? { error_message: o.errorMessage } : {}),
      ...("signalHash" in o && o.signalHash ? { signal_hash: o.signalHash } : {}),
      ...("latency" in o && o.latency !== undefined ? { latency_ms: o.latency } : {}),
      ...("cost" in o && o.cost !== undefined ? { cost_usd: o.cost } : {}),
    })),
    evidence,
  };
}

/**
 * Pick two distinct providers for an intent.
 *
 * Corroboration requires independence, so the same miner must never fill both
 * slots. Preferring our own miner first is deliberate: the application is real
 * routed demand for it. It is one of two, never the deciding one.
 */
export function selectProviders(
  catalog: { id: string | number; slug: string; endpoints?: unknown[] }[],
  preferredSlug: string,
  endpointFor: (slug: string) => string,
): ProviderTarget[] {
  const seen = new Set<string>();
  const ordered = [
    ...catalog.filter(m => m.slug === preferredSlug),
    ...catalog.filter(m => m.slug !== preferredSlug),
  ];
  const targets: ProviderTarget[] = [];
  for (const m of ordered) {
    if (seen.has(m.slug)) continue;
    seen.add(m.slug);
    targets.push({ minerId: String(m.id), slug: m.slug, endpoint: endpointFor(m.slug) });
    if (targets.length === 2) break;
  }
  return targets;
}
