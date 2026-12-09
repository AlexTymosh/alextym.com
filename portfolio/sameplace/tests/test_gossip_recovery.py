"""Pure return-grant tests. Hub owns the lock and current-location authorization."""

from sameplace.social.gossip_recovery import GossipRecovery, MAX_RETURNS, RETURN_SECONDS


def group():
    value = GossipRecovery()
    value.enter("a", "original")
    value.enter("b", "original")
    value.sync({"a": "gossip", "b": "gossip"}, 0)
    return value


def disconnect(value):
    token = value.metadata("b", "gossip", 0)["id"]
    value.disconnect("b", 1)
    value.sync({"a": "gossip"}, 1)
    value.sync({"a": "gossip", "b": "lounge"}, 2)
    return token


def test_exact_group_and_membership_rotation():
    value = group()
    token = disconnect(value)
    assert value.metadata("b", "lounge", 2) == {"state": "available", "id": token}
    assert value.recover("b", token, 2)
    assert value.metadata("b", "gossip", 2)["id"] != token
    assert not value.recover("b", token, 2)


def test_other_user_cannot_use_grant():
    value = group()
    token = disconnect(value)
    assert value.metadata("c", "lounge", 2) is None
    assert not value.recover("c", token, 2)
    assert value.recover("b", token, 2)


def test_no_return_when_last_participant_leaves():
    value = group()
    token = disconnect(value)
    value.sync({"a": "lounge", "b": "lounge"}, 3)
    assert value.conversation is None and not value.departed
    value.enter("a", "new")
    assert not value.recover("b", token, 4)


def test_ordinary_departure_does_not_grant_return():
    value = group()
    token = value.metadata("b", "gossip", 0)["id"]
    value.sync({"a": "gossip", "b": "lounge"}, 1)
    value.disconnect("b", 2)
    assert not value.recover("b", token, 3)


def test_expiration_at_exact_boundary():
    value = group()
    token = disconnect(value)
    now = 1 + RETURN_SECONDS
    assert value.metadata("b", "lounge", now) is None
    assert not value.recover("b", token, now)
    value.sync({"a": "gossip", "b": "lounge"}, now)
    assert not value.departed


def test_revocation_and_other_location_discard_return():
    value = group()
    token = disconnect(value)
    value.revoke("b")
    assert not value.recover("b", token, 2)
    value = group()
    token = disconnect(value)
    value.sync({"a": "gossip", "b": "child"}, 3)
    value.sync({"a": "gossip", "b": "lounge"}, 4)
    assert not value.recover("b", token, 4)


def test_group_cannot_be_replaced_while_active():
    value = group()
    assert value.accepts("original")
    assert not value.accepts("new")


def test_bound_and_process_restart():
    value = group()
    for i in range(MAX_RETURNS + 3):
        uid = f"u{i}"
        value.enter(uid, "original")
        value.disconnect(uid, 1)
    assert len(value.departed) == MAX_RETURNS
    assert "u0" not in value.departed
    token = value.departed[f"u{MAX_RETURNS + 2}"][0]
    assert not GossipRecovery().recover(f"u{MAX_RETURNS + 2}", token, 2)
