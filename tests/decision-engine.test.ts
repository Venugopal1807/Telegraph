import { describe, it, expect } from "vitest";
import { parseObservation, ValidationError, type FieldObservation } from "../app/server/src/observation.js";
import { assess, DEFAULT_THRESHOLDS } from "../app/server/src/decision.js";
import { classifyCondition, providerConditionClass, type ProviderSignal } from "../app/server/src/signals.js";
import { describeWeatherCode } from "../miner/service/src/wmo.js";
import { isStubEnabled, assertStubSafety } from "../app/server/src/stub.js";

const NOW = new Date("2026-08-28T12:00:00Z");
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();

const obs = (over: Partial<FieldObservation> = {}): FieldObservation => ({
  site: "Field Site A", latitude: 17.385, longitude: 78.4867,
  observed_condition: "Heavy rain", observed_at: minutesAgo(10),
  source: "field_operator", ...over,
});

const sig = (provider: string, over: Partial<ProviderSignal> = {}): ProviderSignal => ({
  provider, condition_text: "Heavy rain", temperature_c: 24.0, feels_like_c: 26.0,
  precipitation_probability_pct: 90, observed_at: minutesAgo(5), ...over,
});

const run = (o: FieldObservation, s: ProviderSignal[]) => assess(o, s, { now: NOW });

describe("observation validation", () => {
  it("accepts a well-formed observation", () => {
    expect(parseObservation(obs(), NOW).site).toBe("Field Site A");
  });

  it.each([
    ["missing site", { site: "" }], ["missing condition", { observed_condition: "  " }],
    ["latitude out of range", { latitude: 91 }], ["longitude out of range", { longitude: -181 }],
    ["NaN latitude", { latitude: Number.NaN }], ["bad source", { source: "anonymous" }],
    ["unparseable timestamp", { observed_at: "yesterday" }],
  ])("rejects %s", (_n, patch) => {
    expect(() => parseObservation({ ...obs(), ...patch }, NOW)).toThrow(ValidationError);
  });

  it("rejects a future timestamp", () => {
    expect(() => parseObservation({ ...obs(), observed_at: new Date(NOW.getTime() + 3_600_000).toISOString() }, NOW))
      .toThrow(/future/);
  });

  it("tolerates minor clock skew", () => {
    expect(() => parseObservation({ ...obs(), observed_at: new Date(NOW.getTime() + 60_000).toISOString() }, NOW))
      .not.toThrow();
  });

  it.each([null, undefined, 42, "text", []])("rejects non-object input: %s", (v) => {
    expect(() => parseObservation(v, NOW)).toThrow(ValidationError);
  });
});

describe("condition classification", () => {
  it.each([
    ["Heavy rain", "PRECIPITATION"], ["Slight rain showers", "PRECIPITATION"],
    ["Thunderstorm", "PRECIPITATION"], ["Moderate snowfall", "PRECIPITATION"],
    ["Clear sky", "CLEAR"], ["Sunny", "CLEAR"],
    ["Partly cloudy", "CLOUDY"], ["Overcast", "CLOUDY"], ["Fog", "FOG"],
    ["", "UNKNOWN"], ["asdf qwerty", "UNKNOWN"],
    // Compound forms our own WMO map actually emits — these regressed once.
    ["Thunderstorm with heavy hail", "PRECIPITATION"], ["Snow grains", "PRECIPITATION"],
    ["Heavy snowfall", "PRECIPITATION"], ["Violent rain showers", "PRECIPITATION"],
    ["Light freezing drizzle", "PRECIPITATION"], ["Depositing rime fog", "FOG"],
    ["cloudy", "CLOUDY"], ["cloudless", "CLEAR"], ["foggy", "FOG"],
  ])("classifies %s as %s", (text, expected) => {
    expect(classifyCondition(text)).toBe(expected);
  });

  it("reads precipitation over cloud when both appear", () => {
    expect(classifyCondition("cloudy with heavy rain")).toBe("PRECIPITATION");
  });

  // A forecast of rain is not a report of rain.
  it("does not let probability override a stated condition", () => {
    expect(providerConditionClass(sig("p", { condition_text: "Clear sky", precipitation_probability_pct: 95 })))
      .toBe("CLEAR");
  });

  it("lets high probability promote an unclassifiable condition", () => {
    expect(providerConditionClass(sig("p", { condition_text: null, precipitation_probability_pct: 95 })))
      .toBe("PRECIPITATION");
  });
});

