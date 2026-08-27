import { describe, it, expect } from "vitest";
import { normalize, cToF, UpstreamError, MAX_HOURLY_HOURS } from "../miner/service/src/normalize.js";
import { buildUrl } from "../miner/service/src/openmeteo.js";
import { parseQuery, BadRequest } from "../miner/service/src/server.js";
import { describeWeatherCode } from "../miner/service/src/wmo.js";

/**
 * Fixture shaped like a real Open-Meteo reply for Tokyo, with values near the
 * epoch-283 ground truth (current ~30C, feels-like ~39C, high 31C, low 25C).
 * A fixture, never presented as a live call.
 */
function upstream(over: Record<string, any> = {}) {
  const hours = Array.from({ length: 48 }, (_, i) => 25 + (i % 7));
  return {
    latitude: 35.68, longitude: 139.65, timezone: "Asia/Tokyo",
    current_units: { temperature_2m: "°C", apparent_temperature: "°C", wind_speed_10m: "km/h" },
    current: { time: "2026-08-26T22:00", temperature_2m: 30.94, apparent_temperature: 38.87,
               relative_humidity_2m: 83.4, weather_code: 2, wind_speed_10m: 11.23 },
    daily_units: { temperature_2m_max: "°C" },
    daily: { time: ["2026-08-26"], temperature_2m_max: [30.6], temperature_2m_min: [25.0],
             precipitation_probability_max: [64] },
    hourly_units: { temperature_2m: "°C" },
    hourly: { time: Array.from({ length: 48 }, (_, i) => `2026-08-26T${String(i % 24).padStart(2, "0")}:00`),
              temperature_2m: hours },
    ...over,
  };
}

describe("2. required response fields", () => {
  const r = normalize(upstream());
  it.each([
    "temperature_c", "temperature_f", "feels_like_c", "feels_like_f",
    "today_high_c", "today_high_f", "today_low_c", "today_low_f",
    "forecast_24h_high_c", "forecast_24h_high_f", "forecast_24h_low_c", "forecast_24h_low_f",
    "precipitation_probability_max_pct", "conditions", "source", "attribution",
  ])("exposes %s", (f) => expect(r).toHaveProperty(f));

  it("carries a geographic anchor, not bare coordinates alone", () => {
    expect(r.location.timezone).toBe("Asia/Tokyo");
    expect(r.location.local_time).toBe("2026-08-26T22:00");
  });

  it("attributes Open-Meteo, satisfying CC BY 4.0", () => {
    expect(r.attribution).toMatch(/Open-Meteo/);
    expect(r.attribution).toMatch(/CC BY 4\.0/);
  });
});

describe("3. unit consistency", () => {
  const r = normalize(upstream());
  it.each([
    ["temperature", r.temperature_c, r.temperature_f],
    ["feels_like", r.feels_like_c, r.feels_like_f],
    ["today_high", r.today_high_c, r.today_high_f],
    ["today_low", r.today_low_c, r.today_low_f],
  ])("%s: F is the exact conversion of C", (_n, c, f) => {
    expect(f).toBeCloseTo(c! * 9 / 5 + 32, 1);
  });

  it("converts a known pair exactly", () => {
    expect(cToF(0)).toBe(32);
    expect(cToF(100)).toBe(212);
  });

  it("propagates null rather than inventing a value", () => {
    expect(cToF(null)).toBeNull();
    const r2 = normalize(upstream({ current: { time: "t", temperature_2m: 20 } }));
    expect(r2.feels_like_c).toBeNull();
    expect(r2.feels_like_f).toBeNull();
  });

  // The failure that cost openweathermap its epoch: Kelvin rendered as °F.
  it("refuses a non-Celsius upstream instead of mislabelling it", () => {
    expect(() => normalize(upstream({ current_units: { temperature_2m: "K" } })))
      .toThrow(UpstreamError);
  });
});

describe("4. forecast bounds & 9. no uncontrolled array size", () => {
  it("omits the hourly series unless asked", () => {
    expect(normalize(upstream()).hourly_temperature).toBeUndefined();
  });

  it("caps the series at 24 even when more is requested", () => {
    const r = normalize(upstream(), { hours: 999 });
    expect(r.hourly_temperature).toHaveLength(MAX_HOURLY_HOURS);
  });

  it("caps at 24 even when the upstream returns 48", () => {
    const r = normalize(upstream(), { hours: 24 });
    expect(r.hourly_temperature!.length).toBeLessThanOrEqual(MAX_HOURLY_HOURS);
  });

  it("honours a smaller request", () => {
    expect(normalize(upstream(), { hours: 6 }).hourly_temperature).toHaveLength(6);
  });

  it("derives the 24h window from at most 24 hourly points", () => {
    const r = normalize(upstream());
    expect(r.forecast_24h_high_c).toBe(31);
    expect(r.forecast_24h_low_c).toBe(25);
  });
});

