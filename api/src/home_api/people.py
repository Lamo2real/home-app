"""Settings → People (docs/PEOPLE.md): what each admin action does. Only the owner reaches these (routes/users.py).

The owner and the `household` group share the default home; everyone else has their own. Deleting a person
removes everything of their own home: table items, photos in S3, their Hue tokens, then the account.
"""

from __future__ import annotations

from typing import Any, Literal

from boto3.dynamodb.types import TypeDeserializer

from home_api.consent import CONSENT_VERSION
from home_api.errors import ApiError
from home_api.homes import DEFAULT_HOME, HOUSEHOLD_GROUP, OWNER_GROUP
from home_api.log import logger
from home_api.models import Consent, Person
from home_api.services import Services

Role = Literal["owner", "household", "member"]
Status = Literal["invited", "active", "off"]
PHOTO_FOLDERS = ("scans", "rooms", "gone", "windows", "underlay", "place")


def _role(groups: set[str]) -> Role:
    if OWNER_GROUP in groups:
        return "owner"
    return "household" if HOUSEHOLD_GROUP in groups else "member"


def _consent(record: dict[str, Any] | None, role: Role) -> Consent | None:
    if role != "member":
        return {"subscribed": True, "exempt": True, "version": None, "at": None, "how": None}
    if record is None:
        return None
    return {
        "subscribed": bool(record["subscribed"]) and record["version"] == CONSENT_VERSION,
        "exempt": False,
        "version": record["version"],
        "at": record["at"],
        "how": record["how"],
    }


def _person(account: dict[str, Any], role: Role, caller: str, record: dict[str, Any] | None = None) -> Person:
    status: Status = "off" if not account["enabled"] else "invited" if account["invited"] else "active"
    return {
        "id": account["id"],
        "name": account["name"],
        "email": account["email"],
        "status": status,
        "role": role,
        "you": account["sub"] == caller,
        "createdAt": account["createdAt"],
        "consent": _consent(record, role),
    }


def person(svc: Services, username: str, caller: str) -> Person:
    account = svc.admin.get(username)
    return _person(account, _role(svc.admin.groups(username)), caller, svc.consents.get(account["sub"]))


def list_people(svc: Services, caller: str) -> list[Person]:
    """Everyone who has an account that works; someone who signed up and never typed their code is not listed."""
    owners, household = svc.admin.members(OWNER_GROUP), svc.admin.members(HOUSEHOLD_GROUP)
    records = svc.consents.all()
    out = []
    for account in svc.admin.users():
        if account["unconfirmed"]:
            continue
        groups = {g for g, ids in ((OWNER_GROUP, owners), (HOUSEHOLD_GROUP, household)) if account["id"] in ids}
        out.append(_person(account, _role(groups), caller, records.get(account["sub"])))
    order = {"owner": 0, "household": 1, "member": 1}
    return sorted(out, key=lambda p: (order[p["role"]], (p["name"] or p["email"]).casefold()))


def subscribers(people: list[Person]) -> list[Person]:
    """Members who ticked the current wording: the people the owner may email."""
    return [p for p in people if p["role"] == "member" and p["consent"] and p["consent"]["subscribed"]]


def _cell(value: str) -> str:
    """A CSV cell a spreadsheet can't run as a formula (a name may be anything a stranger typed)."""
    value = value.replace("\r", " ").replace("\n", " ")
    if value[:1] in ("=", "+", "-", "@", "\t"):
        value = "'" + value
    return '"' + value.replace('"', '""') + '"'


def subscribers_csv(people: list[Person]) -> str:
    """The email list: subscribed people only, with when and to which wording they agreed."""
    rows = [("Name", "Email", "Subscribed since", "Wording version")]
    for p in subscribers(people):
        c = p["consent"]
        assert c is not None  # subscribers() only returns people with a record
        rows.append((p["name"], p["email"], c["at"] or "", c["version"] or ""))
    return "\r\n".join(",".join(_cell(v) for v in row) for row in rows) + "\r\n"


def add(svc: Services, name: str, email: str, caller: str) -> Person:
    if svc.admin.email_in_use(email):
        raise ApiError(409, "email_taken", "Someone already uses that email.")
    account = svc.admin.create(email, name)
    logger.info("person added", extra={"sub": account["sub"]})
    return _person(account, "member", caller)


