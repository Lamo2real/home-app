"""CLIP v2 through the Hue cloud: https://api.meethue.com/route/clip/v2/resource/<type>[/<id>] (S2, S4)."""

from __future__ import annotations

from typing import Any

import httpx

from home_api.hue.tokens import TokenManager

CLIP_PREFIX = "/route/clip/v2/resource"


class HueApiError(Exception):
    def __init__(self, status: int, path: str) -> None:
        super().__init__(f"Hue answered {status} for {path}")
        self.status = status
        self.path = path


class HueClient:
    def __init__(self, http: httpx.Client, tokens: TokenManager) -> None:
        self._http = http
        self._tokens = tokens

    def request(self, method: str, path: str, body: dict[str, Any] | None = None) -> httpx.Response:
        """Send with Bearer + hue-application-key. A 401 forces one token refresh and one retry."""
        resp = self._send(method, path, body, force_refresh=False)
        if resp.status_code == 401:
            resp = self._send(method, path, body, force_refresh=True)
        return resp

    def _send(self, method: str, path: str, body: dict[str, Any] | None, *, force_refresh: bool) -> httpx.Response:
        creds = self._tokens.credentials(force_refresh=force_refresh)
        headers = {"Authorization": f"Bearer {creds.access_token}", "hue-application-key": creds.app_key}
        return self._http.request(method, f"{CLIP_PREFIX}/{path}", json=body, headers=headers)

    def get_resources(self, rtype: str) -> list[dict[str, Any]]:
        resp = self.request("GET", rtype)
        if resp.status_code != 200:
            raise HueApiError(resp.status_code, rtype)
        try:
            data = resp.json().get("data", [])
        except (ValueError, AttributeError) as exc:
            raise HueApiError(502, rtype) from exc
        return [item for item in data if isinstance(item, dict)]
