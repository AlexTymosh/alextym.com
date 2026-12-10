"""Bounded ephemeral WebRTC signaling, colocated with the single-worker meeting hub."""

import json
import os
import re
from dataclasses import dataclass, field
from secrets import token_hex
from itertools import combinations
from typing import Any

from .track_layout import LEGACY_LAYOUT, MUSIC_LAYOUT, join_layout, pair_layout, permits_signal

MAX_MEDIA_FRAME = 32768
MAX_SDP = 24000
MAX_PENDING = 96
MAX_QUEUE_BYTES = 128 * 1024
MAX_SIGNALS = 240
ID = re.compile(r"[a-f0-9]{32}\Z")
STUN = re.compile(r"stuns?:[a-zA-Z0-9.-]+(?::[0-9]{1,5})?\Z")


def configured_media():
    return os.getenv("SAMEPLACE_MEDIA_ENABLED") == "true"


def configured_music_layout():
    # Staged rollout only; no environment or deployment changes in M02A.
    return os.getenv("SAMEPLACE_MUSIC_LAYOUT_ENABLED") == "true"


def configured_media_capacity():
    # A two-person trial ceiling is a safe initial configuration, not verified capacity.
    try:
        value = int(os.getenv("SAMEPLACE_MEDIA_CAPACITY", "2"))
    except ValueError:
        return 2
    return value if 2 <= value <= 10 else 2


def configured_stun():
    # No implicit third-party network traffic and no TURN credentials.
    value = os.getenv("SAMEPLACE_STUN_URL", "").strip()
    if value and STUN.fullmatch(value):
        return [{"urls": value}]
    return []


@dataclass
class Endpoint:
    connection: str
    public_id: str
    inbox: list[dict] = field(default_factory=list)
    window_start: float = 0
    count: int = 0
    microphone: bool = False
    camera: bool = False
    video_format: str = "normal"
    mute_request: str | None = None
    track_layout_version: int = LEGACY_LAYOUT


@dataclass
class Session:
    mode: str = "location"
    endpoints: dict[str, Endpoint] = field(default_factory=dict)
    pairs: dict[tuple[str, str], str] = field(default_factory=dict)
    pair_layouts: dict[tuple[str, str], int] = field(default_factory=dict)


