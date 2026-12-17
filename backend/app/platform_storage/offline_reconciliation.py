"""PFS04A: bounded diagnostic inventory and usage, never a release authority.

Only an exact MemoryStorage provider is supported. Identity, transactions and
admission are trusted offline contracts. Observations are not a consistent
cross-store snapshot, proof of absence, or authorization to refund quota.
"""

from collections.abc import Callable
from dataclasses import dataclass, replace
from hashlib import sha256
from threading import BoundedSemaphore
from uuid import UUID, uuid4

from .domain import (
    MAX_OBJECT_BYTES,
    Disabled,
    Forbidden,
    Invalid,
    InventoryPage,
    NotFound,
    ObjectKey,
    Purpose,
    State,
    Uncertain,
)
from .metadata_journal import JournalEntry, MetadataJournal
from .offline_upload_service import BUCKET, PROJECT, OfflineIngressBudget
from .providers.memory import MemoryStorage
from .quota import (
    GLOBAL,
    REQUIRED_WINDOWS,
    AdmissionRequest,
    BudgetKey,
    DownstreamCost,
    Metric,
    Operation,
    QuotaLedger,
    RequestCost,
    RequestScope,
    ReservationState,
    Window,
)
from .quota_store import (
    CONTROL,
    Transaction,
    TransactionAdmission,
    TransactionCost,
    Transactions,
    decode_control,
    decode_scope,
    scope_path,
)

PAGE_SIZE = 16
MAX_PAGES = 2
MAX_SELECTED = 16
USAGE_COST = TransactionCost(2, 0)
LIST_OVERHEAD = 16_384 + PAGE_SIZE * 1_024


@dataclass(frozen=True, slots=True)
class BudgetUsage:
    metric: str
    window: str
    internal: int
    hard_stop: int
    charged: int

    @property
    def blocked(self) -> bool:
        return self.charged >= self.hard_stop


@dataclass(frozen=True, slots=True)
class UsageSnapshot:
    observed_at_ms: int
    active: bool
    budgets: tuple[BudgetUsage, ...]

    @property
    def storage_charged(self) -> int:
        return next(
            b.charged
            for b in self.budgets
            if (b.metric, b.window) == (Metric.STORAGE.value, Window.PHYSICAL.value)
        )


def _read_usage(tx: Transaction) -> UsageSnapshot:
    doc = tx.read(CONTROL)
    counters = tx.read(scope_path(GLOBAL))
    if doc is None or counters is None:
        raise Disabled("Global quota snapshot unavailable")
    control = decode_control(doc.data)
    limits, used = decode_scope(counters.data, GLOBAL, control)
    required = {
        BudgetKey(GLOBAL, metric, window)
        for metric, windows in REQUIRED_WINDOWS.items()
        for window in windows
    }
    if set(limits) != required or set(used) != required:
        raise Disabled("Incomplete global quota snapshot")
    now = doc.read_time_ms
    if type(now) is not int or not 0 <= now < 2**63:
        raise Disabled("Invalid snapshot time")
    try:
        control.require_active(now)
        active = True
    except Disabled:
        active = False
    rows = tuple(
        BudgetUsage(
            k.metric.value, k.window.value, limits[k].internal, limits[k].hard_stop, used[k]
        )
        for k in sorted(required, key=lambda key: (key.metric.value, key.window.value))
    )
    return UsageSnapshot(now, active, rows)


@dataclass(frozen=True, slots=True)
class InventoryReport:
    pages: int
    inventory_complete: bool  # terminal page seen, not a consistent snapshot
    selected_assets: int
    examined_assets: int
    unknown_assets: int
    observed_objects: int
    observed_bytes: int
    expected_objects: int
    expected_bytes: int
    matching_sizes: int
    mismatched_sizes: int
    unexpected_objects: int
    missing_confirmed_variants: int
    unobserved_pending_variants: int
    pending_assets: int
    scope_conflicts: int
    usage: UsageSnapshot
    # The cursor is internal to this exact MemoryStorage namespace. Never expose
    # it through a metrics projection or treat terminal suffix as full coverage.
    next_cursor: str | None = None
    coverage_from_start: bool = True

    @property
    def observed_above_charge(self) -> bool:
        # Diagnostic lower bound: even this one bucket/purpose exceeds global
        # charged bytes. The two observations are not an atomic snapshot.
        return self.observed_bytes > self.usage.storage_charged

    @property
    def needs_review(self) -> bool:
        """Observed warning only; false never certifies complete metadata coverage."""
        return (
            not self.inventory_complete
            or not self.coverage_from_start
            or not self.usage.active
            or any(b.blocked for b in self.usage.budgets)
            or self.observed_above_charge
            or any(
                (
                    self.unknown_assets,
                    self.mismatched_sizes,
                    self.unexpected_objects,
                    self.missing_confirmed_variants,
                    self.unobserved_pending_variants,
                    self.pending_assets,
                    self.scope_conflicts,
                )
            )
        )


