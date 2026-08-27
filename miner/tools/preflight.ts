/**
 * Miner preflight — exercise the real upstream and verify the YAML's promises.
 *
 * This makes REAL HTTP calls to the upstream declared in the YAML. It never
 * simulates a response: if the network is unreachable the run FAILS and says
 * so. A preflight that cannot reach the upstream is not a pass.
 *
 * It is the local equivalent of what integrate.telegraphprotocol.com does
 * server-side. It is not a substitute — sandbox-validate there before
 * registering, since that is what stores your API key and pins the YAML.
 *
 * Usage: npm run miner:preflight -- [path/to/miner.yaml]
 */
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { validateMinerDocument } from "./schema.js";
import {
  checkCoordinates, checkOnChainPaths, checkSignalMapping, checkUpstreamError,
  type ContractCheck,
} from "./contract.js";
import { DEFAULT_YAML_PATH, resolveFromRepo } from "./paths.js";

const TIMEOUT_MS = 15_000;

/** Berlin — the coordinates used throughout the official Telegraph examples. */
const PROBE = { latitude: 52.52, longitude: 13.41 };

interface EndpointProbe {
  path: string;
  query: Record<string, string>;
  labelField: string | null;
  checkOnChain: boolean;
}

interface ProbeResult {
  probe: EndpointProbe;
  url: string;
  status: number | null;
  latencyMs: number;
  networkError: string | null;
  checks: ContractCheck[];
}

function buildProbes(doc: Record<string, unknown>): EndpointProbe[] {
  const semantics = (doc.semantics ?? {}) as Record<string, unknown>;
  const mapping = (semantics.signal_mapping ?? {}) as Record<string, unknown>;
  const labelField = typeof mapping.label_field === "string" ? mapping.label_field : null;
  const endpoints = Array.isArray(doc.endpoints) ? doc.endpoints : [];

  return endpoints.flatMap((raw): EndpointProbe[] => {
    const ep = raw as Record<string, unknown>;
    const path = String(ep.path ?? "");
    const base = { latitude: String(PROBE.latitude), longitude: String(PROBE.longitude) };

    // The two endpoints share an external_path and differ only by which
    // variable-list parameter they carry, so the probe is chosen from the path.
    if (path === "/current") {
      return [{
        path,
        query: {
          ...base,
          current: "temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m",
        },
        labelField,
        checkOnChain: true,
      }];
    }
    if (path === "/forecast") {
      return [{
        path,
        query: {
          ...base,
          daily: "temperature_2m_max,temperature_2m_min,precipitation_probability_max",
          forecast_days: "3",
        },
        labelField: null, // label_field names the current-conditions object
        checkOnChain: false,
      }];
    }
    return [{ path, query: base, labelField, checkOnChain: false }];
  });
}

async function probeEndpoint(
  doc: Record<string, unknown>,
  probe: EndpointProbe,
): Promise<ProbeResult> {
  const endpoints = doc.endpoints as Record<string, unknown>[];
  const endpoint = endpoints.find((e) => e.path === probe.path)!;
  const baseUrl = String(endpoint.endpoint_base_url ?? doc.base_url).replace(/\/$/, "");
  const url = `${baseUrl}${String(endpoint.external_path)}?${new URLSearchParams(probe.query)}`;

  const started = Date.now();
  let response: Response;
  try {
    response = await fetch(url, {
      method: String(endpoint.method ?? "GET"),
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const e = err as Error;
    return {
      probe, url, status: null, latencyMs: Date.now() - started, checks: [],
      networkError: e.name === "TimeoutError"
        ? `no response within ${TIMEOUT_MS}ms`
        : `${e.name}: ${e.message}`,
    };
  }

  const latencyMs = Date.now() - started;
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return {
      probe, url, status: response.status, latencyMs, checks: [],
      networkError: "upstream returned a body that is not valid JSON",
    };
  }

  const checks: ContractCheck[] = [
    { name: "HTTP 200", ok: response.ok, detail: `status ${response.status}` },
    checkUpstreamError(payload),
    ...checkCoordinates(payload, PROBE),
  ];
  if (probe.labelField) checks.push(checkSignalMapping(payload, probe.labelField));
  if (probe.checkOnChain) {
    const onChain = (doc.on_chain ?? {}) as Record<string, unknown>;
    const fields = (onChain.fields ?? {}) as Record<string, never>;
    checks.push(...checkOnChainPaths(payload, fields));
  }

  return { probe, url, status: response.status, latencyMs, networkError: null, checks };
}

async function main(): Promise<void> {
  const target = process.argv[2] ?? DEFAULT_YAML_PATH;
  const bytes = readFileSync(resolveFromRepo(target));
  const doc = parse(bytes.toString("utf8")) as Record<string, unknown>;

  console.log(`preflight   ${target}`);
  console.log(`upstream    ${String(doc.base_url)}`);
  console.log();

  const schema = validateMinerDocument(doc);
  if (!schema.valid) {
    console.error("✗ schema is invalid — fix it before probing the upstream:");
    for (const error of schema.errors) console.error(`  ✗ ${error}`);
    process.exit(1);
  }
  console.log("✓ schema valid");
  console.log();

  const results: ProbeResult[] = [];
  for (const probe of buildProbes(doc)) {
    results.push(await probeEndpoint(doc, probe));
  }

  let failures = 0;
  let unreachable = 0;

  for (const result of results) {
    const { probe, url, status, latencyMs, networkError, checks } = result;
    console.log(`── ${probe.path}`);
    console.log(`   ${url}`);

    if (networkError) {
      unreachable += 1;
      failures += 1;
      console.log(`   ✗ UNREACHABLE after ${latencyMs}ms — ${networkError}`);
      console.log();
      continue;
    }

    console.log(`   status ${status} · ${latencyMs}ms`);
    for (const c of checks) {
      if (!c.ok) failures += 1;
      console.log(`   ${c.ok ? "✓" : "✗"} ${c.name} — ${c.detail}`);
    }
    console.log();
  }

  if (unreachable > 0) {
    console.error(
      `✗ PREFLIGHT INCONCLUSIVE — ${unreachable}/${results.length} endpoint(s) unreachable.`,
    );
    console.error(
      "  The upstream contract is UNVERIFIED. This is not a pass. Re-run from a\n" +
      "  network that can reach the upstream before registering.",
    );
    process.exit(2);
  }
  if (failures > 0) {
    console.error(`✗ PREFLIGHT FAILED — ${failures} check(s) failed.`);
    process.exit(1);
  }
  console.log(`✓ PREFLIGHT PASSED — ${results.length} endpoint(s) verified against the live upstream.`);
}

main().catch((err) => {
  console.error(`✗ preflight crashed: ${(err as Error).message}`);
  process.exit(1);
});
