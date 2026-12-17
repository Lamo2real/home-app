"""Whose home a request is about (docs/PEOPLE.md "Isolation").

Every person has their own home, named by their Cognito `sub`. The one exception is the home Lumen had before it
had people: `default`, shared by the owner and anyone in the `household` group (nothing had to be moved when
people arrived). Each store is built for one home; the shared services are built for none and refuse to read or
write anything of a home.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Any

DEFAULT_HOME = "default"
OWNER_GROUP = "owner"
HOUSEHOLD_GROUP = "household"
_HOME_ID = re.compile(r"^[A-Za-z0-9-]{1,64}$")


def groups_of(claims: Mapping[str, Any]) -> set[str]:
    """`cognito:groups` as API Gateway passes it: a list, or a string like `[owner household]`."""
    raw = claims.get("cognito:groups")
    if isinstance(raw, str):
        raw = re.split(r"[,\s]+", raw.strip().strip("[]"))
    return {str(g) for g in raw or [] if g}


def home_of(claims: Mapping[str, Any]) -> str:
    """The home this signed-in user sees and changes."""
    if groups_of(claims) & {OWNER_GROUP, HOUSEHOLD_GROUP}:
        return DEFAULT_HOME
    sub = str(claims.get("sub") or "")
    if sub == DEFAULT_HOME:
        raise ValueError("not a user id")
    return check_home(sub)


def check_home(home: str) -> str:
    if not _HOME_ID.match(home):
        raise ValueError("not a home id")
    return home


class Scope:
    """One home's place in the table. `home` None: no home, and every use of it raises."""

    def __init__(self, home: str | None) -> None:
        self._home = None if home is None else check_home(home)

    @property
    def home(self) -> str:
        if self._home is None:
            raise RuntimeError("no home chosen: use Services.for_home()")
        return self._home

    @property
    def pk(self) -> str:
        """The partition of everything that belongs to the home."""
        return f"HOME#{self.home}"

    def key(self, pk: str, sk: str) -> dict[str, Any]:
        """The key of an item that has its own partition in the default home (`SCAN#<id>`, `JOB#<id>`). Other
        homes keep it inside their own partition, so no id of theirs is reachable from another home, and deleting
        a person is one query."""
        if self.home == DEFAULT_HOME:
            return {"pk": {"S": pk}, "sk": {"S": sk}}
        return {"pk": {"S": self.pk}, "sk": {"S": f"{pk}|{sk}"}}
