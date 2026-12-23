"""Settings → People (docs/PEOPLE.md, CONTRACT.md v1.16): the owner-only admin routes, against moto."""

from __future__ import annotations

from typing import Any

import pytest

from home_api.consent import CONSENT_VERSION
from home_api.directory_admin import WORDS, temporary_password
from home_api.services import Services, get_services
from tests.conftest import IMPORT_BUCKET, TABLE, USER, call, event
from tests.test_layout import scene


@pytest.fixture
def pool(aws: dict[str, Any], svc: Services) -> dict[str, Any]:
    """The owner exists in the pool and is in the `owner` group, as scripts/enable-people.sh leaves it."""
    idp = aws["idp"]
    for group in ("owner", "household"):
        idp.create_group(GroupName=group, UserPoolId=aws["pool"])
    idp.admin_add_user_to_group(UserPoolId=aws["pool"], Username=aws["username"], GroupName="owner")
    sub = next(a["Value"] for a in _attributes(aws, aws["username"]) if a["Name"] == "sub")
    return {**aws, "owner": {"sub": sub, "username": aws["username"], "cognito:groups": "[owner]"}}


def _attributes(aws: dict[str, Any], username: str) -> list[dict[str, str]]:
    found = aws["idp"].admin_get_user(UserPoolId=aws["pool"], Username=username)["UserAttributes"]
    return list(found)


def add(pool: dict[str, Any], name: str = "Sam", email: str = "sam@example.com") -> dict[str, Any]:
    status, out, _ = call(event("POST", "/api/users", claims=pool["owner"], body={"name": name, "email": email}))
    assert status == 201, out
    return dict(out["person"])


def as_person(pool: dict[str, Any], person: dict[str, Any], *, ticked: bool = True) -> dict[str, str]:
    """The claims of that person. They have ticked the box (docs/SIGNUP.md), as everyone who uses Lumen has."""
    sub = next(a["Value"] for a in _attributes(pool, person["id"]) if a["Name"] == "sub")
    if ticked:
        get_services().consents.record(sub, True, "signup", CONSENT_VERSION)
    return {"sub": sub, "username": person["id"]}


def people(pool: dict[str, Any]) -> list[dict[str, Any]]:
    status, out, _ = call(event("GET", "/api/users", claims=pool["owner"]))
    assert status == 200, out
    return list(out["people"])


ROUTES = [
    ("GET", "/api/users"),
    ("POST", "/api/users"),
    ("PUT", "/api/users/abc"),
    ("DELETE", "/api/users/abc"),
    ("POST", "/api/users/abc/invite"),
    ("PUT", "/api/users/abc/active"),
]


@pytest.mark.parametrize(("method", "path"), ROUTES)
@pytest.mark.parametrize("groups", [None, "[household]", "[owners]"])
def test_only_the_owner_gets_in(pool: dict[str, Any], method: str, path: str, groups: str | None) -> None:
    claims = {"sub": "99999999-0000-4000-8000-000000000000", **({"cognito:groups": groups} if groups else {})}
    status, out, _ = call(event(method, path, claims=claims, body={"name": "X", "email": "x@example.com"}))
    assert (status, out["error"]["code"]) == (403, "not_owner")


@pytest.mark.parametrize(("method", "path"), ROUTES)
def test_signed_out_is_refused(svc: Services, method: str, path: str) -> None:
    assert call(event(method, path))[0] == 401


def test_add_list_rename_and_change_email(pool: dict[str, Any]) -> None:
    sam = add(pool, "  Sam  ", "Sam@Example.com")
    assert (sam["name"], sam["email"], sam["status"], sam["role"], sam["you"]) == (
        "Sam",
        "sam@example.com",
        "invited",
        "member",
        False,
    )
    everyone = people(pool)
    assert [(p["role"], p["you"]) for p in everyone] == [("owner", True), ("member", False)]

    path = f"/api/users/{sam['id']}"
    status, out, _ = call(event("PUT", path, claims=pool["owner"], body={"name": "Samira"}))
    assert (status, out["person"]["name"], out["person"]["email"]) == (200, "Samira", "sam@example.com")
    status, out, _ = call(event("PUT", path, claims=pool["owner"], body={"email": "samira@example.com"}))
    assert (status, out["person"]["email"], out["person"]["name"]) == (200, "samira@example.com", "Samira")


def test_email_must_be_new_and_the_body_sensible(pool: dict[str, Any]) -> None:
    add(pool)
    for body, code in [
        ({"name": "Other", "email": "SAM@example.com"}, "email_taken"),
        ({"name": "", "email": "a@example.com"}, "invalid_request"),
        ({"name": "<b>", "email": "a@example.com"}, "invalid_request"),
        ({"name": "A", "email": 'a"@example.com'}, "invalid_request"),
        ({"name": "A", "email": "not-an-email"}, "invalid_request"),
        ({"email": "a@example.com"}, "invalid_request"),
    ]:
        status, out, _ = call(event("POST", "/api/users", claims=pool["owner"], body=body))
        assert out["error"]["code"] == code, (body, status, out)
    other = add(pool, "Kim", "kim@example.com")
    status, out, _ = call(
        event("PUT", f"/api/users/{other['id']}", claims=pool["owner"], body={"email": "sam@example.com"})
    )
    assert (status, out["error"]["code"]) == (409, "email_taken")