class MediaState:
    """All operations share the meeting lock. No authorization cache or durable writes.

    Public peer IDs identify already admitted people. Pair IDs are rotated on
    membership/channel changes, never used as credentials. Queues are bounded.
    """

    def __init__(
        self,
        hub,
        enabled=configured_media,
        ice_servers=configured_stun,
        capacity=configured_media_capacity,
        music_layout=configured_music_layout,
    ):
        self.hub = hub
        self.enabled = enabled
        self.ice_servers = ice_servers
        self.capacity = capacity
        self.music_layout = music_layout
        self.sessions: dict[str, Session] = {}
        self.hub.media_observer = self.observe

    def observe(self, meeting):
        # Called under Hub.lock on location / membership changes. No callbacks
        # into cleanup; keep channel changes atomic with the authoritative roster.
        if meeting.id in self.sessions:
            return self._reconcile(meeting, self.sessions[meeting.id])
        return False

    def _reconcile(self, meeting, session):
        previous_count = len(session.endpoints)
        for uid, endpoint in list(session.endpoints.items()):
            person = meeting.people.get(uid)
            if not person or endpoint.connection not in person.connections:
                del session.endpoints[uid]
        from .scope import same_scope

        allowed = {
            (left, right)
            for left, right in combinations(sorted(session.endpoints), 2)
            if same_scope(meeting, left, right)
        }
        music_allowed = self.music_layout()
        layouts = {
            key: pair_layout(
                session.endpoints[key[0]].track_layout_version,
                session.endpoints[key[1]].track_layout_version,
                music_allowed,
            )
            for key in sorted(allowed)
        }
        previous_pairs = session.pairs
        layout_changed = any(
            key in previous_pairs and session.pair_layouts.get(key) != layout
            for key, layout in layouts.items()
        )
        session.pairs = {
            key: (
                previous_pairs[key]
                if key in previous_pairs and session.pair_layouts.get(key) == layout
                else token_hex(16)
            )
            for key, layout in layouts.items()
        }
        session.pair_layouts = layouts
        valid = set(session.pairs.values())
        for endpoint in session.endpoints.values():
            endpoint.inbox = [frame for frame in endpoint.inbox if frame["pair"] in valid]
        return len(session.endpoints) != previous_count or layout_changed

    def _meeting(self, slug, uid, connection):
        if not self.hub.alive(slug, uid, connection):
            return None
        return self.hub.meetings[slug]

    def _session(self, meeting):
        alive = {m.id for m in self.hub.meetings.values()}
        for key in list(self.sessions):
            if key not in alive:
                del self.sessions[key]
        return self.sessions.setdefault(meeting.id, Session())

    def state(self, slug, uid, connection, *, expected_sequence=None):
        with self.hub.lock:
            meeting = self._meeting(slug, uid, connection)
            if not meeting or not self.enabled():
                if not self.enabled():
                    self.sessions.clear()
                return None, []
            # Do not drain signaling for a revision newer than the emitted snapshot.
            # None is a retry sentinel; (None, []) still means disabled/revoked.
            if expected_sequence is not None and meeting.sequence != expected_sequence:
                return None
            session = self._session(meeting)
            self._reconcile(meeting, session)
            own = session.endpoints.get(uid)
            joined = own is not None and own.connection == connection
            peers = []
            if joined:
                for key, pair in session.pairs.items():
                    if uid not in key:
                        continue
                    other = key[1] if key[0] == uid else key[0]
                    peers.append(
                        {
                            "id": session.endpoints[other].public_id,
                            "pair": pair,
                            "offerer": uid == key[0],
                            "muted": session.endpoints[other].mute_request is not None,
                            "microphone": session.endpoints[other].microphone
                            and session.endpoints[other].mute_request is None,
                            "camera": session.endpoints[other].camera,
                            **(
                                {"track_layout_version": session.pair_layouts[key]}
                                if own.track_layout_version == MUSIC_LAYOUT
                                else {}
                            ),
                            **(
                                {"video_format": session.endpoints[other].video_format}
                                if session.endpoints[other].camera
                                and session.endpoints[other].video_format != "normal"
                                else {}
                            ),
                        }
                    )
            result = {
                "type": "media.state",
                "meeting_id": meeting.id,
                "mode": "location",
                "scope_revision": meeting.sequence,
                "joined": joined,
                "occupied": own is not None and not joined,
                "muted": bool(joined and own.mute_request),
                "peers": peers,
                "ice_servers": self.ice_servers(),
            }
            if self.music_layout():
                # Optional discovery; the legacy parser ignores unknown state keys.
                result["track_layout_max"] = MUSIC_LAYOUT
            if joined and own.mute_request:
                result["mute_request"] = own.mute_request
            messages = own.inbox[:] if joined else []
            if joined:
                own.inbox.clear()
            return result, messages

    def disconnect(self, slug, uid, connection, *, transient=False):
        with self.hub.lock:
            meeting = self.hub.meetings.get(slug)
            if not meeting:
                return
            session = self.sessions.get(meeting.id)
            if (
                session
                and uid in session.endpoints
                and session.endpoints[uid].connection == connection
            ):
                lifecycle = getattr(self.hub, "music_lifecycle", None)
                if lifecycle is not None:
                    lifecycle.connection_lost(meeting, uid, connection, transient=transient)
                del session.endpoints[uid]
                self._reconcile(meeting, session)
                # The account may still be present via a second tab. Do not
                # wait for a roster change or the periodic socket fallback.
                self.hub.wakeups.notify(meeting.id)

    def command(self, slug, uid, connection, frame, permission=None):
        """Return a stable error code (never echo SDP, ICE or credentials)."""
        with self.hub.lock:
            meeting = self._meeting(slug, uid, connection)
            if not meeting or not self.enabled():
                return "MEDIA_DISABLED"
            session = self._session(meeting)
            self._reconcile(meeting, session)
            kind = frame.get("type")
            own = session.endpoints.get(uid)
            if kind == "media.join":
                # Scope protocol 2 remains mandatory. A layout is immutable for
                # the life of an admitted endpoint; changing it requires leave/join.
                layout = join_layout(frame, self.music_layout())
                if layout is None:
                    return "MEDIA_INVALID"
                if own and own.connection != connection:
                    return "MEDIA_TAB_LIMIT"
                if own and own.track_layout_version != layout:
                    return "MEDIA_INVALID"
                if not own:
                    if len(meeting.people) > self.capacity():
                        return "MEDIA_CAPACITY"
                    session.endpoints[uid] = Endpoint(
                        connection,
                        meeting.people[uid].public_id,
                        window_start=self.hub.clock(),
                        track_layout_version=layout,
                    )
                    self._reconcile(meeting, session)
                return None
            if kind == "media.leave" and set(frame) == {"type"}:
                self.disconnect(slug, uid, connection)
                return None
            if kind == "media.mode" and set(frame) == {"type", "mode"}:
                from ..activities.social_locations import joined_space

                if joined_space(meeting, meeting.people[uid].public_id) is not None:
                    return "MEDIA_DENIED"
                if not permission or not permission.get("channel"):
                    return "MEDIA_DENIED"
                mode = frame["mode"]
                if mode == "room":
                    return "MEDIA_DENIED"
                if mode != "location":
                    return "MEDIA_INVALID"
                if mode != session.mode:
                    session.mode = mode
                    self._reconcile(meeting, session)
                return None
            if kind == "media.mute" and set(frame) == {"type", "target", "muted"}:
                target = frame["target"]
                if (
                    not isinstance(target, str)
                    or not ID.fullmatch(target)
                    or type(frame["muted"]) is not bool
                ):
                    return "MEDIA_INVALID"
                other = next(
                    (key for key, p in meeting.people.items() if p.public_id == target), None
                )
                if (
                    not permission
                    or not permission.get("moderate")
                    or other is None
                    or other == uid
                    or (other == permission.get("owner_uid") and not permission.get("owner"))
                ):
                    return "MEDIA_DENIED"
                # A one-shot request, bound to the current media endpoint and
                # visible peer. No persistent user-level moderation lock.
                if not frame["muted"]:
                    return "MEDIA_DENIED"
                target_endpoint = session.endpoints.get(other)
                if (
                    not own
                    or own.connection != connection
                    or not target_endpoint
                    or tuple(sorted((uid, other))) not in session.pairs
                ):
                    return "MEDIA_STALE_PEER"
                if target_endpoint.mute_request is None and target_endpoint.microphone:
                    target_endpoint.mute_request = token_hex(16)
                    target_endpoint.microphone = False
                return None
            if kind == "media.mute_ack" and set(frame) == {"type", "request_id"}:
                if not own or own.connection != connection:
                    return "MEDIA_JOIN_REQUIRED"
                request = frame["request_id"]
                if not isinstance(request, str) or not ID.fullmatch(request):
                    return "MEDIA_INVALID"
                if own.mute_request == request:
                    own.microphone = False
                    own.mute_request = None
                return None
            if kind == "media.tracks" and set(frame) in (
                {"type", "microphone", "camera"},
                {"type", "microphone", "camera", "video_format"},
            ):
                if not own or own.connection != connection:
                    return "MEDIA_JOIN_REQUIRED"
                if type(frame["microphone"]) is not bool or type(frame["camera"]) is not bool:
                    return "MEDIA_INVALID"
                video_format = frame.get("video_format", "normal")
                if not isinstance(video_format, str) or video_format not in {
                    "normal",
                    "chroma",
                    "fallback",
                }:
                    return "MEDIA_INVALID"
                if not frame["camera"] and video_format != "normal":
                    return "MEDIA_INVALID"
                own.microphone = frame["microphone"] and own.mute_request is None
                own.camera = frame["camera"]
                own.video_format = video_format
                return None
            if kind != "media.signal" or set(frame) != {"type", "target", "pair", "signal"}:
                return "MEDIA_INVALID"
            if not own or own.connection != connection:
                return "MEDIA_JOIN_REQUIRED"
            target, pair, signal = frame["target"], frame["pair"], frame["signal"]
            if (
                not isinstance(target, str)
                or not ID.fullmatch(target)
                or not isinstance(pair, str)
                or not ID.fullmatch(pair)
                or not valid_signal(signal)
            ):
                return "MEDIA_INVALID"
            other = next(
                (key for key, ep in session.endpoints.items() if ep.public_id == target), None
            )
            if (
                other is None
                or other == uid
                or session.pairs.get(tuple(sorted((uid, other)))) != pair
            ):
                return "MEDIA_STALE_PEER"
            key = tuple(sorted((uid, other)))
            if not permits_signal(session.pair_layouts[key], signal):
                return "MEDIA_INVALID"
            now = self.hub.clock()
            if now - own.window_start >= 60:
                own.window_start, own.count = now, 0
            pending = session.endpoints[other].inbox
            message = {
                "type": "media.signal",
                "from": own.public_id,
                "pair": pair,
                "signal": signal,
            }
            if (
                own.count >= MAX_SIGNALS
                or len(pending) >= MAX_PENDING
                or sum(len(json.dumps(item, ensure_ascii=True)) for item in pending)
                + len(json.dumps(message, ensure_ascii=True))
                > MAX_QUEUE_BYTES
            ):
                return "MEDIA_BUSY"
            own.count += 1
            pending.append(message)
            return None


def valid_signal(signal: Any) -> bool:
    if not isinstance(signal, dict):
        return False
    kind = signal.get("kind")
    if kind in ("offer", "answer"):
        return (
            set(signal) == {"kind", "sdp"}
            and isinstance(signal["sdp"], str)
            and 1 <= len(signal["sdp"].encode("utf-8")) <= MAX_SDP
        )
    if kind != "ice" or set(signal) != {"kind", "candidate", "sdpMid", "sdpMLineIndex"}:
        return False
    candidate, mid, index = signal["candidate"], signal["sdpMid"], signal["sdpMLineIndex"]
    return (
        isinstance(candidate, str)
        and 0 < len(candidate) <= 2048
        and (mid is None or isinstance(mid, str) and len(mid) <= 64)
        and (index is None or type(index) is int and 0 <= index <= 16)
        and (mid is not None or index is not None)
    )
