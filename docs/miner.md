# The WEATHER_CHECK Miner (Track 1)

Design, verification state, and the registration runbook.

**Status: not registered.** The YAML is written and passes offline schema
validation. The upstream contract is **unverified** — this environment cannot
reach Open-Meteo (`docs/telegraph-research.md` §2). Registration is a gated
milestone requiring explicit human approval.

---

## Design intent

Smallest legitimate miner that is genuinely operational. **Minimum code, maximum
protocol compatibility.**

There is **no backend service**. The YAML wraps Open-Meteo declaratively. A
service would add a second component that can fail — and a failing miner is not
merely offline, it accrues failed spot checks toward a Routing Revocation.

| Property | Value |
|---|---|
| File | `miner/miner.yaml` |
| Slug | `field-integrity-weather` |
| Numeric ID | `7317` — **[UNVERIFIED]** availability |
| Upstream | `https://api.open-meteo.com` (no API key) |
| Intents | `WEATHER_CHECK`, `WEATHER_FORECAST` |
| Floor price | `0.01` USDC (network minimum) |
| Auth | none — block omitted entirely |

### Endpoints

| Telegraph path | Upstream | Intent | Key params |
|---|---|---|---|
| `/current` | `GET /v1/forecast` | `WEATHER_CHECK` | `latitude`, `longitude`, `current=` |
| `/forecast` | `GET /v1/forecast` | `WEATHER_FORECAST` | `latitude`, `longitude`, `daily=`, `forecast_days` |

Both share an upstream path and differ by which variable-list parameter they
carry — the same structure the official example uses.

### Schema choices worth knowing

- **No `intents:` or `params:` inside `endpoints[]`.** The official
  `example-miner.yaml` uses both; the documented schema forbids both. We use the
  intersection that is valid under either reading. See research §8.
- **`id` and `slug` are deliberately not `900`/`901`.** Those are the public
  example values and are likely already claimed by other entrants; a clash is a
  terminal rejection.
- **`cache_ttl_sec: 300` is load-bearing, not tuning.** Spot checks fire roughly
  every 20 seconds — about 4,320 upstream calls/day before any real traffic.
  Open-Meteo refreshes on a ~15-minute cadence, so a 5-minute cache costs no
  accuracy and cuts that load by roughly an order of magnitude.
- **`limitations` declares the upstream quota** so the node refuses calls that
  would exceed it *before charging a caller*, rather than inheriting the
  600 calls/min default backstop. The declared 10,000/day is **[UNVERIFIED]** and
  must be checked against Open-Meteo's terms before registering.
- **`errors.message_path: reason`** matches Open-Meteo's `{error, reason}` shape.
  No `status_path`: it uses real HTTP status codes. **[UNVERIFIED]** at runtime.

---

## Why the response contract looks like this

The design is fitted to live scoring data, not to convenience. Operator-run
`GET /scores?intent=WEATHER_CHECK` returned:

| Epoch | Result |
|---|---|
| 283 | weatherapi **0.7676** · skywire **0.6374** · openweathermap 0.0184 · verity 0.0163 · zeus 0.0162 |
| 284 | every miner 0.0136 – 0.0174 |
| 285 | **empty** — no records. Not a low-scoring epoch |
| 286 | every miner 0.0141 – 0.0190 |

Four findings, all [VERIFIED] against that data:

1. **Presentation moves the score, not the provider.** `skywire-weather-check`
   (0.6374) and `verity-current-weather` (0.0163) both wrap **Open-Meteo** and
   sit **39x** apart. skywire named the place and included a "feels like"
   value; verity gave bare coordinates and omitted it.
2. **Units must be unambiguous.** `openweathermap` returned Kelvin with no unit
   field; the conversion layer rendered it `"303.2°F (151°C)"` and it scored
   0.0184 despite naming the place. Its underlying data was fine — the
   *presentation* destroyed it.
3. **Having the data is not enough.** Epoch 286 asked for a 24h hourly series.
   Zeus had it and still ranked last, because its answer was raw ERA5 codes
   (`2t`, `100u`, `ssrd`) in Kelvin at bare coordinates.
4. **Score is question-dependent.** `weatherapi` swung **51x** (0.7676 → 0.0152)
   across epochs with no change to itself. Epoch 283 is the only epoch in which
   anyone cleared 0.1 at all.

So the contract aims to answer the whole shape of a typical question in one
compact call — present conditions, apparent temperature, same-day high/low, and
an optional bounded hourly series — with an explicit unit on every block and a
resolved IANA timezone as a geographic anchor.

**[STRONG INFERENCE, not fact.]** This is fitted to five observations from one
epoch. It predicts *direction*, not a score. Only a live epoch confirms it.

