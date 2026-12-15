"""Approved handoff decision matrix, without Hub/transport side effects."""

from dataclasses import replace

import pytest

from sameplace.decor.music_handoff import HandoffDecision as D
from sameplace.decor.music_handoff import HandoffFacts, decide_handoff


BASE = HandoffFacts(
    committed_move=True,
    same_meeting=True,
    source_location="lounge",
    destination_location="activity-id",
    destination_empty=True,
    destination_configured=False,
    first_entrant_confirmed=True,
    source_kind="live_radio",
    source_desired="playing",
    source_ready=True,
    source_authorized=True,
)


@pytest.mark.parametrize(
    ("changes", "expected"),
    [
        ({}, D.INHERIT_RADIO),
        ({"source_location": "activity-id", "destination_location": "lounge"}, D.INHERIT_RADIO),
        ({"source_kind": "personal", "entrant_is_owner": True}, D.PREPARE_PERSONAL),
        ({"source_kind": "personal"}, D.RESERVE_RADIO),
        ({"destination_configured": True}, D.PRESERVE_DESTINATION),
        ({"destination_empty": False}, D.PRESERVE_DESTINATION),
        (
            {"source_kind": "personal", "entrant_is_owner": True, "destination_configured": True},
            D.PRESERVE_DESTINATION,
        ),
        ({"source_location": "gossip"}, D.NO_TRANSFER),
        ({"destination_location": "gossip"}, D.NO_TRANSFER),
        ({"same_meeting": False}, D.NO_TRANSFER),
        ({"committed_move": False}, D.NO_TRANSFER),
        ({"destination_location": "lounge"}, D.NO_TRANSFER),
        ({"destination_location": ""}, D.NO_TRANSFER),
        ({"source_location": ""}, D.NO_TRANSFER),
        ({"source_authorized": False}, D.NO_TRANSFER),
        ({"source_kind": "personal", "source_authorized": False}, D.NO_TRANSFER),
        ({"source_kind": "none"}, D.NO_TRANSFER),
        ({"source_desired": "stopped"}, D.NO_TRANSFER),
        ({"source_desired": "paused"}, D.INHERIT_RADIO),
        ({"source_kind": "personal", "source_desired": "paused"}, D.RESERVE_RADIO),
        (
            {"source_kind": "personal", "source_desired": "paused", "entrant_is_owner": True},
            D.PREPARE_PERSONAL,
        ),
        ({"source_ready": False}, D.UNRESOLVED),
        ({"first_entrant_confirmed": False}, D.UNRESOLVED),
        ({"source_kind": "recorded"}, D.UNRESOLVED),
    ],
)
def test_approved_handoff_policy(changes, expected):
    assert decide_handoff(replace(BASE, **changes)) is expected


def test_later_owner_cannot_override_first_entrants_choice():
    first = replace(BASE, source_kind="personal")
    assert decide_handoff(first) is D.RESERVE_RADIO
    later = replace(
        first, entrant_is_owner=True, destination_empty=False, destination_configured=True
    )
    assert decide_handoff(later) is D.PRESERVE_DESTINATION
