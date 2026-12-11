"""The plan's scale, read from the plan itself (docs/LAYOUT-IMPORT.md "Scale from the plan").

Claude copies the printed dimensions it can read ("4.20", "420", "4,2 m") with the two ends of the dimension line
each belongs to, and any stated scale ("1:100") with the paper size. This module turns that into centimetres per
pixel of the uploaded image, or says it cannot:

- Dimensions: every reading gives cm / px. The biggest group of readings within 8 % of each other wins; its median
  is the scale, and readings more than 8 % off it are dropped. At least 2 readings must agree.
- A stated scale counts only with a known physical page size: a PDF page (pdf.js gives it in points) or an SVG
  with absolute units. A photo or screenshot of a plan has no known paper size, so "1:100" alone means nothing.
- Unitless whole numbers are centimetres or millimetres; whichever reading makes more dimensions agree is used.

Pure functions, no I/O.
"""

from __future__ import annotations

import math
import re
import statistics
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Any, Literal

AGREE = 0.08  # readings within 8 % of each other agree
MIN_LINE_PX = 20.0  # shorter lines: a pixel of error is too much (as the owner's scale line)
CM_RANGE = (10.0, 5000.0)  # a dimension Lumen trusts: 10 cm .. 50 m
# The whole picture must come out as something a home plan can be: 1.5 m .. 200 m on its long side.
PLAN_LONG_SIDE_CM = (150.0, 20_000.0)
STATED_RANGE = (5, 2000)  # 1:5 .. 1:2000
PAGE_ASPECT_TOLERANCE = 0.03
PAPER_TOLERANCE = 0.05

ScaleSource = Literal["dimensions", "stated", "owner", "none"]

# Paper sizes in mm (portrait). Plans name them in the title block.
PAPERS: dict[str, tuple[float, float]] = {
    "a0": (841, 1189),
    "a1": (594, 841),
    "a2": (420, 594),
    "a3": (297, 420),
    "a4": (210, 297),
    "a5": (148, 210),
    "letter": (215.9, 279.4),
    "legal": (215.9, 355.6),
    "tabloid": (279.4, 431.8),
    "ledger": (279.4, 431.8),
}


@dataclass(frozen=True)
class Length:
    """One way to read a printed dimension: `cm`, and whether the unit was guessed (`int_unit`)."""

    cm: float
    int_unit: Literal["cm", "mm"] | None = None  # set for a bare whole number: which unit was assumed


@dataclass(frozen=True)
class Reading:
    text: str
    a: tuple[float, float]  # pixels of the uploaded image
    b: tuple[float, float]

    @property
    def px(self) -> float:
        return math.dist(self.a, self.b)


_SPACES = re.compile(r"[\s\u00a0\u202f\u2009]+")
_NUM = r"(\d+(?:[.,]\d+)?)"


def parse_length(text: str) -> list[Length]:
    """The centimetres a printed dimension can mean. Empty when it is not a length.

    "4.20" / "4,2" → metres; "4.20 m", "420 cm", "4200 mm" → as written; "420" → 420 cm or 420 mm (both
    returned, the caller picks by agreement); 13'6" → feet and inches.
    """
    t = _SPACES.sub(" ", text.strip().lower()).replace("\u2032", "'").replace("\u2033", '"').replace("''", '"')
    t = t.strip(" ~\u2248()[]")
    # Thousands written with a space: "4 200" (mm).
    t = re.sub(r"^(\d{1,2}) (\d{3})(?!\d)", r"\1\2", t)
    feet = re.fullmatch(r"(\d+(?:\.\d+)?) ?(?:'|ft\.?|feet)(?: ?-? ?(\d+(?:\.\d+)?) ?(?:\"|in\.?|inches)?)?", t)
    if feet:
        cm = float(feet.group(1)) * 30.48 + float(feet.group(2) or 0) * 2.54
        return [Length(cm)] if cm > 0 else []
    inches = re.fullmatch(r"(\d+(?:\.\d+)?) ?(?:\"|in\.?|inches)", t)
    if inches:
        cm = float(inches.group(1)) * 2.54
        return [Length(cm)] if cm > 0 else []
    m = re.fullmatch(_NUM + r" ?(mm|cm|m|meter|metre|meters|metres)?\.?", t)
    if not m:
        return []
    num, unit = m.group(1), m.group(2)
    value = float(num.replace(",", "."))
    if value <= 0:
        return []
    if unit == "mm":
        return [Length(value / 10)]
    if unit == "cm":
        return [Length(value)]
    if unit is not None:  # metres
        return [Length(value * 100)]
    if "," in num or "." in num:
        return [Length(value * 100)]  # a bare decimal on a plan is metres
    return [Length(value, "cm"), Length(value / 10, "mm")]


