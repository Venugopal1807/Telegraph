# Telegraph Protocol — Research

Source of truth for every design decision in this repository.

**Compiled:** 2026-08-27. Update whenever a fact is verified or a contradiction found.

## Evidence labels

Every claim below carries one. Do not promote a label without new evidence.

| Label | Meaning |
|---|---|
| **[VERIFIED]** | Stated explicitly in an official source I read directly, cited by repo and commit. |
| **[INFERENCE]** | My reasoning from verified facts. Plausible, not authoritative. Could be wrong. |
| **[UNVERIFIED]** | Documented but unconfirmed, contradicted across sources, or simply unknown. |

**[VERIFIED] facts are documentation-verified, not runtime-verified.** This
environment cannot reach any Telegraph host (§2), so *nothing* in this document
has been observed in a live API response. "Verified" means "the official docs say
so", never "I saw it work".

---

## 1. Sources

Cloned and read directly. Exact commits, since these repos disagree and recency
is the tiebreaker.

| Repo | Commit | Date | Standing |
|---|---|---|---|
| `telegraphprotocol/telegraph-docs` | `0cf0954` | 2026-08-20 | **Authoritative.** Source of `docs.telegraphprotocol.com`. |
| `telegraphprotocol/telegraph-examples` | `facdb95` | 2026-08-12 | **Authoritative for wire format.** Runnable code. |
| `telegraphprotocol/telegraph-usecases` | `73beda9` | 2026-08-04 | Six reference applications. |
| `telegraphprotocol/telegraph-mcp` | `c2e5615` | 2026-07-23 | MCP server; `SKILL.md` summarises live intents. |
| `telegraphprotocol/telegraph-terminal` | `6e189aa` | 2026-05-17 | Intelligence Terminal UI. Oldest; little protocol detail. |
| `telegraphprotocol/telegraph-api-docs` | `4d9f971` | 2026-07-03 | **Stale — wrong in ~6 load-bearing places.** Never cite alone. |

Probed and confirmed **not to exist** under the org: `Telegraph`, `telegraph`,
`telegraph-node`, `telegraph-core`, `telegraph-validator`, `telegraph-contracts`,
`telegraph-scoring`, `telegraph-collectors`, `telegraph-daemon`,
`telegraph-engine`, `telegraph-intents`, `telegraph-hackathon`, `telegraph-sdk`,
`telegraph-cli`. **[VERIFIED]**

**Consequence:** node, validator, and scoring-engine source are **not public**.
Anything about internal scoring behaviour is documentation-derived only.

**Not read:** the hackathon rules page and the supported-intents page — both
unreachable (§2). Every hackathon judging criterion in this repo comes from the
project brief and is **[UNVERIFIED]**.

---

## 2. Environment constraint

Outbound HTTPS goes through a policy-enforcing egress proxy. GitHub and package
registries are reachable. Everything Telegraph is not. **[VERIFIED]** — measured
in this environment, not assumed:

```
$ curl https://api.open-meteo.com/v1/forecast?...
403  x-deny-reason: host_not_allowed
Host not in allowlist: api.open-meteo.com.

$ curl https://devnode.telegraphprotocol.com      →  CONNECT tunnel failed, 403
$ curl http://13.237.89.59:7044                   →  blocked (non-443 unsupported)
```

Blocked: `docs` / `hackathon` / `integrate` / `devnode` / `explorer` / `guide` /
`terminal` / `alexandria`.`telegraphprotocol.com`; `api.open-meteo.com`;
`sepolia.base.org`; the legacy node IPs on `:7044`.

**Consequence:** live Telegraph calls, upstream contract verification, sandbox
validation, and registration **cannot happen here**. They are prepared here and
run by the operator. The proxy is never bypassed and TLS verification is never
disabled.

---

## 3. Architecture **[VERIFIED]**

A permissionless marketplace for verifiable AI inference on **Base Sepolia
(84532)**; canonical mainnet is Base.

Off-chain does the expensive work (scoring, consensus, routing); on-chain does
only the security guarantees (BLS verification, state-root acceptance, payment
settlement, payouts).

Node HTTP surfaces all hang off one base URL — `/engine`, `/miner-dispatcher`,
`/daemon`, `/api/miners` — **not** separate services. Testnet node:
`https://devnode.telegraphprotocol.com`; WebSocket
`wss://devnode.telegraphprotocol.com/engine/ws`.

