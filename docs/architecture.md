# Architecture

Intended final architecture for **Field Integrity Sentinel**.

Status: **design**. Nothing in the Telegraph path is implemented yet. Where this
document describes future behaviour it says so; it never describes an
unimplemented component in the present tense.

---

## 1. The problem

Field operations act on observations captured in bad conditions — weak
connectivity, delayed sync, stale environmental context, uncertain location, a
tired operator typing at the end of a shift. The decision that matters is not
*"what did the operator report?"* but:

> **Is this observation consistent enough with independent evidence to act on?**

A single weather API cannot answer that. It gives one opinion with no way to tell
a correct reading from a confidently wrong one.

## 2. What Telegraph provides that a plain API does not

Three things, and only the third is unique to a marketplace:

1. **Independent providers for one capability.** Multiple miners serve
   `WEATHER_CHECK`. We can ask more than one and compare.
2. **A scored supply side.** Providers carry leaderboard reputation earned
   against validator-graded ground truth, so "who answered" is meaningful.
3. **An evidence trail.** Each answer yields a `signal_hash` recorded by the
   protocol and a settled on-chain payment — a receipt a third party can check.

Without Telegraph this system would consult one API and take its word. That
sentence is the product thesis.

---

## 3. Terminology discipline

**This system never claims to establish truth.** Two providers agreeing does not
prove reality: they can share an upstream model, a grid resolution, or a bug.

Permitted vocabulary — in code, UI copy, docs, and demo narration:

| Use | Never use |
|---|---|
| corroboration, corroborated | proof, proven |
| agreement, consistent, divergent | verified as true, confirmed real |
| confidence, integrity assessment | certainty, guaranteed |
| evidence, receipt | fact |
| `UNCERTAIN` — needs re-verification | `FALSE`, `fraudulent`, `lying` |

An `UNCERTAIN` verdict means *the evidence does not support acting yet* — never
*the operator is wrong*. The operator may well be right and both providers stale.

---

## 4. Pipeline

```
        ┌──────────────────────────────────────────────┐
        │  FIELD OBSERVATION                           │
        │  site · lat/lon · condition · observed_at    │
        └───────────────────────┬──────────────────────┘
                                │
                    ┌───────────▼───────────┐
                    │  CONTEXT EXTRACTION   │
                    │  normalise, validate  │
                    └───────────┬───────────┘
                                │  one question, asked twice
             ┌──────────────────┴──────────────────┐
             ▼                                     ▼
   ┌──────────────────────┐            ┌──────────────────────┐
   │ TELEGRAPH MINER A    │            │ TELEGRAPH MINER B    │
   │ ours (Open-Meteo)    │            │ independent (Zeus…)  │
   │ WEATHER_CHECK        │            │ WEATHER_CHECK        │
   └──────────┬───────────┘            └──────────┬───────────┘
              │  result + signal_hash + cost      │
              └──────────────────┬────────────────┘
                                 ▼
                  ┌──────────────────────────────┐
                  │  CORROBORATION               │
                  │  provider–provider agreement │
                  │  provider–observation delta  │
                  └──────────────┬───────────────┘
                                 ▼
                  ┌──────────────────────────────┐
                  │  CONFIDENCE GATE             │
                  │  explicit thresholds         │
                  └──────────────┬───────────────┘
                     ┌───────────┴───────────┐
                     ▼                       ▼
              ┌─────────────┐        ┌────────────────────┐
              │  TRUSTED    │        │  UNCERTAIN         │
              │ allow action│        │ request re-verify  │
              └──────┬──────┘        └─────────┬──────────┘
                     └───────────┬─────────────┘
                                 ▼
                  ┌──────────────────────────────┐
                  │  EVIDENCE RECEIPT            │
                  │  inputs · both answers ·     │
                  │  deltas · rule fired ·       │
                  │  signal_hash · payment tx    │
                  └──────────────────────────────┘
```

The fan-out is the heart of it. Everything else is plumbing.

---

## 5. The four decision states

Two providers and one observation produce four distinct situations. Collapsing
them into "trusted / untrusted" would throw away the most interesting one.

| Providers agree? | Observation matches? | State | Meaning |
|---|---|---|---|
| Yes | Yes | **CORROBORATED** | Independent sources agree with the operator. Proceed. |
| Yes | No | **DISPUTED** | Both providers agree *against* the report. The strongest signal, and the demo's centrepiece. |
| No | either | **INCONCLUSIVE** | Providers disagree; the network has no consistent answer. Not the operator's fault. |
| — | — | **DEGRADED** | A provider failed, timed out, or was revoked. Explicitly not a verdict. |

**DEGRADED is a first-class state, not an error banner.** A system that silently
downgrades to one provider when the other fails is exactly the unverified-signal
failure we exist to prevent. Losing corroboration must be visible.

---

## 6. Components

```
app/web        Single-screen UI: observation in, decision + evidence out
app/server     Orchestration: fan-out, corroboration, gate, evidence log
packages/      Typed Telegraph contract (types today; client next milestone)
miner/         Our WEATHER_CHECK miner YAML + validation tooling
evidence/      Append-only real run records
```

