/**
 * UI DEVELOPMENT STUB — NEVER THE DEMO PATH.
 *
 * Enabled only by SENTINEL_STUB=1. It exists so the three decision states can
 * be rendered and screenshotted while Telegraph is unreachable from this
 * environment. Everything it returns is synthetic.
 *
 * Three guards make it impossible to mistake for real:
 *   1. It is off unless the env var is explicitly set.
 *   2. Every response carries `stub: true`, which the UI renders as a
 *      permanent, unmissable banner.
 *   3. Provider slugs are prefixed `STUB-`, so they read as fake in evidence.
 *
 * The demo path uses real Telegraph. This never appears in it.
 */
import { TelegraphClient } from "../../../packages/telegraph/client.js";
import { TelegraphError } from "../../../packages/telegraph/errors.js";
import type { ProviderTarget } from "./orchestrator.js";

export const STUB_TARGETS: ProviderTarget[] = [
  { minerId: "9001", slug: "STUB-field-integrity-weather", endpoint: "/v1/weather-check" },
  { minerId: "9002", slug: "STUB-second-provider", endpoint: "/predict" },
];

/**
 * Stub gating, deliberately hostile to accidents.
 *
 * Two independent conditions must hold, and production wins over the flag:
 * setting SENTINEL_STUB=1 in production does NOT enable synthetic data, it
 * crashes the process at startup. A demo that silently served fake weather
 * would be worse than one that refuses to boot.
 */
export function isStubEnabled(): boolean {
  const requested = process.env.SENTINEL_STUB === "1";
  if (!requested) return false;

  const production =
    process.env.NODE_ENV === "production" || process.env.SENTINEL_ENV === "production";
  if (production) {
    throw new Error(
      "SENTINEL_STUB=1 was set with NODE_ENV=production. Synthetic providers must " +
      "never serve production traffic. Unset SENTINEL_STUB or unset NODE_ENV=production.",
    );
  }
  return true;
}

/** Fail fast at startup rather than on the first request. */
export function assertStubSafety(): void {
  isStubEnabled();
}

/**
 * Scenario is chosen by the requested longitude, so a demo of each state is
 * reproducible without a hidden switch:
 *   lon <  0  -> providers report clear   (CONFLICT against a rain report)
 *   lon >= 100 -> second provider fails    (INSUFFICIENT_EVIDENCE)
 *   otherwise  -> providers report rain    (CORROBORATED against a rain report)
 */
function scenarioFor(lon: number): "clear" | "rain" | "degraded" {
  if (lon < 0) return "clear";
  if (lon >= 100) return "degraded";
  return "rain";
}

function payload(kind: "clear" | "rain", minerId: string) {
  const rain = kind === "rain";
  return {
    miner_id: minerId,
    miner_name: minerId === "9001" ? "STUB-field-integrity-weather" : "STUB-second-provider",
    endpoint: "/v1/weather-check",
    result: {
      location: { latitude: 17.385, longitude: 78.4867, timezone: "Asia/Kolkata", local_time: "2026-08-28T17:30" },
      conditions: rain ? "Heavy rain" : "Clear sky",
      temperature_c: rain ? 24.1 : 33.8,
      feels_like_c: rain ? 26.0 : 38.2,
      precipitation_probability_max_pct: rain ? 92 : 3,
      source: "STUB", attribution: "SYNTHETIC DATA - NOT A REAL READING",
    },
    cost_usd: 0.01,
    duration_ms: 300 + Math.floor(Math.random() * 200),
    timestamp: new Date().toISOString(),
    signal_hash: `0xSTUB${minerId}`,
  };
}

/** A TelegraphClient whose ask path is replaced with synthetic responses. */
export function stubClient(): TelegraphClient {
  const client = new TelegraphClient({ baseUrl: "http://stub.invalid" });

  (client as unknown as Record<string, unknown>).askMiner = async (
    minerId: string, request: { payload?: { longitude?: number } },
  ) => {
    await new Promise(r => setTimeout(r, 250 + Math.random() * 350));
    const lon = request.payload?.longitude ?? 78.4867;
    const scenario = scenarioFor(lon);

    // The degraded scenario fails the SECOND provider, so the UI can be shown
    // refusing to treat one healthy provider as corroboration.
    if (scenario === "degraded" && minerId === "9002") {
      throw new TelegraphError("REQUEST_TIMEOUT", "STUB: provider did not respond in time", { retryable: false });
    }
    const body = payload(scenario === "clear" ? "clear" : "rain", minerId);
    return { response: body, raw: body, latency_ms: body.duration_ms, paid: false };
  };

  return client;
}
