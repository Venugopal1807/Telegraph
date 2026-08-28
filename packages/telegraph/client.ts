/**
 * Telegraph client.
 *
 * Deliberately small: only what Field Integrity Sentinel needs. Discovery and
 * signal lookup are free reads; asks are x402-gated and routed through a
 * PaymentAdapter that the rest of the application never sees.
 *
 * Endpoints follow telegraph-docs @0cf0954. Free reads are documented as
 * unauthenticated; asks return 402 until paid.
 */
import type {
  EngineAskResponse, EngineDirectAskRequest, MinerCatalogEntry, MinerRegistrationRecord,
} from "./types.js";
import { TelegraphError, classifyHttpFailure } from "./errors.js";
import { SAFE_RETRY, NO_RETRY, withRetry } from "./retry.js";
import {
  CHALLENGE_HEADER, PAYMENT_HEADER, decodeChallenge, extractSettlement, type PaymentAdapter,
} from "./payments.js";

export interface TelegraphClientOptions {
  /** Node base URL, e.g. https://devnode.telegraphprotocol.com */
  baseUrl: string;
  /** Omit to run read-only; paid asks then fail with PAYMENT_REQUIRED. */
  payment?: PaymentAdapter;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** What a paid ask returns, alongside everything evidence needs. */
export interface AskResult {
  response: EngineAskResponse;
  /** Raw body, preserved verbatim for the evidence record. */
  raw: unknown;
  latency_ms: number;
  /** Present only when a payment was actually made on this call. */
  payment_reference?: string;
  /** Settlement proof header, when the node returned one. */
  settlement?: string;
  paid: boolean;
}

export class TelegraphClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly doFetch: typeof fetch;

