from sameplace.activities import domino_trophy, persistence as p


class Unit:
    def __init__(self):
        self.records = {}
        self.reads = []

    def get(self, key):
        self.reads.append(key)
        return self.records.get(key)

    def set(self, key, value):
        self.records[key] = value


def record(identity, ids, room="room", teams=False):
    return {
        "id": identity,
        "room_id": room,
        "module": {"module_id": "domino"},
        "seats": [{"seat_id": f"seat_{i + 1}", "uid": uid} for i, uid in enumerate(ids)],
        "config_json": p.checked_json(
            {
                "team_size": 2 if teams else 1,
                "team_assignments": [0, 1, 0, 1] if teams else list(range(len(ids))),
            }
        ),
        "result_available": True,
    }


def test_exact_company_uses_identity_not_seat_number_or_name():
    unit = Unit()
    index = {"ids": []}
    old = record("old", ["a", "b", "c"])
    new = record("new", ["c", "a", "b"])
    domino_trophy.remember(index, old, {"statuses": {"seat_2": "loser"}}, 10)
    assert domino_trophy.previous(unit, new, index) == [p.public_id("b")]
    assert len(unit.reads) == 0
    assert domino_trophy.previous(unit, record("other", ["a", "b", "d"]), index) == []
    assert domino_trophy.previous(unit, record("other", ["a", "b", "c"], "other"), index) == []


def test_team_losers_and_no_loser_result():
    unit = Unit()
    index = {"ids": []}
    old = record("old", ["a", "b", "c", "d"], teams=True)
    domino_trophy.remember(index, old, {"statuses": {"team_2": "loser"}}, 10)
    assert domino_trophy.previous(unit, old, index) == [p.public_id("b"), p.public_id("d")]
    domino_trophy.remember(index, old, {"statuses": {}}, 11)
    assert domino_trophy.previous(unit, old, index) == []


def test_historical_backfill_is_bounded_and_does_not_read_other_company_result():
    unit = Unit()
    old = record("old", ["a", "b", "c"])
    unit.set("activity_old", old)
    unit.set(
        "activity_result_old", {"result_json": p.checked_json({"statuses": {"seat_3": "loser"}})}
    )
    unit.set("activity_other", record("other", ["a", "b", "d"]))
    new = record("new", ["c", "a", "b"])
    assert domino_trophy.previous(unit, new, {"ids": ["old", "other", "new"]}) == [p.public_id("c")]
    assert "activity_result_other" not in unit.reads
    unit.reads.clear()
    assert domino_trophy.previous(unit, new, {"ids": ["old", *[str(i) for i in range(22)]]}) == []
    assert len(unit.reads) <= 20


def test_company_cache_remains_bounded():
    index = {"ids": []}
    for i in range(100):
        domino_trophy.remember(
            index, record(str(i), ["a", "b", str(i)]), {"statuses": {"seat_3": "loser"}}, i
        )
    assert len(index["domino_companies"]) == domino_trophy.MAX_COMPANIES
    assert domino_trophy.previous(Unit(), record("new", ["a", "b", "99"]), index) == [
        p.public_id("99")
    ]
