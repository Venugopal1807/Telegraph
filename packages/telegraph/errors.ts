/**
 * Typed Telegraph failures.
 *
 * The distinctions here are load-bearing for the product, not cosmetic. The
 * decision engine must be able to tell "this provider did not answer" from
 * "this provider disagreed" — collapsing both into one generic error would let
 * a dead provider read as agreement, which is the exact failure Field
 * Integrity Sentinel exists to prevent.
 */

export type TelegraphErrorCode =
  | "TELEGRAPH_UNAVAILABLE"
  | "REQUEST_TIMEOUT"
  | "PAYMENT_REQUIRED"
  | "PAYMENT_FAILED"
  | "INVALID_RESPONSE"
  | "MINER_UNAVAILABLE"
  | "NO_PROVIDER"
  | "SIGNAL_UNAVAILABLE"
  | "RATE_LIMITED"
  | "UNKNOWN_PROTOCOL_ERROR";

export class TelegraphError extends Error {
  constructor(
    readonly code: TelegraphErrorCode,
    message: string,
    readonly detail: {
      /** HTTP status, when the failure came from a response. */
      status?: number;
      /** Endpoint path, never including query secrets. */
      endpoint?: string;
      /** Miner slug or id, when the failure is provider-specific. */
      miner?: string;
      /** Whether repeating the identical request is safe. See retry.ts. */
      retryable?: boolean;
      cause?: unknown;
    } = {},
  ) {
    super(message);
    this.name = "TelegraphError";
  }

  /**
   * True when this failure means "no usable signal from this provider".
   *
   * The orchestrator maps these to a missing signal, which the decision engine
   * counts toward INSUFFICIENT_EVIDENCE — never toward agreement.
   */
  get isProviderUnavailable(): boolean {
    return [
      "TELEGRAPH_UNAVAILABLE", "REQUEST_TIMEOUT", "MINER_UNAVAILABLE",
      "NO_PROVIDER", "PAYMENT_REQUIRED", "PAYMENT_FAILED", "RATE_LIMITED",
      "INVALID_RESPONSE", "UNKNOWN_PROTOCOL_ERROR",
    ].includes(this.code);
  }
}

/** Map an HTTP status to a code, using the body when it narrows the cause. */
export function classifyHttpFailure(status: number, body: unknown, endpoint: string): TelegraphError {
  const reason = (() => {
    if (body && typeof body === "object") {
      const b = body as Record<string, unknown>;
      for (const k of ["error", "reason", "message"]) {
        if (typeof b[k] === "string") return b[k] as string;
      }
    }
    return `HTTP ${status}`;
  })();

  const at = { status, endpoint };
  switch (status) {
    case 402: return new TelegraphError("PAYMENT_REQUIRED", reason, { ...at, retryable: false });
    case 404: return new TelegraphError("MINER_UNAVAILABLE", reason, { ...at, retryable: false });
    case 408: return new TelegraphError("REQUEST_TIMEOUT", reason, { ...at, retryable: true });
    // 422 is the Engine's documented pre-request rejection. The caller is NOT
    // charged, so it is safe to surface as an unavailable provider.
    case 422: return new TelegraphError("MINER_UNAVAILABLE", reason, { ...at, retryable: false });
    case 429: return new TelegraphError("RATE_LIMITED", reason, { ...at, retryable: true });
    default:
      if (status >= 500) return new TelegraphError("TELEGRAPH_UNAVAILABLE", reason, { ...at, retryable: true });
      return new TelegraphError("UNKNOWN_PROTOCOL_ERROR", reason, { ...at, retryable: false });
  }
}
