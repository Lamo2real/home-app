"""GET /api/sky and the layout's `site` (docs/LIVE-SUN.md)."""

from __future__ import annotations

import json
import math
from typing import Any

import httpx
import pytest
import respx
from botocore.exceptions import ClientError

from home_api.config import Settings
from home_api.models import HomeLayout
from home_api.services import Services, build_services, set_services
from home_api.sky import (
    FRESH_SECONDS,
    KEEP_SECONDS,
    OPEN_METEO_URL,
    RETRY_AFTER_FAILURE_SECONDS,
    cache_key,
    condition_for,
    round_coords,
    to_doc,
)
from tests.conftest import TABLE, USER, FakeClock, call, event

# Precise enough to identify a building; only the 2-decimal form may ever leave the API or reach the logs.
LAT, LON = 59.334591, 18.063240
SITE = {"lat": LAT, "lon": LON, "northDeg": 12.5}


def layout(**extra: Any) -> dict[str, Any]:
    return {"version": 0, "name": "Flat", "placeholder": False, "rooms": [], "walls": [], "fixtures": [],
            "furniture": [], **extra}  # fmt: skip


def forecast(**current: Any) -> dict[str, Any]:
    return {
        "latitude": 59.34,
        "longitude": 18.06,
        "timezone": "UTC",
        "current_units": {"cloud_cover": "%", "direct_radiation_instant": "W/m²"},
        "current": {
            "time": "2026-12-10T12:00",
            "interval": 900,
            "cloud_cover": 20,
            "direct_radiation_instant": 310.4,
            "diffuse_radiation_instant": 55.0,
            "is_day": 1,
            "weather_code": 1,
            **current,
        },
    }


def save_site(site: Any = SITE) -> dict[str, Any]:
    status, body, _ = call(event("PUT", "/api/layout", claims=USER, body=layout(site=site)))
    assert status == 200, body
    return body


def sky() -> tuple[int, Any]:
    status, body, _ = call(event("GET", "/api/sky", claims=USER))
    return status, body


@pytest.fixture
def upstream(meteo: respx.MockRouter) -> respx.Route:
    return meteo.get(OPEN_METEO_URL).respond(200, json=forecast())


# ---- the layout's site ----------------------------------------------------------------------------------
def test_site_is_saved_rounded_to_4_decimals(svc: Services) -> None:
    saved = save_site()
    assert saved["site"] == {"lat": 59.3346, "lon": 18.0632, "northDeg": 12.5}
    status, got, _ = call(event("GET", "/api/layout", claims=USER))
    assert (status, got["site"]) == (200, saved["site"])


def test_site_north_is_optional_and_site_may_be_null(svc: Services) -> None:
    # A missing north is 0, and it is always stored: the contract makes northDeg required.
    assert save_site({"lat": -33.9, "lon": 151})["site"] == {"lat": -33.9, "lon": 151.0, "northDeg": 0.0}
    layout_doc = HomeLayout.model_validate(layout(site=None))
    assert layout_doc.site is None
    assert "site" not in HomeLayout.model_validate(layout()).model_dump(exclude_unset=True)


def test_site_negative_zero_is_normalised(svc: Services) -> None:
    assert save_site({"lat": -0.00001, "lon": -0.00004, "northDeg": 0})["site"] == {
        "lat": 0.0,
        "lon": 0.0,
        "northDeg": 0,
    }


@pytest.mark.parametrize(
    "site",
    [
        {"lat": 90.5, "lon": 0},
        {"lat": -91, "lon": 0},
        {"lat": 0, "lon": 180.01},
        {"lat": 0, "lon": -181},
        {"lat": 0, "lon": 0, "northDeg": 361},
        {"lat": 0, "lon": 0, "northDeg": -360.5},
        {"lat": True, "lon": 0},
        {"lat": "59.3", "lon": 18},
        {"lat": 59.3},
        {"lon": 18},
        {"lat": 0, "lon": 0, "northDeg": None},
        {"lat": 0, "lon": 0, "northDeg": "N"},
        [59.3, 18.0],
    ],
)
def test_site_validation(svc: Services, site: Any) -> None:
    status, body, _ = call(event("PUT", "/api/layout", claims=USER, body=layout(site=site)))
    assert status == 400
    assert body["error"]["code"] == "invalid_request"
    assert body["error"]["message"].startswith("site")