def change(svc: Services, username: str, name: str | None, email: str | None, caller: str) -> Person:
    account = svc.admin.get(username)
    new_email = email if email is not None and email != account["email"].lower() else None
    if new_email is not None:
        if OWNER_GROUP in svc.admin.groups(username):
            raise ApiError(403, "owner_protected", "The owner's email can't be changed here.")
        if svc.admin.email_in_use(new_email, apart_from=account["id"]):
            raise ApiError(409, "email_taken", "Someone already uses that email.")
    svc.admin.update(username, name=name, email=new_email)
    logger.info("person changed", extra={"sub": account["sub"], "email": new_email is not None})
    # Someone who has not signed in yet: the old address got the password. Send a new one to the new address.
    if new_email is not None and account["invited"] and account["enabled"]:
        svc.admin.resend(new_email)
    return person(svc, username, caller)


def invite_again(svc: Services, username: str, caller: str) -> Person:
    account = svc.admin.get(username)
    if not account["enabled"]:
        raise ApiError(409, "person_off", "Turn them on first.")
    if not account["invited"]:
        raise ApiError(409, "already_active", "They have already signed in.")
    svc.admin.resend(account["email"])
    logger.info("invite sent again", extra={"sub": account["sub"]})
    return person(svc, username, caller)


def _other(svc: Services, username: str, caller: str) -> dict[str, Any]:
    """The account, refused when it is the caller's own or an owner's: nobody can lock the owner out."""
    account = svc.admin.get(username)
    if account["sub"] == caller or OWNER_GROUP in svc.admin.groups(username):
        raise ApiError(403, "owner_protected", "The owner can't be turned off or deleted.")
    return account


def set_active(svc: Services, username: str, active: bool, caller: str) -> Person:
    account = _other(svc, username, caller)
    sub = account["sub"]
    theirs = svc.for_home(sub)
    if active:
        svc.admin.set_enabled(username, True)
        svc.accounts.unblock(sub)
        # The rule of routes/consent.py: nobody's lamps are changed who can't open Lumen to stop it.
        may = HOUSEHOLD_GROUP in svc.admin.groups(username) or svc.consents.allowed(sub)
        theirs.daylight.register(may and theirs.daylight.get_settings().enabled)
        theirs.automations.register(may and any(a.enabled for a in theirs.automations.load()))
    else:
        svc.accounts.block(sub)  # first: their token is still good for some minutes
        theirs.daylight.register(False)
        theirs.automations.register(False)
        svc.admin.set_enabled(username, False)
    logger.info("person turned on" if active else "person turned off", extra={"sub": sub})
    return person(svc, username, caller)


def delete(svc: Services, username: str, caller: str) -> None:
    """Everything of theirs, then the account, so a failure part way can be retried."""
    account = _other(svc, username, caller)
    erase(svc, account["sub"], username)


def erase(svc: Services, sub: str, username: str | None = None) -> None:
    """Block, remove everything of one person (their home, their photos, their consent record), then the account.
    Used by the owner's delete and by someone deleting their own account (docs/SIGNUP.md "Deleting my account")."""
    username = username or sub
    svc.accounts.block(sub)
    svc.admin.set_enabled(username, False)
    removed = purge(svc, sub)
    svc.consents.delete(sub)
    svc.admin.delete(username)
    svc.accounts.block(sub, deleted=True)
    logger.info("person deleted", extra={"sub": sub, **removed})


def purge(svc: Services, sub: str) -> dict[str, int]:
    """Every item and file of one person's own home. Never the default home."""
    if sub == DEFAULT_HOME:
        raise ApiError(403, "owner_protected", "The owner's home can't be deleted.")
    theirs = svc.for_home(sub)
    theirs.daylight.register(False)
    theirs.automations.register(False)
    table = svc.settings.table_name
    pages = svc.ddb.get_paginator("query").paginate(
        TableName=table,
        KeyConditionExpression="pk = :pk",
        ExpressionAttributeValues={":pk": {"S": f"HOME#{sub}"}},
        ConsistentRead=True,
    )
    items = [item for page in pages for item in page.get("Items", [])]
    read = TypeDeserializer()
    for item in items:
        if item["sk"]["S"].endswith("|PAIRING") and "hash" in item:  # a phone code, kept outside the partition
            code = read.deserialize(item["hash"])
            svc.ddb.delete_item(TableName=table, Key={"pk": {"S": f"PAIR#{code}"}, "sk": {"S": "PAIR"}})
        svc.ddb.delete_item(TableName=table, Key={"pk": item["pk"], "sk": item["sk"]})
    files = 0
    for folder in PHOTO_FOLDERS:
        files += theirs.photos.delete(theirs.photos.list_keys(f"{folder}/"))
    return {"items": len(items), "files": files}
