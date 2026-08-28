# X post drafts

Evidence-based only. Every number traces to `docs/judging-evidence.md`. No post
claims live usage until live usage exists.

**Do not publish posts 2 and 3 as written until the miner is registered** —
both make claims that are not yet true.

---

## Post 1 — problem + architecture · **publishable now**

> Field reports drive expensive decisions, and they're often stale or wrong.
>
> Field Integrity Sentinel checks one against independent machine intelligence
> from @telegraph_pro before an operation acts on it.
>
> Two miners answer the same question. They agree → proceed. They agree
> *against* the report → stop and re-verify. One doesn't answer → no verdict,
> because a missing provider is missing evidence, not agreement.
>
> The decision engine is deterministic. No LLM in the verdict path — an operator
> has to be able to read exactly why it said no.
>
> [architecture diagram]

---

## Post 2 — miner evidence · **blocked until registered**

Placeholder. Publish only with a real registration and real scores.

> Our WEATHER_CHECK miner is live on @telegraph_pro.
>
> [registrationId, activation_status, first routed request]
>
> The response contract was fitted to real scoring data, not convention. Two
> live miners wrap the *same* upstream (Open-Meteo) and scored 0.6374 and
> 0.0163 — 39x apart. Presentation moves the score, not the provider.
>
> [screenshot of live /scores]

**[NOT MEASURED] today:** registration, activation, score, rank, requests.

---

## Post 3 — application demo · **blocked until a real request lands**

Placeholder. Publish only with real Telegraph responses in frame.

> Field report says heavy rain. Two independent Telegraph miners disagree.
>
> Sentinel blocks the operation and requests re-verification — with the reason,
> both provider signals, and the signal hashes behind it.
>
> Without Telegraph this agent would have acted on an unverified signal.
>
> [demo video]

---

## Rules

- No user counts until there are users. If it's 7, say 7.
- No ranking claims without a screenshot of the live leaderboard.
- Never present stub screenshots as live — they carry a red banner for exactly
  that reason.
- "Corroboration", never "proof". "Cross-provider", never "independent" unless
  independence has actually been established.
