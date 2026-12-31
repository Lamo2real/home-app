"""What every route that asks or tells Hue shares (docs/HUE.md "Being gentle" and "Writes to the bridge"): reading
through the shared cache and back-off, one error for each way Hue can fail, and one way to write."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any

from home_api.errors import ApiError
from home_api.hue import lamps
from home_api.hue.cache import Backoff
from home_api.hue.client import READ_BUDGET, HueApiError, retry_after
from home_api.hue.commands import BATCH_BUDGET, CommandSender
from home_api.hue.normalise import CORE_TYPES, RESOURCE_TYPES, normalise
from home_api.log import logger
from home_api.models import ID_RE, HomeState
from home_api.services import Services

# Hue down (not busy) for longer than this: the real error, not an ever older snapshot. A 429 always serves the
# snapshot: the back-off is what makes Hue answer again, and `staleSince` says how old it is.
STALE_MAX_SECONDS = 600.0
# A room change holds the home's lock no longer than this: longer than the API function may run (infra/api.tf).
ROOMS_LOCK_SECONDS = 20


def path_id(value: str) -> str:
    """An id from the path, before it goes into a Hue path."""
    if not ID_RE.match(value):
        raise ApiError(400, "invalid_request", "Invalid id.")
    return value


def busy() -> ApiError:
    return ApiError(503, "hue_rate_limited", "Hue is busy. Try again in a moment.")


def hue_failure(svc: Services, exc: HueApiError) -> ApiError:
    if exc.status == 429:
        return busy()
    if exc.status in (401, 403):
        # A 401 here already survived a forced refresh (HueClient.request); a 403 means the application key
        # was revoked (bridge reset, or removed in the Hue app). The stored link is dead: forget it so
        # /api/me says `linked: false` and the app offers Connect again.
        logger.warning("hue link revoked", extra={"status": exc.status, "resource": exc.path})
        svc.tokens.clear()
        svc.hue_cache.forget()
        return ApiError(409, "hue_not_linked", "Hue refused the authorisation. Connect Hue again.")
    logger.warning("hue unavailable", extra={"status": exc.status, "resource": exc.path})
    return ApiError(
        502, "hue_unavailable", "Your Hue Bridge isn't answering. Check it has power and internet, then try again."
    )


def _fetch(
    svc: Services, rtypes: list[str], deadline: float
) -> tuple[dict[str, list[dict[str, Any]]], list[HueApiError]]:
    """Fetch `rtypes` from Hue without bursts: the Hue cloud answers 429 to several calls at once.

    More than one type due: ONE call to `resource`, split by type (Hue counts every call against a daily
    allowance of 50 000). A single type: one call. A type beyond HomeState's first seven that the bridge or the cloud
    does not offer (403, 404, 405) is an empty list, not a lost link.
    """
    got: dict[str, list[dict[str, Any]]] = {}
    errors: list[HueApiError] = []
    if len(rtypes) > 1:
        try:
            everything = svc.hue.get_resources("", deadline=deadline)
        except HueApiError as exc:
            return got, [exc]
        for rtype in rtypes:
            got[rtype] = [item for item in everything if item.get("type") == rtype]
        return got, errors
    for rtype in rtypes:
        try:
            got[rtype] = svc.hue.get_resources(rtype, deadline=deadline)
        except HueApiError as exc:
            if rtype not in CORE_TYPES and exc.status in lamps.NOT_OFFERED:
                got[rtype] = []
                continue
            errors.append(exc)
            if exc.status in (401, 403, 429):
                break  # asking again now only makes it worse
    return got, errors


def _worst(errors: list[HueApiError]) -> HueApiError:
    """The error that decides the answer: a refused link first, then a rate limit, then anything else."""
    for statuses in ((401, 403), (429,)):
        for exc in errors:
            if exc.status in statuses:
                return exc
    return errors[0]


@dataclass
class Reading:
    """What the shared cache holds after asking Hue for what was due."""

    data: dict[str, list[dict[str, Any]]]
    fetched: float  # when the first required type was read
    backoff: Backoff | None
    failed: bool  # this request's fetch failed, and the last good snapshot stands in

    @property
    def stale(self) -> bool:
        return self.backoff is not None or self.failed


def snapshot(svc: Services, types: tuple[str, ...], required: tuple[str, ...] | None = None) -> Reading:
    """`types` from the shared Hue cache (home_api/hue/cache.py): Hue is only asked for what is due.

    When Hue is busy (429) or down, the last good snapshot is served; without one of the `required` types at all the
    old errors stand (503 hue_rate_limited, 502 hue_unavailable). The first required type says how old the answer is.
    """
    required = required or types
    cache = svc.hue_cache
    deadline = svc.clock.monotonic() + READ_BUDGET  # a refresh of the link counts too
    svc.tokens.credentials()  # 409 hue_not_linked before any fan-out; refreshes once, not once a type
    cache.freshen(types)  # another container may have changed a lamp, fetched already or started a back-off
    due = cache.due(types)
    backoff = cache.backing_off()
    failure: HueApiError | None = None
    if due and backoff is None:
        fetched_at = svc.clock.now()
        got, errors = _fetch(svc, due, deadline)
        for rtype, data in got.items():
            cache.save(rtype, data, fetched_at)
        if errors:
            failure = _worst(errors)
            logger.warning("hue fetch failed", extra={"status": failure.status, "resource": failure.path})
            if failure.status in (401, 403):
                raise hue_failure(svc, failure) from failure
            if failure.status == 429:
                limited = [e.retry_after for e in errors if e.status == 429 and e.retry_after]
                backoff = cache.rate_limited(max(limited) if limited else None)
        else:
            cache.recovered()
    entries = cache.mem.entries
    if any(rtype not in entries for rtype in required):
        # Nothing good to fall back on.
        if failure is not None:
            raise hue_failure(svc, failure)
        raise hue_failure(svc, HueApiError(429, "home"))  # backing off before the first snapshot
    fetched = entries[required[0]].fetched
    if failure is not None and failure.status != 429 and svc.clock.now() - fetched > STALE_MAX_SECONDS:
        raise hue_failure(svc, failure)
    found = {rtype: entries[rtype].data if rtype in entries else [] for rtype in types}
    return Reading(found, fetched, backoff, failure is not None)


def home_state(svc: Services) -> HomeState:
    """HomeState as it stands, without the stale marks (GET /api/home adds them)."""
    return normalise(snapshot(svc, RESOURCE_TYPES, CORE_TYPES).data, "")


def not_busy(svc: Services) -> None:
    """Before a Hue call somebody asked for: none during a back-off, since it would only be refused again."""
    svc.tokens.credentials()  # 409 hue_not_linked first
    svc.hue_cache.freshen(RESOURCE_TYPES)  # another container may have started the back-off
    if svc.hue_cache.backing_off() is not None:
        raise busy()


def not_done(svc: Services, exc: HueApiError, refusal: ApiError | None = None) -> ApiError:
    """The answer for a Hue call that failed. `refusal`: what to say when Hue does not offer or allow this call;
    without it a 401 or 403 means the link itself is gone, as for every read."""
    if exc.status == 429:
        svc.hue_cache.rate_limited(exc.retry_after)
    if refusal is not None and exc.status in lamps.NOT_OFFERED:
        logger.info("hue does not offer this", extra={"status": exc.status, "resource": exc.path})
        return refusal
    return hue_failure(svc, exc)


def write(
    svc: Services,
    method: str,
    path: str,
    body: dict[str, Any] | None,
    refusal: ApiError,
    *,
    sender: CommandSender | None = None,
    deadline: float | None = None,
) -> list[dict[str, Any]]:
    """One change to the bridge, paced, and Hue's `data` for it. Hue saying no (403, 404, 405, another 4xx that is
    not about the link or the pace, or errors with no data) is `refusal`, the write's one plain sentence."""
    sender = sender or CommandSender(svc.hue, svc.clock)
    if deadline is None:
        deadline = svc.clock.monotonic() + BATCH_BUDGET
    try:
        resp = sender.request(method, path, body, deadline)
    except HueApiError as exc:
        raise not_done(svc, exc) from exc
    resource = path.split("/")[0]
    if lamps.said_no(resp):
        logger.info("hue refused a change", extra={"status": resp.status_code, "resource": resource})
        raise refusal
    if resp.status_code >= 300:
        wait = retry_after(resp) if resp.status_code == 429 else None
        raise not_done(svc, HueApiError(resp.status_code, resource, wait))
    try:
        data = resp.json().get("data") or []
    except (ValueError, AttributeError) as exc:
        raise not_done(svc, HueApiError(502, resource)) from exc
    return [item for item in data if isinstance(item, dict)]


@contextmanager
def rooms_lock(svc: Services) -> Iterator[None]:
    """One room change at a time in a home: each one reads the rooms' lists and writes them back whole."""
    held = svc.store.lock("rooms", ROOMS_LOCK_SECONDS)
    if held is None:
        raise ApiError(409, "hue_room_busy", "Another lamp is being moved. Try again in a moment.")
    try:
        yield
    finally:
        svc.store.unlock("rooms", held)


def read_everything(svc: Services) -> list[dict[str, Any]]:
    """Every resource, fresh from the bridge (one call): before writing a list back whole."""
    try:
        return svc.hue.get_resources("")
    except HueApiError as exc:
        raise not_done(svc, exc) from exc  # nothing was read, so nothing is changed
