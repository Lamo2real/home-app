"""The place pack (docs/PLACE.md): send it, keep it, read it, remove it; what is refused; and who can reach it. AWS is
moto. The house, the street and every picture here are made up."""

from __future__ import annotations

import io
import json
import logging
from typing import Any
from urllib.parse import parse_qs, urlparse

import pytest
from botocore.exceptions import ClientError
from PIL import Image

from home_api.consent import CONSENT_VERSION
from home_api.importer import limits
from home_api.importer import place as place_mod
from home_api.importer.webp import webp_size
from home_api.services import Services
from tests.conftest import IMPORT_BUCKET, TABLE, USER, FakeClock, call, event
from tests.helpers import header_jpeg, photo

SAM = {"sub": "aaaaaaaa-0000-4000-8000-000000000000"}
KIM = {"sub": "aaaaaaaa-0000-4000-8000-000000000001"}
HOUSEHOLD = {"sub": "dddddddd-0000-4000-8000-000000000000", "cognito:groups": "[household]"}
HOUSE = {"floors": 5, "windows": [{"at": [1.25, 2.5], "lit": True}], "paint": "#c9a26b"}
STREET = {"trees": [[3, 4, 9.5], [8, 1, 7]], "note": "Two made-up trees"}


@pytest.fixture(autouse=True)
def ticked(svc: Services) -> None:
    for who in (SAM, KIM):
        svc.consents.record(who["sub"], True, "signup", CONSENT_VERSION)


def webp(width: int = 64, height: int = 48, **options: Any) -> bytes:
    out = io.BytesIO()
    Image.linear_gradient("L").resize((width, height)).convert("RGB").save(out, format="WEBP", **options)
    return out.getvalue()


def pictures() -> dict[str, bytes]:
    return {"front.webp": webp(), "Ground.2048.JPG": header_jpeg(2048, 2048)}


def as_json(files: Any, **parts: Any) -> bytes:
    return json.dumps({"v": 1, "house": HOUSE, "street": STREET, "files": files, **parts}).encode()


def start(who: dict[str, str], data: bytes, files: dict[str, bytes]) -> tuple[int, dict[str, Any]]:
    body = {"dataBytes": len(data), "files": [{"name": n, "bytes": len(b)} for n, b in files.items()]}
    status, out, _ = call(event("POST", "/api/place/uploads", claims=who, body=body))
    return status, out


def key_of(url: str) -> str:
    return urlparse(url).path.lstrip("/")


def send(aws: dict[str, Any], out: dict[str, Any], data: bytes, files: dict[str, bytes]) -> None:
    """What the browser does with the links."""
    for url, body in [(out["dataUrl"], data), *((f["url"], files[f["name"]]) for f in out["files"])]:
        aws["s3"].put_object(Bucket=IMPORT_BUCKET, Key=key_of(url), Body=body)


def keep(who: dict[str, str], upload_id: str) -> tuple[int, dict[str, Any]]:
    status, out, _ = call(event("PUT", "/api/place", claims=who, body={"id": upload_id}))
    return status, out


def add(aws: dict[str, Any], who: dict[str, str] = USER, files: dict[str, bytes] | None = None, **parts: Any) -> Any:
    files = pictures() if files is None else files
    data = as_json(list(files), **parts)
    status, out = start(who, data, files)
    assert status == 201, out
    send(aws, out, data, files)
    status, kept = keep(who, out["id"])
    assert status == 200, kept
    return kept["place"]


def read(who: dict[str, str]) -> Any:
    status, out, _ = call(event("GET", "/api/place", claims=who))
    assert status == 200, out
    return out["place"]


def keys(aws: dict[str, Any], prefix: str = "") -> list[str]:
    return sorted(o["Key"] for o in aws["s3"].list_objects_v2(Bucket=IMPORT_BUCKET, Prefix=prefix).get("Contents", []))


def items(aws: dict[str, Any], home: str) -> set[str]:
    found = aws["ddb"].scan(TableName=TABLE)["Items"]
    return {i["sk"]["S"] for i in found if i["pk"]["S"] == f"HOME#{home}" and i["sk"]["S"].startswith("PLACE")}


