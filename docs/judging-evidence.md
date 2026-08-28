# Judging Evidence

Everything measurable about this submission, with its provenance.

**Compiled:** 2026-08-28.

Every row is labelled **[VERIFIED]** — measured, with the command that produced
it — or **[NOT MEASURED]**. Nothing is estimated, and no number appears here
that was not produced by a command in this repository.

## The one thing to read first

**No miner is registered, and no request has ever reached live Telegraph.**

The development environment is blocked by an organization egress policy
(`x-deny-reason: host_not_allowed`) for every `telegraphprotocol.com` host,
`api.open-meteo.com`, `sepolia.base.org`, and every deployment provider API. So
every Track 1 metric and every real-usage metric below is **[NOT MEASURED]**,
and will stay that way until the miner service is deployed and registered.

What *is* verified is the engineering: the miner, the client, the decision
engine, and the interface all work end to end and are covered by 271 tests.

---

## Track 1 — Miner

| Metric | Value | Status |
|---|---|---|
| YAML passes documented schema | yes | **[VERIFIED]** `npm run miner:validate` |
| YAML SHA-256 | `0x448b12a4278463cb7e56a096b36ddfd9e07464395d62baf0badb09b9a23f07a2` | **[VERIFIED]** `npm run miner:hash` |
| YAML size / encoding | 8,671 bytes, pure ASCII, LF, one trailing newline | **[VERIFIED]** |
| Expected IPFS CID | `bafkreicermjkij4empfx4vvas2zw3x6z4b2giok5mk5pbow3bg42epyhui` | **[VERIFIED]** computed offline; implementation checked against two published IPFS vectors |
| Undocumented YAML fields | none | **[VERIFIED]** field-by-field audit |
| Service response size | 558 bytes without hourly series | **[VERIFIED]** real HTTP against a stub upstream |
| Service latency | 28 ms | **[VERIFIED]** same run — excludes real Open-Meteo, which is unreachable |
| WMO code coverage | 28/28 descriptions classify correctly | **[VERIFIED]** test |
| **Registered** | — | **[NOT MEASURED]** not registered |
| **Activation status** | — | **[NOT MEASURED]** |
| **Uptime** | — | **[NOT MEASURED]** not deployed |
| **Requests served** | — | **[NOT MEASURED]** |
| **Score / rank** | — | **[NOT MEASURED]** our miner has never been scored |
| **Demand from our application** | — | **[NOT MEASURED]** |

### Live scoring data we did observe

Operator-run `GET /scores?intent=WEATHER_CHECK` from an unrestricted network.
**These are other miners' scores, not ours.** **[VERIFIED]** as transcribed by
the operator; not observed from this environment.

| Epoch | Result |
|---|---|
| 283 | weatherapi 0.7676 · skywire 0.6374 · openweathermap 0.0184 · verity 0.0163 · zeus 0.0162 |
| 284 | all six miners 0.0136 – 0.0174 |
| 285 | empty — no records |
| 286 | all six miners 0.0141 – 0.0190 |

Two findings drove the miner's design:

- **`skywire` (0.6374) and `verity` (0.0163) both wrap Open-Meteo** — 39× apart
  on the same upstream. Presentation moves the score, not the provider.
- **`weatherapi` swung 51×** (0.7676 → 0.0152) across epochs with no change to
  itself. Epoch 283 is the only epoch in which any miner cleared 0.1.

---

## Track 3 — Application

| Metric | Value | Status |
|---|---|---|
| Decision states implemented | 3 (CORROBORATED / CONFLICT / INSUFFICIENT_EVIDENCE) | **[VERIFIED]** |
| End-to-end verification over HTTP | all 3 states | **[VERIFIED]** stub providers |
| Verification latency | 390 ms and 497 ms | **[VERIFIED]** stub providers, two runs |
| Input validation rejects bad coordinates | HTTP 400, `latitude must be between -90 and 90` | **[VERIFIED]** |
| One-provider-down handling | `INSUFFICIENT_EVIDENCE`, never `ALLOW` | **[VERIFIED]** live run + test |
| **Real Telegraph requests** | **0** | **[NOT MEASURED]** network blocked |
| **Verification runs by real users** | **0** | **[NOT MEASURED]** not deployed |
| **Evidence records from real runs** | **0** | **[NOT MEASURED]** `evidence/` holds only `.gitkeep` |
| **Sessions / repeat usage** | **0** | **[NOT MEASURED]** |

If this submission is judged today, the honest usage number is **zero**. That is
recorded here rather than obscured.

---

## Engineering evidence