**Intents** are the unit of intelligence: canonical labels describing a task
without prescribing a model. Miners declare which they serve; validators know
which scoring script applies; agents pay for an intent, not a model.

---

## 4. Miner model **[VERIFIED]**

A miner is any provider integrated via YAML — a Bittensor subnet, a hosted
model, or a private API. `subnet` in slugs and field names is legacy naming.

- Registration is permissionless: no whitelist, no approval, no team contact.
- **No bond and no stake.** Gas is the only cost. Deregistration is immediate
  with no unbonding period.
- Miners earn **only from demand**, never from emissions:
  `min_price_usdc × demand_multiplier × 0.98`, paid as MACHINA.
- 2% of every agent payment goes to the Treasury; 98% enters a TWAP settler that
  drips into a MACHINA/USDC Uniswap V3 pool over the 24h epoch. A settlement
  cycle needs 100 USDC accumulated; below that, earnings roll over.
- Demand multiplier by 24h volume: `1.0×` (<1k), `1.5×`, `2.5×`, `5.0×`,
  `10.0×` (≥1M).

---

## 5. Validator model **[VERIFIED]**

Top-64 by staked MACHINA. 100 MACHINA minimum stake bond, 21-day unbonding. They
earn 60% of emissions — never from payments — which separates their incentives
from miners'.

Validation pipeline per response:

1. **Ground-truth scraping (zkTLS).** The elected Leader Validator scrapes *the
   canonical data source for the Intent, from a whitelisted URL*, and produces a
   zkTLS proof attesting the data came from a real TLS connection. Non-leaders
   verify the proof without making external calls.
2. **Canonical Script execution (WASM).** Every intent has exactly one Canonical
   Script. Each validator runs it against ground truth and the miner response,
   producing a Local Score in `[0,1]`.
3. **BFT consensus (commit–reveal).** Commit hash + nonce, 45s, then reveal. The
   Leader computes the **stake-weighted median**. Finalisation needs 43/64;
   after 3 failed rounds it drops to 33/64 and flags `Reduced_Consensus`.
4. **On-chain settlement.** One transaction carrying an epoch state root and a
   BLS aggregate signature.

Canonical Scripts evolve autonomously: challengers run in a 10% testing cohort
and replace the Canonical after ≥3 epochs if they meet a Catch-Rate condition.

---

## 6. Agent and payment model **[VERIFIED]**

Agents are permissionless — no registration, no API key. The USDC payment *is*
the authentication.

Two pipelines:

| | x402 | ERC-8183 |
|---|---|---|
| Mode | Synchronous HTTP | Asynchronous on-chain job |
| Trigger | HTTP request | `createJob()` |
| Price | miner's `min_price_usdc` × multiplier | protocol-wide `jobBasePrice` × multiplier (testnet: 1 USDC) |

WebSocket signal subscriptions require ≥$1 USDC in escrow (the "KnockGate"), and
escrow withdrawal has a 4-hour timelock.

---

## 7. x402 **[VERIFIED]**

Request without payment → `402` → pay → retry. The node verifies before calling
the miner; a facilitator (PayAI) settles on-chain, so the node never holds a key.

- Challenge arrives **base64-encoded in the `PAYMENT-REQUIRED` header**. The JSON
  body carries a shorter human-readable summary — the header is the machine copy.
- `accepts[]` entries: `scheme: "exact"`, `network` in CAIP-2 (`eip155:84532`),
  `asset`, `amount` (6-decimal string, `"10000"` = $0.01), `payTo`,
  `maxTimeoutSeconds`, and `extra` carrying the EIP-712 domain.
- Client signs an **EIP-3009 `TransferWithAuthorization`** (EIP-712 typed data) —
  gasless for the payer — and retries with the base64 payload in
  **`PAYMENT-SIGNATURE`**.
- **The EIP-712 domain name/version must come from `accepts[].extra`** (`USDC`/`2`
  on Base Sepolia), not be hardcoded.
