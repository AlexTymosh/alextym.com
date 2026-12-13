"""Operator-managed radio directory, cached outside the Hub lock.

One durable document, no backend stream requests and no per-song storage IO.
"""

from copy import deepcopy
from threading import RLock
from typing import Annotated
from urllib.parse import urlsplit
import ipaddress
import re

from pydantic import Field, StringConstraints, field_validator, model_validator

from ..rooms.models import Model
from ..rooms.service import require
from .sources import RADIOS, sources
from .music_catalogue import CatalogueError, label

KEY = "radio_directory_v1"
MAX_STATIONS = 10
ID = re.compile(r"(?:melodia_disco|radio_roks|retro_radio|radio_[a-f0-9]{32})\Z")
NAMES = {
    "melodia_disco": "Melodia FM Disco",
    "radio_roks": "Radio ROKS",
    "retro_radio": "Retro Radio",
}


def valid_url(value):
    if (
        not isinstance(value, str)
        or not 1 <= len(value) <= 1000
        or any(ord(c) < 33 or c.isspace() or c == "\\" for c in value)
    ):
        return False
    try:
        parsed = urlsplit(value)
        host = parsed.hostname or ""
        if (
            parsed.scheme != "https"
            or parsed.username
            or parsed.password
            or parsed.query
            or parsed.fragment
            or parsed.port not in (None, 443)
        ):
            return False
        try:
            ipaddress.ip_address(host)
            return False
        except ValueError:
            pass
        return bool(re.fullmatch(r"[a-z0-9.-]+\.[a-z]{2,63}", host)) and not host.endswith(
            (".localhost", ".local", ".internal", ".test", ".invalid", ".example", ".lan")
        )
    except ValueError:
        return False


class RadioStation(Model):
    id: str
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    url: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)]
    enabled: bool

    @field_validator("id")
    @classmethod
    def station_id(cls, value):
        if not ID.fullmatch(value):
            raise ValueError("Invalid radio identifier")
        return value

    @field_validator("name")
    @classmethod
    def station_name(cls, value):
        try:
            return label(value, 80)
        except CatalogueError as error:
            raise ValueError("Invalid station name") from error

    @field_validator("url")
    @classmethod
    def stream_url(cls, value):
        if not valid_url(value):
            raise ValueError("Invalid HTTPS stream URL")
        return value


class RadioDirectory(Model):
    revision: int = Field(ge=0, le=9007199254740991)
    stations: list[RadioStation] = Field(max_length=MAX_STATIONS)

    @model_validator(mode="after")
    def unique(self):
        if len({station.id for station in self.stations}) != len(self.stations):
            raise ValueError("Duplicate station")
        return self


def defaults():
    legacy = sources()
    rows = []
    for identifier, name in NAMES.items():
        item = legacy.get(identifier, {})
        url = item.get("url")
        if identifier == "radio_roks" and not valid_url(url):
            url = "https://online.radioroks.ua/RadioROKS"
        if valid_url(url):
            rows.append(
                {"id": identifier, "name": name, "url": url, "enabled": bool(item.get("available"))}
            )
    return {"revision": 0, "stations": rows}


def project(document):
    result = {k: v for k, v in sources().items() if v["mode"] == "recorded"}
    for station in document["stations"]:
        item = {
            "id": station["id"],
            "mode": "live_radio",
            "duration_ms": None,
            "available": station["enabled"],
            "name": station["name"],
        }
        if station["enabled"]:
            item["url"] = station["url"]
        result[station["id"]] = item
    for identifier in RADIOS:
        result.setdefault(
            identifier,
            {"id": identifier, "mode": "live_radio", "duration_ms": None, "available": False},
        )
    return result


class RadioRegistry:
    def __init__(self):
        self.lock = RLock()
        self.loaded = False
        self.document = defaults()
        self.projection = sources()

    def _install(self, document, *, configured=True):
        checked = RadioDirectory.model_validate(document).model_dump()
        self.document = checked
        self.projection = project(checked) if configured else sources()
        self.loaded = True

    def load(self, store):
        with self.lock:
            if not self.loaded:
                document = store.run(lambda unit: unit.get(KEY))
                self._install(
                    document if document is not None else defaults(),
                    configured=document is not None,
                )

    def current(self):
        # Atomic reference replacement; no storage calls or registry lock under Hub.lock.
        return deepcopy(self.projection)

    def view(self, store, actor):
        require(actor.platform_owner)
        self.load(store)
        return deepcopy(self.document)

    def save(self, store, actor, command):
        require(actor.platform_owner)
        with self.lock:

            def execute(unit):
                current = unit.get(KEY) or defaults()
                require(
                    current["revision"] == command.revision and command.revision < 9007199254740991,
                    409,
                    "RADIO_CONFLICT",
                )
                updated = command.model_dump()
                updated["revision"] += 1
                unit.set(KEY, updated)
                return updated

            document = store.run(execute)
            self._install(document)
            return deepcopy(self.document)
