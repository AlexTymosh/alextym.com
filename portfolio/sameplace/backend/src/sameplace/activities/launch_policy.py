"""Shared launch policy. No provider I/O, ACL decisions or game mutations.

The space runtime calls these functions under its existing admission fence.
A published condition version is independent of roster/transport revisions.
"""

from json import dumps


PUBLIC_SPECTATOR_MODES = frozenset({"public_board", "public_summary"})


def canonical_configuration(configuration):
    return dumps(configuration.model_dump(mode="json"), sort_keys=True)


def invitation_error(configuration, current_revision, accepted_revision, role, bound):
    """Return a stable error before any durable grant or location transition."""
    if configuration is None or accepted_revision != current_revision:
        return "STALE_VERSION"
    if role not in {"play", "watch"}:
        return "INVALID_REQUEST"
    if bound and role == "play":
        return "INVALID_ACTIVITY_PHASE"
    if role == "watch" and configuration.spectator_mode not in PUBLIC_SPECTATOR_MODES:
        return "NOT_SUPPORTED"
    return None


def default_selection(configuration, intents):
    """Never silently select a subset when there are more willing people than seats."""
    if configuration is None:
        return []
    willing = sorted(
        uid
        for uid, intent in intents.items()
        if intent == "play" and uid != configuration.game_master
    )
    return willing if len(willing) <= configuration.player_count else []


def ready_connections(participants, acknowledged, live_connections):
    """Return exact connections only when every selected controller is ready.

    All IDs/links are server supplied. A tab change or missing link fails closed.
    The host independently revalidates the result against MeetingProof.
    """
    selected = tuple(participants)
    if len(set(selected)) != len(selected) or not selected:
        return None
    result = {}
    for uid in selected:
        link = acknowledged.get(uid)
        if not link or tuple(live_connections.get(uid, ())) != (link,):
            return None
        result[uid] = link
    return result
