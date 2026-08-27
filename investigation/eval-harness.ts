/**
 * OFFLINE EVALUATION HARNESS — AN APPROXIMATION, NOT TELEGRAPH'S EVALUATOR.
 *
 * Telegraph's WEATHER_CHECK champion scoring module is not public, and its
 * conversion layer is not documented. This harness measures things we CAN
 * measure — question coverage, unit clarity, compactness, numeric distance from
 * the observed ground truth — against the real epoch-283 record.
 *
 * It does NOT predict a Telegraph score. No number here is a Telegraph score.
 */
import { normalize } from "../miner/service/src/normalize.js";

const Q  = "What is the current temperature and 'feels like' temperature in Tokyo, Japan, and what is the high and low temperature forecast for today?";
const GT = { current_f: 88, feels_f: 102, high_f: 87, low_f: 77 };

// Open-Meteo's model output for Tokyo at that hour, as reported by the two
// Open-Meteo miners in the same epoch (skywire 27C / feels 33C).
const upstream = {
  latitude: 35.68, longitude: 139.65, timezone: "Asia/Tokyo",
  current_units: { temperature_2m: "°C" },
  current: { time: "2026-08-26T22:00", temperature_2m: 27.0, apparent_temperature: 33.0,
             relative_humidity_2m: 83, weather_code: 2, wind_speed_10m: 11.2 },
  daily_units: { temperature_2m_max: "°C" },
  daily: { time: ["2026-08-26"], temperature_2m_max: [30.6], temperature_2m_min: [25.0],
           precipitation_probability_max: [64] },
  hourly_units: { temperature_2m: "°C" },
  hourly: { time: [], temperature_2m: Array.from({length:24},(_,i)=>25+(i%7)) },
};

const ours = normalize(upstream);
console.log("QUESTION\n  " + Q);
console.log("\nGROUND TRUTH (observed, epoch 283)");
console.log(`  current ${GT.current_f}°F · feels-like ${GT.feels_f}°F · high ${GT.high_f}°F · low ${GT.low_f}°F`);

console.log("\nCOVERAGE — does the response contain what was asked?");
const asked = {
  "current temperature": ours.temperature_f,
  "feels-like":          ours.feels_like_f,
  "today's high":        ours.today_high_f,
  "today's low":         ours.today_low_f,
};
for (const [k, v] of Object.entries(asked)) console.log(`  ${v !== null ? "YES" : "no "}  ${k.padEnd(22)} ${v ?? "—"}°F`);
const covered = Object.values(asked).filter(v => v !== null).length;
console.log(`  → ${covered}/4 quantities present`);

console.log("\nNUMERIC DISTANCE (Open-Meteo model vs the observed ground truth)");
for (const [k, got, want] of [["current", ours.temperature_f, GT.current_f],
                              ["feels-like", ours.feels_like_f, GT.feels_f],
                              ["today high", ours.today_high_f, GT.high_f],
                              ["today low", ours.today_low_f, GT.low_f]]) {
  console.log(`  ${k.padEnd(12)} ours ${String(got).padStart(6)}°F  gt ${String(want).padStart(3)}°F  Δ ${Math.abs(got-want).toFixed(1)}°F`);
}

console.log("\nCLARITY");
console.log(`  conditions in words       ${ours.conditions}`);
console.log(`  geographic anchor         ${ours.location.timezone}`);
console.log(`  both units on every temp  ${["temperature","feels_like","today_high","today_low"].every(k=>ours[k+"_c"]!==null&&ours[k+"_f"]!==null)}`);
console.log(`  payload bytes             ${JSON.stringify(ours).length}`);

console.log("\nWHAT THIS DOES AND DOES NOT SHOW");
console.log("  Shows: the response now contains every quantity epoch 283 asked for,");
console.log("         in both units, with conditions in words and a named timezone.");
console.log("  Does NOT show: any Telegraph score. The residual numeric gap is an");
console.log("         Open-Meteo model-vs-observation difference that no response");
console.log("         shaping can close, and it is the main remaining risk.");
