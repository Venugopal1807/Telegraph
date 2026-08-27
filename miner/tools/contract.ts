/**
 * Response-contract checks for the Open-Meteo upstream.
 *
 * Kept separate from preflight.ts so the assertions are unit-testable without a
 * network. preflight.ts owns the real HTTP call; this module only inspects a
 * payload that has already been fetched.
 *
 * These checks enforce what the miner YAML PROMISES: the fields named in
 * `semantics.signal_mapping` and every `on_chain.fields[].source_path` must
 * actually resolve, or the miner will register successfully and then serve
 * unusable signals.
 */

export interface ContractCheck {
  name: string;
  ok: boolean;
  detail: string;
}

/** Resolve a dot-path like `current.temperature_2m` against a payload. */
export function resolvePath(payload: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((node, segment) => {
    if (node === null || node === undefined) return undefined;
    if (Array.isArray(node)) {
      const index = Number(segment);
      return Number.isInteger(index) ? node[index] : undefined;
    }
    if (typeof node === "object") return (node as Record<string, unknown>)[segment];
    return undefined;
  }, payload);
}

function check(name: string, ok: boolean, detail: string): ContractCheck {
  return { name, ok, detail };
}

/** Assert an Open-Meteo response carries the coordinates that were requested. */
export function checkCoordinates(
  payload: unknown,
  requested: { latitude: number; longitude: number },
): ContractCheck[] {
  // Coordinates may sit at the root (a raw upstream shape) or under
  // `location` (our normalized shape). Accept either rather than assuming.
  const lat = resolvePath(payload, "location.latitude") ?? resolvePath(payload, "latitude");
  const lon = resolvePath(payload, "location.longitude") ?? resolvePath(payload, "longitude");

  // Open-Meteo snaps to its model grid, so an exact match is the wrong test.
  // A degree of tolerance catches a genuinely wrong location without failing on
  // legitimate grid snapping.
  const near = (got: unknown, want: number) =>
    typeof got === "number" && Math.abs(got - want) <= 1;

  return [
    check(
      "latitude echoed",
      near(lat, requested.latitude),
      `requested ${requested.latitude}, got ${String(lat)}`,
    ),
    check(
      "longitude echoed",
      near(lon, requested.longitude),
      `requested ${requested.longitude}, got ${String(lon)}`,
    ),
  ];
}

/** Assert the field named by `semantics.signal_mapping.label_field` resolves. */
export function checkSignalMapping(payload: unknown, labelField: string): ContractCheck {
  const value = resolvePath(payload, labelField);
  return check(
    `signal_mapping.label_field "${labelField}" resolves`,
    value !== undefined && value !== null,
    value === undefined ? "field absent from response" : `type ${typeof value}`,
  );
}

export interface OnChainField {
  name?: unknown;
  source_path?: unknown;
}

/** Assert every declared on_chain source_path resolves to a usable value. */
export function checkOnChainPaths(
  payload: unknown,
  fields: { strings?: OnChainField[]; integers?: OnChainField[]; bools?: OnChainField[] },
): ContractCheck[] {
  const checks: ContractCheck[] = [];

  for (const [group, entries] of Object.entries(fields)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      const path = entry?.source_path;
      if (typeof path !== "string") continue;
      const value = resolvePath(payload, path);
      const name = typeof entry.name === "string" ? entry.name : path;

      let ok = value !== undefined && value !== null;
      let detail = ok ? `= ${JSON.stringify(value)}` : "path does not resolve";

      // An integers[] slot that resolves to a non-numeric value would silently
      // produce a garbage on-chain payload, so type it here rather than later.
      if (ok && group === "integers" && typeof value !== "number") {
        ok = false;
        detail = `expected a number for integers[], got ${typeof value}`;
      }
      checks.push(check(`on_chain.${group} "${name}" (${path})`, ok, detail));
    }
  }
  return checks;
}

/** Detect Open-Meteo's in-body error shape: {error: true, reason: "..."}. */
export function checkUpstreamError(payload: unknown): ContractCheck {
  const isError = resolvePath(payload, "error") === true;
  const reason = resolvePath(payload, "reason");
  return check(
    "upstream reported no error",
    !isError,
    isError ? `reason: ${String(reason)}` : "no error field",
  );
}
