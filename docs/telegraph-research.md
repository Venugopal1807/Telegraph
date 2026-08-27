# Telegraph Protocol — Research

Source of truth for every design decision in this repository. Update this file
whenever a protocol fact is verified or a new contradiction is found.

**Researched:** 2026-08-27.

---

## 1. Sources, and how much to trust them

Telegraph's public documentation contradicts itself. Recency is the reliable
tiebreaker: the newest sources agree with each other, and the oldest is wrong in
several load-bearing places.

| Source | Last commit | Standing |
|---|---|---|
| `telegraphprotocol/telegraph-docs` | 2026-08-20 | **Authoritative.** This is the source of `docs.telegraphprotocol.com`. |
| `telegraphprotocol/telegraph-examples` | 2026-08-12 | **Authoritative for wire format.** Runnable reference code. |
| `telegraphprotocol/telegraph-usecases` | 2026-08-04 | Six reference applications. |
| `telegraphprotocol/telegraph-mcp` | 2026-07-23 | MCP server; its `SKILL.md` is a good live-intent summary. |
| `telegraphprotocol/telegraph-api-docs` | 2026-07-03 | **Stale — materially wrong in ~6 places.** Do not trust alone. |

**Above all of them: the live network.** The docs explicitly defer to
`getCanonicalIntents()` on the Diamond, `GET /api/miners`, and
`GET /engine/v1/intents`. Read those rather than any written list.

Not read: the hackathon rules page and the supported-intents page. Both are
unreachable from this environment (see §2), so all hackathon judging criteria in
this repo come from the project brief and are **not independently verified**.

---

## 2. Environment constraint

This development sandbox routes outbound HTTPS through a policy-enforcing egress
proxy. GitHub and package registries are reachable. **Blocked:**

| Host | Blocks |
|---|---|
| `docs` / `hackathon` / `integrate.telegraphprotocol.com` | reading specs, YAML validation, registration UI |
| `devnode.telegraphprotocol.com` | every live Telegraph call |
| `alexandria` / `explorer` / `terminal.telegraphprotocol.com` | miner discovery, evidence gathering |
| `api.open-meteo.com` | our miner's upstream |
| `sepolia.base.org`, node IPs on `:7044` | chain access (non-443 is unsupported by the proxy regardless) |

Consequence: live Telegraph calls, endpoint sandbox-validation, on-chain
registration, and end-to-end application testing **cannot be performed from
inside the sandbox**. Anything requiring them is prepared here and executed by
the operator. Never route around the proxy or disable TLS verification.

---

## 3. Protocol shape

A permissionless marketplace for verifiable AI inference on **Base Sepolia
(84532)**.

- **Miners** supply inference through a declarative YAML integration.
- **Validators** grade responses by running WASM scoring modules against
  zkTLS-scraped ground truth, then reach BFT consensus.
- **Agents** pay USDC per call via x402. No registration, no API key — the
  payment is the auth.

Money flow: the agent pays USDC → 2% to Treasury, 98% into a TWAP settler that
drips into a MACHINA/USDC Uniswap V3 pool over a 24h epoch → MACHINA to the
miner's fee address. **Miners earn only from demand, never from emissions.**

Live surface: `https://devnode.telegraphprotocol.com`, with `/engine`,
`/miner-dispatcher`, `/daemon` and `/api/miners` hanging off it. WebSocket at
`wss://devnode.telegraphprotocol.com/engine/ws`.
Diamond: `0x5a2324aA18613FAD4e44bDF0d6c73Ec1f6D87ff8`.

---

## 4. WEATHER_CHECK

`WEATHER_CHECK` is canonical. Note it appears **nowhere** in `telegraph-api-docs`,
which is why any secondary summary based on that repo would have missed it.

| Property | Finding |
|---|---|
| Exact name | `WEATHER_CHECK` — case-sensitive UPPER_SNAKE. `"weather_check"` reverts registration. |
| Tier | **A — Deterministic.** WASM exact match against ground truth. Documented use: "Travel and logistics agents". |
| Siblings | `WEATHER_FORECAST` (A), `STORM_ALERT` (A). `WEATHER_RISK_ASSESSMENT` appears in code but not on the intents page. |
| Canonical input schema | **Does not exist.** |
| Canonical output schema | **Does not exist.** |
| Canonical signal structure | Not defined per intent. Only `semantics.signal_mapping` → optional `label_field` / `confidence_field` / `reason_field`. |
| Confidence semantics | Optional 0–1 score in a response field you name. Not required; the official weather example omits it. |
| Latency / deadline | No per-intent deadline documented. Node-side controls are `circuit_threshold` / `circuit_cooldown_seconds`; reference clients use a 30s timeout. `maxTimeoutSeconds: 60` in the 402 challenge is a *payment validity* window, not an inference deadline. |
| Coordinate / unit constraints | None imposed by the protocol — they come from your own optional top-level `input_schema`. |

