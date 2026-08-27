# `packages/telegraph`

Shared, typed contract for the Telegraph surfaces this project consumes.

**There is no runtime client here yet.** This package currently contains only
type declarations transcribed from official documentation, so that the miner
tooling and the application share one definition of each response shape.

The HTTP client, x402 payment flow, and evidence logging arrive in the
integration milestone. Nothing in this repository calls Telegraph today, and
nothing should claim otherwise.

Every type is annotated with where it came from. Fields marked `UNVERIFIED`
appear in documentation but have not been observed in a live response from this
environment — see `docs/telegraph-research.md` for why live verification is
currently impossible here.
