# LAUNCH01D — Owner-approved Preferans open-pool settlement

Decision: 2026-12-09, Owner approved the partial settlement rules for SamePlace Preferans. This supersedes the missing-accounting blocker in `LAUNCH01_CONSENT_DISCARD_FOLLOWUP.md` and `LAUNCH01_EARLY_RATED_VOTE.md`, not the frozen standalone Preferans project. Base of this candidate: PR #398, `5ef2973bf0f1bc7b4189b646de5fe6d7258b9fc3`. Keep #398 Draft. Design foundation PR #399 was merged into main; integrate it without overwriting either feature.

## Accounting contract

For player i, confirmed pool P_i, directed vist ledger W_ij, and G_i = existing half-up conversion of the total hill for i, define:

```
B_ij = W_ij - W_ji + G_j - G_i + 5 * (P_i - P_j)
R_i = sum_j B_ij
```

The conversion is fixed at five vists per opponent per earned pool point in this approved early mode, independent of the configurable surplus-reward parameter. It is a read-only projection, not a posting, and uses the existing exact hill conversion. B is antisymmetric and sum(R)=0. Equal pools add zero. Example pools 12, 8, 4 with no hill or vists => +60, 0, -60. Ordinary closed-pool accounting and the separate punitive sheet-discard route remain unchanged. No synthetic closing points, partial trick rewards, unconfirmed reward choices or duplicate penalty entries. The current persisted score (including already posted timer penalties and approved manual adjustments) is authoritative. No arbitrary minimum number of rounds was introduced; unanimous zero-value results are possible under the existing rules.

Early results carry `reason=early_rated` and the existing Host `completion_mode=early_rated`; pool balances remain open, actual recorded ledger hash and settled-round count are preserved. Existing placements, pair-specific exemption, medals and punch calculations are reused. `score.early_accounting` carries the extra read-only pairwise reconciliation inside the existing result envelope; the result's top-level schema stays unchanged. Ranks share the existing rule family; existing normal/technical outcomes are untouched. Domino/Oligarch remain unranked.

## Unanimous consent and elections

The existing 120-second Host offer freezes the confirmed ledger, exact current electorate, state revision, controls, scope and rules. No parallel pause or new transport. If a gameplay mutation or deadline changes the authoritative state, the offer is invalidated by the existing mechanism. All current players explicitly approve. A pending bare-punch recipient must supply an exact mapping from each relevant winner's seat order (0/1/2) to the number of bare punches to replace, in the same acceptance request. The server derives the voter from current controller authority, checks bounds and exact pairs, and never accepts choices on behalf of a different player. Zero is an explicit keep-bare choice. One bare equals ten ordinary punches. The confirmed scores and placements do not change when an election changes only the penalty representation. Prior elections are not reapplied. The final acceptance uses the existing atomic completion, receipt, ranking and lock release transaction. Request fingerprints include supplied choices; omitted optional fields preserve old receipts. No new collection, scheduled write or session slot.

Terminal projections use the saved immutable result instead of the unfinished private engine snapshot. No hands are included. Social-only disclosure remains empty. The frontend uses the existing RoomDialog and preserves the game presentation; the vote dialog displays scores and election controls, and the terminal dialog displays the result. Matched frontend/backend deployment is required for usable election UI: older clients may omit required elections and are rejected rather than silently assuming consent. Verify mixed versions during L23. The unfinished private snapshot remains server-only, under existing retention policy; this is not physical erasure.

## Verification / gates

The delivered pure helper was exercised over 9,261 combinations of pool values 0..20 plus invalid inputs. The installer pins the eight original source blob hashes and exact anchors and compiles patched Python on the full checkout before writing. New repository tests exercise the actual module, final accounting, mixed hill/vists, normal and technical outcomes, election rights and bounds, privacy projection and Host receipt/transaction integration. They require the complete repository environment. Run focused checks and application typecheck now; full CI and final L01–L23 acceptance are still required. Previous soak report at `5ef2973` passed all 15 scenarios (six clients, 120 moves, three settled rounds, no revision conflicts, 1800-second idle soak with zero writes to the synthetic store). Do not rerun the long test until the final integration checkpoint unless a specific regression warrants it. This report did not test real RTP, Firestore, new partial settlement or natural full-pool completion.

Physical archive retention remains an explicit outstanding task. Complete actual RTP and lifecycle acceptance after syncing main/PR #399. Do not merge until the release gates pass. ROOM02 is separate.