**Telegraph does not define a wire contract per intent.** The miner declares its
own endpoints and schemas; the Engine's LLM router reads the YAML and builds the
call. An intent is a *routing and scoring* label, not a message format.

**Open-Meteo is the officially blessed upstream.** The annotated reference miner
that the docs tell every newcomer to copy —
`telegraph-examples/frontend/yaml/example-miner.yaml` — wraps
`https://api.open-meteo.com` and declares exactly `WEATHER_CHECK` +
`WEATHER_FORECAST`. The registration script's default is
`MINER_INTENTS ?? "WEATHER_CHECK"`.

Upside: no guesswork. Downside: it is the copy-paste path every other Track 1
entrant will take, so differentiation must come from reliability and from being
consumed by our own application.

---

## 5. Miner YAML schema

Six required top-level fields: `version: "1"`, `kind: miner`, `id` (numeric,
unused network-wide), `slug` (kebab, `^[a-z0-9]+(-[a-z0-9]+)*$`), `name`,
`base_url`. `semantics.supported_intents` is also required.

Three traps that reject a registration outright:

1. **`additionalProperties: false`** at the root *and* inside `endpoints[]`,
   `auth`, and `semantics.signal_mapping`. Unknown keys fail with
   `Additional property <name> is not allowed`. Custom fields are impossible.
2. **`signal_mapping` accepts only** `label_field`, `confidence_field`,
   `reason_field`. **`type` is rejected** — the api-docs `type: weather_risk`
   example is invalid.
3. **`endpoints[]` permits exactly eight keys**: `path`, `external_path`,
   `method`, `description`, `endpoint_base_url`, `content_type`,
   `multipart_fields`, `param_map`. `input_schema` / `output_schema` are
   **top-level only**.

**API keys are not in the YAML and are no longer read from the environment.**
`auth.env_var` is accepted for backward compatibility but not read; keys are
installed per slug after registration via an EIP-191 signed challenge. Not
relevant to us — Open-Meteo uses `auth: none`.

Useful optional blocks: `limitations` (declare your real upstream rate limit and
the node enforces it *before* charging a caller; otherwise you inherit a 600
calls/min backstop), `errors` (`status_path` matters when an upstream returns
HTTP 200 on failure), `cache_ttl_sec`, `circuit_threshold`, and `on_chain` (only
needed for ERC-8183 jobs).

---

## 6. Registration

**No bond. Gas only.**

```
registerMiner(string yamlUrl, bytes32 yamlHash, address feeAddress,
              uint256 minPriceUsdc, string[] supportedIntents) returns (uint256)
```

| Step | Detail |
|---|---|
| Hash | **SHA-256 of raw YAML bytes**, `0x`-prefixed. *Not keccak256.* Trailing-newline differences break it. |
| Host | Stable public URL; IPFS recommended, HTTPS accepted. Served bytes must be byte-identical to what was hashed. |
| Validate | `integrate.telegraphprotocol.com` sandbox-tests every endpoint, pins to IPFS, sends the tx. |
| Register | `minPriceUsdc` minimum `10000` (= $0.01). Non-canonical intents revert with `MinerRegistryFacet: unsupported intent`. |
| Activate | Nodes process `MinerRegistered`: fetch YAML → verify SHA-256 → schema-validate → activate. **~1 minute, not epoch-gated.** |
| Verify | `GET /api/miners/{registrationId}` → `activation_status` ∈ `active｜pending｜unreachable｜rejected｜superseded｜deregistered`, plus `rejection_reason`. **Look up by `registrationId`, never by slug.** |

Preflight before spending gas:
`isCanonicalIntent(string)(bool)` and `getCanonicalIntents()(string[])`.

Recovery from a rejection is `updateMiner(...)` — atomic dereg+rereg, producing
a **new registrationId and intentId** — never a fresh registration.
`deregisterMiner(id)` is immediate with no unbonding.

---

## 7. Scoring, routing, grace period

- **Canonical Score** = stake-weighted median of Validator Local Scores from the
  epoch tournament plus continuous spot checks.
- **Spot checks run ~every 20 seconds**, triggered deterministically by the
  latest Base L2 block hash.
- **A >20% spot-check drop vs. leaderboard score triggers Routing Revocation** —
  removal from the routing table until the next epoch tournament. This is the
  mechanism behind "miners must stay live throughout Track 3."
- Routing weights at genesis: **70 / 20 / 10** to ranks 1/2/3.
- **Grace period: 7 days** from activation. Not on the leaderboard; all
  grace-period miners share a flat **5% of routed traffic** equally. The
  grace-period score sets the starting leaderboard position.
- Earnings `= min_price_usdc × demand_multiplier × 0.98`, settled as MACHINA.
  Demand multiplier is 1.0× below 1k daily requests, rising to 10× above 1M.
  100 USDC must accumulate before a settlement cycle runs.

