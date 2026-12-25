"""Anyone can sign up; the price is the owner's emails (docs/SIGNUP.md, CONTRACT.md v1.17): the consent record, the
gate, the unsubscribe link, deleting my own account, the email list and the limits for strangers."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import pytest

from home_api import mail
from home_api.app import handler
from home_api.consent import CONSENT_VERSION, WORDINGS, unsubscribe_url
from home_api.errors import ApiError
from home_api.importer import limits
from home_api.people import subscribers_csv
from home_api.services import Services
from tests.conftest import TABLE, Ctx, call, event
from tests.test_layout import scene
from tests.test_pairing import snap, tour_body
from tests.test_people import add, as_person, pool

__all__ = ["pool"]  # the fixture, used here as it is there

WEB = Path(__file__).resolve().parents[2] / "web"


def tick(claims: dict[str, str], how: str = "signup", version: str = CONSENT_VERSION) -> tuple[int, Any]:
    status, out, _ = call(
        event("PUT", "/api/consent", claims=claims, body={"subscribed": True, "version": version, "how": how})
    )
    return status, out


@pytest.fixture
def sam(pool: dict[str, Any]) -> dict[str, str]:
    """A person who has signed up and not ticked anything yet."""
    return as_person(pool, add(pool), ticked=False)


# ---- the gate ----------------------------------------------------------------------------------------------
def test_without_the_tick_every_data_route_says_consent_required(sam: dict[str, str]) -> None:
    for method, path in [
        ("GET", "/api/scenes"),
        ("GET", "/api/layout"),
        ("GET", "/api/home"),
        ("PUT", "/api/daylight"),
    ]:
        status, out, _ = call(event(method, path, claims=sam, body={}))
        assert (status, out["error"]["code"]) == (403, "consent_required"), path


def test_a_phone_code_closes_with_the_emails(sam: dict[str, str]) -> None:
    assert tick(sam)[0] == 200
    status, out, _ = call(event("POST", "/api/import/scans", claims=sam, body={}))
    assert status == 201, out
    path = f"/api/import/scans/{out['scan']['id']}/pairing"
    status, out, _ = call(event("POST", path, claims=sam, body=tour_body()))
    assert status == 201, out
    code = out["pairing"]["code"]
    assert snap("session", code)[0] == 200
    stop = {"subscribed": False, "version": CONSENT_VERSION}
    assert call(event("PUT", "/api/consent", claims=sam, body=stop))[0] == 200
    for route, body in [
        ("session", {}),
        ("uploads", {"bytes": 1000}),
        ("photos", {"photoId": "p_" + "0" * 16, "room": 0, "shot": 0}),
        ("progress", {"room": 0, "shot": 0}),
    ]:
        status, out = snap(route, code, **body)
        assert (status, out["error"]["code"]) == (403, "consent_required"), route
    assert tick(sam, "retick")[0] == 200
    assert snap("session", code)[0] == 200


def test_turning_somebody_off_and_on_does_not_restart_the_lamps_of_someone_who_stopped(
    pool: dict[str, Any], svc: Services
) -> None:
    person = add(pool)
    claims = as_person(pool, person)
    assert call(event("PUT", "/api/daylight", claims=claims, body={"enabled": True, "brightness": 40}))[0] == 200
    stop = {"subscribed": False, "version": CONSENT_VERSION}
    assert call(event("PUT", "/api/consent", claims=claims, body=stop))[0] == 200
    for active in (False, True):
        out = call(event("PUT", f"/api/users/{person['id']}/active", claims=pool["owner"], body={"active": active}))
        assert out[0] == 200
    assert claims["sub"] not in svc.daylight.homes()
    assert tick(claims, "retick")[0] == 200  # ticking again starts it as it was
    assert claims["sub"] in svc.daylight.homes()


def test_me_works_before_the_tick_and_shows_nothing_of_a_home(sam: dict[str, str]) -> None:
    status, out, _ = call(event("GET", "/api/me", claims=sam))
    assert status == 200
    assert out["consent"] == {"subscribed": False, "exempt": False, "version": None, "at": None, "how": None}
    assert out["hue"]["linked"] is False


def test_the_tick_opens_everything_and_is_recorded(sam: dict[str, str], svc: Services) -> None:
    status, out = tick(sam)
    assert status == 200
    assert out["consent"]["subscribed"] is True and out["consent"]["how"] == "signup"
    assert call(event("GET", "/api/scenes", claims=sam))[0] == 200
    assert call(event("PUT", "/api/scenes/s1", claims=sam, body=scene("s1")))[0] == 200
    record = svc.consents.get(sam["sub"])
    assert record is not None
    assert record["version"] == CONSENT_VERSION and record["wording"] == WORDINGS[CONSENT_VERSION]
    assert [e["how"] for e in record["events"]] == ["signup"]
    assert call(event("GET", "/api/me", claims=sam))[1]["consent"]["subscribed"] is True


def test_signup_is_only_ever_the_first_tick(sam: dict[str, str], svc: Services) -> None:
    tick(sam)
    call(event("PUT", "/api/consent", claims=sam, body={"subscribed": False, "version": CONSENT_VERSION}))
    tick(sam, how="signup")  # claims to be the first one again
    record = svc.consents.get(sam["sub"])
    assert record is not None
    assert [e["how"] for e in record["events"]] == ["signup", "stop", "retick"]


def test_an_old_wording_cannot_be_ticked(sam: dict[str, str]) -> None:
    status, out = tick(sam, version="0")
    assert (status, out["error"]["code"]) == (409, "consent_version")
    assert call(event("GET", "/api/scenes", claims=sam))[0] == 403


def test_stopping_the_emails_closes_the_gate_and_ticking_opens_it(sam: dict[str, str]) -> None:
    tick(sam)
    status, out, _ = call(
        event("PUT", "/api/consent", claims=sam, body={"subscribed": False, "version": CONSENT_VERSION})
    )
    assert status == 200 and out["consent"]["subscribed"] is False and out["consent"]["how"] == "stop"
    assert call(event("GET", "/api/scenes", claims=sam))[1]["error"]["code"] == "consent_required"
    assert tick(sam, "retick")[0] == 200
    assert call(event("GET", "/api/scenes", claims=sam))[0] == 200


def test_a_new_wording_asks_everyone_again(sam: dict[str, str], svc: Services, monkeypatch: pytest.MonkeyPatch) -> None:
    tick(sam)
    monkeypatch.setattr("home_api.consent.CONSENT_VERSION", "2")
    monkeypatch.setitem(WORDINGS, "2", "A new deal.")
    assert call(event("GET", "/api/scenes", claims=sam))[1]["error"]["code"] == "consent_required"


@pytest.mark.parametrize("groups", ["[owner]", "[household]"])
def test_the_owner_and_household_need_no_tick(svc: Services, groups: str) -> None:
    claims = {"sub": "99999999-0000-4000-8000-000000000000", "cognito:groups": groups}
    assert call(event("GET", "/api/scenes", claims=claims))[0] == 200
    out = call(event("GET", "/api/consent", claims=claims))[1]
    assert out["consent"]["exempt"] is True


def test_the_current_words_are_what_the_web_shows() -> None:
    source = (WEB / "src" / "lib" / "consent.ts").read_text()
    shown = re.search(r"CONSENT_WORDING = '([^']+)'", source)
    assert shown and shown.group(1).replace("\\'", "'") == WORDINGS[CONSENT_VERSION]
    assert f"CONSENT_VERSION = '{CONSENT_VERSION}'" in source


# ---- unsubscribe without signing in ------------------------------------------------------------------------
def test_the_unsubscribe_link_works_with_no_sign_in(sam: dict[str, str], svc: Services) -> None:
    tick(sam)
    token = svc.consents.token(sam["sub"])
    status, out, _ = call(event("POST", "/api/unsubscribe", query={"token": token}))
    assert (status, out) == (200, {"ok": True})
    record = svc.consents.get(sam["sub"])
    assert record is not None and record["subscribed"] is False and record["how"] == "link"
    assert call(event("GET", "/api/scenes", claims=sam))[1]["error"]["code"] == "consent_required"
    # An email client's one-click POST (RFC 8058) sends a form body and the token in the address.
    again = event("POST", "/api/unsubscribe", query={"token": token}, raw_body="List-Unsubscribe=One-Click")
    assert call(again)[0] == 200


def test_a_token_is_only_good_for_one_person_and_only_if_unaltered(sam: dict[str, str], svc: Services) -> None:
    token = svc.consents.token(sam["sub"])
    assert svc.consents.sub_of(token) == sam["sub"]
    version, sub, mac = token.split(".")
    for bad in ["", "x", f"{version}.{sub}.", f"{version}.other.{mac}", f"v2.{sub}.{mac}", f"{token}x", "a.b"]:
        assert svc.consents.sub_of(bad) is None, bad
        status, out, _ = call(event("POST", "/api/unsubscribe", query={"token": bad or "none"}))
        assert (status, out["error"]["code"]) == (400, "bad_token")
    assert svc.consents.get(sam["sub"]) is None  # nothing changed


def test_the_token_key_is_made_once_and_kept(svc: Services) -> None:
    first = svc.consents.token("a")
    assert svc.consents.token("a") == first
    assert svc.consents.token("b") != first


def test_a_token_for_a_deleted_account_changes_nothing(sam: dict[str, str], svc: Services) -> None:
    tick(sam)
    token = svc.consents.token(sam["sub"])
    assert call(event("DELETE", "/api/account", claims=sam))[0] == 200
    assert call(event("POST", "/api/unsubscribe", query={"token": token}))[0] == 200
    assert svc.consents.get(sam["sub"]) is None


def test_the_link_for_an_email(svc: Services) -> None:
    url = unsubscribe_url("https://x.example/", "v1.a.b")
    assert url == "https://x.example/unsubscribe#t=v1.a.b"


# ---- deleting my own account -------------------------------------------------------------------------------
def test_deleting_my_account_takes_everything_of_mine(sam: dict[str, str], svc: Services, pool: dict[str, Any]) -> None:
    tick(sam)
    call(event("PUT", "/api/scenes/mine", claims=sam, body=scene("mine")))
    status, out, _ = call(event("DELETE", "/api/account", claims=sam))
    assert (status, out) == (200, {"ok": True})
    assert svc.consents.get(sam["sub"]) is None
    left = svc.ddb.query(
        TableName=TABLE, KeyConditionExpression="pk = :p", ExpressionAttributeValues={":p": {"S": f"HOME#{sam['sub']}"}}
    )["Items"]
    assert left == []
    assert call(event("GET", "/api/scenes", claims=sam))[1]["error"]["code"] == "account_off"
    assert all(p["id"] != sam["username"] for p in _people(pool))


def test_the_owner_cannot_delete_their_own_account_here(pool: dict[str, Any]) -> None:
    status, out, _ = call(event("DELETE", "/api/account", claims=pool["owner"]))
    assert (status, out["error"]["code"]) == (403, "owner_protected")


def _people(pool: dict[str, Any]) -> list[dict[str, Any]]:
    return list(call(event("GET", "/api/users", claims=pool["owner"]))[1]["people"])


# ---- the owner's list --------------------------------------------------------------------------------------
def test_the_owner_sees_who_agreed_and_how_many(pool: dict[str, Any]) -> None:
    sam = add(pool, "Sam", "sam@example.com")
    kim = add(pool, "Kim", "kim@example.com")
    add(pool, "Lee", "lee@example.com")  # never ticked
    tick(as_person(pool, sam, ticked=False))
    claims = as_person(pool, kim, ticked=False)
    tick(claims)
    call(event("PUT", "/api/consent", claims=claims, body={"subscribed": False, "version": CONSENT_VERSION}))
    out = call(event("GET", "/api/users", claims=pool["owner"]))[1]
    by = {p["name"]: p for p in out["people"]}
    assert by["Sam"]["consent"]["subscribed"] is True and by["Sam"]["consent"]["how"] == "signup"
    assert by["Kim"]["consent"]["subscribed"] is False and by["Kim"]["consent"]["how"] == "stop"
    assert by["Lee"]["consent"] is None
    assert by[next(n for n, p in by.items() if p["role"] == "owner")]["consent"]["exempt"] is True
    assert out["subscribers"] == 1


def test_someone_who_never_typed_their_code_is_not_listed(pool: dict[str, Any]) -> None:
    client = pool["idp"].create_user_pool_client(UserPoolId=pool["pool"], ClientName="web")["UserPoolClient"][
        "ClientId"
    ]
    pool["idp"].sign_up(ClientId=client, Username="ghost@example.com", Password="Tiger-Lamp-River-47!a")
    assert all(p["email"] != "ghost@example.com" for p in _people(pool))


def test_the_csv_has_subscribed_people_only_and_cannot_run_as_a_formula(pool: dict[str, Any]) -> None:
    tick(as_person(pool, add(pool, '=HYPERLINK("x")', "a@example.com"), ticked=False))
    tick(as_person(pool, add(pool, 'Bo, the "Great"', "b@example.com"), ticked=False))
    add(pool, "Never", "never@example.com")
    ev = event("GET", "/api/users/subscribers.csv", claims=pool["owner"])
    res = handler(ev, Ctx())  # type: ignore[arg-type]
    assert res["statusCode"] == 200
    assert res["headers"]["Content-Type"].startswith("text/csv")
    assert "lumen-subscribers.csv" in res["headers"]["Content-Disposition"]
    lines = res["body"].strip().split("\r\n")
    assert lines[0] == '"Name","Email","Subscribed since","Wording version"'
    assert len(lines) == 3
    assert any(line.startswith("\"'=HYPERLINK(") for line in lines)
    assert any('"Bo, the ""Great"""' in line for line in lines)
    assert "never@example.com" not in res["body"]


