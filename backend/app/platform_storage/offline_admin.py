"""Unmounted Owner admin API; no host registration or production auth adapter."""

from collections.abc import Callable
from typing import Protocol

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from .domain import Forbidden, Invalid
from .offline_control import OfflineStorageControl
from .offline_file_service import IdentityDenied
from .offline_gateway import _HEADERS, _credential
from .offline_reconciliation import InventoryReport, OfflineStorageAudit, UsageSnapshot
from .quota import QuotaExceeded
from .quota_store import StopConfirmation


class AdminMetrics(Protocol):
    def record(self, action: str, outcome: str) -> None: ...


def usage_projection(snapshot: UsageSnapshot) -> dict:
    # Explicit allowlist. The counters are logical charges, not an invoice or
    # measured billable usage. Return exact integer values as decimal strings.
    return {
        "observed_at_ms": snapshot.observed_at_ms,
        "control_active": snapshot.active,
        "budgets": [
            {
                "metric": row.metric,
                "window": row.window,
                "internal": str(row.internal),
                "hard_stop": str(row.hard_stop),
                "charged": str(row.charged),
                "blocked": row.blocked,
            }
            for row in snapshot.budgets
        ],
    }


def inventory_projection(report: InventoryReport) -> dict:
    # Do not serialize the actual continuation key, any credential, or a UID.
    return {
        "pages": report.pages,
        "terminal_page": report.inventory_complete,
        "coverage_from_start": report.coverage_from_start,
        "has_more": report.next_cursor is not None,
        "examined_assets": report.examined_assets,
        "unknown_assets": report.unknown_assets,
        "observed_objects": report.observed_objects,
        "observed_bytes": report.observed_bytes,
        "matching_sizes": report.matching_sizes,
        "mismatched_sizes": report.mismatched_sizes,
        "unexpected_objects": report.unexpected_objects,
        "missing_confirmed_variants": report.missing_confirmed_variants,
        "unobserved_pending_variants": report.unobserved_pending_variants,
        "pending_assets": report.pending_assets,
        "scope_conflicts": report.scope_conflicts,
        "needs_review": report.needs_review,
        "usage": usage_projection(report.usage),
    }


def _explicit_action(request: Request, name: str) -> None:
    # For isolated HTTP tests only. Actual BFF same-origin and auth/ingress
    # admission remain mandatory. No document, cursor or mutation body is accepted.
    if (
        request.headers.getlist("x-storage-confirm") != [name]
        or request.headers.getlist("transfer-encoding")
        or request.headers.getlist("content-length") not in ([], ["0"])
    ):
        raise Invalid("Explicit empty-body action required")


def build_offline_admin_router(
    audit: OfflineStorageAudit, control: OfflineStorageControl, metrics: AdminMetrics
) -> APIRouter:
    if type(audit) is not OfflineStorageAudit or type(control) is not OfflineStorageControl:
        raise Invalid("Only isolated offline Owner services are supported")
    router = APIRouter(prefix="/api/platform/files/v1/admin")

    def execute(action: str, invoke: Callable[[], dict | StopConfirmation]) -> JSONResponse:
        try:
            result = invoke()
            if isinstance(result, StopConfirmation):
                status = 200 if result == StopConfirmation.BOTH_ACKNOWLEDGED else 503
                body = {
                    "confirmation": result.value,
                    "in_flight_quiescence_proven": False,
                    "restart_available": False,
                }
                outcome = "acknowledged" if status == 200 else "unknown"
            else:
                status, body, outcome = 200, result, "ok"
        except IdentityDenied:
            status, body, outcome = 401, {"detail": "Verified identity required"}, "denied"
        except Forbidden:
            status, body, outcome = 404, {"detail": "Not found"}, "denied"
        except Invalid:
            status, body, outcome = 422, {"detail": "Invalid storage action"}, "invalid"
        except QuotaExceeded:
            status, body, outcome = 429, {"detail": "Storage budget exhausted"}, "denied"
        except Exception:
            status, body, outcome = 503, {"detail": "Storage diagnostics unavailable"}, "unknown"
        # Diagnostics cannot alter a committed stop or grant permission. No
        # extra transactions or network calls are required for this metric.
        try:
            metrics.record(action, outcome)
        except Exception:
            pass
        return JSONResponse(body, status_code=status, headers=_HEADERS)

    @router.get("/usage")
    def usage(request: Request) -> JSONResponse:
        return execute("usage", lambda: usage_projection(audit.usage(_credential(request))))

    @router.post("/reconcile")
    def reconcile(request: Request) -> JSONResponse:
        def invoke() -> dict:
            _explicit_action(request, "dry-run")
            return inventory_projection(audit.audit(_credential(request)))

        return execute("reconcile", invoke)

    @router.post("/control/stop")
    def stop(request: Request) -> JSONResponse:
        def invoke() -> StopConfirmation:
            _explicit_action(request, "stop")
            return control.stop(_credential(request))

        return execute("stop", invoke)

    return router