def parse_stated(text: str | None) -> int | None:
    """ "1:100", "M 1:50", "scale 1/100" → 100. None when there is no usable ratio."""
    if not text:
        return None
    m = re.search(r"1\s*[:/]\s*(\d{1,5})(?!\d)", text.replace("\u2236", ":"))
    if not m:
        return None
    n = int(m.group(1))
    return n if STATED_RANGE[0] <= n <= STATED_RANGE[1] else None


def paper_mm(text: str | None) -> tuple[float, float] | None:
    if not text:
        return None
    key = re.sub(r"[^a-z0-9]", "", text.lower())
    return PAPERS.get(key)


def _cluster(values: Sequence[float]) -> list[int]:
    """Indexes of the biggest group of values within AGREE of one of them. Empty when two separate groups are
    equally big: the plan then says two different things and neither can be trusted."""
    groups = [[i for i, w in enumerate(values) if abs(w - v) <= AGREE * v] for v in values]
    if not groups:
        return []
    best = max(groups, key=len)
    if any(len(g) == len(best) and set(g).isdisjoint(best) for g in groups):
        return []
    return best


@dataclass
class _Fit:
    cm_per_px: float
    kept: list[int]  # indexes into the usable readings
    spread: float


def _fit(values: Sequence[float]) -> _Fit | None:
    group = _cluster(values)
    if len(group) < 2:
        return None
    med = statistics.median(values[i] for i in group)
    kept = [i for i, v in enumerate(values) if abs(v - med) <= AGREE * med]
    if len(kept) < 2:
        return None
    med = statistics.median(values[i] for i in kept)
    spread = max(abs(values[i] - med) / med for i in kept)
    return _Fit(med, kept, spread)


def _plausible(cm_per_px: float, width_px: int, height_px: int) -> bool:
    long_side = max(width_px, height_px) * cm_per_px
    return PLAN_LONG_SIDE_CM[0] <= long_side <= PLAN_LONG_SIDE_CM[1]


def _unlike_a_home(cm_per_px: float, width_px: int, height_px: int) -> float:
    """How far the plan's long side is from a typical home's 15 m (a tie-break between cm and mm)."""
    return abs(math.log(max(width_px, height_px) * cm_per_px / 1500.0))


def _example(reading: Reading, cm: float) -> dict[str, Any]:
    return {
        "text": " ".join(reading.text.split())[:40],
        "cm": round(cm, 1),
        "a": [round(reading.a[0], 1), round(reading.a[1], 1)],
        "b": [round(reading.b[0], 1), round(reading.b[1], 1)],
    }


def from_dimensions(
    readings: Iterable[Reading], width_px: int, height_px: int
) -> tuple[_Fit, list[tuple[Reading, float]]] | None:
    """The scale the printed dimensions agree on, with the readings it used (and their cm). None when < 2 agree."""
    usable: list[tuple[Reading, list[Length]]] = []
    for r in readings:
        lengths = [x for x in parse_length(r.text) if CM_RANGE[0] <= x.cm <= CM_RANGE[1]]
        if lengths and r.px >= MIN_LINE_PX:
            usable.append((r, lengths))
    best: tuple[_Fit, list[tuple[Reading, float]]] | None = None
    for assume in ("cm", "mm"):  # how a bare whole number is read, the same for the whole plan
        picked: list[tuple[Reading, float]] = []
        for r, lengths in usable:
            choice = next((x for x in lengths if x.int_unit in (None, assume)), None)
            if choice is not None:
                picked.append((r, choice.cm))
        fit = _fit([cm / r.px for r, cm in picked])
        if fit is None or not _plausible(fit.cm_per_px, width_px, height_px):
            continue
        if best is None or (len(fit.kept), -_unlike_a_home(fit.cm_per_px, width_px, height_px)) > (
            len(best[0].kept),
            -_unlike_a_home(best[0].cm_per_px, width_px, height_px),
        ):
            best = (fit, [picked[i] for i in fit.kept])
    return best


