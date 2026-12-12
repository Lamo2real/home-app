from __future__ import annotations

import base64
import json
import os
import socket
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import boto3
import httpx
import pytest
import respx
from moto import mock_aws

os.environ.setdefault("AWS_DEFAULT_REGION", "eu-north-1")
os.environ.setdefault("AWS_ACCESS_KEY_ID", "testing")
os.environ.setdefault("AWS_SECRET_ACCESS_KEY", "testing")
os.environ.setdefault("POWERTOOLS_SERVICE_NAME", "home-api-test")

from home_api.config import Settings
from home_api.services import Services, build_services, set_services

# Tests never use the network. Above all they never reach the owner's real Hue lights: Hue allows
# only 50 000 calls a day for the whole app, and a test that slipped past the mocks could use
# them up and lock the owner out (it happened on 2026-12-11). Hue is mocked with respx and AWS
# with moto, so nothing here needs a real connection; one to anywhere but this machine fails.
_LOCAL = {"127.0.0.1", "::1", "localhost"}
_real_connect = socket.socket.connect
_real_connect_ex = socket.socket.connect_ex


def _refuse_remote(address: Any) -> None:
    if isinstance(address, tuple) and address and str(address[0]) not in _LOCAL:
        raise RuntimeError(f"tests may not use the network (tried {address[0]}); mock it instead")


def _local_connect(self: socket.socket, address: Any) -> None:
    _refuse_remote(address)
    _real_connect(self, address)


def _local_connect_ex(self: socket.socket, address: Any) -> int:
    _refuse_remote(address)
    return _real_connect_ex(self, address)


socket.socket.connect = _local_connect  # type: ignore[method-assign]
socket.socket.connect_ex = _local_connect_ex  # type: ignore[method-assign]

FIXTURES = Path(__file__).parent / "fixtures"
HUE = "https://api.meethue.com"
TABLE = "home-app-test"
IMPORT_BUCKET = "home-app-import-test"
START = datetime(2026, 12, 10, 12, 0, tzinfo=UTC).timestamp()

ACCESS = "synthetic-access-token-AAAA"
REFRESH = "synthetic-refresh-token-BBBB"
APP_KEY = "synthetic-app-key-CCCC"
CLIENT = {"clientId": "synthetic-client-id", "clientSecret": "synthetic-client-secret", "appId": "home-app"}


class FakeClock:
    """Time only moves when someone sleeps (or a test calls `advance`)."""

    def __init__(self, start: float = START) -> None:
        self.t = start
        self.mono = 1000.0
        self.sleeps: list[float] = []

    def now(self) -> float:
        return self.t

    def monotonic(self) -> float:
        return self.mono

    def sleep(self, seconds: float) -> None:
        self.sleeps.append(round(seconds, 6))
        self.advance(seconds)

    def advance(self, seconds: float) -> None:
        self.t += seconds
        self.mono += seconds


def fixture(name: str) -> dict[str, Any]:
    data: dict[str, Any] = json.loads((FIXTURES / name).read_text())
    return data


def ids() -> dict[str, str]:
    return fixture("ids.json")


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def aws() -> Iterator[dict[str, Any]]:
    with mock_aws():
        ddb = boto3.client("dynamodb", region_name="eu-north-1")
        ddb.create_table(
            TableName=TABLE,
            KeySchema=[{"AttributeName": "pk", "KeyType": "HASH"}, {"AttributeName": "sk", "KeyType": "RANGE"}],
            AttributeDefinitions=[
                {"AttributeName": "pk", "AttributeType": "S"},
                {"AttributeName": "sk", "AttributeType": "S"},
            ],
            BillingMode="PAY_PER_REQUEST",
        )
        sm = boto3.client("secretsmanager", region_name="eu-north-1")
        # As Terraform creates them: no value yet.
        sm.create_secret(Name="home-app/hue-client")
        sm.create_secret(Name="home-app/hue-tokens")
        s3 = boto3.client("s3", region_name="eu-north-1")
        s3.create_bucket(Bucket=IMPORT_BUCKET, CreateBucketConfiguration={"LocationConstraint": "eu-north-1"})
        idp = boto3.client("cognito-idp", region_name="eu-north-1")
        pool = idp.create_user_pool(PoolName="home-app-test", UsernameAttributes=["email"])["UserPool"]["Id"]
        user = idp.admin_create_user(
            UserPoolId=pool,
            Username="anna@example.com",
            UserAttributes=[{"Name": "email", "Value": "anna@example.com"}],
        )["User"]
        yield {"ddb": ddb, "sm": sm, "s3": s3, "idp": idp, "pool": pool, "username": user["Username"]}


@pytest.fixture
def hue() -> Iterator[respx.MockRouter]:
    with respx.mock(base_url=HUE, assert_all_called=False, assert_all_mocked=True) as router:
        yield router


@pytest.fixture
def meteo() -> respx.MockRouter:
    """Open-Meteo, mocked through the sky client's own transport (routes use absolute URLs)."""
    return respx.MockRouter(assert_all_called=False, assert_all_mocked=True)


