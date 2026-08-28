# Field Integrity Sentinel

An operational agent that does not blindly trust a field report.

Before an operation acts on an observation from the ground, Sentinel checks it
against live machine intelligence supplied by **independent Telegraph miners**,
compares the signals, and decides whether to proceed or demand re-verification.

> **Status.** The miner, client, decision engine and interface are built and
> covered by **271 tests**. **No miner is registered and no request has reached
> live Telegraph** — the development environment is blocked by an egress policy.
> Honest metrics, including the zeroes, are in
> [`docs/judging-evidence.md`](docs/judging-evidence.md).

---

## The problem

Field operations act on observations captured in bad conditions — weak
connectivity, delayed sync, stale context, uncertain location, a tired operator
at the end of a shift. Acting on a wrong report is expensive. Re-verifying
everything is also expensive.

The question that matters is not *"what did the operator report?"* but:

> **Is this observation consistent enough with independent evidence to act on?**

## Why existing approaches fall short

Calling one weather API gives you one opinion with no way to tell a correct
reading from a confidently wrong one. Asking an LLM produces a fluent answer
with no provenance and no reproducibility. Neither can tell you that two
independent providers *disagree* — which is the single most useful thing to know
before acting.

## Why Telegraph

Three properties, and only the third needs a marketplace:

1. **Independent providers for one capability.** Several miners serve
   `WEATHER_CHECK`, so an answer can be *cross-checked* rather than merely
   retrieved.
2. **A scored supply side.** Miners carry validator-graded reputation, so *who
   answered* means something.
3. **An evidence trail.** Each answer yields a `signal_hash` recorded by the
   protocol and a settled payment — a receipt a third party can check.

Without Telegraph this product would consult one API and take its word. That
sentence is the whole thesis.

## What we do not claim

Two providers agreeing does not prove reality — they can share an upstream, a
model, or a bug. Two of the live `WEATHER_CHECK` miners demonstrably both wrap
Open-Meteo. So this system establishes **cross-provider corroboration**, never
truth. `CONFLICT` means *the evidence does not support acting yet* — never *the
operator is wrong*.

---

## Architecture

```
Field observation  ──▶  Sentinel orchestrator  ──▶  Telegraph client
                                │                        │
                                │                   Miner A + Miner B
                                │                    (concurrent)
                                ▼                        │
                     Signal normalization  ◀─────────────┘
                                │
                                ▼
                      Decision engine  ──▶  CORROBORATED / CONFLICT /
                                │            INSUFFICIENT_EVIDENCE
                                ▼
                        Evidence record (JSONL)
```

The client returns **intelligence**. It never returns `ALLOW`. The decision
engine is the sole authority on the verdict, so protocol plumbing can never
quietly change an operational outcome.

The engine is **deterministic and rule-based** — no LLM in the verdict path. A
judge, or an operator whose shift depends on it, must be able to read exactly
why a verdict came out as it did and reproduce it.

Four gates run in order, and the order is load-bearing:

1. **Freshness** — comparing an hours-old report to current conditions would
   manufacture a conflict out of elapsed time alone.
2. **Provider count** — a missing provider is missing evidence, *never* agreement.
3. **Providers vs. each other** — no consistent machine view means no verdict.
4. **Report vs. their consensus** — only reached if 1–3 pass.

## Our miner

We also supply one of the providers: a `WEATHER_CHECK` miner backed by
Open-Meteo. So the application is real routed demand for our own miner — the
flywheel Telegraph is built around.

It never gets deciding weight. If ours is the only provider answering, the state
is `INSUFFICIENT_EVIDENCE`, never a verdict. A system that trusted its own miner
alone would be the exact failure it exists to prevent.

Its response contract is fitted to live scoring evidence rather than
convention — see [`docs/miner.md`](docs/miner.md).

---

## Setup

Requires **Node 20+** (`@x402/*` signs via WebCrypto).

```bash
npm install
npm test                  # 271 tests
npm run typecheck

npm run miner:validate    # YAML schema + SHA-256
npm run miner:serve       # the miner service
npm run app               # the interface, http://localhost:3000
```

`npm run app:stub` runs with synthetic providers for UI work. It requires an
explicit env var, prefixes every slug `STUB-`, and banners every screen. **It is
never the demo path.**

## Live integration

| Command | What it does |
|---|---|
| `npm run miner:regcheck` | Read-only pre-registration checks — canonical intent, id/slug, endpoint. No key, no gas. |
| `npm run miner:preflight` | Real upstream call. Fails loudly if unreachable; never implies a pass. |
| `npm run miner:hash` | SHA-256 + expected IPFS CID |

Endpoints used: `GET /api/miners`, `GET /api/miners/{registrationId}`,
`GET /engine/v1/intents`, `GET /engine/v1/signal/{hash}`,
`POST /engine/v1/ask/{minerId}`, `POST /engine/v1/ask`.

## Evidence

[`docs/judging-evidence.md`](docs/judging-evidence.md) — every metric labelled
**[VERIFIED]** or **[NOT MEASURED]**. Screenshots in
[`docs/screenshots/`](docs/screenshots/).

## Limitations

Nothing is live yet. x402 signing is unverified against a real challenge.
Provider independence is not proven. Open-Meteo's instantaneous reading runs
cooler than station observations. Its free tier is non-commercial and that
question is unresolved. All detailed in the evidence document.

## Future work

Deploy and register the miner · first real end-to-end request · BLE and
offline-first capture for genuine field conditions · more intents where they
serve the workflow.

## Repository

```
app/server   observation schema, decision engine, orchestrator, HTTP server
app/web      the decision interface (one screen, zero dependencies)
miner        miner YAML, normalization service, validation tooling
packages     Telegraph client, x402 boundary, evidence layer
docs         research, architecture, miner, evidence, demo
tests        271 tests
```

Start with [`docs/engineering-rules.md`](docs/engineering-rules.md), then
[`docs/telegraph-research.md`](docs/telegraph-research.md).
