/**
 * Telegraph response shapes, transcribed from official documentation.
 *
 * Source: telegraphprotocol/telegraph-docs @ 0cf0954 (2026-08-20),
 * `using/engine-ask.md` and `using/x402-inference.md`.
 *
 * NOT verified against a live response. This sandbox cannot reach
 * devnode.telegraphprotocol.com (see docs/telegraph-research.md §2), so every
 * shape here is documentation-derived. Treat optional fields as genuinely
 * optional and null-check `result` before rendering: the docs explicitly warn
 * that its shape varies per miner.
 */

/** Response from `POST /engine/v1/ask` (auto-routed) — VERIFIED in docs. */
export interface EngineAskResponse {
  /** Numeric miner ID that served the request. May be the fallback, not the router's first pick. */
  miner_id: string;
  /** Miner slug. */
  miner_name: string;
  /** Upstream path that was called. */
  endpoint?: string;
  /** The miner's raw output. Shape varies per miner — always null-check. */
  result: unknown;
  cost_usd: number;
  duration_ms: number;
  timestamp: string;
  /** Plain-language routing explanation. Omitted when empty. */
  reasoning?: string;
  /** Intent the router classified the query as. Omitted when empty. Absent on the direct path. */
  intent?: string;
  /** Hash the result was recorded under; look up via GET /engine/v1/signal/{hash}. Omitted when the ask failed. */
  signal_hash?: string;
  /** Advisory notes — e.g. body larger than the miner declared. The request still ran. */
  warnings?: string[];
}

/** Request body for `POST /engine/v1/ask/{minerId}` (direct) — VERIFIED in docs. */
export interface EngineDirectAskRequest {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Upstream path; must match what the miner's YAML declares. */
  endpoint: string;
  /** Sent as the body, or as query params when method is GET. */
  payload: Record<string, unknown>;
  /** Run even when the node predicts the request will fail. */
  acknowledge_warnings?: boolean;
}

/**
 * `422` from the direct path's pre-request validation — VERIFIED in docs.
 * The caller is NOT charged: x402 settles only on a 2xx.
 */
export interface EnginePreflightRejection {
  error: string;
  warnings: string[];
  proceed_anyway?: { field: string; value: boolean; note: string };
}

/** One payment option from an x402 402 challenge — VERIFIED in docs + examples. */
export interface X402Accept {
  /** "exact" in x402 v2. */
  scheme: string;
  /** CAIP-2, e.g. "eip155:84532". */
  network: string;
  /** Token contract address. */
  asset: string;
  /** Amount in 6-decimal units as a decimal string; "10000" = $0.01. */
  amount: string;
  payTo: string;
  maxTimeoutSeconds: number;
  /** EIP-712 domain parts. Base Sepolia USDC uses name "USDC", version "2". */
  extra?: { name?: string; version?: string; [key: string]: unknown };
}

/** Base64-decoded `PAYMENT-REQUIRED` header body — VERIFIED in docs + examples. */
export interface X402Challenge {
  x402Version: number;
  error?: string;
  resource?: { url: string; description?: string; mimeType?: string };
  accepts: X402Accept[];
}

/** An entry from `GET /api/miners`. Shape is UNVERIFIED — fields are inferred from prose. */
export interface MinerCatalogEntry {
  id: string | number;
  slug: string;
  name?: string;
  /** Declared canonical intents. */
  supported_intents?: string[];
  /** Floor price in 6-decimal USDC units. */
  min_price_usdc?: string | number;
  endpoints?: unknown[];
  input_schema?: unknown;
  output_schema?: unknown;
  [key: string]: unknown;
}

/**
 * `GET /api/miners/{registrationId}` activation record — VERIFIED in docs
 * (miners/miner-registration.md). Look up by registrationId, never by slug.
 */
export type MinerActivationStatus =
  | "active"
  | "pending"
  | "unreachable"
  | "rejected"
  | "superseded"
  | "deregistered";

export interface MinerRegistrationRecord {
  activation_status: MinerActivationStatus;
  /** Populated when activation_status is "rejected"; states the exact cause. */
  rejection_reason?: string;
  /** True while the node is still retrying an unreachable YAML URL. */
  retrying?: boolean;
  [key: string]: unknown;
}
