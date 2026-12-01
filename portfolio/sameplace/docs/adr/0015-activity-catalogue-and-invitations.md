# ADR 0015 — Persistent activity policy and addressed consent

Status: accepted design; implementation candidate pending acceptance. Date: 2026-11-30.

Separate trusted static registration from publication, room activation, entitlement and session lifecycle. Persist bounded catalogue metadata in the existing server transaction store. Inherit global items at read time rather than migrating all rooms. Scope USER grants to rooms currently owned by the holder. Preserve saved records when new activation is disabled; require valid entitlement and membership for access. Do not introduce payment or executable database plugins.

Extend the existing meeting-local lobby with addressed consent, observer intent and revision checks, then promote via the existing host. Require final roster readiness. Preserve the room-level media controller and temporarily narrow its pair scope for a breakout. Reject direct creation/configuration bypasses in production. Keep legacy Preferans immutable. Default free global registration is available only inside already authorized SamePlace rooms. No new service or public activation. This replaces the temporary SP07 environment allowlist. See SP07_1_CATALOGUE.md.
