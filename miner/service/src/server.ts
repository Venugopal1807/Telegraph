/**
 * Telegraph WEATHER_CHECK miner — HTTP surface.
 *
 * Two routes and nothing else. The node calls /v1/weather-check; /healthz is
 * for uptime monitoring, which matters because a miner that stops answering
 * accrues failed spot checks toward a Routing Revocation.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { fetchUpstream } from "./openmeteo.js";
import { normalize, UpstreamError, MAX_HOURLY_HOURS } from "./normalize.js";

export class BadRequest extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

/** Strict validation — a bad coordinate must never reach the upstream. */
export function parseQuery(params: URLSearchParams): { latitude: number; longitude: number; hours?: number } {
  const need = (name: string, min: number, max: number): number => {
    const raw = params.get(name);
    if (raw === null || raw.trim() === "") throw new BadRequest("MISSING_PARAM", `missing required parameter: ${name}`);
    const n = Number(raw);
    if (!Number.isFinite(n)) throw new BadRequest("INVALID_PARAM", `${name} must be a number`);
    if (n < min || n > max) throw new BadRequest("INVALID_PARAM", `${name} must be between ${min} and ${max}`);
    return n;
  };
  const out: { latitude: number; longitude: number; hours?: number } = {
    latitude: need("latitude", -90, 90),
    longitude: need("longitude", -180, 180),
  };
  const hours = params.get("hours");
  if (hours !== null && hours.trim() !== "") {
    const n = Number(hours);
    if (!Number.isFinite(n)) throw new BadRequest("INVALID_PARAM", "hours must be a number");
    if (n < 1 || n > MAX_HOURLY_HOURS) throw new BadRequest("INVALID_PARAM", `hours must be between 1 and ${MAX_HOURLY_HOURS}`);
    out.hours = Math.floor(n);
  }
  return out;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(json),
    "Cache-Control": "public, max-age=300",
  });
  res.end(json);
}

export async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");

  if (url.pathname === "/healthz") return send(res, 200, { status: "ok" });

  if (url.pathname !== "/v1/weather-check") return send(res, 404, { error: true, code: "NOT_FOUND", reason: "no such endpoint" });
  if (req.method !== "GET") return send(res, 405, { error: true, code: "METHOD_NOT_ALLOWED", reason: "use GET" });

  try {
    const q = parseQuery(url.searchParams);
    const upstream = await fetchUpstream(q);
    send(res, 200, normalize(upstream, q.hours === undefined ? {} : { hours: q.hours }));
  } catch (err) {
    if (err instanceof BadRequest) return send(res, 400, { error: true, code: err.code, reason: err.message });
    if (err instanceof UpstreamError) return send(res, err.status, { error: true, code: err.code, reason: err.message });
    send(res, 500, { error: true, code: "INTERNAL", reason: "unexpected server error" });
  }
}

if (process.argv[1]?.endsWith("server.ts") || process.argv[1]?.endsWith("server.js")) {
  const port = Number(process.env.PORT ?? 8787);
  createServer((req, res) => { void handle(req, res); }).listen(port, () => {
    console.log(`weather-check miner listening on :${port}`);
  });
}
