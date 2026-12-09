"""Room SDK: one viewer-scoped source of truth for media admission.

Call under Hub.lock. The scope is a projection, not an admission credential.
"""

from ..activities.spaces import channel

SCOPE_PROTOCOL = 2


def same_scope(meeting, left, right):
    return channel(meeting, left) == channel(meeting, right)


def project_media_scope(meeting, uid):
    location = channel(meeting, uid)
    return {
        "protocol": SCOPE_PROTOCOL,
        "location_id": location,
        "revision": meeting.sequence,
        "peers": sorted(
            person.public_id
            for other, person in meeting.people.items()
            if other != uid and same_scope(meeting, uid, other)
        ),
    }
