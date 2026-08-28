# Live Verification Procedure

> **Partly superseded — 2026-08-27.** Step 5 has since been run: `/scores` is
> live and returns real `converted_answer` values for epochs 283/284/286 (285 is
> empty). Step 4's `/groundtruths/{intent_id}` returned **404**. `epoch=` **is**
> a supported query parameter. See `docs/miner.md` for what the returned data
> established. Steps 1, 2, 6 and 7 remain outstanding and are unchanged.

**For the operator to run from an environment with unrestricted network access.**

This exists because the sandboxed development environment is blocked by an
organization egress policy (`x-deny-reason: host_not_allowed`) for every
`telegraphprotocol.com` host, `api.open-meteo.com`, and `sepolia.base.org`. The
Milestone 2 blockers cannot be resolved from inside it.

## Rules this procedure obeys

- **No private keys.** Every command is a read. Nothing signs, registers, or spends.
- **No gas, no transactions, no registration.** `cast call` is read-only; `cast send` appears nowhere.
- **No secrets in output.** Nothing here reads a keystore or an env var holding a key.
- **Nothing is reserved.** Checking whether a slug is free does not claim it.

Ground truth and scores are **public protocol data**, not credentials — capture
them verbatim. Artifacts are written to a directory **outside the repository**.

## What we need out of this

Ranked. If you only have time for one thing, do **Step 5**.

| Priority | Question | Step |
|---|---|---|
| 1 | What does `converted_answer` actually contain? | 5 |
| 2 | What is the `WEATHER_CHECK` ground truth? | 4 |
| 3 | Is `WEATHER_CHECK` canonical on-chain right now? | 2 |
| 4 | Does our YAML pass Telegraph's own validator? | 6 |
| 5 | Are `id: 7317` / `field-integrity-weather` free? | 7 |
| 6 | What does the protocol's own Open-Meteo collector query? | 3 |

---

## Prerequisites

```bash
curl --version        # required
jq --version          # required — brew install jq / apt install jq
cast --version        # optional (Foundry). Step 2 has a no-Foundry fallback.
```

## Step 0 — Setup

Run this first; every later block depends on it. **Use one terminal session.**

```bash
export NODE="https://devnode.telegraphprotocol.com"
export INTEGRATE="https://integrate.telegraphprotocol.com"
export RPC="https://sepolia.base.org"
export DIAMOND="0x5a2324aA18613FAD4e44bDF0d6c73Ec1f6D87ff8"

export OUT="$HOME/telegraph-verify-$(date +%Y%m%d-%H%M)"
mkdir -p "$OUT" && cd "$OUT"
echo "artifacts → $OUT"
```

> `$OUT` is outside the git repository on purpose. Do not move it inside.

---

## Step 1 — Connectivity

Status codes only; no bodies, no secrets.

```bash
for url in "$NODE/api/miners" "$INTEGRATE/" "$RPC"; do
  printf '%-60s ' "$url"
  curl -s -o /dev/null -w 'http=%{http_code} tls=%{ssl_verify_result} t=%{time_total}s\n' \
       --max-time 20 "$url"
done 2>&1 | tee "$OUT/01-connectivity.txt"

# RPC needs a POST to answer meaningfully
curl -s --max-time 20 -X POST "$RPC" \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' \
  | tee -a "$OUT/01-connectivity.txt"; echo
```

**Expect:** `http=200` for the node, and `{"result":"0x14a34"}` (= 84532, Base
Sepolia) from the RPC. Anything else — stop and report; the rest will not work.

---

## Step 2 — `WEATHER_CHECK` canonical status

The docs are explicit that the on-chain set is the only source of truth and that
it changes over time. Two independent checks.

**2a — the live intent registry (no tooling required):**

```bash
curl -s --max-time 30 "$NODE/engine/v1/intents" | tee "$OUT/02-intents.json" | jq '.'

# Is WEATHER_CHECK present, and how many miners serve it?
jq '[.. | objects | select((.name? // .intent? // .id?) | tostring | ascii_upcase | contains("WEATHER"))]' \
   "$OUT/02-intents.json"

curl -s --max-time 30 "$NODE/engine/v1/intents/WEATHER_CHECK" \
  | tee "$OUT/02-intent-weather-check.json" | jq '.'
```

