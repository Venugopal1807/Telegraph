import { describe, it, expect, vi } from "vitest";
import { TelegraphClient } from "../packages/telegraph/client.js";
import { TelegraphError, classifyHttpFailure } from "../packages/telegraph/errors.js";
import { SAFE_RETRY, NO_RETRY, withRetry } from "../packages/telegraph/retry.js";
import { decodeChallenge, createEvmPaymentAdapter, extractSettlement } from "../packages/telegraph/payments.js";
import { toProviderSignal } from "../packages/telegraph/normalize.js";
import { redact, serialize, REDACTED, EvidenceLog } from "../packages/telegraph/evidence.js";

/** Build a fetch stub from a queue of responses. */
function stubFetch(responses: { status: number; body?: unknown; headers?: Record<string, string> }[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const r = responses[Math.min(calls.length - 1, responses.length - 1)]!;
    return new Response(r.body === undefined ? "" : JSON.stringify(r.body),
      { status: r.status, headers: r.headers });
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

const ASK_OK = {
  miner_id: "7317", miner_name: "field-integrity-weather", endpoint: "/v1/weather-check",
  result: { temperature_c: 24.1, conditions: "Heavy rain", feels_like_c: 26.0,
            precipitation_probability_max_pct: 90, location: { local_time: "2026-08-28T12:00" } },
  cost_usd: 0.01, duration_ms: 412, timestamp: "2026-08-28T12:00:05Z", signal_hash: "0xabc123",
};

const client = (fetchImpl: typeof fetch, payment?: any) =>
  new TelegraphClient({ baseUrl: "https://node.test", fetchImpl, timeoutMs: 500, ...(payment ? { payment } : {}) });

describe("1. successful engine response", () => {
  it("returns the parsed result, latency and raw body", async () => {
    const { impl } = stubFetch([{ status: 200, body: ASK_OK }]);
    const r = await client(impl).askMiner("7317", { method: "GET", endpoint: "/v1/weather-check", payload: {} });
    expect(r.response.signal_hash).toBe("0xabc123");
    expect(r.paid).toBe(false);
    expect(r.raw).toEqual(ASK_OK);
    expect(r.latency_ms).toBeGreaterThanOrEqual(0);
  });
});

describe("2-3. malformed responses", () => {
  it("rejects a response with no result field", async () => {
    const { impl } = stubFetch([{ status: 200, body: { miner_id: "7317" } }]);
    await expect(client(impl).askMiner("7317", { method: "GET", endpoint: "/x", payload: {} }))
      .rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("tolerates a missing signal_hash rather than failing", async () => {
    const { signal_hash, ...noHash } = ASK_OK;
    const { impl } = stubFetch([{ status: 200, body: noHash }]);
    const r = await client(impl).askMiner("7317", { method: "GET", endpoint: "/x", payload: {} });
    expect(r.response.signal_hash).toBeUndefined();
    expect(r.response.result).toBeDefined();
  });

  it("ignores unexpected extra fields", async () => {
    const { impl } = stubFetch([{ status: 200, body: { ...ASK_OK, surprise: { nested: true } } }]);
    await expect(client(impl).askMiner("7317", { method: "GET", endpoint: "/x", payload: {} })).resolves.toBeTruthy();
  });
});

describe("4-10. failure taxonomy", () => {
  it.each([
    [404, "MINER_UNAVAILABLE"], [402, "PAYMENT_REQUIRED"], [422, "MINER_UNAVAILABLE"],
    [429, "RATE_LIMITED"], [500, "TELEGRAPH_UNAVAILABLE"], [503, "TELEGRAPH_UNAVAILABLE"],
    [418, "UNKNOWN_PROTOCOL_ERROR"],
  ])("maps HTTP %i to %s", (status, code) => {
    expect(classifyHttpFailure(status, {}, "/x").code).toBe(code);
  });

  it("raises INVALID_RESPONSE for non-JSON", async () => {
    const impl = (async () => new Response("<html>502</html>", { status: 200 })) as unknown as typeof fetch;
    await expect(client(impl).listMiners()).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("treats an empty body as an empty catalog failure, not a crash", async () => {
    const { impl } = stubFetch([{ status: 200 }]);
    await expect(client(impl).listMiners()).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("raises NO_PROVIDER when no miner serves the intent", async () => {
    const { impl } = stubFetch([{ status: 200, body: [] }]);
    await expect(client(impl).findProviders("WEATHER_CHECK")).rejects.toMatchObject({ code: "NO_PROVIDER" });
  });

  it("raises SIGNAL_UNAVAILABLE for an unknown hash", async () => {
    const { impl } = stubFetch([{ status: 404, body: { error: "not found" } }]);
    await expect(client(impl).getSignal("0xdead")).rejects.toMatchObject({ code: "SIGNAL_UNAVAILABLE" });
  });

  it("raises REQUEST_TIMEOUT when the node does not answer", async () => {
    const impl = (async () => { const e = new Error("timeout"); e.name = "TimeoutError"; throw e; }) as unknown as typeof fetch;
    await expect(client(impl).listMiners()).rejects.toMatchObject({ code: "REQUEST_TIMEOUT" });
  });

  it("raises TELEGRAPH_UNAVAILABLE when the host is unreachable", async () => {
    const impl = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    await expect(client(impl).listMiners()).rejects.toMatchObject({ code: "TELEGRAPH_UNAVAILABLE" });
  });

  it("raises PAYMENT_REQUIRED when a 402 arrives with no adapter", async () => {
    const { impl } = stubFetch([{ status: 402, body: { error: "payment required" } }]);
    await expect(client(impl).askMiner("7317", { method: "GET", endpoint: "/x", payload: {} }))
      .rejects.toMatchObject({ code: "PAYMENT_REQUIRED" });
  });

  it("every provider-side failure is classified as provider-unavailable", () => {
    for (const code of ["TELEGRAPH_UNAVAILABLE","REQUEST_TIMEOUT","MINER_UNAVAILABLE","NO_PROVIDER",
                        "PAYMENT_REQUIRED","PAYMENT_FAILED","RATE_LIMITED","INVALID_RESPONSE"] as const) {
      expect(new TelegraphError(code, "x").isProviderUnavailable).toBe(true);
    }
  });
});

describe("11-12. retry policy", () => {
  it("retries a safe read on a retryable failure", async () => {
    const { impl, calls } = stubFetch([{ status: 500, body: {} }, { status: 200, body: [{ id: 1, slug: "a" }] }]);
    await client(impl).listMiners();
    expect(calls.length).toBe(2);
  });

  it("does not retry a non-retryable failure", async () => {
    const { impl, calls } = stubFetch([{ status: 404, body: {} }]);
    await expect(client(impl).listMiners()).rejects.toThrow();
    expect(calls.length).toBe(1);
  });

  // The invariant that protects against double-charging.
  it("NEVER retries a paid ask, even on a retryable status", async () => {
    const { impl, calls } = stubFetch([{ status: 500, body: {} }]);
    await expect(client(impl).askMiner("7317", { method: "GET", endpoint: "/x", payload: {} })).rejects.toThrow();
    expect(calls.length).toBe(1);
  });

  it("NO_RETRY runs an operation exactly once", async () => {
    const op = vi.fn(async () => { throw new TelegraphError("TELEGRAPH_UNAVAILABLE", "x", { retryable: true }); });
    await expect(withRetry(NO_RETRY, op)).rejects.toThrow();
    expect(op).toHaveBeenCalledTimes(1);
  });

  it("SAFE_RETRY gives up after its attempt budget", async () => {
    const op = vi.fn(async () => { throw new TelegraphError("TELEGRAPH_UNAVAILABLE", "x", { retryable: true }); });
    await expect(withRetry(SAFE_RETRY, op)).rejects.toThrow();
    expect(op).toHaveBeenCalledTimes(SAFE_RETRY.attempts);
  });
});

describe("x402 boundary", () => {
  const challenge = {
    x402Version: 2, accepts: [{
      scheme: "exact", network: "eip155:84532", asset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
      amount: "10000", payTo: "0x5a2324aA18613FAD4e44bDF0d6c73Ec1f6D87ff8",
      maxTimeoutSeconds: 60, extra: { name: "USDC", version: "2" },
    }],
  };
  const encoded = Buffer.from(JSON.stringify(challenge)).toString("base64");

  const adapter = (over: Partial<Parameters<typeof createEvmPaymentAdapter>[0]> = {}) =>
    createEvmPaymentAdapter({
      chainId: 84532, address: "0x1111111111111111111111111111111111111111",
      signTypedData: async () => "0xsig", now: () => 1_700_000_000,
      randomNonce: () => "0x" + "11".repeat(32), ...over,
    });

  it("decodes a base64 challenge", () => {
    expect(decodeChallenge(encoded).accepts[0]!.amount).toBe("10000");
  });

  it("rejects a challenge that is not valid base64 JSON", () => {
    expect(() => decodeChallenge("not-base64!!")).toThrow(TelegraphError);
  });

  it("rejects a challenge with no options", () => {
    expect(() => decodeChallenge(Buffer.from(JSON.stringify({ accepts: [] })).toString("base64"))).toThrow();
  });

  it("takes the EIP-712 domain from accepts[].extra rather than hardcoding", async () => {
    const seen: Record<string, unknown>[] = [];
    const a = adapter({ signTypedData: async (domain) => { seen.push(domain); return "0xsig"; } });
    await a.authorize(decodeChallenge(encoded));
    expect(seen[0]).toMatchObject({ name: "USDC", version: "2", chainId: 84532 });
  });

  it("refuses a challenge for a different chain instead of coercing it", async () => {
    const other = Buffer.from(JSON.stringify({
      x402Version: 2, accepts: [{ ...challenge.accepts[0], network: "eip155:1" }],
    })).toString("base64");
    await expect(adapter().authorize(decodeChallenge(other))).rejects.toMatchObject({ code: "PAYMENT_FAILED" });
  });

  it("refuses when no option matches the adapter's network", async () => {
    const solana = Buffer.from(JSON.stringify({
      x402Version: 2, accepts: [{ ...challenge.accepts[0], network: "solana:xyz" }],
    })).toString("base64");
    await expect(adapter().authorize(decodeChallenge(solana))).rejects.toMatchObject({ code: "PAYMENT_FAILED" });
  });

  it("pays once on 402 then retries with the signature header", async () => {
    const { impl, calls } = stubFetch([
      { status: 402, headers: { "payment-required": encoded } },
      { status: 200, body: ASK_OK, headers: { "x-payment-settle-response": "settled" } },
    ]);
    const r = await client(impl, adapter()).askMiner("7317", { method: "GET", endpoint: "/x", payload: {} });
    expect(calls.length).toBe(2);
    expect((calls[1]!.init.headers as Record<string, string>)["PAYMENT-SIGNATURE"]).toBeTruthy();
    expect(r.paid).toBe(true);
    expect(r.payment_reference).toBe("0x" + "11".repeat(32));
    expect(r.settlement).toBe("settled");
  });

  it("raises PAYMENT_FAILED if the node rejects the signed payment", async () => {
    const { impl } = stubFetch([
      { status: 402, headers: { "payment-required": encoded } },
      { status: 402, body: { error: "rejected" } },
    ]);
    await expect(client(impl, adapter()).askMiner("7317", { method: "GET", endpoint: "/x", payload: {} }))
      .rejects.toMatchObject({ code: "PAYMENT_FAILED" });
  });

  it("raises PAYMENT_FAILED when the 402 carries no challenge header", async () => {
    const { impl } = stubFetch([{ status: 402, body: { error: "payment required" } }]);
    await expect(client(impl, adapter()).askMiner("7317", { method: "GET", endpoint: "/x", payload: {} }))
      .rejects.toMatchObject({ code: "PAYMENT_FAILED" });
  });

  it("reads a settlement header in any documented casing", () => {
    for (const h of ["x-payment-settle-response", "payment-response", "x-payment-response"]) {
      expect(extractSettlement(new Headers({ [h]: "proof" }))).toBe("proof");
    }
    expect(extractSettlement(new Headers())).toBeNull();
  });

  it("never leaks key material into the adapter id", () => {
    expect(adapter().id).not.toMatch(/0x[0-9a-f]{64}/i);
  });
});

describe("provider normalization", () => {
  it("reads our own flat contract", () => {
    const s = toProviderSignal({ provider: "ours", result: ASK_OK.result });
    expect(s.temperature_c).toBe(24.1);
    expect(s.condition_text).toBe("Heavy rain");
    expect(s.precipitation_probability_pct).toBe(90);
  });

  it("reads a WeatherAPI-shaped nested response", () => {
    const s = toProviderSignal({ provider: "weatherapi",
      result: { current: { temp_c: 30.9, feelslike_c: 38.9, condition: { text: "Partly cloudy" } } } });
    expect(s.temperature_c).toBe(30.9);
    expect(s.condition_text).toBe("Partly cloudy");
  });

  it("reads a raw Open-Meteo response", () => {
    const s = toProviderSignal({ provider: "verity",
      result: { current: { temperature_2m: 27.2, apparent_temperature: 33.0 } } });
    expect(s.temperature_c).toBe(27.2);
    expect(s.feels_like_c).toBe(33);
  });

  // The failure that cost openweathermap an epoch.
  it("converts a Kelvin reading rather than propagating nonsense", () => {
    const s = toProviderSignal({ provider: "owm", result: { main: { temp: 303.2 } } });
    expect(s.temperature_c).toBe(30.1); // rounded to 1dp, matching the miner's own precision
  });

  it("leaves absent fields null instead of inventing them", () => {
    const s = toProviderSignal({ provider: "empty", result: {} });
    expect(s.temperature_c).toBeNull();
    expect(s.condition_text).toBeNull();
    expect(s.precipitation_probability_pct).toBeNull();
  });

  it.each([null, undefined, 42, "text", []])("survives a junk result: %s", (result) => {
    expect(() => toProviderSignal({ provider: "junk", result })).not.toThrow();
  });
});

describe("13-14. evidence", () => {
  it("serializes a record to one JSON line", () => {
    const line = serialize({ timestamp: "t", intent: "WEATHER_CHECK", status: "success", run_id: "r" });
    expect(line).not.toContain("\n");
    expect(JSON.parse(line).intent).toBe("WEATHER_CHECK");
  });

  it.each([
    ["private_key", { private_key: "0x" + "ab".repeat(32) }],
    ["apiKey", { apiKey: "sk-live-abcdef123456" }],
    ["authorization", { authorization: "Bearer abc.def.ghi" }],
    ["nested secret", { outer: { inner: { secret: "hunter2" } } }],
    ["mnemonic key", { mnemonic: "one two three four five six seven eight nine ten11 ten12 ten13" }],
  ])("redacts %s by key name", (_n, obj) => {
    expect(JSON.stringify(redact(obj))).toContain(REDACTED);
  });

  it("redacts a bare private key by value shape, whatever the key is called", () => {
    const out = JSON.stringify(redact({ harmless_looking: "0x" + "cd".repeat(32) }));
    expect(out).toContain(REDACTED);
    expect(out).not.toContain("cdcd");
  });

  it("leaves legitimate values intact", () => {
    const out = redact({ signal_hash: "0xabc123", latency_ms: 412, miner: "field-integrity-weather" }) as any;
    expect(out.signal_hash).toBe("0xabc123");
    expect(out.latency_ms).toBe(412);
    expect(out.miner).toBe("field-integrity-weather");
  });

  it("round-trips through an append-only log and excludes fixtures from counts", async () => {
    const path = `/tmp/ev-${Date.now()}-${Math.random().toString(36).slice(2)}.jsonl`;
    const log = new EvidenceLog(path);
    await log.append({ timestamp: "t1", intent: "WEATHER_CHECK", status: "success", run_id: "r1" });
    await log.append({ timestamp: "t2", intent: "WEATHER_CHECK", status: "provider_failed", run_id: "r1" });
    await log.append({ timestamp: "t3", intent: "WEATHER_CHECK", status: "success", run_id: "r2", fixture: true });
    expect(await log.readAll()).toHaveLength(3);
    expect(await log.summary()).toEqual({ total: 2, success: 1, provider_failed: 1, rejected: 0 });
  });

  it("returns an empty history for a log that does not exist yet", async () => {
    expect(await new EvidenceLog("/tmp/definitely-absent.jsonl").readAll()).toEqual([]);
  });
});

describe("discovery", () => {
  it("does not assume slugs, ids or availability are static", async () => {
    const { impl, calls } = stubFetch([{ status: 200, body: [{ id: 7317, slug: "field-integrity-weather" }] }]);
    const miners = await client(impl).findProviders("WEATHER_CHECK");
    expect(calls[0]!.url).toContain("intent=WEATHER_CHECK");
    expect(miners[0]!.slug).toBe("field-integrity-weather");
  });

  it("accepts a registration record nested under `miner` or at the root", async () => {
    for (const body of [{ miner: { activation_status: "active" } }, { activation_status: "active" }]) {
      const { impl } = stubFetch([{ status: 200, body }]);
      expect((await client(impl).getRegistration(84)).activation_status).toBe("active");
    }
  });
});
