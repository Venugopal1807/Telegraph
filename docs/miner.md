# The WEATHER_CHECK Miner (Track 1)

Design, verification state, and the registration runbook.

**Status: not registered.** The YAML is written and passes offline schema
validation. The upstream contract is **unverified** — this environment cannot
reach Open-Meteo (`docs/telegraph-research.md` §2). Registration is a gated
milestone requiring explicit human approval.

---

## Architecture

```
Telegraph node → miner/service (normalization) → Open-Meteo
```

**The service is not optional, and that is a finding rather than a preference.**
The YAML Miner Standard has **no HTTP response transform**: `param_map` renames
incoming query params, `on_chain.transform` applies only to ERC-8183 callbacks,
and `output_schema` merely *describes* a body. A direct Open-Meteo wrap
therefore hands the conversion layer Open-Meteo's raw shape, and three things
the evidence calls for become impossible:

1. **Field names.** Open-Meteo returns `current.temperature_2m`, not `temperature_c`.
2. **Dual units.** `temperature_unit` selects *one* unit per call; C and F together cannot be had.
3. **Derived values.** `forecast_24h_high/low` are a min/max over an hourly window — that is computation, not configuration.

This reverses the earlier "no backend service" stance, and the reversal is
load-bearing: it converts a config file into a deployment we must keep alive.
See **Risks** for what that costs.

| Property | Value |
|---|---|
| YAML | `miner/miner.yaml` |
| Service | `miner/service/` — Node 20+, no runtime dependencies |
| Slug | `field-integrity-weather` |
| Numeric ID | `7317` — **[UNVERIFIED]** availability |
| Upstream | `https://api.open-meteo.com` (no API key) |
| Intents | `WEATHER_CHECK`, `WEATHER_FORECAST` |
| Floor price | `0.01` USDC (network minimum) |
| Endpoint | `GET /v1/weather-check?latitude=&longitude=[&hours=]` |
| Payload | ~558 bytes without an hourly series |

### Response contract

```json
{
  "location": { "latitude": 35.68, "longitude": 139.65,
                "timezone": "Asia/Tokyo", "local_time": "2026-08-26T22:00" },
  "conditions": "Partly cloudy",
  "temperature_c": 30.9,  "temperature_f": 87.6,
  "feels_like_c": 38.9,   "feels_like_f": 102,
  "relative_humidity_pct": 83, "wind_speed_kmh": 11.2,
  "today_high_c": 30.6,   "today_high_f": 87.1,
  "today_low_c": 25,      "today_low_f": 77,
  "forecast_24h_high_c": 31, "forecast_24h_high_f": 87.8,
  "forecast_24h_low_c": 25,  "forecast_24h_low_f": 77,
  "precipitation_probability_max_pct": 64,
  "source": "Open-Meteo",
  "attribution": "Weather data by Open-Meteo.com, CC BY 4.0"
}
```

`hourly_temperature` appears only when `hours` is passed, capped at 24 entries.

Normalization is **pure and deterministic** — no clock, no randomness, one
decimal place — so the same upstream payload always yields the same answer,
which is what a Tier A intent needs. It refuses a non-Celsius upstream rather
than mislabelling it, and returns `null` rather than `0` for a missing reading.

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


## Licensing — unresolved, and sharper now

**[VERIFIED]** Open-Meteo's free tier is **non-commercial only**, under 10,000
requests/day, 5,000/hour, 600/minute, with data under **CC BY 4.0**.

Adding a normalization service makes this *more* pointed, not less: we now
redistribute derived Open-Meteo data through our own endpoint, and a registered
miner earns MACHINA per served request. Attribution is satisfied — every
response carries `attribution: "Weather data by Open-Meteo.com, CC BY 4.0"` —
but the non-commercial term is a judgement call that has not been made.

Three routes, none taken:

| Option | Cost | Note |
|---|---|---|
| Stay on the free tier | none | Relies on a generous reading of terms we do not control |
| Open-Meteo Standard | ~$29/mo | Endpoint becomes `customer-api.open-meteo.com` with an `apikey` — a YAML change and a post-registration key install |
| Self-host Open-Meteo | infra | AGPLv3, unlimited — but real infrastructure |

**Nothing purchased. This is a decision for the operator, and it blocks nothing
technically — but it should be settled before the miner earns anything.**

## Known risks

| Risk | Severity | Mitigation |
|---|---|---|
| **The service is now a live dependency.** If it goes down, spot checks fail and a >20% score drop triggers Routing Revocation. A direct Open-Meteo wrap had no such failure mode | **High** | `/healthz`, circuit breaker, 5-min cache, zero runtime dependencies. Needs uptime monitoring once deployed |
| Open-Meteo's *instantaneous* reading is model output, not a station observation. Against the epoch-283 ground truth it was **7.4°F low on current temperature and 10.6°F low on feels-like** | **High** | Not fixable by response shaping. Note that the same run was **0.1°F on today's high and exact on today's low** — the daily aggregates are accurate; the instantaneous value is the weak point |
| `base_url` is a placeholder; the service is undeployed | **Blocking** | Deploy, then re-hash. A test asserts the placeholder ends in `.invalid` so it cannot be registered by accident |
| Licensing unresolved | Medium | See above |
| `id`/`slug` may be claimed | Medium | Check `GET /api/miners` before registering |
| Conversion layer behaviour is undocumented | Medium | `label_field` points at `temperature_c` so that even a label-only reading surfaces a number |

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
#    → 0xc55af9070d26e95910877046c02103bfac17e0ea72a45559c3c00a4fc403c34b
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
