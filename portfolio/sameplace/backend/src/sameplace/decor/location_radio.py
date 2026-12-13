"""Meeting-local radio state. All operations run under the existing Hub lock."""

from copy import deepcopy
from dataclasses import dataclass, field
from hashlib import sha256


class RadioError(Exception):
    def __init__(self, status, code):
        self.status = status
        self.code = code
        super().__init__(code)


def check(condition, status, code):
    if not condition:
        raise RadioError(status, code)


@dataclass(repr=False)
class LocationRadio:
    channels: dict[str, dict] = field(default_factory=dict)
    receipts: dict[str, dict[str, tuple[str, str, dict]]] = field(default_factory=dict)

    def sync(self, chat):
        # Reuse the existing bounded location directory and gossip lifetime.
        for location in list(self.channels):
            if location not in chat.channels:
                del self.channels[location]
        for uid in list(self.receipts):
            if uid not in chat.memberships:
                del self.receipts[uid]

    def revision(self, location):
        return self.channels.get(location, {}).get("revision", 0)

    def current(self, location, seed):
        if location not in self.channels:
            state = deepcopy(seed)
            state["revision"] = 0
            if location not in {"lounge", "table"}:
                state.update(playback="stopped", position_ms=0, started_at_ms=0, changed_by=None)
            self.channels[location] = state
        return self.channels[location]

    def page(self, location, token, seed, registry, can_dj, now):
        state = self.current(location, seed)
        if state["source_id"] not in registry:
            state.update(source_id="test_disco", playback="stopped", position_ms=0)
        return {
            "membership_id": token,
            "state": deepcopy(state),
            "sources": deepcopy(registry),
            "can_dj": can_dj,
            "server_now_ms": now,
        }

    def change(self, location, uid, token, command, seed, registry, sender, now):
        # Service has already checked membership generation, connection and DJ ACL.
        fingerprint = sha256(command.model_dump_json().encode()).hexdigest()
        receipts = self.receipts.setdefault(uid, {})
        previous = receipts.get(command.request_id)
        if previous is not None:
            check(previous[:2] == (token, fingerprint), 409, "REQUEST_CONFLICT")
            return previous[2].copy(), False
        state = deepcopy(self.current(location, seed))
        check(command.revision == state["revision"], 409, "MUSIC_CONFLICT")
        source = registry.get(state["source_id"], {})
        duration = source.get("duration_ms")
        elapsed = max(0, now - state["started_at_ms"]) if state["playback"] == "playing" else 0
        state["position_ms"] = (state["position_ms"] + elapsed) % duration if duration else 0
        if command.action == "select":
            source = registry.get(command.source_id)
            check(source and source["available"], 409, "SOURCE_UNAVAILABLE")
            state.update(source_id=command.source_id, position_ms=0)
        elif command.action == "play":
            check(source.get("available"), 409, "SOURCE_UNAVAILABLE")
            state["playback"] = "playing"
        elif command.action == "pause":
            state["playback"] = "paused"
        elif command.action == "stop":
            state.update(playback="stopped", position_ms=0)
        elif command.action == "seek":
            check(
                source.get("mode") == "recorded"
                and duration
                and 0 <= command.position_ms < duration,
                409,
                "INVALID_SEEK",
            )
            state["position_ms"] = command.position_ms
        else:
            check(False, 422, "INVALID_REQUEST")
        state.update(revision=state["revision"] + 1, started_at_ms=now, changed_by=sender)
        self.channels[location] = state
        result = {"revision": state["revision"]}
        receipts[command.request_id] = (token, fingerprint, result.copy())
        if len(receipts) > 64:
            del receipts[next(iter(receipts))]
        return result, True