**Timeline consequence.** Track 1 closes Aug 31; the grace period is 7 days.
Registering on Aug 27 means a leaderboard position around Sep 3, leaving four
days of ranked competition inside Track 3. Registering on Aug 31 means sitting
in grace for all of Track 3 and never receiving a leaderboard score.

---

## 8. The existing use-case landscape

Six reference applications, and they are strikingly homogeneous.

| App | Miners | Shape |
|---|---|---|
| TruthWire | ItsAI (32), Bitmind (34) | X post URL → AI-text + AI-image verdict |
| TrustFilter | Groq LLM (102) | URL/message → scam / suspicious / safe |
| ScholarGuard | ItsAI (32), Bitmind (34) | PDF/DOCX → AI-writing + AI-image verdict |
| ReviewRadar | ItsAI (32) | Amazon reviews → AI-vs-human summary |
| AdGuard | Bitmind (34), ItsAI (32) | Article → threat score → **pauses Google Ads campaigns** |
| SuperSignal | DeSearch (101), Groq (102) | WebSocket signal stream → trade decision |

Common pattern: paste a URL → one or two authenticity-detection miners →
verdict + transaction hash as proof.

**What nobody has done:**

1. Used a **weather** or any physical-world intent — the field is entirely
   text/image authenticity.
2. Used **their own registered miner** in their own application.
3. Used **more than one miner for the same intent** to cross-check an answer.
4. Used **ERC-8183 on-chain jobs** for a verifiable receipt.
5. Closed the loop to a real-world action — AdGuard alone does, and it is the
   strongest of the six for exactly that reason.

Our differentiation targets 1, 2, 3 and 5 simultaneously.

---

## 9. Documented contradictions

| # | Contradiction | Resolution |
|---|---|---|
| 1 | **Bond**: api-docs says 100 MACHINA + 21-day unbonding; docs and example code say none | **No bond** |
| 2 | **Hash**: api-docs uses `cast keccak`; docs say *"Use SHA-256, not keccak256"* | **SHA-256** |
| 3 | **`supportedIntents` type**: `bytes32[]` vs `string[]` | **`string[]`** |
| 4 | **`signal_mapping.type`**: used by api-docs, rejected by the schema | **Omit `type`** |
| 5 | **`endpoints[]` schema**: the official `example-miner.yaml` uses `intents:` and `params:` keys that the documented closed 8-key set forbids | **Unresolved — must validate before registering** |
| 6 | **`auth.env_var`**: example says the node reads it; docs say it is not read | **Not read** |
| 7 | **Activation timing**: "not epoch-gated, ~1 min" vs "at the next epoch boundary" | **Not epoch-gated** |
| 8 | **Dispatcher path**: `/subnet-dispatcher/v1/{id}` vs `/miner-dispatcher/v1/{id}` vs `/miner-dispatcher/v1/{slug}/…` | Prefer **`/engine/v1/ask/{id}`**; confirm live |
| 9 | **Node URL**: `https://devnode.telegraphprotocol.com` vs `http://13.237.89.59:7044` vs `http://54.252.48.30:7044` | **devnode HTTPS** |
| 10 | **Addresses**: MACHINA `0x7b9Bd0e5…` vs `0xbAd88F9F…`; Treasury `0xffe89e1f…` vs `0xB82E4DE0…` | **Read from the Diamond** — never hardcode |
| 11 | **402 format**: base64 challenge header, `scheme: "exact"`, field `amount` vs JSON body, `scheme: "x402"`, field `price`. Settlement header `x-payment-settle-response` vs `PAYMENT-RESPONSE` | Follow docs/examples; read all settlement headers case-insensitively |
| 12 | **`min_price_usdc` mutability**: "immutable after registration" vs "changeable via `updateMiner`" | Unresolved; moot if we register at the floor |
| 13 | **Canonical intent set**: the docs page and the examples' list are neither identical nor supersets of each other | **`getCanonicalIntents()` is the only source of truth** |

Minor drift: `telegraph-usecases/README.md` documents a "Polymarket Sniper Bot"
directory that does not exist (it is `telegraph-supersignal`) and omits
SuperSignal. `telegraph-api-docs` still frames Telegraph as a Bittensor subnet
proxy, a framing the current docs have moved past.

---

## 10. Open questions

1. **What is the ground-truth source for `WEATHER_CHECK`?** Tier A means exact
   match against a zkTLS-scraped canonical source. If that source is a provider
   other than Open-Meteo, our answers will differ systematically and score
   poorly regardless of uptime. **This is the largest unknown for our Track 1
   score.** Investigate via `GET /groundtruths/{intent_id}` and
   `GET /scores?intent=WEATHER_CHECK` as soon as the network is reachable.
2. **Does the official `example-miner.yaml` actually validate?** See
   contradiction #5.
3. **Which `id` and `slug` are free?** The public examples use `900`/`901` and
   are likely already claimed by other entrants.
4. **What are the real Track 1 and Track 3 judging formulas?** The rules page is
   unreachable.
