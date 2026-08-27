/**
 * Open-Meteo client. One upstream call serves every observed WEATHER_CHECK
 * question shape: present conditions, apparent temperature, same-day high/low,
 * precipitation probability, and a bounded hourly series.
 */
import { UpstreamError, MAX_HOURLY_HOURS } from "./normalize.js";

export const UPSTREAM_BASE = process.env.OPEN_METEO_BASE_URL ?? "https://api.open-meteo.com";
const TIMEOUT_MS = Number(process.env.UPSTREAM_TIMEOUT_MS ?? 8000);

const CURRENT = ["temperature_2m", "apparent_temperature", "relative_humidity_2m", "weather_code", "wind_speed_10m"];
const DAILY = ["temperature_2m_max", "temperature_2m_min", "precipitation_probability_max"];
const HOURLY = ["temperature_2m"];

export interface Query {
  latitude: number;
  longitude: number;
  hours?: number;
}

export function buildUrl(q: Query, base = UPSTREAM_BASE): string {
  const p = new URLSearchParams({
    latitude: String(q.latitude),
    longitude: String(q.longitude),
    current: CURRENT.join(","),
    daily: DAILY.join(","),
    hourly: HOURLY.join(","),
    forecast_days: "2",          // 2 days so a 24h window from "now" is always covered
    forecast_hours: String(MAX_HOURLY_HOURS),
    temperature_unit: "celsius", // explicit: never inherit an upstream default
    wind_speed_unit: "kmh",
    timezone: "auto",            // resolves the IANA zone; timestamps become local
  });
  return `${base.replace(/\/$/, "")}/v1/forecast?${p}`;
}

export async function fetchUpstream(q: Query, fetchImpl: typeof fetch = fetch): Promise<unknown> {
  const url = buildUrl(q);
  let res: Response;
  try {
    res = await fetchImpl(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const e = err as Error;
    throw e.name === "TimeoutError"
      ? new UpstreamError("UPSTREAM_TIMEOUT", `upstream did not respond within ${TIMEOUT_MS}ms`, 504)
      : new UpstreamError("UPSTREAM_UNREACHABLE", `could not reach upstream: ${e.message}`, 502);
  }

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new UpstreamError("INVALID_PAYLOAD", "upstream returned a body that is not valid JSON");
  }

  if (!res.ok) {
    const reason = (body as Record<string, unknown> | null)?.reason;
    throw new UpstreamError("UPSTREAM_REJECTED", typeof reason === "string" ? reason : `upstream returned HTTP ${res.status}`, 502);
  }
  return body;
}
