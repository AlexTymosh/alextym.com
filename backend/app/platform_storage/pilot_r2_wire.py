"""R2 pilot request and response contract, validated on synthetic transports.

A direct SigV4 request is signed without a Boto3 client or SDK send/retry
path. The fixture entry point rejects real credentials. A separate dev-only
review module may prepare an envelope, but real transport remains denied. No bytes are served to an end user.
"""

import asyncio
from dataclasses import dataclass
from hashlib import sha256
import json
from urllib.parse import quote, urlencode

import httpx

from .domain import Disabled, InventoryPage, ObjectKey
from .inventory_wire import InventoryExpectation, parse_inventory
from .loopback_wire import LoopbackWireTransport
from .offline_pilot_group import PilotGroupPlan, STEP_COUNT
from .pilot_budget_plan import LIST_BODY_BOUND
from .providers.sdk import R2Connection
from .quota import Metric
from .wire_exchange import (
    MAX_CHUNKS,
    MAX_HEADER_BYTES,
    MAX_TIMEOUT_SECONDS,
    MAX_URL_BYTES,
    _content_length,
    _header_bytes,
)

FIXTURE_CONNECTION = R2Connection("0" * 32, "fixture-private", "default", "x" * 32, "y" * 64)
METHODS = ("PUT", "HEAD", "GET", "GET", "DELETE", "HEAD")
STATUSES = (200, 200, 200, 200, 204, 404)


def target_binding(connection: R2Connection) -> str:
    if type(connection) is not R2Connection:
        raise Disabled("Exact R2 connection required")
    # Bind account/bucket and key identity, not the secret, to the durable group.
    return sha256(
        json.dumps(
            [
                "pfs-r2-pilot-wire-v1",
                connection.endpoint,
                connection.bucket,
                sha256(connection.access_key_id.encode("ascii")).hexdigest(),
            ],
            separators=(",", ":"),
        ).encode()
    ).hexdigest()


def require_fixture(connection: R2Connection, plan: PilotGroupPlan, data: bytes) -> None:
    if (
        type(connection) is not R2Connection
        or connection != FIXTURE_CONNECTION
        or type(plan) is not PilotGroupPlan
        or plan.target_binding != target_binding(connection)
        or type(data) is not bytes
        or len(data) != plan.size
        or sha256(data).hexdigest() != plan.digest
    ):
        raise Disabled("Only the exact synthetic R2 group and payload are supported")


@dataclass(frozen=True, slots=True, repr=False)
class PreparedStep:
    index: int
    method: str
    url: str
    headers: tuple[tuple[bytes, bytes], ...]
    body: bytes
    request_bytes: int
    response_bound: int
    transfer_bound: int
    key: ObjectKey
    digest: str
    size: int
    bucket: str


@dataclass(frozen=True, slots=True)
class PilotObservation:
    step: int
    status: int
    request_bytes: int
    response_bytes: int
    payload_bytes: int
    # Point-in-time negative HEAD only. Never a durable absence/closure proof.
    negative_head: bool = False


def prepare_fixture_step(
    connection: R2Connection, plan: PilotGroupPlan, data: bytes, index: int
) -> PreparedStep:
    """Freeze the exact signed request and establish the allowance before claim."""
    require_fixture(connection, plan, data)
    return _prepare_signed_step(connection, plan, data, index)


def _step_url(connection: R2Connection, plan: PilotGroupPlan, index: int) -> str:
    """Canonical fixed schedule URL; both signer and dev envelope validator use it."""
    url = connection.endpoint + "/" + connection.bucket
    if index == 3:
        url += "?" + urlencode(
            [
                ("list-type", "2"),
                ("prefix", plan.key.purpose.value + "/"),
                ("max-keys", "1"),
                ("encoding-type", "url"),
            ],
            quote_via=quote,
        )
    else:
        url += "/" + plan.key.value
    return url


