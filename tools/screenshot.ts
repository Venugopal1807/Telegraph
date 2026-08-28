/**
 * Capture UI evidence. Starts the app in-process, drives a real browser, exits.
 * Runs with SENTINEL_STUB=1, so every shot carries the synthetic-data banner.
 */
import { createServer } from "node:http";
import { chromium } from "playwright-core";

process.env.SENTINEL_STUB = "1";
process.env.EVIDENCE_LOG_PATH = "/tmp/ev-shots.jsonl";
const { handle } = await import("../app/server/src/app.js");

const PORT = 3210;
const server = createServer((req, res) => { void handle(req, res); });
await new Promise<void>(r => { server.listen(PORT, () => r()); });

const browser = await chromium.launch({
  executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome",
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const page = await browser.newPage({ viewport: { width: 1400, height: 1050 }, deviceScaleFactor: 2 });

const shots: [string, string | null, string | null][] = [
  ["01-idle",         null,       null],
  ["02-corroborated", "78.4867",  "Heavy rain"],
  ["03-conflict",     "-3.7038",  "Heavy rain"],
  ["04-insufficient", "139.6503", "Heavy rain"],
];

for (const [name, lon, cond] of shots) {
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "networkidle" });
  if (lon && cond) {
    await page.fill("#lon", lon);
    await page.fill("#cond", cond);
    await page.click("#go");
    await page.waitForSelector(".verdict, .err-box", { timeout: 20000 });
    await page.waitForTimeout(500);
  }
  await page.screenshot({ path: `docs/screenshots/${name}.png`, fullPage: true });
  const state = lon ? await page.textContent(".verdict .state").catch(() => "?") : "idle";
  console.log(`  ${name.padEnd(20)} ${String(state).trim()}`);
}

await browser.close();
server.close();