# ---- adding, reading, removing -------------------------------------------------------------------------------
def test_add_read_and_remove(svc: Services, aws: dict[str, Any]) -> None:
    assert read(USER) is None
    files = pictures()
    place = add(aws)
    assert [(f["name"], f["widthPx"], f["heightPx"], f["bytes"]) for f in place["files"]] == [
        ("front.webp", 64, 48, len(files["front.webp"])),
        ("Ground.2048.JPG", 2048, 2048, len(files["Ground.2048.JPG"])),
    ]
    assert {k: v for k, v in read(USER).items() if k not in ("dataUrl", "files")} == {
        k: v for k, v in place.items() if k not in ("dataUrl", "files")
    }
    stored = aws["s3"].get_object(Bucket=IMPORT_BUCKET, Key=key_of(place["dataUrl"]))
    assert stored["ContentType"] == "application/json"
    data = stored["Body"].read()
    assert json.loads(data) == {"v": 1, "house": HOUSE, "street": STREET, "files": list(files)}
    assert place["dataBytes"] == len(data) and place["bytes"] == len(data) + sum(map(len, files.values()))
    for f, kind in zip(place["files"], ("image/webp", "image/jpeg"), strict=True):
        obj = aws["s3"].get_object(Bucket=IMPORT_BUCKET, Key=key_of(f["url"]))
        assert (obj["ContentType"], obj["Body"].read()) == (kind, files[f["name"]])
    # Nothing waits where it was sent, and no file is stored under a name the owner gave it.
    assert keys(aws, "gone/") == []
    assert len(keys(aws)) == 3 and not any("front" in k.lower() or "ground" in k.lower() for k in keys(aws))

    assert call(event("DELETE", "/api/place", claims=USER))[1] == {"deleted": 3}
    assert read(USER) is None and keys(aws) == []
    assert call(event("DELETE", "/api/place", claims=USER))[1] == {"deleted": 0}


def test_links_are_short_exact_and_never_kept_by_the_browser(svc: Services, aws: dict[str, Any]) -> None:
    data, files = as_json(["front.webp"]), {"front.webp": webp()}
    status, out = start(USER, data, files)
    assert status == 201
    for url, kind in ((out["dataUrl"], "application/json"), (out["files"][0]["url"], "image/webp")):
        query = parse_qs(urlparse(url).query)
        assert query["X-Amz-Expires"] == ["1800"]
        assert set(query["X-Amz-SignedHeaders"][0].split(";")) == {"content-length", "content-type", "host"}, kind
        assert key_of(url).startswith(f"gone/.place/{out['id']}/f_")
    send(aws, out, data, files)
    place = keep(USER, out["id"])[1]["place"]
    for url in (place["dataUrl"], place["files"][0]["url"]):
        query = parse_qs(urlparse(url).query)
        assert query["X-Amz-Expires"] == ["900"] and query["response-cache-control"] == ["no-store"]


def test_a_new_pack_replaces_the_old_one_and_every_stray(svc: Services, aws: dict[str, Any]) -> None:
    first = add(aws)
    svc.photos.put("place/l_00000000000000aa/f_00000000000000aa.jpg", b"half a copy from a save that died")
    second = add(aws, files={}, house=None)
    assert second["id"] != first["id"] and second["files"] == []
    assert keys(aws) == [key_of(second["dataUrl"])]
    assert read(USER)["id"] == second["id"]


def test_asking_again_after_a_lost_answer_gives_the_same_pack(svc: Services, aws: dict[str, Any]) -> None:
    data = as_json([])
    _, out = start(USER, data, {})
    send(aws, out, data, {})
    first = keep(USER, out["id"])[1]["place"]
    status, again = keep(USER, out["id"])
    assert (status, again["place"]["id"]) == (200, first["id"])
    assert len(keys(aws)) == 1


