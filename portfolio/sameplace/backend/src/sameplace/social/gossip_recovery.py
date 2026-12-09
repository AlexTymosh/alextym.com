"""Meeting-local return grants for the exact still-live private conversation.

All calls are serialized by Hub.lock. Tokens identify an accepted membership;
only fresh authenticated room authorization and a live transition proof can use
one. No durable storage, no resurrection of an empty conversation.
"""

from dataclasses import dataclass, field
from uuid import uuid4

RETURN_SECONDS = 120
MAX_RETURNS = 10


@dataclass(repr=False)
class GossipRecovery:
    conversation: str | None = None
    inside: dict[str, str] = field(default_factory=dict)
    departed: dict[str, tuple[str, float]] = field(default_factory=dict)

    def clear(self):
        self.conversation = None
        self.inside.clear()
        self.departed.clear()

    def revoke(self, uid):
        self.inside.pop(uid, None)
        self.departed.pop(uid, None)

    def forget_return(self, uid):
        self.departed.pop(uid, None)

    def accepts(self, proposal_id):
        return self.conversation in {None, proposal_id}

    def enter(self, uid, proposal_id):
        # Caller has checked the actual addressed pending invitation.
        if not self.accepts(proposal_id):
            raise ValueError("Conversation changed")
        self.conversation = proposal_id
        self.departed.pop(uid, None)
        self.inside[uid] = uuid4().hex

    def disconnect(self, uid, now):
        token = self.inside.pop(uid, None)
        self.departed.pop(uid, None)
        if token is not None:
            if len(self.departed) >= MAX_RETURNS:
                self.departed.pop(next(iter(self.departed)))
            self.departed[uid] = (token, now + RETURN_SECONDS)

    def sync(self, locations, now):
        # Deliberately fail closed when the last participant leaves. Even an
        # outstanding invitation cannot resurrect its prior recovery grants.
        active = {uid for uid, location in locations.items() if location == "gossip"}
        if not active:
            self.clear()
            return
        for uid in list(self.inside):
            if uid not in active:
                self.revoke(uid)
        for uid, (_, expires) in list(self.departed.items()):
            if expires <= now or locations.get(uid) not in {None, "lounge"}:
                self.departed.pop(uid, None)

    def metadata(self, uid, location, now):
        if location == "gossip" and uid in self.inside:
            return {"state": "inside", "id": self.inside[uid]}
        pending = self.departed.get(uid)
        if location == "lounge" and pending and pending[1] > now and self.conversation:
            return {"state": "available", "id": pending[0]}
        return None

    def recover(self, uid, token, now):
        # Caller must still verify current lounge scope, admission and ACL.
        pending = self.departed.get(uid)
        if not self.conversation or not pending or pending[0] != token or pending[1] <= now:
            return False
        del self.departed[uid]
        # A recovery grants a new membership, so the old browser hint cannot
        # later authorize another return even in the same conversation.
        self.inside[uid] = uuid4().hex
        return True
