/**
 * The field observation — what an operator reports from the ground.
 *
 * Validation is strict and total: an observation that cannot be trusted as
 * *input* must never reach the decision engine, because a malformed report
 * that silently defaults would produce a confident answer about nothing.
 */

export type ObservationSource = "field_operator" | "sensor" | "imported";

export interface FieldObservation {
  site: string;
  latitude: number;
  longitude: number;
  /** Free text as the operator wrote it, e.g. "heavy rain, standing water". */
  observed_condition: string;
  /** ISO-8601. Deliberately separate from submission time: field data arrives late. */
  observed_at: string;
  source: ObservationSource;
  note?: string;
}

export class ValidationError extends Error {
  constructor(readonly field: string, message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

const SOURCES: ObservationSource[] = ["field_operator", "sensor", "imported"];

/** Clock skew we tolerate before calling a timestamp impossible. */
export const FUTURE_TOLERANCE_MS = 5 * 60_000;

export function parseObservation(input: unknown, now = new Date()): FieldObservation {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new ValidationError("_", "observation must be an object");
  }
  const o = input as Record<string, unknown>;

  const str = (field: string, max: number): string => {
    const v = o[field];
    if (typeof v !== "string" || v.trim() === "") {
      throw new ValidationError(field, `${field} is required and must be a non-empty string`);
    }
    if (v.length > max) throw new ValidationError(field, `${field} must be ${max} characters or fewer`);
    return v.trim();
  };

  const coord = (field: string, limit: number): number => {
    const v = o[field];
    if (typeof v !== "number" || !Number.isFinite(v)) {
      throw new ValidationError(field, `${field} must be a finite number`);
    }
    if (v < -limit || v > limit) {
      throw new ValidationError(field, `${field} must be between -${limit} and ${limit}`);
    }
    return v;
  };

  const site = str("site", 120);
  const latitude = coord("latitude", 90);
  const longitude = coord("longitude", 180);
  const observed_condition = str("observed_condition", 500);

  const rawAt = o.observed_at;
  if (typeof rawAt !== "string") throw new ValidationError("observed_at", "observed_at is required (ISO-8601)");
  const at = new Date(rawAt);
  if (Number.isNaN(at.getTime())) throw new ValidationError("observed_at", "observed_at is not a valid ISO-8601 timestamp");
  if (at.getTime() > now.getTime() + FUTURE_TOLERANCE_MS) {
    throw new ValidationError("observed_at", "observed_at is in the future");
  }

  const source = o.source;
  if (typeof source !== "string" || !SOURCES.includes(source as ObservationSource)) {
    throw new ValidationError("source", `source must be one of ${SOURCES.join(", ")}`);
  }

  const out: FieldObservation = {
    site, latitude, longitude, observed_condition,
    observed_at: at.toISOString(),
    source: source as ObservationSource,
  };
  if (o.note !== undefined) {
    if (typeof o.note !== "string") throw new ValidationError("note", "note must be a string");
    if (o.note.length > 1000) throw new ValidationError("note", "note must be 1000 characters or fewer");
    out.note = o.note.trim();
  }
  return out;
}

/** Age of the observation in minutes, relative to `now`. Never negative. */
export function observationAgeMinutes(obs: FieldObservation, now = new Date()): number {
  return Math.max(0, (now.getTime() - new Date(obs.observed_at).getTime()) / 60_000);
}