  constructor(private readonly opts: TelegraphClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/$/, "");
    this.timeoutMs = opts.timeoutMs ?? 20_000;
    this.doFetch = opts.fetchImpl ?? fetch;
  }

  // ── transport ─────────────────────────────────────────────────────────────

  private async request(
    path: string,
    init: RequestInit,
    signal?: AbortSignal,
  ): Promise<{ status: number; headers: Headers; body: unknown }> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const composed = signal ? AbortSignal.any([signal, timeout]) : timeout;

    let res: Response;
    try {
      res = await this.doFetch(`${this.baseUrl}${path}`, { ...init, signal: composed });
    } catch (err) {
      const e = err as Error;
      if (signal?.aborted) {
        throw new TelegraphError("REQUEST_TIMEOUT", "request cancelled by caller", { endpoint: path, retryable: false });
      }
      if (e.name === "TimeoutError" || e.name === "AbortError") {
        throw new TelegraphError("REQUEST_TIMEOUT", `no response within ${this.timeoutMs}ms`,
          { endpoint: path, retryable: true, cause: e });
      }
      throw new TelegraphError("TELEGRAPH_UNAVAILABLE", `could not reach node: ${e.message}`,
        { endpoint: path, retryable: true, cause: e });
    }

    // A body that is not JSON is a protocol failure, not a transport one.
    const text = await res.text();
    let body: unknown = null;
    if (text.trim() !== "") {
      try {
        body = JSON.parse(text);
      } catch {
        throw new TelegraphError("INVALID_RESPONSE", "node returned a body that is not valid JSON",
          { status: res.status, endpoint: path, retryable: false });
      }
    }
    return { status: res.status, headers: res.headers, body };
  }

  private async readJson<T>(path: string, signal?: AbortSignal): Promise<T> {
    return withRetry(SAFE_RETRY, async () => {
      const { status, body } = await this.request(path, { method: "GET", headers: { Accept: "application/json" } }, signal);
      if (status < 200 || status >= 300) throw classifyHttpFailure(status, body, path);
      return body as T;
    });
  }

  // ── A. discovery (free) ───────────────────────────────────────────────────

  /** `GET /api/miners`, optionally filtered server-side by intent. */
  async listMiners(intent?: string, signal?: AbortSignal): Promise<MinerCatalogEntry[]> {
    const path = intent ? `/api/miners?intent=${encodeURIComponent(intent)}` : "/api/miners";
    const body = await this.readJson<unknown>(path, signal);
    if (!Array.isArray(body)) {
      throw new TelegraphError("INVALID_RESPONSE", "miner catalog was not an array", { endpoint: path });
    }
    return body as MinerCatalogEntry[];
  }

  /**
   * Miners that can serve `intent`, newest catalog state.
   *
   * Nothing about slugs, ids, scores or availability is cached or assumed —
   * the docs are explicit that the live set changes on-chain.
   */
  async findProviders(intent: string, signal?: AbortSignal): Promise<MinerCatalogEntry[]> {
    const miners = await this.listMiners(intent, signal);
    if (miners.length === 0) {
      throw new TelegraphError("NO_PROVIDER", `no live miner serves ${intent}`, { retryable: false });
    }
    return miners;
  }

  /** `GET /api/miners/{registrationId}` — activation record. Look up by id, never slug. */
  async getRegistration(registrationId: string | number, signal?: AbortSignal): Promise<MinerRegistrationRecord> {
    const body = await this.readJson<Record<string, unknown>>(`/api/miners/${registrationId}`, signal);
    // Observed shape nests under `miner`; accept either rather than assuming.
    const record = (body.miner ?? body) as MinerRegistrationRecord;
    if (typeof record?.activation_status !== "string") {
      throw new TelegraphError("INVALID_RESPONSE", "registration record has no activation_status",
        { endpoint: `/api/miners/${registrationId}` });
    }
    return record;
  }

  /** `GET /engine/v1/intents` — canonical intents the node knows about. */
  async listIntents(signal?: AbortSignal): Promise<unknown> {
    return this.readJson<unknown>("/engine/v1/intents", signal);
  }

  // ── D. signals (free) ─────────────────────────────────────────────────────

  /** `GET /engine/v1/signal/{hash}`. Absence is SIGNAL_UNAVAILABLE, not a crash. */
  async getSignal(hash: string, signal?: AbortSignal): Promise<unknown> {
    try {
      return await this.readJson<unknown>(`/engine/v1/signal/${encodeURIComponent(hash)}`, signal);
    } catch (err) {
      if (err instanceof TelegraphError && err.detail.status === 404) {
        throw new TelegraphError("SIGNAL_UNAVAILABLE", `no signal recorded for ${hash}`, { retryable: false });
      }
      throw err;
    }
  }

  // ── B + C. asks (x402-gated) ──────────────────────────────────────────────

  /**
   * `POST /engine/v1/ask/{minerId}` — direct ask, no routing.
   *
   * Used deliberately: corroboration needs two *known independent* providers,
   * and auto-routing could send both calls to the same miner.
   *
   * NEVER retried. x402 settles on a 2xx, so a repeat risks paying twice and
   * returning a different reading that silently changes a verdict.
   */
  async askMiner(minerId: string | number, request: EngineDirectAskRequest, signal?: AbortSignal): Promise<AskResult> {
    return this.paidPost(`/engine/v1/ask/${minerId}`, request, signal);
  }

  /** `POST /engine/v1/ask` — auto-routed. The Engine picks the miner. */
  async ask(query: string, context?: Record<string, unknown>, signal?: AbortSignal): Promise<AskResult> {
    return this.paidPost("/engine/v1/ask", context ? { query, context } : { query }, signal);
  }

  private async paidPost(path: string, payload: unknown, signal?: AbortSignal): Promise<AskResult> {
    return withRetry(NO_RETRY, async () => {
      const started = Date.now();
      const headers: Record<string, string> = {
        "Content-Type": "application/json", Accept: "application/json",
      };
      const body = JSON.stringify(payload);

      let res = await this.request(path, { method: "POST", headers, body }, signal);
      let paymentReference: string | undefined;
      let paid = false;

      if (res.status === 402) {
        if (!this.opts.payment) {
          throw new TelegraphError("PAYMENT_REQUIRED",
            "node requires payment but the client has no payment adapter", { status: 402, endpoint: path, retryable: false });
        }
        const raw = res.headers.get(CHALLENGE_HEADER);
        if (!raw) {
          throw new TelegraphError("PAYMENT_FAILED", "402 response carried no PAYMENT-REQUIRED header",
            { status: 402, endpoint: path, retryable: false });
        }
        const authorized = await this.opts.payment.authorize(decodeChallenge(raw));
        paymentReference = authorized.reference;
        paid = true;
        res = await this.request(path, {
          method: "POST", headers: { ...headers, [PAYMENT_HEADER]: authorized.header }, body,
        }, signal);

        if (res.status === 402) {
          throw new TelegraphError("PAYMENT_FAILED", "node rejected the signed payment",
            { status: 402, endpoint: path, retryable: false });
        }
      }

      if (res.status < 200 || res.status >= 300) throw classifyHttpFailure(res.status, res.body, path);

      const parsed = res.body as EngineAskResponse | null;
      if (!parsed || typeof parsed !== "object" || parsed.result === undefined) {
        throw new TelegraphError("INVALID_RESPONSE", "ask response has no result field",
          { status: res.status, endpoint: path, retryable: false });
      }

      const out: AskResult = {
        response: parsed, raw: res.body, latency_ms: Date.now() - started, paid,
      };
      if (paymentReference) out.payment_reference = paymentReference;
      const settlement = extractSettlement(res.headers);
      if (settlement) out.settlement = settlement;
      return out;
    });
  }
}
