# SamePlace agent instructions

Inherit the repository-root `AGENTS.md`. These instructions apply only to `portfolio/sameplace`; do not change other projects to satisfy this file.

For SP06, begin with [SP06_START_HERE.md](docs/SP06_START_HERE.md). Read [SP06_PROGRESS.md](docs/SP06_PROGRESS.md) before every new session, and follow the first unverified checkpoint in [SP06_IMPLEMENTATION_PLAN.md](docs/SP06_IMPLEMENTATION_PLAN.md). The current documentation-only checkpoint does **not** authorize implementation until the Owner requests it. Do not recreate the branch or restart completed work.

Read the canonical Russian requirements and the relevant existing code/tests before editing. Preserve the frozen legacy Preferans, host/project dependency rules, room authorization, privacy, independent AV/music, existing data, RU-only UI and no new mandatory paid infrastructure. Use the established application contracts, not an invented second framework. No real 3D engine, production game, bot, external plugin loader or cloud storage in SP06.

For each checkpoint: inspect Git, record objective evidence, implement the smallest coherent slice, update tests and durable engineering docs, then record the exact commit/diff, tests, open items and next action in the progress ledger. Mark only verified work as complete. Update `SESSION_NOTES.md` with milestone summaries. Both are human handoff documents, not CI or build contracts. Do not put secrets, production records, private game data or user names in them.

Keep scratch files, downloads, fixture generators and logs outside the tracked source tree unless they are deliberate maintained deliverables. Remove only temporary files created by the current work; never blanket-clean the checkout, remove user files or delete historical decisions. Read the recovery and cleanup protocol in the start document before stopping. Never push, merge, deploy, change billing or feature flags without explicit authorization.
