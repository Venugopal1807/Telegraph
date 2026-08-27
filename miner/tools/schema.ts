/**
 * Telegraph YAML Miner Standard — schema validator.
 *
 * Implements the field reference from docs.telegraphprotocol.com
 * (miners/yaml-config.md, as of 2026-08-20). The schema sets
 * `additionalProperties: false` at the root and inside `endpoints[]`, `auth`
 * and `semantics.signal_mapping`, so an unknown key is a rejection, not a
 * warning. Error strings deliberately mirror the real validator's wording so
 * that searching the docs for a message lands on the fix.
 *
 * This does not replace sandbox validation at integrate.telegraphprotocol.com,
 * which additionally calls the upstream. It exists to catch schema rejections
 * without spending gas, and to run in environments with no network.
 */

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const ROOT_KEYS = new Set([
  "version", "kind", "id", "slug", "protocol", "name", "description",
  "base_url", "input_schema", "output_schema", "polling", "cache_ttl_sec",
  "rate_limit_per_sec", "circuit_threshold", "circuit_cooldown_seconds",
  "docs", "limitations", "errors", "auth", "endpoints", "semantics", "on_chain",
]);

const ENDPOINT_KEYS = new Set([
  "path", "external_path", "method", "description", "endpoint_base_url",
  "content_type", "multipart_fields", "param_map",
]);

const AUTH_KEYS = new Set([
  "type", "env_var", "header_name", "value_prefix", "inject",
]);

const SIGNAL_MAPPING_KEYS = new Set([
  "label_field", "confidence_field", "reason_field",
]);

const DOCS_KEYS = new Set([
  "website", "documentation", "repository", "twitter", "discord",
]);

const ERRORS_KEYS = new Set([
  "message_path", "code_path", "status_path", "success_values",
]);

const KINDS = new Set(["miner", "validator", "subnet"]);
const PROTOCOLS = new Set(["bittensor", "generic"]);
const AUTH_TYPES = new Set(["bearer", "header", "none"]);
const INJECT_LOCATIONS = new Set(["header", "query", "body", "multipart"]);
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const LIMITATION_PROPERTIES = new Set([
  "size_bytes", "value", "length", "count", "rate",
]);
const LIMITATION_OPERATORS = new Set(["lte", "gte", "lt", "gt", "eq"]);
const TRANSFORMS = new Set(["direct", "llm"]);

/**
 * Canonical intents as documented on 2026-08-20. The on-chain
 * `getCanonicalIntents()` is the only real source of truth and the set changes
 * over time, so an intent missing from this list is a WARNING, never an error —
 * a stale local list must not block a genuinely canonical intent.
 */
export const DOCUMENTED_INTENTS = new Set([
  "STOCK_PRICE", "CRYPTO_PRICE", "FINANCIAL_DATA", "CURRENCY_EXCHANGE",
  "WALLET_BALANCE_CHECK", "GAS_PRICE", "TOKEN_HOLDER_COUNT", "TVL_LOOKUP",
  "ONCHAIN_TX_LOOKUP",
  "WEATHER_CHECK", "STORM_ALERT", "WEATHER_FORECAST", "SPORTS_SCORE",
  "GAME_RESULT",
  "SSL_VERIFICATION", "CVE_LOOKUP", "IP_GEOLOCATION", "URL_SCAN",
  "FRAUD_DETECTION",
  "WEB_SEARCH", "NEWS_HEADLINES", "NEWS_SEARCH", "RESEARCH_SYNTHESIS",
  "RESEARCH_QUERY", "ACADEMIC_SEARCH", "FACT_CHECK", "TWITTER_SEARCH",
  "LANGUAGE_GENERATION", "CHAT_COMPLETION", "TEXT_GENERATION",
  "TASK_COMPLETION", "AGENT_TASK",
  "DEEPFAKE_DETECTION", "IMAGE_VERIFICATION", "VIDEO_VERIFICATION",
  "MEDIA_AUTHENTICITY_CHECK",
  "TELEGRAPH_KNOWLEDGE",
  "SENTIMENT_ANALYSIS", "TEXT_CLASSIFICATION", "CONTENT_MODERATION",
  "CONTENT_VERIFICATION", "AI_TEXT_DETECTION", "TEXT_AUTHENTICITY_CHECK",
  "CONTENT_EXTRACTION", "LANGUAGE_TRANSLATION",
]);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Reproduces the real validator's "Additional property X is not allowed". */
function checkClosedSet(
  obj: Record<string, unknown>,
  allowed: Set<string>,
  path: string,
  errors: string[],
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      errors.push(`${path}: Additional property ${key} is not allowed`);
    }
  }
}