def _step_bounds(plan: PilotGroupPlan, index: int) -> tuple[int, int]:
    response_bound = plan.size if index == 2 else LIST_BODY_BOUND if index == 3 else 0
    cost = plan.requests()[index].cost
    return response_bound, min(
        cost.downstream.render_bytes,
        cost.downstream.vercel_bytes,
        cost.amounts()[Metric.GATEWAY_BYTES],
    )


def _prepare_signed_step(
    connection: R2Connection, plan: PilotGroupPlan, data: bytes, index: int
) -> PreparedStep:
    """Pure envelope construction. Callers must establish target and payload binding."""
    if (
        type(connection) is not R2Connection
        or type(plan) is not PilotGroupPlan
        or plan.target_binding != target_binding(connection)
        or type(data) is not bytes
        or len(data) != plan.size
        or sha256(data).hexdigest() != plan.digest
    ):
        raise Disabled("Signed step does not match group binding")
    if type(index) is not int or not 0 <= index < STEP_COUNT:
        raise Disabled("Invalid fixed pilot step")
    # The locked signer is a library operation only; no session creation,
    # credential lookup, endpoint discovery, retry, presign, or network.
    from botocore.auth import S3SigV4Auth
    from botocore.awsrequest import AWSRequest
    from botocore.credentials import Credentials

    method = METHODS[index]
    url = _step_url(connection, plan, index)
    body = data if index == 0 else b""
    headers = {
        "host": connection.endpoint.removeprefix("https://"),
        "content-length": str(len(body)),
        "accept-encoding": "identity",
        "connection": "close",
        "x-amz-content-sha256": sha256(body).hexdigest(),
    }
    if index == 0:
        headers.update(
            {
                "content-type": "image/webp",
                "if-none-match": "*",
                "x-amz-storage-class": "STANDARD",
                "x-amz-meta-sha256": plan.digest,
                "x-amz-meta-write-id": plan.key.attempt_id.hex,
            }
        )
    try:
        request = AWSRequest(method=method, url=url, data=body, headers=headers)
        S3SigV4Auth(
            Credentials(connection.access_key_id, connection.secret_access_key), "s3", "auto"
        ).add_auth(request)
        frozen = httpx.Request(method, url, headers=list(request.headers.items()), content=body)
        if (
            str(frozen.url) != url
            or len(url.encode("ascii")) > MAX_URL_BYTES
            or frozen.content != body
            or any(frozen.headers.get(k) != v for k, v in headers.items())
            or not frozen.headers.get("authorization", "").startswith(
                "AWS4-HMAC-SHA256 Credential=" + connection.access_key_id + "/"
            )
            or not frozen.headers.get("x-amz-date")
        ):
            raise Disabled("Signed pilot request changed")
        raw = tuple(frozen.headers.raw)
        request_bytes = len(method) + len(url) + 32 + _header_bytes(list(raw)) + len(body)
        response_bound, transfer_bound = _step_bounds(plan, index)
        if request_bytes + MAX_HEADER_BYTES + 32 + response_bound > transfer_bound:
            raise Disabled("Grouped transfer allowance insufficient")
        return PreparedStep(
            index,
            method,
            url,
            raw,
            body,
            request_bytes,
            response_bound,
            transfer_bound,
            plan.key,
            plan.digest,
            plan.size,
            connection.bucket,
        )
    except Exception:
        raise Disabled("R2 pilot request preparation failed") from None


def require_transport(transport: object) -> None:
    if type(transport) not in (httpx.MockTransport, LoopbackWireTransport):
        raise Disabled("Only synthetic or literal-loopback R2 transport is supported")


