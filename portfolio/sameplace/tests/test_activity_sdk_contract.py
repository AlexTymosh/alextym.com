"""SDK contract and deterministic engine tests, deliberately not a public game."""

import json
from dataclasses import replace
from pathlib import Path

import pytest
from pydantic import ValidationError

from sameplace.activities.ports import (
    ActivityError,
    CommandContext,
    SemanticEvent,
    Transition,
    Viewer,
)
from sameplace.activities.registry import (
    Access,
    PRODUCTION_REGISTRY,
    Registration,
    Registry,
    module_ref,
)
from sameplace.contracts.activity import ActivityManifest
from sameplace.contracts.activity_runtime import (
    ActivityCommand,
    AuthorizedView,
    CommandReceipt,
    PresentationDescriptor,
    bounded_json,
)

from activity_contract_types import generate


class FixtureModule:
    """Two-seat deterministic synthetic counter; secrets are present only in private state."""

    def __init__(self, version="1.0.0"):
        self.version = version

    def manifest(self):
        return ActivityManifest.model_validate(
            {
                "module_id": "fixture_table",
                "module_version": self.version,
                "contract_version": 1,
                "state_schema_version": 1,
                "rules_schema_version": 1,
                "display_name_key": "activities.fixture_table.title",
                "kind": "turn_based",
                "players": {"min": 2, "max": 2, "allowed": [2]},
                "roles": {"game_master": "none"},
                "capabilities": {
                    "pause": False,
                    "resume": False,
                    "spectators": True,
                    "bots": False,
                    "replace_controller": False,
                    "rankings": False,
                    "hidden_information": True,
                    "reconnect": True,
                },
                "spectator_modes": ["social_only", "public_summary", "public_board"],
                "layout_profiles": ["two_seats"],
                "supported_locales": ["ru"],
                "supported_scene_surfaces": ["table"],
                "rules_schema_ref": "fixture_table.rules.v1",
                "ui_entrypoint_key": "fixture_flat",
            }
        )

    def validate_config(self, config, seats):
        if (
            set(config) != {"limit"}
            or type(config["limit"]) is not int
            or config["limit"] not in {2, 4}
            or len(seats) != 2
            or len(set(seats)) != 2
        ):
            raise ActivityError("INVALID_CONFIG")
        return config.copy()

    def create_state(self, config, seats, seed):
        config = self.validate_config(config, seats)
        return {
            "seats": list(seats),
            "turn": 0,
            "score": 0,
            "limit": config["limit"],
            "secrets": {seat: seed + ":" + seat for seat in seats},
        }

    def start(self, state, context):
        return Transition(state.copy())

    def legal_actions(self, state, viewer):
        if (
            viewer.role == "player"
            and state["score"] < state["limit"]
            and viewer.seat_id == state["seats"][state["turn"]]
        ):
            return ("increment",)
        return ()

    def apply_command(self, state, action, payload, context):
        if payload or action not in self.legal_actions(state, context.viewer):
            raise ActivityError("ILLEGAL_ACTION")
        new = {**state, "score": state["score"] + 1, "turn": 1 - state["turn"]}
        result = {"score": new["score"]} if new["score"] == new["limit"] else None
        return Transition(
            new,
            (SemanticEvent("score_changed", {"score": new["score"]}, "public"),),
            round_completed=True,
            result=result,
        )

    def project(self, state, viewer):
        if viewer.role == "spectator" and viewer.spectator_mode == "social_only":
            return {}
        result = {"score": state["score"], "turn": state["turn"]}
        if viewer.role == "player" and viewer.seat_id in state["seats"]:
            result["private"] = state["secrets"][viewer.seat_id]
        return result

    def encode(self, state):
        from copy import deepcopy

        return deepcopy(state)

    def decode(self, payload, version):
        if version != 1:
            raise ActivityError("MODULE_VERSION_UNAVAILABLE")
        return self.encode(payload)

    def rule_excerpt(self, config):
        return f"Increment until score reaches {config['limit']}."


def descriptor(mode="classic_2d", loader="fixture_flat"):
    return PresentationDescriptor(
        presentation_id=loader,
        mode_id=mode,
        adapter_version="1.0.0",
        host_contract_version=1,
        loader_key=loader,
        layout_profiles=["two_seats"],
        scene_surfaces=["table"],
    )


LOADERS = frozenset({"fixture_flat", "fixture_board"})
ALLOWED = Access(True, True, True, False)


def entry(module=None, **kwargs):
    return Registration(
        module or FixtureModule(), (descriptor(), descriptor("table_3d", "fixture_board")), **kwargs
    )


def command_data():
    return {
        "activity_id": "a" * 32,
        "request_id": "request_12345678",
        "expected_revision": 1,
        "controller_generation": 1,
        "module": module_ref(FixtureModule().manifest()).model_dump(),
        "action": "increment",
        "payload": {},
    }


