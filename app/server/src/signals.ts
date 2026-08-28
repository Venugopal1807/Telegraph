/**
 * Turning a weather answer — from a miner or from an operator's own words —
 * into something comparable.
 *
 * Both sides reduce to the same small vocabulary so the comparison is
 * symmetric and explainable. Anything we cannot classify becomes UNKNOWN,
 * which is never treated as agreement.
 */

export type ConditionClass = "PRECIPITATION" | "CLEAR" | "CLOUDY" | "FOG" | "UNKNOWN";
export type Intensity = "LIGHT" | "MODERATE" | "HEAVY" | "UNSPECIFIED";

export interface ProviderSignal {
  /** Miner slug as Telegraph reported it. */
  provider: string;
  /** Numeric miner id, when the response carried one. */
  provider_id?: string;
  condition_text: string | null;
  temperature_c: number | null;
  feels_like_c: number | null;
  precipitation_probability_pct: number | null;
  /** Timestamp the provider says the reading applies to. */
  observed_at: string | null;
  /** Telegraph's signal hash, when present. */
  signal_hash?: string;
  latency_ms?: number;
}

// No trailing \b on these stems: real weather text compounds them, and our own
// WMO map emits "Thunderstorm", "Moderate snowfall" and "Slight rain showers".
// A trailing boundary silently failed to match every one of those.
const PRECIP = /\b(rain|drizzle|shower|snow|sleet|hail|storm|thunder|precipitat|downpour|monsoon)/i;
const CLEAR = /\b(clear|sunny|fair|cloudless)/i;
// "cloudless" starts with "cloud" — exclude it, or clear skies read as cloudy.
// "mainly clear" (WMO 1) is mostly clear sky, so it must NOT live here — it
// would suppress the CLEAR branch and read as cloudy.
const CLOUD = /\b(?!cloudless)(cloud|overcast|partly)/i;
const FOG = /\b(fog|mist|haze|rime)/i;

const HEAVY = /\b(heavy|violent|torrential|severe|extreme|intense)\b/i;
const LIGHT = /\b(light|slight|drizzle|weak|patchy)\b/i;
const MODERATE = /\b(moderate)\b/i;

/**
 * Classify free text into a condition class.
 *
 * Order matters: precipitation wins over cloud, because "heavy rain with
 * cloud" is a precipitation report. Fog is checked before cloud for the same
 * reason.
 */
export function classifyCondition(text: string | null | undefined): ConditionClass {
  if (!text || !text.trim()) return "UNKNOWN";
  if (PRECIP.test(text)) return "PRECIPITATION";
  if (FOG.test(text)) return "FOG";
  if (CLEAR.test(text) && !CLOUD.test(text)) return "CLEAR";
  if (CLOUD.test(text)) return "CLOUDY";
  if (CLEAR.test(text)) return "CLEAR";
  return "UNKNOWN";
}

export function classifyIntensity(text: string | null | undefined): Intensity {
  if (!text) return "UNSPECIFIED";
  if (HEAVY.test(text)) return "HEAVY";
  if (MODERATE.test(text)) return "MODERATE";
  if (LIGHT.test(text)) return "LIGHT";
  return "UNSPECIFIED";
}

/**
 * A provider's effective condition class.
 *
 * A high precipitation probability alone is NOT precipitation — it is a
 * forecast of it. We only let probability *promote* an unclassifiable
 * condition, never override a stated one.
 */
export function providerConditionClass(signal: ProviderSignal, precipThresholdPct = 70): ConditionClass {
  const stated = classifyCondition(signal.condition_text);
  if (stated !== "UNKNOWN") return stated;
  const p = signal.precipitation_probability_pct;
  return p !== null && p >= precipThresholdPct ? "PRECIPITATION" : "UNKNOWN";
}

/** A signal is usable only if it carries something we can actually compare. */
export function isUsable(signal: ProviderSignal): boolean {
  return providerConditionClass(signal) !== "UNKNOWN" || signal.temperature_c !== null;
}
