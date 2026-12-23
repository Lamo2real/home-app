"""The private import bucket (docs/LAYOUT-IMPORT.md "Bucket", docs/ROOM-PHOTOS.md "Storage").

Keys:
- `scans/<scanId>/plan/<photoId>.jpg`   uploaded floor plans (30-day rule)
- `scans/<scanId>/photo/<photoId>.jpg`  new room photos, before they are kept (30-day rule; a read through the old
                                        scan route deletes its photos when it is done)
- `underlay/plan.jpg`                   the kept plan underlay (outside `scans/`, so the 30-day rule skips it)
- `rooms/<roomId>/<fileId>.jpg`         a kept room photo, the bytes as uploaded; never expires
- `rooms/<roomId>/<fileId>.t.jpg`       its 384 px thumbnail
- `gone/<roomId>/...`                   the photos of a room taken out of the layout (1-day rule, `gone-1-day`)
- `windows/<windowId>/<fileId>.jpg`     a window view (docs/WINDOW-VIEWS.md "Storage"), the bytes as uploaded;
                                        never expires; `<fileId>.t.jpg` its thumbnail
- `gone/.windows/<windowId>/...`        the views of a window taken out of the layout (the same 1-day rule)
- `place/<packId>/<fileId>.<json|jpg|webp>`  the home's place pack (docs/PLACE.md "Storage"); never expires
- `gone/.place/<uploadId>/<fileId>...`  a place pack being sent, before it is checked and kept (the same 1-day rule)

The browser never gets AWS credentials: it gets presigned URLs, each for one key, one content type and one
exact size, valid for a few minutes.
"""

from __future__ import annotations

import re
import secrets
from typing import TYPE_CHECKING, Literal

from botocore.exceptions import ClientError

from home_api.homes import DEFAULT_HOME, Scope
from home_api.importer import limits

if TYPE_CHECKING:
    from mypy_boto3_s3 import S3Client

Kind = Literal["plan", "photo"]
JPEG = "image/jpeg"
CONTENT_TYPES = {"jpg": JPEG, "webp": "image/webp", "json": "application/json"}
UNDERLAY_KEY = "underlay/plan.jpg"
ID_PATTERN = re.compile(r"^[a-z]_[0-9a-f]{16}$")
Place = Literal["rooms", "gone"]
# Every place pack of one home, to list. The `l_` matters: for the first home a bare `place/` would also match
# `place/.u/<another home>/...`, and removing by that list would remove everybody's.
PLACE_PREFIX = "place/l_"
PLACE_UPLOAD_PREFIX = "gone/.place/u_"


def new_id(prefix: str) -> str:
    """A fresh id matching ID_PATTERN: `s_` a scan, `p_` an upload, `j_` a job, `k_` a kept photo's slot, `l_` a
    place pack, `u_` a place pack being sent, `f_` one of its files."""
    return f"{prefix}_{secrets.token_hex(8)}"


def key(scan_id: str, kind: Kind, photo_id: str) -> str:
    return f"scans/{scan_id}/{kind}/{photo_id}.jpg"


def room_key(room_id: str, file_id: str, place: Place = "rooms") -> str:
    return f"{place}/{room_id}/{file_id}.jpg"


def thumb_key(room_id: str, file_id: str, place: Place = "rooms") -> str:
    return f"{place}/{room_id}/{file_id}.t.jpg"


def window_key(window_id: str, file_id: str, gone: bool = False, thumb: bool = False) -> str:
    # Gone views sit under `gone/.windows/`: a room id never has a dot, so a room's `gone/<roomId>/` never holds them.
    return f"{'gone/.' if gone else ''}windows/{window_id}/{file_id}{'.t' if thumb else ''}.jpg"


def place_key(pack_id: str, file: str) -> str:
    """A file of a kept place pack; `file` is `<fileId>.<ext>`."""
    return f"place/{pack_id}/{file}"


def place_upload_key(upload_id: str, file: str) -> str:
    """A file of a place pack being sent."""
    return f"gone/.place/{upload_id}/{file}"


def content_type(object_key: str) -> str:
    """The one content type a file is written with, by its ending."""
    return CONTENT_TYPES[object_key.rsplit(".", 1)[1]]


