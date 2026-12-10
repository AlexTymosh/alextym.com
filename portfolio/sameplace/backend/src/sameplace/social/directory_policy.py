"""Opt-in, bounded SamePlace discovery index; no Firebase SDK or raw email storage."""

import unicodedata
from ..rooms.service import hash_value, require, user

DIRECTORY_KEY = "social_directory_v1"
MAX_DIRECTORY = 200


def normal(value):
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def email_digest(email):
    # Exact, verified email lookup only. This is a lookup digest, not encryption.
    return hash_value("sameplace-directory-email-v1\0" + email.strip().casefold()) if email else ""


def eligible(unit, uid, access, owner=False):
    if owner:
        return True
    granted = access(uid)
    if granted is None:
        return False
    index = user(unit, uid)
    return bool(granted or index["approved"] or index["rooms"])


def directory(unit):
    return unit.get(DIRECTORY_KEY) or {"schema_version": 1, "entries": {}}


def update_directory(unit, actor, person, command, access):
    record = directory(unit)
    entries = record["entries"]
    public_id = person["public_id"]
    old = entries.get(public_id)
    if command.discoverable:
        require(eligible(unit, actor.uid, access, actor.platform_owner))
        require(public_id in entries or len(entries) < MAX_DIRECTORY, 409, "DIRECTORY_LIMIT")
        entries[public_id] = {
            "uid": actor.uid,
            "name": normal(command.directory_name),
            "nickname": normal(command.nickname),
            "email_digest": email_digest(actor.verified_email),
        }
    else:
        entries.pop(public_id, None)
    person["discoverable"] = command.discoverable
    person["directory_name"] = command.directory_name
    if old != entries.get(public_id):
        unit.set(DIRECTORY_KEY, record)


def directory_listed(person):
    # Preserve the existing grant-roster policy unless the account explicitly hides itself.
    # The legacy discoverable bit is an independent opt-in index, not roster consent.
    return person.get("directory_visibility") in (None, "listed")


def salutation_for(person):
    value = person.get("salutation")
    return value if value in ("pan", "pani") else "unset"


def profile_directory(person):
    return {
        "salutation": salutation_for(person),
        "directory_visibility": "listed" if directory_listed(person) else "hidden",
        "directory_name": person.get("directory_name", ""),
        "discoverable": person.get("discoverable", False),
        "questionnaire": person.get("questionnaire", {}),
    }
