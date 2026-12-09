"""Explicit room-scoped authoring routes, independent of the live activity host."""

from fastapi import Depends

from ..rooms.api import SlugPath
from .edition_library import (
    EditionLibrary,
    LibraryQuery,
    PackageRequest,
    ReadRequest,
    SaveRequest,
    SeedRequest,
)


def register_edition_routes(router, actor, service, run, write_route):
    @router.post("/rooms/{slug}/oligarch/list")
    def edition_list(
        slug: SlugPath, body: LibraryQuery, current=Depends(actor), rooms=Depends(service)
    ):
        return run(lambda: EditionLibrary(rooms.store).list(current, slug))

    @router.post("/rooms/{slug}/oligarch/seed")
    def edition_seed(
        slug: SlugPath, body: SeedRequest, current=Depends(actor), rooms=Depends(service)
    ):
        return run(lambda: EditionLibrary(rooms.store).seed(current, slug, body))

    @router.post("/rooms/{slug}/oligarch/read")
    def edition_read(
        slug: SlugPath, body: ReadRequest, current=Depends(actor), rooms=Depends(service)
    ):
        return run(lambda: EditionLibrary(rooms.store).read(current, slug, body))

    def edition_validate(
        slug: SlugPath, body: PackageRequest, current=Depends(actor), rooms=Depends(service)
    ):
        return run(lambda: EditionLibrary(rooms.store).validate(current, slug, body))

    def edition_save(
        slug: SlugPath, body: SaveRequest, current=Depends(actor), rooms=Depends(service)
    ):
        return run(lambda: EditionLibrary(rooms.store).save(current, slug, body))

    for action, endpoint in (("validate", edition_validate), ("save", edition_save)):
        router.add_api_route(
            "/rooms/{slug}/oligarch/" + action,
            endpoint,
            methods=["POST"],
            route_class_override=write_route,
        )