## Tooling

```bash
npm run miner:validate    # offline schema check + SHA-256   (works anywhere)
npm run miner:hash        # SHA-256 of the raw bytes         (works anywhere)
npm run miner:preflight   # REAL upstream calls              (needs network)
npm test                  # 37 schema + contract tests       (works anywhere)
```

`miner:preflight` **fails loudly when the upstream is unreachable** and exits
`2` with `PREFLIGHT INCONCLUSIVE`. It never simulates a response. A preflight
that could not reach the upstream is not a pass, and the tool refuses to imply
otherwise.

`miner:validate` encodes the documented schema and reproduces the real
validator's error strings, so a rejection message can be searched against the
docs. It is not a substitute for sandbox validation at
`integrate.telegraphprotocol.com`, which additionally calls the upstream and is
the only check that stores an API key.

---

## Known risks

| Risk | Severity | Mitigation |
|---|---|---|
| Ground-truth source may not be Open-Meteo | **High** | Research §14.1 verification plan — run before registering |
| `converted_answer` normalisation is undocumented; `label_field` may silently decide what is scored | **High** | Inspect `GET /scores?intent=WEATHER_CHECK` |
| Open-Meteo downtime → failed spot checks → Routing Revocation | Medium | Circuit breaker + cache; monitor after activation |
| `id`/`slug` already claimed | Medium | Check `GET /api/miners` before registering |
| Declared quota may not match Open-Meteo's real terms | Medium | Verify terms; adjust `limitations` |
| Tier A exact-match vs grid-snapped values | Medium | Unresolvable until scores are observable |

---

## Registration runbook — **DO NOT RUN YET**

Gated on human approval. Every precondition must pass first.

### Preconditions

- [ ] `npm run miner:validate` passes
- [ ] `npm run miner:preflight` passes **from a networked machine**
- [ ] `isCanonicalIntent("WEATHER_CHECK")` and `("WEATHER_FORECAST")` both true
- [ ] `id: 7317` and slug `field-integrity-weather` unclaimed in `GET /api/miners`
- [ ] Ground-truth investigation complete (research §14.1)
- [ ] Open-Meteo terms confirmed; `limitations` matches reality
- [ ] YAML hosted; served bytes byte-identical to the hashed file
- [ ] Burner wallet funded with Base Sepolia ETH
- [ ] Human approval for the transaction

### Cost

**Gas only — there is no bond.** Base Sepolia ETH from a faucet. No mainnet
funds, ever.

### Steps

```bash
# 1. Hash the exact bytes
npm run miner:hash
#    → 0x8706a31d64350b5764bfdd0cf47b62210bebc786163753b8ab7cc0e63576404b
#      (valid only while miner/miner.yaml is unchanged — recompute after any edit)

# 2. Host it, then prove the served bytes match
curl -s "$MINER_YAML_URL" | shasum -a 256

# 3. Register
cast send "$TELEGRAPH_DIAMOND_ADDRESS" \
  "registerMiner(string,bytes32,address,uint256,string[])" \
  "$MINER_YAML_URL" "$YAML_HASH" "$MINER_FEE_ADDRESS" 10000 \
  '["WEATHER_CHECK","WEATHER_FORECAST"]' \
  --rpc-url "$BASE_RPC_URL" --private-key "$MINER_PRIVATE_KEY"

# 4. Record the registrationId from the MinerRegistered event. Everything
#    afterwards is looked up by that id — never by slug.
```

Prefer `integrate.telegraphprotocol.com` over raw `cast`: it sandbox-tests the
endpoints, pins the YAML to IPFS, and sends the transaction from your wallet.

### Verifying we are actually live

Registration succeeding is **not** the same as being live. All four must hold:

```bash
curl -s "$NODE/api/miners/$REG_ID" | jq '.miner.activation_status'   # "active"
curl -s "$NODE/api/miners" | jq '.[] | select(.slug=="field-integrity-weather")'
curl -s "$NODE/api/miners?intent=WEATHER_CHECK"                       # we appear
# and a real routed request reaches us and returns a correct answer
```

Until a real request has been served, the miner is registered — not operational.

### Rollback

| Situation | Action |
|---|---|
| `activation_status: rejected` | Read `rejection_reason`, fix the YAML, re-host, `updateMiner` — **not** a fresh registration |
| `unreachable`, `retrying: true` | Wait; the node retries ~every 5 min, 5 times |
| Wrong intents or price | `updateMiner` — note it issues a **new registrationId and intentId** |
| Upstream unusable | `deregisterMiner` — immediate, no unbonding |

A rejected registration **stops holding its slug**, so the name becomes
claimable by anyone. Fix and resubmit promptly rather than leaving it.
