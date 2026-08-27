/**
 * Validate a miner YAML against the Telegraph YAML Miner Standard.
 *
 * Offline schema check only: it does not call the upstream API. Run
 * `npm run miner:preflight` for the upstream contract, and sandbox-validate at
 * integrate.telegraphprotocol.com before registering — that is the only check
 * that exercises the real endpoints.
 *
 * Usage: npm run miner:validate -- [path/to/miner.yaml]
 */
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { validateMinerDocument } from "./schema.js";
import { sha256Hex } from "./hash.js";
import { DEFAULT_YAML_PATH, resolveFromRepo } from "./paths.js";

function main(): void {
  const target = process.argv[2] ?? DEFAULT_YAML_PATH;
  const path = resolveFromRepo(target);

  const bytes = readFileSync(path);
  let doc: unknown;
  try {
    doc = parse(bytes.toString("utf8"));
  } catch (err) {
    console.error(`✗ ${target} is not valid YAML`);
    console.error(`  ${(err as Error).message}`);
    process.exit(1);
  }

  const { valid, errors, warnings } = validateMinerDocument(doc);
  const meta = doc as Record<string, unknown>;

  console.log(`file        ${target}`);
  console.log(`slug        ${String(meta?.slug ?? "—")}`);
  console.log(`id          ${String(meta?.id ?? "—")}`);
  const intents = (meta?.semantics as Record<string, unknown> | undefined)
    ?.supported_intents;
  console.log(`intents     ${Array.isArray(intents) ? intents.join(", ") : "—"}`);
  console.log(`sha256      ${sha256Hex(bytes)}`);
  console.log();

  for (const warning of warnings) console.log(`  ! ${warning}`);
  for (const error of errors) console.log(`  ✗ ${error}`);
  if (warnings.length || errors.length) console.log();

  if (!valid) {
    console.error(`✗ schema invalid — ${errors.length} error(s). Registration would be rejected.`);
    process.exit(1);
  }

  console.log(`✓ schema valid${warnings.length ? ` (${warnings.length} warning(s))` : ""}`);
  console.log();
  console.log("Not yet verified by this check:");
  console.log("  · the upstream API actually answers      → npm run miner:preflight");
  console.log("  · `id` and `slug` are unclaimed          → GET /api/miners");
  console.log("  · every intent is canonical on-chain     → getCanonicalIntents()");
}

main();
