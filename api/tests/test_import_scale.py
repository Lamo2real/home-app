"""The plan's scale read from the plan itself (docs/LAYOUT-IMPORT.md "Scale from the plan"): parsing printed
dimensions, agreement and outliers, a stated 1:100 with a PDF page size, and the plan-read job without a scale line.
Every plan here is made up in code."""

from __future__ import annotations

import math
from typing import Any

import pytest

from home_api.importer import proposals
from home_api.importer.scale import (
    Length,
    Reading,
    find_scale,
    from_stated,
    owner_scale,
    paper_mm,
    parse_length,
    parse_stated,
    provisional,
)
from home_api.services import Services
from tests.conftest import USER, call, event
from tests.test_import import Stub, make_jpeg, new_scan, plan_data, run, tool_answer, upload

W, H = 2000, 1400


def horizontal(text: str, px: float, y: float = 100.0, x: float = 100.0) -> Reading:
    return Reading(text, (x, y), (x + px, y))


# ---- parsing --------------------------------------------------------------------------------------------
@pytest.mark.parametrize(
    ("text", "cm"),
    [
        ("4.20", [420.0]),
        ("4,2 m", [420.0]),
        ("4,20m", [420.0]),
        ("4.2 metres", [420.0]),
        ("420 cm", [420.0]),
        ("4200 mm", [420.0]),
        ("4 200", [4200.0, 420.0]),  # thousands with a space
        ("420", [420.0, 42.0]),  # a bare whole number: cm or mm
        (" (3.05) ", [305.0]),
        ("13' 6\"", [13 * 30.48 + 6 * 2.54]),
        ("10 ft", [304.8]),
        ('48"', [48 * 2.54]),
        ("12 m²", []),
        ("Bedroom", []),
        ("0", []),
        ("", []),
    ],
)
def test_parse_length(text: str, cm: list[float]) -> None:
    assert [round(x.cm, 3) for x in parse_length(text)] == [round(c, 3) for c in cm]


def test_bare_whole_numbers_say_which_unit_was_assumed() -> None:
    assert parse_length("420") == [Length(420.0, "cm"), Length(42.0, "mm")]
    assert parse_length("4.20") == [Length(420.0)]


@pytest.mark.parametrize(
    ("text", "n"),
    [("1:100", 100), ("M 1 : 50", 50), ("Scale 1/200", 200), ("1:1", None), ("1:100000", None), (None, None)],
)
def test_parse_stated(text: str | None, n: int | None) -> None:
    assert parse_stated(text) == n


def test_paper_sizes() -> None:
    assert paper_mm("A3") == (297, 420)
    assert paper_mm(" a-4 ") == (210, 297)
    assert paper_mm("US Letter") is None
    assert paper_mm("letter") == (215.9, 279.4)


# ---- dimensions ---------------------------------------------------------------------------------------------
def test_consistent_readings_give_the_median() -> None:
    # 0.5 cm per px, read off four dimension lines (one only just inside 8 %).
    readings = [
        horizontal("4.20", 840),
        horizontal("3.00", 600),
        horizontal("10.00", 2000 * 0.98),
        horizontal("2,5", 500),
    ]
    s = find_scale(readings=readings, stated=None, paper=None, page_mm=None, width_px=W, height_px=H)
    assert s["source"] == "dimensions"
    assert s["cmPerPx"] == pytest.approx(0.5, rel=1e-6)
    assert (s["agreeing"], s["readings"]) == (4, 4)
    assert 0.9 <= s["confidence"] <= 0.99
    # The example is the longest line that agreed, in pixels of the image, so the owner can see it.
    assert s["example"] == {"text": "10.00", "cm": 1000.0, "a": [100.0, 100.0], "b": [2060.0, 100.0]}


def test_an_outlier_more_than_8_percent_off_is_dropped() -> None:
    readings = [horizontal("4.20", 840), horizontal("3.00", 600), horizontal("5.00", 1000), horizontal("6.00", 600)]
    s = find_scale(readings=readings, stated=None, paper=None, page_mm=None, width_px=W, height_px=H)
    assert s["source"] == "dimensions"
    assert s["cmPerPx"] == pytest.approx(0.5)
    assert (s["agreeing"], s["readings"]) == (3, 4)
    # One in four disagreed: less sure than four out of four.
    four = find_scale(
        readings=[*readings[:3], horizontal("1.00", 200)],
        stated=None,
        paper=None,
        page_mm=None,
        width_px=W,
        height_px=H,
    )
    assert s["confidence"] < four["confidence"]