@pytest.mark.parametrize("bad", ["NaN", "Infinity", "-Infinity"])
@pytest.mark.parametrize("field", ["lat", "lon", "northDeg"])
def test_site_must_be_finite(svc: Services, field: str, bad: str) -> None:
    site = {"lat": "0", "lon": "0", "northDeg": "0", field: bad}
    raw = json.dumps(layout(site="SITE")).replace('"SITE"', "{" + ",".join(f'"{k}":{v}' for k, v in site.items()) + "}")
    status, body, _ = call(event("PUT", "/api/layout", claims=USER, raw_body=raw))
    assert status == 400, body
    assert body["error"]["message"].startswith(f"site.{field}")


@pytest.mark.parametrize(
    ("edge", "stored"),
    [
        ({"lat": 90, "lon": 180, "northDeg": 360}, {"lat": 90, "lon": 180, "northDeg": 0}),
        ({"lat": -90, "lon": -180, "northDeg": -360}, {"lat": -90, "lon": -180, "northDeg": 0}),
    ],
)
def test_site_edges_are_allowed(svc: Services, edge: dict[str, float], stored: dict[str, float]) -> None:
    assert save_site(edge)["site"] == stored


@pytest.mark.parametrize(
    ("north", "stored"),
    [(-90, 270.0), (360, 0.0), (359.96, 0.0), (12.25, 12.3), (-0.04, 0.0), (725 - 720, 5.0), (180.04, 180.0)],
)
def test_site_north_is_normalised_like_the_web(svc: Services, north: float, stored: float) -> None:
    site = save_site({"lat": 59.3, "lon": 18.1, "northDeg": north})["site"]
    assert site["northDeg"] == stored
    assert math.copysign(1, site["northDeg"]) == 1


def test_site_keeps_only_coordinates_and_north(svc: Services) -> None:
    # Nothing else rides along in the site: an address sent by a buggy client is dropped, never stored.
    saved = save_site({"lat": 59.5, "lon": 18, "northDeg": 10, "address": "Main st 1", "label": "home"})
    assert saved["site"] == {"lat": 59.5, "lon": 18.0, "northDeg": 10.0}
    status, got, _ = call(event("GET", "/api/layout", claims=USER))
    assert status == 200
    assert "Main st" not in json.dumps(got)


# ---- GET /api/sky ---------------------------------------------------------------------------------------
def test_sky_needs_sign_in(svc: Services) -> None:
    status, body, _ = call(event("GET", "/api/sky"))
    assert (status, body["error"]["code"]) == (401, "unauthorized")


def test_sky_without_layout_or_site_is_409(svc: Services, upstream: respx.Route) -> None:
    status, body = sky()
    assert (status, body["error"]["code"]) == (409, "no_site")
    save_site(None)
    status, body = sky()
    assert (status, body["error"]["code"]) == (409, "no_site")
    assert upstream.call_count == 0


def test_sky_with_unreadable_stored_site_is_409(svc: Services, aws: dict[str, Any], upstream: respx.Route) -> None:
    svc.store.put_layout(layout(site={"lat": "north"}))
    status, body = sky()
    assert (status, body["error"]["code"]) == (409, "no_site")


