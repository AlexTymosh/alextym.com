"""Regression: the existing conversation store is isolated across users/meetings/rooms."""

from sameplace.assistant.memory import Memory


def test_assistant_memory_is_scoped_to_actor_meeting_and_room():
    memory = Memory()
    alice = ("alice", "meeting", "room")
    secret = object()
    with memory.conversation(alice) as (history, epoch):
        assert not history
        memory.append(alice, epoch, history, secret)
    for key in (
        ("bob", "meeting", "room"),
        ("alice", "other", "room"),
        ("alice", "meeting", "other"),
    ):
        with memory.conversation(key) as (history, _):
            assert not history
    with memory.conversation(alice) as (history, _):
        assert history == (secret,)


def test_assistant_history_is_removed_when_name_consent_is_revoked():
    memory = Memory()
    key = ("alice", "meeting", "room")
    with memory.conversation(key, frozenset({"bob"})) as (history, epoch):
        memory.append(key, epoch, history, "private turn", frozenset({"bob"}))
    with memory.conversation(key) as (history, _):
        assert not history
