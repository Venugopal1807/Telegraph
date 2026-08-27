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

/** RFC 4648 base32, lowercase, unpadded — the multibase "b" alphabet. */
function base32(bytes: Uint8Array): string {
  const A = "abcdefghijklmnopqrstuvwxyz234567";
  let bits = 0, value = 0, out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { out += A[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += A[(value << (5 - bits)) & 31];
  return out;
}

/**
 * CIDv1 with the raw codec and a sha2-256 multihash.
 *
 * This is what `ipfs add --cid-version=1 --raw-leaves` produces for a file
 * small enough to be a single block (under 256 KiB), which this YAML is.
 * A plain `ipfs add` uses UnixFS/dag-pb and yields a DIFFERENT CID — so
 * always verify the CID your pinning service actually returns rather than
 * trusting this value.
 */
export function cidV1Raw(bytes: Buffer): string {
  const digest = createHash("sha256").update(bytes).digest();
  //            version  codec(raw)  sha2-256  length
  const prefix = Uint8Array.from([0x01, 0x55, 0x12, 0x20]);
  const cid = new Uint8Array(prefix.length + digest.length);
  cid.set(prefix, 0);
  cid.set(digest, prefix.length);
  return "b" + base32(cid);
}

function main(): void {
  const target = process.argv[2] ?? DEFAULT_YAML_PATH;
  const path = resolveFromRepo(target);
  const bytes = readFileSync(path);
  const hash = sha256Hex(bytes);

  console.log(`file        ${target}`);
  console.log(`bytes       ${bytes.length}`);
  console.log(`sha256      ${hash}`);
  console.log(`ipfs cid    ${cidV1Raw(bytes)}   (ipfs add --cid-version=1 --raw-leaves)`);
  console.log(`ascii only  ${bytes.every(b => b < 128)}`);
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
