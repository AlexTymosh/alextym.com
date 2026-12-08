# OLI04.1A — CI repair and production-host lifecycle acceptance

Baseline `66ba1079b6c61f880a3f6d3ec29683cfdc14d06d` in PR #369; main `97a087554418bab7853ff3de59d3a36e5d4bc7e5`. Previous registration packet's 17 paths and the legacy catalogue correction are present. CodeQL 47911575904 passed. CI 47911585684 failed in frontend and backend; Docker, project and RAG passed. Backend reported 2821 passed, 17 skipped, 2 failed. Frontend contract suite reported 220 passed, then root typecheck failed.

## Root-cause fixes

- Two ES5 incompatibilities in the financial interface: replace Set spread with Array.from, and array iterator destructuring with indexed access. Preserve card order/deduplication and journal cursor semantics. No global TypeScript target or dependency changes. Compile the existing finance model regression suite at ES5 to catch the iterator regression.
- Domino registration test: derive the exact trusted installed module set from SPECS, retaining the test-only rejection assertion. Domino pilot test: resolve actual access separately for each ModuleRef rather than reusing Domino's access for every installed module. Preserve exact expected launchable set, including exclusion of unpublished Oligarch.

## Production-host scenarios (new pytest file)

Use real production_configuration, the immutable city edition, actual ActivityHost, CatalogueService, MemoryStore and synthetic six-member proofs. No provider credentials, network, or production mutations. Parametrized 2/6-player scenarios: unpublished admission rejection; explicit ready gate; natural initial order; private cash transfer; exact receipt replay; third-party privacy; ledger reconciliation; technical restart with active counter, disable new starts and resume saved session, stale-controller rejection, exact deadline and single penalty. Separate deterministic legal debt fixture exercises two bankruptcies, retirement lock release, terminal winner, immutable result and new game. The debt setup deliberately stages validated state; it is not a natural simulated match.

## Evidence and gates

38 isolated Oligarch Node regression tests passed after the fixes, including finance model compilation at ES5. 182 isolated economic domain tests passed from the reconstructed local module source; both staged bankruptcy transitions were also exercised using the actual city edition and reconciled successfully. New host test file syntax checked; its three collected cases require a full checkout and have not been executed in this environment. Full root React typecheck, Ruff, full CI and CodeQL for this patch require local/remote execution. Existing Firestore emulator gates remain separate. No publication change, no SDK wire change, no production rollout. Do not merge PR #369 or publish based solely on these checks.

Next: OLI04.1B six isolated browser contexts with existing loopback harness and actual generic lobby/consent protocol. Browser signaling, real React/AV, hosted isolation, mass simulation, licensed artwork and long soak remain distinct acceptance gates.
