"""Static trusted module declarations; no provider, engine or environment I/O on import."""

from collections.abc import Callable
from dataclasses import dataclass
from types import MappingProxyType
from typing import Literal

MAX_ACTIVITIES = 64


@dataclass(frozen=True)
class ModuleSpec:
    module_id: str
    category: Literal["games", "quests", "watch_tv"]
    label: str
    description_key: str
    factory: Callable | None = None
    loader_keys: tuple[str, ...] = ()
    default_publication: Literal["coming_soon", "published", "disabled"] = "coming_soon"
    default_availability: Literal["room_opt_in", "global"] = "room_opt_in"
    retained_factories: tuple[Callable, ...] = ()
    # Restricted previews require a platform-owner room grant for new sessions.
    requires_room_grant_for_new: bool = False

    @property
    def implemented(self):
        return self.factory is not None

    @property
    def runtime_installed(self):
        return self.implemented or bool(self.retained_factories)


def _preferans():
    from ..games.preferans_activity.registration import preferans_registration

    return preferans_registration()


def _domino():
    from ..games.domino_activity.registration import domino_registration

    return domino_registration(test_only=False)


def _oligarch():
    from ..games.oligarch_activity.registration import oligarch_registration

    return oligarch_registration()


def _captains():
    from ..games.battle_of_captains_activity.module import captains_registration

    return captains_registration()


# Only this static list defines the installed catalogue and its default policy.
# Existing persisted policies are independent; a new module is never auto-published.
SPECS = (
    ModuleSpec(
        "preferans",
        "games",
        "skill.game_preferans",
        "games.preferans_description",
        _preferans,
        ("preferans_classic",),
        "published",
        "global",
    ),
    ModuleSpec(
        "domino",
        "games",
        "skill.game_domino",
        "games.domino_description",
        _domino,
        ("domino_classic",),
    ),
    ModuleSpec(
        "oligarch",
        "games",
        "activities.oligarch.name",
        "games.oligarch_description",
        _oligarch,
        ("oligarch_classic",),
        requires_room_grant_for_new=True,
    ),
    ModuleSpec(
        "battle_of_captains",
        "games",
        "skill.game_battle_of_captains",
        "games.battle_of_captains_description",
        _captains,
        ("captains_classic",),
        requires_room_grant_for_new=True,
    ),
    ModuleSpec("chess", "games", "skill.game_chess", "games.chess_description"),
    ModuleSpec("quests", "quests", "catalogue.quests", "games.generic_description"),
    ModuleSpec("watch_tv", "watch_tv", "catalogue.watch_tv", "games.generic_description"),
)

MODULES = MappingProxyType({spec.module_id: spec for spec in SPECS})
if len(MODULES) != len(SPECS) or len(SPECS) > MAX_ACTIVITIES:
    raise RuntimeError("Invalid activity declarations")


def installed_games():
    """Bounded label vocabulary, independent of persisted policies and user input."""
    return tuple(
        spec.module_id for spec in SPECS if spec.runtime_installed and spec.category == "games"
    )


def production_registrations():
    """Instantiate reviewed engines only at composition, checking declaration parity."""
    entries = []
    loaders = set()
    for spec in SPECS:
        factories = [(factory, False) for factory in spec.retained_factories]
        if spec.factory is not None:
            factories.append((spec.factory, True))
        declared = set()
        for factory, available_for_new in factories:
            entry = factory()
            manifest = entry.module.manifest()
            if (
                manifest.module_id != spec.module_id
                or entry.test_only
                or entry.available_for_new != available_for_new
                or manifest.ui_entrypoint_key not in spec.loader_keys
            ):
                raise RuntimeError("Activity declaration and registration differ")
            declared.update(item.loader_key for item in entry.presentations)
            entries.append(entry)
        if declared != set(spec.loader_keys):
            raise RuntimeError("Activity declaration and loader keys differ")
        loaders.update(declared)
    return tuple(entries), frozenset(loaders)