def test_two_readings_9_percent_apart_do_not_agree() -> None:
    s = find_scale(
        readings=[horizontal("4.00", 800), horizontal("4.00", 800 * 1.09)],
        stated=None, paper=None, page_mm=None, width_px=W, height_px=H,
    )  # fmt: skip
    assert s["source"] == "none"
    assert s["confidence"] == 0.0


def test_one_reading_is_not_enough_but_is_offered_for_the_scale_line() -> None:
    s = find_scale(readings=[horizontal("4.20", 840)], stated=None, paper=None, page_mm=None, width_px=W, height_px=H)
    assert s["source"] == "none"
    assert s["example"] == {"text": "4.20", "cm": 420.0, "a": [100.0, 100.0], "b": [940.0, 100.0]}


def test_two_equal_groups_that_disagree_are_not_trusted() -> None:
    readings = [horizontal("4.00", 800), horizontal("2.00", 400), horizontal("4.00", 400), horizontal("2.00", 200)]
    s = find_scale(readings=readings, stated=None, paper=None, page_mm=None, width_px=W, height_px=H)
    assert s["source"] == "none"


def test_no_readings_at_all() -> None:
    s = find_scale(readings=[], stated=None, paper=None, page_mm=None, width_px=W, height_px=H)
    assert s == {
        "source": "none", "cmPerPx": round(1500 / W, 6), "confidence": 0.0, "agreeing": 0, "readings": 0,
        "stated": None, "example": None,
    }  # fmt: skip


def test_bare_numbers_are_read_as_mm_when_that_is_what_agrees() -> None:
    # 4200 / 3000 as millimetres at 0.5 cm/px. As centimetres they agree too, on a 100 m plan: less like a home.
    readings = [horizontal("4200", 840), horizontal("3000", 600), horizontal("2500", 500)]
    s = find_scale(readings=readings, stated=None, paper=None, page_mm=None, width_px=W, height_px=H)
    assert s["source"] == "dimensions"
    assert s["cmPerPx"] == pytest.approx(0.5)
    # And as centimetres when those agree.
    readings = [horizontal("420", 840), horizontal("300", 600)]
    assert find_scale(readings=readings, stated=None, paper=None, page_mm=None, width_px=W, height_px=H)[
        "cmPerPx"
    ] == pytest.approx(0.5)


def test_short_lines_and_lengths_out_of_range_are_ignored() -> None:
    readings = [horizontal("0.10", 10), horizontal("0.05", 25), horizontal("4.00", 800), horizontal("80.00", 16000)]
    s = find_scale(readings=readings, stated=None, paper=None, page_mm=None, width_px=W, height_px=H)
    assert s["source"] == "none"


def test_diagonal_dimension_lines_use_their_true_length() -> None:
    d = 600 / math.sqrt(2)
    readings = [Reading("3.00", (0, 0), (d, d)), horizontal("4.00", 800)]
    s = find_scale(readings=readings, stated=None, paper=None, page_mm=None, width_px=W, height_px=H)
    assert s["cmPerPx"] == pytest.approx(0.5)


# ---- a stated scale -------------------------------------------------------------------------------------
A3_LANDSCAPE = (420.0, 297.0)


def test_explicit_1_to_100_with_a_pdf_page() -> None:
    # A3 landscape drawn at 2048 px wide: 420 mm / 2048 px on paper, 100 times bigger in real life.
    w, h = 2048, round(2048 * 297 / 420)
    s = find_scale(readings=[], stated="1:100", paper="A3", page_mm=A3_LANDSCAPE, width_px=w, height_px=h)
    assert s["source"] == "stated"
    assert s["cmPerPx"] == pytest.approx(42000 / 10 / 2048, rel=1e-4)
    assert (s["confidence"], s["stated"]) == (0.8, "1:100")


def test_a_stated_scale_needs_the_page_size() -> None:
    # A photo or screenshot has no paper size: 1:100 alone says nothing about pixels.
    s = find_scale(readings=[], stated="1:100", paper="A3", page_mm=None, width_px=W, height_px=H)
    assert (s["source"], s["stated"]) == ("none", "1:100")


def test_a_stated_scale_on_the_wrong_paper_is_not_used() -> None:
    w, h = 2048, round(2048 * 210 / 297)
    # Drawn for A3 but saved as A4: shrunk, so 1:100 no longer holds.
    assert from_stated("1:100", "A3", (297.0, 210.0), w, h) is None
    assert from_stated("1:100", None, (297.0, 210.0), w, h) is not None
    # The page and the picture must have the same shape.
    assert from_stated("1:100", None, (297.0, 297.0), w, h) is None


