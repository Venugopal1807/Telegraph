import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { parse } from "yaml";
import { validateMinerDocument } from "../miner/tools/schema.js";
import { sha256Hex, cidV1Raw } from "../miner/tools/hash.js";
import { resolveFromRepo, DEFAULT_YAML_PATH } from "../miner/tools/paths.js";

/** A minimal document that satisfies every documented requirement. */
function baseDoc(): Record<string, unknown> {
  return {
    version: "1",
    kind: "miner",
    id: 7317,
    slug: "field-integrity-weather",
    name: "Field Integrity Weather",
    base_url: "https://api.open-meteo.com",
    endpoints: [{ path: "/current", external_path: "/v1/forecast", method: "GET" }],
    semantics: { supported_intents: ["WEATHER_CHECK"] },
  };
}

describe("required fields", () => {
  it("accepts a minimal valid document", () => {
    const result = validateMinerDocument(baseDoc());
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it.each(["version", "kind", "id", "slug", "name", "base_url"] as const)(
    "rejects a document missing %s",
    (field) => {
      const doc = baseDoc();
      delete doc[field];
      const { valid, errors } = validateMinerDocument(doc);
      expect(valid).toBe(false);
      expect(errors).toContain(`(root): missing required field: ${field}`);
    },
  );

  it("requires semantics.supported_intents", () => {
    const doc = baseDoc();
    delete doc.semantics;
    const { valid, errors } = validateMinerDocument(doc);
    expect(valid).toBe(false);
    expect(errors.join()).toMatch(/supported_intents/);
  });

  it("rejects an empty supported_intents list", () => {
    const doc = baseDoc();
    doc.semantics = { supported_intents: [] };
    expect(validateMinerDocument(doc).valid).toBe(false);
  });
});

describe("closed property sets", () => {
  it("rejects an unknown root key", () => {
    const doc = { ...baseDoc(), owner: "us" };
    const { valid, errors } = validateMinerDocument(doc);
    expect(valid).toBe(false);
    expect(errors).toContain("(root): Additional property owner is not allowed");
  });

  // The single most common rejection: input_schema/output_schema describe an
  // endpoint, so nesting them under one is the natural guess — and is refused.
  it.each(["input_schema", "output_schema", "intents", "params"] as const)(
    "rejects %s inside an endpoint",
    (key) => {
      const doc = baseDoc();
      doc.endpoints = [
        { path: "/current", external_path: "/v1/forecast", method: "GET", [key]: {} },
      ];
      const { valid, errors } = validateMinerDocument(doc);
      expect(valid).toBe(false);
      expect(errors).toContain(`endpoints.0: Additional property ${key} is not allowed`);
    },
  );

  // `type: weather_risk` was valid in the older telegraph-api-docs examples.
  it("rejects signal_mapping.type", () => {
    const doc = baseDoc();
    doc.semantics = {
      signal_mapping: { type: "weather_risk", label_field: "current" },
      supported_intents: ["WEATHER_CHECK"],
    };
    const { valid, errors } = validateMinerDocument(doc);
    expect(valid).toBe(false);
    expect(errors).toContain(
      "semantics.signal_mapping: Additional property type is not allowed",
    );
  });

  it("accepts the three permitted signal_mapping keys", () => {
    const doc = baseDoc();
    doc.semantics = {
      signal_mapping: {
        label_field: "current",
        confidence_field: "confidence",
        reason_field: "explanation",
      },
      supported_intents: ["WEATHER_CHECK"],
    };
    expect(validateMinerDocument(doc).valid).toBe(true);
  });

  it("rejects an unknown auth key", () => {
    const doc = { ...baseDoc(), auth: { type: "none", token: "x" } };
    const { errors } = validateMinerDocument(doc);
    expect(errors).toContain("auth: Additional property token is not allowed");
  });
});

describe("field formats", () => {
  it.each([
    ["Field-Integrity", "uppercase"],
    ["field_integrity", "underscores"],
    ["-leading", "a leading hyphen"],
    ["double--hyphen", "a doubled hyphen"],
  ])("rejects slug %s (%s)", (slug) => {
    const doc = { ...baseDoc(), slug };
    expect(validateMinerDocument(doc).valid).toBe(false);
  });

  it("accepts a kebab-case slug", () => {
    expect(validateMinerDocument({ ...baseDoc(), slug: "field-integrity-weather" }).valid)
      .toBe(true);
  });

  it("requires version to be the string \"1\", not the number 1", () => {
    const { valid } = validateMinerDocument({ ...baseDoc(), version: 1 });
    expect(valid).toBe(false);
  });

  it("rejects a base_url without a scheme", () => {
    const { errors } = validateMinerDocument({ ...baseDoc(), base_url: "api.open-meteo.com" });
    expect(errors).toContain('base_url: must start with "http://" or "https://"');
  });

  it("rejects an unsupported HTTP method", () => {
    const doc = baseDoc();
    doc.endpoints = [{ path: "/x", external_path: "/x", method: "FETCH" }];
    expect(validateMinerDocument(doc).valid).toBe(false);
  });

  it("rejects a lowercase intent, since matching is case-sensitive", () => {
    const doc = baseDoc();
    doc.semantics = { supported_intents: ["weather_check"] };
    const { valid, errors } = validateMinerDocument(doc);
    expect(valid).toBe(false);
    expect(errors.join()).toMatch(/case-sensitive/);
  });

  it("warns but does not fail on an intent absent from the local list", () => {
    const doc = baseDoc();
    doc.semantics = { supported_intents: ["WEATHER_RISK_ASSESSMENT"] };
    const result = validateMinerDocument(doc);
    expect(result.valid).toBe(true);
    expect(result.warnings.join()).toMatch(/getCanonicalIntents/);
  });
});

describe("limitations and on_chain", () => {
  it("requires window_seconds for a rate limitation", () => {
    const doc = {
      ...baseDoc(),
      limitations: [
        { code: "ACCOUNT_QUOTA", message: "m", property: "rate", value_num: 10000 },
      ],
    };
    const { errors } = validateMinerDocument(doc);
    expect(errors).toContain('limitations.0: property "rate" requires window_seconds');
  });

  it("rejects a floor price below the 0.01 USDC network minimum", () => {
    const doc = { ...baseDoc(), on_chain: { transform: "direct", min_price_usdc: 0.001 } };
    const { valid, errors } = validateMinerDocument(doc);
    expect(valid).toBe(false);
    expect(errors.join()).toMatch(/0\.01 USDC/);
  });

  it("rejects an unknown on_chain transform", () => {
    const doc = { ...baseDoc(), on_chain: { transform: "magic" } };
    expect(validateMinerDocument(doc).valid).toBe(false);
  });
});

describe("our registered miner YAML", () => {
  const path = resolveFromRepo(DEFAULT_YAML_PATH);
  const bytes = readFileSync(path);
  const doc = parse(bytes.toString("utf8")) as Record<string, unknown>;

  it("passes schema validation with no errors", () => {
    const { valid, errors } = validateMinerDocument(doc);
    expect(errors).toEqual([]);
    expect(valid).toBe(true);
  });

  it("declares WEATHER_CHECK as a supported intent", () => {
    const intents = (doc.semantics as Record<string, unknown>).supported_intents;
    expect(intents).toContain("WEATHER_CHECK");
  });

  it("declares a floor at the 0.01 USDC network minimum", () => {
    expect((doc.on_chain as Record<string, unknown>).min_price_usdc).toBe(0.01);
  });

  it("hashes with SHA-256 to a 0x-prefixed 32-byte value", () => {
    expect(sha256Hex(bytes)).toMatch(/^0x[0-9a-f]{64}$/);
  });

  // Byte-level stability matters: the node re-hashes what the URL serves and
  // rejects on mismatch, so an editor stripping the trailing newline breaks it.
  it("ends with exactly one trailing newline", () => {
    expect(bytes[bytes.length - 1]).toBe(0x0a);
    expect(bytes[bytes.length - 2]).not.toBe(0x0a);
  });
});

/**
 * Regression guard against the official examples. These are skipped when the
 * reference repo is not checked out locally. They document a real
 * docs-vs-examples conflict rather than asserting the node's true behaviour:
 * the node may well be more permissive than the published field reference.
 */
describe("official reference YAMLs vs the documented schema", () => {
  const dir = "/home/user/telegraphprotocol/telegraph-examples/frontend/yaml";
  const available = existsSync(dir);

  it.runIf(available)("example-miner.yaml violates the closed endpoints[] set", () => {
    const doc = parse(readFileSync(`${dir}/example-miner.yaml`, "utf8"));
    const { errors } = validateMinerDocument(doc);
    expect(errors).toContain("endpoints.0: Additional property intents is not allowed");
    expect(errors).toContain("endpoints.0: Additional property params is not allowed");
  });

  it.runIf(available)("demo-miner.yaml omits the required semantics block", () => {
    const doc = parse(readFileSync(`${dir}/demo-miner.yaml`, "utf8"));
    const { errors } = validateMinerDocument(doc);
    expect(errors.join()).toMatch(/supported_intents/);
  });
});

describe("IPFS CID computation", () => {
  // Verified against published IPFS vectors — the CID we quote at registration
  // must be right, because a wrong one means hosting the wrong bytes.
  it.each([
    ["empty file", "", "bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku"],
    ["hello world", "hello world", "bafkreifzjut3te2nhyekklss27nh3k72ysco7y32koao5eei66wof36n5e"],
  ])("matches the known CIDv1/raw/sha2-256 vector for %s", (_n, input, expected) => {
    expect(cidV1Raw(Buffer.from(input))).toBe(expected);
  });

  it("produces a bafkrei… CID for the miner YAML", () => {
    expect(cidV1Raw(readFileSync(resolveFromRepo(DEFAULT_YAML_PATH)))).toMatch(/^bafkrei[a-z2-7]{52}$/);
  });
});