def test_only_the_owner_gets_the_csv(svc: Services) -> None:
    status, out, _ = call(
        event("GET", "/api/users/subscribers.csv", claims={"sub": "99999999-0000-4000-8000-000000000000"})
    )
    assert (status, out["error"]["code"]) == (403, "not_owner")


def test_csv_cells() -> None:
    people: list[Any] = [
        {
            "name": "x\ny",
            "email": "@e@x.com",
            "role": "member",
            "consent": {
                "subscribed": True,
                "exempt": False,
                "version": "1",
                "at": "2026-12-18T10:00:00+00:00",
                "how": "signup",
            },
        },
    ]
    assert subscribers_csv(people).splitlines()[1].startswith('"x y","\'@e@x.com"')


# ---- stranger limits ---------------------------------------------------------------------------------------
def test_a_person_may_start_only_a_few_ai_reads_a_day(svc: Services) -> None:
    theirs = svc.for_home("bbbbbbbb-0000-4000-8000-000000000000")
    days = [theirs.imports.take_daily_read(1000) for _ in range(limits.AI_READS_PER_PERSON_PER_DAY)]
    assert all(days)
    with pytest.raises(ApiError) as caught:
        theirs.imports.take_daily_read(1000)
    assert (caught.value.status, caught.value.code) == (429, "user_daily_limit")
    theirs.imports.give_back_daily_read(days[0] or "")  # a read that never reached a model
    assert theirs.imports.take_daily_read(1000)
    other = svc.for_home("cccccccc-0000-4000-8000-000000000000")
    assert other.imports.take_daily_read(1000)


