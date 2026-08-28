# Deployment Handoff

Everything is verified locally. One manual step remains, and it cannot be done
from the development environment.

**Deploy `miner/service` to public HTTPS on Render.** Nothing else is blocking.

---

## Before you start

| | |
|---|---|
| Repository | `https://github.com/Venugopal1807/Telegraph` |
| **Root Directory** | **the repository root** — leave Render's field **blank** |
| Build command | `npm ci && npm run build` |
| Start command | `npm run start:miner` |
| Health check path | `/healthz` |
| Instance type | Free is sufficient (see the caveat below) |
| **Secrets required** | **NONE** |

> ⚠️ **Do not set Root Directory to `miner/service`.** There is no `package.json`
> there — the service is built from the repository root and compiled into
> `dist/`. Setting it would fail the build immediately.

### Environment variables

| Key | Value | Why |
|---|---|---|
| `NODE_VERSION` | `20` | The service requires Node 20+ |
| `NODE_ENV` | `production` | Also hard-disables the development stub |
| `UPSTREAM_TIMEOUT_MS` | `8000` | Optional; this is the default |

`PORT` is supplied by Render. Do not set it.

**Do not set `SENTINEL_STUB`.** With `NODE_ENV=production` the process throws at
startup rather than serving synthetic data. That is deliberate.

---

## Steps

1. Push the local commits to GitHub (they are currently local only).
2. Render → **New** → **Web Service** → connect the repository.
3. Either point Render at `render.yaml` (a working blueprint is committed), or
   fill in the table above by hand.
4. Leave **Auto-Deploy off.** Registration pins a YAML hash on-chain; an
   unattended redeploy that changed the URL would break activation.
5. Deploy, then confirm it is genuinely up:

```bash
curl -s https://<your-service>.onrender.com/healthz
# {"status":"ok"}

curl -s "https://<your-service>.onrender.com/v1/weather-check?latitude=35.68&longitude=139.65"
# a full JSON reading with "source":"Open-Meteo"
```

6. **Send me the URL.** I continue automatically from there — no further
   instruction needed.

---

## ⚠️ Free-tier cold start

Render's free instances sleep after ~15 minutes idle and cold-start in tens of
seconds. Telegraph validators spot-check roughly **every 20 seconds**, and a
score drop greater than 20% triggers a **Routing Revocation**.

A sleeping miner will accrue failures. Before registering, either:

- keep it warm with an external pinger hitting `/healthz` every 10 minutes, or
- use a paid instance for the judged window.

This is an operational hazard, not a code defect. It is worth deciding before
registration rather than after the first revocation.

---

## What happens when you send the URL

Executed in order, without further prompting, stopping before the transaction:

| | Step |
|---|---|
| A | Verify `/healthz` |
| B | Verify the real miner endpoint |
| C | Verify live Open-Meteo integration |
| D | Replace `base_url` in `miner/miner.yaml` |
| E | `npm run miner:audit` — full chain consistency |
| F | Compute the final SHA-256 and IPFS CID |
| G | Verify hosted YAML bytes are byte-identical |
| H | Live Telegraph read-only checks |
| I | `WEATHER_CHECK` canonical status |
| J | Miner ID `7317` availability |
| K | Slug `field-integrity-weather` availability |
| L | Telegraph integration validation |
| M | Prepare the registration transaction |
| **N** | **STOP** — await explicit approval |

**The current YAML hash dies the moment `base_url` changes.** Do not host the
current bytes.

---

## Verified locally, 2026-08-28

Every line below was produced by a command in this repository.

| Check | Result |
|---|---|
| `npm test` | **277 passed**, 5 files |
| `npm run typecheck` | clean |
| `npm run build` | 25 JS files, no `.ts` in `dist/` |
| Runtime imports of built service | `node:http` and its own modules only — **zero external deps** |
| Production command uses `tsx` | **no** — `node dist/miner/service/src/server.js` |
| `/healthz` under `NODE_ENV=production` | `{"status":"ok"}`, 6 ms |
| Real endpoint under `NODE_ENV=production` | HTTP 200, 558 bytes, 20 ms |
| Response payload | conditions "Partly cloudy" · 30.9 °C / 87.6 °F · feels-like 38.9 / 102 · high-low 30.6 / 25 · 24h 31 / 25 · precip 64% · tz Asia/Tokyo |
| `source` field | `Open-Meteo` — never `STUB` |
| Malformed input | 400 ×4 with typed codes · 405 wrong method · 404 unknown route |
| Missing readings | `null`, never `0` |
| `SENTINEL_STUB=1` + `NODE_ENV=production` | **throws at startup, refuses to boot** |
| `render.yaml` vs `package.json` | commands match exactly |

**Upstream caveat.** Those readings came from a local stub of *Open-Meteo*,
because `api.open-meteo.com` returns `http=000` from this environment. The
service's own behaviour is verified; the live upstream call is **[UNVERIFIED]**
and is step C above.
