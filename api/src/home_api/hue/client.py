"""CLIP v2 through the Hue cloud: https://api.meethue.com/route/clip/v2/resource/<type>[/<id>] (S2, S4)."""

from __future__ import annotations

import contextlib
from typing import Any

import httpx

from home_api.clock import Clock
from home_api.hue.tokens import TokenManager

CLIP_PREFIX = "/route/clip/v2/resource"
READ_TIMEOUT = 8.0
CONNECT_TIMEOUT = 4.0
# A whole read, token refresh included. The app and the API function both stop at 15 s (web/src/lib/timeout.ts,
# infra/api.tf): Hue's silence must become an answer, or the last good snapshot, before that.
READ_BUDGET = 10.0
HUE_TIMEOUT = httpx.Timeout(READ_TIMEOUT, connect=CONNECT_TIMEOUT)


def timeout_within(remaining: float) -> httpx.Timeout:
    """The usual Hue timeouts, cut down so a call cannot outlast `remaining` seconds.

    httpx applies connect and read one after the other, so together they must fit: connect gets at most half.
    """
    connect = min(CONNECT_TIMEOUT, remaining / 2)
    return httpx.Timeout(min(READ_TIMEOUT, remaining - connect), connect=connect)


class HueApiError(Exception):
    """Hue answered `status`, or could not be reached: 504 for a timeout, 502 for any other network error."""

    def __init__(self, status: int, path: str, retry_after: float | None = None) -> None:
        super().__init__(f"Hue answered {status} for {path}")
        self.status = status
        self.path = path
        self.retry_after = retry_after


def retry_after(resp: httpx.Response) -> float | None:
    """Seconds to wait, from Retry-After (the delay form; an HTTP date is ignored) or, when Hue's daily
    allowance is used up (X-RateLimit-Remaining: 0; 50 000 calls per 24 h), from X-RateLimit-Reset."""
    waits: list[float] = []
    for raw in (resp.headers.get("retry-after", ""),):
        with contextlib.suppress(ValueError):
            waits.append(float(raw.strip()))
    remaining = resp.headers.get("x-ratelimit-remaining", "").split(",")[0].strip()
    if remaining == "0":
        with contextlib.suppress(ValueError):
            waits.append(float(resp.headers.get("x-ratelimit-reset", "").split(",")[0].strip()))
    good = [w for w in waits if w > 0]
    return max(good) if good else None


class HueClient:
    def __init__(self, http: httpx.Client, tokens: TokenManager, clock: Clock) -> None:
        self._http = http
        self._tokens = tokens
        self._clock = clock

    def request(
        self, method: str, path: str, body: dict[str, Any] | None = None, *, deadline: float | None = None
    ) -> httpx.Response:
        """Send with Bearer + hue-application-key. A 401 forces one token refresh and one retry.

        Network errors and timeouts raise `HueApiError` (504 timeout, 502 otherwise), so every route maps them
        the same way. `deadline` (a `clock.monotonic()` value) bounds every call made here, a refresh included;
        with no time left this raises `HueApiError(504)` without calling Hue.
        """
        try:
            resp = self._send(method, path, body, force_refresh=False, deadline=deadline)
            if resp.status_code == 401:
                resp = self._send(method, path, body, force_refresh=True, deadline=deadline)
        except httpx.TimeoutException as exc:
            raise HueApiError(504, path) from exc
        except httpx.HTTPError as exc:
            raise HueApiError(502, path) from exc
        return resp

    def _timeout(self, deadline: float | None, path: str) -> httpx.Timeout | None:
        if deadline is None:
            return None
        remaining = deadline - self._clock.monotonic()
        if remaining <= 0:
            raise HueApiError(504, path)
        return timeout_within(remaining)

    def _send(
        self, method: str, path: str, body: dict[str, Any] | None, *, force_refresh: bool, deadline: float | None
    ) -> httpx.Response:
        creds = self._tokens.credentials(force_refresh=force_refresh, timeout=self._timeout(deadline, path))
        headers = {"Authorization": f"Bearer {creds.access_token}", "hue-application-key": creds.app_key}
        timeout = self._timeout(deadline, path)
        return self._http.request(
            method,
            f"{CLIP_PREFIX}/{path}" if path else CLIP_PREFIX,
            json=body,
            headers=headers,
            timeout=timeout if timeout is not None else httpx.USE_CLIENT_DEFAULT,
        )

    def get_resources(self, rtype: str, *, deadline: float | None = None) -> list[dict[str, Any]]:
        """One resource type, or every resource in ONE call when `rtype` is "" (GET /clip/v2/resource). Within
        `READ_BUDGET`, or until `deadline` (a `clock.monotonic()` value)."""
        if deadline is None:
            deadline = self._clock.monotonic() + READ_BUDGET
        resp = self.request("GET", rtype, deadline=deadline)
        name = rtype or "resource"
        if resp.status_code != 200:
            raise HueApiError(resp.status_code, name, retry_after(resp) if resp.status_code == 429 else None)
        try:
            data = resp.json().get("data", [])
        except (ValueError, AttributeError) as exc:
            raise HueApiError(502, name) from exc
        return [item for item in data if isinstance(item, dict)]
