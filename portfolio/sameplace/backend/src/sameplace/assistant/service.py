"""Authorization and quota reservation precede every provider call."""

from time import time

from ..experience.actions import reserve
from ..rooms.service import RoomError, RoomService, require
from .context import build_request, room_context
from .models import Turn
from .policies import Limits
from .ports import RuleRegistry


class AssistantService:
    def __init__(
        self, store, hub, memory, provider, limits=None, rules=None, now=None, activity_context=None
    ):
        self.store = store
        self.hub = hub
        self.memory = memory
        self.provider = provider
        self.limits = limits or Limits()
        self.rules = rules or RuleRegistry()
        self.activity_context = activity_context
        self.now = now or (lambda: int(time() * 1000))
        self.rooms = RoomService(store, self.now)

    def consent(self, actor, slug, command):
        self.store.run(lambda unit: self.rooms.authorized_room(unit, slug, actor))
        meeting_id, changed = self.hub.assistant_consent(slug, actor.uid, command.enabled)
        if changed and not command.enabled:
            self.memory.clear_meeting(meeting_id)
        return {"enabled": command.enabled}

    def ask(self, actor, slug, command):
        require(self.provider is not None, 503, "ASSISTANT_DISABLED")
        presence = self.hub.assistant_context(slug, actor.uid)
        key = (actor.uid, presence["meeting_id"], presence["room_id"])
        consent_scope = frozenset(
            uid for uid, _, allowed in presence["people"] if allowed and uid != actor.uid
        )
        with self.memory.conversation(key, consent_scope) as (history, epoch):

            def authorize(unit):
                room = self.rooms.authorized_room(unit, slug, actor)
                context = room_context(unit, room, actor.uid, presence, self.rules)
                if self.activity_context is not None:
                    # Actual session context overrides the catalogue selection.
                    game = self.activity_context(unit, room, actor.uid, presence)
                    context["activity_proposal"] = context.pop("activity", None)
                    context["verified_rules"] = None
                    context["active_game"] = game
                request = build_request(context, history, command.question, self.limits)
                reserve(
                    unit,
                    "assistant",
                    actor.uid,
                    command.request_id,
                    self.now(),
                    limits=(self.limits.per_user, self.limits.daily),
                )
                return request

            request = self.store.run(authorize)
            # Do not send a stale context when presence, location or name consent changed.
            require(self.hub.assistant_context(slug, actor.uid) == presence, 409, "RETRY_REALTIME")
            try:
                answer = self.provider(request)
                if not isinstance(answer, str) or not answer.strip():
                    raise ValueError("Empty provider result")
            except Exception as exc:
                raise RoomError(503, "ASSISTANT_UNAVAILABLE") from exc
            answer = answer.strip()[:2000]
            self.store.run(lambda unit: self.rooms.authorized_room(unit, slug, actor))
            require(self.hub.assistant_context(slug, actor.uid) == presence, 409, "RETRY_REALTIME")
            self.memory.append(key, epoch, history, Turn(command.question, answer), consent_scope)
            return {"answer": answer}
