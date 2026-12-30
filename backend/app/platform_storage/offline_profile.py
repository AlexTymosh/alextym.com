"""Atomic host-profile attachment reference, isolated transaction ports only.

The real host profile lives in portfolio_lab_profiles. This contract uses its
existing revision and preserves all legacy fields, but is NOT registered or
authorized for live Firebase. No provider I/O, migration job, or public URL.
"""

from collections.abc import Callable
from dataclasses import dataclass
from re import fullmatch
from threading import BoundedSemaphore
from typing import TypeVar
from uuid import UUID

from .domain import Conflict, Disabled, Forbidden, Invalid, NotFound, Purpose, State
from .metadata import FileReference
from .metadata_journal import JournalEntry, MetadataJournal
from .offline_upload_service import BUCKET, PROJECT, OfflineIngressBudget
from .quota import RequestScope
from .quota_store import (
    CONTROL,
    Transaction,
    TransactionAdmission,
    TransactionCost,
    Transactions,
    decode_control,
)

T = TypeVar("T")
PROFILE_FIELD = "avatar_storage"
PROFILE_READ_COST = TransactionCost(1, 0)
# Control, profile, new pair, old pair; profile and at most two pairs written.
PROFILE_CHANGE_COST = TransactionCost(6, 5)
PROFILE_DETACH_COST = TransactionCost(3, 3)
MAX_PROFILE_REVISION = 2**53 - 1


def _profile_path(uid: str) -> str:
    RequestScope(PROJECT, uid, Purpose.ACCOUNT)
    # Firestore document IDs '.', '..', and reserved IDs are not account paths.
    if uid in (".", "..", "demo-member") or (uid.startswith("__") and uid.endswith("__")):
        raise Forbidden("Personal profile required")
    return f"portfolio_lab_profiles/{uid}"


def _revision(value: object) -> int:
    if type(value) is not int or not 0 <= value <= MAX_PROFILE_REVISION:
        raise Invalid("Invalid profile revision")
    return value


@dataclass(frozen=True, slots=True)
class AvatarAttachment:
    asset_id: UUID
    revision: int

    def __post_init__(self) -> None:
        if not isinstance(self.asset_id, UUID) or self.asset_id.version != 4:
            raise Invalid("Invalid attachment identity")
        if _revision(self.revision) == 0:
            raise Invalid("Invalid attachment revision")

    def encode(self) -> dict:
        return {"asset_id": self.asset_id.hex, "revision": self.revision}

    def reference(self, uid: str, now_ms: int) -> FileReference:
        return FileReference(
            self.asset_id, PROJECT, "account", uid, "avatar", self.revision, now_ms
        )


def _attachment(profile: dict) -> AvatarAttachment | None:
    value = profile.get(PROFILE_FIELD)
    if value is None:
        return None
    if not isinstance(value, dict) or set(value) != {"asset_id", "revision"}:
        raise Disabled("Invalid profile attachment")
    asset = value["asset_id"]
    if not isinstance(asset, str) or not fullmatch(r"[0-9a-f]{32}", asset):
        raise Disabled("Invalid profile attachment")
    attachment = AvatarAttachment(UUID(hex=asset), value["revision"])
    if attachment.revision > _revision(profile.get("revision", 0)):
        raise Disabled("Profile attachment revision is ahead")
    return attachment


def _legacy_available(profile: dict) -> bool:
    # Legacy encoding is owned by the existing host profile route. It remains
    # the displayed avatar and must not be cleared by an attachment operation.
    photo = profile.get("avatar_data_url")
    return (
        profile.get("avatar_source") == "upload"
        and isinstance(photo, str)
        and len(photo) <= 134_000
        and bool(fullmatch(r"data:image/webp;base64,[A-Za-z0-9+/=]+", photo))
    )


def _owned(entry: JournalEntry, uid: str) -> None:
    asset = entry.record.asset
    if (
        asset.project_id != PROJECT
        or asset.purpose != Purpose.ACCOUNT
        or asset.owner_id != uid
        or asset.scope_id != uid
        or asset.scope_type != "account"
        or any((v.provider, v.bucket_alias) != ("memory", BUCKET) for v in entry.record.variants)
    ):
        raise NotFound("Account asset not found")


