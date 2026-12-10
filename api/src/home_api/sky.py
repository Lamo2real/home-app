"""Current weather over the home for Live sun (docs/LIVE-SUN.md "Weather"): GET /api/sky.

Open-Meteo is keyless. It only ever sees the site's coordinates rounded to 2 decimals (~1 km); the street
address never leaves the browser and coordinates are never logged. Answers are cached per rounded coordinates
for 10 minutes, in this container and in DynamoDB (so every warm container shares them). When Open-Meteo is
down or answers nonsense, the last good answer is served with `stale: true`; with none, 502 sky_unavailable.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import httpx
from botocore.exceptions import BotoCoreError, ClientError
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from home_api.clock import Clock, iso
from home_api.errors import ApiError
from home_api.log import logger
from home_api.models import SkyCondition, SkyResponse
from home_api.store import Store

OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"
# The `_instant` radiation variables are the value at the reading's time. The plain `direct_radiation` and
# `diffuse_radiation` are means over the preceding 15 minutes; with the 10-minute cache on top they would describe
# the sky up to ~30 minutes ago, while the app compares them with the clear sky at the time of the answer.
OPEN_METEO_CURRENT = "cloud_cover,direct_radiation_instant,diffuse_radiation_instant,is_day,weather_code"
SKY_TIMEOUT = httpx.Timeout(4.0)
COORD_DECIMALS = 2
FRESH_SECONDS = 600  # serve a cached answer without asking Open-Meteo for 10 minutes
KEEP_SECONDS = 24 * 3600  # how long DynamoDB keeps the last good answer for stale fallback
RETRY_AFTER_FAILURE_SECONDS = 60  # after a failed call, serve stale answers without retrying for a minute

# WMO weather interpretation codes as Open-Meteo documents them (https://open-meteo.com/en/docs).
_WMO_GROUPS: tuple[tuple[SkyCondition, tuple[int, ...]], ...] = (
    ("clear", (0, 1)),  # clear sky, mainly clear
    ("partly_cloudy", (2,)),
    ("overcast", (3,)),
    ("fog", (45, 48)),  # fog, depositing rime fog
    ("rain", (51, 53, 55, 56, 57)),  # drizzle, freezing drizzle
    ("rain", (61, 63, 65, 66, 67)),  # rain, freezing rain
    ("snow", (71, 73, 75, 77)),  # snow fall, snow grains
    ("rain", (80, 81, 82)),  # rain showers
    ("snow", (85, 86)),  # snow showers
    ("thunder", (95, 96, 99)),  # thunderstorm, with slight or heavy hail
)
_WMO: dict[int, SkyCondition] = {code: condition for condition, codes in _WMO_GROUPS for code in codes}
_DOC_KEYS = frozenset({"cloudCover", "directRadiation", "diffuseRadiation", "isDay", "condition", "fetchedAt"})


def condition_for(weather_code: int, cloud_cover: float) -> SkyCondition:
    """Map a WMO code to the short condition; an unknown code falls back to the cloud cover."""
    known = _WMO.get(weather_code)
    if known is not None:
        return known
    if cloud_cover < 25:
        return "clear"
    if cloud_cover < 80:
        return "partly_cloudy"
    return "overcast"


def round_coords(lat: float, lon: float) -> tuple[float, float]:
    """Coordinates as Open-Meteo and the cache see them: 2 decimals, never -0.0."""
    return round(lat, COORD_DECIMALS) + 0.0, round(lon, COORD_DECIMALS) + 0.0


def cache_key(lat: float, lon: float) -> str:
    rlat, rlon = round_coords(lat, lon)
    return f"{rlat:.2f},{rlon:.2f}"


class _Current(BaseModel):
    model_config = ConfigDict(extra="ignore")
    cloud_cover: float = Field(allow_inf_nan=False)
    # Open-Meteo reports null radiation for some models at night; no reading means no light.
    direct_radiation_instant: float | None = Field(default=None, allow_inf_nan=False)
    diffuse_radiation_instant: float | None = Field(default=None, allow_inf_nan=False)
    is_day: int
    weather_code: int


class _Forecast(BaseModel):
    model_config = ConfigDict(extra="ignore")
    current: _Current


class SkyUnavailable(Exception):
    """Open-Meteo could not be reached or answered something unusable. The message never carries coordinates."""


@dataclass
class _Cached:
    fetched: float
    doc: dict[str, Any]  # SkyResponse without `stale`


def _clamp(value: float | None, low: float, high: float) -> float:
    return round(min(max(value or 0.0, low), high), 1)


def to_doc(payload: Any, fetched: float) -> dict[str, Any]:
    """Open-Meteo's JSON -> SkyResponse fields (without `stale`). Raises SkyUnavailable when unusable."""
    try:
        cur = _Forecast.model_validate(payload).current
    except ValidationError as exc:
        raise SkyUnavailable("unexpected Open-Meteo response") from exc
    cloud = _clamp(cur.cloud_cover, 0, 100)
    return {
        "cloudCover": cloud,
        "directRadiation": _clamp(cur.direct_radiation_instant, 0, 2000),
        "diffuseRadiation": _clamp(cur.diffuse_radiation_instant, 0, 2000),
        "isDay": cur.is_day == 1,
        "condition": condition_for(cur.weather_code, cloud),
        "fetchedAt": iso(fetched),
    }


