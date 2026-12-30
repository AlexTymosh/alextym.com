"""Explicit offline operator stop; no restart or proof of writer quiescence."""

from collections.abc import Callable
from threading import BoundedSemaphore

from .domain import Disabled, Forbidden, Purpose
from .offline_upload_service import PROJECT, OfflineIngressBudget
from .quota import RequestScope
from .quota_store import StopConfirmation, TransactionalQuotaLedger


class OfflineStorageControl:
    def __init__(
        self,
        *,
        ledger: TransactionalQuotaLedger,
        ingress: OfflineIngressBudget,
        verify_operator: Callable[[object], str],
    ) -> None:
        if (
            type(ledger) is not TransactionalQuotaLedger
            or type(ingress) is not OfflineIngressBudget
        ):
            raise Disabled("Only isolated offline stop is supported")
        self._ledger = ledger
        self._ingress = ingress
        self._verify = verify_operator
        self._slot = BoundedSemaphore(1)

    def _actor(self, credential: object) -> RequestScope:
        try:
            uid = self._verify(credential)
            if not isinstance(uid, str) or uid == "demo-member":
                raise Forbidden("Operator denied")
            return RequestScope(PROJECT, uid, Purpose.ACCOUNT)
        except Exception:
            raise Forbidden("Verified storage operator required") from None

    def stop(self, credential: object) -> StopConfirmation:
        if not self._slot.acquire(blocking=False):
            raise Disabled("Offline stop busy")
        try:
            # Configure a dedicated finite operator ingress allowance, not the
            # exhausted ordinary upload allowance. No ordinary DB read first.
            self._ingress.consume()
            actor = self._actor(credential)
            result = self._ledger.stop_with_confirmation()
            if self._actor(credential) != actor:
                raise Forbidden("Storage operator changed")
            return result
        finally:
            self._slot.release()
