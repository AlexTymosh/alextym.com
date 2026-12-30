"""Room-scoped transport with existing quota and verified identity adapters."""

from fastapi import APIRouter, Depends, HTTPException, Request

from ..rooms.api import PrivateRoute, SlugPath
from ..rooms.models import Actor
from ..rooms.rate_limit import RequestLimiter
from ..rooms.service import RoomError
from ..rooms.store import FirestoreStore
from .models import DeleteTemplate, LocalMusicCommand, MusicCommand, PublishScene, SaveTemplate
from ..social.models import LocalChatAccess
from .service import DecorService
from .music_commands import (
    MUSIC_BODY_BYTES,
    Batch,
    Begin,
    Commit,
    Consent,
    Event,
    RadioMetadata,
    ReadMusic,
    Restore,
    View,
    WriteMusic,
)
from .music_service import shared_music
from .radio_registry import RadioDirectory, RadioRegistry
from .sources import sources


def make_decor_router(identify, database_provider, enabled, hub, circuit, limiter):
    class EnabledRoute(PrivateRoute):
        feature_enabled = staticmethod(enabled)

    router = APIRouter(prefix="/sameplace", route_class=EnabledRoute, include_in_schema=False)
    reads = RequestLimiter(clock=limiter.clock)
    # Interactive state reads and decoder acknowledgements have independent
    # bounded lanes. Catalogue writes cannot starve a ready/ended event.
    playback_views = RequestLimiter(clock=limiter.clock, per_user=60, global_limit=360)
    playback_events = RequestLimiter(clock=limiter.clock, per_user=60, global_limit=360)
    # Automatic publication on fresh membership must not compete with game,
    # room or playback commands. Keep an independent bounded identity budget.
    publications = RequestLimiter(clock=limiter.clock, per_user=60, global_limit=360)
    radio_metadata_reads = RequestLimiter(clock=limiter.clock, per_user=4, global_limit=180)
    # Privacy withdrawal must not compete with normal publication/control writes.
    # This lane is independently bounded and cannot grant consent or publish.
    withdrawals = RequestLimiter(clock=limiter.clock)
    radio_registry = RadioRegistry()
    life = getattr(hub, "music_lifecycle", None)
    managed = life is None or life.registry is sources
    if life is not None and managed:
        life.registry = radio_registry.current

    def run(callback):
        try:
            return callback()
        except (RoomError, HTTPException):
            raise
        except Exception as error:
            circuit.observe(error)
            raise HTTPException(
                503, "STORAGE_UNAVAILABLE", headers={"Retry-After": "60"}
            ) from error

    def identified(request: Request):
        remaining = circuit.remaining()
        if remaining:
            raise HTTPException(503, "STORAGE_UNAVAILABLE", headers={"Retry-After": str(remaining)})
        return run(lambda: Actor.model_validate(identify(request)))

    def pressure(current, selected):
        if not selected.allow(current.uid):
            raise HTTPException(429, "RATE_LIMIT", headers={"Retry-After": "60"})

    def actor(request: Request):
        current = identified(request)
        selected = (
            limiter
            if request.method == "POST"
            and not request.url.path.endswith(
                ("/decor/local_music_page", "/decor/local_music_v2_page")
            )
            else reads
        )
        pressure(current, selected)
        return current

    def service():
        def build():
            db, transactional = database_provider()
            store = FirestoreStore(db, transactional)
            if managed:
                radio_registry.load(store)
            if managed:
                return DecorService(store, registry=radio_registry.current)
            return DecorService(store)

        return run(build)

    @router.get("/admin/radio_stations")
    def radio_directory(current=Depends(actor), decor=Depends(service)):
        return run(lambda: radio_registry.view(decor.store, current))

    @router.post("/admin/radio_stations")
    def save_radio_directory(
        command: RadioDirectory, current=Depends(actor), decor=Depends(service)
    ):
        result = run(lambda: radio_registry.save(decor.store, current, command))
        with hub.lock:
            music = getattr(hub, "music_lifecycle", None)
            registry = radio_registry.current()
            mirrored = set()
            if music is not None and managed:
                for controller in music.controllers.values():
                    if not controller.maintain():
                        controller._commit(controller.state)
                    mirrored.add(controller.location)
            for meeting in hub.meetings.values():
                for location, state in meeting.local_radio.channels.items():
                    if (meeting.id, location) in mirrored:
                        continue
                    if not registry.get(state["source_id"], {}).get("available"):
                        state.update(source_id="test_disco", playback="stopped", position_ms=0)
                    state["revision"] += 1
                if music is not None and managed:
                    music._notify(meeting.id)
                else:
                    hub._touch(meeting)
        return result

    @router.get("/rooms/{slug}/decor")
    def get(slug: SlugPath, current=Depends(actor), decor=Depends(service)):
        return run(lambda: decor.get(current, slug))

    @router.post("/rooms/{slug}/decor/publish")
    def publish(
        slug: SlugPath, command: PublishScene, current=Depends(actor), decor=Depends(service)
    ):
        result = run(lambda: decor.publish(current, slug, command))
        hub.fence(slug)
        return result

    @router.post("/rooms/{slug}/decor/save_template")
    def save(slug: SlugPath, command: SaveTemplate, current=Depends(actor), decor=Depends(service)):
        return run(lambda: decor.template(current, slug, command))

    @router.post("/rooms/{slug}/decor/delete_template")
    def delete(
        slug: SlugPath, command: DeleteTemplate, current=Depends(actor), decor=Depends(service)
    ):
        return run(lambda: decor.template(current, slug, command, delete=True))

    @router.post("/rooms/{slug}/decor/local_music_page")
    def local_music_page(
        slug: SlugPath, command: LocalChatAccess, current=Depends(actor), decor=Depends(service)
    ):
        return run(lambda: decor.location_music(hub, current, slug, command))

    @router.post("/rooms/{slug}/decor/local_music")
    def local_music(
        slug: SlugPath, command: LocalMusicCommand, current=Depends(actor), decor=Depends(service)
    ):
        return run(lambda: decor.location_music(hub, current, slug, command, change=True))

    @router.post("/rooms/{slug}/decor/music")
    def music(
        slug: SlugPath, command: MusicCommand, current=Depends(actor), decor=Depends(service)
    ):
        result = run(lambda: decor.music(current, slug, command))
        hub.fence(slug)
        return result

    def shared_enabled():
        life = getattr(hub, "music_lifecycle", None)
        return enabled() and life is not None and life.active()

    class SharedReadRoute(PrivateRoute):
        feature_enabled = staticmethod(shared_enabled)

    class SharedWriteRoute(SharedReadRoute):
        max_body_bytes = MUSIC_BODY_BYTES

    # Only the write route has a larger, still bounded body. The host BFF
    # independently bounds the body and retains its identity/origin checks.
    shared_reads = APIRouter(route_class=SharedReadRoute, include_in_schema=False)
    shared_writes = APIRouter(route_class=SharedWriteRoute, include_in_schema=False)

    @shared_reads.post("/rooms/{slug}/decor/local_music_v2_page")
    def shared_page(slug: SlugPath, command: ReadMusic, current=Depends(identified)):
        selected = (
            playback_views
            if isinstance(command, View)
            else radio_metadata_reads
            if isinstance(command, RadioMetadata)
            else reads
        )
        pressure(current, selected)
        decor = service()
        return run(lambda: shared_music(decor, hub, current, slug, command))

    @shared_writes.post("/rooms/{slug}/decor/local_music_v2")
    def shared_command(slug: SlugPath, command: WriteMusic, current=Depends(identified)):
        if isinstance(command, Consent) and not command.allowed:
            selected = withdrawals
        elif isinstance(command, (Event, Restore)):
            selected = playback_events
        elif isinstance(command, (Consent, Begin, Batch, Commit)):
            selected = publications
        else:
            selected = limiter
        pressure(current, selected)
        decor = service()
        return run(lambda: shared_music(decor, hub, current, slug, command))

    router.include_router(shared_reads)
    router.include_router(shared_writes)
    return router
