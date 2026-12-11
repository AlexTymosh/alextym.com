"""The room SDK can synchronize location ports without the optional music bridge."""

from types import SimpleNamespace

import pytest

from sameplace.activities import spaces
from sameplace.social.hub import Hub


@pytest.mark.parametrize("bridge", ["absent", "disabled", "active"])
def test_location_sync_optional_music_bridge(monkeypatch, bridge):
    events = []
    memberships = {}
    locations = {"guest": "lounge"}
    monkeypatch.setattr(spaces, "channel", lambda meeting, uid: locations[uid])

    def sync_memberships(current):
        assert current == locations
        memberships.update({uid: (location, "generation") for uid, location in current.items()})
        events.append("chat")

    def sync_recovery(current, now):
        assert current == locations and now == 100.0
        events.append("recovery")

    def sync_radio(chat):
        assert chat.memberships == {"guest": ("lounge", "generation")}
        events.append("radio")

    def sync_music():
        assert memberships == {"guest": ("lounge", "generation")}
        assert events == ["recovery", "chat", "radio"]
        events.append("music")

    hub = SimpleNamespace(clock=lambda: 100.0)
    if bridge == "disabled":
        hub.music_lifecycle = None
    elif bridge == "active":
        hub.music_lifecycle = SimpleNamespace(sync=sync_music)
    meeting = SimpleNamespace(
        people={"guest": object()},
        local_chat=SimpleNamespace(memberships=memberships, sync=sync_memberships),
        gossip_recovery=SimpleNamespace(sync=sync_recovery),
        local_radio=SimpleNamespace(sync=sync_radio),
    )
    Hub.sync_local_chat(hub, meeting)
    assert events == ["recovery", "chat", "radio"] + (["music"] if bridge == "active" else [])
