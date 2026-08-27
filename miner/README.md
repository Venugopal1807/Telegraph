# `miner/`

Our Telegraph `WEATHER_CHECK` miner: a declarative YAML wrapping Open-Meteo,
plus the tooling that checks it before we spend gas.

**Not registered.** See [`../docs/miner.md`](../docs/miner.md) for the design,
risks, and the gated registration runbook.

```
miner.yaml          the integration — this file's bytes are what gets hashed
tools/schema.ts     the YAML Miner Standard as an executable validator
tools/validate.ts   offline schema check + SHA-256        → npm run miner:validate
tools/hash.ts       SHA-256 of the raw bytes              → npm run miner:hash
tools/contract.ts   response-contract assertions (unit-testable, no network)
tools/preflight.ts  REAL upstream calls                   → npm run miner:preflight
```

Two things to remember when editing `miner.yaml`:

1. **The bytes are the commitment.** The registry stores SHA-256 of the raw file,
   and nodes re-hash what the URL serves. Any whitespace change — including a
   stripped trailing newline — invalidates the registration. Recompute after
   every edit.
2. **The schema is closed.** Unknown keys do not get ignored; they reject the
   registration. Run `npm run miner:validate` before committing.
