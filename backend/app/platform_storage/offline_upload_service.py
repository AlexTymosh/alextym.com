"""PFS03B2A: isolated account upload orchestration, never a live gateway.

Only the exact in-memory object provider is allowed. Journal and quota ports
are for transaction fixtures or an explicitly isolated local emulator. No host
wiring, cloud verifier, public route, publication or quota refund is provided.
"""

from collections.abc import Callable
from dataclasses import dataclass, replace
from hashlib import sha256
from threading import BoundedSemaphore, Lock
from uuid import UUID

from .domain import (
    MAX_OBJECT_BYTES,
    Conflict,
    Disabled,
    Forbidden,
    Invalid,
    Purpose,
    State,
    Uncertain,
)
from .image_processing import process_image
from .metadata_journal import ImagePlan, JournalEntry, MetadataJournal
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

PROJECT = "host"
BUCKET = "offline"
# Conservative synthetic costs, NOT verified production transfer/RPC bounds.
# The independently admitted journal and quota transactions still require a
# partition of the same total Firestore budget; these numbers do not mint credit.
TRANSFER_OVERHEAD = 16 * 1024


class OfflineIngressBudget:
    """Finite process-local test allowance, not durable production admission.

    Charge the maximum body size before auth or body reading, even on denial.
    No automatic refill or refund. Auth/CPU work is bounded by request count.
    """

    def __init__(self, *, requests: int, input_bytes: int) -> None:
        if (
            type(requests) is not int
            or type(input_bytes) is not int
            or not 0 <= requests <= 10_000
            or not 0 <= input_bytes <= 10_000 * MAX_OBJECT_BYTES
        ):
            raise Invalid("Invalid offline ingress allowance")
        self._requests = requests
        self._bytes = input_bytes
        self._lock = Lock()

    def consume(self) -> None:
        with self._lock:
            if self._requests < 1 or self._bytes < MAX_OBJECT_BYTES:
                raise Disabled("Offline ingress allowance exhausted")
            self._requests -= 1
            self._bytes -= MAX_OBJECT_BYTES


@dataclass(frozen=True, slots=True)
class UploadReceipt:
    """Safe projection: no owner UID, locator, credential or operation fingerprint."""

    asset_id: UUID
    operation_id: UUID
    state: State
    revision: int


def _receipt(entry: JournalEntry) -> UploadReceipt:
    a = entry.record.asset
    return UploadReceipt(a.asset_id, entry.operation.operation_id, a.state, a.revision)