def from_stated(
    stated: str | None, paper: str | None, page_mm: tuple[float, float] | None, width_px: int, height_px: int
) -> float | None:
    """cm per pixel from "1:100" and the page's physical size, or None when either is missing or doesn't fit."""
    n = parse_stated(stated)
    if n is None or page_mm is None:
        return None
    pw, ph = page_mm
    if pw <= 0 or ph <= 0:
        return None
    # The uploaded image is the whole page: the shapes must match.
    if abs((pw / ph) / (width_px / height_px) - 1) > PAGE_ASPECT_TOLERANCE:
        return None
    named = paper_mm(paper)
    if named is not None:
        # A plan drawn for A3 but printed or saved on A4 is shrunk: its "1:100" no longer holds.
        short, long = sorted(named)
        if abs(min(pw, ph) / short - 1) > PAPER_TOLERANCE or abs(max(pw, ph) / long - 1) > PAPER_TOLERANCE:
            return None
    cm_per_px = (pw / width_px) * n / 10  # mm on paper per pixel, times the ratio, in cm
    return cm_per_px if _plausible(cm_per_px, width_px, height_px) else None


def provisional(door_widths_px: Sequence[float], width_px: int, height_px: int) -> float:
    """A first guess when nothing on the plan gives the scale, so the proposal's ranges are about right until the
    owner sets the scale: doors are about 90 cm, else the plan's long side is about 15 m."""
    doors = [w for w in door_widths_px if w > 0]
    if doors:
        guess = 90.0 / statistics.median(doors)
        if _plausible(guess, width_px, height_px):
            return guess
    return 1500.0 / max(width_px, height_px, 1)


def find_scale(
    *,
    readings: Sequence[Reading],
    stated: str | None,
    paper: str | None,
    page_mm: tuple[float, float] | None,
    width_px: int,
    height_px: int,
    door_widths_px: Sequence[float] = (),
) -> dict[str, Any]:
    """The scale block of a plan result (docs/LAYOUT-IMPORT.md): source, cmPerPx, confidence and what it came from.

    `source` "none" means no reliable scale: `cmPerPx` is then only a first guess and the owner draws the scale line.
    """
    total = sum(1 for r in readings if parse_length(r.text))
    dims = from_dimensions(readings, width_px, height_px)
    from_page = from_stated(stated, paper, page_mm, width_px, height_px)
    stated_text = f"1:{n}" if (n := parse_stated(stated)) else None
    if dims is not None:
        fit, used = dims
        n_ok = len(used)
        confidence = {2: 0.7, 3: 0.85}.get(n_ok, 0.95)
        confidence -= fit.spread  # up to 0.08 off when the readings only just agree
        confidence *= 0.6 + 0.4 * n_ok / max(total, n_ok)  # many readings that don't agree: less sure
        if from_page is not None and abs(from_page / fit.cm_per_px - 1) <= AGREE:
            confidence += 0.05
        longest = max(used, key=lambda rc: rc[0].px)
        return {
            "source": "dimensions",
            "cmPerPx": round(fit.cm_per_px, 6),
            "confidence": round(min(0.99, max(0.5, confidence)), 2),
            "agreeing": n_ok,
            "readings": total,
            "stated": stated_text,
            "example": _example(*longest),
        }
    if from_page is not None:
        return {
            "source": "stated",
            "cmPerPx": round(from_page, 6),
            "confidence": 0.8,
            "agreeing": 0,
            "readings": total,
            "stated": stated_text,
            "example": None,
        }
    # Nothing reliable. The longest single reading (if any) is offered as where to put the scale line.
    single = [
        (r, lengths[0].cm)
        for r in readings
        if r.px >= MIN_LINE_PX and (lengths := [x for x in parse_length(r.text) if CM_RANGE[0] <= x.cm <= CM_RANGE[1]])
    ]
    example = _example(*max(single, key=lambda rc: rc[0].px)) if single else None
    return {
        "source": "none",
        "cmPerPx": round(provisional(door_widths_px, width_px, height_px), 6),
        "confidence": 0.0,
        "agreeing": 0,
        "readings": total,
        "stated": stated_text,
        "example": example,
    }


def owner_scale(cm_per_px: float) -> dict[str, Any]:
    return {
        "source": "owner",
        "cmPerPx": round(cm_per_px, 6),
        "confidence": 1.0,
        "agreeing": 0,
        "readings": 0,
        "stated": None,
        "example": None,
    }