| Metric | Value | Status |
|---|---|---|
| Tests | **277 passing**, 5 files | **[VERIFIED]** `npm test` |
| Typecheck | clean, strict | **[VERIFIED]** `npm run typecheck` |
| `npm audit` | 0 vulnerabilities | **[VERIFIED]** |
| Runtime dependencies | 2 (`ethers`, `yaml`) | **[VERIFIED]** |
| Secret scan | no keys, `.env` gitignored | **[VERIFIED]** |
| Miner preflight against a live service | PASS | **[VERIFIED]** local instance |
| Registration readiness | **NOT READY**, 3 blockers | **[VERIFIED]** `npm run miner:regcheck` |
| Chain consistency audit | **41 of 42 checks pass** | **[VERIFIED]** `npm run miner:audit` — the one failure is the placeholder `base_url` |
| Production build | compiles, runs under `NODE_ENV=production` | **[VERIFIED]** built server served a real request with zero devDependencies |
| Stub blocked in production | process throws at startup | **[VERIFIED]** `SENTINEL_STUB=1` + `NODE_ENV=production` refuses to boot |

### Safety invariants, each covered by a test

1. A missing or failed provider **never** becomes agreement.
2. No degraded input path reaches `ALLOW` — one provider, zero providers, one
   dead and one healthy, stale, or unclassifiable all resolve to
   `INSUFFICIENT_EVIDENCE`.
3. A paid ask is **never** retried — x402 settles on 2xx, so a repeat risks
   double-charging and a changed verdict.
4. User-facing text never claims proof or truth.
5. Evidence redaction strips secrets by key name **and** value shape.
6. Synthetic providers cannot reach production — the process refuses to start.

### Bugs the tests caught, that would have reached the live path

- `\bstorm\b` cannot match inside "Thunderstorm"; `\bsnow\b` cannot match
  "snowfall" — both classified as `UNKNOWN`. Our own miner emits those strings.
- "Mainly clear" classified as `CLOUDY`.
- Preflight assumed a root-level `latitude`; our response nests it under `location`.
- `"never Kelvin"` appeared in a units description — naming a wrong unit beside
  unit fields is exactly what cost `openweathermap` its epoch.
- The service started via `tsx`, a **devDependency**. Any host setting
  `NODE_ENV=production` skips devDependencies, so the start command would have
  died on boot — a failure that only appears in production. Now compiled.

---

## Screenshots

In [`screenshots/`](screenshots/), captured with a real browser driving the real
application. **Every one carries a red banner reading "STUB PROVIDERS —
SYNTHETIC DATA, NOT LIVE TELEGRAPH".** They demonstrate that the interface and
decision logic work; they are **not** evidence of live Telegraph usage.

| File | Shows |
|---|---|
| `01-idle.png` | The single screen and its one action |
| `02-corroborated.png` | Both providers agree with the report → ALLOW |
| `03-conflict.png` | Both providers agree *against* the report → BLOCK |
| `04-insufficient.png` | One provider times out → refuses to decide |

**[NOT MEASURED]:** miner configuration in the Telegraph registry, a live
Telegraph request, a real miner result, and a real evidence receipt. All four
require the network.

---

## Limitations

1. **Nothing is live.** No deployment, no registration, no real request.
2. **x402 signing is [UNVERIFIED].** The encoding matches the documentation and
   is unit-tested; no payment has settled.
3. **Provider independence is not proven.** Two miners may share an upstream —
   `skywire` and `verity` both wrap Open-Meteo. We claim *cross-provider
   corroboration*, never independence or truth.
4. **Open-Meteo's instantaneous reading is model output.** Against the epoch-283
   ground truth it sat 7.4 °F low on current temperature, though daily
   aggregates matched to 0.1 °F.
5. **Open-Meteo licensing is unresolved.** The free tier is non-commercial; a
   revenue-earning miner is a judgement call that has not been made.
6. **The stub is development-only.** It requires `SENTINEL_STUB=1`, prefixes
   every slug `STUB-`, and banners every screen. It is never the demo path.

## Blocked, not merely unmeasured

Separating the two matters. These are **[BLOCKED]** by the environment, not by
missing work:

| Blocked | Evidence |
|---|---|
| Deployment | No CLI installed, no stored credentials, and `api.render.com` / `api.fly.io` / `api.vercel.com` / `api.railway.app` / `api.netlify.com` / `api.cloudflare.com` all return `http=000` |
| Live Telegraph | `devnode.telegraphprotocol.com` → `403 host_not_allowed` |
| Live Open-Meteo | `api.open-meteo.com` → `403 host_not_allowed` |
| On-chain reads | `sepolia.base.org` → `403 host_not_allowed` |

Everything that does not depend on those is done and verified.

## To convert [NOT MEASURED] into [VERIFIED]

One blocker gates all of it: **deploy the miner service.** Then `base_url` →
re-hash → `npm run miner:regcheck` → Telegraph validation → registration → first
real request → the evidence log starts filling with real records.
