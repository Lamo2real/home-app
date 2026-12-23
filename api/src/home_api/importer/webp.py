"""Just enough WebP reading to get the pixel size (docs/PLACE.md "Pictures"), as jpeg.py does for a JPEG."""

from __future__ import annotations

_EXIF_XMP_OR_MOVING = 0x08 | 0x04 | 0x02  # the flags of an extended (`VP8X`) file


def webp_size(data: bytes) -> tuple[int, int] | None:
    """(width, height) from the first chunk, or None when `data` is not a still WebP. One that says it carries EXIF
    or XMP, or moves, counts as not readable: Lumen's own page takes those out before it sends a picture."""
    if len(data) < 30 or data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        return None
    kind, body = data[12:16], data[20:30]
    if kind == b"VP8X" and not body[0] & _EXIF_XMP_OR_MOVING:
        return int.from_bytes(body[4:7], "little") + 1, int.from_bytes(body[7:10], "little") + 1
    if kind == b"VP8 " and body[3:6] == b"\x9d\x01\x2a":
        width, height = (int.from_bytes(body[i : i + 2], "little") & 0x3FFF for i in (6, 8))
        return (width, height) if width and height else None
    if kind == b"VP8L" and body[0] == 0x2F:
        bits = int.from_bytes(body[1:5], "little")
        return (bits & 0x3FFF) + 1, (bits >> 14 & 0x3FFF) + 1
    return None
