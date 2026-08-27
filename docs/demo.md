# Demo

**Status: planned.** Nothing here has been rehearsed — there is no working
application yet. This is the target, written down early so the build aims at it.

Target length: **2–5 minutes.**

---

## What the judge must leave with

> Without Telegraph, this agent would have acted on an unverified signal.

Everything below serves that sentence. Anything that does not is cut.

---

## Structure

| # | Beat | ~Time | Point |
|---|---|---|---|
| 1 | The problem | 0:20 | Field observations drive expensive decisions and arrive from bad conditions |
| 2 | An observation | 0:20 | Concrete: site, coordinates, time, reported condition |
| 3 | The naive path | 0:15 | One API, one opinion, no way to tell a good reading from a confidently wrong one |
| 4 | Assess | 0:10 | One click — the single primary action |
| 5 | **Two real miners** | 0:30 | Both calls visible, named, paid. One is **ours**, registered on Telegraph |
| 6 | Corroboration | 0:30 | Providers agree with each other — and disagree with the report |
| 7 | **DISPUTED** | 0:20 | The verdict flips to re-verify. **The moment.** |
| 8 | Why | 0:30 | The rule that fired, the deltas, the tolerance exceeded |
| 9 | Evidence | 0:30 | Raw answers, `signal_hash` values, payment transactions |
| 10 | Act | 0:20 | Re-verification dispatched — a decision, not a dashboard |
| 11 | The flywheel | 0:25 | Our miner serves this app; usage is real demand; demand drives ranking |

## The contrast beat

Run the same observation twice — once **CORROBORATED**, once **DISPUTED**. Two
runs, same screen, opposite outcomes. The gate is visibly doing work rather than
decorating a result.

If time allows, a third: kill one provider to show **DEGRADED** — the system
refusing to issue a verdict on a single source. That beat is what separates a
trust product from a weather widget.

---

## Reliability rules

The demo path uses **real Telegraph miners and real x402 payments**. No mocks, no
recorded responses, no "simulated" anything. A demo that fakes the core claim is
worse than one that shows a live failure honestly.

Consequences to plan for:

- **Pre-flight before presenting.** Both miners live, wallet funded, our miner
  `active`, one full end-to-end run completed.
- **Rehearse the failure.** If a provider dies mid-demo, `DEGRADED` renders
  correctly and the narration covers it: *this is the system refusing to guess.*
  Handled well, it is a better beat than the happy path.
- **Latency is a demo property.** Two concurrent paid round-trips, not
  sequential. Loading states are honest and show which provider is outstanding.
- **Fixed scenarios, real calls.** Pre-chosen coordinates and times give
  reproducible narration; the Telegraph calls behind them remain live.

---

## What we will not claim

- Not "verified as true" — **corroborated**.
- Not "proof" — **evidence**.
- Not "the operator was wrong" — **the evidence does not support acting yet**.
- Not a user or usage number we cannot trace to an `evidence/` record.

The product's credibility rests on being careful about exactly this. Overclaiming
in the demo would undermine the one thing that makes it interesting.

---

## Open

Recording format, whether the second miner is Zeus, the demo site and scenario
set, and whether the flywheel beat is narrated or shown on the leaderboard. All
depend on live network access.