def test_invite_again_only_before_the_first_sign_in(pool: dict[str, Any]) -> None:
    sam = add(pool)
    path = f"/api/users/{sam['id']}/invite"
    assert call(event("POST", path, claims=pool["owner"]))[0] == 200
    pool["idp"].admin_set_user_password(
        UserPoolId=pool["pool"], Username=sam["id"], Password="Tiger-Lamp-River-47", Permanent=True
    )
    status, out, _ = call(event("POST", path, claims=pool["owner"]))
    assert (status, out["error"]["code"]) == (409, "already_active")
    assert people(pool)[1]["status"] == "active"


def test_turning_off_works_at_once_and_back_on(pool: dict[str, Any]) -> None:
    sam = add(pool)
    claims = as_person(pool, sam)
    assert call(event("GET", "/api/scenes", claims=claims))[0] == 200
    path = f"/api/users/{sam['id']}/active"
    status, out, _ = call(event("PUT", path, claims=pool["owner"], body={"active": False}))
    assert (status, out["person"]["status"]) == (200, "off")
    for route in ("/api/scenes", "/api/me", "/api/layout", "/api/import", "/api/place"):
        status, out, _ = call(event("GET", route, claims=claims))
        assert (status, out["error"]["code"]) == (401, "account_off"), route
    status, out, _ = call(event("PUT", path, claims=pool["owner"], body={"active": True}))
    assert out["person"]["status"] == "invited"
    assert call(event("GET", "/api/scenes", claims=claims))[0] == 200


@pytest.mark.parametrize(("method", "suffix", "body"), [("DELETE", "", None), ("PUT", "/active", {"active": False})])
def test_the_owner_cannot_remove_themself(
    pool: dict[str, Any], method: str, suffix: str, body: dict[str, Any] | None
) -> None:
    path = f"/api/users/{pool['username']}{suffix}"
    status, out, _ = call(event(method, path, claims=pool["owner"], body=body))
    assert (status, out["error"]["code"]) == (403, "owner_protected")
    assert people(pool)[0]["status"] != "off"


def test_the_owner_keeps_their_email_but_can_rename(pool: dict[str, Any]) -> None:
    path = f"/api/users/{pool['username']}"
    status, out, _ = call(event("PUT", path, claims=pool["owner"], body={"email": "new@example.com"}))
    assert (status, out["error"]["code"]) == (403, "owner_protected")
    assert call(event("PUT", path, claims=pool["owner"], body={"name": "Me"}))[1]["person"]["name"] == "Me"


def test_an_unknown_person_is_404(pool: dict[str, Any]) -> None:
    status, out, _ = call(event("DELETE", "/api/users/nobody", claims=pool["owner"]))
    assert (status, out["error"]["code"]) == (404, "no_person")


def test_deleting_takes_their_data_and_nobody_elses(pool: dict[str, Any], svc: Services) -> None:
    sam = add(pool)
    claims = as_person(pool, sam)
    sub = claims["sub"]
    mine = scene("m1")
    assert call(event("PUT", "/api/scenes/m1", claims=pool["owner"], body=mine))[0] == 200
    assert call(event("PUT", "/api/scenes/m1", claims=claims, body=mine))[0] == 200
    assert call(event("PUT", "/api/daylight", claims=claims, body={"enabled": True, "brightness": 40}))[0] == 200
    status, out, _ = call(event("POST", "/api/import/scans", claims=claims))
    assert status == 201
    theirs = svc.for_home(sub)
    theirs.tokens._store.put_json("x", {"accessToken": "a", "refreshToken": "r", "appKey": "k"})
    scan = f"scans/{out['scan']['id']}/photo/p.jpg"
    for key in ("underlay/plan.jpg", "rooms/r1/p.jpg", "windows/w1/p.jpg", "place/l_0000000000000001/f.json", scan):
        theirs.photos.put(key, b"x")
        svc.photos.put(key, b"owner")
    theirs.imports.put_place({"id": "l_0000000000000001"}, 0)
    assert sub in theirs.daylight.homes()

    assert call(event("DELETE", f"/api/users/{sam['id']}", claims=pool["owner"]))[0] == 200

    items = pool["ddb"].scan(TableName=TABLE)["Items"]
    assert [i for i in items if i["pk"]["S"] == f"HOME#{sub}"] == []
    keys = [o["Key"] for o in pool["s3"].list_objects_v2(Bucket=IMPORT_BUCKET).get("Contents", [])]
    assert len(keys) == 5 and not any(".u/" in k for k in keys)
    assert theirs.daylight.homes() == ["default"]
    assert len(call(event("GET", "/api/scenes", claims=pool["owner"]))[1]["scenes"]) == 1
    assert [p["role"] for p in people(pool)] == ["owner"]
    # Their token is still good for some minutes: it opens nothing any more.
    status, out, _ = call(event("GET", "/api/layout", claims=claims))
    assert (status, out["error"]["code"]) == (401, "account_off")


def test_me_says_who_is_the_owner(pool: dict[str, Any]) -> None:
    assert call(event("GET", "/api/me", claims=USER))[1]["user"]["owner"] is True
    claims = as_person(pool, add(pool))
    assert call(event("GET", "/api/me", claims=claims))[1]["user"]["owner"] is False


def test_temporary_passwords_fit_the_pool_and_an_html_email() -> None:
    assert len(set(WORDS)) == len(WORDS) >= 128
    assert all(w.isalpha() and w == w.capitalize() for w in WORDS)
    for _ in range(200):
        pw = temporary_password()
        assert len(pw) >= 12 and any(c.isupper() for c in pw) and any(c.islower() for c in pw)
        assert any(c.isdigit() for c in pw) and "-" in pw
        assert not set(pw) & set("<>&\"' ")
