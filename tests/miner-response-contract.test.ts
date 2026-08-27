import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { resolveFromRepo, DEFAULT_YAML_PATH } from "../miner/tools/paths.js";
import { normalize } from "../miner/service/src/normalize.js";
import { parseQuery } from "../miner/service/src/server.js";
import { resolvePath } from "../miner/tools/contract.js";

/**
 * Conformance between miner.yaml and what the service actually returns.
 *
 * The YAML is public, hashed on-chain and read by agents; if it drifts from the
 * service, we advertise a contract we do not honour. These tests fail on drift
 * in either direction.
 *
 * Design decisions are pinned to the live epoch-283/284/286 records — see
 * docs/miner.md.
 */
const raw = readFileSync(resolveFromRepo(DEFAULT_YAML_PATH), "utf8");
const doc = parse(raw) as Record<string, any>;
const declared = doc.output_schema.properties;

const sample = normalize({
  latitude: 35.68, longitude: 139.65, timezone: "Asia/Tokyo",
  current_units: { temperature_2m: "°C" },
  current: { time: "2026-08-26T22:00", temperature_2m: 30.9, apparent_temperature: 38.9,
             relative_humidity_2m: 83, weather_code: 2, wind_speed_10m: 11.2 },
  daily: { time: ["2026-08-26"], temperature_2m_max: [30.6], temperature_2m_min: [25.0],
           precipitation_probability_max: [64] },
  hourly: { time: ["2026-08-26T00:00"], temperature_2m: [25, 28, 31] },
}, { hours: 3 });

describe("YAML ↔ service conformance", () => {
  it("declares every field the service returns", () => {
    const undeclared = Object.keys(sample).filter(k => !(k in declared));
    expect(undeclared).toEqual([]);
  });

  it("returns every field the YAML declares", () => {
    const missing = Object.keys(declared).filter(k => !(k in sample));
    expect(missing).toEqual([]);
  });

  it("routes the declared endpoint to the service's real path", () => {
    expect(doc.endpoints).toHaveLength(1);
    expect(doc.endpoints[0].external_path).toBe("/v1/weather-check");
    expect(doc.endpoints[0].method).toBe("GET");
  });

  it("accepts exactly the parameters input_schema advertises", () => {
    expect(Object.keys(doc.input_schema.properties).sort()).toEqual(["hours", "latitude", "longitude"]);
    expect(doc.input_schema.required.sort()).toEqual(["latitude", "longitude"]);
    expect(() => parseQuery(new URLSearchParams("latitude=1&longitude=2&hours=3"))).not.toThrow();
  });

  it("points signal_mapping.label_field at a field that actually exists", () => {
    const f = doc.semantics.signal_mapping.label_field;
    expect(sample).toHaveProperty(f);
    expect(sample[f as keyof typeof sample]).not.toBeNull();
  });

  it("resolves every on_chain source_path against a real response", () => {
    const groups = doc.on_chain.fields as Record<string, { name: string; source_path: string }[]>;
    for (const entries of Object.values(groups)) {
      for (const e of entries) {
        expect(resolvePath(sample, e.source_path), `${e.name} → ${e.source_path}`).not.toBeUndefined();
      }
    }
  });
});

describe("the response the evidence calls for", () => {
  // Epoch 283 asked current + feels-like + today's high/low; verity omitted
  // feels-like and scored 0.0163, skywire included it and scored 0.6374.
  it.each([
    ["current temperature", "temperature"], ["feels-like", "feels_like"],
    ["today's high", "today_high"], ["today's low", "today_low"],
    ["next-24h high", "forecast_24h_high"], ["next-24h low", "forecast_24h_low"],
  ])("declares %s in both units", (_label, prefix) => {
    expect(declared).toHaveProperty(`${prefix}_c`);
    expect(declared).toHaveProperty(`${prefix}_f`);
  });

  it("declares precipitation chance, asked for in epoch 284", () => {
    expect(declared).toHaveProperty("precipitation_probability_max_pct");
  });

  it("bounds the hourly series in the declared contract", () => {
    expect(doc.input_schema.properties.hours.maximum).toBe(24);
    expect(declared.hourly_temperature.description).toMatch(/at most 24/i);
  });

  // Zeus had the data and ranked last: opaque codes, Kelvin, no place.
  it("names no opaque upstream variable codes anywhere", () => {
    for (const opaque of ["2t", "100u", "100v", "ssrd", "temperature_2m"]) {
      expect(Object.keys(declared)).not.toContain(opaque);
    }
  });

  // openweathermap's Kelvin was rendered "303.2°F (151°C)" and cost it the epoch.
  it("never mentions Kelvin", () => {
    expect(raw).not.toMatch(/kelvin/i);
  });

  it("carries a geographic anchor rather than bare coordinates", () => {
    expect(declared.location.properties.timezone.description).toMatch(/IANA/);
  });
});

describe("registration safety", () => {
  it("keeps base_url unregisterable while the service is undeployed", () => {
    // Guard against registering a placeholder: .invalid can never resolve.
    expect(doc.base_url).toMatch(/\.invalid$/);
  });

  it("keeps WEATHER_CHECK declared and the floor at the network minimum", () => {
    expect(doc.semantics.supported_intents).toContain("WEATHER_CHECK");
    expect(doc.on_chain.min_price_usdc).toBe(0.01);
  });

  it("keeps signal_mapping to the three permitted keys", () => {
    expect(Object.keys(doc.semantics.signal_mapping)
      .every(k => ["label_field", "confidence_field", "reason_field"].includes(k))).toBe(true);
  });

  it("declares upstream quotas below the published free-tier ceilings", () => {
    const daily = doc.limitations.find((l: any) => l.window_seconds === 86400);
    expect(daily.value_num).toBeLessThan(10_000);
  });
});
