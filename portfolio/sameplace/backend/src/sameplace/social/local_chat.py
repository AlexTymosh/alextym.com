"""Bounded, meeting-local chat. Call only while holding the existing Hub lock.

No storage, network, identity or transport dependency. A membership generation
is a stale-command fence, not an admission credential. Never project another
location's messages or metadata. The service reauthorizes every HTTP operation.
"""

from dataclasses import dataclass, field
from hashlib import sha256
from uuid import uuid4

MAX_MESSAGES = 40
MAX_CHANNELS = 8
MAX_RECEIPTS = 64
SEND_LIMIT = 12


class LocalChatError(Exception):
    def __init__(self, status, code):
        self.status = status
        self.code = code
        super().__init__(code)


def check(condition, status, code):
    if not condition:
        raise LocalChatError(status, code)


@dataclass(repr=False)
class Channel:
    revision: int = 0
    messages: list[dict] = field(default_factory=list)


@dataclass(repr=False)
class LocalChat:
    memberships: dict[str, tuple[str, str]] = field(default_factory=dict)
    channels: dict[str, Channel] = field(default_factory=dict)
    receipts: dict[str, dict[str, tuple[str, str, dict]]] = field(default_factory=dict)
    sent_at: dict[str, list[float]] = field(default_factory=dict)

    def sync(self, locations):
        # Rotate the individual generation on every actual membership change,
        # including A->B->A, even if the destination channel still exists.
        for uid in list(self.memberships):
            if uid not in locations:
                del self.memberships[uid]
                self.receipts.pop(uid, None)
                self.sent_at.pop(uid, None)
        for uid, location in locations.items():
            if self.memberships.get(uid, (None, None))[0] != location:
                self.memberships[uid] = (location, uuid4().hex)
            if location not in self.channels:
                self.channels[location] = Channel()
        active = set(locations.values())
        # A later gossip group must never inherit an earlier group's discussion.
        for location in ("gossip", "table"):
            if location not in active:
                self.channels.pop(location, None)
        # Prefer retaining lounge and stable child history for rematch/re-entry.
        # The parent currently supports at most one live child. Never evict active scopes.
        while len(self.channels) > MAX_CHANNELS:
            stale = next(
                (key for key in self.channels if key not in active and key != "lounge"), None
            )
            if stale is None:
                break
            del self.channels[stale]

    def metadata(self, uid, connection):
        location, token = self.memberships[uid]
        return {
            "location_id": location,
            "membership_id": token,
            "connection_id": connection,
            "revision": self.channels[location].revision,
        }

    def _channel(self, uid, token):
        membership = self.memberships.get(uid)
        check(membership is not None, 403, "REALTIME_REVOKED")
        location, current = membership
        check(token == current, 409, "RETRY_REALTIME")
        return self.channels[location]

    def read(self, uid, token):
        channel = self._channel(uid, token)
        return {
            "membership_id": token,
            "revision": channel.revision,
            "messages": [message.copy() for message in channel.messages],
        }

    def _receipt(self, uid, token, request_id, fingerprint):
        previous = self.receipts.get(uid, {}).get(request_id)
        if previous is None:
            return None
        check(previous[:2] == (token, fingerprint), 409, "REQUEST_CONFLICT")
        return previous[2].copy()

    def _record(self, uid, token, request_id, fingerprint, result):
        receipts = self.receipts.setdefault(uid, {})
        receipts[request_id] = (token, fingerprint, result.copy())
        if len(receipts) > MAX_RECEIPTS:
            del receipts[next(iter(receipts))]
        return result, True

    def send(self, uid, token, request_id, sender, nickname, text, now, clock):
        channel = self._channel(uid, token)
        # Validate independently of transport; never retain raw command content in receipts.
        text = text.strip()
        check(
            0 < len(text) <= 1000 and not any(ord(c) < 32 and c not in "\n\t" for c in text),
            422,
            "INVALID_REQUEST",
        )
        fingerprint = sha256(("send\0" + text).encode()).hexdigest()
        previous = self._receipt(uid, token, request_id, fingerprint)
        if previous is not None:
            return previous, False
        recent = [value for value in self.sent_at.get(uid, []) if value > clock - 60]
        check(len(recent) < SEND_LIMIT, 429, "RATE_LIMIT")
        self.sent_at[uid] = [*recent, clock]
        identifier = uuid4().hex
        channel.messages.append(
            {
                "id": identifier,
                "sender": sender,
                "nickname": nickname,
                "text": text,
                "created_at_ms": now,
            }
        )
        channel.messages = channel.messages[-MAX_MESSAGES:]
        channel.revision += 1
        return self._record(uid, token, request_id, fingerprint, {"id": identifier})

    def hide(self, uid, token, request_id, sender, message_id, reason, moderate):
        channel = self._channel(uid, token)
        fingerprint = sha256(("hide\0" + message_id + "\0" + reason).encode()).hexdigest()
        previous = self._receipt(uid, token, request_id, fingerprint)
        if previous is not None:
            return previous, False
        item = next((m for m in channel.messages if m["id"] == message_id), None)
        check(item is not None, 404, "MESSAGE_NOT_FOUND")
        check(item["sender"] == sender or (moderate and reason.strip()), 403, "ACCESS_DENIED")
        channel.messages.remove(item)
        channel.revision += 1
        return self._record(uid, token, request_id, fingerprint, {"ok": True})
