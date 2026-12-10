"""Private opt-in directory, consent-based room invitations and safe lobby previews."""

from uuid import uuid4
from ..rooms.service import (
    MAX_INVITES,
    RoomService,
    can,
    hash_value,
    member,
    redeem_record,
    require,
    room_key,
    view,
)
from .directory_policy import (
    directory,
    directory_listed,
    eligible,
    email_digest,
    normal,
    salutation_for,
)
from .service import blocked, profile, public, save
from .company import card, matches, visible, contact_for
from .room_people import architect_names, architect_uids, room_people
from .room_groups import project_groups, read_groups

DAY = 86400000
MAX_DIRECT = 30
MAX_RESULTS = 10


class DirectoryService:
    def __init__(self, store, hub, access, now=None, roster=None, presentation_reads=None):
        self.roster = roster
        self.presentation_reads = presentation_reads
        self.store = store
        self.hub = hub
        self.access = access
        self.rooms = RoomService(store, now)
        self.now = self.rooms.now

    def allowed(self, unit, actor):
        return eligible(unit, actor.uid, self.access, actor.platform_owner)

    def search(self, actor, query, offset=0, *, include_contacts=False):
        query = query.strip()
        if self.roster is not None:
            # Authenticate before enumeration; never scan the Firebase user population.
            require(self.access(actor.uid) is True or actor.platform_owner)
            accounts = self.roster()
            require(len(accounts) <= 201, 503, "DIRECTORY_LIMIT")

            def read_roster(unit):
                own = profile(unit, actor.uid)
                result = []
                contacts = []
                for account in accounts:
                    uid = account["uid"]
                    if uid == actor.uid:
                        continue
                    other = profile(unit, uid)
                    if blocked(own, other):
                        continue
                    relationship = (own["friends"].get(uid), other["friends"].get(actor.uid))
                    known = relationship in {
                        ("accepted", "accepted"),
                        ("incoming", "outgoing"),
                        ("outgoing", "incoming"),
                    }
                    matched = (directory_listed(other) or known) and matches(account, other, query)
                    accepted = (
                        include_contacts
                        and own["friends"].get(uid) == other["friends"].get(actor.uid) == "accepted"
                    )
                    if not matched and not accepted:
                        continue
                    item = card(account, other, own)
                    if item["status"] == "accepted" and visible(other, actor.uid, "show_online"):
                        slug, _ = self.hub.presence(uid)
                        item["presence"] = "online" if slug else "not_in_meeting"
                    if matched:
                        result.append(item)
                    if accepted:
                        contacts.append(item)
                result.sort(
                    key=lambda item: (
                        item["status"] != "accepted",
                        item["status"] != "incoming",
                        item.get("presence") != "online",
                        item["display_name"].casefold(),
                        item["public_id"],
                    )
                )
                return {
                    "users": result[offset : offset + 20],
                    "has_more": len(result) > offset + 20,
                    **({"contacts": contacts} if include_contacts else {}),
                }

            return self.store.run(read_roster)
        exact = "@" in query
        needle = email_digest(query) if exact else normal(query)

        def read(unit):
            require(self.allowed(unit, actor))
            own = profile(unit, actor.uid)
            result = []
            # Only candidates matching the opt-in index are loaded; hard bound on live policy reads.
            candidates = []
            for public_id, entry in directory(unit)["entries"].items():
                if entry["uid"] == actor.uid:
                    continue
                if exact:
                    match = entry["email_digest"] == needle
                else:
                    text = entry["name"] + " " + entry["nickname"]
                    match = len(needle) >= 2 and all(term in text for term in needle.split())
                if match:
                    candidates.append((public_id, entry))
            for public_id, entry in sorted(candidates, key=lambda item: item[0])[:20]:
                uid = entry["uid"]
                if not eligible(unit, uid, self.access):
                    continue
                other = profile(unit, uid)
                if (
                    not other.get("discoverable")
                    or not directory_listed(other)
                    or blocked(own, other)
                ):
                    continue
                if other["public_id"] != public_id:
                    continue
                result.append(
                    {
                        **public(other),
                        "display_name": other.get("directory_name", ""),
                        "status": own["friends"].get(uid, "none"),
                        **(
                            {"salutation": salutation_for(other)}
                            if salutation_for(other) != "unset"
                            else {}
                        ),
                    }
                )
                if len(result) == MAX_RESULTS:
                    break
            return {"users": result}

        return self.store.run(read)

    def contact(self, actor, command):
        def execute(unit, now, previous):
            require(self.allowed(unit, actor))
            own = profile(unit, actor.uid)
            mapping = unit.get("public_" + command.target)
            require(
                mapping and own["friends"].get(mapping["uid"]) == "accepted",
                404,
                "PROFILE_NOT_FOUND",
            )
            uid = mapping["uid"]
            other = profile(unit, uid)
            require(
                other["friends"].get(actor.uid) == "accepted" and not blocked(own, other),
                404,
                "PROFILE_NOT_FOUND",
            )
            if previous:
                return {"contact": contact_for(own, uid)}, False
            contacts = own.setdefault("contacts", {})
            require(uid in contacts or len(contacts) < 40, 409, "FRIEND_LIMIT")
            contacts[uid] = command.model_dump(exclude={"request_id", "target"})
            save(unit, own)
            return {"contact": contacts[uid]}, True

        return self.rooms.execute_command(
            actor, "directory.contact", command.target, command, execute
        )

    def contact_rooms(self, actor, target):
        catalogue = self.rooms.list_rooms(actor)

        def read(unit):
            require(self.allowed(unit, actor))
            own = profile(unit, actor.uid)
            mapping = unit.get("public_" + target)
            require(
                mapping and own["friends"].get(mapping["uid"]) == "accepted",
                404,
                "PROFILE_NOT_FOUND",
            )
            uid = mapping["uid"]
            other = profile(unit, uid)
            require(
                other["friends"].get(actor.uid) == "accepted" and not blocked(own, other),
                404,
                "PROFILE_NOT_FOUND",
            )
            rows = []
            for summary in catalogue["rooms"]:
                room = unit.get(room_key(summary["id"]))
                if not room or room["status"] != "active" or room["owner_uid"] != actor.uid:
                    continue
                entry = room["members"].get(uid, {})
                pending = any(
                    invite.get("direct")
                    and invite["status"] == "pending"
                    and invite["expires_at_ms"] > self.now()
                    and invite["target"] == hash_value(uid)
                    and can(room, invite["issuer"], "inviter")
                    and invite["issued_version"] > entry.get("revoked_at_version", -1)
                    for invite in room["invites"].values()
                )
                status = entry.get("status", "none")
                if status not in {"active", "blocked"} and pending:
                    status = "pending"
                rows.append(
                    {
                        "slug": room["slug"],
                        "name": room["name"],
                        "version": room["version"],
                        "status": status,
                        "roles": entry.get("roles", []),
                        "uid": uid if entry.get("status") == "active" else None,
                    }
                )
            return {"rooms": rows}

        return self.store.run(read)

    def _pending(self, person, now):
        return [item for item in person.get("direct_invites", []) if item["expires_at_ms"] > now]

    def inbox(self, actor):
        now = self.now()

        def read(unit):
            require(self.allowed(unit, actor))
            person = profile(unit, actor.uid)
            result = []
            for item in self._pending(person, now):
                room = unit.get(room_key(item["room_id"]))
                invite = room["invites"].get(item["id"]) if room else None
                if (
                    not room
                    or room["status"] != "active"
                    or not invite
                    or invite["status"] != "pending"
                    or not can(room, invite["issuer"], "inviter")
                    or not invite.get("direct")
                    or invite["target"] != hash_value(actor.uid)
                    or invite["expires_at_ms"] <= now
                ):
                    continue
                sender = profile(unit, invite["issuer"])
                if (
                    blocked(person, sender)
                    or person["friends"].get(sender["uid"]) != "accepted"
                    or sender["friends"].get(actor.uid) != "accepted"
                    or not visible(person, sender["uid"], "allow_friend_invites")
                    or room["members"].get(actor.uid, {}).get("status") == "blocked"
                    or invite["issued_version"]
                    <= room["members"].get(actor.uid, {}).get("revoked_at_version", -1)
                ):
                    continue
                if not eligible(unit, sender["uid"], self.access):
                    continue
                result.append(
                    {
                        "id": item["id"],
                        "room_name": room["name"],
                        "slug": room["slug"],
                        "sender": public(sender),
                        "expires_at_ms": item["expires_at_ms"],
                    }
                )
            return {"invitations": result}

        return self.store.run(read)

    def invite(self, actor, slug, command):
        item_id = uuid4().hex

        def execute(unit, now, previous):
            require(self.allowed(unit, actor))
            room = self.rooms.authorized_room(unit, slug, actor)
            require(can(room, actor.uid, "inviter"))
            mapping = unit.get("public_" + command.target)
            require(mapping and mapping["uid"] != actor.uid, 404, "PROFILE_NOT_FOUND")
            uid = mapping["uid"]
            require(eligible(unit, uid, self.access), 404, "PROFILE_NOT_FOUND")
            sender, target = profile(unit, actor.uid), profile(unit, uid)
            require(
                not blocked(sender, target)
                and sender["friends"].get(uid) == target["friends"].get(actor.uid) == "accepted"
                and visible(target, actor.uid, "allow_friend_invites"),
                403,
                "NOTIFICATION_CONSENT",
            )
            existing = room["members"].get(uid)
            require(not existing or existing["status"] != "blocked", 404, "PROFILE_NOT_FOUND")
            if previous:
                return {"id": previous["subject"], "sent": True, "recipient_uid": uid}, False
            if member(room, uid):
                return {"id": room["id"], "sent": False, "recipient_uid": uid}, False
            pending = self._pending(target, now)
            for item in pending:
                old = room["invites"].get(item["id"])
                if (
                    item["room_id"] == room["id"]
                    and old
                    and old["status"] == "pending"
                    and old["expires_at_ms"] > now
                    and old["issued_version"] > (existing or {}).get("revoked_at_version", -1)
                    and can(room, old["issuer"], "inviter")
                ):
                    return {"id": item["id"], "sent": True, "recipient_uid": uid}, False
            require(len(pending) < MAX_DIRECT, 409, "INBOX_LIMIT")
            room["invites"] = {
                key: value for key, value in room["invites"].items() if value["expires_at_ms"] > now
            }
            require(len(room["invites"]) < MAX_INVITES, 409, "INVITE_LIMIT")
            room["version"] += 1
            expiry = now + 7 * DAY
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
            target["direct_invites"] = pending + [
                {"id": item_id, "room_id": room["id"], "expires_at_ms": expiry}
            ]
            save(unit, target)
            unit.set(room_key(room["id"]), room)
            return {"id": item_id, "sent": True, "recipient_uid": uid}, True

        result = self.rooms.execute_command(actor, "directory.invite", slug, command, execute)
        self.hub.fence(slug)
        self.hub.notify([result.pop("recipient_uid")])
        return result

    def answer(self, actor, command):
        def execute(unit, now, previous):
            require(self.allowed(unit, actor))
            person = profile(unit, actor.uid)
            pending = self._pending(person, now)
            item = next((item for item in pending if item["id"] == command.invitation_id), None)
            if previous:
                if not command.accept:
                    return {"id": command.invitation_id, "accepted": False}, False
                room = unit.get(room_key(previous["subject"]))
                require(
                    room and room["status"] == "active" and member(room, actor.uid),
                    404,
                    "INVITE_INVALID",
                )
                return view(room, actor.uid), False
            require(item, 404, "INVITE_INVALID")
            room = unit.get(room_key(item["room_id"]))
            invite = room["invites"].get(item["id"]) if room else None
            require(
                invite and invite.get("direct") and invite["target"] == hash_value(actor.uid),
                404,
                "INVITE_INVALID",
            )
            if command.accept:
                sender = profile(unit, invite["issuer"])
                require(
                    eligible(unit, sender["uid"], self.access)
                    and not blocked(person, sender)
                    and person["friends"].get(sender["uid"])
                    == sender["friends"].get(actor.uid)
                    == "accepted"
                    and visible(person, sender["uid"], "allow_friend_invites"),
                    404,
                    "INVITE_INVALID",
                )
                result = redeem_record(unit, room, invite, actor, now)
            else:
                if invite["status"] == "pending":
                    invite["status"] = "revoked"
                    room["version"] += 1
                    unit.set(room_key(room["id"]), room)
                result = {"id": command.invitation_id, "accepted": False}
            person["direct_invites"] = [entry for entry in pending if entry["id"] != item["id"]]
            save(unit, person)
            return result, True

        result = self.rooms.execute_command(
            actor, "directory.answer", command.invitation_id, command, execute
        )
        if result.get("slug"):
            self.hub.fence(result["slug"])
        return result

    def presentation_accounts(self, uids):
        # Targeted, bounded provider lookup; never enumerate unrelated account profiles.
        if self.roster is None or not uids:
            return {}
        try:
            requested = tuple(sorted(uids)[:200])
            accounts = (
                self.presentation_reads.get(requested, lambda: self.roster(requested))
                if self.presentation_reads is not None
                else self.roster(requested)
            )
            return {account["uid"]: account for account in accounts}
        except Exception:
            # Account enrichment is optional; existing room access must remain usable.
            return {}

    def people_profiles(self, actor, slug):
        # Authorize before provider reads and recheck after the lookup.
        room = self.store.run(lambda unit: self.rooms.authorized_room(unit, slug, actor))
        with self.hub.lock:
            self.hub._cleanup()
            meeting = self.hub.meetings.get(slug)
            present = set(meeting.people) if meeting else set()
        privileged = room["owner_uid"] == actor.uid or can(room, actor.uid, "moderator")
        uids = (
            set(room["members"]) if privileged else (present | {actor.uid}) & set(room["members"])
        )
        accounts = self.presentation_accounts(uids)

        def read(unit):
            current = self.rooms.authorized_room(unit, slug, actor)
            return room_people(unit, current, actor.uid, accounts, present)

        return self.store.run(read)

    def catalogue(self, actor):
        catalogue = self.rooms.list_rooms(actor)

        def select_architects(unit):
            uids = set()
            for summary in catalogue["rooms"]:
                room = unit.get(room_key(summary["id"]))
                if room and member(room, actor.uid):
                    uids.update(architect_uids(room))
            return uids

        accounts = self.presentation_accounts(self.store.run(select_architects))
        # Copy only process-local presence under the hub lock. Never hold it during database reads.
        with self.hub.lock:
            self.hub._cleanup()
            presence = {
                slug: tuple(meeting.people)
                for slug, meeting in self.hub.meetings.items()
                if any(room["slug"] == slug for room in catalogue["rooms"])
            }

        def read(unit):
            own = profile(unit, actor.uid)
            visible_rooms = []
            for summary in catalogue["rooms"]:
                room = unit.get(room_key(summary["id"]))
                if not room or not member(room, actor.uid):
                    continue
                if room["status"] != "active" and room["owner_uid"] != actor.uid:
                    continue
                item = {
                    key: value
                    for key, value in view(room, actor.uid).items()
                    if key
                    in {
                        "id",
                        "slug",
                        "name",
                        "capacity",
                        "status",
                        "version",
                        "is_owner",
                        "interior",
                        "catalogue_cover",
                    }
                }
                item["can_design"] = can(room, actor.uid, "designer")
                item["can_organize"] = room["status"] == "active" and can(
                    room, actor.uid, "organizer"
                )
                item["can_accept_transfer"] = (room.get("transfer") or {}).get(
                    "target"
                ) == actor.uid
                if room.get("place_id"):
                    place = unit.get("place_" + room["place_id"])
                    if place and actor.uid in place["members"]:
                        item["place_id"] = place["id"]
                        item["place_name"] = place["name"]
                item["architects"] = architect_names(unit, room, accounts)
                item["people"] = []
                if room["status"] == "active":
                    for uid in presence.get(room["slug"], {}):
                        if not member(room, uid):
                            continue
                        other = profile(unit, uid)
                        if uid == actor.uid or (
                            not blocked(own, other)
                            and own["friends"].get(uid)
                            == other["friends"].get(actor.uid)
                            == "accepted"
                            and visible(other, actor.uid, "show_online")
                            and visible(other, actor.uid, "show_room")
                        ):
                            item["people"].append(public(other))
                visible_rooms.append(item)
            groups = project_groups(
                read_groups(unit, actor.uid),
                {room["id"] for room in visible_rooms if room["status"] == "active"},
            )
            return {**catalogue, "rooms": visible_rooms, "room_groups": groups}

        return self.store.run(read)
