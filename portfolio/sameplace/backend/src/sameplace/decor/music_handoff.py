"""SP-UX handoff policy for authorized public location transitions.

Inputs are facts from the authorized server transition, never request fields.
A decision is not a grant, a media route, a playback command or a receipt.
"""

from dataclasses import dataclass
from enum import Enum
from typing import Literal


class HandoffDecision(str, Enum):
    NO_TRANSFER = "no_transfer"
    PRESERVE_DESTINATION = "preserve_destination"
    INHERIT_RADIO = "inherit_radio"
    RESERVE_RADIO = "reserve_radio"
    PREPARE_PERSONAL = "prepare_personal"
    UNRESOLVED = "unresolved"


@dataclass(frozen=True, slots=True)
class HandoffFacts:
    committed_move: bool
    same_meeting: bool
    source_location: str
    destination_location: str
    destination_empty: bool
    destination_configured: bool
    first_entrant_confirmed: bool
    source_kind: Literal["none", "live_radio", "recorded", "personal"]
    source_desired: Literal["playing", "paused", "stopped"]
    source_ready: bool
    source_authorized: bool
    entrant_is_owner: bool = False


def decide_handoff(facts: HandoffFacts) -> HandoffDecision:
    """Decide only approved cases, without I/O or any state mutation.

    PREPARE_PERSONAL requires fresh destination membership, consent, catalogue,
    revision and media checks before playback. RESERVE_RADIO uses the existing
    validated reserve selection; it is not a request to play a specific URL.
    UNRESOLVED deliberately makes no runtime decision for unapproved cases.
    """
    if (
        not facts.committed_move
        or not facts.same_meeting
        or not facts.source_location
        or not facts.destination_location
        or facts.source_location == facts.destination_location
        or "gossip" in (facts.source_location, facts.destination_location)
    ):
        return HandoffDecision.NO_TRANSFER
    if facts.destination_configured or not facts.destination_empty:
        return HandoffDecision.PRESERVE_DESTINATION
    if not facts.first_entrant_confirmed:
        return HandoffDecision.UNRESOLVED
    if facts.source_kind == "none" or facts.source_desired == "stopped":
        return HandoffDecision.NO_TRANSFER
    if not facts.source_authorized:
        return HandoffDecision.NO_TRANSFER
    if facts.source_desired not in {"playing", "paused"} or not facts.source_ready:
        return HandoffDecision.UNRESOLVED
    if facts.source_kind == "live_radio":
        return HandoffDecision.INHERIT_RADIO
    if facts.source_kind == "personal":
        if facts.entrant_is_owner:
            return HandoffDecision.PREPARE_PERSONAL
        return HandoffDecision.RESERVE_RADIO
    return HandoffDecision.UNRESOLVED