def test_dimensions_win_over_a_stated_scale_and_agreement_adds_confidence() -> None:
    w, h = 2048, round(2048 * 297 / 420)
    k = 42000 / 10 / 2048
    readings = [horizontal("4.00", 400 / k), horizontal("6.00", 600 / k)]
    alone = find_scale(readings=readings, stated=None, paper=None, page_mm=None, width_px=w, height_px=h)
    both = find_scale(readings=readings, stated="1:100", paper="A3", page_mm=A3_LANDSCAPE, width_px=w, height_px=h)
    assert both["source"] == "dimensions"
    assert both["confidence"] > alone["confidence"]


def test_provisional_scale_from_doors() -> None:
    assert provisional([45.0, 46.0, 44.0], W, H) == pytest.approx(2.0)
    assert provisional([], W, H) == pytest.approx(0.75)
    assert provisional([1.0], W, H) == pytest.approx(0.75)  # 90 cm a pixel would make a 1.8 km plan


def test_owner_scale_block() -> None:
    assert owner_scale(0.66) == {
        "source": "owner", "cmPerPx": 0.66, "confidence": 1.0, "agreeing": 0, "readings": 0, "stated": None,
        "example": None,
    }  # fmt: skip


# ---- schema ----------------------------------------------------------------------------------------------
def test_plan_tool_asks_for_dimensions_and_stated_scale() -> None:
    schema = proposals.PLAN_TOOL["input_schema"]
    props = schema["properties"]
    assert set(schema["required"]) >= {"dimensions", "stated_scale", "paper_size"}
    assert props["dimensions"]["items"]["required"] == ["text", "ax", "ay", "bx", "by"]
    assert props["stated_scale"]["type"] == ["string", "null"]
    assert props["paper_size"]["type"] == ["string", "null"]


def test_older_answers_without_dimensions_still_validate() -> None:
    raw = proposals.RawPlan.model_validate({"walls": [], "rooms": [], "notes": ""})
    assert (raw.dimensions, raw.stated_scale, raw.paper_size) == ([], None, None)


def test_dimension_pixels_move_back_from_a_resized_image() -> None:
    seen_w, _ = proposals.resized_size(4000, 4000)
    k = 4000 / seen_w
    raw = proposals.RawPlan.model_validate(
        {
            "walls": [], "rooms": [], "notes": "", "stated_scale": None, "paper_size": None,
            "dimensions": [
                {"text": "8.00", "ax": 0, "ay": 0, "bx": 800 / k, "by": 0},
                {"text": "4.00", "ax": 0, "ay": 0, "bx": 0, "by": 400 / k},
            ],
        }
    )  # fmt: skip
    s = proposals.plan_scale(raw, 4000, 4000)
    assert s["source"] == "dimensions"
    assert s["cmPerPx"] == pytest.approx(1.0, rel=1e-3)


# ---- the plan-read job without a scale line -----------------------------------------------------------------
def _with_dimensions(**extra: Any) -> dict[str, Any]:
    # plan_data's image is 1000 x 800, seen unscaled. Two dimension lines agree on 0.5 cm per px.
    return {
        **plan_data(),
        "dimensions": [
            {"text": "5.00", "ax": 0, "ay": -20, "bx": 1000, "by": -20},
            {"text": "400", "ax": -20, "ay": 0, "bx": -20, "by": 800},
            {"text": "Living", "ax": 0, "ay": 0, "bx": 50, "by": 0},
        ],
        "stated_scale": None,
        "paper_size": None,
        **extra,
    }


def _start(svc: Services, scan_id: str, body: dict[str, Any]) -> tuple[int, dict[str, Any]]:
    plan = upload(svc, scan_id, "plan", make_jpeg(1000, 800))
    status, out, _ = call(
        event("POST", f"/api/import/scans/{scan_id}/plan-read", claims=USER, body={"photoId": plan, **body})
    )
    return status, out


def test_plan_read_without_a_scale_line_reads_the_scale_from_the_plan(svc: Services) -> None:
    status, out = _start(svc, new_scan(), {})
    assert status == 202, out
    stub = Stub([tool_answer("submit_plan", _with_dimensions())])
    job = run(svc, out["job"]["id"], stub)
    assert job["status"] == "done", job
    r = job["result"]
    assert r["cmPerPx"] == 0.5
    assert r["scale"]["source"] == "dimensions"
    assert (r["scale"]["agreeing"], r["scale"]["readings"]) == (2, 2)
    assert r["scale"]["example"]["text"] == "5.00"
    assert r["walls"][0]["b"] == [500.0, 0.0]  # 1000 px at 0.5 cm
    prompt = stub.calls[0]["messages"][0]["content"][-1]["text"]
    assert "not known yet" in prompt and "printed measurement" in prompt


