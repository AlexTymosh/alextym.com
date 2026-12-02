from sameplace.social.hub import Hub, Meeting, Person


def test_quality_report_is_self_scoped_rate_limited_and_ephemeral():
    now = [100.0]
    hub = Hub(lambda: now[0], lambda: 100000)
    meeting = Meeting("room")
    hub.meetings["friday"] = meeting
    meeting.people["alice"] = Person(
        "alice-id", "Alice", "star", connections={"a": 190.0, "b": 190.0}
    )
    meeting.people["bob"] = Person("bob-id", "Bob", "star", connections={"c": 190.0})
    assert not hub.ping("friday", "alice", "c", True)
    assert hub.ping("friday", "alice", "a", True)
    assert meeting.people["alice"].network_bad and not meeting.people["bob"].network_bad
    revision = meeting.sequence
    assert hub.ping("friday", "alice", "a", False)
    assert meeting.sequence == revision
    assert hub.ping("friday", "alice", "b", False)
    assert meeting.people["alice"].network_bad
    hub.leave("friday", "alice", "a")
    assert not meeting.people["alice"].network_bad
    assert meeting.sequence == revision + 1
    assert meeting.activity_revision == 0
    now[0] += 25
    assert hub.ping("friday", "alice", "b", True)
    assert hub.snapshot("friday", "bob", "c")["people"][0]["network_bad"] is True
    now[0] += 25
    assert hub.ping("friday", "alice", "b", False)
    assert not meeting.people["alice"].network_bad
