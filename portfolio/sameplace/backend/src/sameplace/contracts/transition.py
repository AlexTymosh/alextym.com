"""Optional migration envelope for explicit room transitions."""

from typing import Literal

from .activity import Contract
from .activity_runtime import OpaqueId, RequestId


class TransitionProof(Contract):
    request_id: RequestId
    meeting_id: OpaqueId
    connection_id: OpaqueId
    membership_id: OpaqueId
    location_id: Literal["lounge", "table", "gossip"] | OpaqueId
