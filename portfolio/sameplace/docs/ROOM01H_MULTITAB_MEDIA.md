# ROOM01H — multi-tab media ownership and cleanup

Base: `adb338ecdf62db7efe9efa0f1dfc1c3b15bcf55a` (PR #394, green CI). Product authority: [Room & Activity Lifecycle v2.0](SAMEPLACE_ROOM_ACTIVITY_LIFECYCLE_SPECIFICATION.ru.md), R13. No change to the approved specification or two-tab presence policy.

## Behavior

- One media endpoint per authenticated account per meeting remains authoritative. Two live tabs share one account location and membership generation; only the admitted media connection may publish tracks or exchange SDP/ICE. The non-publishing tab may still issue a current, authorized navigation command. There is no new takeover policy.
- When the media endpoint disconnects, reconcile the pair table and pending signaling queues under Hub.lock, then notify the existing process-local meeting wakeup bus. The roster need not change for the remaining sockets to see the updated media state.
- When a connection lease expires or is removed while another tab preserves account presence, reconcile media synchronously. Notify the meeting only if an endpoint was actually removed. A passive tab closing does not reset the active endpoint or rotate its peer pairs. Quality/presence changes continue through the existing `_touch` path.
- The media-only cleanup path does not advance the room snapshot sequence, add Firestore writes/listeners, create a socket or poll. Existing WebSocket loops still use the authorized snapshot revision, and the periodic fallback remains intact. Wakeup is not a client delivery or latency guarantee.
- The existing membership fence rejects competing guarded commands from the same old location after the first actual move, including A-B-A. Legacy unfenced calls and cross-tab persisted recovery hints are not fully reconciled by this patch.

## Tests and gates

Six new backend regression cases (including the two parameterized lease-removal paths) exercise simultaneous media join, competing guarded navigation, old signaling/queued frame removal, media-only wakeup, passive tab closure and lease expiry. They use the existing real Hub and MediaState fixture and are discovered by existing pytest. The early local test stage now includes the actual media and room SDK fixtures, not only standalone models, to catch integration fixture drift before browser tests. Generated SDK verification remains enabled. No schema changes.

This checkpoint does not prove R13 end-to-end or R14 RTP cutover. Actual multi-browser media capture, recovery across tabs, loss/reorder, TURN and hosted acceptance remain release gates. No end-to-end latency target is asserted. Full checkout CI and the Windows runner must be executed by the integrator.
