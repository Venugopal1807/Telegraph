# Engineering Rules

Operating guidance for this repository. Read this before touching anything.

Project: **Field Integrity Sentinel** — a Telegraph Protocol hackathon entry
covering Track 1 (Miner) and Track 3 (Application). Track 2 is out of scope.

Full protocol research, with sources and dates: [`docs/telegraph-research.md`](docs/telegraph-research.md).

---

## Hard rules

1. **No mocked Telegraph on the demo path.** No `fakeTelegraphResponse()`,
   `mockMiner()`, hardcoded scores, or simulated receipts in anything
   demonstrated. Mocks belong in unit tests only.
2. **No invented protocol behaviour.** Do not guess API shapes, YAML fields,
   endpoints, scoring rules, or registration steps. Verify against the live
   network or the sources ranked below. If it cannot be verified, say so and
   stop — do not fill the gap with a plausible guess.
3. **No secrets, ever.** No private keys, seed phrases, API keys, wallet
   credentials, or populated `.env` files. Read from the environment. Never ask
   for a private key in chat.
4. **No on-chain transaction without explicit human approval.** Registration,
   updates, deregistration, and any spend stop for a human decision first.
5. **Never fabricate a metric.** Real numbers or no numbers.
6. **Burner wallet only.** Base Sepolia testnet. Never a wallet with real funds.

---

## Source-of-truth ranking

Telegraph's public documentation contradicts itself in at least 13 places. When
sources disagree, prefer in this order:

1. **The live network** — `getCanonicalIntents()` on the Diamond,
   `GET /api/miners`, `GET /engine/v1/intents`. The docs explicitly defer to it.
2. **`telegraphprotocol/telegraph-docs`** (source of `docs.telegraphprotocol.com`).
3. **`telegraphprotocol/telegraph-examples`** — runnable reference code.
4. `telegraphprotocol/telegraph-mcp`, `telegraph-usecases`.
5. **`telegraphprotocol/telegraph-api-docs` — stale. Do not trust it alone.**
   It is wrong about the bond, the hash algorithm, the intent argument type,
   and the `signal_mapping` schema.

Record any newly discovered contradiction in `docs/telegraph-research.md`
rather than silently picking a side.

---

## Protocol facts that are easy to get wrong

- Intent is **`WEATHER_CHECK`** — exact, case-sensitive, UPPER_SNAKE. A
  non-canonical intent **reverts** `registerMiner`.
- The YAML hash is **SHA-256 of the raw bytes**, not keccak256. A trailing
  newline difference breaks activation.
- `supportedIntents` is **`string[]`**, not `bytes32[]`.
- **There is no bond.** Registration costs gas only; deregistration is immediate.
- `semantics.signal_mapping` accepts **only** `label_field`, `confidence_field`,
  `reason_field`. A `type` key is **rejected**.
- `additionalProperties: false` applies at the YAML root and inside
  `endpoints[]`, `auth`, and `semantics.signal_mapping`. Unknown keys fail
  validation outright.
- `endpoints[]` permits exactly eight keys: `path`, `external_path`, `method`,
  `description`, `endpoint_base_url`, `content_type`, `multipart_fields`,
  `param_map`. `input_schema` / `output_schema` are **top-level only**.
- API keys are **not** read from the environment. They are installed per slug
  after registration via an EIP-191 signed challenge. (Not needed for
  Open-Meteo — `auth: none`.)
- Contract addresses drift between documents. Read them from the Diamond:
  `machinaToken()`, `getTreasury()`, and `accepts[].payTo` from the 402
  challenge. Do not hardcode.
- **Node.js 20+ is mandatory** — `@x402/*` signs via WebCrypto.

## Operational hazards

- **Grace period is 7 days** from activation, at a flat 5% shared routing
  share. The leaderboard position is set by the grace-period score.
- **A >20% spot-check score drop triggers Routing Revocation** — removal from
  routing until the next epoch tournament. Miner uptime is not optional.
- Spot checks run roughly every 20 seconds.

---

## Environment constraint

The `telegraphprotocol.com` domains and `api.open-meteo.com` are **blocked by
this sandbox's egress proxy**, as are the legacy node IPs on port `7044`.
GitHub and package registries are reachable.

Consequence: live Telegraph calls, YAML sandbox validation, and registration
**cannot be performed from inside the sandbox**. Build what is testable offline,
and hand the operator exact commands for anything requiring the network. Do not
route around the proxy or disable TLS verification.

---

## Git workflow

- Default branch is `main`.
- Keep commits logical and scoped; conventional-commit prefixes
  (`chore:`, `docs:`, `feat:`, `test:`, `polish:`).
- Show a diff summary and test results at each milestone before pushing.
- Never commit secrets. `.gitignore` covers `.env*` — keep it that way.

---

## Scope discipline

Cut any feature that does not improve one of: judging score, user value, demo
impact, or Telegraph integration. Explicitly not wanted: authentication,
billing, user profiles, admin panels, dashboards, CRUD, social features,
Kubernetes, microservices, queues, or heavyweight databases.

One killer workflow, understandable by a judge in 2–5 minutes.