def test_the_owners_home_has_no_personal_cap(svc: Services) -> None:
    mine = svc.for_home("default")
    assert all(mine.imports.take_daily_read(1000) for _ in range(limits.AI_READS_PER_PERSON_PER_DAY + 3))


def test_a_spent_global_budget_gives_the_personal_slot_back(svc: Services) -> None:
    assert svc.for_home("default").imports.take_daily_read(1)  # the day's budget is now used up
    theirs = svc.for_home("bbbbbbbb-0000-4000-8000-000000000000")
    for _ in range(limits.AI_READS_PER_PERSON_PER_DAY + 2):
        assert theirs.imports.take_daily_read(1) is None  # refused each time, and none of their own is spent
    assert all(theirs.imports.take_daily_read(1000) for _ in range(limits.AI_READS_PER_PERSON_PER_DAY))


# ---- the code email ----------------------------------------------------------------------------------------
@pytest.mark.parametrize("source", ["CustomMessage_SignUp", "CustomMessage_ResendCode"])
def test_the_signup_code_email(source: str, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ORIGIN", "https://x.example")
    ev = {
        "triggerSource": source,
        "request": {"codeParameter": "{####}", "userAttributes": {"name": "Sam <3", "email": "s@example.com"}},
        "response": {},
    }
    out = mail.handler(ev, None)["response"]
    assert out["emailSubject"] == "Your Lumen code"
    assert "{####}" in out["emailMessage"] and "Sam &lt;3" in out["emailMessage"]
    assert len(out["emailMessage"]) < mail.MAX_MESSAGE
