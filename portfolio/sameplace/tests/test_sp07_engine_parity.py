"""Frozen legacy is a test oracle only; no runtime dependency on its package."""

import ast
import random
from pathlib import Path

import pytest
from preferans import domain as old
from preferans.domain.settlement import net_results as old_net_results
from preferans.online import codec as old_codec
from preferans.online import commands as old_commands
from sameplace.games.preferans import codec, commands, domain as new
from sameplace.games.preferans.domain.settlement import net_results


def card(value):
    return {"suit": value.suit.value, "rank": value.rank.value}


@pytest.mark.parametrize("seed", range(24))
def test_identical_seeded_passout_commands_and_scoring(seed):
    left = old.start_game(old.deal(old.shuffled_deck(random.Random(seed)), seed % 3))
    right = new.start_game(new.deal(new.shuffled_deck(random.Random(seed)), seed % 3))
    assert type(left) is not type(right)
    assert old_codec.encode(left) == codec.encode(right)

    def move(actor, action, args):
        nonlocal left, right
        left = old_commands.apply_command(left, actor, action, args)
        right = commands.apply_command(right, actor, action, args)
        encoded = codec.encode(right)
        assert old_codec.encode(left) == encoded
        assert codec.decode(encoded) == right

    for _ in range(3):
        assert left.turn == right.turn
        move(left.turn, "pass", {})
    rng = random.Random(seed + 1000)
    for _ in range(30):
        owner = left.turn
        assert owner == right.turn
        a = [card(c) for c in old.legal_play_cards(left, owner)]
        b = [card(c) for c in new.legal_play_cards(right, owner)]
        assert a == b and a
        move(owner, "play", {"card": rng.choice(a), "owner": owner})
    assert left.phase == old.Phase.FINISHED and right.phase == new.Phase.FINISHED
    assert sum(right.tricks_won) == 10
    old_score = old.settle_game(old.ScoreState(), left, "synthetic-deal")
    score = new.settle_game(new.ScoreState(), right, "synthetic-deal")
    assert old_codec.encode(old_score) == codec.encode(score)
    assert codec.decode(codec.encode(score)) == score
    assert old_net_results(old_score) == net_results(score)
    with pytest.raises(ValueError):
        new.settle_game(score, right, "synthetic-deal")


def test_extracted_runtime_imports_are_independent():
    root = Path(__file__).resolve().parents[1] / "backend/src/sameplace/games/preferans"
    allowed = {
        "__future__",
        "dataclasses",
        "enum",
        "typing",
        "secrets",
        "hashlib",
        "json",
        "copy",
        "collections",
    }
    for source in root.rglob("*.py"):
        for node in ast.walk(ast.parse(source.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Import):
                assert all(a.name.split(".")[0] in allowed for a in node.names), source
            elif isinstance(node, ast.ImportFrom) and not node.level:
                assert (node.module or "").split(".")[0] in allowed, source


def test_codec_rejects_unregistered_type_and_command_schema():
    state = new.start_game(new.deal(new.FULL_DECK, 0))
    with pytest.raises(ValueError):
        codec.decode({"$type": "Unregistered", "fields": {}})
    with pytest.raises(ValueError):
        commands.apply_command(state, state.turn, "pass", {"seat": 2})
    with pytest.raises(ValueError):
        commands.apply_command(state, True, "pass", {})
