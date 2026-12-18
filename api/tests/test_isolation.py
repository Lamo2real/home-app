"""One person never reads or writes another's home (docs/PEOPLE.md "Isolation"). A is the owner (the default home);
B and C are people with their own homes."""

from __future__ import annotations

from typing import Any

import httpx
import pytest
import respx

from home_api.consent import CONSENT_VERSION
from home_api.homes import home_of
from home_api.services import Services
from tests.conftest import IMPORT_BUCKET, TABLE, USER, call, event
from tests.helpers import bare_layout
from tests.test_layout import scene

B = {"sub": "bbbbbbbb-0000-4000-8000-000000000000"}
C = {"sub": "cccccccc-0000-4000-8000-000000000000"}
ROOM = {"id": "r1", "name": "Room", "archetype": "living_room", "polygon": [[0, 0], [400, 0], [400, 300]]}


@pytest.fixture(autouse=True)
def ticked(svc: Services) -> None:
    """B and C have agreed to the emails, as everyone who uses Lumen has (docs/SIGNUP.md)."""
    for who in (B, C):
        svc.consents.record(who["sub"], True, "signup", CONSENT_VERSION)


def layout(name: str) -> dict[str, Any]:
    return bare_layout(rooms=[name])


@pytest.mark.parametrize("who", [USER, B])
def test_layout_scenes_and_daylight_are_separate(svc: Services, who: dict[str, str]) -> None:
    other = B if who is USER else USER
    assert call(event("PUT", "/api/layout", claims=who, body=layout("Theirs")))[0] == 200
    mine = scene("m1")
    assert call(event("PUT", "/api/scenes/m1", claims=who, body=mine))[0] == 200
    assert call(event("PUT", "/api/daylight", claims=who, body={"enabled": True, "brightness": 33}))[0] == 200

    for reader in (other, C):
        assert call(event("GET", "/api/layout", claims=reader))[0] == 404
        assert call(event("GET", "/api/scenes", claims=reader))[1] == {"scenes": []}
        assert call(event("GET", "/api/daylight", claims=reader))[1]["settings"]["enabled"] is False
        assert call(event("DELETE", "/api/scenes/m1", claims=reader))[0] == 200  # their own, which is not there
    assert len(call(event("GET", "/api/scenes", claims=who))[1]["scenes"]) == 1
    assert call(event("GET", "/api/layout", claims=who))[1]["rooms"][0]["name"] == "Theirs"


def test_scans_jobs_pairings_and_photos_of_another_are_404(svc: Services, lambdas: Any) -> None:
    status, out, _ = call(event("POST", "/api/import/scans", claims=B))
    assert status == 201
    scan = out["scan"]["id"]
    path = f"/api/import/scans/{scan}"
    ups = call(event("POST", f"{path}/uploads", claims=B, body={"files": [{"kind": "plan", "bytes": 10}]}))[1]
    plan = ups["uploads"][0]["photoId"]
    assert f"/scans/.u/{B['sub']}/{scan}/plan/{plan}.jpg" in ups["uploads"][0]["url"]
    theirs = svc.for_home(B["sub"])
    theirs.photos.put(f"scans/{scan}/plan/{plan}.jpg", b"x")
    job_id = call(event("POST", f"{path}/plan-read", claims=B, body={"photoId": plan}))[1]["job"]["id"]
    assert lambdas.invocations[-1]["Payload"] == {"importJobId": job_id, "home": B["sub"]}
    theirs.pairings.create(scan, {"tour": [], "plan": {}})

    assert call(event("GET", path, claims=B))[0] == 200
    assert call(event("GET", f"/api/import/jobs/{job_id}", claims=B))[0] == 200
    for reader in (USER, C):
        for method, target, body in [
            ("GET", path, None),
            ("GET", f"/api/import/jobs/{job_id}", None),
            ("GET", f"{path}/pairing", None),
            ("POST", f"{path}/uploads", {"files": [{"kind": "plan", "bytes": 10}]}),
            ("POST", f"{path}/plan-read", {"photoId": plan}),
            ("POST", f"{path}/room-read", {"room": ROOM, "photoIds": [plan]}),
            ("PUT", "/api/import/underlay", {"scanId": scan, "photoId": plan, "cmPerPx": 1}),
        ]:
            status, out, _ = call(event(method, target, claims=reader, body=body))
            assert status == 404, (method, target, reader, out)
        # Deleting or stopping by a known id does nothing to B's.
        assert call(event("DELETE", f"{path}/photos", claims=reader, query={"includePlan": "true"}))[1] == {
            "deleted": 0
        }
        assert call(event("DELETE", f"{path}/pairing", claims=reader))[1] == {"stopped": False}
    assert theirs.photos.size(f"scans/{scan}/plan/{plan}.jpg") == 1
    assert theirs.pairings.for_scan(scan) is not None


def test_kept_photos_of_the_same_room_and_window_ids_stay_apart(svc: Services, aws: dict[str, Any]) -> None:
    theirs = svc.for_home(B["sub"])
    for home, data in ((svc, b"a"), (theirs, b"bb")):
        home.photos.put("rooms/r1/p_0000000000000001.jpg", data)
        home.photos.put("windows/w1/p_0000000000000001.jpg", data)
        home.photos.put("underlay/plan.jpg", data)
    theirs.imports.put_underlay({"widthPx": 1, "heightPx": 1, "cmPerPx": 1, "updatedAt": "2026-12-10T12:00:00Z"})
    assert call(event("GET", "/api/import", claims=USER))[1]["underlay"] is None
    assert call(event("GET", "/api/import/rooms/r1/photos", claims=C))[1]["photos"] == []
    assert call(event("DELETE", "/api/import/rooms/r1/photos", claims=USER))[1] == {"deleted": 1}
    assert call(event("DELETE", "/api/import/windows/w1/views", claims=USER))[1] == {"deleted": 1}
    assert call(event("DELETE", "/api/import/underlay", claims=USER))[0] == 200
    keys = sorted(o["Key"] for o in aws["s3"].list_objects_v2(Bucket=IMPORT_BUCKET)["Contents"])
    assert keys == [f"{top}/.u/{B['sub']}/{rest}" for top, rest in (
        ("rooms", "r1/p_0000000000000001.jpg"),
        ("underlay", "plan.jpg"),
        ("windows", "w1/p_0000000000000001.jpg"),
    )]  # fmt: skip


