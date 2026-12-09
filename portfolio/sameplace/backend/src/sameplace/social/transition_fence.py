"""Meeting-local transition receipt and expected-source check, under Hub.lock.

Receipts contain only a digest, never a previous private projection. A receipt
cannot authorize a new connection or meeting. Admission remains server-owned.
"""

from dataclasses import dataclass, field
from hashlib import sha256

MAX_RECEIPTS = 64


def digest(family, action, body):
    return sha256((family + "\0" + action + "\0" + body).encode()).hexdigest()


@dataclass(repr=False)
class TransitionLedger:
    receipts: dict[str, str] = field(default_factory=dict)

    def inspect(self, proof, meeting_id, connections, membership, fingerprint):
        if proof.meeting_id != meeting_id or proof.connection_id not in connections:
            return "revoked"
        previous = self.receipts.get(proof.request_id)
        if previous is not None:
            return "replayed" if previous == fingerprint else "conflict"
        if membership != (proof.location_id, proof.membership_id):
            return "stale"
        return "new"

    def commit(self, request_id, fingerprint):
        self.receipts[request_id] = fingerprint
        if len(self.receipts) > MAX_RECEIPTS:
            del self.receipts[next(iter(self.receipts))]


def classify_location(value):
    if value in {"lounge", "table", "gossip"}:
        return value
    return "activity"
