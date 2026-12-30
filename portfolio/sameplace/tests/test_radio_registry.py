from types import SimpleNamespace

import pytest
from sameplace.decor.radio_registry import RadioDirectory, RadioRegistry, valid_url
from sameplace.rooms.service import RoomError
from sameplace.rooms.store import MemoryStore


@pytest.mark.parametrize(
    "url",
    [
        "http://example.com/a",
        "https://127.0.0.1/a",
        "https://user:pass@example.com/a",
        "https://example.com/a?k=v",
        "https://private.local/a",
        "https://example.com:444/a",
    ],
)
def test_invalid_stream(url):
    assert not valid_url(url)


def test_persistent_admin_registry_and_revision(monkeypatch):
    monkeypatch.delenv("SAMEPLACE_RADIO_ROCK_RIGHTS_VERIFIED", raising=False)
    store = MemoryStore()
    admin = SimpleNamespace(platform_owner=True)
    guest = SimpleNamespace(platform_owner=False)
    registry = RadioRegistry()
    initial = registry.view(store, admin)
    assert not registry.current()["radio_roks"]["available"]
    assert any(station["id"] == "radio_roks" for station in initial["stations"])
    command = RadioDirectory.model_validate(
        {
            "revision": initial["revision"],
            "stations": [
                {
                    "id": "radio_roks",
                    "name": "Radio ROKS",
                    "url": "https://online.radioroks.ua/RadioROKS",
                    "enabled": True,
                }
            ],
        }
    )
    with pytest.raises(RoomError):
        registry.save(store, guest, command)
    result = registry.save(store, admin, command)
    assert result["revision"] == initial["revision"] + 1
    assert registry.current()["radio_roks"]["available"]
    with pytest.raises(RoomError):
        registry.save(store, admin, command)
    fresh = RadioRegistry()
    fresh.load(store)
    assert fresh.current()["radio_roks"]["url"] == "https://online.radioroks.ua/RadioROKS"
