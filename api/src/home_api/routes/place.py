"""Place pack routes (docs/PLACE.md "HTTP API", CONTRACT.md v1.22). Each home's owner only: the people who share the
first home (`household`) are refused too, reading included, because the pack says where the home is.

- `GET    /api/place`          the home's place pack with 15-minute links, or `place: null`
- `POST   /api/place/uploads`  links to send a new pack's files to
- `PUT    /api/place`          check what was sent and keep it, in place of the pack that was there
- `DELETE /api/place`          remove the pack and all its files
"""

from __future__ import annotations

from typing import Annotated, Any

from aws_lambda_powertools.event_handler import Response
from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter
from pydantic import Field

from home_api.homes import DEFAULT_HOME
from home_api.importer import limits, place
from home_api.models import PlaceResponse
from home_api.routes.common import RequestBody, home, json_response, parse_body, require_owner
from home_api.services import Services

router = APIGatewayHttpRouter()

# A plain file name: it is only ever a label (every file is stored under a random name), and it still has no folder.
PICTURE_NAME = r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}\.([jJ][pP][eE]?[gG]|[wW][eE][bB][pP])$"


class PictureIn(RequestBody):
    name: Annotated[str, Field(pattern=PICTURE_NAME)]
    bytes: Annotated[int, Field(ge=1, le=limits.PLACE_PICTURE_BYTES, strict=True)]


class UploadRequest(RequestBody):
    data_bytes: Annotated[int, Field(ge=1, le=limits.PLACE_DATA_BYTES, strict=True)]
    files: Annotated[list[PictureIn], Field(max_length=limits.PLACE_PICTURES)]


class KeepRequest(RequestBody):
    id: Annotated[str, Field(pattern=r"^u_[0-9a-f]{16}$")]


def _own_home() -> Services:
    svc = home(router)
    if svc.home == DEFAULT_HOME:
        require_owner(router)
    return svc


@router.get("/api/place")
def get_place() -> PlaceResponse:
    return place.view(_own_home())


@router.post("/api/place/uploads")
def start_upload() -> Response[str]:
    svc = _own_home()
    req = parse_body(router, UploadRequest)
    return json_response(201, place.start_upload(svc, req.data_bytes, [(f.name, f.bytes) for f in req.files]))


@router.put("/api/place")
def keep() -> PlaceResponse:
    svc = _own_home()
    return place.save(svc, parse_body(router, KeepRequest).id)


@router.delete("/api/place")
def remove() -> dict[str, Any]:
    return {"deleted": place.remove(_own_home())}