**2b — the chain itself (authoritative; needs Foundry):**

```bash
cast call "$DIAMOND" "isCanonicalIntent(string)(bool)" "WEATHER_CHECK"    --rpc-url "$RPC" | tee "$OUT/02-canonical-weather-check.txt"
cast call "$DIAMOND" "isCanonicalIntent(string)(bool)" "WEATHER_FORECAST" --rpc-url "$RPC" | tee -a "$OUT/02-canonical-weather-check.txt"
cast call "$DIAMOND" "getCanonicalIntents()(string[])"                    --rpc-url "$RPC" | tee "$OUT/02-canonical-all.txt"
```

**Capture:** whether both return `true`, and the full canonical list.
**Impact:** a `false` on either means `registerMiner` **reverts**. This is a
hard gate.

---

## Step 3 — The protocol's own Open-Meteo collector

```bash
curl -s --max-time 30 -w '\nhttp=%{http_code}\n' \
  "$NODE/collectors/collector-openmeteo-weather.yaml" \
  | tee "$OUT/03-collector-openmeteo.yaml"

# If that 404s, list what the node actually serves and try neighbours:
curl -s --max-time 30 "$NODE/collectors/" | tee "$OUT/03-collectors-index.txt"
for n in collector-openmeteo collector-openmeteo-weather.yml openmeteo.yaml openmeteo-weather.yaml; do
  printf '%-40s ' "$n"
  curl -s -o /dev/null -w 'http=%{http_code}\n' --max-time 15 "$NODE/collectors/$n"
done | tee -a "$OUT/03-collectors-index.txt"
```

**A 404 is a plausible, non-alarming outcome:** the static file route is
documented as mounted only when `COLLECTORS_YAML_DIR` is set on the node.

**Capture if it returns:** the upstream URL, `collection.query_params`, the
`triggers`, `output.field_mappings`, and any `routing.intent`. Those field
mappings are the closest public analogue to how the protocol represents a
weather question and answer.

---

## Step 4 — Ground truth

```bash
curl -s --max-time 30 -w '\nhttp=%{http_code}\n' \
  "$NODE/groundtruths/WEATHER_CHECK" | tee "$OUT/04-groundtruth-name.json"

# Some surfaces key on the hashed intent id rather than the name:
INTENT_HASH=$(cast keccak "WEATHER_CHECK" 2>/dev/null || echo "")
[ -n "$INTENT_HASH" ] && curl -s --max-time 30 -w '\nhttp=%{http_code}\n' \
  "$NODE/groundtruths/$INTENT_HASH" | tee "$OUT/04-groundtruth-hash.json"
```

**Expect on success:** `{"intent_id": "...", "question": "...", "ground_truth": "..."}`.

**Capture `question` and `ground_truth` verbatim.** This is public protocol data
— do not summarise or redact it. Its *format* is what we need: whether
`ground_truth` is a natural-language sentence, a bare number, or JSON decides
our entire miner response strategy.

> This endpoint is documented **only in the stale `telegraph-api-docs` repo**, on
> the internal-bridge (node-ops) surface. A `404` here would not be surprising
> and is itself a finding — record it and move to Step 5, which matters more.

---

## Step 5 — `converted_answer` **← HIGHEST PRIORITY**

We must **observe** a real conversion. Do not infer one.

**5a — epoch scores (the direct route; documented as requiring no auth):**

```bash
curl -s --max-time 30 -w '\nhttp=%{http_code}\n' \
  "$NODE/scores?intent=WEATHER_CHECK&limit=20" | tee "$OUT/05-scores-weather-check.json"

jq '.scores[]? | {miner_slug, rank, score, question, ground_truth, miner_answer, converted_answer}' \
   "$OUT/05-scores-weather-check.json" | tee "$OUT/05-scores-extracted.json"

# Widen if empty — any intent at all tells us the conversion's shape:
curl -s --max-time 30 "$NODE/scores?limit=20" | tee "$OUT/05-scores-any.json" \
  | jq '.scores[]? | {intent_id, miner_slug, score, miner_answer, converted_answer}'
```

