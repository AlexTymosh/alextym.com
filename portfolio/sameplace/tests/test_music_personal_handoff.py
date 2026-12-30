"""Bounded personal handoff intent tests; no hosted media or storage."""

from dataclasses import dataclass, replace
from types import SimpleNamespace as NS

import pytest

from sameplace.decor.music_handoff_personal import (
    activate_personal,
    bind_personal,
    cancel_personal,
    capture_personal,
    intent_current,
    maintain_personal,
    pending,
)
from sameplace.decor.music_playback import PlaybackError


@dataclass(frozen=True)
class State:
    epoch: str = "reservation"
    personal: object = None
    radio: str | None = "reserve"
    last_radio: str | None = "reserve"
    desired: str = "stopped"
    readiness: str = "idle"
    position_ms: int = 0
    cursor: int = 0
    order: tuple = ()
    shuffle: bool = False
    queue_entry: str | None = None
    queue_order: tuple = ()
    queue_owner: str | None = None
    queue_next: str | None = None
    deadline: float | None = None


class Player:
    location = ("meeting", "target")

    def __init__(self, scope, collection):
        self.state = State()
        self.scope = scope
        self.collection = collection
        self.legacy_channel = {}
        self.denied = set()
        self.commits = 0
        self.sources = {"reserve": {"available": True, "mode": "live_radio"}}
        self.error = False

    def registry(self):
        return self.sources

    def _commit(self, value, **kwargs):
        self.state = value
        self.commits += 1

    def _radio_fallback(self, state):
        radio = "reserve" if self.sources else None
        return replace(
            state,
            epoch="fallback",
            radio=radio,
            personal=None,
            desired=state.desired if radio else "stopped",
        )

    def _resolve(self, scope, publisher, generation, playlist):
        assert scope == self.scope and publisher == scope.publisher_id
        assert generation == "fresh" and playlist is None
        if self.error:
            raise PlaybackError(409, "SOURCE_UNAVAILABLE")
        return self.collection

    def _order(self, collection, cursor, shuffle, seed):
        return tuple(range(len(collection.entries)))

    def _restart(self, state, desired, position, *, deadline):
        return replace(
            state,
            epoch="new",
            desired=desired,
            position_ms=position,
            readiness="preparing" if desired == "playing" else "idle",
            deadline=deadline if desired == "playing" else None,
        )

    def _position(self, state):
        return state.position_ms


@pytest.fixture
def w():
    scope = NS(
        location=("meeting", "target"),
        location_id="target",
        publisher_id="owner",
        membership_id="new-membership",
    )
    collection = NS(scope=scope, entries=(("other", 12000), ("track", 60000)))
    player = Player(scope, collection)
    source = Player(scope, collection)
    source.state = replace(
        source.state,
        personal=NS(scope=scope, entries=(("track", 60000),)),
        desired="playing",
        position_ms=15000,
        radio=None,
    )
    intent = replace(capture_personal(source, 100), membership_id=scope.membership_id)
    owner = NS(connections={"fresh-connection": 200})
    meeting = NS(
        id="meeting",
        local_chat=NS(
            memberships={"owner-uid": ("target", scope.membership_id)},
            channels={"target": object()},
        ),
        local_radio=NS(channels={"target": player.legacy_channel}),
    )
    life = NS(
        hub=NS(clock=lambda: 100),
        consents={},
        _person=lambda meeting, pid: ("owner-uid", owner) if pid == "owner" else (None, None),
        authorize=lambda proof, publishing: True,
        catalogue=NS(queue_tracks=lambda proof: ("fresh", [])),
    )
    bind_personal(player, intent)
    return NS(
        scope=scope,
        collection=collection,
        source=source,
        player=player,
        intent=intent,
        life=life,
        meeting=meeting,
        owner=owner,
    )


def activate(w, scope=None):
    return activate_personal(w.life, w.meeting, w.player, scope or w.scope)


