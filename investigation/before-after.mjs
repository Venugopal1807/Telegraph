/** LOCAL APPROXIMATION — not Telegraph's evaluator. Directional only. */
const before = {
  latitude: 35.68, longitude: 139.65, timezone: "GMT",
  current_units: { temperature_2m: "°C", relative_humidity_2m: "%", wind_speed_10m: "km/h" },
  current: { time: "2026-08-26T13:00", temperature_2m: 27.2, relative_humidity_2m: 83,
             weather_code: 2, wind_speed_10m: 2.2 },
};
const after = {
  latitude: 35.68, longitude: 139.65, timezone: "Asia/Tokyo", timezone_abbreviation: "JST",
  current_units: { temperature_2m: "°C", apparent_temperature: "°C", relative_humidity_2m: "%", wind_speed_10m: "km/h" },
  current: { time: "2026-08-26T22:00", temperature_2m: 27.2, apparent_temperature: 33.0,
             relative_humidity_2m: 83, weather_code: 2, wind_speed_10m: 2.2 },
  daily_units: { temperature_2m_max: "°C", temperature_2m_min: "°C" },
  daily: { time: ["2026-08-26"], temperature_2m_max: [30.6], temperature_2m_min: [25.0] },
};

// The three quantities epoch 283 actually asked for.
const asked = {
  "current temperature": r => r.current?.temperature_2m !== undefined,
  "feels-like":          r => r.current?.apparent_temperature !== undefined,
  "today's high/low":    r => r.daily?.temperature_2m_max !== undefined && r.daily?.temperature_2m_min !== undefined,
};
// The gate the epoch-283 scores imply: geographic anchor + unambiguous units.
const gate = {
  "geographic anchor": r => typeof r.timezone === "string" && r.timezone !== "GMT" && r.timezone.includes("/"),
  "explicit units":    r => !!r.current_units?.temperature_2m,
  "local timestamps":  r => typeof r.timezone === "string" && r.timezone !== "GMT",
};

for (const [name, r] of [["BEFORE (committed af4a397)", before], ["AFTER  (working tree)", after]]) {
  const cov = Object.entries(asked).filter(([, f]) => f(r));
  const g   = Object.entries(gate).filter(([, f]) => f(r));
  console.log(`\n${name}`);
  console.log(`  bytes                ${JSON.stringify(r).length}`);
  console.log(`  question coverage    ${cov.length}/3  [${cov.map(([k])=>k).join(", ") || "—"}]`);
  console.log(`  gate signals         ${g.length}/3  [${g.map(([k])=>k).join(", ") || "—"}]`);
  console.log(`  closest observed     ${g.length===3 ? "skywire-weather-check (0.6374)" : "verity-current-weather (0.0163)"}`);
}
console.log("\nBoth responses come from the SAME upstream (Open-Meteo) — exactly the");
console.log("skywire/verity comparison, where presentation alone moved the score 39x.");
console.log("\nThis is a fitted model over 5 observations, not Telegraph's evaluator.");
console.log("It predicts DIRECTION, not a score. Only a live epoch can confirm it.");