**This single response answers the question.** Compare `miner_answer` (the
miner's raw output) against `converted_answer` (what reaches the WASM scorer)
and against `ground_truth`. Capture at least one complete row verbatim.

**5b — if `/scores` is unavailable, the Daemon feed (free, no wallet):**

The Daemon autonomously answers its own weather questions, so real
`WEATHER_CHECK` results exist without anyone paying for inference.

```bash
curl -s --max-time 30 "$NODE/daemon/api/questions?category=CLIMATE&limit=20" \
  | tee "$OUT/05-daemon-climate.json" | jq '.'
curl -s --max-time 30 "$NODE/daemon/api/questions?source=openmeteo&limit=20" \
  | tee "$OUT/05-daemon-openmeteo.json" | jq '.'

# Follow a signal_hash to the recorded signal + its verification block:
HASH=$(jq -r '[.. | objects | .signal_hash? // empty] | first' "$OUT/05-daemon-climate.json")
echo "signal_hash=$HASH"
[ -n "$HASH" ] && [ "$HASH" != "null" ] && \
  curl -s --max-time 30 "$NODE/engine/v1/signal/$HASH" | tee "$OUT/05-signal.json" | jq '.'
```

**5c — last resort, and only if you choose to:** `POST /engine/v1/ask/{minerId}`
is x402-gated and needs a funded burner wallet. **That key must never leave
your machine.** Only do this if 5a and 5b both fail, and run it yourself.

**Capture:** `question`, `ground_truth`, `miner_answer`, `converted_answer`,
`score`. If `converted_answer` is absent from every public response, record that
explicitly — "not exposed publicly" is a valid, decision-relevant finding.

### Why this decides the miner design

Using the reference scorer's own documented algorithm (word overlap, ported
verbatim from `build-a-scoring-module.md`), I measured how response shape scores
against a natural-language ground truth:

| Candidate answer | Score |
|---|---|
| Exact match | 1.0000 |
| Concise natural sentence | 1.0000 |
| Pretty-printed JSON | 0.0000 |
| JSON with spaces after separators | 0.0000 |
| Full Open-Meteo response (**what we return today**) | 0.0000 |
| Correct sentence + 14 words of accurate boilerplate | 0.5517 |

