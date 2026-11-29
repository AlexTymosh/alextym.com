# ADR 0014 — bounded room experience and independent place access

Status: proposed implementation candidate, acceptance pending.

Context: SP05.8 extends the room and social experience while keeping the private pilot, existing game independence, bounded free infrastructure and the frozen legacy Preferans. The latest requirement rejects indefinite chat storage. External mail and AI are distinct potentially billable side effects, not game or media features.

Decision: preserve existing chat retention. Add isolated host provider adapters with separate default-off flags, fixed server-side recipient, bounded input/output and durable UTC-day transactional reservations. Never attach room history to a question. Reuse consent-bound direct invitations for circle selection. Add durable place nodes with independent explicit membership, immutable parents and bounded feeds; no inheritance of room access. Use the existing single-worker admission epoch and a per-room guard for capacity changes. Keep the book ephemeral and read-only for spectators. Use local resource-saving hysteresis and never automatically expose raw camera. Keep custom background blobs in local IndexedDB only; do not allocate shared storage implicitly.

Consequences: quota is a call bound rather than a monetary guarantee. Place owners can explicitly grant contact membership; recipients do not gain access to child nodes or rooms. Room admission still depends on current verified identity, membership and existing capacity. Local backgrounds cannot synchronize between users. Realistic scene assets, shared media, richer place management and real provider/network acceptance remain open. See SP05_8_CONTINUATION.md. No changes to legacy Preferans or production configuration.
