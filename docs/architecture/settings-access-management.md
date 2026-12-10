# Settings modernization and identity access management

## Scope

Owner-approved single PR with incremental reviewable candidates. Preserve Firebase UID identity, existing provider linking, project authorization, current mutation endpoints, revision checks, recent-login requirements, audit events and private routes. No automatic permission changes, account merge or deletion. No paid infrastructure or new collection in Candidate 1.

## Candidate 1: settings shell and account directory

- One settings navigation, split into Personal and Administration, with responsive wrapping on narrow screens. Existing URLs and accessibility navigation name stay compatible.
- Bounded directory of up to 200 identity records plus the implicit Owner when applicable. Auth reads use groups of at most 100; profile fields use masked batch reads of at most 50. Missing Auth accounts are reported, not silently counted as present. The directory does not query any project grants.
- Search and filters cover the loaded batch (name, primary and provider email, nickname, UID and provider), not merely the displayed 25 accounts. If the batch limit is exceeded, the interface explicitly marks partial coverage and retains an explicit continuation. No claims of a globally indexed search beyond that bound. Test-email classification is a reversible filter on the reserved `.test` domain, never an authorization or account deletion signal.
- Display initials, account status and provider labels in the directory. Expanded login methods are grouped only by exact Firebase UID; OAuth approval is determined by existing stored subject bindings. Unapproved methods are identified and cannot change admission. Different UIDs remain distinct even if emails match.
- Native modal side sheet with lazy private detail reads. The Owner-only read-only POST uses existing revocation-checked sessions, exact origin, bounded JSON, UID validation, and no-store responses. It does not perform any writes; the selected UID stays out of the URL. No provider subjects, tokens, raw grants, uploaded photo data or arbitrary profile fields are serialized. Existing mutation endpoints are unchanged.
- The role display is a stored, unexpired project grant, not a complete effective authorization decision. Owner's implicit Admin cannot be edited. Disabled or non-active identities cannot edit grants. Workforce and SamePlace show their additional authorization caveats. Role and nickname forms retain the existing contracts. UID is collapsed by default. No background polling, cross-request cache or automatic refresh.
- Existing grant save still uses a single transaction per project with revision protection and audit; no-op saves are disabled. The detail response is a snapshot; subsequent authorization is always checked server-side. Expiry displayed after a write is a best-effort local representation of the existing retention rule; reopening loads the authoritative record.

## Remaining checkpoints (same PR)

1. Projects and compact read-only Matrix views, explicit bounded reads and effective role interpretation by project.
2. Organizational groups and tags; duplicate detection as advisory only, never merge or inherit permissions.
3. Reviewed multi-user changes and temporary grants; fail-closed account lifecycle actions, per-operation confirmation, conflict handling and audit history.
4. Full isolated-emulator authorization and concurrency acceptance, accessibility/desktop/mobile acceptance, documented operational limits and final CI.

Candidate 1 does not implement new account lifecycle operations, bulk grant changes, account grouping or audit UI. Do not mark those as complete. No production data or deployment is changed by installing this candidate.
