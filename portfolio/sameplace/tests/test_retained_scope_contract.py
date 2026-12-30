"""Scope adapter regression: terminal social groups must never share media/leases."""

from threading import RLock
from types import SimpleNamespace as NS

from sameplace.activities.bridge import HubPresence
from sameplace.activities.social_locations import park
from sameplace.activities.spaces import channel, isolated, space_members
from sameplace.media.scope import project_media_scope
from sameplace.social.gossip import in_game, eligible


def location(identifier, activity, joined):
    return NS(
        id=identifier,
        activity_id=activity,
        joined=set(joined),
        invited=set(),
        declined=set(),
        busy=False,
        preparing_in_lounge=False,
        isolate=True,
        confirmed_departures=lambda: (),
    )


def company():
    old = location("a" * 32, "c" * 32, ["1" * 32, "2" * 32])
    new = location("b" * 32, "d" * 32, ["3" * 32])
    meeting = NS(
        activity_space=old,
        id="e" * 32,
        room_id="f" * 32,
        sequence=8,
        people={
            uid: NS(public_id=pid * 32, location=loc, connections={"link": 100})
            for uid, pid, loc in [
                ("a", "1", "table"),
                ("b", "2", "table"),
                ("c", "3", "table"),
                ("d", "4", "table"),
                ("e", "5", "gossip"),
            ]
        },
    )
    park(meeting, old)
    meeting.activity_space = new
    return meeting, old, new


def test_retained_and_new_groups_use_independent_authorized_media_scopes():
    meeting, old, new = company()
    assert channel(meeting, "a") == channel(meeting, "b") == old.id
    assert channel(meeting, "c") == new.id
    assert channel(meeting, "d") == "lounge"
    assert channel(meeting, "e") == "gossip"
    assert project_media_scope(meeting, "a")["peers"] == ["2" * 32]
    assert project_media_scope(meeting, "c")["peers"] == []
    assert isolated(meeting)
    # The old and new groups may both use the same legacy table marker, but
    # only actual scope membership is authority.
    assert space_members(meeting) == {"c"}
    assert space_members(meeting, old) == {"a", "b"}


def test_scope_proof_is_viewer_specific_and_lounge_retains_focus_maintenance():
    meeting, old, new = company()
    hub = NS(lock=RLock(), alive=lambda *args: True, meetings={"room": meeting})
    presence = HubPresence(hub, "process", spaces=True)
    a = presence.capture("room", "a", "link")
    c = presence.capture("room", "c", "link")
    d = presence.capture("room", "d", "link")
    assert a.scope_id == old.id and a.scope_activity == old.activity_id
    assert a.scope_members == ("a", "b") and not a.live("c")
    assert c.scope_id == new.id and c.scope_members == ("c",)
    assert d.scope_id == new.id and not d.live("d")
    assert presence.verify("room", "a", a) == a


def test_retained_members_cannot_use_unrelated_legacy_social_moves():
    meeting, _, _ = company()
    for uid in ("a", "b", "c"):
        person = meeting.people[uid]
        # Even a stale lounge marker cannot make a joined child member eligible.
        person.location = "lounge"
        assert in_game(meeting, person)
        assert not eligible(meeting, person)
    meeting.people["d"].location = "lounge"
    assert eligible(meeting, meeting.people["d"])
