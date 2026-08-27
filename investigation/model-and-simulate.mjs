/**
 * LOCAL APPROXIMATION — NOT Telegraph's evaluator.
 * Fits a two-stage model to the real epoch-283 scores, then applies it to the
 * response our CURRENT miner/miner.yaml would produce. Predictions are from my
 * model, never from Telegraph.
 */
import { readFileSync } from "node:fs";
const D = JSON.parse(readFileSync(new URL("./epoch-283-observed.json", import.meta.url)));

const hasPlace  = t => /Tokyo/i.test(t);
const statedC   = t => { const c=t.match(/([\d.]+)\s*°C/); return c?parseFloat(c[1]):null; };
const plausible = t => { const c = statedC(t); return c !== null && c > -60 && c < 60; };
const hasFeels  = t => /feels? like|feeling like|apparent/i.test(t);

console.log("══ TWO-STAGE MODEL FITTED TO THE REAL SCORES ══");
console.log("Stage 1 GATE: converted_answer must name the place AND state a physically plausible °C.");
console.log("Stage 2:      above the gate, rank by numeric accuracy on the primary quantity.\n");
console.log("actual   gate  place  sane°C  feels   miner");
console.log("─".repeat(72));
for (const s of D.scores) {
  const t = s.converted_answer, g = hasPlace(t) && plausible(t);
  console.log(`${s.score.toFixed(4)}   ${(g?"PASS":"fail").padEnd(5)} ${(hasPlace(t)?"Y":"n").padEnd(6)} ` +
              `${(plausible(t)?"Y":"n").padEnd(7)} ${(hasFeels(t)?"Y":"n").padEnd(7)} ${s.miner_slug}`);
}
const above = D.scores.filter(s => hasPlace(s.converted_answer) && plausible(s.converted_answer));
const below = D.scores.filter(s => !(hasPlace(s.converted_answer) && plausible(s.converted_answer)));
console.log(`\n  gate PASS → scores ${above.map(s=>s.score.toFixed(4)).join(", ")}`);
console.log(`  gate FAIL → scores ${below.map(s=>s.score.toFixed(4)).join(", ")}`);
console.log(`  cliff: lowest PASS ${Math.min(...above.map(s=>s.score)).toFixed(4)} vs highest FAIL ${Math.max(...below.map(s=>s.score)).toFixed(4)}` +
            `  = ${(Math.min(...above.map(s=>s.score))/Math.max(...below.map(s=>s.score))).toFixed(0)}x`);

console.log("\n══ WHY weatherapi (0.7676) BEAT skywire (0.6374) DESPITE NO FEELS-LIKE ══");
const GT_C = (88-32)*5/9;
for (const slug of ["weatherapi","skywire-weather-check"]) {
  const s = D.scores.find(x=>x.miner_slug===slug), c = statedC(s.converted_answer);
  console.log(`  ${slug.padEnd(24)} ${c}°C  vs ground truth ${GT_C.toFixed(1)}°C  → error ${Math.abs(c-GT_C).toFixed(1)}°C   feels-like=${hasFeels(s.converted_answer)}`);
}
console.log("  → above the gate, ACCURACY on the primary quantity outweighs COVERAGE of secondary ones.");

console.log("\n══ WHAT OUR CURRENT miner.yaml WOULD PRODUCE ══");
// Our /current endpoint advertises: temperature_2m, relative_humidity_2m, weather_code, wind_speed_10m
// timezone is in input_schema but not requested by default → Open-Meteo defaults to GMT.
const ourResponse = {
  latitude: 35.68, longitude: 139.65, timezone: "GMT", elevation: 38,
  current_units: { temperature_2m: "°C", relative_humidity_2m: "%", wind_speed_10m: "km/h" },
  current: { time: "2026-08-26T13:00", interval: 900, temperature_2m: 27.2,
             relative_humidity_2m: 83, weather_code: 2, wind_speed_10m: 2.2 },
};
console.log(JSON.stringify(ourResponse));
console.log("\n  Contains a place name?      NO  — latitude/longitude only, timezone 'GMT'");
console.log("  Contains apparent temp?     NO  — apparent_temperature is not advertised");
console.log("  Contains today's high/low?  NO  — no daily block on /current");
console.log("  Units explicit?             YES — Open-Meteo returns current_units");
console.log("\n  Nearest observed analogue: verity-current-weather (Open-Meteo, coords-only, no feels-like)");
console.log(`  verity actual score: ${D.scores.find(s=>s.miner_slug==="verity-current-weather").score}`);
console.log("  MODEL PREDICTION for our current YAML: FAILS THE GATE → ~0.016 band, not the 0.6+ band.");
console.log("\n  (Prediction from my fitted model, not from Telegraph. Directional, not a number to quote.)");