def _response(doc: dict[str, Any], *, stale: bool) -> SkyResponse:
    return SkyResponse(
        cloudCover=doc["cloudCover"],
        directRadiation=doc["directRadiation"],
        diffuseRadiation=doc["diffuseRadiation"],
        isDay=doc["isDay"],
        condition=doc["condition"],
        fetchedAt=doc["fetchedAt"],
        stale=stale,
    )


class SkyService:
    def __init__(self, http: httpx.Client, store: Store, clock: Clock) -> None:
        self._http = http
        self._store = store
        self._clock = clock
        self._memory: dict[str, _Cached] = {}
        self._retry_at: dict[str, float] = {}  # monotonic time before which Open-Meteo is not asked again

    def current(self, lat: float, lon: float) -> SkyResponse:
        key = cache_key(lat, lon)
        now = self._clock.now()

        cached = self._memory.get(key)
        if cached is None or now - cached.fetched >= FRESH_SECONDS:
            shared = self._load(key)
            if shared is not None and (cached is None or shared.fetched > cached.fetched):
                cached = self._memory[key] = shared
        if cached is not None and now - cached.fetched < FRESH_SECONDS:
            return _response(cached.doc, stale=False)

        if self._clock.monotonic() >= self._retry_at.get(key, float("-inf")):
            try:
                fresh = self._fetch(key)
            except SkyUnavailable as exc:
                self._retry_at[key] = self._clock.monotonic() + RETRY_AFTER_FAILURE_SECONDS
                logger.warning("sky upstream failed", extra={"reason": str(exc), "cached": cached is not None})
            else:
                self._retry_at.pop(key, None)
                self._memory[key] = fresh
                self._save(key, fresh)
                return _response(fresh.doc, stale=False)

        if cached is not None and now - cached.fetched < KEEP_SECONDS:
            return _response(cached.doc, stale=True)
        raise ApiError(502, "sky_unavailable", "The weather service cannot be reached right now. Try again later.")

    def _fetch(self, key: str) -> _Cached:
        lat, lon = key.split(",")
        params = {
            "latitude": lat,
            "longitude": lon,
            "current": OPEN_METEO_CURRENT,
            "timezone": "UTC",
        }
        try:
            resp = self._http.get(OPEN_METEO_URL, params=params, timeout=SKY_TIMEOUT)
        except httpx.TimeoutException as exc:
            raise SkyUnavailable("timeout") from exc
        except httpx.HTTPError as exc:
            raise SkyUnavailable(type(exc).__name__) from exc
        if resp.status_code != 200:
            raise SkyUnavailable(f"status {resp.status_code}")
        try:
            payload = resp.json()
        except ValueError as exc:
            raise SkyUnavailable("invalid JSON") from exc
        fetched = self._clock.now()
        return _Cached(fetched, to_doc(payload, fetched))

    def _load(self, key: str) -> _Cached | None:
        try:
            hit = self._store.get_sky(key)
        except (ClientError, BotoCoreError, ValueError, KeyError) as exc:
            # The shared cache is an optimisation; losing it must not lose the answer.
            logger.warning("sky cache read failed", extra={"errorType": type(exc).__name__})
            return None
        if hit is None:
            return None
        fetched, doc = hit
        if not doc.keys() >= _DOC_KEYS:
            return None
        return _Cached(fetched, doc)

    def _save(self, key: str, entry: _Cached) -> None:
        try:
            self._store.put_sky(key, entry.fetched, entry.doc, KEEP_SECONDS)
        except (ClientError, BotoCoreError) as exc:
            logger.warning("sky cache write failed", extra={"errorType": type(exc).__name__})
