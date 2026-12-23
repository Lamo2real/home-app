"""Just enough JPEG reading to get the pixel size (and to refuse anything that is not a JPEG)."""

from __future__ import annotations

# Start-of-frame markers that carry the image size (not DHT 0xC4, JPG 0xC8 or DAC 0xCC).
_SOF = {0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF}


def jpeg_size(data: bytes) -> tuple[int, int] | None:
    """(width, height) from the first start-of-frame segment, or None when `data` is not a readable JPEG."""
    if len(data) < 4 or data[0] != 0xFF or data[1] != 0xD8:
        return None
    i = 2
    n = len(data)
    while i + 4 <= n:
        if data[i] != 0xFF:
            return None
        marker = data[i + 1]
        if marker == 0xFF:  # fill byte
            i += 1
            continue
        if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:  # no length
            i += 2
            continue
        length = int.from_bytes(data[i + 2 : i + 4], "big")
        if length < 2:
            return None
        if marker in _SOF:
            if i + 9 > n:
                return None
            height = int.from_bytes(data[i + 5 : i + 7], "big")
            width = int.from_bytes(data[i + 7 : i + 9], "big")
            return (width, height) if width > 0 and height > 0 else None
        if marker == 0xDA:  # start of scan before any frame header
            return None
        i += 2 + length
    return None


def has_metadata(data: bytes, *, colour_ok: bool = False) -> bool:
    """True when a JPEG carries any APP1..APP15 segment (EXIF, GPS, XMP, ICC) or a comment before its image data.

    Lumen's pages strip all of these when they re-encode a photo, so a file that has one did not come from them.
    `colour_ok`: the two segments that say how to read the colours (an ICC profile, Adobe's transform) may stay, for
    pictures that are kept as they are (docs/PLACE.md "Pictures")."""
    i = 2
    while i + 4 <= len(data) and data[i] == 0xFF:
        marker = data[i + 1]
        if marker == 0xFF:
            i += 1
            continue
        if marker in (0xDA, 0xD9):
            return False
        body = data[i + 4 : i + 16]
        colour = (marker == 0xE2 and body == b"ICC_PROFILE\0") or (marker == 0xEE and body[:5] == b"Adobe")
        if (0xE1 <= marker <= 0xEF or marker == 0xFE) and not (colour_ok and colour):
            return True
        if 0xD0 <= marker <= 0xD7 or marker == 0x01:
            i += 2
            continue
        i += 2 + int.from_bytes(data[i + 2 : i + 4], "big")
    return False