@pytest.mark.parametrize("desired", ["playing", "paused"])
def test_owner_republishes_exact_track_and_position(w, desired):
    bind_personal(w.player, replace(w.intent, desired=desired))
    assert w.player.state.personal is None and w.player.state.desired == "stopped"
    assert activate(w)
    assert w.player.state.personal is w.collection
    assert w.player.state.cursor == 1
    assert w.player.state.position_ms == 15000
    assert w.player.state.desired == desired
    assert w.player.state.readiness == ("preparing" if desired == "playing" else "idle")
    assert w.player.state.queue_entry is None
    assert w.player.state.epoch == "new"
    assert pending(w.player) is None
    assert not activate(w)  # duplicate commit/view
    assert w.player.commits == 1


@pytest.mark.parametrize(
    "case", ["guest", "stale-membership", "other-location", "no-consent", "no-catalogue"]
)
def test_wrong_or_incomplete_publication_cannot_activate(w, case):
    scope = NS(**vars(w.scope))
    if case == "guest":
        scope.publisher_id = "guest"
    elif case == "stale-membership":
        scope.membership_id = "old"
    elif case == "other-location":
        scope.location = ("meeting", "elsewhere")
    elif case == "no-consent":
        w.life.authorize = lambda proof, publishing: False
    else:
        w.life.catalogue.queue_tracks = lambda scope: None
    assert not activate(w, scope)
    assert pending(w.player) is not None
    assert w.player.state.personal is None
    assert w.player.commits == 0


@pytest.mark.parametrize(
    "case", ["missing-track", "changed-duration", "wrong-scope", "resolve-error"]
)
def test_changed_or_unavailable_track_falls_back(w, case):
    if case == "missing-track":
        w.collection.entries = (("other", 12000),)
    elif case == "changed-duration":
        w.collection.entries = (("track", 61000),)
    elif case == "wrong-scope":
        w.collection.scope = NS()
    else:
        w.player.error = True
    assert activate(w)
    assert w.player.state.personal is None and w.player.state.radio == "reserve"
    assert pending(w.player) is None


@pytest.mark.parametrize(
    "case", ["expired", "left", "rotated", "withdrawn", "denied", "connection-expired"]
)
def test_pending_intent_expires_or_is_revoked(w, case):
    if case == "expired":
        w.life.hub.clock = lambda: 130
    elif case == "left":
        del w.meeting.local_chat.memberships["owner-uid"]
    elif case == "rotated":
        w.meeting.local_chat.memberships["owner-uid"] = ("target", "different")
    elif case == "withdrawn":
        w.life.consents[("meeting", "owner")] = NS(scope=w.scope, allowed=False)
    elif case == "denied":
        w.player.denied.add("owner")
    else:
        w.owner.connections = {"fresh-connection": 100}
    assert maintain_personal(w.life, w.meeting, w.player)
    assert pending(w.player) is None
    assert w.player.state.personal is None and w.player.state.radio == "reserve"
    assert not activate(w)


@pytest.mark.parametrize("desired", ["playing", "paused", "stopped"])
def test_newer_explicit_playback_epoch_wins(w, desired):
    w.player.state = replace(w.player.state, epoch="manual", desired=desired, radio="manual-radio")
    before = w.player.state
    assert not activate(w)
    assert pending(w.player) is None
    assert w.player.state is before
    assert w.player.commits == 0


@pytest.mark.parametrize("case", ["channel-removed", "channel-replaced"])
def test_channel_lifetime_invalidates_reservation_without_mutating_new_state(w, case):
    if case == "channel-removed":
        del w.meeting.local_chat.channels["target"]
    else:
        w.meeting.local_radio.channels["target"] = {}
    before = w.player.state
    assert not activate(w)
    assert pending(w.player) is None and w.player.state is before


def test_paused_failure_stays_paused(w):
    bind_personal(w.player, replace(w.intent, desired="paused"))
    assert cancel_personal(w.player, fallback=True)
    assert w.player.state.desired == "paused"
    assert w.player.state.radio == "reserve"


def test_no_reserve_stays_silent(w):
    w.player.sources.clear()
    assert cancel_personal(w.player, fallback=True)
    assert w.player.state.radio is None and w.player.state.desired == "stopped"


def test_previous_consent_cannot_authorize_new_scope(w):
    old = NS(location_id="source", membership_id="old")
    w.life.consents[("meeting", "owner")] = NS(scope=old, allowed=True)
    assert intent_current(w.intent, w.life, w.meeting, "target")
    w.life.authorize = lambda proof, publishing: False
    assert not activate(w)
