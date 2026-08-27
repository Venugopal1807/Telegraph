/**
 * Compute the SHA-256 commitment for a miner YAML.
 *
 * The registry stores SHA-256 of the RAW FILE BYTES — not keccak256, which the
 * older telegraph-api-docs incorrectly showed. Nodes re-hash the bytes served at
 * yamlUrl and reject the registration on any mismatch, so whitespace and a
 * trailing newline are load-bearing.
 *
 * Usage: npm run miner:hash -- [path/to/miner.yaml]
 */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { DEFAULT_YAML_PATH, resolveFromRepo } from "./paths.js";

export function sha256Hex(bytes: Buffer): string {
  return "0x" + createHash("sha256").update(bytes).digest("hex");
}

function main(): void {
  const target = process.argv[2] ?? DEFAULT_YAML_PATH;
  const path = resolveFromRepo(target);
  const bytes = readFileSync(path);
  const hash = sha256Hex(bytes);

  console.log(`file        ${target}`);
  console.log(`bytes       ${bytes.length}`);
  console.log(`sha256      ${hash}`);
  console.log();

  const endsWithNewline = bytes.length > 0 && bytes[bytes.length - 1] === 0x0a;
  console.log(
    endsWithNewline
      ? "note        file ends with a newline — the URL must serve that byte too"
      : "note        file does NOT end with a newline — many editors and static\n" +
        "            hosts add one, which would break the hash. Verify with:\n" +
        "              curl -s <yamlUrl> | shasum -a 256",
  );
  console.log();
  console.log("Verify the hosted copy matches before registering:");
  console.log(`  curl -s "$YAML_URL" | shasum -a 256   # must equal ${hash.slice(2)}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
