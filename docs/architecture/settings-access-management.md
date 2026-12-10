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

## Candidate 2: project overview and matrix

- Users remains the default; Projects and Matrix are explicitly loaded read-only snapshots. Filters apply to the current directory batch, not only its first 25 visible rows. The role/state filter in Matrix matches any displayed project.
- A single-project load requests only that project's grants; Matrix requests all registered projects. Requests accept up to 201 unique UIDs and at most 1,000 UID/project pairs, with an explicit read estimate. The existing four-project directory therefore reads at most 804 grant documents before any Owner skip; batch reads reduce requests, not billed document reads. The Owner's implicit grant requires no grant document read.
- A private no-store POST requires an admitted pinned-Owner session, exact origin, bounded JSON and registered project IDs. It never writes, never evaluates another user's actual session and never returns raw grant documents. The projection distinguishes missing, revoked, expired, invalid and implicit Owner grants. A failed or incomplete read is not represented as No Access.
- Account status and grant eligibility are displayed separately. Workforce needs Admin or Owner. SamePlace requires independent room/activity checks; all feature flags, session/provider admission, operation-specific permissions and backend checks still apply. Matrix is an assessment of snapshots, not proof of effective runtime authorization.
- Matrix is compact and horizontally scrollable within its own region when necessary, with a sticky account column. Both views open the existing side sheet for authoritative fresh detail reads and existing audited per-project edits. Closing that sheet invalidates the current overview; explicit reload is required because even a lost write response may have committed.
- No new data collections, authorization policies, write endpoints, infrastructure or recurring polling. Snapshot reads can still consume significant Firestore quota on large directories; load the single project when possible.

Candidate 2 leaves organizational groups, duplicate detection, mass operations, expiry mutations, account lifecycle controls, and audit UI for subsequent candidates. Full CI and isolated-emulator UI acceptance remain required.

## Candidate 3: account organization and advisory duplicate detection

- Groups and tags are Owner-maintained per-account labels, not authorization groups. A group is created when first assigned; it disappears from the loaded directory choices when no loaded account carries it. Empty named groups and group-level grants are intentionally not introduced. A single account may belong to multiple groups. Labels are case-insensitive for filtering; the entered display spelling is retained. Group and tag filters work in Users, Projects and Matrix.
- `portfolio_lab_profiles/{uid}.directory_organization` is an optional versioned administrative field. Missing data means no labels. Invalid stored metadata is not overwritten. The masked profile reads include this field, so loading/searching the directory adds no document reads. The ordinary self-profile write explicitly preserves the existing server-read field; clients cannot set it through `/auth/profile`. The older profile writer predating this candidate would not preserve it, so a code rollback requires consideration of metadata retention. No migration or prepopulation is required.
- Owner-only same-origin mutation with recent login, strictly bounded JSON, UID and label validation, identity record match (except implicit Owner), optimistic revision, no-op detection and atomic metadata/audit write. Disabled and invited identities can be organized without altering admission. Audit collection `portfolio_lab_directory_events` records only UID, actor, old/new labels, revision and timestamp; it does not contain emails or provider tokens. Existing deny-all Firestore client rules cover the field and collection. Organization metadata is not serialized by the self-service profile endpoint or used for grants.
- Exact case-insensitive email overlap (including linked provider email) across different UIDs is a possible duplicate, never proof that two identities belong to one person. Duplicate hints and filter cover only the loaded directory batch. Same-UID provider links are not duplicates. No fuzzy matching, provider linking, account merge or permission changes.
- Candidate 3 retains all existing access endpoints and protected legacy files. Independent audit UI, bulk operations, expiry changes and lifecycle actions are later work. Local mock tests do not replace isolated emulator and browser acceptance.
