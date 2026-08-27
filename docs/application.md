# Field Integrity Sentinel (Track 3)

Product definition. **Status: design — not implemented.**

See [`architecture.md`](architecture.md) for the pipeline and component layout.
This document covers what the product *is*, what it deliberately is not, and how
it will be judged.

---

## One sentence

Field Integrity Sentinel assesses whether a field observation is consistent
enough with independent Telegraph intelligence to act on — and shows its
evidence.

## The user

A field operations coordinator receiving observations from people in the field.
They must decide, quickly and repeatedly: *act on this, or send someone back to
check?* Acting on a wrong observation is expensive. Re-verifying everything is
also expensive. They need the decision triaged, with reasons.

## Why this needs Telegraph

Three properties, and only the third requires a marketplace:

1. Independent providers serve the same `WEATHER_CHECK` capability, so an answer
   can be **cross-checked** rather than merely retrieved.
2. Providers carry validator-graded reputation, so "who answered" means
   something.
3. Each answer yields a `signal_hash` and a settled payment — a receipt.

The honest framing: **without Telegraph this product would consult one weather
API and take its word.** That is the difference we are demonstrating, and it is
the sentence a judge should leave with.

We are not calling Telegraph decoratively. The corroboration between two
independent miners *is* the product. Remove Telegraph and there is no product —
only a weather lookup.

---

## The one killer workflow

Deliberately one. Not twenty features.

1. An observation arrives — site, coordinates, time, reported condition.
2. The operator asks for an integrity assessment.
3. The app asks **two independent Telegraph miners** the same question,
   concurrently — ours and a second, independent one.
4. It computes provider–provider agreement and provider–observation deltas.
5. A deterministic gate produces one of four states.
6. It explains which rule fired and why.
7. It shows the underlying evidence, including Telegraph provenance.
8. The decision is actionable: proceed, or dispatch re-verification.

## The four states

| State | Meaning | Action |
|---|---|---|
| **CORROBORATED** | Independent providers agree, and match the report | Proceed |
| **DISPUTED** | Providers agree *with each other, against the report* | Re-verify |
| **INCONCLUSIVE** | Providers disagree, or the observation is too stale to compare | Re-verify |
| **DEGRADED** | A provider failed, timed out, or was revoked | No verdict — corroboration unavailable |

`DEGRADED` is never dressed up as a verdict. Silently falling back to a single
provider would reproduce the exact failure this product exists to prevent.

## The visual moment

**DISPUTED.** Two independent providers agree with each other and disagree with
the field report. The recommendation flips to re-verify, and the evidence panel
shows both providers' raw answers, the deltas, the tolerance that was exceeded,
and both `signal_hash` values.

The narration: *"Without Telegraph, this agent would have acted on an unverified
signal."*

---

## Scope

### V1 builds

- One screen: observation in, decision + evidence out
- Structured JSON observation entry (form, plus a few loadable scenarios)
- Concurrent dual-miner Telegraph calls with real x402 payment
- Deterministic corroboration and confidence gate
- Evidence panel with Telegraph provenance and payment receipts
- Honest loading, error, and `DEGRADED` states
- Append-only evidence log of real runs

### V1 does not build

Authentication · billing · user profiles · admin dashboards · a database ·
generic settings · CRUD · social features · BLE · native mobile · offline sync ·
smart contracts · a chatbot · MCP on the critical path · Kubernetes ·
microservices · queues.

Each is either judged at zero or actively costs demo reliability. Reconsider only
after the core workflow works end to end.

### Explicitly deferred, not abandoned

BLE, offline-first sync, and native mobile are genuine team strengths and a
natural V2. Building them before the Telegraph path works would produce an
impressive shell around an unproven core. V1 keeps one honest nod to field
reality: `observed_at` is separate from submission time, so late-arriving data is
handled correctly rather than silently mis-compared.

---

## Design principles

- **One primary action.** The screen has a single obvious thing to do.
- **The verdict is the hierarchy.** State first, reasoning second, raw evidence
  third, on demand.
- **The gate is deterministic.** No LLM decides a verdict — a judge must be able
  to read exactly why an assessment came out as it did, and reproduce it. An LLM
  may later help *phrase* an explanation; it will never *make* the decision.
- **Show tolerances.** "3.1 °C apart, tolerance 2.0 °C" beats a bare verdict.
- **Never claim truth.** Corroboration, agreement, consistency, confidence — the
  vocabulary rules in `architecture.md` §3 are binding on UI copy.
- **Failure is information.** A dead provider is a visible state, not a spinner.

---

## Metrics

Recorded from the first real run, never reconstructed:

**Miner** — requests served, latency, upstream success rate, activation status,
grace-period standing, leaderboard position once ranked.

**Application** — real Telegraph requests, assessments completed, decision
latency, distribution across the four states, end-to-end runs, distinct testers,
repeat usage.

**Rule:** every number traces to an `evidence/` record. If it cannot be traced,
it is not reported. If there were seven testers, the number is seven. Fabricating
a metric would be worse than having a small one — it is the one failure that
cannot be corrected later.

---

## Open product questions

| Question | Blocks | Resolve by |
|---|---|---|
| Which second miner? Zeus is the known `WEATHER_CHECK` incumbent | Integration | `GET /api/miners?intent=WEATHER_CHECK` |
| Field tolerances (°C, m/s, WMO class) | Gate implementation | Calibrate against real paired responses |
| Freshness window for `observed_at` | Gate implementation | Product judgement; start at 60 min |
| Cost per assessment (~2 × $0.01) | Demo budget | Observe a live 402 challenge |
| Does the second miner return comparable fields? | Corroboration | Inspect real responses |

Every one needs live network access. None blocks Milestones 0–1.
