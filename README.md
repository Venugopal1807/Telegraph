# Field Integrity Sentinel

A Telegraph Protocol hackathon submission spanning **Track 1 (Miner)** and
**Track 3 (Application)**.

> **Status: research phase.** No implementation code yet. The protocol research
> that this project is built on is in [`docs/telegraph-research.md`](docs/telegraph-research.md)
> and is the source of truth for every design decision here.

---

## What this is

Field operations depend on information captured in bad conditions — weak
connectivity, stale environmental context, delayed sync, uncertain location.
The question that matters before acting on a field observation is:

> **Can this observation be trusted enough for an operational decision?**

Field Integrity Sentinel answers it by cross-checking the observation against
**verified machine intelligence from the Telegraph network** — not against a
single API, and not against an LLM's opinion.

### Why Telegraph is load-bearing here

Two *independent* Telegraph miners serve the same `WEATHER_CHECK` intent: our
own Open-Meteo-backed miner, and Zeus (Bittensor SN18). We ask both. Their
**agreement with each other, and their disagreement with the field report**, is
the confidence signal.

That matters for three reasons:

1. `WEATHER_CHECK` is a **Tier A — Deterministic** intent. Validators grade it
   by exact match against zkTLS-scraped ground truth, so "verified" means
   something stronger than an LLM asserting confidence.
2. Corroboration across independent providers is a property of a *marketplace*
   of miners. A single weather API cannot produce it.
3. The decision is backed by real evidence: a `signal_hash` recorded by the
   protocol, and a settled USDC payment on Base Sepolia.

The demo moment we are building toward: two independent miners agree, the field
report disagrees, and the agent **refuses to act** and demands re-verification.
*Without Telegraph, that agent would have acted on an unverified signal.*

---

## The two deliverables

| Track | Deliverable | Notes |
|---|---|---|
| **Track 1** | A live `WEATHER_CHECK` miner wrapping [Open-Meteo](https://open-meteo.com) | Declarative — a YAML integration, deliberately minimal. No backend service. |
| **Track 3** | The Field Integrity Sentinel application | Consumes real Telegraph miners, including our own. |

Track 2 (Script Author) is intentionally out of scope.

The two tracks are linked on purpose: our app is real demand for our own miner,
which is exactly the flywheel the protocol is built around — better intelligence
→ better evaluation → better ranking → more routing → more demand.

---

## Repository layout

```
docs/          Protocol research, architecture, runbooks, demo script
miner/         The registered miner YAML + hashing and preflight tooling
packages/      Shared typed Telegraph client
app/           server/ (Node + TS) and web/ (Next.js)
evidence/      Real run logs, tx hashes, latency samples — never fabricated
tests/
```

Only `docs/` exists today.

---

## Hard rules

These are enforced for every contributor, human or agent. The long form is in
[`CLAUDE.md`](CLAUDE.md).

- **No mocked Telegraph responses on the demo path.** Mocks are fine in unit
  tests and nowhere else.
- **No invented protocol behaviour.** Undocumented API shapes, YAML fields, or
  scoring rules get verified against the live network or flagged — never guessed.
- **No secrets in the repo.** No private keys, seed phrases, API keys, or `.env`
  files. Everything is read from the environment.
- **No on-chain transaction without explicit human approval.**
- **Never fabricate a metric.** If 7 people used it, the number is 7.

---

## Network

Base Sepolia (chain `84532`). Registration costs gas only — there is no bond.
Contract addresses are read from the Diamond at runtime rather than hardcoded;
see [`docs/telegraph-research.md`](docs/telegraph-research.md) for why.

Requires **Node.js 20+** — the `@x402/*` payment libraries sign via WebCrypto,
which Node 18 does not expose.