function validateEndpoints(doc: Record<string, unknown>, errors: string[]): void {
  const endpoints = doc.endpoints;
  if (endpoints === undefined) return;

  if (!Array.isArray(endpoints)) {
    errors.push("endpoints: must be a list");
    return;
  }
  if (endpoints.length === 0) {
    errors.push("endpoints: must declare at least one endpoint to be routable");
    return;
  }

  endpoints.forEach((ep, i) => {
    const at = `endpoints.${i}`;
    if (!isPlainObject(ep)) {
      errors.push(`${at}: must be an object`);
      return;
    }
    checkClosedSet(ep, ENDPOINT_KEYS, at, errors);

    for (const required of ["path", "external_path", "method"] as const) {
      if (ep[required] === undefined) {
        errors.push(`${at}: missing required field: ${required}`);
      }
    }
    if (typeof ep.method === "string" && !METHODS.has(ep.method)) {
      errors.push(
        `${at}.method: must be one of ${[...METHODS].join(", ")} (got "${ep.method}")`,
      );
    }
    if (typeof ep.path === "string" && !ep.path.startsWith("/")) {
      errors.push(`${at}.path: must start with "/"`);
    }
    if (ep.param_map !== undefined && !isPlainObject(ep.param_map)) {
      errors.push(`${at}.param_map: must be a mapping of {incoming: upstream}`);
    }
    if (ep.multipart_fields !== undefined && !Array.isArray(ep.multipart_fields)) {
      errors.push(`${at}.multipart_fields: must be a list`);
    }
  });
}

function validateAuth(doc: Record<string, unknown>, errors: string[]): void {
  const auth = doc.auth;
  if (auth === undefined) return; // the whole block is optional

  if (!isPlainObject(auth)) {
    errors.push("auth: must be an object");
    return;
  }
  checkClosedSet(auth, AUTH_KEYS, "auth", errors);

  if (auth.type === undefined) {
    errors.push("auth: missing required field: type");
  } else if (typeof auth.type !== "string" || !AUTH_TYPES.has(auth.type)) {
    errors.push(
      `auth.type: must be one of ${[...AUTH_TYPES].join(", ")} (got "${String(auth.type)}")`,
    );
  }

  if (auth.inject !== undefined) {
    if (!Array.isArray(auth.inject)) {
      errors.push("auth.inject: must be a list");
      return;
    }
    auth.inject.forEach((entry, i) => {
      const at = `auth.inject.${i}`;
      if (!isPlainObject(entry)) {
        errors.push(`${at}: must be an object`);
        return;
      }
      for (const required of ["in", "name"] as const) {
        if (entry[required] === undefined) {
          errors.push(`${at}: missing required field: ${required}`);
        }
      }
      if (typeof entry.in === "string" && !INJECT_LOCATIONS.has(entry.in)) {
        errors.push(
          `${at}.in: must be one of ${[...INJECT_LOCATIONS].join(", ")} (got "${entry.in}")`,
        );
      }
    });
  }
}

function validateSemantics(
  doc: Record<string, unknown>,
  errors: string[],
  warnings: string[],
): void {
  const semantics = doc.semantics;
  if (semantics === undefined) {
    errors.push("(root): missing required field: semantics.supported_intents");
    return;
  }
  if (!isPlainObject(semantics)) {
    errors.push("semantics: must be an object");
    return;
  }

  const mapping = semantics.signal_mapping;
  if (mapping !== undefined) {
    if (!isPlainObject(mapping)) {
      errors.push("semantics.signal_mapping: must be an object");
    } else {
      // The single most common rejection: `type` was valid in the older
      // telegraph-api-docs examples and is now refused outright.
      checkClosedSet(mapping, SIGNAL_MAPPING_KEYS, "semantics.signal_mapping", errors);
    }
  }

  const intents = semantics.supported_intents;
  if (intents === undefined) {
    errors.push("semantics: missing required field: supported_intents");
    return;
  }
  if (!Array.isArray(intents) || intents.length === 0) {
    errors.push("semantics.supported_intents: add at least one canonical Intent string");
    return;
  }
  intents.forEach((intent, i) => {
    if (typeof intent !== "string") {
      errors.push(`semantics.supported_intents.${i}: must be a string`);
      return;
    }
    if (intent !== intent.toUpperCase()) {
      errors.push(
        `semantics.supported_intents.${i}: intent matching is exact and case-sensitive — use "${intent.toUpperCase()}", not "${intent}"`,
      );
      return;
    }
    if (!DOCUMENTED_INTENTS.has(intent)) {
      warnings.push(
        `semantics.supported_intents.${i}: "${intent}" is not in the locally documented canonical set. ` +
        `Verify with getCanonicalIntents() before registering — a non-canonical intent reverts registerMiner.`,
      );
    }
  });
}

