from pydantic import ValidationError
import pytest

from sameplace.activities.spaces import ActivitySpace, SpaceRequest
from sameplace.contracts.activity_runtime import ModuleRef

ID = "a" * 32


def test_finish_requests_require_exact_activity_identity():
    for action in ("finish_leave", "finish_exit"):
        with pytest.raises(ValidationError):
            SpaceRequest(connection_id=ID, action=action, space_id=ID)
        request = SpaceRequest(
            connection_id=ID, action=action, space_id=ID, expected_activity_id=ID
        )
        assert request.expected_activity_id == ID


def test_finish_notice_is_bounded_and_not_visible_to_invited_people():
    module = ModuleRef(
        module_id="preferans",
        module_version="0.2.0",
        contract_version=1,
        state_schema_version=2,
        rules_schema_version=1,
    )
    other = "b" * 32
    space = ActivitySpace(ID, module, ID, [other], True, activity_id=ID)
    space.record_finish_choice(ID, "Owner", "again")
    assert space.project(ID, "Owner")["finish_choices"] == [
        {"id": ID, "name": "Owner", "action": "again"}
    ]
    assert "finish_choices" not in space.project(other, "Owner")
    space.record_finish_choice(ID, "Owner", "lounge")
    assert space.project(ID, "Owner")["finish_choices"][0]["action"] == "lounge"
    for n in range(20):
        space.record_finish_choice(f"{n:032x}", "x" * 200, "exit")
    rows = space.project(ID, "Owner")["finish_choices"]
    assert len(rows) == 10
    assert all(len(row["name"]) <= 160 for row in rows)