def test_sky_asks_open_meteo_with_rounded_coordinates(svc: Services, upstream: respx.Route) -> None:
    save_site()
    status, body = sky()
    assert status == 200
    assert body == {
        "cloudCover": 20.0,
        "directRadiation": 310.4,
        "diffuseRadiation": 55.0,
        "isDay": True,
        "condition": "clear",
        "fetchedAt": "2026-12-10T12:00:00.000Z",
        "stale": False,
    }
    assert upstream.call_count == 1
    request = upstream.calls.last.request
    assert request.url.scheme == "https"
    assert request.url.host == "api.open-meteo.com"
    assert request.url.path == "/v1/forecast"
    assert dict(request.url.params) == {
        "latitude": "59.33",
        "longitude": "18.06",
        "current": "cloud_cover,direct_radiation_instant,diffuse_radiation_instant,is_day,weather_code",
        "timezone": "UTC",
    }
    assert "59.3346" not in str(request.url)
    assert "authorization" not in {k.lower() for k in request.headers}


def test_sky_negative_coordinates_are_rounded(svc: Services, upstream: respx.Route) -> None:
    save_site({"lat": -33.86882, "lon": -151.20929})
    assert sky()[0] == 200
    params = upstream.calls.last.request.url.params
    assert (params["latitude"], params["longitude"]) == ("-33.87", "-151.21")


def test_sky_is_cached_in_process_for_10_minutes(svc: Services, clock: FakeClock, upstream: respx.Route) -> None:
    save_site()
    first = sky()[1]
    clock.advance(FRESH_SECONDS - 1)
    assert sky()[1] == first
    assert upstream.call_count == 1

    upstream.respond(
        200, json=forecast(cloud_cover=100, weather_code=3, direct_radiation_instant=0, diffuse_radiation_instant=40)
    )
    clock.advance(1)
    status, body = sky()
    assert status == 200
    assert upstream.call_count == 2
    assert body["condition"] == "overcast"
    assert body["cloudCover"] == 100.0
    assert body["fetchedAt"] == "2026-12-10T12:10:00.000Z"


def test_sky_cache_is_shared_through_dynamodb(
    svc: Services, aws: dict[str, Any], clock: FakeClock, meteo: respx.MockRouter, upstream: respx.Route
) -> None:
    save_site()
    first = sky()[1]
    item = aws["ddb"].get_item(TableName=TABLE, Key={"pk": {"S": "SKY#59.33,18.06"}, "sk": {"S": "SKY"}})["Item"]
    assert int(item["ttl"]["N"]) == int(clock.now()) + KEEP_SECONDS
    assert json.loads(item["doc"]["S"])["fetchedAt"] == first["fetchedAt"]
    assert "stale" not in json.loads(item["doc"]["S"])

    # Another warm container: empty memory, same table.
    other = build_services(svc.settings, clock=clock, http=svc.http, sky_http=httpx.Client(
        transport=httpx.MockTransport(meteo.handler)))  # fmt: skip
    set_services(other)
    clock.advance(60)
    assert sky()[1] == first
    assert upstream.call_count == 1


def test_sites_in_the_same_square_kilometre_share_the_cache(svc: Services, upstream: respx.Route) -> None:
    save_site({"lat": 59.3341, "lon": 18.0621})
    assert sky()[0] == 200
    _, saved, _ = call(event("GET", "/api/layout", claims=USER))
    saved["site"] = {"lat": 59.3349, "lon": 18.0649}
    assert call(event("PUT", "/api/layout", claims=USER, body=saved))[0] == 200
    assert sky()[0] == 200
    assert upstream.call_count == 1


@pytest.mark.parametrize(
    "failure",
    [
        httpx.ConnectTimeout("slow"),
        httpx.ReadTimeout("slow"),
        httpx.ConnectError("down"),
        httpx.Response(500, text="oops"),
        httpx.Response(429, json={"error": True, "reason": "limit"}),
        httpx.Response(301, headers={"Location": "https://elsewhere.example/"}),
        httpx.Response(200, text="<html>not json</html>"),
        httpx.Response(200, json={"current": {"cloud_cover": 10}}),
        httpx.Response(200, json={"error": True, "reason": "Latitude must be in range"}),
        httpx.Response(200, json=[1, 2, 3]),
    ],
)
def test_sky_without_a_cached_answer_is_502(svc: Services, meteo: respx.MockRouter, failure: Any) -> None:
    save_site()
    route = meteo.get(OPEN_METEO_URL)
    if isinstance(failure, Exception):
        route.mock(side_effect=failure)
    else:
        route.mock(return_value=failure)
    status, body = sky()
    assert status == 502
    assert body["error"]["code"] == "sky_unavailable"
    assert route.call_count == 1


