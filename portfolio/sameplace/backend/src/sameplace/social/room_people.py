"""Room-scoped identity presentation, independent of provider and media transport."""

from .company import name_for
from .service import profile
from ..rooms.service import can, member


def architect_uids(room):
    designers = [
        uid
        for uid, value in room["members"].items()
        if value["status"] == "active" and "designer" in value["roles"]
    ]
    return designers or [room["owner_uid"]]


def architect_names(unit, room, accounts):
    result = []
    for uid in architect_uids(room):
        person = profile(unit, uid)
        name = name_for(accounts.get(uid, {}), person)
        if name and name not in result:
            result.append(name)
    return result


def room_people(unit, room, actor_uid, accounts, present):
    """Non-admins see only currently present active members and themselves."""
    privileged = room["owner_uid"] == actor_uid or can(room, actor_uid, "moderator")
    result = []
    for uid in sorted(room["members"]):
        active = bool(member(room, uid))
        if not privileged and (not active or (uid != actor_uid and uid not in present)):
            continue
        person = profile(unit, uid)
        account = accounts.get(uid, {})
        item = {
            "public_id": person["public_id"],
            "display_name": name_for(account, person),
            "photo_url": account.get("photo_url") if active else None,
        }
        if privileged:
            item["uid"] = uid
        result.append(item)
    return {"people": result}
