/**
 * LOCAL APPROXIMATION — NOT Telegraph's evaluator.
 *
 * Telegraph's WEATHER_CHECK champion scoring module is not public. This script
 * tests documented/observable hypotheses against the REAL epoch-283 scores to
 * see which ones explain the observed ranking. Any "predicted" number here is
 * from a model I wrote, never from Telegraph.
 */
import { readFileSync } from "node:fs";
const D = JSON.parse(readFileSync(new URL("./epoch-283-observed.json", import.meta.url)));
const GT = D.ground_truth, Q = D.question;

/* ── H1: the DOCUMENTED reference scorer (word overlap), ported verbatim ── */
const words = s => s.split(/\s+/).filter(Boolean);
function wordOverlap(answer, gt) {
  const g = words(gt), a = words(answer);
  let m = 0;
  for (const w of a) if (g.some(x => x.toLowerCase() === w.toLowerCase())) m++;
  return a.length === 0 ? 0 : m / a.length;
}

/* ── H2: coverage of the three quantities the question actually asks for ── */
const cov = t => ({
  current:   /temperature of [\d.]+|current .{0,20}temperature/i.test(t),
  feelsLike: /feels? like|feeling like|apparent/i.test(t),
  highLow:   /high .{0,25}low|maximum|minimum|forecast .{0,20}(high|low)/i.test(t),
});

/* ── H3: does it name the place, or only coordinates? ── */
const named = t => /Tokyo/i.test(t);
const coordsOnly = t => /coordinates|\d+\.\d+°?\s*[NS]/i.test(t) && !/Tokyo/i.test(t);

/* ── H4: numeric accuracy of the current temperature vs ground truth ── */
const GT_F = 88;
function statedF(t) {
  const f = t.match(/([\d.]+)\s*°F/); if (f) return parseFloat(f[1]);
  const c = t.match(/([\d.]+)\s*°C/); if (c) return parseFloat(c[1]) * 9/5 + 32;
  return null;
}

console.log(`QUESTION     ${Q}`);
console.log(`GROUND TRUTH ${GT}\n`);
console.log("actual  overlap  place      current feels high/low  statedF  |ΔF|   miner");
console.log("─".repeat(96));
const rows = [];
for (const s of D.scores) {
  const t = s.converted_answer, c = cov(t), o = wordOverlap(t, GT), f = statedF(t);
  const d = f === null ? null : Math.abs(f - GT_F);
  rows.push({ score: s.score, overlap: o, delta: d, slug: s.miner_slug });
  console.log(
    `${s.score.toFixed(4)}  ${o.toFixed(4)}   ` +
    `${(named(t) ? "named" : coordsOnly(t) ? "coords" : "-").padEnd(10)} ` +
    `${(c.current?"Y":"n").padEnd(7)} ${(c.feelsLike?"Y":"n").padEnd(5)} ${(c.highLow?"Y":"n").padEnd(9)} ` +
    `${(f===null?"-":f.toFixed(1)).padStart(7)} ${(d===null?"-":d.toFixed(1)).padStart(5)}   ${s.miner_slug}`
  );
}

/* ── correlation of each hypothesis with the real scores ── */
const pearson = (x, y) => {
  const n = x.length, mx = x.reduce((a,b)=>a+b,0)/n, my = y.reduce((a,b)=>a+b,0)/n;
  let num=0, dx=0, dy=0;
  for (let i=0;i<n;i++){ const a=x[i]-mx, b=y[i]-my; num+=a*b; dx+=a*a; dy+=b*b; }
  return num / Math.sqrt(dx*dy);
};
const actual = rows.map(r => r.score);
console.log(`\nH1 word-overlap vs actual score        r = ${pearson(rows.map(r=>r.overlap), actual).toFixed(3)}`);
const withD = rows.filter(r => r.delta !== null);
console.log(`H4 |ΔF| vs actual score (n=${withD.length})           r = ${pearson(withD.map(r=>r.delta), withD.map(r=>r.score)).toFixed(3)}  (negative expected)`);

/* ── the decisive natural experiment ── */
const sky = D.scores.find(s => s.miner_slug === "skywire-weather-check");
const ver = D.scores.find(s => s.miner_slug === "verity-current-weather");
console.log("\n══ SAME UPSTREAM, OPPOSITE OUTCOME ══");
console.log(`  skywire-weather-check   Open-Meteo   ${sky.score.toFixed(4)}`);
console.log(`  verity-current-weather  Open-Meteo   ${ver.score.toFixed(4)}`);
console.log(`  ratio ${(sky.score/ver.score).toFixed(1)}x  — upstream is IDENTICAL, so upstream cannot be the cause.`);
console.log(`  skywire: place=${named(sky.converted_answer)} feelsLike=${cov(sky.converted_answer).feelsLike}`);
console.log(`  verity : place=${named(ver.converted_answer)} feelsLike=${cov(ver.converted_answer).feelsLike}`);
