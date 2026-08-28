/**
 * The integrity decision.
 *
 * Deterministic and rule-based on purpose. A judge — or an operator whose
 * shift depends on it — must be able to read exactly why a verdict came out
 * the way it did, and reproduce it. An LLM in this position would make the
 * outcome unexplainable and unrepeatable. An LLM may later help *phrase* an
 * explanation; it never *makes* the decision.
 *
 * Vocabulary discipline (see docs/architecture.md §3): this module establishes
 * corroboration, never truth. Two providers agreeing does not prove reality —
 * they can share an upstream, a model, or a bug. CONFLICT means the evidence
 * does not support acting yet, never that the operator is wrong.
 */
import type { FieldObservation } from "./observation.js";
import { observationAgeMinutes } from "./observation.js";
import {
  classifyCondition, classifyIntensity, providerConditionClass, isUsable,
  type ConditionClass, type ProviderSignal,
} from "./signals.js";

export type DecisionState = "CORROBORATED" | "CONFLICT" | "INSUFFICIENT_EVIDENCE";
export type Recommendation = "ALLOW" | "BLOCK_AND_REVERIFY" | "REQUEST_VERIFICATION";

export interface Thresholds {
  /** Beyond this, current conditions can no longer speak to the report. */
  freshnessWindowMinutes: number;
  /** Independent providers required before any verdict is possible. */
  minUsableProviders: number;
  /** Provider-to-provider temperature spread that still counts as agreement. */
  providerAgreementToleranceC: number;
  /** Probability at or above which an unclassifiable provider reads as precipitation. */
  precipitationProbabilityPct: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  freshnessWindowMinutes: 60,
  minUsableProviders: 2,
  providerAgreementToleranceC: 3.0,
  precipitationProbabilityPct: 70,
};

export interface Check {
  name: string;
  passed: boolean;
  detail: string;
}

export interface IntegrityAssessment {
  state: DecisionState;
  recommendation: Recommendation;
  /** The single rule that determined the outcome. */
  deciding_rule: string;
  headline: string;
  checks: Check[];
  observation: {
    site: string;
    reported: string;
    reported_class: ConditionClass;
    reported_intensity: string;
    age_minutes: number;
  };
  providers: {
    provider: string;
    condition_class: ConditionClass;
    condition_text: string | null;
    temperature_c: number | null;
    usable: boolean;
    signal_hash?: string;
  }[];
  thresholds: Thresholds;
  assessed_at: string;
}

const check = (name: string, passed: boolean, detail: string): Check => ({ name, passed, detail });

export function assess(
  observation: FieldObservation,
  signals: ProviderSignal[],
  opts: { thresholds?: Thresholds; now?: Date } = {},
): IntegrityAssessment {
  const t = opts.thresholds ?? DEFAULT_THRESHOLDS;
  const now = opts.now ?? new Date();
  const checks: Check[] = [];

  const reportedClass = classifyCondition(observation.observed_condition);
  const reportedIntensity = classifyIntensity(observation.observed_condition);
  const ageMinutes = observationAgeMinutes(observation, now);

  const providers = signals.map(s => ({
    provider: s.provider,
    condition_class: providerConditionClass(s, t.precipitationProbabilityPct),
    condition_text: s.condition_text,
    temperature_c: s.temperature_c,
    usable: isUsable(s),
    ...(s.signal_hash ? { signal_hash: s.signal_hash } : {}),
  }));

  const base = {
    headline: "",
    checks,
    observation: {
      site: observation.site,
      reported: observation.observed_condition,
      reported_class: reportedClass,
      reported_intensity: reportedIntensity,
      age_minutes: Math.round(ageMinutes),
    },
    providers,
    thresholds: t,
    assessed_at: now.toISOString(),
  };

  const insufficient = (rule: string, headline: string): IntegrityAssessment => ({
    ...base, state: "INSUFFICIENT_EVIDENCE", recommendation: "REQUEST_VERIFICATION",
    deciding_rule: rule, headline,
  });

  // ── Gate 1: freshness ─────────────────────────────────────────────────────
  // Checked first. Comparing a hours-old report against current conditions
  // would manufacture a false conflict out of nothing but elapsed time.
  const fresh = ageMinutes <= t.freshnessWindowMinutes;
  checks.push(check("observation is fresh enough to compare", fresh,
    `${Math.round(ageMinutes)} min old, window ${t.freshnessWindowMinutes} min`));
  if (!fresh) {
    return insufficient("observation_stale",
      `Report is ${Math.round(ageMinutes)} minutes old — too old to compare against current conditions`);
  }

  // ── Gate 2: enough independent providers ──────────────────────────────────
  // A missing provider is missing evidence. It is never agreement.
  const usable = signals.filter(isUsable);
  const enough = usable.length >= t.minUsableProviders;
  checks.push(check("enough independent providers responded", enough,
    `${usable.length} usable of ${signals.length} queried, need ${t.minUsableProviders}`));
  if (!enough) {
    return insufficient("insufficient_providers",
      usable.length === 0
        ? "No Telegraph provider returned a usable signal"
        : `Only ${usable.length} provider returned a usable signal — corroboration needs ${t.minUsableProviders}`);
  }

  // ── Gate 3: do the providers agree with each other? ───────────────────────
  const classes = usable.map(s => providerConditionClass(s, t.precipitationProbabilityPct));
  const known = classes.filter(c => c !== "UNKNOWN");
  const classesAgree = known.length >= t.minUsableProviders && new Set(known).size === 1;
  checks.push(check("providers agree on conditions", classesAgree,
    usable.map((s, i) => `${s.provider}=${classes[i]}`).join(", ")));

  const temps = usable.map(s => s.temperature_c).filter((n): n is number => n !== null);
  const spread = temps.length >= 2 ? Math.max(...temps) - Math.min(...temps) : null;
  const tempsAgree = spread === null || spread <= t.providerAgreementToleranceC;
  checks.push(check("provider temperatures agree", tempsAgree,
    spread === null ? "fewer than two temperatures to compare"
      : `spread ${spread.toFixed(1)}C, tolerance ${t.providerAgreementToleranceC}C`));

  if (!classesAgree || !tempsAgree) {
    return insufficient("providers_disagree",
      "Telegraph providers do not agree with each other — no consistent independent signal to compare against");
  }

  // ── Gate 4: does the report match what the providers agree on? ────────────
  const agreed = known[0]!;
  if (reportedClass === "UNKNOWN") {
    checks.push(check("report is classifiable", false, `could not classify "${observation.observed_condition}"`));
    return insufficient("report_unclassifiable",
      `Providers agree on ${agreed.toLowerCase()}, but the report could not be interpreted`);
  }
  checks.push(check("report is classifiable", true, `${reportedClass} (${reportedIntensity})`));

  const matches = reportedClass === agreed;
  checks.push(check("report matches provider consensus", matches,
    `report=${reportedClass}, providers=${agreed}`));

  if (!matches) {
    return {
      ...base, state: "CONFLICT", recommendation: "BLOCK_AND_REVERIFY",
      deciding_rule: "report_contradicts_providers",
      headline: `${usable.length} independent Telegraph providers agree on ${agreed.toLowerCase()}, ` +
                `but the field report says ${reportedClass.toLowerCase()}`,
    };
  }

  return {
    ...base, state: "CORROBORATED", recommendation: "ALLOW",
    deciding_rule: "report_corroborated",
    headline: `${usable.length} independent Telegraph providers corroborate the reported ${agreed.toLowerCase()}`,
  };
}
