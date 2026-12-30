"""Shared launch policy. No provider I/O, ACL decisions or game mutations.

The space runtime calls these functions under its existing admission fence.
A published condition version is independent of roster/transport revisions.
"""

from json import dumps


PUBLIC_SPECTATOR_MODES = frozenset({"public_board", "public_summary"})


def canonical_configuration(configuration):
    return dumps(configuration.model_dump(mode="json"), sort_keys=True)


def material_configuration(configuration):
    """Only reviewed setup fields may be excluded. Unknown module versions fail closed."""
    value = configuration.model_dump(mode="json")
    ref = value["module"]
    if (
        ref["module_id"] == "preferans"
        and ref["module_version"] == "0.2.0"
        and ref["contract_version"] == 1
        and ref["state_schema_version"] == 2
        and ref["rules_schema_version"] == 2
    ):
        # The live PreferansTable ranking_config also excludes dealer.
        value["config"].pop("dealer", None)
    return value


def condition_changes(previous, current):
    """Exact, type-sensitive differences from the viewer's last accepted conditions.

    Treat arrays atomically; never compare True and 1 as equal. Missing differs
    from explicit null. Both inputs are normalized, bounded LobbyConfiguration.
    """
    if previous is None or current is None:
        return []
    result = []

    def walk(before, after, path):
        if isinstance(before, dict) and isinstance(after, dict):
            for key in sorted(before.keys() | after.keys()):
                if key in before and key in after:
                    walk(before[key], after[key], [*path, key])
                else:
                    result.append(
                        {
                            "path": [*path, key],
                            "before_present": key in before,
                            "after_present": key in after,
                            "before": before.get(key),
                            "after": after.get(key),
                        }
                    )
        elif dumps(before, sort_keys=True) != dumps(after, sort_keys=True):
            result.append(
                {
                    "path": path,
                    "before_present": True,
                    "after_present": True,
                    "before": before,
                    "after": after,
                }
            )

    walk(material_configuration(previous), material_configuration(current), [])
    return result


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
