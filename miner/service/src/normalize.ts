/**
 * Open-Meteo → Telegraph WEATHER_CHECK response.
 *
 * Pure and deterministic: no network, no clock, no randomness. The same
 * upstream payload always produces the same output, which is what a
 * deterministic (Tier A) intent needs.
 *
 * Why this layer exists at all: the Telegraph YAML standard has no HTTP
 * response transform, so a direct Open-Meteo wrap would expose
 * `current.temperature_2m` and a single unit. The observed evaluation records
 * show that shape scoring near zero.
 */
import { describeWeatherCode } from "./wmo.js";

/** Hard ceiling on the hourly series. Zeus returned 361 hours and ranked last. */
export const MAX_HOURLY_HOURS = 24;

export class UpstreamError extends Error {
  constructor(readonly code: string, message: string, readonly status = 502) {
    super(message);
    this.name = "UpstreamError";
  }
}

export interface HourlyPoint {
  time: string;
  temperature_c: number;
  temperature_f: number;
}

export interface WeatherCheckResponse {
  location: {
    latitude: number;
    longitude: number;
    timezone: string;
    local_time: string;
  };
  conditions: string | null;
  temperature_c: number | null;
  temperature_f: number | null;
  feels_like_c: number | null;
  feels_like_f: number | null;
  relative_humidity_pct: number | null;
  wind_speed_kmh: number | null;
  today_high_c: number | null;
  today_high_f: number | null;
  today_low_c: number | null;
  today_low_f: number | null;
  forecast_24h_high_c: number | null;
  forecast_24h_high_f: number | null;
  forecast_24h_low_c: number | null;
  forecast_24h_low_f: number | null;
  precipitation_probability_max_pct: number | null;
  hourly_temperature?: HourlyPoint[];
  source: string;
  attribution: string;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Celsius → Fahrenheit, rounded to one decimal. Null propagates. */
export function cToF(c: number | null): number | null {
  return c === null ? null : round1(c * 9 / 5 + 32);
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? round1(v) : null;
}

function int(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null;
}

function firstOf(arr: unknown): number | null {
  return Array.isArray(arr) ? num(arr[0]) : null;
}

/**
 * Open-Meteo reports temperature in whatever `temperature_unit` was requested.
 * We always request Celsius, and refuse anything else rather than silently
 * mislabelling — an upstream unit surprise is exactly what cost the
 * openweathermap miner its epoch (Kelvin rendered as "303.2°F (151°C)").
 */
function assertCelsius(units: unknown): void {
  if (units && typeof units === "object") {
    const u = (units as Record<string, unknown>).temperature_2m;
    if (typeof u === "string" && !u.includes("C")) {
      throw new UpstreamError(
        "UNEXPECTED_UNIT",
        `upstream reported temperature in "${u}"; this miner only serves Celsius-sourced data`,
      );
    }
  }
}

export interface NormalizeOptions {
  /** Include an hourly series, clamped to [1, MAX_HOURLY_HOURS]. */
  hours?: number;
}

export function normalize(raw: unknown, opts: NormalizeOptions = {}): WeatherCheckResponse {
  if (!raw || typeof raw !== "object") {
    throw new UpstreamError("INVALID_PAYLOAD", "upstream returned a non-object payload");
  }
  const r = raw as Record<string, any>;

  // Open-Meteo signals failure with {error: true, reason: "..."}.
  if (r.error === true) {
    throw new UpstreamError("UPSTREAM_REJECTED", String(r.reason ?? "upstream reported an error"), 502);
  }
  if (typeof r.latitude !== "number" || typeof r.longitude !== "number") {
    throw new UpstreamError("INVALID_PAYLOAD", "upstream payload is missing coordinates");
  }

  assertCelsius(r.current_units);
  assertCelsius(r.daily_units);
  assertCelsius(r.hourly_units);

  const cur = (r.current ?? {}) as Record<string, unknown>;
  const daily = (r.daily ?? {}) as Record<string, unknown>;
  const hourly = (r.hourly ?? {}) as Record<string, unknown>;

  const temperature_c = num(cur.temperature_2m);
  const feels_like_c = num(cur.apparent_temperature);
  const today_high_c = firstOf(daily.temperature_2m_max);
  const today_low_c = firstOf(daily.temperature_2m_min);

  // 24h window is DERIVED from the hourly series — Open-Meteo does not
  // provide it. This is one of the reasons a declarative wrap cannot produce
  // the response contract the evaluation evidence calls for.
  const hourlyTemps = Array.isArray(hourly.temperature_2m)
    ? (hourly.temperature_2m as unknown[]).slice(0, MAX_HOURLY_HOURS).filter((n): n is number => typeof n === "number" && Number.isFinite(n))
    : [];
  const forecast_24h_high_c = hourlyTemps.length ? round1(Math.max(...hourlyTemps)) : null;
  const forecast_24h_low_c = hourlyTemps.length ? round1(Math.min(...hourlyTemps)) : null;

  const out: WeatherCheckResponse = {
    location: {
      latitude: r.latitude,
      longitude: r.longitude,
      timezone: typeof r.timezone === "string" ? r.timezone : "UTC",
      local_time: typeof cur.time === "string" ? cur.time : "",
    },
    conditions: describeWeatherCode(cur.weather_code),
    temperature_c,
    temperature_f: cToF(temperature_c),
    feels_like_c,
    feels_like_f: cToF(feels_like_c),
    relative_humidity_pct: int(cur.relative_humidity_2m),
    wind_speed_kmh: num(cur.wind_speed_10m),
    today_high_c,
    today_high_f: cToF(today_high_c),
    today_low_c,
    today_low_f: cToF(today_low_c),
    forecast_24h_high_c,
    forecast_24h_high_f: cToF(forecast_24h_high_c),
    forecast_24h_low_c,
    forecast_24h_low_f: cToF(forecast_24h_low_c),
    precipitation_probability_max_pct: (() => {
      const v = firstOf(daily.precipitation_probability_max);
      return v === null ? null : Math.round(v);
    })(),
    source: "Open-Meteo",
    attribution: "Weather data by Open-Meteo.com, CC BY 4.0",
  };

  if (opts.hours !== undefined) {
    const n = Math.max(1, Math.min(MAX_HOURLY_HOURS, Math.floor(opts.hours)));
    const times = Array.isArray(hourly.time) ? (hourly.time as unknown[]) : [];
    out.hourly_temperature = hourlyTemps.slice(0, n).map((c, i) => ({
      time: typeof times[i] === "string" ? (times[i] as string) : "",
      temperature_c: round1(c),
      temperature_f: cToF(c)!,
    }));
  }
  return out;
}
