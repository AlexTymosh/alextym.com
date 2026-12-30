from dataclasses import dataclass, replace
from types import SimpleNamespace

import pytest
from prometheus_client.parser import text_string_to_metric_families
from sameplace.rooms.music_metrics import MusicMetrics


@dataclass(frozen=True)
class State:
    personal: object = None
    radio: str | None = None
    readiness: str = "idle"
    epoch: str = "private-epoch"
    anchor: float = 100
    deadline: float | None = None
    recovery: bool = False


def sample(metrics, name, **labels):
    return next(
        (
            s.value
            for family in text_string_to_metric_families(metrics.payload().decode())
            for s in family.samples
            if s.name == "sameplace_music_" + name and s.labels == labels
        ),
        None,
    )


class Rejection(Exception):
    def __init__(self, status, code):
        self.status = status
        self.code = code


def test_api_outcomes_and_bounded_labels():
    clock = iter([0, 0.25] * 8)
    m = MusicMetrics(lambda: next(clock))
    with m.request(SimpleNamespace(op="command", action="play")):
        pass
    for status, code, result in (
        (409, "MUSIC_CONFLICT", "conflict"),
        (403, "private-code", "denied"),
        (429, "private-code", "limited"),
        (404, "private-code", "unavailable"),
        (422, "private-code", "invalid"),
        (500, "private-code", "error"),
    ):
        with pytest.raises(Rejection), m.request(SimpleNamespace(op="event", action="ready")):
            raise Rejection(status, code)
        assert sample(m, "api_requests_total", operation="event_ready", outcome=result) == 1
    with m.request(SimpleNamespace(op="private-room-id")):
        pass
    assert sample(m, "api_requests_total", operation="other", outcome="ok") == 1
    assert sample(m, "api_duration_seconds_count", operation="play") == 1
    assert sample(m, "api_duration_seconds_sum", operation="play") == 0.25
    assert b"private" not in m.payload()


def test_ready_requires_same_epoch_and_preparing_personal():
    m = MusicMetrics()
    empty = State()
    prep = replace(empty, personal="private-track", readiness="preparing")
    ready = replace(prep, readiness="ready")
    m.transition(empty, prep, 100)
    m.transition(prep, ready, 102)
    m.transition(ready, ready, 103)
    m.transition(prep, replace(ready, epoch="other"), 104)
    assert sample(m, "ready_seconds_count", phase="initial") == 1
    assert sample(m, "ready_seconds_sum", phase="initial") == 2
    assert sample(m, "source_changes_total", previous="none", current="personal") == 1
    assert b"private" not in m.payload()


@pytest.mark.parametrize("result", ["restored", "fallback", "cancelled"])
def test_recovery_duration_and_outcome(result):
    m = MusicMetrics()
    ready = State(personal="private-track", readiness="ready")
    waiting = replace(ready, readiness="recovering", deadline=130, recovery=True)
    prep = replace(waiting, readiness="preparing", anchor=105)
    m.transition(ready, waiting, 100)
    m.transition(waiting, prep, 105)
    if result == "restored":
        m.transition(prep, replace(ready, epoch=prep.epoch), 107)
        assert sample(m, "ready_seconds_sum", phase="recovery") == 2
    elif result == "fallback":
        m.transition(prep, State(radio="private-station"), 130, "deadline")
        assert sample(m, "fallback_total", reason="deadline", result="radio") == 1
    else:
        m.transition(prep, State(), 107)
    assert sample(m, "recovery_total", outcome="started") == 1
    assert sample(m, "recovery_total", outcome=result) == 1
    assert sample(m, "recovery_seconds_sum", outcome=result) == (30 if result == "fallback" else 7)
    assert b"private" not in m.payload()


def test_fallback_without_approved_station_and_histogram_buckets():
    m = MusicMetrics()
    m.transition(State(personal="private", readiness="ready"), State(), 1, "explicit_loss")
    assert sample(m, "fallback_total", reason="explicit_loss", result="stopped") == 1
    times = iter([0, 2])
    m.clock = lambda: next(times)
    with m.request(SimpleNamespace(op="view")):
        pass
    assert sample(m, "api_duration_seconds_bucket", operation="view", le="1") == 0
    assert sample(m, "api_duration_seconds_bucket", operation="view", le="2") == 1
    assert sample(m, "api_duration_seconds_bucket", operation="view", le="+Inf") == 1
