/**
 * Pre-registration live checks. READ-ONLY — no key, no transaction, no gas.
 *
 * Every call here is an `eth_call` or an HTTP GET. Nothing is signed and
 * nothing is sent. Run this immediately before registering: the canonical
 * intent set changes over time, and a slug or id can be claimed at any moment.
 *
 * Usage: npm run miner:regcheck
 * Env:   BASE_RPC_URL (default https://sepolia.base.org)
 *        TELEGRAPH_NODE_URL (default https://devnode.telegraphprotocol.com)
 */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { parse } from "yaml";
import { ethers } from "ethers";
import { DEFAULT_YAML_PATH, resolveFromRepo } from "./paths.js";

const RPC = process.env.BASE_RPC_URL ?? "https://sepolia.base.org";
const NODE = (process.env.TELEGRAPH_NODE_URL ?? "https://devnode.telegraphprotocol.com").replace(/\/$/, "");
const DIAMOND = process.env.TELEGRAPH_DIAMOND_ADDRESS ?? "0x5a2324aA18613FAD4e44bDF0d6c73Ec1f6D87ff8";
const EXPECTED_CHAIN = 84532n;

const ABI = [
  "function isCanonicalIntent(string) view returns (bool)",
  "function getCanonicalIntents() view returns (string[])",
  "function minerCount() view returns (uint256)",
  "function machinaToken() view returns (address)",
  "function getTreasury() view returns (address)",
  "function getJobBasePrice() view returns (uint256)",
];

type Status = "PASS" | "FAIL" | "WARN" | "SKIP";
const results: { step: string; status: Status; detail: string }[] = [];
const record = (step: string, status: Status, detail: string) => {
  results.push({ step, status, detail });
  console.log(`  ${status.padEnd(4)} ${step.padEnd(38)} ${detail}`);
};

