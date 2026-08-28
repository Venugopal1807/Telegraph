# Demo

**Status: not rehearsable yet.** The flow below is real and runs today against
stub providers; it cannot be recorded as a submission until the miner is
deployed and registered, because the demo path must use live Telegraph.

Target length: **90 seconds.**

---

## The sentence the judge must leave with

> Without Telegraph, this agent would have acted on an unverified field report.

Everything below serves that. Anything that does not is cut.

## Run of show

| Time | Beat | Point |
|---|---|---|
| 0:00 | Field report on screen — site, coordinates, "Heavy rain" | Concrete, not abstract |
| 0:10 | Click **VERIFY FIELD CONDITION** | One screen, one action |
| 0:15 | Two Telegraph miners queried, concurrently, named on screen | **Real miners, one of them ours** |
| 0:25 | Both signals land — condition, temperature, latency, signal hash | Evidence, not assertion |
| 0:30 | Verdict | The moment |
| 0:40 | The "Why" panel — each gate, each threshold, pass or fail | Deterministic and reproducible |
| 0:50 | Signal hashes and the evidence record | Provenance a third party can check |
| 1:00 | "One of those providers is our own registered miner" | The flywheel |
| 1:10 | Real usage: requests served, score, rank | Only if real |
| 1:20 | "A single API would have agreed with the report and been wrong" | Why a marketplace, not an API |

## Scenarios

**A — CORROBORATED.** Coordinates where both live miners genuinely agree with
the reported condition. Verdict `CORROBORATED`, action `ALLOW`.

**B — CONFLICT.** The strongest beat: two independent providers agree *with each
other and against the report*. The verdict flips to `BLOCK_AND_REVERIFY`.

> **This must be real.** The field report is a controlled input — that is
> legitimate, an operator's report is exactly the thing under test. The
> Telegraph responses are not. If a genuine conflict cannot be produced at demo
> time, **show scenario C instead and say so.** Faking a conflict would destroy
> the one claim that makes this product interesting.

**C — INSUFFICIENT EVIDENCE.** Kill one provider. The system refuses to issue a
verdict on a single source. This is the beat that separates a trust product from
a weather widget, and it is reproducible on demand — which makes it the safest
closer if the network is unreliable.

## Fallbacks

| If | Then |
|---|---|
| One miner is down | Scenario C — it demonstrates the safety property rather than hiding it |
| Both are down | Show the "Telegraph could not be reached" state. **No assessment was produced** is the correct behaviour, and saying so is stronger than a recorded video |
| A miner is slow | The loading state names which provider is outstanding |
| No genuine conflict available | Say so, show C, do not fake B |

## Pre-flight

```bash
npm run miner:regcheck     # miner active, endpoint reachable
npm run miner:audit        # yaml and service still agree
curl -s https://<miner-url>/healthz
```

Then one full end-to-end run before presenting. If the miner is on a free tier,
warm it first — cold start is tens of seconds against a ~20 second spot-check
cadence.

## Language

Corroboration, not proof. Agreement, not truth. "The evidence does not support
acting yet", never "the operator is wrong". Two providers agreeing does not
establish reality — two of the live `WEATHER_CHECK` miners demonstrably share an
upstream.

## Not yet captured

Recording, live scenario A, live scenario B, and every real usage number. All
gated on deployment.
