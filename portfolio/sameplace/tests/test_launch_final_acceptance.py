"""L15-L17/L22: production Preferans module through the real scoped ActivityHost.

The store and identities are synthetic. No state/score injection and no production IO.
"""

import json
from copy import deepcopy
from dataclasses import replace
from uuid import uuid4

import pytest
from sameplace.activities import persistence as p
from sameplace.activities.host import ActivityHost
from sameplace.activities.registry import module_ref
from sameplace.activities.session_models import CreateSession, SessionIntent
from sameplace.contracts.activity_runtime import ActivityCommand
from sameplace.games.preferans_activity.registration import production_configuration
from sameplace.games.preferans_activity.table import PreferansTable
from sameplace.rooms import child_rooms
from sameplace.rooms.service import RoomError

from test_activity_host import World

PLAYERS = ("alice", "bob", "carol")
MEMBERS = (*PLAYERS, "dave")
BID = {"bid": {"kind": "regular", "level": 7, "suit": "H"}}


class TableWorld:
    def __init__(self, spectator_mode="public_board"):
        self.world = World()
        registry, access = production_configuration()
        self.host = ActivityHost(
            self.world.store,
            registry,
            access,
            now=lambda: self.world.clock,
            process_id=self.world.host.process_id,
        )
        self.world.host = self.host
        self.ref = module_ref(PreferansTable().manifest())
        self.scope = uuid4().hex
        self.room = self.world.proof("alice").room_id
        self.aid = None
        self.store.run(
            lambda unit: child_rooms.create(
                unit,
                self.room,
                self.scope,
                self.ref.model_dump(mode="json"),
                p.public_id("alice"),
                [p.public_id(uid) for uid in MEMBERS],
                True,
            )
        )
        request = CreateSession(
            request_id=uuid4().hex,
            module=self.ref,
            config={"dealer": 2, "parameters": {"pool_target": 20}},
            participants=[p.public_id(uid) for uid in PLAYERS],
            spectator_mode=spectator_mode,
        )
        self.aid = self.host.create(
            self.world.actor("alice"), "friday", request, self.proof("alice"), start=True
        )["activity_id"]

    @property
    def store(self):
        return self.world.store

    @property
    def record(self):
        return self.world.record(self.aid)

    def proof(self, uid, *, absent=None):
        return replace(
            self.world.proof(uid),
            connections=tuple((name, (name + "_one",)) for name in MEMBERS if name != absent),
            scope_members=MEMBERS,
            scope_id=self.scope,
            scope_activity=self.aid,
        )

    def view(self, uid):
        return self.host.view(self.world.actor(uid), "friday", self.aid, self.proof(uid))

    def intent_request(self, action, **fields):
        return SessionIntent(
            request_id=uuid4().hex,
            activity_id=self.aid,
            expected_revision=self.record["revision"],
            action=action,
            **fields,
        )

    def intent(self, uid, action, *, proof=None, command=None, **fields):
        return self.host.lifecycle(
            self.world.actor(uid),
            "friday",
            command if command is not None else self.intent_request(action, **fields),
            proof if proof is not None else self.proof(uid),
        )

    def move(self, uid, action, payload=None):
        view = self.view(uid)
        assert action in [row.action for row in view.actions]
        command = ActivityCommand(
            request_id=uuid4().hex,
            activity_id=self.aid,
            expected_revision=view.revision,
            controller_generation=view.controller_generation,
            module=self.ref,
            action=action,
            payload=payload or {},
        )
        return self.host.command(self.world.actor(uid), "friday", command, self.proof(uid))

    def settled_then_unfinished(self):
        # Seven hearts, both opponents pass: a genuine completed deal, followed
        # by the next server-triggered deal and one genuine unfinished bid.
        first = self.view("alice").view["first_hand"]
        a, b, c = (PLAYERS[(first + n) % 3] for n in range(3))
        self.move(a, "bid", BID)
        self.move(b, "pass")
        self.move(c, "pass")
        self.move(a, "discard", {"cards": self.view(a).view["discard_options"][:2]})
        self.move(a, "declare", BID)
        self.move(b, "defense", {"decision": "pass"})
        self.move(c, "defense", {"decision": "pass"})
        assert self.view(a).view["score"]["settled_rounds"] == 1
        self.world.clock = self.record["deadline_ms"]
        assert self.host.finalize_deadline(
            self.world.actor("alice"),
            "friday",
            self.proof("alice"),
            self.aid,
            self.record["revision"],
        )
        first = self.view("alice").view["first_hand"]
        self.move(PLAYERS[first], "bid", BID)
        assert self.view(a).view["score"]["settled_rounds"] == 1

    def result(self):
        return self.store.records.get("activity_result_" + self.aid)

    def rankings(self):
        return {
            k: deepcopy(v) for k, v in self.store.records.items() if k.startswith("activity_rank_")
        }

    def election(self, uid):
        position = PLAYERS.index(uid)
        return {
            str(row["from"]): 0
            for row in self.record["vote"]["preview"]["punch_choices"]
            if row["to"] == position and row["replacement"] is None
        }


