"""Pictures for a room read and thumbnails (docs/ROOM-PHOTOS.md "Images for the read"). Every image here is
generated: a gradient, noise and a few shapes, nothing from a real home."""

from __future__ import annotations

import io

import pytest
from PIL import Image, ImageDraw

from home_api.importer import images, limits
from home_api.importer.jpeg import has_metadata, jpeg_size


def photo(width: int = 2048, height: int = 1536, seed: int = 0, quality: int = 92, exif: bool = False) -> bytes:
    """A made-up "photo": a gradient with noise and coloured boxes, so it compresses about like a real one."""
    base = Image.linear_gradient("L").resize((width, height)).convert("RGB")
    noise = Image.effect_noise((width, height), 40 + seed % 7).convert("RGB")
    img = Image.blend(base, noise, 0.35)
    draw = ImageDraw.Draw(img)
    for k in range(12):
        x, y = (k * 137 + seed * 31) % width, (k * 89 + seed * 7) % height
        draw.rectangle([x, y, x + width // 16, y + height // 18], fill=((k * 20) % 255, 90, 200 - k * 10))
    out = io.BytesIO()
    if exif:
        tags = Image.Exif()
        tags[0x0110] = "Made-up camera"  # Model
        img.save(out, format="JPEG", quality=quality, exif=tags.tobytes())
    else:
        img.save(out, format="JPEG", quality=quality)
    return out.getvalue()


def dims(data: bytes) -> tuple[int, int]:
    size = jpeg_size(data)
    assert size is not None
    return size


def test_up_to_twenty_photos_within_the_budget_go_as_uploaded() -> None:
    pictures = [photo(800, 600, seed=i) for i in range(limits.READ_BIG_COUNT)]
    assert images.fit_for_read(pictures) == pictures  # the same bytes, untouched


def test_more_than_twenty_photos_end_at_1600_px_or_less() -> None:
    pictures = [photo(seed=i % 4) for i in range(limits.READ_BIG_COUNT + 1)]
    out = images.fit_for_read(pictures)
    assert len(out) == 21
    for data in out:
        w, h = dims(data)
        assert max(w, h) <= 1600 <= limits.READ_MAX_EDGE_BIG  # Claude's 2000 x 2000 rule for big requests
        assert (w, h) == (1600, 1200)  # the shape is kept
        assert not has_metadata(data)
    assert sum(len(d) for d in out) <= limits.READ_BYTES_BUDGET


@pytest.mark.parametrize("copies", [6, 10])
def test_many_large_photos_step_down_until_they_fit_the_budget(copies: int) -> None:
    """60 photos, and 100: one full pass (IMAGES_PER_CALL)."""
    distinct = [photo(seed=i) for i in range(10)]
    pictures = distinct * copies
    assert len(pictures) <= limits.IMAGES_PER_CALL
    first_step = sum(len(images.shrink(p, *limits.READ_STEPS[0])) for p in distinct) * copies
    assert first_step > limits.READ_BYTES_BUDGET  # so it really had to step down
    out = images.fit_for_read(pictures)
    total = sum(len(d) for d in out)
    assert total <= limits.READ_BYTES_BUDGET
    # Base64 is 4/3 of the bytes: the whole request stays well under ~25 MB.
    assert total * 4 / 3 < 21_000_000
    edges = {max(dims(d)) for d in out}
    assert len(edges) == 1 and edges.pop() < 1600


def test_every_step_is_within_claudes_rule_for_big_requests() -> None:
    assert all(edge <= limits.READ_MAX_EDGE_BIG for edge, _ in limits.READ_STEPS)
    assert [e for e, _ in limits.READ_STEPS] == sorted((e for e, _ in limits.READ_STEPS), reverse=True)
    assert limits.READ_BYTES_BUDGET * 4 / 3 <= 20_000_000


def test_over_budget_even_at_the_last_step_sends_the_last_step(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(limits, "READ_BYTES_BUDGET", 10)
    out = images.fit_for_read([photo(1200, 900, seed=i) for i in range(3)])
    assert {max(dims(d)) for d in out} == {limits.READ_STEPS[-1][0]}


def test_small_photos_are_never_made_bigger() -> None:
    out = images.fit_for_read([photo(640, 480, seed=i) for i in range(limits.READ_BIG_COUNT + 2)])
    assert {dims(d) for d in out} == {(640, 480)}


def test_no_exif_in_what_is_sent_or_kept() -> None:
    with_exif = photo(1800, 1200, exif=True)
    assert has_metadata(with_exif)
    assert not has_metadata(images.shrink(with_exif, 1600, 80))
    assert not has_metadata(images.thumbnail(with_exif))
    assert all(not has_metadata(d) for d in images.fit_for_read([with_exif] * (limits.READ_BIG_COUNT + 1)))


def test_a_broken_or_foreign_picture_is_refused() -> None:
    good = photo(800, 600)
    for bad in (b"not a picture", good[: len(good) // 3], _png(), photo(2049, 100)):
        with pytest.raises(images.BadImage):
            images.fit_for_read([good] * limits.READ_BIG_COUNT + [bad])
        with pytest.raises(images.BadImage):
            images.thumbnail(bad)


def _png() -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (10, 10)).save(out, format="PNG")
    return out.getvalue()


def test_thumbnail_is_small() -> None:
    thumb = images.thumbnail(photo(2048, 1536))
    assert dims(thumb) == (384, 288)
    assert dims(images.thumbnail(photo(1000, 2000))) == (192, 384)
    assert len(thumb) < 60_000
