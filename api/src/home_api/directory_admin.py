"""The Cognito calls behind Settings → People (docs/PEOPLE.md): list, add, change, invite, turn off and delete.
Errors become the API's own (CONTRACT.md section 7). Temporary passwords are made here, never logged or returned."""

from __future__ import annotations

import secrets
from collections.abc import Iterator
from contextlib import contextmanager
from typing import TYPE_CHECKING, Any

from botocore.exceptions import ClientError

from home_api.errors import ApiError
from home_api.log import logger

if TYPE_CHECKING:
    from mypy_boto3_cognito_idp import CognitoIdentityProviderClient
    from mypy_boto3_cognito_idp.type_defs import AttributeTypeTypeDef

# Short everyday words: a temporary password someone can read aloud and type ("Tiger-Lamp-River-47"). It also
# meets the pool's rules (infra/auth.tf) and has nothing an HTML email would mistake for markup.
# fmt: off
WORDS = [
    "Apple", "Ball", "Bear", "Bird", "Blue", "Boat", "Book", "Bread", "Bridge", "Brook", "Cake", "Candle", "Cat",
    "Chair", "Cherry", "Cloud", "Clover", "Coat", "Coral", "Corn", "Crown", "Cup", "Daisy", "Deer", "Door", "Dove",
    "Drum", "Duck", "Eagle", "Earth", "Egg", "Elm", "Farm", "Feather", "Fern", "Fig", "Fire", "Fish", "Flag",
    "Flower", "Forest", "Fox", "Frog", "Garden", "Gate", "Gift", "Glass", "Goat", "Gold", "Grape", "Grass", "Green",
    "Hat", "Hazel", "Heart", "Hill", "Honey", "Horse", "House", "Ice", "Iris", "Ivy", "Jam", "Jelly", "Juice", "Kite",
    "Kitten", "Lake", "Lamb", "Lamp", "Leaf", "Lemon", "Lily", "Lime", "Lion", "Maple", "Meadow", "Melon", "Milk",
    "Mint", "Moon", "Moss", "Mouse", "Nest", "Night", "Nut", "Oak", "Ocean", "Olive", "Orange", "Otter", "Owl",
    "Paper", "Peach", "Pear", "Pearl", "Pine", "Plum", "Pond", "Poppy", "Rabbit", "Rain", "River", "Robin", "Rock",
    "Rose", "Sand", "Seal", "Seed", "Sheep", "Shell", "Ship", "Silver", "Sky", "Snow", "Song", "Spoon", "Spring",
    "Star", "Stone", "Storm", "Summer", "Sun", "Swan", "Table", "Tiger", "Toast", "Tree", "Tulip", "Turtle", "Water",
    "Wave", "Whale", "Wheat", "Wind", "Window", "Wolf", "Wood", "Wool",
]
# fmt: on

_ERRORS = {
    "UserNotFoundException": (404, "no_person", "That person is not there any more."),
    "UsernameExistsException": (409, "email_taken", "Someone already uses that email."),
    "AliasExistsException": (409, "email_taken", "Someone already uses that email."),
    "UnsupportedUserStateException": (409, "already_active", "They have already signed in."),
    "CodeDeliveryFailureException": (502, "email_not_sent", "The email could not be sent. Check the address."),
    "LimitExceededException": (429, "email_limit", "That is all the emails for today. Try again tomorrow."),
    "TooManyRequestsException": (429, "too_busy", "Too many tries at once. Wait a moment and try again."),
    "InvalidParameterException": (400, "invalid_request", "Check the name and email."),
}


def temporary_password() -> str:
    words = "-".join(secrets.choice(WORDS) for _ in range(3))
    return f"{words}-{secrets.randbelow(90) + 10}"


@contextmanager
def _mapped() -> Iterator[None]:
    try:
        yield
    except ClientError as exc:
        name = exc.response.get("Error", {}).get("Code", "")
        if name in _ERRORS:
            raise ApiError(*_ERRORS[name]) from exc
        logger.warning("cognito admin call failed", extra={"errorType": name})
        raise ApiError(502, "accounts_unavailable", "Accounts aren't answering. Try again.") from exc


def _attrs(user: Any, key: str) -> dict[str, str]:
    return {a["Name"]: a.get("Value", "") for a in user.get(key, [])}