def test_sky_serves_the_last_answer_as_stale_when_upstream_fails(
    svc: Services, clock: FakeClock, upstream: respx.Route
) -> None:
    save_site()
    first = sky()[1]
    clock.advance(FRESH_SECONDS + 5)
    upstream.mock(side_effect=httpx.ConnectError("down"))
    status, body = sky()
    assert status == 200
    assert body == {**first, "stale": True}
    assert upstream.call_count == 2


def test_stale_answer_survives_a_cold_container(
    svc: Services, clock: FakeClock, meteo: respx.MockRouter, upstream: respx.Route
) -> None:
    save_site()
    first = sky()[1]
    clock.advance(3600)
    upstream.respond(503)
    other = build_services(svc.settings, clock=clock, http=svc.http, sky_http=httpx.Client(
        transport=httpx.MockTransport(meteo.handler)))  # fmt: skip
    set_services(other)
    assert sky() == (200, {**first, "stale": True})


@pytest.mark.parametrize("warm", [True, False])
def test_last_answer_expires_after_a_day(svc: Services, clock: FakeClock, upstream: respx.Route, warm: bool) -> None:
    save_site()
    sky()
    if not warm:
        svc.sky._memory.clear()
    clock.advance(KEEP_SECONDS + 1)
    upstream.respond(503)
    assert sky()[0] == 502


def test_after_a_failure_upstream_rests_for_a_minute(svc: Services, clock: FakeClock, upstream: respx.Route) -> None:
    save_site()
    first = sky()[1]
    clock.advance(FRESH_SECONDS)
    upstream.respond(500)
    assert sky()[1]["stale"] is True
    clock.advance(RETRY_AFTER_FAILURE_SECONDS - 1)
    assert sky() == (200, {**first, "stale": True})
    assert upstream.call_count == 2

    upstream.respond(200, json=forecast(weather_code=63, cloud_cover=95))
    clock.advance(1)
    status, body = sky()
    assert (status, body["condition"], body["stale"]) == (200, "rain", False)
    assert upstream.call_count == 3


def test_resting_without_any_answer_is_502_without_calling(
    svc: Services, clock: FakeClock, upstream: respx.Route
) -> None:
    save_site()
    upstream.respond(500)
    assert sky()[0] == 502
    assert sky()[0] == 502
    assert upstream.call_count == 1


def test_dynamodb_trouble_does_not_lose_the_answer(
    svc: Services, monkeypatch: pytest.MonkeyPatch, upstream: respx.Route
) -> None:
    save_site()

    def boom(*_: Any, **__: Any) -> Any:
        raise ClientError({"Error": {"Code": "ProvisionedThroughputExceededException", "Message": "slow"}}, "Op")

    monkeypatch.setattr(svc.store, "get_sky", boom)
    monkeypatch.setattr(svc.store, "put_sky", boom)
    status, body = sky()
    assert (status, body["stale"]) == (200, False)
    assert sky()[0] == 200
    assert upstream.call_count == 1  # the in-process cache still works


def test_a_malformed_stored_answer_is_ignored(svc: Services, aws: dict[str, Any], clock: FakeClock,
                                              upstream: respx.Route) -> None:  # fmt: skip
    save_site()
    aws["ddb"].put_item(
        TableName=TABLE,
        Item={"pk": {"S": "SKY#59.33,18.06"}, "sk": {"S": "SKY"}, "doc": {"S": '{"cloudCover":1}'},
              "fetched": {"N": str(clock.now())}, "ttl": {"N": str(int(clock.now()) + 100)}},
    )  # fmt: skip
    status, body = sky()
    assert (status, body["condition"]) == (200, "clear")
    assert upstream.call_count == 1