class OfflineProfileAttachments:
    """Self-only CAS over a shared, serializable test/emulator transaction port."""

    def __init__(
        self,
        *,
        transactions: Transactions,
        admission: TransactionAdmission,
        ingress: OfflineIngressBudget,
        verify_actor: Callable[[object], str],
    ) -> None:
        if type(ingress) is not OfflineIngressBudget:
            raise Disabled("Only isolated profile attachment is supported")
        self._transactions = transactions
        self._admission = admission
        self._ingress = ingress
        self._verify_actor = verify_actor
        self._slot = BoundedSemaphore(1)

    def _actor(self, credential: object) -> str:
        try:
            uid = self._verify_actor(credential)
            _profile_path(uid)
            return uid
        except Exception:
            raise Forbidden("Verified personal profile required") from None

    def _run(self, callback: Callable[[Transaction], T], cost: TransactionCost) -> T:
        try:
            self._admission.consume(cost)
            return self._transactions.run(callback, cost)
        except (Conflict, Disabled, Forbidden, NotFound):
            raise
        except Exception:
            raise Disabled("Profile transaction outcome unavailable") from None

    @staticmethod
    def _revoke(tx: Transaction, old: AvatarAttachment, uid: str, now: int) -> JournalEntry | None:
        entry = MetadataJournal._read_pair(tx, old.asset_id)
        _owned(entry, uid)
        if entry.record.asset.state in (State.DELETING, State.DELETED):
            # An already revoked asset need not be re-opened or re-deleted.
            return None
        if entry.record.asset.state != State.READY or len(entry.record.references) != 1:
            raise Conflict("Previous attachment is not ready")
        ref = entry.record.references[0]
        if ref != old.reference(uid, ref.created_at_ms):
            raise Conflict("Previous attachment reference differs")
        return MetadataJournal._next_entry(entry, now, (State.READY,), State.DELETING, active=False)

    def _change(self, credential: object, expected_revision: int, asset_id: UUID | None) -> int:
        _revision(expected_revision)
        if expected_revision >= MAX_PROFILE_REVISION:
            raise Conflict("Profile revision exhausted")
        if asset_id is not None and (not isinstance(asset_id, UUID) or asset_id.version != 4):
            raise Invalid("Invalid attachment identity")
        if not self._slot.acquire(blocking=False):
            raise Disabled("Offline profile busy")
        try:
            self._ingress.consume()
            uid = self._actor(credential)
            path = _profile_path(uid)

            def transaction(tx: Transaction) -> int:
                doc = tx.read(path)
                if doc is None:
                    raise NotFound("Account profile not found")
                profile = doc.data
                current_revision = _revision(profile.get("revision", 0))
                if current_revision != expected_revision:
                    raise Conflict("Profile revision changed")
                now = doc.read_time_ms
                if type(now) is not int or not 0 <= now < 2**63:
                    raise Disabled("Invalid profile snapshot time")
                old = _attachment(profile)
                new_revision = current_revision + 1
                new = None
                published = None
                if asset_id is not None:
                    # The existing profile must retain a legacy WebP fallback.
                    if not _legacy_available(profile):
                        raise Conflict("Existing uploaded profile photo required")
                    control_doc = tx.read(CONTROL)
                    if control_doc is None:
                        raise Disabled("Storage control unavailable")
                    decode_control(control_doc.data).require_active(control_doc.read_time_ms)
                    if old is not None and old.asset_id == asset_id:
                        raise Conflict("Asset already attached")
                    entry = MetadataJournal._read_pair(tx, asset_id)
                    _owned(entry, uid)
                    if {v.key.variant for v in entry.record.variants} != {"avatar", "portrait"}:
                        raise Conflict("Complete profile image variants required")
                    new = AvatarAttachment(asset_id, new_revision)
                    published = MetadataJournal._next_entry(
                        entry, now, (State.STORED,), State.READY, reference=new.reference(uid, now)
                    )
                if old is None and new is None:
                    return current_revision
                revoked = self._revoke(tx, old, uid, now) if old else None
                # All reads precede writes. Old reference revocation and new
                # publication are atomic with the domain profile pointer.
                if revoked is not None:
                    MetadataJournal._write_pair(tx, revoked)
                if published is not None:
                    MetadataJournal._write_pair(tx, published)
                tx.write(
                    path,
                    {
                        **profile,
                        PROFILE_FIELD: new.encode() if new else None,
                        "revision": new_revision,
                        "updated_at_ms": now,
                    },
                )
                return new_revision

            cost = PROFILE_CHANGE_COST if asset_id is not None else PROFILE_DETACH_COST
            revision = self._run(transaction, cost)
            if self._actor(credential) != uid:
                raise Forbidden("Profile identity changed")
            return revision
        finally:
            self._slot.release()

    def attach(self, credential: object, expected_revision: int, asset_id: UUID) -> int:
        if not isinstance(asset_id, UUID):
            raise Invalid("Invalid attachment identity")
        return self._change(credential, expected_revision, asset_id)

    def detach(self, credential: object, expected_revision: int) -> int:
        return self._change(credential, expected_revision, None)

    def allow_reference(self, uid: str, reference: FileReference) -> bool:
        """Current domain policy for the existing offline authorized read service."""
        path = _profile_path(uid)
        if not isinstance(reference, FileReference) or reference.identity != (
            PROJECT,
            "account",
            uid,
            "avatar",
        ):
            return False

        def transaction(tx: Transaction) -> bool:
            doc = tx.read(path)
            if doc is None or not _legacy_available(doc.data):
                return False
            pointer = _attachment(doc.data)
            return pointer is not None and (
                pointer.asset_id == reference.asset_id and pointer.revision == reference.revision
            )

        return self._run(transaction, PROFILE_READ_COST)
