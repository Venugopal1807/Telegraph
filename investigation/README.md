# `investigation/`

Analysis artifacts behind the Milestone 3 miner design decision. Kept because
the response contract in `miner/miner.yaml` is fitted to this evidence rather
than to convention, and that reasoning should be auditable.

| File | What it is |
|---|---|
| `epoch-283-observed.json` | Real `/scores` output, **operator-run**. The sandboxed environment cannot reach `devnode` (egress `403 host_not_allowed`), so this was transcribed from the operator's terminal, not observed here. `miner_answer` bodies were elided by the operator. |
| `analyze-epoch-283.mjs` | Tests hypotheses (word overlap, coverage, place-naming, numeric accuracy) against the real scores |
| `model-and-simulate.mjs` | Fits a two-stage model to those scores and applies it to our own response |
| `before-after.mjs` | Compares the committed contract against the revised one |

**None of these is Telegraph's evaluator.** Telegraph's WEATHER_CHECK champion
scoring module is not public. These are approximations fitted to five
observations from one epoch: they predict *direction*, never a score. Any
number they print is from a model written here, not from the protocol.

```bash
node investigation/analyze-epoch-283.mjs
node investigation/model-and-simulate.mjs
node investigation/before-after.mjs
```