def _verify_response_headers(step: PreparedStep, response: httpx.Response) -> int | None:
    if response.status_code != STATUSES[step.index]:
        raise Disabled("R2 pilot result not confirmed")
    _header_bytes(list(response.headers.raw))
    if response.headers.get("content-encoding", "identity") != "identity":
        raise Disabled("Compressed R2 pilot response not permitted")
    length = _content_length(response.headers)
    if step.index in (1, 2):
        if (
            length != step.size
            or response.headers.get("content-type") != "image/webp"
            or response.headers.get("x-amz-meta-sha256") != step.digest
            or response.headers.get("x-amz-meta-write-id") != step.key.attempt_id.hex
            or response.headers.get("x-amz-storage-class", "STANDARD") != "STANDARD"
            or response.headers.get("transfer-encoding") is not None
        ):
            raise Disabled("R2 pilot object metadata differs")
    elif step.index == 5:
        # HEAD can advertise the hypothetical error body's Content-Length.
        # Never consume a body, accept a redirect or treat a 403 as absence.
        if (length is not None and length > LIST_BODY_BOUND) or response.headers.get(
            "transfer-encoding"
        ) is not None:
            raise Disabled("Unexpected negative HEAD framing")
    elif length is not None and length > step.response_bound:
        raise Disabled("R2 pilot response length exceeds reserved bound")
    if step.index == 3 and response.headers.get("content-type", "").split(";")[0] not in (
        "application/xml",
        "text/xml",
    ):
        raise Disabled("R2 pilot inventory content type differs")
    return length


async def exchange_fixture_step(
    step: PreparedStep, transport: httpx.MockTransport | LoopbackWireTransport, timeout: float
) -> PilotObservation:
    """Execute one bounded synthetic exchange, with no implicit second attempt."""
    require_transport(transport)
    return await _exchange_step(step, transport, timeout)


async def _exchange_step(
    step: PreparedStep, transport: httpx.AsyncBaseTransport, timeout: float
) -> PilotObservation:
    """Internal shared parser/exchange; caller owns the transport and claim fence."""
    if not 0 < timeout <= MAX_TIMEOUT_SECONDS:
        raise Disabled("R2 pilot lease expired")
    try:
        async with asyncio.timeout(timeout):
            async with httpx.AsyncClient(
                transport=transport,
                trust_env=False,
                follow_redirects=False,
                timeout=httpx.Timeout(timeout),
            ) as client:
                request = httpx.Request(
                    step.method, step.url, headers=step.headers, content=step.body
                )
                if str(request.url) != step.url or tuple(request.headers.raw) != step.headers:
                    raise Disabled("Frozen pilot request changed")
                response = await client.send(request, stream=True, follow_redirects=False)
                try:
                    length = _verify_response_headers(step, response)
                    if response.is_stream_consumed:
                        raise Disabled("Prebuffered pilot result not admitted")
                    count = size = 0
                    digest = sha256()
                    inventory_body = bytearray()
                    async for chunk in response.aiter_raw():
                        count += 1
                        if count > MAX_CHUNKS or len(chunk) > step.response_bound - size:
                            raise Disabled("R2 pilot response exceeds stream bound")
                        size += len(chunk)
                        digest.update(chunk)
                        if step.index == 3:
                            inventory_body.extend(chunk)
                    if step.index == 2 and (size != step.size or digest.hexdigest() != step.digest):
                        raise Disabled("R2 pilot content digest differs")
                    if step.index == 3:
                        if not size or (length is not None and size != length):
                            raise Disabled("Incomplete R2 pilot inventory")
                        page: InventoryPage = parse_inventory(
                            bytes(inventory_body),
                            InventoryExpectation(step.bucket, step.key.purpose, 1),
                        )
                        if (
                            page.cursor is not None
                            or len(page.items) != 1
                            or page.items[0].key != step.key.value
                            or page.items[0].size != step.size
                        ):
                            raise Disabled("R2 isolated bucket inventory differs")
                    elif step.index != 2 and size:
                        raise Disabled("Unexpected R2 pilot body")
                    total = _header_bytes(list(response.headers.raw)) + 32 + size
                    if step.request_bytes + total > step.transfer_bound:
                        raise Disabled("Grouped transfer allowance exceeded")
                    return PilotObservation(
                        step.index,
                        response.status_code,
                        step.request_bytes,
                        total,
                        size,
                        negative_head=step.index == 5,
                    )
                finally:
                    await response.aclose()
    except Exception:
        # Do not disclose signed URLs, keys, provider response or diagnostic body.
        raise Disabled("R2 pilot exchange denied or uncertain") from None
