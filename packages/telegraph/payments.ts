/**
 * The x402 payment boundary.
 *
 * Everything above this file — client, orchestrator, decision engine — deals in
 * intelligence. Only this file knows that money exists. A PaymentAdapter holds
 * its own key material and exposes exactly one capability: turn a 402 challenge
 * into a header value. Nothing upstream can reach the key, and nothing
 * downstream of the client ever sees a signature.
 *
 * [UNVERIFIED] The signing flow below follows telegraph-docs @0cf0954
 * (using/x402-inference.md) and telegraph-examples @facdb95 (src/lib/x402.ts).
 * It has NOT been executed against a live 402 challenge — this environment
 * cannot reach devnode. Treat a green unit test here as evidence the encoding
 * matches the documentation, not that a payment settles.
 */
import type { X402Accept, X402Challenge } from "./types.js";
import { TelegraphError } from "./errors.js";

/** Header carrying the base64 challenge on a 402 response. */
export const CHALLENGE_HEADER = "payment-required";
/** Header carrying the signed payload on the retry. */
export const PAYMENT_HEADER = "PAYMENT-SIGNATURE";

/**
 * Settlement proof headers, in the casings observed across official sources.
 * Read case-insensitively — telegraph-examples emits `x-payment-settle-response`
 * while telegraph-api-docs documents `PAYMENT-RESPONSE`.
 */
export const SETTLEMENT_HEADERS = [
  "x-payment-settle-response", "payment-response", "x-payment-response",
];

export interface PaymentAdapter {
  /** Stable label for evidence. Must never contain key material. */
  readonly id: string;
  /** CAIP-2 network prefix this adapter can settle on, e.g. "eip155:". */
  readonly networkPrefix: string;
  /** Returns the PAYMENT-SIGNATURE value for a challenge, or throws. */
  authorize(challenge: X402Challenge): Promise<{ header: string; reference: string }>;
}

/** Decode the base64 `PAYMENT-REQUIRED` header into a challenge. */
export function decodeChallenge(headerValue: string): X402Challenge {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(headerValue, "base64").toString("utf8"));
  } catch {
    throw new TelegraphError("PAYMENT_FAILED", "402 challenge is not valid base64 JSON", { retryable: false });
  }
  const c = parsed as X402Challenge;
  if (!c || !Array.isArray(c.accepts) || c.accepts.length === 0) {
    throw new TelegraphError("PAYMENT_FAILED", "402 challenge carries no payment options", { retryable: false });
  }
  return c;
}

export function selectAccept(challenge: X402Challenge, networkPrefix: string): X402Accept {
  const accept = challenge.accepts.find(a => a.network?.startsWith(networkPrefix));
  if (!accept) {
    throw new TelegraphError("PAYMENT_FAILED",
      `no ${networkPrefix} option in challenge (offered: ${challenge.accepts.map(a => a.network).join(", ")})`,
      { retryable: false });
  }
  return accept;
}

export interface EvmAdapterOptions {
  /** Chain id the adapter will settle on. A mismatch is refused, not coerced. */
  chainId: number;
  /** Signs EIP-712 typed data. Supplied by the caller so no key lives here. */
  signTypedData(
    domain: Record<string, unknown>,
    types: Record<string, { name: string; type: string }[]>,
    value: Record<string, unknown>,
  ): Promise<string>;
  /** The payer address. Public information. */
  address: string;
  /** Injectable for deterministic tests. */
  now?: () => number;
  randomNonce?: () => string;
}

const TRANSFER_WITH_AUTHORIZATION = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
};

/**
 * EIP-3009 `TransferWithAuthorization` adapter — gasless for the payer.
 *
 * The EIP-712 domain name/version MUST come from `accepts[].extra`; hardcoding
 * them produces a signature the facilitator rejects.
 */
export function createEvmPaymentAdapter(opts: EvmAdapterOptions): PaymentAdapter {
  const now = opts.now ?? (() => Math.floor(Date.now() / 1000));
  return {
    id: `eip155:${opts.chainId}:${opts.address}`,
    networkPrefix: "eip155:",

    async authorize(challenge) {
      const accept = selectAccept(challenge, "eip155:");
      const acceptChain = Number.parseInt(accept.network.split(":")[1] ?? "", 10);
      if (!Number.isFinite(acceptChain) || acceptChain !== opts.chainId) {
        throw new TelegraphError("PAYMENT_FAILED",
          `challenge is for chain ${acceptChain}, adapter is configured for ${opts.chainId}`,
          { retryable: false });
      }

      const t = now();
      const authorization = {
        from: opts.address,
        to: accept.payTo,
        value: accept.amount,
        validAfter: String(t - 30),
        validBefore: String(t + Math.max(accept.maxTimeoutSeconds ?? 60, 300)),
        nonce: opts.randomNonce?.() ?? "0x" + Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex"),
      };

      const signature = await opts.signTypedData(
        {
          name: accept.extra?.name ?? "USDC",
          version: accept.extra?.version ?? "2",
          chainId: acceptChain,
          verifyingContract: accept.asset,
        },
        TRANSFER_WITH_AUTHORIZATION,
        authorization,
      );

      const payload = {
        x402Version: challenge.x402Version ?? 2,
        scheme: accept.scheme,
        network: accept.network,
        accepted: accept,
        payload: { signature, authorization },
        extensions: {},
      };
      return {
        header: Buffer.from(JSON.stringify(payload)).toString("base64"),
        // The nonce uniquely identifies this payment on-chain. Safe to log:
        // it is not a secret and it is how a settlement is later matched.
        reference: authorization.nonce,
      };
    },
  };
}

/** Pull a settlement proof from response headers, whatever the casing. */
export function extractSettlement(headers: Headers): string | null {
  for (const name of SETTLEMENT_HEADERS) {
    const v = headers.get(name);
    if (v) return v;
  }
  return null;
}