class PhotoBucket:
    """One home's files. Callers name keys as above; a person's sit under `.u/<home>/` inside the same top folder
    (so the bucket's rules still apply), where no room or window id of the default home can reach: ids have no
    dot."""

    def __init__(self, client: S3Client, bucket: str, home: str | None = None) -> None:
        self._s3 = client
        self.bucket = bucket
        self._scope = Scope(home)

    def for_home(self, home: str) -> PhotoBucket:
        return PhotoBucket(self._s3, self.bucket, home)

    def _at(self, object_key: str) -> str:
        if self._scope.home == DEFAULT_HOME:
            return object_key
        top, rest = object_key.split("/", 1)
        return f"{top}/.u/{self._scope.home}/{rest}"

    def upload_url(self, object_key: str, size: int, seconds: int = limits.UPLOAD_URL_SECONDS) -> str:
        # ContentType and ContentLength become signed headers: S3 refuses any other type or size.
        return self._s3.generate_presigned_url(
            "put_object",
            Params={
                "Bucket": self.bucket,
                "Key": self._at(object_key),
                "ContentType": content_type(object_key),
                "ContentLength": size,
            },
            ExpiresIn=seconds,
            HttpMethod="PUT",
        )

    def view_url(self, object_key: str, *, no_store: bool = False) -> str:
        """A link to read one file. `no_store`: the browser's own cache keeps no copy (docs/PLACE.md "On the
        device")."""
        params = {"Bucket": self.bucket, "Key": self._at(object_key)}
        if no_store:
            params["ResponseCacheControl"] = "no-store"
        return self._s3.generate_presigned_url("get_object", Params=params, ExpiresIn=limits.VIEW_URL_SECONDS)

    def size(self, object_key: str) -> int | None:
        """Bytes of the object, or None when it is not there."""
        try:
            head = self._s3.head_object(Bucket=self.bucket, Key=self._at(object_key))
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
                return None
            raise
        return int(head.get("ContentLength", 0))

    def read(self, object_key: str, max_bytes: int = limits.MAX_UPLOAD_BYTES) -> bytes | None:
        """The object's bytes; None when missing or larger than `max_bytes`."""
        try:
            obj = self._s3.get_object(Bucket=self.bucket, Key=self._at(object_key))
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
                return None
            raise
        if int(obj.get("ContentLength", 0)) > max_bytes:
            obj["Body"].close()
            return None
        return obj["Body"].read(max_bytes + 1)[: max_bytes + 1]

    def head_bytes(self, object_key: str, count: int = 65536) -> bytes | None:
        try:
            obj = self._s3.get_object(Bucket=self.bucket, Key=self._at(object_key), Range=f"bytes=0-{count - 1}")
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound", "InvalidRange"):
                return None
            raise
        return obj["Body"].read()

    def copy(self, source_key: str, dest_key: str) -> None:
        self._s3.copy_object(
            Bucket=self.bucket,
            Key=self._at(dest_key),
            CopySource={"Bucket": self.bucket, "Key": self._at(source_key)},
            ContentType=content_type(dest_key),
            MetadataDirective="REPLACE",
        )

    def put(self, object_key: str, data: bytes) -> None:
        self._s3.put_object(
            Bucket=self.bucket, Key=self._at(object_key), Body=data, ContentType=content_type(object_key)
        )

    def move(self, source_key: str, dest_key: str) -> bool:
        """Copy, then delete the source. False when the source is not there (nothing done)."""
        try:
            self.copy(source_key, dest_key)
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
                return False
            raise
        self.delete([source_key])
        return True

    def delete(self, keys: list[str]) -> int:
        """How many went. S3 answers 200 even when it could not delete some, and names those in the answer."""
        deleted = 0
        for start in range(0, len(keys), 1000):
            chunk = keys[start : start + 1000]
            if not chunk:
                continue
            answer = self._s3.delete_objects(
                Bucket=self.bucket, Delete={"Objects": [{"Key": self._at(k)} for k in chunk], "Quiet": True}
            )
            deleted += len(chunk) - len(answer.get("Errors", []))
        return deleted

    def list_keys(self, prefix: str) -> list[str]:
        return list(self.list_sizes(prefix))

    def list_sizes(self, prefix: str) -> dict[str, int]:
        """The bytes of every object under `prefix`, by key. The sure way to know a file is there: the API's role may
        list by folder only, so S3 answers a read of a missing file with 403, as it would for one it may not read."""
        at = self._at(prefix)
        pages = self._s3.get_paginator("list_objects_v2").paginate(Bucket=self.bucket, Prefix=at)
        return {prefix + obj["Key"][len(at) :]: obj["Size"] for page in pages for obj in page.get("Contents", [])}
