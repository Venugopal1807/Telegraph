# Deployment

The miner service must be publicly reachable over HTTPS before the miner can be
registered. Its URL becomes `base_url` in `miner/miner.yaml`, which is hashed
and committed on-chain — so **choose the URL deliberately: changing it later
means a new registration.**

## Why this is the gate

Everything downstream waits on one URL:

```
deploy -> real base_url -> re-hash YAML -> host YAML -> regcheck
       -> Telegraph validation -> registration -> first real request -> evidence
```

## What is being deployed

`miner/service/` — a normalization layer over Open-Meteo.

| Property | Value |
|---|---|
| Runtime | Node 20+ |
| Runtime dependencies | **none** — the built output imports only `node:` builtins |
| Secrets required | **none** |
| Build | `npm ci && npm run build` |
| Start | `npm run start:miner` |
| Health check | `GET /healthz` → `{"status":"ok"}` |
| Endpoint | `GET /v1/weather-check?latitude=&longitude=[&hours=]` |
| Port | `PORT` env var, default 8787 |

**Do not deploy with `tsx`.** The service is compiled to `dist/` and run with
plain `node`. `tsx` is a devDependency, and a host that sets `NODE_ENV=production`
skips devDependencies — a `npx tsx` start command would die on boot.

## Render (recommended)

`render.yaml` in the repository root is a working blueprint. Either point Render
at it, or configure a Web Service by hand:

| Setting | Value |
|---|---|
| Environment | Node |
| Build command | `npm ci && npm run build` |
| Start command | `npm run start:miner` |
| Health check path | `/healthz` |
| Instance type | Free is sufficient |
| `NODE_VERSION` | `20` |
| `NODE_ENV` | `production` |

Auto-deploy is **off** in the blueprint on purpose. Registration pins a YAML
hash; an unattended redeploy that changes the URL would break activation.

> **Free-tier caveat.** Render's free instances sleep after inactivity and cold-start
> in tens of seconds. Validators spot-check roughly every 20 seconds, so a
> sleeping miner accrues failures toward a **Routing Revocation**. For the
> judged window, either keep it warm with an external pinger or use a paid
> instance. This is an operational risk, not a code defect.

## Any container host

`Dockerfile` builds the same thing and runs it with `npm ci --omit=dev`, so no
devDependency reaches the runtime image.

```bash
docker build -t field-integrity-weather .
docker run -p 8787:8787 field-integrity-weather
```

## The application (optional, Track 3)

The second `render.yaml` service. It does **not** need to be public for the
miner to work — it is the demo surface.

`SENTINEL_STUB` is deliberately absent from its production environment. Setting
it alongside `NODE_ENV=production` makes the process **refuse to start**: a demo
that silently served synthetic weather would be worse than one that does not
boot. Covered by tests.

## After deployment — do these in order

```bash
# 1. Prove it is actually up
curl -s https://<your-url>/healthz
curl -s "https://<your-url>/v1/weather-check?latitude=35.68&longitude=139.65"

# 2. Point the YAML at it, then re-hash. The old hash is dead.
#    edit miner/miner.yaml -> base_url: https://<your-url>
npm run miner:audit        # chain consistency; fails while base_url is a placeholder
npm run miner:hash         # NEW sha256 + IPFS CID
npm run miner:preflight    # real call against the real upstream

# 3. Host the YAML, then prove the bytes match
curl -s "$YAML_URL" | shasum -a 256      # must equal the hash above

# 4. Read-only Telegraph checks. No key, no gas.
npm run miner:regcheck
```

`miner:regcheck` exits non-zero until every blocker clears. That is the gate on
registration, and it is deliberately not something a human has to remember.

## Rollback

The service is stateless — redeploy or roll back freely **before** registration.

**After** registration the URL is pinned by the on-chain hash. Changing it means
`updateMiner` with a new URL and hash, which issues a new `registrationId` and
`intentId`. See [`miner.md`](miner.md).