def test_a_change_on_another_device_wins_over_a_save_that_is_running(
    svc: Services, aws: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    mine = add(aws)
    data, files = as_json(["a.webp"]), {"a.webp": webp()}
    _, out = start(USER, data, files)
    send(aws, out, data, files)
    checked = place_mod.check_data

    def meanwhile(raw: bytes, names: Any) -> bytes:
        monkeypatch.setattr(place_mod, "check_data", checked)
        assert call(event("DELETE", "/api/place", claims=USER))[0] == 200
        return checked(raw, names)

    monkeypatch.setattr(place_mod, "check_data", meanwhile)
    status, body = keep(USER, out["id"])
    assert (status, body["error"]["code"]) == (409, "place_not_sent")  # Remove takes what was half sent too
    assert read(USER) is None and keys(aws) == [] and mine["id"]


@pytest.mark.parametrize("had_one", [False, True])
def test_two_saves_at_once_leave_one_whole_pack(
    svc: Services, aws: dict[str, Any], monkeypatch: pytest.MonkeyPatch, had_one: bool
) -> None:
    if had_one:
        add(aws)  # both saves then replace a pack instead of writing the first one
    sent = []
    for name in ("a.webp", "b.webp"):
        data, files = as_json([name]), {name: webp()}
        _, out = start(USER, data, files)
        send(aws, out, data, files)
        sent.append(out["id"])
    write = svc.for_home("default").imports.put_place
    monkeypatch.setattr(
        svc.for_home("default").imports, "put_place", lambda *a: (monkeypatch.undo(), other(), write(*a))[2]
    )

    def other() -> None:
        assert keep(USER, sent[1])[0] == 200

    status, body = keep(USER, sent[0])
    assert (status, body["error"]["code"]) == (409, "place_busy")
    place = read(USER)
    assert [f["name"] for f in place["files"]] == ["b.webp"]
    assert keys(aws, "place/") == sorted([key_of(place["dataUrl"]), key_of(place["files"][0]["url"])])
    assert keep(USER, sent[0])[0] == 200  # trying again works
    assert [f["name"] for f in read(USER)["files"]] == ["a.webp"] and len(keys(aws, "place/")) == 2


def test_remove_says_so_when_a_file_would_not_go(
    svc: Services, aws: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    add(aws)
    bucket = svc.for_home("default").photos
    monkeypatch.setattr(bucket._s3, "delete_objects", lambda **kw: {"Errors": [{"Key": "x", "Code": "InternalError"}]})
    status, body, _ = call(event("DELETE", "/api/place", claims=USER))
    assert (status, body["error"]["code"]) == (500, "place_not_removed")
    monkeypatch.undo()
    assert call(event("DELETE", "/api/place", claims=USER))[1] == {"deleted": 3}
    assert keys(aws) == []


# ---- what is refused -----------------------------------------------------------------------------------------
def nested(depth: int) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for _ in range(depth):
        out = {"a": out}
    return out


BAD_DATA: list[tuple[str, bytes]] = [
    ("not JSON", b"{"),
    ("not text", b"\xff\xfe\x00"),
    ("not an object", b"[]"),
    ("no version", b'{"house":{},"files":[]}'),
    ("another version", b'{"v":2,"house":{},"files":[]}'),
    ("a version that is not a number", b'{"v":true,"house":{},"files":[]}'),
    ("nothing in it", b'{"v":1,"files":[]}'),
    ("a house that is a list", b'{"v":1,"house":[],"files":[]}'),
    ("no list of pictures", b'{"v":1,"house":{}}'),
    ("a picture that was not sent", b'{"v":1,"house":{},"files":["a.jpg"]}'),
    ("NaN", b'{"v":1,"house":{"h":NaN},"files":[]}'),
    ("Infinity", b'{"v":1,"house":{"h":-Infinity},"files":[]}'),
    ("a number that overflows", b'{"v":1,"house":{"h":1e999},"files":[]}'),
    ("a number too big", b'{"v":1,"house":{"h":9007199254740993},"files":[]}'),
    ("a number of 5,000 digits", b'{"v":1,"house":{"h":' + b"9" * 5000 + b'},"files":[]}'),
    ("too deep", as_json([], house=nested(limits.PLACE_DEPTH))),
    ("far too deep", b'{"v":1,"house":{"h":' + b"[" * 100_000 + b"]" * 100_000 + b'},"files":[]}'),
    ("too many values", as_json([], house={"h": [0] * limits.PLACE_VALUES})),
    (
        "numbers that grow past the limit when written out",
        b'{"v":1,"house":{"h":[' + b"1e15," * 900_000 + b'1]},"files":[]}',
    ),
    ("a long text", as_json([], house={"h": "x" * (limits.PLACE_TEXT + 1)})),
    ("a long field name", as_json([], house={"x" * (limits.PLACE_FIELD + 1): 1})),
    ("a field name with a meaning of its own", b'{"v":1,"house":{"__proto__":{"a":1}},"files":[]}'),
    ("half a character", b'{"v":1,"house":{"h":"\\ud800"},"files":[]}'),
]


@pytest.mark.parametrize(("why", "data"), BAD_DATA, ids=[w for w, _ in BAD_DATA])
def test_bad_json_is_refused_and_nothing_is_kept(svc: Services, aws: dict[str, Any], why: str, data: bytes) -> None:
    status, out = start(USER, data, {})
    assert status == 201
    send(aws, out, data, {})
    status, body = keep(USER, out["id"])
    assert (status, body["error"]["code"]) == (400, "place_data"), body
    assert read(USER) is None and keys(aws, "place/") == []


def test_json_that_only_just_fits(svc: Services) -> None:
    # `depth` counts the lists and groups inside each other: the pack itself, the house, then `nested`.
    doc = {"v": 1, "house": {**nested(limits.PLACE_DEPTH - 2), "n": [2**53 - 1, -0.5, 1e-9, None, False]}, "files": []}
    # Unknown top fields are left out; numbers and texts come back exactly.
    kept = json.loads(place_mod.check_data(json.dumps({**doc, "address": "x"}).encode(), []))
    assert kept == doc
    assert json.loads(place_mod.check_data('{"v":1,"street":{"n":"Ö 🌳"},"files":[]}'.encode(), []))["street"] == {
        "n": "Ö 🌳"
    }


def test_a_refused_pack_leaves_the_old_one_alone(svc: Services, aws: dict[str, Any]) -> None:
    good = add(aws)
    before = keys(aws)
    for files in ({"a.jpg": webp()}, {"a.webp": header_jpeg(64, 48)}):
        data = as_json(list(files))
        _, out = start(USER, data, files)
        send(aws, out, data, files)
        status, body = keep(USER, out["id"])
        assert (status, body["error"]["code"]) == (400, "place_picture"), body
        assert next(iter(files)) in body["error"]["message"]
    assert read(USER)["id"] == good["id"] and keys(aws, "place/") == before


ICC = b"\xff\xe2" + (2 + 12 + 6).to_bytes(2, "big") + b"ICC_PROFILE\x00" + b"\x01\x01abcd"
ADOBE = b"\xff\xee" + (2 + 12).to_bytes(2, "big") + b"Adobe\x00\x64\x00\x00\x00\x00\x01"
OTHER_APP2 = b"\xff\xe2" + (2 + 12).to_bytes(2, "big") + b"MPF\x00 the spot"


def after_soi(jpeg: bytes, segment: bytes) -> bytes:
    return jpeg[:2] + segment + jpeg[2:]


def exif() -> bytes:
    tags = Image.Exif()
    tags[0x0110] = "Made-up camera"
    return tags.tobytes()


@pytest.mark.parametrize(
    ("why", "data", "ending", "size"),
    [
        ("a plain photo", photo(640, 480), "jpg", (640, 480)),
        ("one with its colour profile", after_soi(header_jpeg(640, 480), ICC + ADOBE), "jpg", (640, 480)),
        ("one that says where it was taken", photo(640, 480, exif=True), "jpg", None),
        ("one with another block of its own", after_soi(header_jpeg(640, 480), OTHER_APP2), "jpg", None),
        ("too long", header_jpeg(limits.PLACE_PICTURE_SIDE + 1, 10), "jpg", None),
        ("too many pixels", header_jpeg(8000, 8000), "jpg", None),
        ("a lossy WebP", webp(), "webp", (64, 48)),
        ("a lossless WebP", webp(300, 7, lossless=True), "webp", (300, 7)),
        ("a WebP with its colour profile", webp(icc_profile=b"abcd"), "webp", (64, 48)),
        ("a WebP that says where it was taken", webp(exif=exif()), "webp", None),
        ("a WebP with XMP", webp(xmp=b"<x/>"), "webp", None),
        ("a WebP that moves", webp(save_all=True, append_images=[Image.new("RGB", (64, 48))]), "webp", None),
        ("a WebP cut short", webp()[:25], "webp", None),
        ("a page", b"<!doctype html><script>alert(1)</script>", "webp", None),
    ],
)
def test_which_pictures_are_kept(why: str, data: bytes, ending: str, size: tuple[int, int] | None) -> None:
    assert place_mod.picture_size(data[:65536], ending) == size, why


def test_webp_size_of_a_large_canvas() -> None:
    assert webp_size(webp(1500, 900, icc_profile=b"abcd")) == (1500, 900)


NAMES = ["../a.jpg", "a/b.jpg", "a\\b.jpg", ".hidden.jpg", "a.png", "a.jpg.exe", "a", "", "a b.jpg", "å.jpg", "a.jpg\n"]


@pytest.mark.parametrize(
    "body",
    [
        *({"dataBytes": 10, "files": [{"name": n, "bytes": 10}]} for n in [*NAMES, "x" * 90 + ".jpg"]),
        {"files": []},
        {"dataBytes": 0, "files": []},
        {"dataBytes": limits.PLACE_DATA_BYTES + 1, "files": []},
        {"dataBytes": 10.5, "files": []},
        {"dataBytes": 10, "files": [{"name": "a.jpg", "bytes": limits.PLACE_PICTURE_BYTES + 1}]},
        {"dataBytes": 10, "files": [{"name": "a.jpg", "bytes": "10"}]},
        {"dataBytes": 10, "files": [{"name": "a.jpg", "bytes": 1}, {"name": "A.JPG", "bytes": 1}]},
        {"dataBytes": 10, "files": [{"name": f"{i}.jpg", "bytes": 1} for i in range(limits.PLACE_PICTURES + 1)]},
    ],
)
def test_what_can_not_be_sent(svc: Services, aws: dict[str, Any], body: dict[str, Any]) -> None:
    status, out, _ = call(event("POST", "/api/place/uploads", claims=USER, body=body))
    assert (status, out["error"]["code"]) == (400, "invalid_request")
    assert items(aws, "default") == set()


def test_forty_megabytes_in_all(svc: Services) -> None:
    ten = limits.PLACE_PICTURE_BYTES
    files = [{"name": f"{i}.webp", "bytes": ten} for i in range(4)]
    status, out, _ = call(event("POST", "/api/place/uploads", claims=USER, body={"dataBytes": 1, "files": files}))
    assert (status, out["error"]["code"]) == (400, "place_too_big")
    files[0]["bytes"] = ten - 1
    assert call(event("POST", "/api/place/uploads", claims=USER, body={"dataBytes": 1, "files": files}))[0] == 201


def test_a_file_that_did_not_arrive_or_is_another_size(svc: Services, aws: dict[str, Any]) -> None:
    data, files = as_json(["a.webp"]), {"a.webp": webp()}
    _, out = start(USER, data, files)
    assert keep(USER, out["id"])[1]["error"]["code"] == "place_not_sent"
    aws["s3"].put_object(Bucket=IMPORT_BUCKET, Key=key_of(out["dataUrl"]), Body=data)
    assert keep(USER, out["id"])[1]["error"]["code"] == "place_not_sent"
    aws["s3"].put_object(Bucket=IMPORT_BUCKET, Key=key_of(out["files"][0]["url"]), Body=files["a.webp"] + b"more")
    assert keep(USER, out["id"])[1]["error"]["code"] == "place_not_sent"
    send(aws, out, data, files)
    assert keep(USER, out["id"])[0] == 200


@pytest.fixture
def real_s3(svc: Services, monkeypatch: pytest.MonkeyPatch) -> Any:
    """S3 as the API's role sees it: a missing file is 403, not 404, because the role may list by folder only."""
    client = svc.photos._s3

    def strict(name: str, code: str) -> None:
        ask = getattr(client, name)

        def answer(**kw: Any) -> Any:
            try:
                return ask(**kw)
            except ClientError as exc:
                if exc.response["Error"]["Code"] not in ("404", "NoSuchKey"):
                    raise
                raise ClientError({"Error": {"Code": code, "Message": "Forbidden"}}, name) from exc

        monkeypatch.setattr(client, name, answer)

    strict("head_object", "403")
    strict("get_object", "AccessDenied")
    strict("copy_object", "AccessDenied")
    return client


def test_a_missing_file_is_said_plainly_though_s3_says_403(svc: Services, aws: dict[str, Any], real_s3: Any) -> None:
    data, files = as_json(["a.webp"]), {"a.webp": webp()}
    _, out = start(USER, data, files)
    data_key, picture_key = key_of(out["dataUrl"]), key_of(out["files"][0]["url"])
    for arrived in ({}, {data_key: data}):
        for key, body in arrived.items():
            aws["s3"].put_object(Bucket=IMPORT_BUCKET, Key=key, Body=body)
        status, body = keep(USER, out["id"])
        assert (status, body["error"]["code"]) == (409, "place_not_sent")
    aws["s3"].put_object(Bucket=IMPORT_BUCKET, Key=picture_key, Body=files["a.webp"])
    assert keep(USER, out["id"])[0] == 200


@pytest.mark.parametrize("step", ["check_data", "picture_size"])
def test_files_removed_while_they_are_checked(
    svc: Services, aws: dict[str, Any], real_s3: Any, monkeypatch: pytest.MonkeyPatch, step: str
) -> None:
    data, files = as_json(["a.webp"]), {"a.webp": webp()}
    _, out = start(USER, data, files)
    send(aws, out, data, files)
    check = getattr(place_mod, step)

    def meanwhile(*args: Any) -> Any:
        for key in keys(aws, "gone/"):
            aws["s3"].delete_object(Bucket=IMPORT_BUCKET, Key=key)
        return check(*args)

    monkeypatch.setattr(place_mod, step, meanwhile)
    status, body = keep(USER, out["id"])
    assert (status, body["error"]["code"]) == (409, "place_not_sent")
    assert keys(aws) == [] and read(USER) is None


def test_a_real_refusal_by_s3_is_not_called_a_missing_file(
    svc: Services, aws: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    data = as_json([])
    _, out = start(USER, data, {})
    send(aws, out, data, {})

    def refuse(**kw: Any) -> Any:
        raise ClientError({"Error": {"Code": "AccessDenied", "Message": "Forbidden"}}, "GetObject")

    monkeypatch.setattr(svc.photos._s3, "get_object", refuse)
    status, body = keep(USER, out["id"])
    assert (status, body["error"]["code"]) == (500, "internal_error")


def test_an_upload_is_good_for_a_day_and_only_so_many_start(svc: Services, clock: FakeClock) -> None:
    status, out = start(USER, as_json([]), {})
    clock.advance(limits.PLACE_UPLOAD_TTL_SECONDS)
    assert keep(USER, out["id"])[1]["error"]["code"] == "no_place_upload"
    for _ in range(limits.PLACE_UPLOADS_PER_DAY):
        assert start(USER, as_json([]), {})[0] == 201
    assert start(USER, as_json([]), {})[1]["error"]["code"] == "place_daily_limit"
    assert start(SAM, as_json([]), {})[0] == 201  # each home counts its own
    clock.advance(24 * 3600)
    assert start(USER, as_json([]), {})[0] == 201
    assert status == 201


@pytest.mark.parametrize("bad", ["", "u_1", "l_0000000000000000", "../x", 5, None])
def test_a_made_up_upload_id(svc: Services, bad: Any) -> None:
    status, out, _ = call(event("PUT", "/api/place", claims=USER, body={"id": bad}))
    assert (status, out["error"]["code"]) == (400, "invalid_request")
    assert keep(USER, "u_0000000000000000")[0] == 404


# ---- who can reach it ----------------------------------------------------------------------------------------
EVERY_ROUTE = [
    ("GET", "/api/place", None),
    ("POST", "/api/place/uploads", {"dataBytes": 10, "files": []}),
    ("PUT", "/api/place", {"id": "u_0000000000000000"}),
    ("DELETE", "/api/place", None),
]


@pytest.mark.parametrize(("method", "path", "body"), EVERY_ROUTE)
def test_nobody_but_the_owner_of_the_home(
    svc: Services, aws: dict[str, Any], method: str, path: str, body: Any
) -> None:
    add(aws)
    before = keys(aws)
    unticked = {"sub": "eeeeeeee-0000-4000-8000-000000000000"}
    svc.accounts.block(KIM["sub"])
    for claims, expected in [
        (None, (401, "unauthorized")),
        (HOUSEHOLD, (403, "not_owner")),  # they share the first home and still don't get this
        (unticked, (403, "consent_required")),
        (KIM, (401, "account_off")),
    ]:
        status, out, _ = call(event(method, path, claims=claims, body=body))
        assert (status, out["error"]["code"]) == expected, claims
    assert keys(aws) == before


def test_each_home_has_its_own_and_none_reaches_another(svc: Services, aws: dict[str, Any]) -> None:
    ours, sams = add(aws, USER, house={"of": "owner"}), add(aws, SAM, house={"of": "sam"})
    assert read(KIM) is None
    assert read(USER)["id"] == ours["id"] and read(SAM)["id"] == sams["id"]
    assert key_of(ours["dataUrl"]).startswith(f"place/{ours['id']}/")
    assert key_of(sams["dataUrl"]).startswith(f"place/.u/{SAM['sub']}/{sams['id']}/")
    # Another home's upload can't be kept, even by someone who knows its id.
    data = as_json([])
    _, out = start(SAM, data, {})
    send(aws, out, data, {})
    for who in (USER, KIM):
        assert keep(who, out["id"])[1]["error"]["code"] == "no_place_upload"
    # The first home's files sit above everybody's in the bucket: replacing or removing them must not reach further.
    theirs = [k for k in keys(aws) if "/.u/" in k]
    assert len(theirs) == 4
    add(aws, USER)
    assert [k for k in keys(aws) if "/.u/" in k] == theirs
    assert call(event("DELETE", "/api/place", claims=USER))[1] == {"deleted": 3}
    assert call(event("DELETE", "/api/place", claims=KIM))[1] == {"deleted": 0}
    assert keys(aws) == theirs and read(SAM)["id"] == sams["id"]


def test_someone_deleted_while_they_add_a_pack_leaves_nothing(
    svc: Services, aws: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    from home_api import people

    data, files = as_json(["a.webp"]), {"a.webp": webp()}
    _, out = start(SAM, data, files)
    send(aws, out, data, files)
    theirs = svc.for_home(SAM["sub"]).imports
    write = theirs.put_place

    def after_the_purge(doc: Any, rev: int) -> bool:
        svc.accounts.block(SAM["sub"])
        people.purge(svc, SAM["sub"])
        return write(doc, rev)

    monkeypatch.setattr(theirs, "put_place", after_the_purge)
    status, body = keep(SAM, out["id"])
    assert (status, body["error"]["code"]) == (401, "account_off")
    assert keys(aws) == [] and items(aws, SAM["sub"]) == set()


def test_nothing_about_the_place_is_logged(
    svc: Services, aws: dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO)
    add(aws, files={"Secret-front.webp": webp()}, house={"note": "Hidden Lane 5"})
    bad = as_json(["Secret-front.webp"], house={"note": "Hidden Lane 5"})
    _, out = start(USER, bad, {"Secret-front.webp": header_jpeg(9, 9)})
    send(aws, out, bad, {"Secret-front.webp": header_jpeg(9, 9)})
    assert keep(USER, out["id"])[0] == 400
    call(event("DELETE", "/api/place", claims=USER))
    text = " ".join(json.dumps(r.__dict__, default=str) for r in caplog.records)
    assert "place kept" in text and "place removed" in text
    assert not any(word in text for word in ("Secret", "Hidden", "X-Amz", "f_"))
