"""Existing-Hub adapter for a future composition; no new socket or provider.

The adapter is intentionally not enabled by the production composition yet. It
must be exercised with the actual room reauthorization and media baseline before
activation. Never hold the Hub lock across a transaction or external callback.
"""

from ..rooms.service import require
from .host import MeetingProof
from .spaces import space_members
from .social_locations import joined_space


class HubPresence:
    def __init__(self, hub, process_id, *, spaces=False):
        self.hub = hub
        self.process_id = process_id
        self.spaces = spaces

    def capture(self, slug, uid, connection):
        with self.hub.lock:
            require(self.hub.alive(slug, uid, connection), 409, "JOIN_MEETING_REQUIRED")
            meeting = self.hub.meetings[slug]
            scope = (
                (
                    joined_space(meeting, meeting.people[uid].public_id)
                    or getattr(meeting, "activity_space", None)
                )
                if self.spaces
                else None
            )
            return MeetingProof(
                room_id=meeting.room_id,
                meeting_id=meeting.id,
                process_id=self.process_id,
                connections=tuple(
                    sorted(
                        (key, tuple(sorted(person.connections)))
                        for key, person in meeting.people.items()
                    )
                ),
                connection=connection,
                scope_members=tuple(sorted(space_members(meeting, scope))) if self.spaces else None,
                scope_id=scope.id if self.spaces and scope else None,
                departed_public_ids=scope.confirmed_departures() if self.spaces and scope else (),
                scope_activity=scope.activity_id if self.spaces and scope else None,
            )

    def verify(self, slug, uid, proof):
        latest = self.capture(slug, uid, proof.connection)
        require(
            latest.room_id == proof.room_id and latest.meeting_id == proof.meeting_id,
            409,
            "RETRY_REALTIME",
        )
        return latest
