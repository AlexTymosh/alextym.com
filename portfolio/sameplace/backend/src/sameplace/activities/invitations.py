"""Targeted extension of the existing lobby; no second session or provider."""

from .lobby import NextGameLobby
from ..rooms.service import require
from ..social.service import blocked, profile, public_id


def invitation_people(unit, actor_uid, live_uids):
    own = profile(unit, actor_uid)
    result = {}
    for uid in live_uids:
        other = profile(unit, uid)
        if blocked(own, other):
            continue
        friend = (
            uid == actor_uid
            or own["friends"].get(uid) == other["friends"].get(actor_uid) == "accepted"
        )
        result[public_id(uid)] = {
            "skills": {
                k: v
                for k, v in other.get("skills", {}).items()
                if v in {"learn", "amateur", "professional"}
            }
            if friend
            else {},
            "uid": uid,
            "skills_visible": friend,
        }
    return result


class InvitationLobby(NextGameLobby):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.recipients = set()
        self.sender = None
        self.isolate = False
        self.rules_label = "catalogue.rules_custom"

    def invite(self, participant, expected, config, recipients, isolate, rules_label):
        with self.lock:
            self._expire()
            self._version(expected)
            require(not self.proposal, 409, "PROPOSAL_INVALID")
            require(
                bool(recipients)
                and len(set(recipients)) == len(recipients)
                and set(recipients) <= set(self.people),
                422,
                "INVALID_ROSTER",
            )
            require(
                len(recipients) >= config.player_count + int(config.game_master is not None),
                422,
                "INVALID_ROSTER",
            )
            require(
                config.game_master is None or config.game_master in recipients,
                422,
                "INVALID_ROSTER",
            )
            self.propose(participant, expected, organizer=True, roster=config)
            self.recipients = set(recipients)
            self.sender = participant
            self.isolate = isolate
            self.rules_label = rules_label
            self.intents = dict.fromkeys(self.recipients, "undecided")

    def reconcile(self, people, *, active_game):
        with self.lock:
            super().reconcile(people, active_game=active_game)
            if self.proposal:
                self.recipients.intersection_update(self.people)
                self.intents = {k: v for k, v in self.intents.items() if k in self.recipients}
                if self.sender not in self.people and self.promoting is None:
                    self.clear()

    def clear(self):
        with self.lock:
            if self.proposal is not None and self.promoting is None:
                self.proposal = None
                self.intents.clear()
                self.selected.clear()
                self.recipients.clear()
                self.revision += 1

    def cancel(self, participant, expected, organizer):
        with self.lock:
            self._expire()
            self._version(expected)
            require(organizer and participant in self.people)
            self.clear()

    def intent(self, participant_id, expected, intent):
        with self.lock:
            self._expire()
            self._version(expected)
            require(
                self.proposal is not None and participant_id in self.recipients,
                404,
                "LOBBY_NOT_FOUND",
            )
            config = self.proposal["roster"]
            require(intent in {"play", "company", "watch"}, 422, "INVALID_REQUEST")
            require(
                intent != "watch" or config.spectator_mode in {"public_summary", "public_board"},
                422,
                "NOT_SUPPORTED",
            )
            self.intents[participant_id] = intent
            if intent != "play" and participant_id in self.selected:
                self.selected.remove(participant_id)
            self.revision += 1

    def promote(self, participant_id, expected, *, organizer, create):
        def checked(command):
            # The base lobby freezes the proposal during this callback.
            require(
                command.game_master is None or self.intents.get(command.game_master) == "play",
                409,
                "PLAYERS_NOT_READY",
            )
            return create(command)

        return super().promote(participant_id, expected, organizer=organizer, create=checked)

    def pending(self, participant):
        with self.lock:
            self._expire()
            if (
                self.proposal
                and participant in self.recipients
                and self.intents.get(participant) == "undecided"
            ):
                return self.proposal["id"]
            return None

    def snapshot(self, participant_id, organizer=False):
        with self.lock:
            result = super().snapshot(participant_id)
            invited = participant_id in self.recipients and self.proposal is not None
            visible = bool(self.proposal and (invited or organizer))
            if not visible:
                result.update(
                    proposal_id=None, configuration=None, configured=False, promoting=False
                )
            if not organizer:
                result["people"] = [
                    dict(row, intent="undecided", selected=False)
                    if row["id"] != participant_id
                    else row
                    for row in result["people"]
                ]
            result.update(
                invited=invited,
                my_intent=self.intents.get(participant_id, "undecided") if invited else "undecided",
                rules_label=self.rules_label if visible else None,
                isolate=self.isolate if visible else False,
                invitation_ids=sorted(self.recipients) if organizer and visible else [],
            )
            return result