- `maxTimeoutSeconds` is a *payment validity window*, not an inference deadline.
- Settlement proof returns in a response header. Casing varies across sources —
  read case-insensitively (§15, #11).
- **Node 20+ required**: `@x402/*` signs via WebCrypto, absent in Node 18.

---

## 8. Miner YAML **[VERIFIED]**

Six required top-level fields: `version: "1"`, `kind`, `id`, `slug`, `name`,
`base_url`. `semantics.supported_intents` is also required.

Three rejection traps:

1. **`additionalProperties: false`** at the root *and* inside `endpoints[]`,
   `auth`, `semantics.signal_mapping`. An unknown key fails outright with
   `Additional property <name> is not allowed`. Custom fields are impossible.
2. **`signal_mapping` accepts only** `label_field`, `confidence_field`,
   `reason_field`. **`type` is rejected.**
3. **`endpoints[]` permits exactly eight keys**: `path`, `external_path`,
   `method`, `description`, `endpoint_base_url`, `content_type`,
   `multipart_fields`, `param_map`. `input_schema` / `output_schema` are
   **top-level only**.

Other verified points: `id` is what requests route on, so a clash is rejected;
`slug` is identity — only the wallet holding it may register it; API keys are
**not** read from the environment (`auth.env_var` is accepted but ignored) and
are installed per slug after registration via an EIP-191 signed challenge; a
miner declaring no rate limit inherits a 600 calls/min backstop.

### The `endpoints[]` contradiction — resolved empirically

The brief flagged this. I resolved it as far as this environment allows by
implementing the documented schema as a validator (`miner/tools/schema.ts`) and
running it against the official reference files:

```
example-miner.yaml   ✗ endpoints.0: Additional property intents is not allowed
                     ✗ endpoints.0: Additional property params  is not allowed
                     ✗ endpoints.1: … (same two)
demo-miner.yaml      ✗ (root): missing required field: semantics.supported_intents
```

**[VERIFIED]** Both official examples conflict with the documented field
reference. `example-miner.yaml` — the file the docs tell newcomers to copy — uses
`intents:` and `params:` inside `endpoints[]`. `demo-miner.yaml` — the
registration script's default — has no `semantics` block at all.

**[UNVERIFIED]** Which side the *node* actually enforces. My validator encodes
the docs; the node may be more permissive, in which case the docs' closed-set
claim is what is wrong. Only sandbox validation settles it.

**Decision:** our YAML uses the **intersection** — only keys the documented
schema permits, plus the `semantics` block the docs require. Valid under either
reading. Covered by regression tests so a future edit cannot silently drift.

---

## 9. Registration **[VERIFIED]**

```
registerMiner(string yamlUrl, bytes32 yamlHash, address feeAddress,
              uint256 minPriceUsdc, string[] supportedIntents) returns (uint256)
```

Diamond `0x5a2324aA18613FAD4e44bDF0d6c73Ec1f6D87ff8` on Base Sepolia.

| Step | Detail |
|---|---|
| Hash | **SHA-256 of raw YAML bytes**, `0x`-prefixed. *Not keccak256.* Trailing newlines are load-bearing. |
| Host | Stable public URL; IPFS recommended, HTTPS accepted. Served bytes must be byte-identical to what was hashed. |
| Price | `minPriceUsdc` minimum `10000` (= $0.01). |
| Intents | Checked on-chain; a non-canonical string reverts with `MinerRegistryFacet: unsupported intent`. Exact and case-sensitive. |

Preflight: `isCanonicalIntent(string)(bool)`, `getCanonicalIntents()(string[])`.

Recovery is `updateMiner(...)` — atomic dereg+rereg producing a **new
registrationId and intentId** — never a fresh registration.

**Contract addresses drift between documents (§15, #10).** Read them from the
Diamond: `machinaToken()`, `getTreasury()`, and `accepts[].payTo` from the 402.

---

## 10. Activation lifecycle **[VERIFIED]**

Nodes process the `MinerRegistered` event: fetch YAML → verify SHA-256 →
schema-validate → activate in the routing engine. Docs state **~1 minute, not
epoch-gated**.

Check by **`registrationId`, never by slug** — a by-slug lookup returns whoever
currently serves it:

```
GET /api/miners/{registrationId}  →  { activation_status, rejection_reason, retrying }
```

| Status | Meaning | Action |
|---|---|---|
| `active` | Live and routable | none |
| `pending` | Validated, activating | wait seconds |
| `unreachable` | YAML URL didn't answer; retries ~5 min × 5 | wait |
| `rejected` | **Terminal**; `rejection_reason` says why | fix, then `updateMiner` |
| `superseded` | A newer registration took the slug | use the newer id |
| `deregistered` | Withdrawn | re-register |

A rejected registration **stops holding its slug**, so the name is immediately
claimable by someone else. Fix and resubmit promptly.

**[UNVERIFIED]** `register-miner.ts` says activation happens "at the next epoch
boundary", contradicting the docs (§15, #7). Plan for the slower reading.

---

## 11. Grace period **[VERIFIED]**

Seven days from activation. The miner is off the leaderboard; all grace-period
miners share a flat **5% of routed traffic**, split equally. After 7 days the
grace-period score sets the starting leaderboard position.

**[INFERENCE] — timing consequence.** Track 1 closes Aug 31; today is Aug 27.
Registering now puts us on the leaderboard around Sep 3, leaving several days of
ranked competition inside Track 3. Registering on Aug 31 means sitting in grace
for all of Track 3 and never receiving a leaderboard score. Registering early is
strictly better. (Rests on brief-supplied dates — **[UNVERIFIED]**.)

---

## 12. Routing **[VERIFIED]**

Probabilistic, weighted by leaderboard score: **70% / 20% / 10%** to ranks 1/2/3
at genesis (governance-adjustable). No cap on miners per intent.

Position comes from the **Canonical Score** — the stake-weighted median of
validator Local Scores from the epoch tournament plus ongoing spot checks.

---

## 13. Scoring **[VERIFIED]**

- **Spot checks run ~every 20 seconds**, triggered deterministically by the
  latest Base L2 block hash combined with the Intent ID.
- **A >20% spot-check drop vs. the last leaderboard score triggers Routing
  Revocation**: immediate removal from the routing table, traffic redistributed,
  recorded immutably in the epoch block. No new traffic until the next epoch
  tournament re-scores the miner. *This is the mechanism behind "miners must stay
  live throughout Track 3".*
- Epoch duration 24h. Consensus deviation threshold 0.15; routing revocation
  trigger >20%.

### The scoring interface

A scoring module exports `alloc`, `dealloc`, `rank_answer`. `rank_answer` takes
**three (pointer, length) pairs — `question`, `ground_truth`, `miner_answer`** —
and returns a float in `[0,1]`. An empty answer must score `0`. **[VERIFIED]**

**All three inputs are text.** So a miner's JSON response must become a string
before scoring.

**[VERIFIED]** The `EpochScore` schema carries
`question`, `ground_truth`, `miner_answer`, **`converted_answer`**, `score`,
`rank`, `miner_slug`.

**[INFERENCE]** `converted_answer` is the missing link: raw JSON is normalised
into a comparable form before the WASM comparison. **[UNVERIFIED]** How — whether
by `semantics.signal_mapping.label_field`, an LLM extraction, or something else.
This is not documented anywhere I could find.

**[INFERENCE] — why this matters more than it looks.** If conversion is driven by
`label_field`, then that one YAML field silently determines what gets scored, and
choosing it badly caps our score regardless of data quality.

---

## 14. WEATHER_CHECK

**[VERIFIED]**

| Property | Finding |
|---|---|
| Exact name | `WEATHER_CHECK` — case-sensitive UPPER_SNAKE. |
| Tier | **A — Deterministic.** WASM exact match against ground truth. |
| Documented use | "Travel and logistics agents". |
| Siblings | `WEATHER_FORECAST` (A), `STORM_ALERT` (A). |
| Canonical input schema | **Does not exist.** |
| Canonical output schema | **Does not exist.** |
| Canonical signal structure | Not defined per intent. Only the three optional `signal_mapping` fields. |
| Confidence | Optional 0–1 score in a field you name. Not required; the official weather example omits it. |
| Latency / deadline | **Not documented.** Node-side controls are `circuit_threshold` / `circuit_cooldown_seconds`; reference clients use 30s. |
| Coordinate / unit constraints | **None imposed by the protocol** — they come from your own `input_schema`. |

Note `WEATHER_CHECK` appears **nowhere** in `telegraph-api-docs`. Any summary
based on that repo alone would have missed the intent entirely.

**[VERIFIED] — the protocol defines no wire contract per intent.** The miner
declares its own endpoints and schemas; the Engine's LLM router reads the YAML
and builds the call. An intent is a *routing and scoring* label, not a message
format. This corrects an assumption in the original brief.

### 14.1 The ground-truth question — investigated, partially resolved

The brief flagged this as high-priority. What I established:

**[VERIFIED]** A canonical data source exists per intent, scraped by the Leader
Validator *from a whitelisted URL* with a zkTLS proof.

**[VERIFIED]** `collector-openmeteo-weather` is a **currently active testnet
collector** — "extreme heat and weather condition monitoring across cities". The
Daemon's collector set is documented as "Polymarket, GDELT, Reddit, Hacker News,
and **Open-Meteo**". So the protocol already scrapes Open-Meteo for weather.

**[VERIFIED]** Two scoring endpoints are documented — `GET /scores` (params:
`epoch`, `intent`, `miner`, `limit`, `offset`) and
`GET /groundtruths/{intent_id}` returning `{intent_id, question, ground_truth}`.
Both are on the internal-bridge surface with **no auth**.

**[UNVERIFIED]** — and these are the parts that matter:

1. **The actual whitelisted ground-truth URL for `WEATHER_CHECK`.** Not published
   in any source I read.
2. **Whether those two endpoints are live on `devnode`.** They are documented
   only in the stale `telegraph-api-docs`, on a surface described as node-ops.
   Their absence would not be surprising.
3. **How `converted_answer` is produced** (§13).

**[INFERENCE] — do not overread the collector finding.** A *Daemon collector*
generates questions; a *Leader Validator ground-truth scrape* grades answers.
They are documented as different mechanisms. That Open-Meteo is a collector
source is **suggestive** that it is also the weather ground-truth source, and it
is the best evidence available — but it is not proof, and I will not record it as
one.

**Assessment:** Open-Meteo remains the best-evidenced upstream choice. It is what
the official example miner wraps, what the registration script defaults to, and a
source the protocol already scrapes. **I found no evidence that any alternative
upstream would score materially better**, so per the brief's instruction there is
nothing to stop and report — but the risk is real and unresolved, not dismissed.

**Verification plan (operator, once network is available), in priority order:**

```bash
NODE=https://devnode.telegraphprotocol.com

# 1. Does the ground-truth endpoint exist, and what does it hold?
curl -s "$NODE/groundtruths/WEATHER_CHECK"
curl -s "$NODE/groundtruths/$(cast keccak 'WEATHER_CHECK')"

# 2. How are existing weather miners actually scoring?
#    `converted_answer` in the response reveals the normalisation step.
curl -s "$NODE/scores?intent=WEATHER_CHECK&limit=20"

# 3. HIGHEST VALUE: the protocol's own Open-Meteo collector YAML shows the
#    exact query it runs — align our miner's parameters with it.
curl -s "$NODE/collectors/collector-openmeteo-weather.yaml"

# 4. What Zeus (the incumbent) declares, for comparison.
curl -s "$NODE/api/miners?intent=WEATHER_CHECK"
```

If (1) and (2) return data, the ground-truth risk collapses from a guess to a
measurement. **Run these before registering.**

### 14.2 Open-Meteo assessment

Answering the brief's nine questions.

1. **Declaratively wrappable?** **[VERIFIED] Yes** — the YAML is the entire
   integration. No backend service, no code. Confirmed by our YAML passing
   schema validation.
2. **Request parameters?** **[VERIFIED from Open-Meteo docs, [UNVERIFIED] at
   runtime]** `latitude`, `longitude`, plus `current=` (comma-separated
   variables) for WEATHER_CHECK or `daily=` + `forecast_days` for
   WEATHER_FORECAST.
3. **Response to expose?** The upstream JSON unmodified — a declarative wrap
   cannot transform it. `signal_mapping.label_field: current` names the
   current-conditions object as the primary answer.
4. **Relevant fields?** `temperature_2m`, `relative_humidity_2m`, `weather_code`
   (WMO), `wind_speed_10m` — the set the official example uses.
5. **Deterministic?** **[INFERENCE] Substantially, not perfectly.** Same
   coordinates and time return the same model output, but Open-Meteo snaps to a
   grid and refreshes ~every 15 min, so two providers agree *closely*, not
   *exactly*. For a Tier A exact-match intent this is the core scoring risk.
6. **If Open-Meteo is unavailable?** The node's circuit breaker opens after
   `circuit_threshold` consecutive failures and stays open for
   `circuit_cooldown_seconds`. Sustained downtime → failed spot checks → a >20%
   drop → **Routing Revocation** until the next epoch tournament.
7. **Rate limits?** **[UNVERIFIED]** — I could not reach Open-Meteo's terms.
   Our YAML declares 10,000/day, which **must be checked before registering**.
   **[INFERENCE]** Spot checks alone at ~20s intervals are ~4,320 calls/day, so
   the quota is a live constraint, not a formality.
8. **Caching / circuit settings?** `cache_ttl_sec: 300`,
   `rate_limit_per_sec: 5`, `circuit_threshold: 5`,
   `circuit_cooldown_seconds: 30`. **[INFERENCE]** The cache is load-bearing:
   Open-Meteo refreshes ~every 15 min, so a 5-minute cache costs no accuracy
   while cutting spot-check load by roughly an order of magnitude.
9. **Does ground truth favour Open-Meteo?** **[UNVERIFIED]** — see §14.1.
   Best-evidenced available choice; not confirmed.

---

## 15. Documentation contradictions

| # | Contradiction | Resolution |
|---|---|---|
| 1 | **Bond**: api-docs says 100 MACHINA + 21-day unbonding; docs and code say none | **No bond** |
| 2 | **Hash**: `cast keccak` vs *"Use SHA-256, not keccak256"* | **SHA-256** |
| 3 | **`supportedIntents`**: `bytes32[]` vs `string[]` | **`string[]`** |
| 4 | **`signal_mapping.type`**: used by api-docs, rejected by schema | **Omit** |
| 5 | **`endpoints[]`**: official examples use `intents`/`params`; docs forbid them | **[UNVERIFIED]** — use the safe intersection (§8) |
| 6 | **`auth.env_var`**: example says read at runtime; docs say ignored | **Ignored** |
| 7 | **Activation**: "~1 min, not epoch-gated" vs "next epoch boundary" | Docs newer; plan for the slower case |
| 8 | **Dispatcher path**: `/subnet-dispatcher/v1/{id}` vs `/miner-dispatcher/v1/{id}` vs `…/{slug}/…` | Prefer `/engine/v1/ask/{id}`; confirm live |
| 9 | **Node URL**: `https://devnode…` vs `http://13.237.89.59:7044` vs `http://54.252.48.30:7044` | **devnode HTTPS** |
| 10 | **Addresses**: MACHINA `0x7b9Bd0e5…` vs `0xbAd88F9F…`; Treasury `0xffe89e1f…` vs `0xB82E4DE0…` | **Read from the Diamond** |
| 11 | **402 format**: header vs body; `amount` vs `price`; `scheme "exact"` vs `"x402"`; settle header `x-payment-settle-response` vs `PAYMENT-RESPONSE` | Follow docs/examples; read headers case-insensitively |
| 12 | **`min_price_usdc`**: "immutable after registration" vs "changeable via `updateMiner`" | **[UNVERIFIED]**; moot at the floor |
| 13 | **Canonical intent set**: docs list and examples list are neither identical nor supersets | **`getCanonicalIntents()` only** |

Minor drift: `telegraph-usecases/README.md` documents a "Polymarket Sniper Bot"
directory that does not exist (it is `telegraph-supersignal`) and omits
SuperSignal. `telegraph-api-docs` still frames Telegraph as a Bittensor subnet
proxy.

---

## 16. Unresolved questions

Ordered by how much damage each could do.

| # | Question | Risk | How to resolve |
|---|---|---|---|
| 1 | What is the canonical ground-truth source for `WEATHER_CHECK`? | **High** — a mismatched upstream caps our Track 1 score regardless of uptime | §14.1 commands 1–3 |
| 2 | How is `converted_answer` produced from a JSON response? | **High** — may mean `label_field` silently decides what gets scored | `GET /scores?intent=WEATHER_CHECK` |
| 3 | Does the node enforce the closed `endpoints[]` set? | **Medium** — decides whether the official example is usable | Sandbox-validate at `integrate.…` |
| 4 | Are `id: 7317` and slug `field-integrity-weather` unclaimed? | **Medium** — a clash is a terminal rejection that also frees our slug | `GET /api/miners` |
| 5 | Is `WEATHER_CHECK` canonical on-chain *right now*? | **Medium** — a non-canonical intent reverts the tx | `isCanonicalIntent("WEATHER_CHECK")` |
| 6 | Open-Meteo's actual free-tier limits and terms | **Medium** — our declared `limitations` must be honest | open-meteo.com/en/terms |
| 7 | Are `/groundtruths` and `/scores` live on devnode? | **Medium** — documented only in the stale repo | curl them |
| 8 | Real Track 1 / Track 3 judging formulas | **Medium** — currently brief-supplied only | the rules page |
| 9 | Which weather miners already serve `WEATHER_CHECK`, and their scores? | **Low** — competitive intel | `GET /api/miners?intent=WEATHER_CHECK` |

None of these block Milestones 0–1. **Questions 1, 3, 4, 5 and 6 all block
registration** and are gated accordingly.