def _account(user: Any, key: str) -> dict[str, Any]:
    attrs = _attrs(user, key)
    created = user.get("UserCreateDate")
    return {
        "id": user["Username"],
        "sub": attrs.get("sub", user["Username"]),
        "name": attrs.get("name", ""),
        "email": attrs.get("email", ""),
        "enabled": bool(user.get("Enabled", True)),
        "invited": user.get("UserStatus") == "FORCE_CHANGE_PASSWORD",
        # Signed up, never typed the emailed code: not a registered person yet (docs/SIGNUP.md).
        "unconfirmed": user.get("UserStatus") == "UNCONFIRMED",
        "createdAt": created.isoformat() if created else None,
    }


class AdminDirectory:
    def __init__(self, client: CognitoIdentityProviderClient | None, user_pool_id: str) -> None:
        self._client = client
        self._pool = user_pool_id

    @property
    def _idp(self) -> CognitoIdentityProviderClient:
        if not self._client or not self._pool:
            raise ApiError(502, "accounts_unavailable", "Accounts aren't set up here.")
        return self._client

    def users(self) -> list[dict[str, Any]]:
        with _mapped():
            pages = self._idp.get_paginator("list_users").paginate(UserPoolId=self._pool)
            return [_account(u, "Attributes") for page in pages for u in page.get("Users", [])]

    def get(self, username: str) -> dict[str, Any]:
        with _mapped():
            return _account(self._idp.admin_get_user(UserPoolId=self._pool, Username=username), "UserAttributes")

    def members(self, group: str) -> set[str]:
        """The usernames in a group; empty when the group does not exist yet."""
        with _mapped():
            try:
                pages = self._idp.get_paginator("list_users_in_group").paginate(UserPoolId=self._pool, GroupName=group)
                return {u["Username"] for page in pages for u in page.get("Users", [])}
            except ClientError as exc:
                if exc.response.get("Error", {}).get("Code") == "ResourceNotFoundException":
                    return set()
                raise

    def groups(self, username: str) -> set[str]:
        with _mapped():
            out = self._idp.admin_list_groups_for_user(UserPoolId=self._pool, Username=username)
            return {g["GroupName"] for g in out.get("Groups", [])}

    def email_in_use(self, email: str, *, apart_from: str | None = None) -> bool:
        with _mapped():
            found = self._idp.list_users(UserPoolId=self._pool, Filter=f'email = "{email}"', Limit=2)
            return any(u["Username"] != apart_from for u in found.get("Users", []))

    def create(self, email: str, name: str) -> dict[str, Any]:
        """Add a person; Cognito emails the invite (home_api/mail.py writes it)."""
        with _mapped():
            user = self._idp.admin_create_user(
                UserPoolId=self._pool,
                Username=email,
                UserAttributes=[
                    {"Name": "email", "Value": email},
                    {"Name": "email_verified", "Value": "true"},
                    {"Name": "name", "Value": name},
                ],
                TemporaryPassword=temporary_password(),
                DesiredDeliveryMediums=["EMAIL"],
            )["User"]
            return _account(user, "Attributes")

    def resend(self, email: str) -> None:
        """A new temporary password by email, for someone who has not signed in yet."""
        with _mapped():
            self._idp.admin_create_user(
                UserPoolId=self._pool,
                Username=email,
                MessageAction="RESEND",
                TemporaryPassword=temporary_password(),
                DesiredDeliveryMediums=["EMAIL"],
            )

    def update(self, username: str, *, name: str | None = None, email: str | None = None) -> None:
        changes: list[AttributeTypeTypeDef] = []
        if name is not None:
            changes.append({"Name": "name", "Value": name})
        if email is not None:  # verified in the same call, so it takes effect at once (the owner vouches for it)
            changes += [{"Name": "email", "Value": email}, {"Name": "email_verified", "Value": "true"}]
        if not changes:
            return
        with _mapped():
            self._idp.admin_update_user_attributes(UserPoolId=self._pool, Username=username, UserAttributes=changes)

    def set_enabled(self, username: str, enabled: bool) -> None:
        with _mapped():
            if enabled:
                self._idp.admin_enable_user(UserPoolId=self._pool, Username=username)
            else:
                self._idp.admin_disable_user(UserPoolId=self._pool, Username=username)
                self._idp.admin_user_global_sign_out(UserPoolId=self._pool, Username=username)

    def delete(self, username: str) -> None:
        with _mapped():
            self._idp.admin_delete_user(UserPoolId=self._pool, Username=username)
