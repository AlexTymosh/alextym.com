"""Explicit trusted registrations, exact version resolution and independent availability policy."""

from dataclasses import dataclass
from typing import Callable

from ..contracts.activity import ActivityManifest
from ..contracts.activity_runtime import ModuleRef, PresentationDescriptor
from .ports import ActivityError, ActivityModule, State


def module_ref(manifest: ActivityManifest) -> ModuleRef:
    return ModuleRef.model_validate(manifest.model_dump(include=set(ModuleRef.model_fields)))


def key(ref: ModuleRef) -> tuple:
    return tuple(getattr(ref, field) for field in ModuleRef.model_fields)


@dataclass(frozen=True)
class Registration:
    module: ActivityModule
    presentations: tuple[PresentationDescriptor, ...]
    test_only: bool = False
    available_for_new: bool = True


@dataclass(frozen=True)
class Access:
    """Only from current room/user authorization; not a client DTO."""

    active_member: bool
    room_activated: bool
    room_entitled: bool
    user_entitled_for_room: bool
    new_sessions: bool = True

    def allows_new(self) -> bool:
        return self.permits() and self.new_sessions

    def permits(self) -> bool:
        return (
            self.active_member
            and self.room_activated
            and (self.room_entitled or self.user_entitled_for_room)
        )


@dataclass(frozen=True)
class VerifiedRules:
    """Versioned source and bounded content, never raw engine state."""

    module: ModuleRef
    source_id: str
    text: str


class Registry:
    def __init__(
        self,
        entries: tuple[Registration, ...] = (),
        *,
        trusted_loaders: frozenset[str] = frozenset(),
        test_mode: bool = False,
    ):
        self._entries: dict[tuple, tuple[ActivityManifest, Registration]] = {}
        published: set[str] = set()
        self._test_mode = test_mode
        for entry in entries:
            # Revalidate a detached copy: Pydantic instances are mutable by default.
            manifest = ActivityManifest.model_validate(entry.module.manifest().model_dump())
            version = key(module_ref(manifest))
            if version in self._entries or (
                not entry.test_only and entry.available_for_new and manifest.module_id in published
            ):
                raise ActivityError("DUPLICATE_MODULE")
            if not entry.test_only and entry.available_for_new:
                published.add(manifest.module_id)
            if entry.test_only and not test_mode:
                raise ActivityError("TEST_MODULE_FORBIDDEN")
            if "ru" not in manifest.supported_locales:
                raise ActivityError("UNSUPPORTED_LOCALE")
            presentations = tuple(
                PresentationDescriptor.model_validate(item.model_dump())
                for item in entry.presentations
            )
            ids = {item.presentation_id for item in presentations}
            if not presentations or len(ids) != len(presentations):
                raise ActivityError("INVALID_PRESENTATION")
            if manifest.ui_entrypoint_key not in trusted_loaders:
                raise ActivityError("UNKNOWN_LOADER")
            if not any(item.mode_id == "classic_2d" for item in presentations):
                raise ActivityError("MISSING_FALLBACK")
            for item in presentations:
                if item.loader_key not in trusted_loaders:
                    raise ActivityError("UNKNOWN_LOADER")
                if item.host_contract_version != manifest.contract_version:
                    raise ActivityError("INCOMPATIBLE_PRESENTATION")
                if not set(item.layout_profiles) <= set(manifest.layout_profiles) or not set(
                    item.scene_surfaces
                ) <= set(manifest.supported_scene_surfaces):
                    raise ActivityError("INCOMPATIBLE_PRESENTATION")
            for name in (
                "validate_config",
                "create_state",
                "start",
                "legal_actions",
                "apply_command",
                "project",
                "encode",
                "decode",
                "rule_excerpt",
            ):
                if not callable(getattr(entry.module, name, None)):
                    raise ActivityError("INCOMPLETE_MODULE")
            for capability, name in (
                ("pause", "pause"),
                ("resume", "resume"),
                ("replace_controller", "can_replace"),
                ("replace_controller", "replace_controller"),
                ("rankings", "ranking_delta"),
                ("bots", "bot_action"),
            ):
                if getattr(manifest.capabilities, capability) and not callable(
                    getattr(entry.module, name, None)
                ):
                    raise ActivityError("INCOMPLETE_CAPABILITY")
            self._entries[version] = (
                manifest,
                Registration(entry.module, presentations, entry.test_only, entry.available_for_new),
            )

    @property
    def has_modules(self) -> bool:
        return bool(self._entries)

    @property
    def has_realtime_modules(self) -> bool:
        """Trusted installed capability, not a publication or user access grant."""
        return any(
            manifest.kind == "realtime"
            and getattr(entry.module, "supports_realtime_lifecycle", False) is True
            for manifest, entry in self._entries.values()
        )

    def catalogue(self, access_for: Callable[[ModuleRef], Access]) -> tuple[ActivityManifest, ...]:
        return tuple(
            manifest.model_copy(deep=True)
            for manifest, entry in self._entries.values()
            if not entry.test_only
            and entry.available_for_new
            and access_for(module_ref(manifest)).allows_new()
        )

    def saved_catalogue(self, access_for):
        return tuple(
            manifest.model_copy(deep=True)
            for manifest, entry in self._entries.values()
            if not entry.test_only and access_for(module_ref(manifest)).permits()
        )

    def activate(self, ref: ModuleRef, access: Access) -> ActivityModule:
        if not access.allows_new():
            raise ActivityError("ACTIVITY_NOT_FOUND")
        entry = self._entries.get(key(ref))
        if (
            entry is None
            or not entry[1].available_for_new
            or (entry[1].test_only and not self._test_mode)
        ):
            raise ActivityError("ACTIVITY_NOT_FOUND")
        return entry[1].module

    def resolve_saved(self, ref: ModuleRef) -> ActivityModule:
        """Internal decoder lookup only; caller must authorize saved record first."""
        entry = self._entries.get(key(ref))
        if entry is None:
            raise ActivityError("MODULE_VERSION_UNAVAILABLE")
        return entry[1].module

    def verified_rules(
        self, ref: ModuleRef, access: Access, config: State, seats: tuple[str, ...]
    ) -> VerifiedRules:
        """Call only with the saved session config after the room/activity ACL check."""
        if not access.permits():
            raise ActivityError("ACTIVITY_NOT_FOUND")
        module = self.resolve_saved(ref)
        manifest = self._entries[key(ref)][0]
        text = module.rule_excerpt(module.validate_config(config, seats))
        if not isinstance(text, str) or not text.strip():
            raise ActivityError("RULES_UNAVAILABLE")
        # Existing assistant's rule budget: 1200 characters; enforce a UTF-8 bound too.
        clipped = text.strip()[:1200].encode("utf-8")[:1200].decode("utf-8", errors="ignore")
        return VerifiedRules(ref.model_copy(deep=True), manifest.rules_schema_ref, clipped)

    def presentations(self, ref: ModuleRef, access: Access) -> tuple[PresentationDescriptor, ...]:
        if not access.permits():
            raise ActivityError("ACTIVITY_NOT_FOUND")
        self.resolve_saved(ref)
        return tuple(
            item.model_copy(deep=True) for item in self._entries[key(ref)][1].presentations
        )


# Intentionally empty until a real module is reviewed and shipped. Test modules are injected only.
PRODUCTION_REGISTRY = Registry()