async function main(): Promise<void> {
  const bytes = readFileSync(resolveFromRepo(DEFAULT_YAML_PATH));
  const doc = parse(bytes.toString("utf8")) as Record<string, any>;
  const hash = "0x" + createHash("sha256").update(bytes).digest("hex");

  console.log("Pre-registration checks (read-only)\n");
  console.log(`  yaml     ${DEFAULT_YAML_PATH}  ${bytes.length} bytes`);
  console.log(`  sha256   ${hash}`);
  console.log(`  rpc      ${RPC}`);
  console.log(`  node     ${NODE}\n`);

  // ── STEP 1: local invariants ──────────────────────────────────────────────
  console.log("STEP 1  local invariants");
  record("yaml is pure ASCII", bytes.every(b => b < 128) ? "PASS" : "WARN",
    bytes.every(b => b < 128) ? "no re-encoding risk" : "contains non-ASCII bytes");
  record("single trailing newline", bytes[bytes.length - 1] === 0x0a && bytes[bytes.length - 2] !== 0x0a ? "PASS" : "FAIL",
    `last byte 0x${bytes[bytes.length - 1]!.toString(16)}`);
  const placeholder = String(doc.base_url).includes(".invalid");
  record("base_url is deployable", placeholder ? "FAIL" : "PASS",
    placeholder ? `PLACEHOLDER: ${doc.base_url}` : String(doc.base_url));

  // ── STEP 2 + 7: chain ─────────────────────────────────────────────────────
  console.log("\nSTEP 2  canonical intent (on-chain)");
  const provider = new ethers.JsonRpcProvider(RPC);
  let diamond: ethers.Contract | null = null;
  try {
    const net = await provider.getNetwork();
    record("chain reachable", net.chainId === EXPECTED_CHAIN ? "PASS" : "FAIL",
      `chainId ${net.chainId} (expect ${EXPECTED_CHAIN} Base Sepolia)`);
    diamond = new ethers.Contract(DIAMOND, ABI, provider);
  } catch (err) {
    record("chain reachable", "FAIL", `RPC unreachable: ${(err as Error).message.slice(0, 80)}`);
  }

  if (diamond) {
    for (const intent of doc.semantics.supported_intents as string[]) {
      try {
        const ok = await diamond.getFunction("isCanonicalIntent")(intent) as boolean;
        record(`intent canonical: ${intent}`, ok ? "PASS" : "FAIL",
          ok ? "canonical" : "NOT canonical - registerMiner would revert");
      } catch (err) {
        record(`intent canonical: ${intent}`, "FAIL", (err as Error).message.slice(0, 70));
      }
    }
    try {
      const all = await diamond.getFunction("getCanonicalIntents")() as string[];
      record("canonical set readable", "PASS", `${all.length} intents on-chain`);
      console.log(`       ${all.join(", ")}`);
    } catch (err) {
      record("canonical set readable", "WARN", (err as Error).message.slice(0, 70));
    }

    console.log("\nSTEP 7  registration prerequisites (on-chain)");
    // getFunction() keeps this typed under `noUncheckedIndexedAccess`, where
    // ethers' dynamic method access is `possibly undefined`.
    for (const [label, method] of [
      ["registered miners", "minerCount"],
      ["MACHINA token", "machinaToken"],
      ["treasury", "getTreasury"],
      ["job base price", "getJobBasePrice"],
    ] as const) {
      try { record(label, "PASS", String(await diamond.getFunction(method)())); }
      catch (err) { record(label, "WARN", (err as Error).message.slice(0, 60)); }
    }
  }

  // ── STEP 3: id / slug availability ────────────────────────────────────────
  console.log("\nSTEP 3  id / slug availability");
  try {
    const res = await fetch(`${NODE}/api/miners`, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const miners = await res.json() as Record<string, unknown>[];
    const list = Array.isArray(miners) ? miners : [];
    record("miner catalog readable", "PASS", `${list.length} live miners`);

    const slugTaken = list.filter(m => m.slug === doc.slug);
    const idTaken = list.filter(m => String(m.id) === String(doc.id));
    record(`slug free: ${doc.slug}`, slugTaken.length === 0 ? "PASS" : "FAIL",
      slugTaken.length === 0 ? "unclaimed" : `TAKEN by ${JSON.stringify(slugTaken[0]?.name)}`);
    record(`id free: ${doc.id}`, idTaken.length === 0 ? "PASS" : "FAIL",
      idTaken.length === 0 ? "unclaimed" : `TAKEN by ${JSON.stringify(idTaken[0]?.slug)}`);

    const weather = list.filter(m => Array.isArray(m.supported_intents) &&
      (m.supported_intents as string[]).includes("WEATHER_CHECK"));
    record("WEATHER_CHECK competitors", "PASS", weather.map(m => m.slug).join(", ") || "none");
  } catch (err) {
    record("miner catalog readable", "FAIL", `${(err as Error).message.slice(0, 70)}`);
  }

  // ── STEP 4: our own endpoint ──────────────────────────────────────────────
  console.log("\nSTEP 4  declared endpoint reachable");
  if (placeholder) {
    record("endpoint live", "SKIP", "base_url is a placeholder; deploy first");
  } else {
    const ep = doc.endpoints[0];
    const url = `${String(doc.base_url).replace(/\/$/, "")}${ep.external_path}?latitude=52.52&longitude=13.41`;
    const t0 = Date.now();
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      const body = await r.json() as Record<string, unknown>;
      record("endpoint live", r.ok ? "PASS" : "FAIL", `HTTP ${r.status} in ${Date.now() - t0}ms`);
      for (const f of ["temperature_c", "temperature_f", "feels_like_c", "today_high_c", "conditions"]) {
        record(`  field ${f}`, body[f] !== undefined ? "PASS" : "FAIL", JSON.stringify(body[f]));
      }
    } catch (err) {
      record("endpoint live", "FAIL", (err as Error).message.slice(0, 70));
    }
  }

  const fails = results.filter(r => r.status === "FAIL");
  console.log(`\n${"─".repeat(72)}`);
  console.log(`  PASS ${results.filter(r => r.status === "PASS").length}  ` +
              `FAIL ${fails.length}  WARN ${results.filter(r => r.status === "WARN").length}  ` +
              `SKIP ${results.filter(r => r.status === "SKIP").length}`);
  if (fails.length) {
    console.log("\n  REGISTRATION STATUS: NOT READY");
    for (const f of fails) console.log(`    - ${f.step}: ${f.detail}`);
    process.exit(1);
  }
  console.log("\n  All automated checks pass. Telegraph-side YAML validation at");
  console.log("  integrate.telegraphprotocol.com is still required before registering.");
}

main().catch(err => { console.error(`check failed: ${(err as Error).message}`); process.exit(1); });
