"""Offline quota reference contract; no network, Firebase or provider credentials."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from threading import Barrier
from uuid import uuid4

import pytest

from app.platform_storage.domain import MAX_OBJECT_BYTES, Conflict, Disabled, Invalid, Purpose
from app.platform_storage.quota import (
    GLOBAL,
    INTERNAL_CEILINGS,
    MAX_COUNTER,
    REQUIRED_WINDOWS,
    AdmissionRequest,
    BudgetKey,
    BudgetLimit,
    DownstreamCost,
    MemoryQuotaLedger,
    Metric,
    Operation,
    QuotaExceeded,
    QuotaPolicy,
    RequestCost,
    RequestScope,
    ReservationState,
    Scope,
    ScopeKind,
    VerifiedPeriod,
    Window,
    plan_charges,
)

SCOPE = RequestScope("sameplace", "user-1", Purpose.GALLERY)
OTHER = RequestScope("sameplace", "user-2", Purpose.GALLERY)
FLEET = RequestScope("fleet_hub", "user-1", Purpose.DOCUMENT)


def key(metric, window=None, scope=GLOBAL):
    return BudgetKey(scope, metric, window or REQUIRED_WINDOWS[metric][0])


def policy(*, overrides=None, scopes=(SCOPE, OTHER, FLEET), **kwargs):
    all_scopes = {scope for request_scope in scopes for scope in request_scope.scopes()}
    limits = tuple(
        BudgetLimit(
            key(metric, window, scope),
            (overrides or {}).get(key(metric, window, scope), ceiling),
        )
        for scope in sorted(all_scopes, key=lambda s: (s.kind.value, s.identity))
        for (metric, window), ceiling in INTERNAL_CEILINGS.items()
    )
    return QuotaPolicy(
        generation=1,
        billing=VerifiedPeriod("billing-fixture", 0, 100_000),
        daily=VerifiedPeriod("day-fixture", 0, 50_000),
        verified_until_ms=40_000,
        limits=limits,
        **{"enabled": True, **kwargs},
    )


def request(operation=Operation.GET, *, scope=SCOPE, size=100, maintenance=False):
    object_bytes = size if operation in (Operation.PUT, Operation.GET) else 0
    return AdmissionRequest(
        uuid4(),
        scope,
        RequestCost(
            operation,
            object_bytes,
            DownstreamCost(
                render_bytes=object_bytes + 10,
                vercel_bytes=object_bytes + 10 if operation == Operation.GET else 10,
                firestore_reads=1,
                firestore_writes=1,
            ),
            maintenance=maintenance or operation in (Operation.LIST, Operation.DELETE),
        ),
        "a" * 64,
    )


def ledger(*, quota_policy=None, clock=None, **kwargs):
    return MemoryQuotaLedger(quota_policy or policy(), clock or (lambda: 100), **kwargs)


@pytest.mark.parametrize(
    ("metric", "window", "internal", "expected"),
    [
        (Metric.STORAGE, Window.PHYSICAL, 7_000_000_000, 6_300_000_000),
        (Metric.CLASS_A, Window.BILLING, 700_000, 630_000),
        (Metric.CLASS_B, Window.BILLING, 7_000_000, 6_300_000),
        (Metric.CLASS_B, Window.DAILY, 11, 9),
        (Metric.CLASS_B, Window.DAILY, 1, 0),
        (Metric.CLASS_B, Window.DAILY, 0, 0),
    ],
)
def test_integer_hard_stop(metric, window, internal, expected):
    assert BudgetLimit(key(metric, window), internal).hard_stop == expected


@pytest.mark.parametrize("value", [-1, True, 1.5, MAX_COUNTER + 1, 700_001])
def test_reject_invalid_or_elevated_limit(value):
    with pytest.raises(Invalid):
        BudgetLimit(key(Metric.CLASS_A, Window.BILLING), value)


def test_policy_rejects_missing_duplicate_global_rule():
    original = policy()
    with pytest.raises(Invalid):
        replace(original, limits=tuple(x for x in original.limits if x.key != key(Metric.STORAGE)))
    with pytest.raises(Invalid):
        replace(original, limits=(*original.limits, original.limits[0]))


def test_hard_stop_equality_and_one_over_are_atomic():
    target = key(Metric.STORAGE)
    store = ledger(quota_policy=policy(overrides={target: 1000}))
    first = request(Operation.PUT, size=900)
    store.reserve(first)
    assert store.usage()[target] == 900
    before = store.usage()
    with pytest.raises(QuotaExceeded):
        store.reserve(request(Operation.PUT, size=1))
    assert store.usage() == before
    # Storage exhaustion must not block independently budgeted GET/DELETE.
    store.claim(store.reserve(request()).request.request_id)
    store.claim(store.reserve(request(Operation.DELETE)).request.request_id)
    assert store.usage()[target] == 900


@pytest.mark.parametrize(
    "kind", [ScopeKind.GLOBAL, ScopeKind.PROJECT, ScopeKind.USER, ScopeKind.PURPOSE]
)
def test_each_scope_is_enforced(kind):
    scope = next(s for s in SCOPE.scopes() if s.kind == kind)
    target = key(Metric.CLASS_B, Window.DAILY, scope)
    store = ledger(quota_policy=policy(overrides={target: 2}))
    store.reserve(request())
    before = store.usage()
    with pytest.raises(QuotaExceeded):
        store.reserve(request())
    assert store.usage() == before


@pytest.mark.parametrize(
    ("metric", "window"),
    [
        (Metric.RENDER_BYTES, Window.BILLING),
        (Metric.VERCEL_BYTES, Window.DAILY),
        (Metric.GATEWAY_BYTES, Window.DAILY),
        (Metric.FIRESTORE_READS, Window.DAILY),
        (Metric.FIRESTORE_WRITES, Window.DAILY),
    ],
)
def test_downstream_constraint_denies_entire_operation(metric, window):
    store = ledger(quota_policy=policy(overrides={key(metric, window): 0}))
    with pytest.raises(QuotaExceeded):
        store.reserve(request())
    assert all(used == 0 for used in store.usage().values())


def test_user_and_project_budgets_independent_but_shared_global():
    project = Scope(ScopeKind.PROJECT, "sameplace")
    target = key(Metric.CLASS_B, Window.DAILY, project)
    store = ledger(quota_policy=policy(overrides={target: 3}))
    store.reserve(request())
    store.reserve(request(scope=OTHER))
    with pytest.raises(QuotaExceeded):
        store.reserve(request(scope=OTHER))
    store.reserve(request(scope=FLEET))
    assert store.usage()[target] == 2
    assert store.usage()[key(Metric.CLASS_B, Window.DAILY)] == 3
    assert store.usage()[key(Metric.CLASS_B, Window.DAILY, Scope(ScopeKind.USER, "user-1"))] == 2


def test_missing_scope_or_window_denies_admission():
    original = policy()
    missing = key(Metric.CLASS_B, Window.BILLING, Scope(ScopeKind.USER, "user-1"))
    store = ledger(
        quota_policy=replace(
            original, limits=tuple(rule for rule in original.limits if rule.key != missing)
        )
    )
    with pytest.raises(Disabled):
        store.reserve(request())
    assert not any(store.usage().values())
    with pytest.raises(Disabled):
        ledger().reserve(request(scope=RequestScope("sameplace", "unknown", Purpose.GALLERY)))


@pytest.mark.parametrize(
    ("operation", "class_a", "class_b", "storage", "maintenance"),
    [
        (Operation.PUT, 1, 0, 100, 0),
        (Operation.GET, 0, 1, 0, 0),
        (Operation.HEAD, 0, 1, 0, 0),
        (Operation.LIST, 1, 0, 0, 1),
        (Operation.DELETE, 0, 0, 0, 1),
    ],
)
def test_conservative_operation_costs(operation, class_a, class_b, storage, maintenance):
    cost = request(operation).cost.amounts()
    assert cost[Metric.CLASS_A] == class_a
    assert cost[Metric.CLASS_B] == class_b
    assert cost[Metric.STORAGE] == storage
    assert cost[Metric.MAINTENANCE] == maintenance
    assert cost[Metric.GATEWAY_BYTES] == cost[Metric.RENDER_BYTES] + cost[Metric.VERCEL_BYTES]


def test_get_requires_transfer_bound_and_known_size():
    downstream = DownstreamCost(100, 100, 1, 1)
    for size in (0, MAX_OBJECT_BYTES + 1, True):
        with pytest.raises(Invalid):
            RequestCost(Operation.GET, size, downstream)
    with pytest.raises(Invalid):
        RequestCost(Operation.GET, 101, downstream)
    with pytest.raises(Invalid):
        RequestCost(Operation.GET, 100, DownstreamCost(100, 99, 1, 1))
    with pytest.raises(Invalid):
        RequestCost(Operation.DELETE, 0, downstream)
    with pytest.raises(Invalid):
        DownstreamCost(1, 1, 0, 1)
    with pytest.raises(Invalid):
        DownstreamCost(MAX_COUNTER, 1, 1, 1)


def test_class_exhaustion_does_not_allow_bypass_but_delete_still_budgeted():
    store = ledger(
        quota_policy=policy(
            overrides={
                key(Metric.CLASS_A, Window.BILLING): 0,
                key(Metric.CLASS_B, Window.BILLING): 0,
                key(Metric.MAINTENANCE): 2,
            }
        )
    )
    for operation in (Operation.PUT, Operation.GET, Operation.HEAD, Operation.LIST):
        with pytest.raises(QuotaExceeded):
            store.reserve(request(operation))
    store.reserve(request(Operation.DELETE))
    with pytest.raises(QuotaExceeded):
        store.reserve(request(Operation.DELETE))


def test_idempotency_replay_never_recharges_and_claim_once():
    store = ledger()
    req = request()
    reserved = store.reserve(req)
    before = store.usage()
    assert store.reserve(req) == reserved
    with pytest.raises(Conflict):
        store.reserve(replace(req, fingerprint="b" * 64))
    claimed = store.claim(req.request_id)
    assert claimed.state == ReservationState.CLAIMED
    assert store.reserve(req) == claimed
    with pytest.raises(Conflict):
        store.claim(req.request_id)
    assert store.usage() == before


@pytest.mark.parametrize("uncertain", [False, True])
def test_finished_and_uncertain_attempts_are_never_refunded(uncertain):
    store = ledger()
    req = request(Operation.PUT)
    store.reserve(req)
    store.claim(req.request_id)
    before = store.usage()
    result = store.finish(req.request_id, uncertain=uncertain)
    assert result.state == (ReservationState.UNCERTAIN if uncertain else ReservationState.FINISHED)
    assert store.finish(req.request_id, uncertain=uncertain) == result
    with pytest.raises(Conflict):
        store.finish(req.request_id, uncertain=not uncertain)
    with pytest.raises(Conflict):
        store.claim(req.request_id)
    assert store.usage() == before


def test_abandon_expired_and_stopped_reservations_remain_charged():
    now = [100]
    store = ledger(clock=lambda: now[0])
    req = request(Operation.PUT)
    reservation = store.reserve(req)
    before = store.usage()
    now[0] = reservation.expires_at_ms
    with pytest.raises(Disabled):
        store.claim(req.request_id)
    assert store.abandon(req.request_id).state == ReservationState.ABANDONED
    assert store.reserve(req).state == ReservationState.ABANDONED
    assert store.usage() == before
    next_req = request()
    store.reserve(next_req)
    store.stop()
    with pytest.raises(Disabled):
        store.claim(next_req.request_id)
    with pytest.raises(Disabled):
        store.reserve(request())
    assert store.abandon(next_req.request_id).state == ReservationState.ABANDONED


@pytest.mark.parametrize("end", ["billing", "daily", "verification"])
def test_expired_verified_windows_freeze_without_reset(end):
    now = [100]
    base = policy()
    if end == "verification":
        base = replace(base, verified_until_ms=101)
    else:
        base = replace(base, **{end: VerifiedPeriod("ending", 0, 101)})
    store = ledger(quota_policy=base, clock=lambda: now[0])
    req = request()
    store.reserve(req)
    before = store.usage()
    now[0] = 101
    with pytest.raises(Disabled):
        store.claim(req.request_id)
    now[0] = 100
    with pytest.raises(Disabled):
        store.reserve(request())
    assert store.usage() == before


def test_default_disabled_clock_failure_and_reversal():
    with pytest.raises(Disabled):
        ledger(quota_policy=policy(enabled=False)).reserve(request())
    now = [100]
    store = ledger(clock=lambda: now[0])
    store.reserve(request())
    now[0] = 99
    with pytest.raises(Disabled):
        store.reserve(request())
    now[0] = 101
    with pytest.raises(Disabled):
        store.reserve(request())

    def unavailable():
        raise OSError("clock failure")

    with pytest.raises(Disabled):
        ledger(clock=unavailable).reserve(request())


def test_existing_usage_is_conservative_and_capacity_does_not_evict():
    target = key(Metric.STORAGE)
    store = ledger(initial_usage={target: 6_300_000_001}, max_reservations=1)
    with pytest.raises(QuotaExceeded):
        store.reserve(request(Operation.PUT))
    first = request()
    store.reserve(first)
    with pytest.raises(Disabled):
        store.reserve(request())
    assert store.reserve(first).request == first
    assert store.usage()[target] == 6_300_000_001


def test_parallel_reservations_cannot_overspend():
    target = key(Metric.CLASS_B, Window.BILLING)
    store = ledger(quota_policy=policy(overrides={target: 10}))
    barrier = Barrier(24)

    def reserve(_):
        barrier.wait(timeout=10)
        try:
            store.reserve(request())
            return True
        except QuotaExceeded:
            return False

    with ThreadPoolExecutor(max_workers=24) as pool:
        results = list(pool.map(reserve, range(24)))
    assert sum(results) == 9
    assert store.usage()[target] == 9
    assert store.usage()[key(Metric.FIRESTORE_WRITES)] == 9


def test_parallel_duplicate_request_and_claim_only_once():
    store = ledger()
    req = request()
    with ThreadPoolExecutor(max_workers=8) as pool:
        records = list(pool.map(lambda _: store.reserve(req), range(32)))
    assert all(record == records[0] for record in records)
    assert store.usage()[key(Metric.CLASS_B)] == 1

    def claim(_):
        try:
            store.claim(req.request_id)
            return True
        except Conflict:
            return False

    with ThreadPoolExecutor(max_workers=8) as pool:
        claims = list(pool.map(claim, range(32)))
    assert sum(claims) == 1


def test_pure_transaction_plan_requires_all_counters_and_never_mutates():
    limits = {limit.key: limit for limit in policy().limits}
    usage = dict.fromkeys(limits, 0)
    req = request()
    charges = plan_charges(req, limits, usage)
    assert charges and len(dict(charges)) == len(charges)
    assert all(value == 0 for value in usage.values())
    del usage[key(Metric.CLASS_B, Window.DAILY)]
    with pytest.raises(Disabled):
        plan_charges(req, limits, usage)
    usage[key(Metric.CLASS_B, Window.DAILY)] = -1
    with pytest.raises(Invalid):
        plan_charges(req, limits, usage)


def test_unbudgeted_render_overhead_is_invalid():
    with pytest.raises(Invalid):
        DownstreamCost(0, 0, 1, 1)
