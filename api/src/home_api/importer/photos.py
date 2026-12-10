"""The private import bucket (docs/LAYOUT-IMPORT.md "Bucket").

Keys:
- `scans/<scanId>/plan/<photoId>.jpg`   uploaded floor plans
- `scans/<scanId>/photo/<photoId>.jpg`  room photos, deleted as soon as their room read finishes
- `underlay/plan.jpg`                   the kept plan underlay (outside `scans/`, so the 30-day rule skips it)

The browser never gets AWS credentials: it gets presigned URLs, each for one key, one content type and one
exact size, valid for a few minutes.
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Literal

from botocore.exceptions import ClientError

from home_api.importer import limits

if TYPE_CHECKING:
    from mypy_boto3_s3 import S3Client

Kind = Literal["plan", "photo"]
JPEG = "image/jpeg"
UNDERLAY_KEY = "underlay/plan.jpg"
ID_PATTERN = re.compile(r"^[a-z]_[0-9a-f]{16}$")


def key(scan_id: str, kind: Kind, photo_id: str) -> str:
    return f"scans/{scan_id}/{kind}/{photo_id}.jpg"


class PhotoBucket:
    def __init__(self, client: S3Client, bucket: str) -> None:
        self._s3 = client
        self.bucket = bucket

    def upload_url(self, object_key: str, size: int) -> str:
        # ContentType and ContentLength become signed headers: S3 refuses any other type or size.
        return self._s3.generate_presigned_url(
            "put_object",
            Params={"Bucket": self.bucket, "Key": object_key, "ContentType": JPEG, "ContentLength": size},
            ExpiresIn=limits.UPLOAD_URL_SECONDS,
            HttpMethod="PUT",
        )

    def view_url(self, object_key: str) -> str:
        return self._s3.generate_presigned_url(
            "get_object",
            Params={"Bucket": self.bucket, "Key": object_key},
            ExpiresIn=limits.UNDERLAY_URL_SECONDS,
        )

    def size(self, object_key: str) -> int | None:
        """Bytes of the object, or None when it is not there."""
        try:
            head = self._s3.head_object(Bucket=self.bucket, Key=object_key)
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
                return None
            raise
        return int(head.get("ContentLength", 0))

    def read(self, object_key: str, max_bytes: int = limits.MAX_UPLOAD_BYTES) -> bytes | None:
        """The object's bytes; None when missing or larger than `max_bytes`."""
        try:
            obj = self._s3.get_object(Bucket=self.bucket, Key=object_key)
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
            obj = self._s3.get_object(Bucket=self.bucket, Key=object_key, Range=f"bytes=0-{count - 1}")
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound", "InvalidRange"):
                return None
            raise
        return obj["Body"].read()

    def copy(self, source_key: str, dest_key: str) -> None:
        self._s3.copy_object(
            Bucket=self.bucket,
            Key=dest_key,
            CopySource={"Bucket": self.bucket, "Key": source_key},
            ContentType=JPEG,
            MetadataDirective="REPLACE",
        )

    def delete(self, keys: list[str]) -> int:
        deleted = 0
        for start in range(0, len(keys), 1000):
            chunk = keys[start : start + 1000]
            if not chunk:
                continue
            self._s3.delete_objects(Bucket=self.bucket, Delete={"Objects": [{"Key": k} for k in chunk], "Quiet": True})
            deleted += len(chunk)
        return deleted

    def list_keys(self, prefix: str) -> list[str]:
        keys: list[str] = []
        token: str | None = None
        while True:
            page = (
                self._s3.list_objects_v2(Bucket=self.bucket, Prefix=prefix, ContinuationToken=token)
                if token
                else self._s3.list_objects_v2(Bucket=self.bucket, Prefix=prefix)
            )
            keys.extend(obj["Key"] for obj in page.get("Contents", []))
            if not page.get("IsTruncated"):
                return keys
            token = page.get("NextContinuationToken")
