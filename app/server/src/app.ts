/**
 * Field Integrity Sentinel — application server.
 *
 * Serves one screen and one endpoint. The endpoint runs the real orchestrator,
 * which runs the real decision engine. There is no separate "UI logic": what
 * the screen renders is exactly what `verifyObservation` returned.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseObservation, ValidationError } from "./observation.js";
import { verifyObservation, selectProviders, WEATHER_CHECK, type ProviderTarget } from "./orchestrator.js";
import { TelegraphClient } from "../../../packages/telegraph/client.js";
import { TelegraphError } from "../../../packages/telegraph/errors.js";
import { EvidenceLog } from "../../../packages/telegraph/evidence.js";
import { STUB_TARGETS, stubClient, isStubEnabled, assertStubSafety } from "./stub.js";

const WEB_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../web");
const NODE_URL = process.env.TELEGRAPH_NODE_URL ?? "https://devnode.telegraphprotocol.com";
const OUR_SLUG = process.env.TELEGRAPH_OWN_MINER_SLUG ?? "field-integrity-weather";
const EVIDENCE_PATH = process.env.EVIDENCE_LOG_PATH ?? join(process.cwd(), "evidence", "verifications.jsonl");

const evidence = new EvidenceLog(EVIDENCE_PATH);

function send(res: ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(json) });
  res.end(json);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 64_000) throw new ValidationError("_", "request body too large");
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ValidationError("_", "request body is not valid JSON");
  }
}

/**
 * Choose the two providers to query.
 *
 * Discovery is live: miner ids are not stable and are never hardcoded. If
 * discovery fails, that failure is surfaced rather than substituted — an
 * assumed provider list would be a fabricated one.
 */
async function resolveTargets(client: TelegraphClient): Promise<ProviderTarget[]> {
  const catalog = await client.findProviders(WEATHER_CHECK);
  return selectProviders(
    catalog.map(m => ({ id: m.id, slug: m.slug })),
    OUR_SLUG,
    slug => (slug === OUR_SLUG ? "/v1/weather-check" : "/predict"),
  );
}

async function handleVerify(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const started = Date.now();
  try {
    const observation = parseObservation(await readBody(req));
    const client = isStubEnabled() ? stubClient() : new TelegraphClient({ baseUrl: NODE_URL, timeoutMs: 20_000 });
    const targets = isStubEnabled() ? STUB_TARGETS : await resolveTargets(client);

    const result = await verifyObservation(client, observation, targets, { evidenceLog: evidence });
    send(res, 200, { ...result, total_latency_ms: Date.now() - started, stub: isStubEnabled() });
  } catch (err) {
    if (err instanceof ValidationError) {
      return send(res, 400, { error: "INVALID_OBSERVATION", field: err.field, message: err.message });
    }
    if (err instanceof TelegraphError) {
      // Discovery failed. This is NOT a verdict — the UI must render it as
      // "could not reach Telegraph", never as agreement or as a decision.
      return send(res, 503, {
        error: err.code, message: err.message,
        note: "Telegraph could not be reached. No assessment was produced.",
        total_latency_ms: Date.now() - started,
      });
    }
    send(res, 500, { error: "INTERNAL", message: (err as Error).message });
  }
}

export async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");

  if (url.pathname === "/api/health") return send(res, 200, { status: "ok", node: NODE_URL, stub: isStubEnabled() });
  if (url.pathname === "/api/evidence") return send(res, 200, await evidence.summary());
  if (url.pathname === "/api/verify") {
    if (req.method !== "POST") return send(res, 405, { error: "METHOD_NOT_ALLOWED" });
    return handleVerify(req, res);
  }

  if (url.pathname === "/" || url.pathname === "/index.html") {
    try {
      const html = await readFile(join(WEB_DIR, "index.html"));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Length": html.length });
      res.end(html);
      return;
    } catch {
      return send(res, 500, { error: "UI_MISSING" });
    }
  }
  send(res, 404, { error: "NOT_FOUND" });
}

if (process.argv[1]?.endsWith("app.ts") || process.argv[1]?.endsWith("app.js")) {
  // Refuse to start rather than risk serving synthetic data as real.
  assertStubSafety();
  const port = Number(process.env.PORT ?? 3000);
  createServer((req, res) => { void handle(req, res); }).listen(port, () => {
    console.log(`Field Integrity Sentinel on http://localhost:${port}`);
    console.log(`  Telegraph node: ${NODE_URL}`);
    if (isStubEnabled()) console.log("  *** STUB PROVIDERS ENABLED — NOT LIVE TELEGRAPH ***");
  });
}