class OfflineAccountUploadService:
    """Self-account uploads only; STORED does not mean attached or readable.

    `verify_actor` is a trusted injected test verifier, called with an opaque
    credential; never use a UID supplied by an HTTP body. `read_body` is a
    trusted offline fixture loader; it is not an ASGI bounded-stream reader.
    The exact MemoryStorage type fence prevents accidentally invoking R2 here.
    """

    def __init__(
        self,
        *,
        journal: MetadataJournal,
        ledger: QuotaLedger,
        storage: MemoryStorage,
        ingress: OfflineIngressBudget,
        verify_actor: Callable[[object], str],
        clock_ms: Callable[[], int],
    ) -> None:
        if type(storage) is not MemoryStorage or type(ingress) is not OfflineIngressBudget:
            raise Disabled("Only isolated offline storage and ingress are supported")
        self._journal = journal
        self._ledger = ledger
        self._storage = storage
        self._ingress = ingress
        self._verify_actor = verify_actor
        self._clock_ms = clock_ms
        self._slot = BoundedSemaphore(1)

    def _actor(self, credential: object) -> RequestScope:
        try:
            uid = self._verify_actor(credential)
            if uid == "demo-member" or not isinstance(uid, str):
                raise Forbidden("Personal identity required")
            return RequestScope(PROJECT, uid, Purpose.ACCOUNT)
        except Exception:
            raise Forbidden("Verified personal identity required") from None

    def _same_actor(self, credential: object, scope: RequestScope) -> None:
        if self._actor(credential) != scope:
            raise Forbidden("Identity changed")

    def _now(self) -> int:
        now = self._clock_ms()
        if type(now) is not int or not 0 <= now < 2**63:
            raise Disabled("Invalid server clock")
        return now

    @staticmethod
    def _check_scope(entry: JournalEntry, scope: RequestScope) -> None:
        a = entry.record.asset
        if (
            a.owner_id != scope.user_id
            or a.project_id != scope.project_id
            or a.purpose != scope.purpose
            or a.scope_type != "account"
            or a.scope_id != scope.user_id
            or any(
                (v.provider, v.bucket_alias) != ("memory", BUCKET) for v in entry.record.variants
            )
        ):
            raise Forbidden("Asset scope denied")

    def upload(
        self,
        credential: object,
        request_id: UUID,
        read_body: Callable[[int], bytes],
    ) -> UploadReceipt:
        if not isinstance(request_id, UUID) or request_id.version != 4:
            raise Invalid("Invalid request identity")
        if not self._slot.acquire(blocking=False):
            raise Disabled("Offline upload service busy")
        try:
            self._ingress.consume()
            scope = self._actor(credential)
            raw = read_body(MAX_OBJECT_BYTES)
            if not isinstance(raw, bytes) or not 0 < len(raw) <= MAX_OBJECT_BYTES:
                raise Invalid("Invalid bounded body")
            images = process_image(raw, scope.purpose)
            plans = tuple(
                ImagePlan(i.name, len(i.data), i.digest, i.width, i.height) for i in images
            )
            by_name = {i.name: i.data for i in images}
            self._same_actor(credential, scope)
            entry = self._journal.begin(
                actor_id=scope.user_id,
                project_id=scope.project_id,
                purpose=scope.purpose,
                scope_type="account",
                scope_id=scope.user_id,
                request_id=request_id,
                # Correlation only, never a provider permit. Each immutable
                # variant uses its unique attempt UUID as its quota request ID.
                reservation_id=request_id,
                plans=plans,
                provider="memory",
                bucket_alias=BUCKET,
                now_ms=self._now(),
            )
            self._check_scope(entry, scope)
            if entry.record.asset.state in (State.STORED, State.READY, State.DELETED):
                self._same_actor(credential, scope)
                return _receipt(entry)
            if entry.record.asset.state != State.RESERVED:
                raise Conflict("Upload not safely retryable")
            # An ambiguous claim must never dispatch. Do not catch this as a
            # confirmed claim or issue another claim within the same invocation.
            claimed = self._journal.claim_upload(entry, self._now())
            try:
                verified = []
                for variant in claimed.record.variants:
                    self._same_actor(credential, scope)
                    data = by_name[variant.key.variant]
                    if (
                        len(data) != variant.info.size
                        or sha256(data).hexdigest() != variant.info.sha256
                    ):
                        raise Invalid("Prepared bytes differ from immutable plan")
                    request = AdmissionRequest(
                        variant.key.attempt_id,
                        scope,
                        RequestCost(
                            Operation.PUT,
                            len(data),
                            DownstreamCost(
                                len(data) + TRANSFER_OVERHEAD,
                                TRANSFER_OVERHEAD,
                                9,
                                7,
                            ),
                        ),
                        sha256(
                            f"offline-put-v1\0{variant.key.value}\0{variant.info.sha256}".encode()
                        ).hexdigest(),
                    )
                    reserved = self._ledger.reserve(request)
                    if reserved.request != request or reserved.state != ReservationState.RESERVED:
                        raise Conflict("No unused matching reservation")
                    permit = self._ledger.claim(request.request_id)
                    if (
                        permit.request != request
                        or permit.state != ReservationState.CLAIMED
                        or permit.generation != reserved.generation
                        or permit.billing_id != reserved.billing_id
                        or permit.daily_id != reserved.daily_id
                    ):
                        raise Disabled("Quota claim differs from reservation")
                    try:
                        info = self._storage.put_new(variant.key, data)
                        # MemoryStorage derives this descriptor from actual
                        # stored bytes. Live provider evidence needs its own fence.
                        if info != variant.info:
                            raise Invalid("Stored bytes differ from plan")
                    except Exception:
                        try:
                            self._ledger.finish(request.request_id, uncertain=True)
                        except Exception:
                            pass  # retain charged claim; no retry/refund
                        raise
                    # If this response is lost, do not reissue PUT or close.
                    closed = self._ledger.finish(request.request_id, uncertain=False)
                    if (
                        closed.request != request
                        or closed.state != ReservationState.FINISHED
                        or closed.generation != permit.generation
                        or closed.billing_id != permit.billing_id
                        or closed.daily_id != permit.daily_id
                    ):
                        raise Disabled("Quota outcome differs from claim")
                    verified.append(replace(variant, info=info))
                self._same_actor(credential, scope)
                stored = self._journal.record_verified_store(claimed, self._now(), tuple(verified))
                return _receipt(stored)
            except Exception:
                # A failed final CAS may already have committed STORED; never
                # overwrite it. The original expected pair is the fence.
                try:
                    self._journal.mark_uncertain(claimed, self._now())
                except Exception:
                    pass
                raise Uncertain("Upload requires reconciliation") from None
        finally:
            self._slot.release()
