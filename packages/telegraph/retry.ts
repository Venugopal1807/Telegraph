/**
 * Retry policy.
 *
 * The rule that matters: a PAID inference request is never retried
 * automatically. x402 settles on a 2xx, so a request that timed out mid-flight
 * may or may not have been billed and served. Repeating it risks paying twice
 * for one answer, and — worse for this product — could return a *different*
 * reading that silently changes a verdict.
 *
 * Free reads (discovery, intents, signal lookup) are idempotent and safe.
 */
import { TelegraphError } from "./errors.js";

export interface RetryPolicy {
  attempts: number;
  baseDelayMs: number;
}

/** Free, idempotent reads. Safe to repeat. */
export const SAFE_RETRY: RetryPolicy = { attempts: 3, baseDelayMs: 250 };

/** Paid inference. One attempt, never repeated. */
export const NO_RETRY: RetryPolicy = { attempts: 1, baseDelayMs: 0 };

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

export async function withRetry<T>(
  policy: RetryPolicy,
  operation: () => Promise<T>,
  onRetry?: (attempt: number, err: TelegraphError) => void,
): Promise<T> {
  let last: unknown;
  for (let attempt = 1; attempt <= policy.attempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      last = err;
      const retryable = err instanceof TelegraphError && err.detail.retryable === true;
      if (!retryable || attempt === policy.attempts) break;
      onRetry?.(attempt, err as TelegraphError);
      await sleep(policy.baseDelayMs * 2 ** (attempt - 1));
    }
  }
  throw last;
}
