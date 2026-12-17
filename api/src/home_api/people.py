"""Settings → People (docs/PEOPLE.md): what each admin action does. Only the owner reaches these (routes/users.py).

The owner and the `household` group share the default home; everyone else has their own. Deleting a person
removes everything of their own home: table items, photos in S3, their Hue tokens, then the account.
"""

from __future__ import annotations

from typing import Any, Literal

from boto3.dynamodb.types import TypeDeserializer

from home_api.errors import ApiError
from home_api.homes import DEFAULT_HOME, HOUSEHOLD_GROUP, OWNER_GROUP
from home_api.log import logger
from home_api.models import Person
from home_api.services import Services

Role = Literal["owner", "household", "member"]
Status = Literal["invited", "active", "off"]
PHOTO_FOLDERS = ("scans", "rooms", "gone", "windows", "underlay")


def _role(groups: set[str]) -> Role:
    if OWNER_GROUP in groups:
        return "owner"
    return "household" if HOUSEHOLD_GROUP in groups else "member"


def _person(account: dict[str, Any], role: Role, caller: str) -> Person:
    status: Status = "off" if not account["enabled"] else "invited" if account["invited"] else "active"
    return {
        "id": account["id"],
        "name": account["name"],
        "email": account["email"],
        "status": status,
        "role": role,
        "you": account["sub"] == caller,
        "createdAt": account["createdAt"],
    }


def person(svc: Services, username: str, caller: str) -> Person:
    return _person(svc.admin.get(username), _role(svc.admin.groups(username)), caller)


def list_people(svc: Services, caller: str) -> list[Person]:
    owners, household = svc.admin.members(OWNER_GROUP), svc.admin.members(HOUSEHOLD_GROUP)
    out = []
    for account in svc.admin.users():
        groups = {g for g, ids in ((OWNER_GROUP, owners), (HOUSEHOLD_GROUP, household)) if account["id"] in ids}
        out.append(_person(account, _role(groups), caller))
    order = {"owner": 0, "household": 1, "member": 1}
    return sorted(out, key=lambda p: (order[p["role"]], (p["name"] or p["email"]).casefold()))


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
        theirs.daylight.register(theirs.daylight.get_settings().enabled)
    else:
        svc.accounts.block(sub)  # first: their token is still good for some minutes
        theirs.daylight.register(False)
        svc.admin.set_enabled(username, False)
    logger.info("person turned on" if active else "person turned off", extra={"sub": sub})
    return person(svc, username, caller)


def delete(svc: Services, username: str, caller: str) -> None:
    """Everything of theirs, then the account, so a failure part way can be retried."""
    account = _other(svc, username, caller)
    sub = account["sub"]
    svc.accounts.block(sub)
    svc.admin.set_enabled(username, False)
    removed = purge(svc, sub)
    svc.admin.delete(username)
    svc.accounts.block(sub, deleted=True)
    logger.info("person deleted", extra={"sub": sub, **removed})


def purge(svc: Services, sub: str) -> dict[str, int]:
    """Every item and file of one person's own home. Never the default home."""
    if sub == DEFAULT_HOME:
        raise ApiError(403, "owner_protected", "The owner's home can't be deleted.")
    theirs = svc.for_home(sub)
    theirs.daylight.register(False)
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
