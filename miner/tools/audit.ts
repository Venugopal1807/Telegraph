/**
 * End-to-end consistency audit: miner.yaml <-> service <-> Open-Meteo.
 *
 * The YAML is public, hashed on-chain, and read by agents deciding whether to
 * route to us. Anything it promises that the service does not deliver is a
 * false advertisement that we cannot quietly fix later — the hash is committed.
 *
 * Offline. Verifies declarations against code, not against a live upstream.
 */
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { validateMinerDocument } from "./schema.js";
import { sha256Hex, cidV1Raw } from "./hash.js";
import { DEFAULT_YAML_PATH, resolveFromRepo } from "./paths.js";
import { normalize, MAX_HOURLY_HOURS } from "../service/src/normalize.js";
import { buildUrl } from "../service/src/openmeteo.js";
import { parseQuery } from "../service/src/server.js";

let failures = 0;
const check = (name: string, ok: boolean, detail: string): void => {
  if (!ok) failures++;
  console.log(`  ${ok ? "OK  " : "FAIL"} ${name.padEnd(46)} ${detail}`);
};

const bytes = readFileSync(resolveFromRepo(DEFAULT_YAML_PATH));
const doc = parse(bytes.toString("utf8")) as Record<string, any>;

console.log("Miner chain audit\n");
console.log(`  yaml    ${DEFAULT_YAML_PATH}  ${bytes.length} bytes`);
console.log(`  sha256  ${sha256Hex(bytes)}`);
console.log(`  cid     ${cidV1Raw(bytes)}\n`);

console.log("SCHEMA");
const schema = validateMinerDocument(doc);
check("passes documented schema", schema.valid, `${schema.errors.length} errors, ${schema.warnings.length} warnings`);
for (const e of schema.errors) console.log(`       ${e}`);

console.log("\nBYTES");
check("pure ASCII", bytes.every(b => b < 128), "no re-encoding risk");
check("LF only", !bytes.includes(0x0d), "no CRLF");
check("single trailing newline",
  bytes[bytes.length - 1] === 0x0a && bytes[bytes.length - 2] !== 0x0a, "");

console.log("\nROUTING  yaml -> service");
const ep = doc.endpoints[0];
check("one endpoint declared", doc.endpoints.length === 1, `${doc.endpoints.length}`);
check("external_path matches service route", ep.external_path === "/v1/weather-check", ep.external_path);
check("method is GET", ep.method === "GET", ep.method);
const placeholder = String(doc.base_url).includes(".invalid");
check("base_url is deployable", !placeholder, placeholder ? "PLACEHOLDER — deploy first" : doc.base_url);

console.log("\nPARAMETERS  yaml input_schema -> service parseQuery");
const declared = Object.keys(doc.input_schema.properties).sort();
check("declares exactly latitude/longitude/hours",
  declared.join(",") === "hours,latitude,longitude", declared.join(", "));
for (const [q, shouldPass] of [
  ["latitude=52.52&longitude=13.41", true],
  ["latitude=52.52&longitude=13.41&hours=24", true],
  ["latitude=52.52", false],
  ["latitude=91&longitude=0", false],
  ["latitude=0&longitude=181", false],
  ["latitude=0&longitude=0&hours=25", false],
  ["latitude=abc&longitude=0", false],
] as const) {
  let passed = true;
  try { parseQuery(new URLSearchParams(q)); } catch { passed = false; }
  check(`service ${shouldPass ? "accepts" : "rejects"} ${q}`, passed === shouldPass, "");
}
check("hours ceiling matches MAX_HOURLY_HOURS",
  doc.input_schema.properties.hours.maximum === MAX_HOURLY_HOURS, String(MAX_HOURLY_HOURS));

console.log("\nUPSTREAM  service -> Open-Meteo");
const url = decodeURIComponent(buildUrl({ latitude: 35.68, longitude: 139.65 }));
for (const frag of [
  "temperature_2m", "apparent_temperature", "relative_humidity_2m", "weather_code",
  "wind_speed_10m", "temperature_2m_max", "temperature_2m_min",
  "precipitation_probability_max", "temperature_unit=celsius", "timezone=auto",
]) check(`requests ${frag}`, url.includes(frag), "");
check("bounds the hourly window", url.includes(`forecast_hours=${MAX_HOURLY_HOURS}`), "");

console.log("\nRESPONSE  service -> yaml output_schema");
const sample = normalize({
  latitude: 35.68, longitude: 139.65, timezone: "Asia/Tokyo",
  current_units: { temperature_2m: "°C" },
  current: { time: "2026-08-28T22:00", temperature_2m: 30.9, apparent_temperature: 38.9,
             relative_humidity_2m: 83, weather_code: 2, wind_speed_10m: 11.2 },
  daily: { time: ["2026-08-28"], temperature_2m_max: [30.6], temperature_2m_min: [25.0],
           precipitation_probability_max: [64] },
  hourly: { time: ["t"], temperature_2m: [25, 31] },
}, { hours: 2 });
const declaredOut = Object.keys(doc.output_schema.properties);
const actual = Object.keys(sample);
check("service returns nothing undeclared",
  actual.every(k => declaredOut.includes(k)), actual.filter(k => !declaredOut.includes(k)).join(", ") || "—");
check("yaml declares nothing unreturned",
  declaredOut.every(k => actual.includes(k)), declaredOut.filter(k => !actual.includes(k)).join(", ") || "—");
for (const p of ["temperature", "feels_like", "today_high", "today_low", "forecast_24h_high", "forecast_24h_low"]) {
  check(`${p} in both C and F`,
    sample[`${p}_c` as keyof typeof sample] !== undefined && sample[`${p}_f` as keyof typeof sample] !== undefined, "");
}
check("label_field resolves", sample[doc.semantics.signal_mapping.label_field as keyof typeof sample] !== undefined,
  doc.semantics.signal_mapping.label_field);
check("conditions rendered in words", sample.conditions === "Partly cloudy", String(sample.conditions));
check("no Kelvin anywhere", !/kelvin/i.test(JSON.stringify(sample) + bytes.toString()), "");
check("response stays compact", JSON.stringify(sample).length < 900, `${JSON.stringify(sample).length} bytes`);

console.log("\nFAILURE HANDLING");
for (const [name, payload] of [
  ["upstream in-body error", { error: true, reason: "Latitude must be in range" }],
  ["payload with no coordinates", { current: { temperature_2m: 20 } }],
  ["non-object payload", "text"],
  ["non-Celsius upstream", { latitude: 1, longitude: 2, current_units: { temperature_2m: "K" }, current: {} }],
] as const) {
  let threw = false;
  try { normalize(payload); } catch { threw = true; }
  check(`rejects ${name}`, threw, "");
}
const partial = normalize({ latitude: 1, longitude: 2, timezone: "UTC", current: {} });
check("missing readings become null, not zero",
  partial.temperature_c === null && partial.today_high_c === null, "");

console.log(`\n${"-".repeat(72)}`);
if (failures > 0) {
  console.log(`  ${failures} FAILURE(S) — the YAML and the service disagree.`);
  process.exit(1);
}
console.log("  Chain consistent. Remaining gate: deploy, then re-run with a real base_url.");
