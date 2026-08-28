/**
 * Turning any miner's weather answer into one comparable shape.
 *
 * Miners return whatever their upstream returns — our own flat contract, a
 * WeatherAPI-style nested `current`, Open-Meteo's `current.temperature_2m`, or
 * ERA5 variable codes. This finds what it can and leaves the rest null.
 *
 * The rule: never fabricate. A value we cannot find stays null, and the
 * decision engine treats a null as missing evidence rather than agreement.
 */
import type { ProviderSignal } from "../../app/server/src/signals.js";

/** Resolve a dot-path, tolerating arrays and absent branches. */
function at(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((node, key) => {
    if (node === null || node === undefined) return undefined;
    if (Array.isArray(node)) {
      const i = Number(key);
      return Number.isInteger(i) ? node[i] : undefined;
    }
    if (typeof node === "object") return (node as Record<string, unknown>)[key];
    return undefined;
  }, obj);
}

function firstNumber(obj: unknown, paths: string[]): number | null {
  for (const p of paths) {
    const v = at(obj, p);
    if (typeof v === "number" && Number.isFinite(v)) return v;
    // Some upstreams stringify numerics.
    if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  }
  return null;
}

function firstString(obj: unknown, paths: string[]): string | null {
  for (const p of paths) {
    const v = at(obj, p);
    if (typeof v === "string" && v.trim() !== "") return v.trim();
  }
  return null;
}

/**
 * Kelvin guard.
 *
 * The openweathermap miner surfaced Kelvin with no unit field and the
 * conversion layer rendered it "303.2°F (151°C)", costing it an epoch. Any
 * plausible earth-surface temperature above 150 is Kelvin mislabelled, so
 * convert rather than propagate a nonsense reading.
 */
function asCelsius(value: number | null): number | null {
  if (value === null) return null;
  if (value > 150 && value < 400) return Math.round((value - 273.15) * 10) / 10;
  return value;
}

const TEMP_C = [
  "temperature_c",                 // our miner
  "current.temp_c",                // WeatherAPI shape
  "current.temperature_2m",        // raw Open-Meteo
  "temperature", "temp_c", "main.temp",
];
const FEELS_C = [
  "feels_like_c", "current.feelslike_c", "current.apparent_temperature",
  "apparent_temperature", "main.feels_like",
];
const CONDITION = [
  "conditions",                    // our miner
  "current.condition.text",        // WeatherAPI shape
  "weather.0.description",         // OpenWeatherMap shape
  "condition", "summary",
];
const PRECIP_PCT = [
  "precipitation_probability_max_pct", "precipitation_probability_pct",
  "daily.precipitation_probability_max.0", "current.precip_probability",
];
const OBSERVED_AT = [
  "location.local_time", "current.time", "current.last_updated", "observed_at", "time",
];

export interface NormalizeInput {
  /** Miner slug as Telegraph reported it. */
  provider: string;
  providerId?: string;
  /** The miner's `result` payload, unmodified. */
  result: unknown;
  signalHash?: string;
  latencyMs?: number;
}

/** Extract a comparable signal. Absent fields stay null — never invented. */
export function toProviderSignal(input: NormalizeInput): ProviderSignal {
  const r = input.result;
  const signal: ProviderSignal = {
    provider: input.provider,
    condition_text: firstString(r, CONDITION),
    temperature_c: asCelsius(firstNumber(r, TEMP_C)),
    feels_like_c: asCelsius(firstNumber(r, FEELS_C)),
    precipitation_probability_pct: firstNumber(r, PRECIP_PCT),
    observed_at: firstString(r, OBSERVED_AT),
  };
  if (input.providerId !== undefined) signal.provider_id = input.providerId;
  if (input.signalHash !== undefined) signal.signal_hash = input.signalHash;
  if (input.latencyMs !== undefined) signal.latency_ms = input.latencyMs;
  return signal;
}
