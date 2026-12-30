"""Expand selected contact circles into consent-bound invitations atomically.

This is used only during new room creation. No membership or global grant is
created for the recipient until the existing direct-invitation acceptance.
"""

from uuid import uuid4

from ..rooms.service import hash_value, require
from ..social.company import contact_for, visible
from ..social.directory_policy import eligible
from ..social.service import DAY, blocked, profile, save


def prepare_invitations(unit, actor, room, command, now, access):
    if not command.invite_groups and not command.invite_targets:
        return 0
    require(eligible(unit, actor.uid, access, actor.platform_owner))
    own = profile(unit, actor.uid)
    selected = set(command.invite_targets)
    excluded = set(command.invite_excluded_targets)
    require(not selected & excluded, 422, "INVALID_REQUEST")
    known = set()
    targets = []
    for uid, status in own["friends"].items():
        if status != "accepted" or uid == actor.uid:
            continue
        other = profile(unit, uid)
        public_id = other["public_id"]
        known.add(public_id)
        if public_id in excluded:
            continue
        category = contact_for(own, uid).get("circle", "friend")
        if (
            public_id not in selected
            and "all" not in command.invite_groups
            and category not in command.invite_groups
        ):
            continue
        allowed = (
            eligible(unit, uid, access)
            and other["friends"].get(actor.uid) == "accepted"
            and not blocked(own, other)
            and visible(other, actor.uid, "allow_friend_invites")
        )
        if not allowed:
            require(public_id not in selected, 403, "NOTIFICATION_CONSENT")
            continue
        pending = [item for item in other.get("direct_invites", []) if item["expires_at_ms"] > now]
        if len(pending) >= 30:
            require(public_id not in selected, 409, "INBOX_LIMIT")
            continue
        targets.append((uid, other, pending))
    require(selected <= known, 403, "NOTIFICATION_CONSENT")
    require(len(targets) <= 40, 409, "INVITE_LIMIT")
    expiry = now + 7 * DAY
    for uid, other, pending in targets:
        item_id = uuid4().hex
        room["invites"][item_id] = {
            "direct": True,
            "digest": hash_value(uuid4().hex),
            "target_kind": "uid",
            "target": hash_value(uid),
            "issuer": actor.uid,
            "issued_at_ms": now,
            "issued_version": room["version"],
            "expires_at_ms": expiry,
            "status": "pending",
        }
        other["direct_invites"] = pending + [
            {"id": item_id, "room_id": room["id"], "expires_at_ms": expiry}
        ]
        save(unit, other)
    return len(targets)
