"""Unit-level location chat membership, privacy, bounded state and receipts."""

import pytest

from sameplace.social.local_chat import MAX_CHANNELS, MAX_MESSAGES, LocalChat, LocalChatError


def token(chat, uid):
    return chat.metadata(uid, "connection")["membership_id"]


def send(chat, uid, generation, key, text, clock=0):
    return chat.send(uid, generation, key, uid, uid, text, int(clock * 1000), clock)


def denied(code, action):
    with pytest.raises(LocalChatError) as caught:
        action()
    assert caught.value.code == code


def texts(chat, uid):
    return [m["text"] for m in chat.read(uid, token(chat, uid))["messages"]]


def test_scope_isolation_and_per_viewer_revisions():
    chat = LocalChat()
    chat.sync({"a": "lounge", "b": "lounge", "c": "child"})
    send(chat, "a", token(chat, "a"), "one", "lounge")
    send(chat, "c", token(chat, "c"), "two", "child")
    assert texts(chat, "a") == texts(chat, "b") == ["lounge"]
    assert texts(chat, "c") == ["child"]
    assert chat.metadata("a", "x")["revision"] == 1
    send(chat, "c", token(chat, "c"), "three", "child2")
    assert chat.metadata("a", "x")["revision"] == 1
    denied("RETRY_REALTIME", lambda: chat.read("a", token(chat, "c")))


def test_a_b_a_invalidates_late_commands_but_keeps_lounge_history():
    chat = LocalChat()
    chat.sync({"a": "lounge", "b": "lounge"})
    first = token(chat, "a")
    send(chat, "a", first, "one", "old")
    chat.sync({"a": "child", "b": "lounge"})
    second = token(chat, "a")
    assert texts(chat, "a") == []
    denied("RETRY_REALTIME", lambda: send(chat, "a", first, "two", "stale"))
    chat.sync({"a": "lounge", "b": "lounge"})
    assert token(chat, "a") not in {first, second}
    assert texts(chat, "a") == ["old"]
    denied("RETRY_REALTIME", lambda: chat.read("a", first))
    denied("REQUEST_CONFLICT", lambda: send(chat, "a", token(chat, "a"), "one", "old"))


def test_private_gossip_cleared_between_cohorts():
    chat = LocalChat()
    chat.sync({"a": "gossip", "b": "gossip", "c": "lounge"})
    send(chat, "a", token(chat, "a"), "one", "secret")
    chat.sync({"a": "lounge", "b": "gossip", "c": "lounge"})
    assert texts(chat, "b") == ["secret"]
    chat.sync({"a": "lounge", "b": "lounge", "c": "lounge"})
    chat.sync({"a": "gossip", "b": "lounge", "c": "gossip"})
    assert texts(chat, "a") == texts(chat, "c") == []


def test_child_history_survives_empty_child_and_new_party_in_same_meeting():
    chat = LocalChat()
    chat.sync({"a": "child"})
    before = token(chat, "a")
    send(chat, "a", before, "one", "message")
    chat.sync({"a": "lounge"})
    chat.sync({"a": "child"})
    assert texts(chat, "a") == ["message"]
    assert before != token(chat, "a")


def test_repeated_command_is_idempotent_and_does_not_advance_revision():
    chat = LocalChat()
    chat.sync({"a": "lounge"})
    generation = token(chat, "a")
    receipt, changed = send(chat, "a", generation, "one", "hello")
    assert changed
    assert send(chat, "a", generation, "one", "hello") == (receipt, False)
    assert chat.metadata("a", "x")["revision"] == 1
    denied("REQUEST_CONFLICT", lambda: send(chat, "a", generation, "one", "other"))
    assert len(chat.read("a", generation)["messages"]) == 1


def test_moderation_requires_same_scope_even_for_owner():
    chat = LocalChat()
    chat.sync({"a": "lounge", "b": "lounge", "c": "child"})
    receipt, _ = send(chat, "a", token(chat, "a"), "one", "hello")
    mid = receipt["id"]
    denied(
        "MESSAGE_NOT_FOUND", lambda: chat.hide("c", token(chat, "c"), "h", "c", mid, "reason", True)
    )
    denied("ACCESS_DENIED", lambda: chat.hide("b", token(chat, "b"), "h", "b", mid, "", True))
    denied(
        "ACCESS_DENIED", lambda: chat.hide("b", token(chat, "b"), "h", "b", mid, "reason", False)
    )
    result = chat.hide("b", token(chat, "b"), "h", "b", mid, "reason", True)
    assert result == ({"ok": True}, True)
    assert chat.hide("b", token(chat, "b"), "h", "b", mid, "reason", True) == ({"ok": True}, False)
    assert texts(chat, "a") == []


def test_bounds_and_validation():
    chat = LocalChat()
    chat.sync({"a": "lounge"})
    generation = token(chat, "a")
    denied("INVALID_REQUEST", lambda: send(chat, "a", generation, "invalid", "bad\x00"))
    for i in range(12):
        send(chat, "a", generation, str(i), str(i))
    denied("RATE_LIMIT", lambda: send(chat, "a", generation, "rate", "rate"))
    for i in range(12, 100):
        send(chat, "a", generation, str(i), str(i), i * 61)
    assert len(texts(chat, "a")) == MAX_MESSAGES
    assert texts(chat, "a")[-1] == "99"
    assert len(chat.receipts["a"]) <= 64
    for i in range(20):
        chat.sync({"a": f"child{i}"})
    assert len(chat.channels) <= MAX_CHANNELS
    assert "lounge" in chat.channels and "child19" in chat.channels


def test_disconnect_revokes_token_and_return_requires_fresh_generation():
    chat = LocalChat()
    chat.sync({"a": "lounge"})
    first = token(chat, "a")
    chat.sync({})
    denied("REALTIME_REVOKED", lambda: chat.read("a", first))
    chat.sync({"a": "lounge"})
    denied("RETRY_REALTIME", lambda: chat.read("a", first))
    assert token(chat, "a") != first


def test_returned_page_is_copy_and_channel_metadata_contains_no_text():
    chat = LocalChat()
    chat.sync({"a": "lounge"})
    generation = token(chat, "a")
    send(chat, "a", generation, "one", "secret")
    chat.read("a", generation)["messages"][0]["text"] = "tampered"
    assert texts(chat, "a") == ["secret"]
    assert "secret" not in str(chat.metadata("a", "conn"))