describe("CORROBORATED", () => {
  it("agrees when both providers match the report", () => {
    const r = run(obs(), [sig("field-integrity-weather"), sig("weatherapi", { temperature_c: 24.8 })]);
    expect(r.state).toBe("CORROBORATED");
    expect(r.recommendation).toBe("ALLOW");
    expect(r.deciding_rule).toBe("report_corroborated");
  });

  it("matches across different wordings of the same class", () => {
    const r = run(obs({ observed_condition: "torrential downpour" }),
      [sig("a", { condition_text: "Slight rain showers" }), sig("b", { condition_text: "Thunderstorm" })]);
    expect(r.state).toBe("CORROBORATED");
  });
});

describe("CONFLICT", () => {
  it("blocks when providers agree against the report", () => {
    const clear = { condition_text: "Clear sky", precipitation_probability_pct: 0 };
    const r = run(obs({ observed_condition: "Heavy rain" }),
      [sig("field-integrity-weather", clear), sig("weatherapi", { ...clear, temperature_c: 24.5 })]);
    expect(r.state).toBe("CONFLICT");
    expect(r.recommendation).toBe("BLOCK_AND_REVERIFY");
    expect(r.headline).toMatch(/agree on clear/i);
  });

  it("names the deciding rule and shows the failing check", () => {
    const clear = { condition_text: "Sunny", precipitation_probability_pct: 5 };
    const r = run(obs(), [sig("a", clear), sig("b", clear)]);
    expect(r.deciding_rule).toBe("report_contradicts_providers");
    expect(r.checks.find(c => c.name === "report matches provider consensus")?.passed).toBe(false);
  });
});

describe("INSUFFICIENT_EVIDENCE — the safety property", () => {
  // The single most important behaviour: absence is never agreement.
  it("does not treat a single provider as corroboration", () => {
    const r = run(obs(), [sig("field-integrity-weather")]);
    expect(r.state).toBe("INSUFFICIENT_EVIDENCE");
    expect(r.recommendation).not.toBe("ALLOW");
    expect(r.deciding_rule).toBe("insufficient_providers");
  });

  it("does not treat both providers failing as agreement", () => {
    const dead = { condition_text: null, temperature_c: null, precipitation_probability_pct: null };
    const r = run(obs(), [sig("a", dead), sig("b", dead)]);
    expect(r.state).toBe("INSUFFICIENT_EVIDENCE");
    expect(r.recommendation).not.toBe("ALLOW");
  });

  it("does not treat one dead provider plus one agreeing provider as corroboration", () => {
    const dead = { condition_text: null, temperature_c: null, precipitation_probability_pct: null };
    const r = run(obs(), [sig("a"), sig("b", dead)]);
    expect(r.state).toBe("INSUFFICIENT_EVIDENCE");
  });

  it("refuses when providers disagree with each other", () => {
    const r = run(obs(), [
      sig("a", { condition_text: "Heavy rain" }),
      sig("b", { condition_text: "Clear sky", precipitation_probability_pct: 0 }),
    ]);
    expect(r.state).toBe("INSUFFICIENT_EVIDENCE");
    expect(r.deciding_rule).toBe("providers_disagree");
  });

  it("refuses when provider temperatures diverge beyond tolerance", () => {
    const r = run(obs(), [sig("a", { temperature_c: 24 }), sig("b", { temperature_c: 34 })]);
    expect(r.state).toBe("INSUFFICIENT_EVIDENCE");
    expect(r.deciding_rule).toBe("providers_disagree");
  });

  it("refuses a stale observation before comparing anything", () => {
    const r = run(obs({ observed_at: minutesAgo(600) }), [sig("a"), sig("b")]);
    expect(r.state).toBe("INSUFFICIENT_EVIDENCE");
    expect(r.deciding_rule).toBe("observation_stale");
    // Staleness must be decided BEFORE the comparison, or a stale-but-matching
    // report would be waved through.
    expect(r.checks.find(c => c.name === "report matches provider consensus")).toBeUndefined();
  });

  it("refuses an uninterpretable report rather than guessing", () => {
    const r = run(obs({ observed_condition: "situation nominal" }), [sig("a"), sig("b")]);
    expect(r.state).toBe("INSUFFICIENT_EVIDENCE");
    expect(r.deciding_rule).toBe("report_unclassifiable");
  });

  it("never returns ALLOW for any degraded input", () => {
    const dead = { condition_text: null, temperature_c: null, precipitation_probability_pct: null };
    const cases = [
      [obs(), []], [obs(), [sig("a")]], [obs(), [sig("a", dead), sig("b", dead)]],
      [obs({ observed_at: minutesAgo(999) }), [sig("a"), sig("b")]],
      [obs({ observed_condition: "???" }), [sig("a"), sig("b")]],
    ] as const;
    for (const [o, s] of cases) expect(run(o, [...s]).recommendation).not.toBe("ALLOW");
  });
});