function validateLimitations(doc: Record<string, unknown>, errors: string[]): void {
  const limitations = doc.limitations;
  if (limitations === undefined) return;

  if (!Array.isArray(limitations)) {
    errors.push("limitations: must be a list");
    return;
  }
  limitations.forEach((entry, i) => {
    const at = `limitations.${i}`;
    if (!isPlainObject(entry)) {
      errors.push(`${at}: must be an object`);
      return;
    }
    for (const required of ["code", "message"] as const) {
      if (entry[required] === undefined) {
        errors.push(`${at}: missing required field: ${required}`);
      }
    }
    if (typeof entry.code === "string" && entry.code !== entry.code.toUpperCase()) {
      errors.push(`${at}.code: must be UPPER_SNAKE_CASE`);
    }
    if (typeof entry.property === "string" && !LIMITATION_PROPERTIES.has(entry.property)) {
      errors.push(
        `${at}.property: must be one of ${[...LIMITATION_PROPERTIES].join(", ")}`,
      );
    }
    if (typeof entry.operator === "string" && !LIMITATION_OPERATORS.has(entry.operator)) {
      errors.push(
        `${at}.operator: must be one of ${[...LIMITATION_OPERATORS].join(", ")}`,
      );
    }
    if (entry.property === "rate" && entry.window_seconds === undefined) {
      errors.push(`${at}: property "rate" requires window_seconds`);
    }
  });
}

function validateOnChain(doc: Record<string, unknown>, errors: string[]): void {
  const onChain = doc.on_chain;
  if (onChain === undefined) return;

  if (!isPlainObject(onChain)) {
    errors.push("on_chain: must be an object");
    return;
  }
  if (onChain.transform === undefined) {
    errors.push("on_chain: missing required field: transform");
  } else if (typeof onChain.transform !== "string" || !TRANSFORMS.has(onChain.transform)) {
    errors.push(`on_chain.transform: must be one of ${[...TRANSFORMS].join(", ")}`);
  }
  if (onChain.min_price_usdc !== undefined) {
    const price = Number(onChain.min_price_usdc);
    if (!Number.isFinite(price)) {
      errors.push("on_chain.min_price_usdc: must be a number");
    } else if (price < 0.01) {
      errors.push(
        `on_chain.min_price_usdc: the network minimum floor is 0.01 USDC (got ${price})`,
      );
    }
  }
}

function validateRoot(
  doc: Record<string, unknown>,
  errors: string[],
  warnings: string[],
): void {
  checkClosedSet(doc, ROOT_KEYS, "(root)", errors);

  for (const required of ["version", "kind", "id", "slug", "name", "base_url"] as const) {
    if (doc[required] === undefined) {
      errors.push(`(root): missing required field: ${required}`);
    }
  }

  if (doc.version !== undefined && doc.version !== "1") {
    errors.push(`version: must be the string "1" (got ${JSON.stringify(doc.version)})`);
  }
  if (typeof doc.kind === "string" && !KINDS.has(doc.kind)) {
    errors.push(`kind: must be one of ${[...KINDS].join(", ")} (got "${doc.kind}")`);
  }
  if (doc.protocol !== undefined) {
    if (typeof doc.protocol !== "string" || !PROTOCOLS.has(doc.protocol)) {
      errors.push(`protocol: must be one of ${[...PROTOCOLS].join(", ")}`);
    }
  }
  if (doc.id !== undefined && !Number.isInteger(doc.id)) {
    errors.push(`id: must be a numeric integer (got ${JSON.stringify(doc.id)})`);
  }
  if (doc.slug !== undefined) {
    if (typeof doc.slug !== "string" || !SLUG_PATTERN.test(doc.slug)) {
      errors.push(
        `slug: must be kebab-case matching ${SLUG_PATTERN.source} (got ${JSON.stringify(doc.slug)})`,
      );
    }
  }
  if (typeof doc.base_url === "string") {
    if (!/^https?:\/\//.test(doc.base_url)) {
      errors.push('base_url: must start with "http://" or "https://"');
    } else if (doc.base_url.startsWith("http://")) {
      warnings.push(
        "base_url: plain http is accepted but only appropriate for node-local miners — prefer https for a hosted upstream",
      );
    }
  }

  if (doc.kind === "validator") {
    const polling = doc.polling;
    if (!isPlainObject(polling) || polling.interval_seconds === undefined) {
      errors.push('polling: kind "validator" requires polling.interval_seconds');
    }
  }

  if (doc.docs !== undefined) {
    if (!isPlainObject(doc.docs)) errors.push("docs: must be an object");
    else checkClosedSet(doc.docs, DOCS_KEYS, "docs", errors);
  }
  if (doc.errors !== undefined) {
    if (!isPlainObject(doc.errors)) errors.push("errors: must be an object");
    else checkClosedSet(doc.errors, ERRORS_KEYS, "errors", errors);
  }

  if (doc.endpoints === undefined) {
    warnings.push(
      "(root): no endpoints declared — a miner with no endpoints is registrable but not routable",
    );
  }
}

/** Validate a parsed miner YAML document against the YAML Miner Standard. */
export function validateMinerDocument(doc: unknown): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!isPlainObject(doc)) {
    return { valid: false, errors: ["(root): document must be a YAML mapping"], warnings };
  }

  validateRoot(doc, errors, warnings);
  validateEndpoints(doc, errors);
  validateAuth(doc, errors);
  validateSemantics(doc, errors, warnings);
  validateLimitations(doc, errors);
  validateOnChain(doc, errors);

  return { valid: errors.length === 0, errors, warnings };
}