**Every JSON shape scores zero, and verbosity is directly penalised** (the
denominator is the answer's own word count). Our miner returns JSON. So either
`converted_answer` performs substantial JSON→prose conversion, or every
JSON-returning weather miner scores near zero. Which of those is true is exactly
what Step 5 settles.

---

## Step 6 — Validate our YAML against Telegraph

**Do not register.** Validation and registration are separate actions;
`integrate.telegraphprotocol.com` performs validation without sending a
transaction until you explicitly approve one.

```bash
# Fetch the exact bytes we would register, and confirm the hash matches
curl -s -o "$OUT/06-miner.yaml" \
  "https://raw.githubusercontent.com/Venugopal1807/Telegraph/main/miner/miner.yaml"
shasum -a 256 "$OUT/06-miner.yaml"
# MUST equal: 992c1c5cb85d07c26fba993a5c731d55d0a217e966f043ff6be1d7c9edb17253
```

**6a — the supported path (browser):** open `$INTEGRATE`, paste
`$OUT/06-miner.yaml`, and run **validate only**. Screenshot or copy the
per-endpoint pass/fail table into `$OUT/06-validation-result.txt`.

**6b — the documented API path (may not be available to us):**

```bash
jq -Rs '{yaml: .}' "$OUT/06-miner.yaml" > "$OUT/06-validate-body.json"
curl -s --max-time 60 -X POST "$NODE/miner-dispatcher/validate/collector" \
  -H 'Content-Type: application/json' --data @"$OUT/06-validate-body.json" \
  -w '\nhttp=%{http_code}\n' | tee "$OUT/06-validate-api.json"
```

> This endpoint is documented as requiring an `X-Internal-Secret` shared with the
> node operator. **We do not have one and must not ask for one.** A `401` is the
> expected, correct outcome — record it and rely on 6a.

**Capture:** validation success/failure, the **exact** error strings, and the
per-endpoint results. Specifically: whether the node accepts our YAML, which
settles whether the documented closed `endpoints[]` set is what it really
enforces.

---

## Step 7 — `id` / `slug` availability

```bash
curl -s --max-time 30 "$NODE/api/miners" | tee "$OUT/07-miners.json" | jq 'length'

echo "── slug taken?"; jq '[.[]? | select(.slug=="field-integrity-weather")]' "$OUT/07-miners.json"
echo "── id taken?";   jq '[.[]? | select((.id|tostring)=="7317")]'          "$OUT/07-miners.json"

echo "── all ids in use:";   jq -r '[.[]? | .id]   | sort | map(tostring) | join(", ")' "$OUT/07-miners.json"
echo "── all slugs in use:"; jq -r '[.[]? | .slug] | sort | map(tostring) | join(", ")' "$OUT/07-miners.json"

echo "── who already serves WEATHER_CHECK:"
curl -s --max-time 30 "$NODE/api/miners?intent=WEATHER_CHECK" \
  | tee "$OUT/07-weather-miners.json" \
  | jq '[.[]? | {id, slug, name, min_price_usdc, supported_intents}]'
```

Both queries returning `[]` means **available**. Do not reserve them.

**If taken**, pick from these — distinctive, kebab-case, unlikely to collide.
Re-run the checks against whichever you choose:

| slug | id |
|---|---|
| `field-integrity-weather` (current) | 7317 |
| `field-sentinel-weather` | 7318 |
| `integrity-weather-check` | 7319 |
| `fis-weather-openmeteo` | 7320 |

Also capture the incumbent `WEATHER_CHECK` miners — their declared
`output_schema` and `signal_mapping` show what a scoring miner looks like.

---

## Step 8 — Open-Meteo licensing

**Already researched — no command needed. Two items need your judgement.**

### Findings

| Item | Finding | Label |
|---|---|---|
| Free tier limits | <10,000 calls/day, 5,000/hour, 600/minute | [VERIFIED via search] |
| Free tier scope | **Non-commercial use only** — private/non-profit sites, home automation, public research, education | [VERIFIED via search] |
| Data licence | CC BY 4.0 — attribution required | [VERIFIED via search] |
| Commercial plans | Standard ~$29/mo for 1M calls; Professional 5M; Enterprise 50M+. Fixed monthly, no overages | [VERIFIED via search — **confirm the current figure on the pricing page**] |
| Self-hosting | Server is AGPLv3 on GitHub; Docker and Ubuntu packages; unlimited calls | [VERIFIED via search] |

**A. Cost:** ~$29/month, Standard tier. Nothing to purchase now.

**B. Does our miner need it?** [INFERRED — a judgement call, and yours to make.]
A registered miner earns MACHINA per served request, which reads as commercial
even on testnet. Arguments both ways: testnet MACHINA has no established
monetary value and the run is days long (against); the miner is *designed* to
earn and is a public production service (for). The official Telegraph example
wraps Open-Meteo — but an example isn't earning, so it is not precedent.
**My read: on the free tier we would be relying on a generous reading of terms
we do not control, which is a poor foundation for a public submission.**

**C. Self-hosting:** technically viable and removes both the quota risk and the
licensing question — but it means hosting weather model data and a public HTTPS
endpoint, and it converts our "no backend service" miner into infrastructure we
must keep alive under Routing Revocation pressure. **Disproportionate for a
hackathon.**

**D. Alternatives:**

| Provider | Coverage | Commercial terms | Catch |
|---|---|---|---|
| **api.weather.gov** (NOAA/NWS) | **US only** | **Public domain — free for any lawful use**, no key | US-only; wants a descriptive `User-Agent` |
| **api.met.no** (MET Norway) | **Global** | Free, CC BY 4.0 attribution, commercial permitted | **Mandatory descriptive `User-Agent`** |
| Open-Meteo self-hosted | Global | AGPLv3, unlimited | Real infrastructure |
| Open-Meteo Standard | Global | ~$29/mo | Cost |

**⚠️ A schema constraint that affects C and D.** The miner YAML's `endpoints[]`
is a **closed eight-key set** with no field for arbitrary static headers. Both
`api.weather.gov` and `api.met.no` require a descriptive `User-Agent`. The only
apparent route is abusing `auth: {type: header, header_name: User-Agent}` and
installing the UA string as the "API key" — which also means the key-install
flow (register first, then EIP-191 challenge) becomes mandatory.

**This is very likely why the official example uses Open-Meteo: it is the one
good source needing no headers at all.** Confirm during Step 6 whether a
`User-Agent` can be set, before treating met.no or weather.gov as drop-in.

---

## Step 9 — Bundle results

```bash
cd "$OUT" && ls -la
tar czf "$HOME/telegraph-verify-$(date +%Y%m%d-%H%M).tgz" -C "$HOME" "$(basename "$OUT")"
echo "bundle → $HOME/"
```

Send back, at minimum:

1. `05-scores-*.json` — **the decisive artifact**
2. `04-groundtruth-*.json`
3. `02-canonical-*.txt`
4. `06-validation-result.txt`
5. `07-miners.json` and `07-weather-miners.json`
6. `03-collector-openmeteo.yaml` if it returned

Paste the raw JSON. Do not summarise — the exact string formatting of
`ground_truth` and `converted_answer` is the finding.

---

## Decision matrix — to complete with real results

| # | Question | Result | Evidence | Impact | Action |
|---|---|---|---|---|---|
| 1 | Node + RPC reachable? | | `01-connectivity.txt` | Blocks everything | |
| 2 | `WEATHER_CHECK` canonical on-chain? | | `02-canonical-*` | `false` ⇒ registration reverts | |
| 3 | Collector YAML retrievable? | | `03-*` | Reveals the protocol's own query | |
| 4 | Ground truth exposed, and in what format? | | `04-*` | Decides response strategy | |
| 5 | **`converted_answer` observed?** | | `05-*` | **Decides whether we are competitive** | |
| 6 | Our YAML passes Telegraph validation? | | `06-*` | Blocks registration | |
| 7 | `id`/`slug` free? | | `07-*` | Clash ⇒ terminal rejection | |
| 8 | Open-Meteo licensing acceptable? | See Step 8 | search | May force an upstream change | |

### The three outcomes

**MINER GO** — requires *all* of: `WEATHER_CHECK` canonical; YAML validates;
`id`/`slug` free; `converted_answer` observed and showing that a JSON response
is normalised into something scorable; upstream licensing settled. Then register
immediately — the 7-day grace period is already eating into Track 3.

**MINER MODIFY** — `converted_answer` is observed but shows our shape scores
poorly (e.g. conversion is shallow, or `label_field` alone is extracted), **or**
licensing forces a different upstream. Adjust `label_field`, response shape, or
provider against *measured* behaviour, re-validate, then register. Cost: hours,
not days.

**MINER ABANDON** — `converted_answer` is unobtainable through any legitimate
public path **and** no `WEATHER_CHECK` miner shows a usable score. We would be
registering blind into a deterministic evaluator we cannot see. Reconsider the
intent or the track weighting rather than spending gas on a guess.

### Current recommendation

**MINER MODIFY** is the most likely landing point, and the reason is Step 8
rather than Step 5: the Open-Meteo non-commercial term is a real constraint that
exists independently of anything the network tells us, and the free tier is a
weak foundation for a public, revenue-earning miner.

But this is **provisional and must not be acted on before Step 5 runs.** If
`converted_answer` turns out to normalise JSON well, the change is a small one
(swap upstream, keep the structure). If it does not, the response shape needs
rethinking anyway and doing both at once is cheaper. Either way, Step 5 comes
first — it is the only step that tells us whether this miner can compete at all.