def test_coordinates_never_reach_the_logs(
    svc: Services, clock: FakeClock, upstream: respx.Route, caplog: pytest.LogCaptureFixture
) -> None:
    save_site()
    upstream.mock(side_effect=httpx.ConnectError(f"cannot reach {OPEN_METEO_URL}?latitude=59.33&longitude=18.06"))
    assert sky()[0] == 502
    assert [r.getMessage() for r in caplog.records] == ["sky upstream failed"]
    logs = " ".join(str(vars(r)) for r in caplog.records)
    for secret in ("59.33", "18.06", "59.3346", "18.0632"):
        assert secret not in logs


# ---- pure helpers ---------------------------------------------------------------------------------------
@pytest.mark.parametrize(
    ("code", "expected"),
    [
        (0, "clear"), (1, "clear"), (2, "partly_cloudy"), (3, "overcast"), (45, "fog"), (48, "fog"),
        (51, "rain"), (53, "rain"), (55, "rain"), (56, "rain"), (57, "rain"),
        (61, "rain"), (63, "rain"), (65, "rain"), (66, "rain"), (67, "rain"),
        (71, "snow"), (73, "snow"), (75, "snow"), (77, "snow"),
        (80, "rain"), (81, "rain"), (82, "rain"), (85, "snow"), (86, "snow"),
        (95, "thunder"), (96, "thunder"), (99, "thunder"),
    ],
)  # fmt: skip
def test_wmo_codes(code: int, expected: str) -> None:
    assert condition_for(code, 50) == expected


@pytest.mark.parametrize(
    ("cloud", "expected"),
    [
        (0, "clear"),
        (24.9, "clear"),
        (25, "partly_cloudy"),
        (79.9, "partly_cloudy"),
        (80, "overcast"),
        (100, "overcast"),
    ],
)
def test_unknown_codes_fall_back_to_cloud_cover(cloud: float, expected: str) -> None:
    assert condition_for(4, cloud) == expected
    assert condition_for(-1, cloud) == expected


def test_rounding_and_keys() -> None:
    assert round_coords(59.334591, 18.06324) == (59.33, 18.06)
    assert round_coords(-0.004, -0.001) == (0.0, 0.0)
    assert math.copysign(1, round_coords(-0.004, 0)[0]) == 1
    assert cache_key(-0.004, 179.999) == "0.00,180.00"
    assert cache_key(5, -3.14159) == "5.00,-3.14"


def test_to_doc_clamps_and_fills_gaps() -> None:
    doc = to_doc(
        forecast(
            cloud_cover=130, direct_radiation_instant=None, diffuse_radiation_instant=-3, is_day=0, weather_code=0
        ),
        0,
    )
    assert doc == {
        "cloudCover": 100.0,
        "directRadiation": 0.0,
        "diffuseRadiation": 0.0,
        "isDay": False,
        "condition": "clear",
        "fetchedAt": "1970-01-01T00:00:00.000Z",
    }


def test_default_sky_client_has_no_hue_base_url(aws: dict[str, Any]) -> None:
    settings = Settings(table_name=TABLE, hue_client_secret_id="a", hue_tokens_secret_id="b", user_pool_id="",
                        version="t")  # fmt: skip
    services = build_services(settings)
    client = services.sky._http
    assert str(client.base_url) == ""
    assert client.timeout == httpx.Timeout(4.0)
    assert client.follow_redirects is False
    assert client is not services.http


def test_to_doc_reads_the_instant_radiation_not_the_15_minute_means() -> None:
    # Open-Meteo's plain direct/diffuse_radiation are backward 15-minute means; only the instant values are used.
    payload = forecast(direct_radiation=12.0, diffuse_radiation=9.0, direct_radiation_instant=420.0,
                       diffuse_radiation_instant=88.5)  # fmt: skip
    doc = to_doc(payload, 0)
    assert (doc["directRadiation"], doc["diffuseRadiation"]) == (420.0, 88.5)