def view_data():
    return {
        "activity_id": "a" * 32,
        "module": module_ref(FixtureModule().manifest()).model_dump(),
        "revision": 1,
        "lifecycle": "running",
        "role": "player",
        "viewer_seat_id": "seat_a",
        "controller_generation": 1,
        "seats": [
            {"seat_id": "seat_a", "order": 0, "participant_id": "b" * 32, "controller": "human"}
        ],
        "actions": [{"action": "increment"}],
        "view": {"score": 0},
    }


def test_generated_types_match_python_schema():
    target = Path(__file__).resolve().parents[1] / "frontend/src/activities/wire.generated.ts"
    assert target.read_text(encoding="utf-8") == generate()


def test_registry_empty_and_fixture_never_listed():
    assert PRODUCTION_REGISTRY.catalogue(lambda _: ALLOWED) == ()
    with pytest.raises(ActivityError, match="TEST_MODULE_FORBIDDEN"):
        Registry((entry(test_only=True),), trusted_loaders=LOADERS)
    registry = Registry((entry(test_only=True),), trusted_loaders=LOADERS, test_mode=True)
    ref = module_ref(FixtureModule().manifest())
    assert registry.catalogue(lambda _: ALLOWED) == ()
    assert len(registry.presentations(ref, ALLOWED)) == 2
    with pytest.raises(ActivityError, match="ACTIVITY_NOT_FOUND"):
        PRODUCTION_REGISTRY.activate(ref, ALLOWED)


@pytest.mark.parametrize(
    "access",
    [
        Access(False, True, True, True),
        Access(True, False, True, True),
        Access(True, True, False, False),
    ],
)
def test_access_conditions_are_independent(access):
    registry = Registry((entry(test_only=True),), trusted_loaders=LOADERS, test_mode=True)
    with pytest.raises(ActivityError, match="ACTIVITY_NOT_FOUND"):
        registry.activate(module_ref(FixtureModule().manifest()), access)


def test_exact_versions_and_retained_decoder():
    old = FixtureModule("0.9.0")
    new = FixtureModule()
    registry = Registry((entry(old, available_for_new=False), entry(new)), trusted_loaders=LOADERS)
    old_ref = module_ref(old.manifest())
    new_ref = module_ref(new.manifest())
    assert registry.resolve_saved(old_ref) is old
    assert registry.activate(new_ref, Access(True, True, False, True)) is new
    with pytest.raises(ActivityError, match="ACTIVITY_NOT_FOUND"):
        registry.activate(old_ref, ALLOWED)
    with pytest.raises(ActivityError, match="MODULE_VERSION_UNAVAILABLE"):
        registry.resolve_saved(new_ref.model_copy(update={"rules_schema_version": 2}))
    assert [item.module_version for item in registry.catalogue(lambda _: ALLOWED)] == ["1.0.0"]


def test_registry_rejects_duplicate_incompatible_and_unknown_loaders():
    with pytest.raises(ActivityError, match="DUPLICATE_MODULE"):
        Registry((entry(), entry()), trusted_loaders=LOADERS)
    with pytest.raises(ActivityError, match="UNKNOWN_LOADER"):
        Registry((entry(),), trusted_loaders=frozenset())
    original = entry()
    wrong = original.presentations[0].model_copy(update={"scene_surfaces": ["deck"]})
    with pytest.raises(ActivityError, match="INCOMPATIBLE_PRESENTATION"):
        Registry((replace(original, presentations=(wrong,)),), trusted_loaders=LOADERS)
    with pytest.raises(ActivityError, match="INVALID_PRESENTATION"):
        Registry(
            (replace(original, presentations=(descriptor(), descriptor())),),
            trusted_loaders=LOADERS,
        )
    with pytest.raises(ActivityError, match="MISSING_FALLBACK"):
        Registry(
            (replace(original, presentations=(descriptor("table_3d", "fixture_board"),)),),
            trusted_loaders=LOADERS,
        )


def test_capability_requires_actual_port():
    class Invalid(FixtureModule):
        def manifest(self):
            manifest = super().manifest()
            manifest.capabilities.bots = True
            return manifest

    with pytest.raises(ActivityError, match="INCOMPLETE_CAPABILITY"):
        Registry((entry(Invalid()),), trusted_loaders=LOADERS)


@pytest.mark.parametrize(
    "change",
    [
        {"role": "admin"},
        {"uid": "synthetic"},
        {"expected_revision": True},
        {"controller_generation": 0},
        {"activity_id": "../game"},
        {"action": "../move"},
        {"payload": {"x": "x" * 9000}},
        {"payload": {"__proto__": {}}},
        {"payload": {"x": float("nan")}},
        {"payload": {"x": 2**53}},
    ],
)
def test_invalid_command_envelopes(change):
    with pytest.raises(ValidationError):
        ActivityCommand.model_validate({**command_data(), **change})


