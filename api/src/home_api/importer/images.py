"""Pictures for a room read, and thumbnails of kept photos (docs/ROOM-PHOTOS.md "Images for the read").

- `fit_for_read`: the pictures of one request (one pass of a read, at most IMAGES_PER_CALL). Up to READ_BIG_COUNT
  photos within READ_BYTES_BUDGET go to Claude exactly as uploaded (at most 2048 px, no metadata). Otherwise every
  photo is re-encoded smaller, stepping down READ_STEPS until all of them together fit the budget. With more than
  READ_BIG_COUNT images in one request Claude refuses any image over 2000 x 2000 px; every step is at most 1600 px,
  so a big read is always inside that rule.
- `thumbnail`: the 384 px picture the room photos page shows.

Output never carries EXIF, ICC or any other metadata (Pillow writes only what it is given). Only sizes and counts
are ever logged, never picture contents.
"""

from __future__ import annotations

import io
from collections.abc import Sequence

from PIL import Image

from home_api.importer import limits
from home_api.log import logger

# Kept photos are at most 2048 x 2048. Anything far bigger is refused by Pillow itself (twice this) before it is
# decoded; `_open` refuses anything over 2048 px on a side.
Image.MAX_IMAGE_PIXELS = limits.MAX_PHOTO_SIDE * limits.MAX_PHOTO_SIDE + 1


class BadImage(Exception):
    """A picture Pillow cannot open as a JPEG of at most 2048 px."""


def _open(data: bytes, want: tuple[int, int] | None = None) -> Image.Image:
    try:
        img = Image.open(io.BytesIO(data))
        if img.format != "JPEG" or max(img.size) > limits.MAX_PHOTO_SIDE:
            raise BadImage
        if want is not None:
            img.draft("RGB", want)  # decode at a smaller scale when that still covers `want` (fast)
        img.load()
    except BadImage:
        raise
    except (OSError, ValueError, Image.DecompressionBombError, SyntaxError) as exc:
        raise BadImage from exc
    return img


def _save(img: Image.Image, quality: int) -> bytes:
    out = io.BytesIO()
    img.save(out, format="JPEG", quality=quality, optimize=True)
    return out.getvalue()


def _fit(width: int, height: int, edge: int) -> tuple[int, int]:
    """The size with the long side at most `edge`, never bigger than it was."""
    long_side = max(width, height)
    if long_side <= edge:
        return width, height
    k = edge / long_side
    return max(1, round(width * k)), max(1, round(height * k))


def shrink(data: bytes, edge: int, quality: int) -> bytes:
    """One picture with its long side at most `edge` (never made bigger), re-encoded at `quality`."""
    img = _open(data, (edge, edge))
    rgb = img.convert("RGB")
    target = _fit(*rgb.size, edge)
    if target != rgb.size:
        rgb = rgb.resize(target, Image.Resampling.LANCZOS)
    return _save(rgb, quality)


def fit_for_read(images: Sequence[bytes]) -> list[bytes]:
    """The pictures to send to Claude in one request. BadImage when one of them cannot be opened."""
    if len(images) <= limits.READ_BIG_COUNT and sum(len(i) for i in images) <= limits.READ_BYTES_BUDGET:
        return list(images)  # as uploaded (the worker's jpeg_size check already ran on each)
    out: list[bytes] = []
    for edge, quality in limits.READ_STEPS:
        out = [shrink(data, edge, quality) for data in images]
        if sum(len(o) for o in out) <= limits.READ_BYTES_BUDGET:
            return out
    # Cannot happen with IMAGES_PER_CALL photos (about 120 KB each at 1000 px: 12 MB); send the smallest step anyway.
    logger.warning("room read over its byte budget", extra={"photos": len(out), "bytes": sum(len(o) for o in out)})
    return out


def thumbnail(jpeg: bytes) -> bytes:
    """A small copy for the photo grid: long side THUMB_EDGE px, JPEG quality THUMB_QUALITY, no metadata."""
    edge = limits.THUMB_EDGE
    img = _open(jpeg, (edge, edge)).convert("RGB")
    img.thumbnail((edge, edge), Image.Resampling.LANCZOS)
    return _save(img, limits.THUMB_QUALITY)