def _asset_from_key(key: str) -> UUID:
    # Reject noncanonical keys, including invalid UUID version or path. No
    # arbitrary provider key is ever converted into a deletion command.
    if not isinstance(key, str) or len(key) > 160:
        raise Invalid("Invalid inventory key")
    try:
        purpose, asset, attempt, name = key.split("/")
        if not name.endswith(".webp"):
            raise ValueError
        parsed = ObjectKey(Purpose(purpose), UUID(asset), UUID(attempt), name[:-5])
        if parsed.purpose != Purpose.ACCOUNT or parsed.value != key:
            raise ValueError
        return parsed.asset_id
    except (ValueError, Invalid):
        raise Invalid("Invalid inventory key") from None


class OfflineStorageAudit:
    """Explicit operator-only, bounded inspection, without writes to assets.

    LIST consumes normal quota reservations (including maintenance); usage
    and journal reads consume independently budgeted transaction admission.
    No scheduled scan, HEAD, GET, DELETE, re-credit or production route.
    """

    def __init__(
        self,
        *,
        journal: MetadataJournal,
        ledger: QuotaLedger,
        storage: MemoryStorage,
        ingress: OfflineIngressBudget,
        transactions: Transactions,
        usage_admission: TransactionAdmission,
        verify_operator: Callable[[object], str],
        clock_ms: Callable[[], int],
    ) -> None:
        if type(storage) is not MemoryStorage or type(ingress) is not OfflineIngressBudget:
            raise Disabled("Only isolated offline audit is supported")
        self._journal = journal
        self._ledger = ledger
        self._storage = storage
        self._ingress = ingress
        self._transactions = transactions
        self._usage_admission = usage_admission
        self._verify_operator = verify_operator
        self._clock_ms = clock_ms
        self._slot = BoundedSemaphore(1)

    def _actor(self, credential: object) -> RequestScope:
        try:
            uid = self._verify_operator(credential)
            if not isinstance(uid, str) or uid == "demo-member":
                raise Forbidden("Operator denied")
            return RequestScope(PROJECT, uid, Purpose.ACCOUNT)
        except Exception:
            raise Forbidden("Verified storage operator required") from None

    def _authorize(self, credential: object, scope: RequestScope) -> None:
        if self._actor(credential) != scope:
            raise Forbidden("Storage operator changed")

    def _usage(self) -> UsageSnapshot:
        try:
            self._usage_admission.consume(USAGE_COST)
            return self._transactions.run(_read_usage, USAGE_COST)
        except Exception:
            raise Disabled("Global quota snapshot unavailable") from None

    def usage(self, credential: object) -> UsageSnapshot:
        if not self._slot.acquire(blocking=False):
            raise Disabled("Offline audit busy")
        try:
            self._ingress.consume()
            scope = self._actor(credential)
            result = self._usage()
            self._authorize(credential, scope)
            return result
        finally:
            self._slot.release()

    def _page(self, credential: object, scope: RequestScope, cursor: str | None) -> InventoryPage:
        self._authorize(credential, scope)
        request = AdmissionRequest(
            uuid4(),
            scope,
            RequestCost(
                Operation.LIST,
                0,
                DownstreamCost(LIST_OVERHEAD, 16_384, 9, 7),
                maintenance=True,
            ),
            sha256(f"offline-audit-v1\0account\0{PAGE_SIZE}\0{cursor or ''}".encode()).hexdigest(),
        )
        reserved = self._ledger.reserve(request)
        if reserved.request != request or reserved.state != ReservationState.RESERVED:
            raise Disabled("No matching unused inventory reservation")
        permit = self._ledger.claim(request.request_id)
        if permit != replace(reserved, state=ReservationState.CLAIMED):
            raise Disabled("Inventory claim differs from reservation")
        try:
            self._authorize(credential, scope)
            now = self._clock_ms()
            if type(now) is not int or not 0 <= now < permit.expires_at_ms:
                raise Disabled("Inventory claim expired")
            page = self._storage.list_page(Purpose.ACCOUNT, PAGE_SIZE, cursor)
            self._validate_page(page, cursor)
        except Exception:
            try:
                self._ledger.finish(request.request_id, uncertain=True)
            except Exception:
                pass
            raise Uncertain("Inventory attempt requires review") from None
        closed = self._ledger.finish(request.request_id, uncertain=False)
        if closed != replace(permit, state=ReservationState.FINISHED):
            raise Disabled("Inventory outcome differs from claim")
        return page

    @staticmethod
    def _validate_page(page: InventoryPage, cursor: str | None) -> None:
        if (
            not isinstance(page, InventoryPage)
            or not isinstance(page.items, tuple)
            or len(page.items) > PAGE_SIZE
        ):
            raise Invalid("Invalid inventory page")
        previous = cursor or ""
        for item in page.items:
            _asset_from_key(item.key)
            if item.key <= previous or type(item.size) is not int or item.size <= 0:
                raise Invalid("Invalid or unordered inventory item")
            if item.size > MAX_OBJECT_BYTES:
                raise Invalid("Inventory object exceeds known bound")
            previous = item.key
        # This is the exact memory fake's cursor contract, NOT opaque R2 tokens.
        if page.cursor is not None and (
            len(page.items) != PAGE_SIZE or page.cursor != previous or not page.items
        ):
            raise Invalid("Invalid inventory continuation")

    def audit(
        self,
        credential: object,
        selected: tuple[UUID, ...] = (),
        *,
        after: str | None = None,
    ) -> InventoryReport:
        """Scan at most two pages after a previously observed internal cursor.

        Each invocation is a separate observation, never a snapshot across pages.
        The caller may resume after a canonical key, not an opaque R2 token.
        """
        if after is not None:
            _asset_from_key(after)
        if (
            not isinstance(selected, tuple)
            or len(selected) > MAX_SELECTED
            or any(not isinstance(i, UUID) or i.version != 4 for i in selected)
            or len(set(selected)) != len(selected)
        ):
            raise Invalid("Invalid selected asset batch")
        if not self._slot.acquire(blocking=False):
            raise Disabled("Offline audit busy")
        try:
            self._ingress.consume()
            scope = self._actor(credential)
            observed: dict[str, int] = {}
            cursor = after
            pages = 0
            for _ in range(MAX_PAGES):
                page = self._page(credential, scope, cursor)
                pages += 1
                for item in page.items:
                    if item.key in observed:
                        raise Disabled("Repeated inventory object")
                    observed[item.key] = item.size
                cursor = page.cursor
                if cursor is None:
                    break
            complete = cursor is None
            ids = set(selected) | {_asset_from_key(key) for key in observed}
            expected: dict[str, tuple[int, State]] = {}
            unknown = pending = conflicts = 0
            for asset_id in sorted(ids):
                self._authorize(credential, scope)
                try:
                    entry = self._journal.get(asset_id)
                except NotFound:
                    unknown += 1
                    continue
                if not isinstance(entry, JournalEntry) or entry.record.asset.asset_id != asset_id:
                    raise Disabled("Invalid journal response")
                a = entry.record.asset
                if (
                    a.project_id != PROJECT
                    or a.purpose != Purpose.ACCOUNT
                    or a.scope_type != "account"
                    or a.scope_id != a.owner_id
                    or any(
                        (v.provider, v.bucket_alias) != ("memory", BUCKET)
                        for v in entry.record.variants
                    )
                ):
                    conflicts += 1
                    continue
                if a.state not in (State.STORED, State.READY, State.DELETED):
                    pending += 1
                for v in entry.record.variants:
                    if v.key.value in expected:
                        raise Disabled("Duplicate journal locator")
                    expected[v.key.value] = (v.info.size, a.state)
            matching = sum(
                key in expected and expected[key][0] == size for key, size in observed.items()
            )
            mismatched = sum(
                key in expected and expected[key][0] != size for key, size in observed.items()
            )
            missing = 0
            unobserved_pending = 0
            if complete:
                for key, (_, state) in expected.items():
                    if key not in observed and (after is None or key > after):
                        if state in (State.STORED, State.READY):
                            missing += 1
                        else:
                            unobserved_pending += 1
            self._authorize(credential, scope)
            usage = self._usage()
            self._authorize(credential, scope)
            return InventoryReport(
                pages=pages,
                inventory_complete=complete,
                selected_assets=len(selected),
                examined_assets=len(ids),
                unknown_assets=unknown,
                observed_objects=len(observed),
                observed_bytes=sum(observed.values()),
                expected_objects=len(expected),
                expected_bytes=sum(size for size, _ in expected.values()),
                matching_sizes=matching,
                mismatched_sizes=mismatched,
                unexpected_objects=len(observed) - matching - mismatched,
                missing_confirmed_variants=missing,
                unobserved_pending_variants=unobserved_pending,
                pending_assets=pending,
                scope_conflicts=conflicts,
                usage=usage,
                next_cursor=cursor,
                coverage_from_start=after is None,
            )
        finally:
            self._slot.release()
