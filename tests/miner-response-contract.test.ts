import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { resolveFromRepo, DEFAULT_YAML_PATH } from "../miner/tools/paths.js";

/**
 * Locks the response-contract decisions to the live epoch-283/284/286 evidence.
 *
 * Observed (operator-run GET /scores?intent=WEATHER_CHECK):
 *   283  weatherapi 0.7676 · skywire 0.6374 · openweathermap 0.0184
 *        verity 0.0163 · zeus 0.0162
 *   284  every miner 0.0136–0.0174   286  every miner 0.0141–0.0190   285 empty
 *
 * Three findings drive these tests:
 *  1. skywire (0.6374) and verity (0.0163) share the SAME upstream (Open-Meteo)
 *     and differ 39x — so presentation, not provider, moves the score.
 *  2. openweathermap surfaced Kelvin, which the conversion layer mislabelled as
 *     "303.2°F (151°C)" and scored 0.0184 despite naming the place. Units must
 *     be unambiguous in the response.
 *  3. Zeus HAD the hourly data epoch 286 asked for and still scored last,
 *     because its answer was raw variable codes (2t/100u/ssrd) in Kelvin.
 */

const raw = readFileSync(resolveFromRepo(DEFAULT_YAML_PATH), "utf8");
const doc = parse(raw) as Record<string, any>;
const current = doc.endpoints.find((e: any) => e.path === "/current");
const props = doc.input_schema.properties;
const outCurrent = doc.output_schema.properties.current.properties;

describe("answers the observed WEATHER_CHECK question shape", () => {
  // Epoch 283 asked for current temp + "feels like" + today's high/low.
  // verity omitted feels-like and scored 0.0163; skywire included it → 0.6374.
  it("defaults to requesting apparent_temperature", () => {
    expect(props.current.default).toContain("apparent_temperature");
  });

  it("declares apparent_temperature in the output contract", () => {
    expect(outCurrent).toHaveProperty("apparent_temperature");
  });

  it("defaults to requesting same-day high and low", () => {
    expect(props.daily.default).toContain("temperature_2m_max");
    expect(props.daily.default).toContain("temperature_2m_min");
  });

  // Epoch 286 asked for a 24h hourly series; nobody presented one usably.
  it("supports an hourly series, off by default so responses stay small", () => {
    expect(props).toHaveProperty("hourly");
    expect(props.hourly.default).toBe("");
  });

  it("bounds the series by defaulting forecast_days to 1", () => {
    expect(props.forecast_days.default).toBe(1);
    expect(props.forecast_days.maximum).toBe(16);
  });

  it("names all three asked-for quantities in the endpoint description", () => {
    const d = current.description.toLowerCase();
    expect(d).toContain("apparent_temperature");
    expect(d).toContain("temperature_2m_max");
    expect(d).toContain("hourly");
  });
});

describe("gives the conversion layer an unambiguous reading", () => {
  // The 39x skywire/verity gap tracks place-name vs bare coordinates.
  it("defaults timezone to auto, so responses carry a geographic anchor", () => {
    expect(props.timezone.default).toBe("auto");
    expect(doc.output_schema.properties.timezone.description).toMatch(/Asia\/Tokyo|IANA/);
  });

  // openweathermap's Kelvin was mislabelled as °F and cost it the epoch.
  it("declares a units object for every data block", () => {
    for (const block of ["current_units", "daily_units", "hourly_units"]) {
      expect(doc.output_schema.properties).toHaveProperty(block);
    }
  });

  it("states Celsius explicitly and never mentions Kelvin", () => {
    expect(doc.output_schema.properties.current_units.description).toMatch(/Celsius/i);
    expect(raw).not.toMatch(/kelvin/i);
  });

  // Zeus's raw ERA5 codes converted into an unusable answer.
  it("uses readable field names, not opaque variable codes", () => {
    for (const opaque of ["2t", "100u", "100v", "ssrd"]) {
      expect(Object.keys(outCurrent)).not.toContain(opaque);
    }
    expect(Object.keys(outCurrent)).toContain("temperature_2m");
  });
});

describe("stays compact", () => {
  it("declares no more than eight current-condition fields", () => {
    expect(Object.keys(outCurrent).length).toBeLessThanOrEqual(8);
  });

  it("keeps the whole YAML under 12 KB", () => {
    expect(Buffer.byteLength(raw)).toBeLessThan(12_000);
  });
});

describe("registration invariants still hold", () => {
  it("keeps WEATHER_CHECK as a declared intent", () => {
    expect(doc.semantics.supported_intents).toContain("WEATHER_CHECK");
  });

  it("keeps the floor at the 0.01 USDC network minimum", () => {
    expect(doc.on_chain.min_price_usdc).toBe(0.01);
  });

  it("keeps signal_mapping to the three permitted keys", () => {
    expect(Object.keys(doc.semantics.signal_mapping).every(
      k => ["label_field", "confidence_field", "reason_field"].includes(k),
    )).toBe(true);
  });
});
