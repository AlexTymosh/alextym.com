"""Regression: the existing conversation store is isolated across users/meetings/rooms."""

from sameplace.assistant.memory import Memory
from sameplace.assistant import context as assistant_context


def test_tamada_field_consent_defaults_and_minimal_projection(monkeypatch):
    reads = []

    def fake_profile(unit, uid):
        reads.append(uid)
        return {
            "directory_name": "Private Name",
            "questionnaire": {"hobbies": "Painting", "birthday": "Secret", "city": "Secret City"},
            "skills": {"domino": "amateur", "unknown": "professional"},
            "email": "secret",
        }

    monkeypatch.setattr(assistant_context, "profile", fake_profile)
    monkeypatch.setattr(assistant_context, "member", lambda room, uid: True)
    monkeypatch.setattr(assistant_context, "preset", lambda name: {})
    room = {"id": "room", "name": "Room", "interior": "apartment"}
    presence = {
        "room_id": "room",
        "location": "lounge",
        "activity": None,
        "people": (("alice", "Alice", False), ("bob", "Bob", True)),
    }
    rules = type("Rules", (), {"rules": lambda self, activity: None})()
    flags = {"presence": False, "name": True, "profile": True, "experience": True}
    presence["consents"] = {"bob": flags}
    result = assistant_context.room_context({}, room, "alice", presence, rules)
    assert result["other_participants"] == [] and reads == []
    for name in (False, True):
        for profile in (False, True):
            for experience in (False, True):
                presence["consents"]["bob"] = dict(
                    presence=True, name=name, profile=profile, experience=experience
                )
                result = assistant_context.room_context({}, room, "alice", presence, rules)
                row = result["participant_details"][0]
                assert row["name"] == ("Private Name" if name else "Unnamed participant")
                assert ("interests" in row) == profile
                assert ("self_reported_game_experience" in row) == experience
                if profile:
                    assert row["interests"] == {"hobbies": "Painting"}
                if experience:
                    assert row["self_reported_game_experience"] == {"domino": "amateur"}
                assert "Secret" not in str(result) and "secret" not in str(result)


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