@pytest.mark.parametrize("spectator_mode", ["public_board", "social_only"])
def test_real_three_player_rated_finish_once_and_private_result(spectator_mode):
    t = TableWorld(spectator_mode)
    t.settled_then_unfinished()
    score = t.view("alice").view["score"]
    assert sum(score["pool"]) > 0 and not score["closed"]
    snapshot = deepcopy(t.store.records["activity_state_" + t.aid])
    t.intent("alice", "early_rated_propose")
    preview = deepcopy(t.record["vote"]["preview"])
    assert preview["rounds"] == 1 and preview["score"]["pool"] == score["pool"]
    assert sum(row["net_vists"] for row in preview["players"]) == 0
    assert t.record["vote"]["eligible"] == list(PLAYERS)
    spectator = t.host.view(
        t.world.actor("dave"), "friday", t.aid, t.proof("dave"), live_packet=True
    )
    assert not spectator["session"]["can_vote"]
    assert spectator["session"]["early_rated_preview"] is None
    with pytest.raises(RoomError):
        t.intent("dave", "early_rated_accept")
    for uid in PLAYERS[:2]:
        t.intent(uid, "early_rated_accept", early_rated_choices=t.election(uid))
        assert t.record["lifecycle"] == "running"
        assert t.result() is None and not t.rankings()
    request = t.intent_request("early_rated_accept", early_rated_choices=t.election("carol"))
    first = t.intent("carol", "early_rated_accept", command=request)
    assert t.record["lifecycle"] == "completed"
    saved = deepcopy(t.result())
    ranks = t.rankings()
    assert saved["completion_mode"] == "early_rated"
    result = json.loads(saved["result_json"])
    assert result["reason"] == "early_rated" and result["rounds"] == 1
    assert result["ledger_sha256"] == preview["ledger_sha256"]
    assert result["punches_confirmed"]
    assert len(ranks) == 6 and all(row["games"] == 1 for row in ranks.values())
    assert sum(row["metrics"]["net_vists"] for row in ranks.values()) == 0
    assert t.intent("carol", "early_rated_accept", command=request) == first
    assert t.result() == saved and t.rankings() == ranks
    assert t.store.records["activity_state_" + t.aid] == snapshot
    assert all(t.store.records[p.lock_key(uid)]["activity_id"] is None for uid in PLAYERS)
    assert t.store.records["activity_index_" + t.room]["active"] is None
    for uid in PLAYERS:
        view = t.view(uid)
        assert not view.actions
        assert view.view["final_settlement"] == result
        assert not {"hand", "discard_options", "widow", "game_json", "command_choices"} & set(
            view.view
        )
    view = t.view("dave")
    if spectator_mode == "social_only":
        assert view.view == {}
    else:
        assert view.view["final_settlement"] == result
        assert "hand" not in view.view
    child = t.store.run(lambda unit: child_rooms.by_session(unit, t.room, t.aid))
    assert child["id"] == t.scope


@pytest.mark.parametrize("reason", ["decline", "timeout", "absent", "move"])
def test_real_vote_never_completes_without_current_unanimity(reason):
    t = TableWorld()
    t.intent("alice", "early_rated_propose")
    t.intent("alice", "early_rated_accept", early_rated_choices=t.election("alice"))
    if reason == "decline":
        t.intent("bob", "early_rated_decline")
    elif reason == "timeout":
        t.world.clock += 120_000
    elif reason == "absent":
        before = deepcopy(t.record)
        with pytest.raises(RoomError):
            t.intent(
                "bob",
                "early_rated_accept",
                proof=t.proof("bob", absent="carol"),
                early_rated_choices=t.election("bob"),
            )
        assert t.record == before
        assert t.record["vote"]["eligible"] == list(PLAYERS)
        assert t.result() is None and not t.rankings()
        return
    else:
        first = t.view("alice").view["first_hand"]
        t.move(PLAYERS[first], "bid", BID)
    before = deepcopy(t.record)
    with pytest.raises(RoomError):
        t.intent("bob", "early_rated_accept", early_rated_choices={})
    assert t.record == before
    assert t.record["lifecycle"] == "running"
    assert t.result() is None and not t.rankings()


def test_penalty_clock_and_rated_vote_never_overlap():
    t = TableWorld()
    first = t.view("alice").view["first_hand"]
    initiator = PLAYERS[(first + 1) % 3]
    t.move(initiator, "counter_start")
    assert t.record["deadline_ms"] is not None
    before = deepcopy(t.record)
    packet = t.host.view(
        t.world.actor("alice"), "friday", t.aid, t.proof("alice"), live_packet=True
    )
    assert not packet["session"]["early_rated_available"]
    with pytest.raises(RoomError, match="NOT_SUPPORTED"):
        t.intent("alice", "early_rated_propose")
    assert t.record == before
    t.move(initiator, "counter_cancel")
    assert t.record["deadline_ms"] is None
    t.intent("alice", "early_rated_propose")
    assert t.record["vote"]["kind"] == "early_rated"
    t.world.clock += 100_000
    t.move(initiator, "counter_start")
    assert t.record["vote"] is None
    assert t.record["deadline_ms"] == t.world.clock + 180_000
    assert t.view("alice").view["score"]["hill"] == [0, 0, 0]
    assert t.result() is None and not t.rankings()
