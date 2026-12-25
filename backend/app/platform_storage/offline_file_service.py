"""PFS03B2B: isolated self-account reads and revoke-before-delete.

This is a reference service over the exact MemoryStorage fake. The identity,
reference policy, transaction and quota ports are trusted offline contracts.
No domain attachment, publication, production provider or quota refund.
"""

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import replace
from hashlib import sha256
from threading import BoundedSemaphore
from typing import TypeVar
from uuid import UUID, uuid4

from .domain import (
    MAX_OBJECT_BYTES,
    Conflict,
    Disabled,
    FileVariant,
    Forbidden,
    Invalid,
    NotFound,
    Purpose,
    State,
    Uncertain,
)
from .metadata import FileReference
from .metadata_journal import JournalEntry, MetadataJournal
from .offline_upload_service import (
    BUCKET,
    PROJECT,
    TRANSFER_OVERHEAD,
    OfflineIngressBudget,
    UploadReceipt,
)
from .providers.memory import MemoryStorage
from .quota import (
    AdmissionRequest,
    DownstreamCost,
    Operation,
    QuotaLedger,
    RequestCost,
    RequestScope,
    ReservationState,
)

T = TypeVar("T")


class IdentityDenied(Forbidden):
    """No currently verified personal identity."""


class OfflineAccountFileService:
    """Owner-only status, READY read and explicit deletion; no live storage.

    A READY record is insufficient to read: the trusted reference policy must
    also authorize the current actor. The policy cannot attach an asset here.
    Deleting never invokes or pretends to update the actual account profile.
    """

    def __init__(
        self,
        *,
        journal: MetadataJournal,
        ledger: QuotaLedger,
        storage: MemoryStorage,
        ingress: OfflineIngressBudget,
        verify_actor: Callable[[object], str],
        allow_reference: Callable[[str, FileReference], bool],
        clock_ms: Callable[[], int],
    ) -> None:
        if type(storage) is not MemoryStorage or type(ingress) is not OfflineIngressBudget:
            raise Disabled("Only isolated offline storage and ingress are supported")
        self._journal = journal
        self._ledger = ledger
        self._storage = storage
        self._ingress = ingress
        self._verify_actor = verify_actor
        self._allow_reference = allow_reference
        self._clock_ms = clock_ms
        self._slot = BoundedSemaphore(1)

    def _actor(self, credential: object) -> RequestScope:
        try:
            uid = self._verify_actor(credential)
            if not isinstance(uid, str) or uid == "demo-member":
                raise IdentityDenied("Personal identity required")
            return RequestScope(PROJECT, uid, Purpose.ACCOUNT)
        except Exception:
            raise IdentityDenied("Verified personal identity required") from None

    def _same_actor(self, credential: object, scope: RequestScope) -> None:
        if self._actor(credential) != scope:
            raise IdentityDenied("Identity changed")

    def _now(self) -> int:
        now = self._clock_ms()
        if type(now) is not int or not 0 <= now < 2**63:
            raise Disabled("Invalid server clock")
        return now

    @contextmanager
    def _request(self, credential: object, asset_id: UUID) -> Iterator[RequestScope]:
        if not isinstance(asset_id, UUID) or asset_id.version != 4:
            raise NotFound("Asset not found")
        if not self._slot.acquire(blocking=False):
            raise Disabled("Offline file service busy")
        try:
            # Deliberately share the finite, pessimistic offline ingress model.
            # Even a denied status/read/delete consumes a maximum-body credit.
            self._ingress.consume()
            yield self._actor(credential)
        finally:
            self._slot.release()

    def _entry(self, asset_id: UUID, scope: RequestScope) -> JournalEntry:
        entry = self._journal.get(asset_id)
        a = entry.record.asset
        if (
            a.asset_id != asset_id
            or a.owner_id != scope.user_id
            or a.project_id != scope.project_id
            or a.purpose != scope.purpose
            or a.scope_type != "account"
            or a.scope_id != scope.user_id
            or any(
                (v.provider, v.bucket_alias) != ("memory", BUCKET) for v in entry.record.variants
            )
        ):
            raise NotFound("Asset not found")
        return entry

    @staticmethod
    def _receipt(entry: JournalEntry) -> UploadReceipt:
        a = entry.record.asset
        return UploadReceipt(a.asset_id, entry.operation.operation_id, a.state, a.revision)

    def _readable(self, entry: JournalEntry, scope: RequestScope) -> None:
        record = entry.record
        now = self._now()
        if now < record.updated_at_ms:
            raise Disabled("Invalid metadata clock")
        if (
            record.asset.state != State.READY
            or len(record.references) != 1
            or (record.expires_at_ms is not None and now >= record.expires_at_ms)
        ):
            raise NotFound("Asset not found")
        try:
            allowed = self._allow_reference(scope.user_id, record.references[0])
        except Exception:
            raise Disabled("Reference policy unavailable") from None
        if allowed is not True:
            raise NotFound("Asset not found")

    def _attempt(
        self,
        scope: RequestScope,
        variant: FileVariant,
        operation: Operation,
        invoke: Callable[[], T],
        authorize: Callable[[], None],
    ) -> T:
        """One accounted fake-provider attempt, including absence checks.

        A new explicit attempt has a new ID. No automatic retries, refunds,
        direct reads or hidden HEAD operations. The actual wire fence and
        downstream measured limits remain mandatory before production wiring.
        """
        if operation not in (Operation.GET, Operation.HEAD, Operation.DELETE):
            raise Invalid("Unsupported offline file operation")
        size = variant.info.size if operation == Operation.GET else 0
        request = AdmissionRequest(
            uuid4(),
            scope,
            RequestCost(
                operation,
                size,
                DownstreamCost(size + TRANSFER_OVERHEAD, size + TRANSFER_OVERHEAD, 9, 7),
                maintenance=operation != Operation.GET,
            ),
            sha256(
                (
                    f"offline-file-v1\0{operation.value}\0{variant.key.value}\0"
                    f"{variant.info.size}\0{variant.info.sha256}"
                ).encode()
            ).hexdigest(),
        )
        reserved = self._ledger.reserve(request)
        if reserved.request != request or reserved.state != ReservationState.RESERVED:
            raise Disabled("No unused matching reservation")
        permit = self._ledger.claim(request.request_id)
        if permit != replace(reserved, state=ReservationState.CLAIMED):
            raise Disabled("Quota claim differs from reservation")
        # Claim admission is not a substitute for current authorization. A
        # denial here burns the claim but must not dispatch to the provider.
        try:
            authorize()
            if self._now() >= permit.expires_at_ms:
                raise Disabled("Quota claim expired before dispatch")
        except Exception:
            try:
                self._ledger.finish(request.request_id, uncertain=True)
            except Exception:
                pass
            raise
        try:
            result = invoke()
        except Exception:
            try:
                self._ledger.finish(request.request_id, uncertain=True)
            except Exception:
                pass  # the charged claim is retained
            raise Uncertain("File operation requires reconciliation") from None
        closed = self._ledger.finish(request.request_id, uncertain=False)
        if closed != replace(permit, state=ReservationState.FINISHED):
            raise Disabled("Quota outcome differs from claim")
        return result

    def status(self, credential: object, asset_id: UUID) -> UploadReceipt:
        with self._request(credential, asset_id) as scope:
            entry = self._entry(asset_id, scope)
            self._same_actor(credential, scope)
            return self._receipt(entry)

    def read(self, credential: object, asset_id: UUID, name: str) -> bytes:
        if not isinstance(name, str) or name not in {"avatar", "portrait"}:
            raise NotFound("Asset not found")
        with self._request(credential, asset_id) as scope:
            entry = self._entry(asset_id, scope)
            self._readable(entry, scope)
            variant = next((v for v in entry.record.variants if v.key.variant == name), None)
            if variant is None:
                raise NotFound("Asset not found")
            self._same_actor(credential, scope)

            def load() -> bytes:
                # Read a bounded known size and verify before returning any bytes.
                with self._storage.open_read(variant.key, variant.info) as stream:
                    data = stream.read(variant.info.size + 1)
                if (
                    not isinstance(data, bytes)
                    or len(data) != variant.info.size
                    or len(data) > MAX_OBJECT_BYTES
                    or sha256(data).hexdigest() != variant.info.sha256
                ):
                    raise Invalid("File bytes differ from verified metadata")
                return data

            def authorize_read() -> None:
                self._same_actor(credential, scope)
                current = self._entry(asset_id, scope)
                if current != entry:
                    raise NotFound("Asset not found")
                self._readable(current, scope)

            data = self._attempt(scope, variant, Operation.GET, load, authorize_read)
            self._same_actor(credential, scope)
            current = self._entry(asset_id, scope)
            if current != entry:
                raise NotFound("Asset not found")
            self._readable(current, scope)
            return data

    def _head(
        self, scope: RequestScope, variant: FileVariant, authorize: Callable[[], None]
    ) -> bool:
        def check() -> bool:
            try:
                info = self._storage.head(variant.key)
            except NotFound:
                return False  # only a confirmed, accounted HEAD proves absence
            if info != variant.info:
                raise Invalid("Object identity or metadata mismatch")
            return True

        return self._attempt(scope, variant, Operation.HEAD, check, authorize)

    def delete(self, credential: object, asset_id: UUID) -> UploadReceipt:
        """Revoke first, then verify exact absence; explicit replay only.

        A PROCESSING or UNCERTAIN asset may still have a writer and is not
        deletable. DELETING is durable and can be retried by the owner; each
        new HEAD/DELETE is charged. A tombstone replay never calls storage.
        No physical-byte release or automatic cleanup is implemented.
        """
        with self._request(credential, asset_id) as scope:
            entry = self._entry(asset_id, scope)
            self._same_actor(credential, scope)
            state = entry.record.asset.state
            if state == State.DELETED:
                return self._receipt(entry)
            if state != State.DELETING:
                # A failed/ambiguous commit is not a confirmed revocation.
                entry = self._journal.revoke(entry, self._now())
            if entry.record.asset.state != State.DELETING or entry.record.references:
                raise Disabled("Confirmed revocation required")

            def authorize_delete() -> None:
                self._same_actor(credential, scope)
                if self._entry(asset_id, scope) != entry:
                    raise Conflict("Deletion metadata changed")

            absent = []
            for variant in entry.record.variants:
                self._same_actor(credential, scope)
                if self._head(scope, variant, authorize_delete):
                    self._same_actor(credential, scope)
                    self._attempt(
                        scope,
                        variant,
                        Operation.DELETE,
                        lambda: self._storage.delete(variant.key),
                        authorize_delete,
                    )
                    self._same_actor(credential, scope)
                    if self._head(scope, variant, authorize_delete):
                        raise Uncertain("Object absence not confirmed")
                absent.append(variant.key)
            self._same_actor(credential, scope)
            deleted = self._journal.record_verified_delete(entry, self._now(), tuple(absent))
            return self._receipt(deleted)