describe("5. missing / invalid upstream data", () => {
  it("rejects Open-Meteo's in-body error shape", () => {
    expect(() => normalize({ error: true, reason: "Latitude must be in range of -90 to 90" }))
      .toThrow(/Latitude must be in range/);
  });

  it("rejects a payload with no coordinates", () => {
    expect(() => normalize({ current: { temperature_2m: 20 } })).toThrow(UpstreamError);
  });

  it.each([null, undefined, 42, "text", []])("rejects a non-object payload: %s", (v) => {
    expect(() => normalize(v)).toThrow(UpstreamError);
  });

  it("returns nulls, not zeros, for absent measurements", () => {
    const r = normalize({ latitude: 1, longitude: 2, timezone: "UTC", current: {} });
    expect(r.temperature_c).toBeNull();
    expect(r.today_high_c).toBeNull();
    expect(r.forecast_24h_high_c).toBeNull();
  });

  it("drops non-finite hourly values rather than emitting NaN", () => {
    const r = normalize(upstream({ hourly: { time: ["a", "b", "c"], temperature_2m: [20, null, 30] } }), { hours: 5 });
    expect(r.hourly_temperature!.every(p => Number.isFinite(p.temperature_c))).toBe(true);
  });
});

describe("6. deterministic normalization", () => {
  it("is byte-identical across repeated calls", () => {
    const a = JSON.stringify(normalize(upstream(), { hours: 12 }));
    const b = JSON.stringify(normalize(upstream(), { hours: 12 }));
    expect(a).toBe(b);
  });

  it("rounds to one decimal, so float noise cannot vary the answer", () => {
    expect(normalize(upstream()).temperature_c).toBe(30.9);
    expect(normalize(upstream({ current: { temperature_2m: 30.94999 } })).temperature_c).toBe(30.9);
  });

  it("rounds humidity and precipitation to integers", () => {
    const r = normalize(upstream());
    expect(Number.isInteger(r.relative_humidity_pct!)).toBe(true);
    expect(Number.isInteger(r.precipitation_probability_max_pct!)).toBe(true);
  });
});

describe("7. compact response & 8. no Kelvin-only output", () => {
  it("stays small without an hourly series", () => {
    expect(JSON.stringify(normalize(upstream())).length).toBeLessThan(700);
  });

  it("stays bounded with a full 24h series", () => {
    expect(JSON.stringify(normalize(upstream(), { hours: 24 })).length).toBeLessThan(2500);
  });

  it("never emits Kelvin, and always pairs C with F", () => {
    const s = JSON.stringify(normalize(upstream(), { hours: 24 }));
    expect(s).not.toMatch(/kelvin|_k"|°K/i);
    expect(s).toContain("temperature_c");
    expect(s).toContain("temperature_f");
  });

  it("uses readable names, never opaque upstream codes", () => {
    const keys = Object.keys(normalize(upstream()));
    for (const opaque of ["2t", "100u", "100v", "ssrd", "temperature_2m"]) {
      expect(keys).not.toContain(opaque);
    }
  });

  it("translates the WMO code into words", () => {
    expect(normalize(upstream()).conditions).toBe("Partly cloudy");
    expect(describeWeatherCode(95)).toBe("Thunderstorm");
    expect(describeWeatherCode(4242)).toBeNull(); // never invent a description
  });
});

describe("10. WEATHER_CHECK question coverage", () => {
  // Categories A–F, taken from the live epoch-283/284/286 questions.
  const r = normalize(upstream(), { hours: 24 });
  it.each([
    ["A current weather", () => r.temperature_c !== null && r.conditions !== null],
    ["B feels-like", () => r.feels_like_c !== null && r.feels_like_f !== null],
    ["C today's high/low", () => r.today_high_c !== null && r.today_low_c !== null],
    ["D next-24h range", () => r.forecast_24h_high_c !== null && r.forecast_24h_low_c !== null],
    ["E precipitation chance", () => r.precipitation_probability_max_pct !== null],
    ["F hourly temperature", () => (r.hourly_temperature?.length ?? 0) > 0],
  ])("covers %s", (_n, f) => expect(f()).toBe(true));
});

describe("request validation", () => {
  const q = (s: string) => parseQuery(new URLSearchParams(s));
  it("accepts a valid query", () => {
    expect(q("latitude=35.68&longitude=139.65")).toEqual({ latitude: 35.68, longitude: 139.65 });
  });
  it.each([
    ["", "missing both"], ["latitude=35.68", "missing longitude"],
    ["latitude=91&longitude=0", "latitude out of range"],
    ["latitude=0&longitude=181", "longitude out of range"],
    ["latitude=abc&longitude=0", "non-numeric"],
    ["latitude=0&longitude=0&hours=99", "hours out of range"],
  ])("rejects %s (%s)", (s) => expect(() => q(s)).toThrow(BadRequest));
});

describe("upstream request construction", () => {
  const url = buildUrl({ latitude: 35.68, longitude: 139.65 });
  it.each([
    "current=temperature_2m", "apparent_temperature", "temperature_2m_max",
    "temperature_2m_min", "precipitation_probability_max",
    "temperature_unit=celsius", "timezone=auto",
  ])("requests %s", (frag) => expect(decodeURIComponent(url)).toContain(frag));

  it("bounds the upstream hourly window", () => {
    expect(url).toContain(`forecast_hours=${MAX_HOURLY_HOURS}`);
  });
});