describe("explainability", () => {
  it("records every check with a human-readable detail", () => {
    const r = run(obs(), [sig("a"), sig("b")]);
    expect(r.checks.length).toBeGreaterThan(0);
    for (const c of r.checks) {
      expect(c.name).toBeTruthy();
      expect(c.detail).toBeTruthy();
    }
  });

  it("reports each provider's contribution, including unusable ones", () => {
    const dead = { condition_text: null, temperature_c: null, precipitation_probability_pct: null };
    const r = run(obs(), [sig("a"), sig("b", dead)]);
    expect(r.providers).toHaveLength(2);
    expect(r.providers.find(p => p.provider === "b")?.usable).toBe(false);
  });

  it("echoes the thresholds it applied, so a verdict is reproducible", () => {
    expect(run(obs(), [sig("a"), sig("b")]).thresholds).toEqual(DEFAULT_THRESHOLDS);
  });

  it("carries Telegraph signal hashes into the assessment", () => {
    const r = run(obs(), [sig("a", { signal_hash: "0xabc" }), sig("b")]);
    expect(r.providers.find(p => p.provider === "a")?.signal_hash).toBe("0xabc");
  });

  it("is deterministic — identical inputs give an identical assessment", () => {
    const [o, s] = [obs(), [sig("a"), sig("b")]];
    expect(JSON.stringify(run(o, s))).toBe(JSON.stringify(run(o, s)));
  });

  // Vocabulary discipline: the product establishes corroboration, not truth.
  it("never claims proof or truth in user-facing text", () => {
    const texts = [run(obs(), [sig("a"), sig("b")]),
                   run(obs(), [sig("a", { condition_text: "Clear sky", precipitation_probability_pct: 0 }),
                               sig("b", { condition_text: "Sunny", precipitation_probability_pct: 0 })])]
      .flatMap(r => [r.headline, ...r.checks.map(c => c.detail)]).join(" ");
    expect(texts).not.toMatch(/\b(proof|proven|prove|truth|verified as true|certain)\b/i);
  });
});

/**
 * Every description our own miner can emit must classify correctly — the two
 * sides of this product are written together, so a mismatch here is a silent
 * failure in the live path rather than a test-only concern.
 */
describe("WMO descriptions from our own miner", () => {
  const expected: Record<number, string> = { 0: "CLEAR", 1: "CLEAR", 2: "CLOUDY", 3: "CLOUDY", 45: "FOG", 48: "FOG" };
  const codes = [0,1,2,3,45,48,51,53,55,56,57,61,63,65,66,67,71,73,75,77,80,81,82,85,86,95,96,99];

  it.each(codes)("classifies WMO %i correctly", (code) => {
    const text = describeWeatherCode(code);
    expect(text).not.toBeNull();
    expect(classifyCondition(text)).toBe(expected[code] ?? "PRECIPITATION");
  });

  it("never returns UNKNOWN for a code our miner can emit", () => {
    for (const c of codes) expect(classifyCondition(describeWeatherCode(c))).not.toBe("UNKNOWN");
  });
});

/**
 * The stub must be impossible to enable in production. A demo that silently
 * served synthetic weather would be worse than one that refuses to boot.
 */
describe("stub cannot reach production", () => {
  const withEnv = (env: Record<string, string | undefined>, fn: () => void) => {
    const saved = { ...process.env };
    Object.assign(process.env, env);
    try { fn(); } finally { process.env = saved; }
  };

  it("is off by default", () => {
    withEnv({ SENTINEL_STUB: undefined, NODE_ENV: undefined }, () => {
      expect(isStubEnabled()).toBe(false);
    });
  });

  it("is off unless the flag is exactly \"1\"", () => {
    for (const v of ["0", "true", "yes", ""]) {
      withEnv({ SENTINEL_STUB: v, NODE_ENV: undefined }, () => expect(isStubEnabled()).toBe(false));
    }
  });

  it("enables only outside production", () => {
    withEnv({ SENTINEL_STUB: "1", NODE_ENV: undefined }, () => expect(isStubEnabled()).toBe(true));
  });

  it.each(["NODE_ENV", "SENTINEL_ENV"])("THROWS if requested with %s=production", (key) => {
    withEnv({ SENTINEL_STUB: "1", [key]: "production" }, () => {
      expect(() => isStubEnabled()).toThrow(/never serve production traffic/);
    });
  });

  it("does not throw in production when the stub was not requested", () => {
    withEnv({ SENTINEL_STUB: undefined, NODE_ENV: "production" }, () => {
      expect(() => assertStubSafety()).not.toThrow();
    });
  });
});