def test_plan_read_with_no_readable_scale_says_none(svc: Services) -> None:
    status, out = _start(svc, new_scan(), {})
    assert status == 202
    job = run(svc, out["job"]["id"], Stub([tool_answer("submit_plan", plan_data())]))
    r = job["result"]
    assert r["scale"]["source"] == "none"
    assert r["scale"]["confidence"] == 0.0
    # A first guess from the one door (90 px → 90 cm), so the ranges are about right until the owner sets it.
    assert r["cmPerPx"] == pytest.approx(1.0)


def test_plan_read_with_a_pdf_page_uses_the_stated_scale(svc: Services) -> None:
    # 1000 x 800 px for a 250 x 200 mm page at 1:50: 0.25 mm a pixel on paper → 1.25 cm a pixel.
    status, out = _start(svc, new_scan(), {"page": {"widthMm": 250, "heightMm": 200}})
    assert status == 202, out
    job = run(svc, out["job"]["id"], Stub([tool_answer("submit_plan", {**plan_data(), "stated_scale": "1:50"})]))
    r = job["result"]
    assert r["scale"]["source"] == "stated"
    assert r["cmPerPx"] == pytest.approx(1.25)


def test_the_owners_scale_line_wins(svc: Services) -> None:
    status, out = _start(svc, new_scan(), {"scale": {"pxLength": 500, "cm": 500}})
    assert status == 202
    job = run(svc, out["job"]["id"], Stub([tool_answer("submit_plan", _with_dimensions())]))
    r = job["result"]
    assert (r["cmPerPx"], r["scale"]["source"]) == (1.0, "owner")


def test_page_size_is_validated(svc: Services) -> None:
    status, out = _start(svc, new_scan(), {"page": {"widthMm": 0, "heightMm": 200}})
    assert (status, out["error"]["code"]) == (400, "invalid_request")


@pytest.mark.parametrize(
    "page", [{"widthMm": 14000, "heightMm": 9800}, {"widthMm": 5080, "heightMm": 200}, {"widthMm": 5, "heightMm": 200}]
)
def test_a_page_size_the_api_cannot_use_is_ignored_not_refused(svc: Services, page: dict[str, float]) -> None:
    # An SVG exported 1:1 in real units (14 m wide), or a huge custom PDF page: the plan is read without it.
    status, out = _start(svc, new_scan(), {"page": page})
    assert status == 202, out
    assert "page" not in (svc.imports.get_job_input(out["job"]["id"]) or {})
    job = run(svc, out["job"]["id"], Stub([tool_answer("submit_plan", {**plan_data(), "stated_scale": "1:50"})]))
    assert job["status"] == "done" and job["result"]["scale"]["source"] != "stated"


def test_with_no_scale_lengths_that_depend_on_it_are_left_for_the_owners_line() -> None:
    # source "none": the web rescales with the owner's line and clamps there, so nothing is clamped or dropped
    # at the first guess for being too thin, too narrow or too short (that could not be undone afterwards).
    raw = proposals.RawPlan.model_validate(
        {
            "walls": [
                {"ax": 0, "ay": 0, "bx": 1000, "by": 0, "outer": True, "thickness_px": 2,
                 "openings": [{"kind": "door", "at_px": 100, "width_px": 22}]},
                {"ax": 0, "ay": 0, "bx": 0, "by": 6, "outer": False, "thickness_px": None, "openings": []},
            ],
            "rooms": [], "notes": "",
        }
    )  # fmt: skip
    guess = {**owner_scale(1.0), "source": "none"}
    r = proposals.plan_proposal(raw, 1000, 800, 1.0, guess)
    w1, w2 = r["walls"]
    assert (w1["thicknessCm"], w1["openings"]) == (2.0, [{"kind": "door", "atCm": 100.0, "widthCm": 22.0}])
    assert (w2["b"], w2["thicknessCm"], w2["thicknessDefault"]) == ([0.0, 6.0], 10.0, True)
    assert r["flags"] == []
    # With a real scale the same read is clamped and dropped as before.
    known = proposals.plan_proposal(raw, 1000, 800, 1.0)
    assert [w["thicknessCm"] for w in known["walls"]] == [5.0]
    assert known["walls"][0]["openings"] == [{"kind": "door", "atCm": 100.0, "widthCm": 30.0}]
