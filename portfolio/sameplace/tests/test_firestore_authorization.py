"""Reduced periodic access must preserve the membership and media decision."""

import pytest
from sameplace.rooms.service import RoomError
from sameplace.social.service import SocialService
from test_activity_host import World
from test_firestore_live_views import CountingStore


def test_reauthorization_omits_only_admission_payload():
    world = World()
    count = CountingStore(world.store)
    service = SocialService(count, None)
    actor = world.actor("alice")
    full = service.access(actor, "friday")
    before = count.reads
    count.reads = 0
    small = service.access(actor, "friday", admission=False)
    assert small == {key: full[key] for key in ("room", "media_permission")}
    assert count.reads < before
    world.store.records["room_" + "a" * 32]["members"]["alice"]["status"] = "blocked"
    with pytest.raises(RoomError):
        service.access(actor, "friday", admission=False)