**Deliberately absent**, and to stay absent until the core workflow works:
authentication, billing, a database, an admin dashboard, BLE, native mobile,
offline sync, smart contracts, a chatbot, and MCP anywhere near the critical
path. Observations are structured JSON entered through the UI.

**No miner backend service.** Open-Meteo is wrapped declaratively by the YAML.
Adding a service would mean a second thing that can go down and trigger a Routing
Revocation, for no gain.

---

## 7. Observation schema (V1 draft)

```ts
interface FieldObservation {
  site: string;                 // human label, e.g. "North Ridge Pump Station"
  latitude: number;             // -90..90
  longitude: number;            // -180..180
  observed_at: string;          // ISO-8601 UTC
  source: "field_operator" | "sensor" | "imported";
  reported: {
    condition?: string;         // free text, e.g. "heavy rain, standing water"
    temperature_c?: number;
    wind_speed_ms?: number;
    precipitation?: boolean;
  };
  note?: string;
}
```

**[Design note]** `observed_at` is separate from submission time on purpose:
field data arrives late. An observation timestamped six hours ago cannot be
corroborated against *current* conditions, and the system must say so rather
than silently compare the wrong things. This is where offline-first reality
enters V1 without building offline sync.

---

## 8. Corroboration, concretely

Per comparable field, compute two deltas:

- **provider–provider**: `|A − B|` — do independent sources agree?
- **provider–observation**: `|mean(A,B) − reported|` — does the report fit?

Each field has an explicit tolerance (temperature in °C, wind in m/s, categorical
conditions by WMO code class). Tolerances are **configuration, not magic
numbers**, and are shown in the UI next to the result.

The gate is **deterministic and rule-based — no LLM.** A judge must be able to
read why a decision came out the way it did, and an LLM in this position would
make the verdict unexplainable and unreproducible. An LLM may later help
*phrase* an explanation; it will never *make* the decision.

**Staleness first.** If `observed_at` is older than the freshness window,
the result is `INCONCLUSIVE` with reason `observation_stale` — before any
comparison runs. Comparing a six-hour-old report against current conditions
would manufacture a false `DISPUTED`.

---

## 9. Telegraph integration

**Direct ask, not auto-routed.** `POST /engine/v1/ask/{minerId}` — we name both
miners deliberately, because corroboration requires two *known independent*
providers. Auto-routing (`/engine/v1/ask`) would pick one miner for us and could
route both calls to the same one, silently destroying independence.

Per call we retain: `miner_id`, `miner_name`, `result`, `cost_usd`,
`duration_ms`, `signal_hash`, and the settled payment tx — all of which go into
the receipt.

**[UNVERIFIED]** Both calls are paid x402 at ~$0.01 each, so one assessment costs
roughly $0.02 in testnet USDC. Confirm against a live 402 challenge before
relying on the figure.

Handled explicitly, never silently: `402` (pay and retry), `422` pre-request
rejection (**not charged**), a revoked or missing miner, and timeouts. Each maps
to `DEGRADED` with a stated cause.

---

## 10. Evidence

Every assessment appends one record to `evidence/` containing the observation,
both raw provider responses, computed deltas, the tolerance rule that fired, the
resulting state, both `signal_hash` values, payment tx hashes, and latencies.

**Only real runs are recorded.** Nothing synthetic, nothing from a test fixture,
nothing hand-edited. Track 3 counts real usage, and a metric we cannot trace to a
record is a metric we do not report.

---

## 11. Why our own miner is in the loop

Our `WEATHER_CHECK` miner is one of the two providers. This is a strategic
choice, not a convenience:

- It makes the Track 1 ↔ Track 3 flywheel real — our application is genuine
  routed demand for our own miner, which is the protocol's own thesis.
- It gives us a provider whose reliability we control.
- **It is also a conflict of interest, and the design accounts for it.** Our
  miner never gets deciding weight: `CORROBORATED` and `DISPUTED` both require
  *both* providers. If ours is the only one answering, the state is `DEGRADED`,
  never a verdict. A system that trusted its own miner alone would be exactly the
  unverified-signal problem it claims to solve.

---

## 12. Sequence

```
Operator        app/server              Miner A (ours)      Miner B (indep.)
   │  observation    │                        │                    │
   ├────────────────►│                        │                    │
   │                 │ validate + freshness   │                    │
   │                 ├───── ask ─────────────►│                    │
   │                 ├───── ask ──────────────┼───────────────────►│
   │                 │◄──── result + hash ────┤                    │
   │                 │◄──── result + hash ────┼────────────────────┤
   │                 │ corroborate → gate     │                    │
   │                 │ append evidence        │                    │
   │◄─ decision ─────┤                        │                    │
```

Calls run **concurrently** — latency is a demo property, and two sequential paid
round-trips would be visibly slow. Failure of one must not cancel the other; a
partial result is `DEGRADED`, which is information, not an error.
