"""Pure transition fences and bounded telemetry, independent of the provider."""

from types import SimpleNamespace as NS

import pytest
from prometheus_client.parser import text_string_to_metric_families
from sameplace.rooms.transition_metrics import TransitionMetrics
from sameplace.social.transition_fence import (
    MAX_RECEIPTS,
    TransitionLedger,
    classify_location,
    digest,
)


def proof(**kwargs):
    return NS(
        **(
            {
                "request_id": "request",
                "meeting_id": "meeting",
                "connection_id": "conn",
                "membership_id": "generation",
                "location_id": "lounge",
            }
            | kwargs
        )
    )


def inspect(ledger, command=None, **kwargs):
    fields = {
        "meeting_id": "meeting",
        "connections": {"conn": 1},
        "membership": ("lounge", "generation"),
        "fingerprint": "digest",
    } | kwargs
    return ledger.inspect(command or proof(), **fields)


def test_new_and_replay_after_move():
    ledger = TransitionLedger()
    assert inspect(ledger) == "new"
    ledger.commit("request", "digest")
    assert inspect(ledger, membership=("activity", "other")) == "replayed"
    assert inspect(ledger, membership=("lounge", "different")) == "replayed"


def test_stale_a_b_a_with_new_request():
    ledger = TransitionLedger()
    assert inspect(ledger, membership=("gossip", "other")) == "stale"
    assert inspect(ledger, membership=("lounge", "different")) == "stale"
    assert inspect(ledger, membership=None) == "stale"


def test_replay_never_crosses_meeting_or_connection():
    ledger = TransitionLedger()
    ledger.commit("request", "digest")
    assert inspect(ledger, meeting_id="new") == "revoked"
    assert inspect(ledger, connections={}) == "revoked"
    assert inspect(ledger, connections={"second": 1}) == "revoked"


def test_same_id_changed_payload_is_conflict():
    ledger = TransitionLedger()
    ledger.commit("request", "digest")
    assert inspect(ledger, fingerprint="modified") == "conflict"
    assert digest("activity", "join", "{}") != digest("social", "join", "{}")
    assert digest("activity", "join", "{}") != digest("activity", "leave", "{}")


def test_ledger_is_bounded_and_eviction_does_not_revive_old_source():
    ledger = TransitionLedger()
    ledger.commit("request", "digest")
    for i in range(MAX_RECEIPTS):
        ledger.commit(str(i), "other")
    assert len(ledger.receipts) == MAX_RECEIPTS
    assert inspect(ledger, membership=("lounge", "different")) == "stale"


def test_metrics_labels_are_bounded_and_export_valid_prometheus():
    metrics = TransitionMetrics()
    metrics.move("lounge", classify_location("private-child-id"))
    metrics.move("private-child-id", "lounge")
    metrics.guard("activity", "stale")
    metrics.guard("private-user-id", "private-code")
    with metrics.measure("activity", "join"):
        pass
    with pytest.raises(RuntimeError), metrics.measure("social", "move"):
        raise RuntimeError("private-exception")
    with metrics.measure("private-user-id", "private-action"):
        pass
    raw = metrics.payload().decode()
    assert "private-" not in raw
    assert 'sameplace_transition_committed_total{source="lounge",target="activity"} 1' in raw
    assert 'sameplace_transition_guard_total{family="activity",outcome="stale"} 1' in raw
    assert (
        'sameplace_transition_command_total{family="social",action="move",outcome="error"} 1' in raw
    )
    families = list(text_string_to_metric_families(raw))
    histogram = next(
        f for f in families if f.name == "sameplace_transition_command_duration_seconds"
    )
    for family, action in [("activity", "join"), ("social", "move")]:
        samples = [
            s
            for s in histogram.samples
            if s.labels.get("family") == family and s.labels.get("action") == action
        ]
        counts = [s.value for s in samples if s.name.endswith("_bucket")]
        assert counts == sorted(counts) and counts[-1] == 1


def test_rejected_command_is_not_counted_as_success():
    class Denied(Exception):
        status = 409

    metrics = TransitionMetrics()
    with pytest.raises(Denied), metrics.measure("social", "answer"):
        raise Denied()
    assert metrics.commands["social", "answer", "rejected"] == 1
    assert not metrics.commands["social", "answer", "ok"]