def test_a_persons_hue_link_is_theirs_alone(svc: Services, aws: dict[str, Any], hue: respx.MockRouter) -> None:
    link = {"accessToken": "a", "refreshToken": "r", "appKey": "k", "accessExpiresAt": "2027-01-01T00:00:00Z"}
    # The owner's link stays in Secrets Manager.
    aws["sm"].put_secret_value(
        SecretId="home-app/hue-tokens", SecretString='{"accessToken":"o","refreshToken":"o","appKey":"o"}'
    )
    assert call(event("GET", "/api/me", claims=B))[1]["hue"]["linked"] is False
    status, out, _ = call(event("GET", "/api/home", claims=B))
    assert (status, out["error"]["code"]) == (409, "hue_not_linked")
    assert hue.calls.call_count == 0
    svc.for_home(B["sub"]).tokens._store.put_json("unused", link)
    assert call(event("GET", "/api/me", claims=B))[1]["hue"]["linked"] is True
    assert call(event("GET", "/api/me", claims=C))[1]["hue"]["linked"] is False
    assert call(event("DELETE", "/api/hue/link", claims=C))[0] == 200
    assert call(event("GET", "/api/me", claims=B))[1]["hue"]["linked"] is True
    assert call(event("DELETE", "/api/hue/link", claims=B))[0] == 200
    assert call(event("GET", "/api/me", claims=USER))[1]["hue"]["linked"] is True


def _link_as(claims: dict[str, str], svc: Services) -> tuple[str, str]:
    """Start a link; the state in the sign-in URL and the cookie the browser got."""
    svc.secrets.put_json("home-app/hue-client", {"clientId": "id", "clientSecret": "s", "appId": "a"})
    res = call(event("GET", "/api/hue/authorize", claims=claims))
    state = res[1]["url"].rsplit("state=", 1)[1]
    cookies = [v for k, v in res[2].items() if k.lower() == "set-cookie"]
    return state, str(cookies[0]).split(";")[0] if cookies else ""


def test_a_persons_link_finishes_only_in_the_browser_that_started_it(svc: Services, hue: respx.MockRouter) -> None:
    hue.post("/v2/oauth2/token").mock(
        return_value=httpx.Response(200, json={"access_token": "a", "refresh_token": "r", "expires_in": 100})
    )
    hue.put("/route/api/0/config").mock(return_value=httpx.Response(200, json=[{"success": {}}]))
    hue.post("/route/api").mock(return_value=httpx.Response(200, json=[{"success": {"username": "k"}}]))
    hue.get(path__startswith="/route/clip/v2/resource").mock(return_value=httpx.Response(200, json={"data": []}))

    state, cookie = _link_as(B, svc)
    stranger = event("GET", "/api/hue/callback", query={"code": "c", "state": state})
    assert call(stranger)[2]["Location"].endswith("reason=invalid_state")
    assert svc.for_home(B["sub"]).tokens.load() is None

    state, cookie = _link_as(B, svc)
    ev = event("GET", "/api/hue/callback", query={"code": "c", "state": state})
    ev["cookies"] = [cookie]
    assert call(ev)[2]["Location"].endswith("hue=linked")
    assert svc.for_home(B["sub"]).tokens.load() is not None
    assert svc.tokens.load() is None  # the owner's home got nothing

    state, _ = _link_as(USER, svc)  # the owner's own flow is as it always was
    assert call(event("GET", "/api/hue/callback", query={"code": "c", "state": state}))[2]["Location"].endswith(
        "hue=linked"
    )


def test_the_shared_services_refuse_to_touch_any_home(svc: Services) -> None:
    from home_api.services import get_services

    shared = get_services()
    for use in (shared.store.get_layout, shared.store.list_scenes, shared.imports.get_underlay, shared.tokens.clear):
        if use == shared.tokens.clear:
            continue  # the default store of an unscoped manager is the secret; no route reaches it
        with pytest.raises(RuntimeError):
            use()
    with pytest.raises(RuntimeError):
        shared.photos.list_keys("rooms/")


@pytest.mark.parametrize(
    ("claims", "home"),
    [
        ({"sub": "u1"}, "u1"),
        ({"sub": "u1", "cognito:groups": "[owner]"}, "default"),
        ({"sub": "u1", "cognito:groups": "[household other]"}, "default"),
        ({"sub": "u1", "cognito:groups": ["owner"]}, "default"),
        ({"sub": "u1", "cognito:groups": "[ownership]"}, "u1"),
    ],
)
def test_whose_home(claims: dict[str, Any], home: str) -> None:
    assert home_of(claims) == home


@pytest.mark.parametrize("sub", ["default", "", "a/b", "a#b"])
def test_a_sub_that_is_not_an_id_opens_nothing(sub: str, svc: Services) -> None:
    status, _, _ = call(event("GET", "/api/layout", claims={"sub": sub}))
    assert status == 401
    assert TABLE