@pytest.fixture
def svc(aws: dict[str, Any], clock: FakeClock, hue: respx.MockRouter, meteo: respx.MockRouter) -> Iterator[Services]:
    settings = Settings(
        table_name=TABLE,
        hue_client_secret_id="home-app/hue-client",
        hue_tokens_secret_id="home-app/hue-tokens",
        user_pool_id=aws["pool"],
        version="test-1",
        import_bucket=IMPORT_BUCKET,
        import_worker_function="home-app-import",
    )
    services = build_services(
        settings,
        clock=clock,
        http=httpx.Client(base_url=HUE),
        sky_http=httpx.Client(transport=httpx.MockTransport(meteo.handler)),
    )
    services.lambdas = FakeLambda()  # type: ignore[assignment]
    set_services(services)
    yield services
    set_services(None)


class FakeLambda:
    """Records async invokes of the import worker instead of calling Lambda."""

    def __init__(self) -> None:
        self.invocations: list[dict[str, Any]] = []
        self.fail = False

    def invoke(self, **kwargs: Any) -> dict[str, Any]:
        if self.fail:
            raise RuntimeError("lambda down")
        self.invocations.append({**kwargs, "Payload": json.loads(kwargs["Payload"])})
        return {"StatusCode": 202}


def set_client(svc: Services) -> None:
    svc.secrets.put_json("home-app/hue-client", CLIENT)


def set_linked(svc: Services, clock: FakeClock, expires_in: float = 6 * 24 * 3600) -> None:
    from home_api.clock import iso

    svc.secrets.put_json(
        "home-app/hue-tokens",
        {
            "accessToken": ACCESS,
            "refreshToken": REFRESH,
            "accessExpiresAt": iso(clock.now() + expires_in),
            "refreshExpiresAt": None,
            "appKey": APP_KEY,
            "bridgeId": "001788fffe0000aa",
            "linkedAt": "2026-12-01T10:00:00.000Z",
        },
    )


CLIP_TYPES = ("light", "room", "device", "grouped_light", "scene", "zigbee_connectivity", "bridge")


def _all_resources(request: httpx.Request) -> httpx.Response:
    """GET /resource as Hue answers it: every type in one list. Built from the per-type mocks, so a test that
    makes one type fail (or counts its calls) still sees that through the single combined call."""
    data: list[Any] = []
    with httpx.Client(base_url=HUE) as client:
        for rtype in CLIP_TYPES:
            resp = client.get(
                f"/route/clip/v2/resource/{rtype}", headers={**dict(request.headers), "x-test-inner": "1"}
            )
            if resp.status_code != 200:
                return httpx.Response(resp.status_code, headers=resp.headers, content=resp.content)
            data.extend(resp.json().get("data", []))
    return httpx.Response(200, json={"errors": [], "data": data})


def mock_clip(hue: respx.MockRouter) -> None:
    for rtype in CLIP_TYPES:
        hue.get(f"/route/clip/v2/resource/{rtype}").respond(200, json=fixture(f"clip_{rtype}.json"))
    hue.get("/route/clip/v2/resource").mock(side_effect=_all_resources)


def event(
    method: str,
    path: str,
    *,
    body: Any = None,
    query: dict[str, str] | None = None,
    claims: dict[str, str] | None = None,
    raw_body: str | None = None,
) -> dict[str, Any]:
    ev: dict[str, Any] = {
        "version": "2.0",
        "routeKey": "$default",
        "rawPath": path,
        "rawQueryString": "&".join(f"{k}={v}" for k, v in (query or {}).items()),
        "headers": {"content-type": "application/json", "host": "abc.execute-api.eu-north-1.amazonaws.com"},
        "requestContext": {
            "accountId": "123456789012",
            "apiId": "abc",
            "domainName": "abc.execute-api.eu-north-1.amazonaws.com",
            "domainPrefix": "abc",
            "http": {
                "method": method,
                "path": path,
                "protocol": "HTTP/1.1",
                "sourceIp": "203.0.113.1",
                "userAgent": "t",
            },
            "requestId": "req-1",
            "routeKey": "$default",
            "stage": "$default",
            "time": "10/Dec/2026:12:00:00 +0000",
            "timeEpoch": 1797000000000,
        },
        "isBase64Encoded": False,
    }
    if query:
        ev["queryStringParameters"] = query
    if claims is not None:
        ev["requestContext"]["authorizer"] = {"jwt": {"claims": claims, "scopes": ["openid"]}}
    if raw_body is not None:
        ev["body"] = raw_body
    elif body is not None:
        ev["body"] = json.dumps(body)
    return ev


USER = {"sub": "11111111-2222-4333-8444-555555555555", "username": "11111111-2222-4333-8444-555555555555"}


class Ctx:
    function_name = "home-app-api"
    memory_limit_in_mb = 512
    invoked_function_arn = "arn:aws:lambda:eu-north-1:123456789012:function:home-app-api"
    aws_request_id = "req-1"


def call(ev: dict[str, Any]) -> tuple[int, Any, dict[str, str]]:
    from home_api.app import handler

    res = handler(ev, Ctx())  # type: ignore[arg-type]
    raw = res.get("body") or ""
    if res.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode()
    body = json.loads(raw) if raw else None
    return res["statusCode"], body, res.get("headers", {})