def test_envelope_and_receipt_round_trip():
    command = ActivityCommand.model_validate(command_data())
    assert ActivityCommand.model_validate_json(command.model_dump_json()) == command
    receipt = CommandReceipt(
        activity_id=command.activity_id,
        request_id=command.request_id,
        revision=2,
        status="committed",
    )
    assert set(receipt.model_dump()) == {"activity_id", "request_id", "revision", "status"}


@pytest.mark.parametrize(
    "change",
    [
        {"role": "spectator"},
        {"viewer_seat_id": "missing"},
        {"controller_generation": None},
        {"lifecycle": "paused"},
        {"actions": [{"action": "increment"}, {"action": "increment"}]},
        {"seats": []},
        {"raw_state": {}},
    ],
)
def test_invalid_authorized_views(change):
    with pytest.raises(ValidationError):
        AuthorizedView.model_validate({**view_data(), **change})


def test_json_depth_is_bounded():
    nested = None
    for _ in range(14):
        nested = [nested]
    with pytest.raises(ValueError, match="complexity"):
        bounded_json(nested)


@pytest.mark.parametrize("limit", [2, 4])
def test_deterministic_transitions_private_projection_and_round_vs_result(limit):
    module = FixtureModule()
    state = module.create_state({"limit": limit}, ("seat_a", "seat_b"), "fixture_seed")
    assert module.decode(module.encode(state), 1) == state
    assert "private" not in module.project(
        state, Viewer("spectator", spectator_mode="public_board")
    )
    assert module.project(state, Viewer("spectator", spectator_mode="social_only")) == {}
    assert "private" not in module.project(state, Viewer("game_master"))
    assert module.project(state, Viewer("player", "seat_a"))["private"] == "fixture_seed:seat_a"
    assert "seat_b" not in str(module.project(state, Viewer("player", "seat_a")))
    assert str(limit) in module.rule_excerpt({"limit": limit})
    with pytest.raises(ActivityError, match="ILLEGAL_ACTION"):
        module.apply_command(state, "increment", {}, CommandContext(Viewer("spectator"), 0, "seed"))
    for index in range(limit):
        viewer = Viewer("player", state["seats"][state["turn"]])
        context = CommandContext(viewer, index, "seed")
        first = module.apply_command(state, "increment", {}, context)
        second = module.apply_command(state, "increment", {}, context)
        assert first == second
        assert first.round_completed
        assert (first.result is not None) == (index == limit - 1)
        assert state["score"] == index
        assert "secrets" not in str(first.events)
        state = first.state


def test_shared_wire_fixture():
    fixture = json.loads(
        Path(__file__).with_name("activity-wire.fixture.json").read_text(encoding="utf-8")
    )
    assert ActivityManifest.model_validate(fixture["manifest"]).model_dump() == fixture["manifest"]
    assert ActivityCommand.model_validate(fixture["command"]).model_dump() == fixture["command"]
    assert AuthorizedView.model_validate(fixture["view"]).model_dump() == fixture["view"]
    for invalid in fixture["invalid_commands"]:
        with pytest.raises(ValidationError):
            ActivityCommand.model_validate(invalid)


def test_semantic_events_default_to_server_only():
    assert SemanticEvent("private_draw", {"secret": "test"}).audience == "server_only"
    with pytest.raises(ValueError, match="Seat audience"):
        SemanticEvent("private_draw", {}, "seat")


def test_versioned_verified_rules_follow_exact_configuration_and_access():
    module = FixtureModule()
    registry = Registry((entry(module, test_only=True),), trusted_loaders=LOADERS, test_mode=True)
    ref = module_ref(module.manifest())
    seats = ("seat_a", "seat_b")
    first = registry.verified_rules(ref, ALLOWED, {"limit": 2}, seats)
    second = registry.verified_rules(ref, ALLOWED, {"limit": 4}, seats)
    assert first.module == ref
    assert first.source_id == "fixture_table.rules.v1"
    assert first.text != second.text
    with pytest.raises(ActivityError, match="ACTIVITY_NOT_FOUND"):
        registry.verified_rules(ref, Access(False, True, True, True), {"limit": 4}, seats)
    with pytest.raises(ActivityError, match="INVALID_CONFIG"):
        registry.verified_rules(ref, ALLOWED, {"limit": 3}, seats)


def test_verified_rules_are_bounded_utf8():
    class LongRules(FixtureModule):
        def rule_excerpt(self, config):
            return "x" * 1199 + "\u0410" * 1200

    module = LongRules()
    registry = Registry((entry(module, test_only=True),), trusted_loaders=LOADERS, test_mode=True)
    rules = registry.verified_rules(
        module_ref(module.manifest()), ALLOWED, {"limit": 2}, ("seat_a", "seat_b")
    )
    assert len(rules.text.encode("utf-8")) <= 1200
