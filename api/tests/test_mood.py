"""Describe a mood (docs/HUE.md "Describe a mood"): what is sent, what is kept of the answer, the job and its daily
limit. The model is a stub; nothing here talks to Bedrock or Hue."""

from __future__ import annotations

from typing import Any

import anthropic
import httpx2
import pytest

from home_api.errors import ApiError
from home_api.importer import worker
from home_api.mood import job as jobs
from home_api.mood import model
from home_api.services import Services

from .conftest import USER, Ctx, FakeClock, FakeLambda, call, event
from .helpers import BEDROCK, Stub, denied, text_answer, tool_answer


class WorkerCtx(Ctx):
    function_name = "home-app-import"

    def get_remaining_time_in_millis(self) -> int:
        return 290_000


LAMPS = [
    {
        "id": "l-1",
        "ref": "L1",
        "name": "Floor",
        "room": "Lounge",
        "dimming": True,
        "white": True,
        "color": True,
        "mirek": [153, 500],
    },
    {
        "id": "l-2",
        "ref": "L2",
        "name": "Plug",
        "room": "Lounge",
        "dimming": False,
        "white": False,
        "color": False,
        "mirek": [153, 500],
    },
]


REQUEST = httpx2.Request("POST", BEDROCK)


def raw(**extra: Any) -> model.RawMood:
    return model.RawMood.model_validate({"say": "A warm evening.", "scene": None, "automation": None, **extra})


def result(answer: model.RawMood, group_id: str | None = None) -> dict[str, Any] | None:
    return model.result(
        answer, LAMPS, job_id="m_0123", group_id=group_id, whole_home=True, time_zone="Europe/Stockholm"
    )


def test_only_names_and_abilities_go_to_the_model() -> None:
    sent = model.prompt("cosy", LAMPS)
    assert "L1" in sent and "Floor" in sent and "Lounge" in sent and "cosy" in sent
    assert "l-1" not in sent  # the real ids stay
    assert model.TOOL["strict"] is True


def test_a_lamp_gets_only_what_it_can_do_and_unknown_lamps_are_dropped() -> None:
    scene = {
        "name": "Dusk",
        "lamps": [
            {"lamp": "L1", "on": True, "brightness": 140, "kelvin": 2000, "color": "#ff8800"},
            {"lamp": "L2", "on": True, "brightness": 30, "kelvin": 2700, "color": "#ff8800"},
            {"lamp": "L9", "on": True},
        ],
    }
    found = result(raw(scene=scene))
    assert found is not None and found["automation"] is None
    assert found["scene"]["id"] == "mood-0123" and found["scene"]["builtIn"] is False
    assert found["scene"]["swatch"] == "#ff8800"
    lights = found["scene"]["lights"]
    assert set(lights) == {"l-1", "l-2"}
    assert lights["l-1"]["brightness"] == 100 and "xy" in lights["l-1"] and "mirek" not in lights["l-1"]
    assert lights["l-2"] == {"on": True}


def test_an_answer_with_nothing_to_do_is_no_answer() -> None:
    assert result(raw()) is None
    assert result(raw(scene={"name": "x", "lamps": [{"lamp": "L9"}]})) is None
    assert result(raw(automation={"kind": "wake", "name": "w"})) is None  # no time


@pytest.mark.parametrize(
    ("automation", "expected"),
    [
        (
            {"kind": "wake", "time": "07:00", "days": ["mon", "nope"], "kelvin": 4000},
            {"days": ["mon"], "fadeMin": 30, "brightness": 100, "mirek": 250},
        ),
        (
            {"kind": "sleep", "sun": "sunset", "offset_min": 999, "nightlight": True},
            {"time": {"at": "sunset", "offsetMin": 180}, "end": "nightlight"},
        ),
        (
            {"kind": "schedule", "time": "23:00", "switch_off": True},
            {"look": {"kind": "state", "state": {"on": False}}, "fadeMin": 0},
        ),
        ({"kind": "timer", "minutes": 25, "flash": True}, {"minutes": 25, "flash": True}),
    ],
)
def test_automations_from_words(automation: dict[str, Any], expected: dict[str, Any]) -> None:
    found = result(raw(automation={"name": "n", **automation}))
    assert found is not None
    made = found["automation"]
    assert made["targets"] == {"groupIds": ["home"], "lightIds": []}
    assert {k: made[k] for k in expected} == expected


def test_colours() -> None:
    assert model.hex_to_xy("#ff0000") == {"x": 0.6401, "y": 0.33}
    assert model.hex_to_xy("#000000") is None
    assert model.hex_to_xy("red") is None


# ---- the job ----------------------------------------------------------------------------------------------------
JOB_INPUT = {"text": "cosy", "groupId": None, "wholeHome": True, "timeZone": "Europe/Stockholm", "lamps": LAMPS}
SCENE = {"say": "Done.", "scene": {"name": "Cosy", "lamps": [{"lamp": "L1", "on": True}]}, "automation": None}


def run(job_id: str, monkeypatch: pytest.MonkeyPatch, *answers: Any) -> Stub:
    stub = Stub(list(answers))
    monkeypatch.setattr(worker, "client_factory", stub.factory)
    assert worker.handler({"importJobId": job_id, "home": "default"}, WorkerCtx()) == {"ok": True}  # type: ignore[arg-type]
    return stub


def fetch(job_id: str) -> tuple[int, Any]:
    status, body, _ = call(event("GET", f"/api/mood/{job_id}", claims=USER))
    return status, body


def test_a_job_through_the_import_worker(svc: Services, lambdas: FakeLambda, monkeypatch: pytest.MonkeyPatch) -> None:
    job = jobs.start(svc, dict(JOB_INPUT))
    assert job["id"].startswith("m_") and job["status"] == "queued"
    assert lambdas.invocations[0]["Payload"] == {"importJobId": job["id"], "home": "default"}
    stub = run(job["id"], monkeypatch, tool_answer("suggest_mood", SCENE))
    assert stub.calls[0]["system"] == model.SYSTEM
    # A mood is a small ask: not a room read's settings, and done inside the 90 s the app waits.
    assert stub.calls[0]["output_config"] == {"effort": "low"} and stub.calls[0]["max_tokens"] == 12_000
    assert stub.timeouts == [75.0] and stub.retries == [0]
    status, body = fetch(job["id"])
    assert status == 200 and body["job"]["status"] == "done"
    assert body["job"]["result"]["scene"]["name"] == "Cosy"
    assert set(body["job"]) == {"id", "status", "createdAt", "text", "groupId", "result", "error"}


def test_failures(svc: Services, monkeypatch: pytest.MonkeyPatch) -> None:
    job = jobs.start(svc, dict(JOB_INPUT))
    stub = run(job["id"], monkeypatch, *[text_answer("no")] * 2)
    assert len(stub.calls) == 2  # one more try, no third
    assert fetch(job["id"])[1]["job"]["error"] == {"code": "ai_unreadable", "message": jobs.NO_IDEA}
    job = jobs.start(svc, dict(JOB_INPUT))
    run(job["id"], monkeypatch, denied())
    assert fetch(job["id"])[1]["job"]["error"]["code"] == "ai_not_connected"
    with pytest.raises(ApiError, match=r"switched on"):
        jobs.start(svc, dict(JOB_INPUT))


@pytest.mark.parametrize(
    ("error", "code", "counted"),
    [
        (
            lambda: anthropic.RateLimitError("busy", response=httpx2.Response(429, request=REQUEST), body=None),
            "ai_busy",
            0,
        ),
        (lambda: anthropic.APIConnectionError(request=REQUEST), "ai_unavailable", 0),
        (lambda: anthropic.APITimeoutError(request=REQUEST), "ai_timeout", 1),  # it may have been paid for
    ],
)
def test_an_idea_whose_call_failed_is_given_back(
    svc: Services, monkeypatch: pytest.MonkeyPatch, error: Any, code: str, counted: int
) -> None:
    job = jobs.start(svc, dict(JOB_INPUT))
    run(job["id"], monkeypatch, error())
    assert fetch(job["id"])[1]["job"]["error"]["code"] == code
    assert sum(svc.moods.take() is not None for _ in range(25)) == 20 - counted


def test_the_daily_limit_and_what_gives_one_back(svc: Services, lambdas: FakeLambda) -> None:
    lambdas.fail = True
    with pytest.raises(ApiError) as failed:
        jobs.start(svc, dict(JOB_INPUT))
    assert failed.value.code == "worker_unavailable"
    lambdas.fail = False
    for _ in range(20):
        jobs.start(svc, dict(JOB_INPUT))
    with pytest.raises(ApiError) as limit:
        jobs.start(svc, dict(JOB_INPUT))
    assert limit.value.code == "mood_daily_limit"
    other = svc.for_home("22222222-2222-4333-8444-555555555555")
    assert [other.moods.take() is not None for _ in range(6)] == [True] * 5 + [False]


def test_other_homes_cannot_use_up_the_first_homes_ideas(svc: Services) -> None:
    homes = [svc.for_home(f"22222222-2222-4333-8444-{i:012d}") for i in range(17)]
    taken = [sum(h.moods.take() is not None for _ in range(5)) for h in homes]
    assert taken == [5] * 16 + [0]  # 80 between them
    day = svc.moods.take()
    assert day is not None
    assert [svc.moods.take() is not None for _ in range(20)] == [True] * 19 + [False]  # 20, so 100 in all
    svc.moods.give_back(day)  # the first home's own: it gives the others nothing
    assert homes[16].moods.take() is None
    homes[0].moods.give_back(day)
    assert homes[16].moods.take() == day


def test_a_job_whose_worker_is_gone(svc: Services, clock: FakeClock) -> None:
    job = jobs.start(svc, dict(JOB_INPUT))
    clock.advance(1000)
    assert fetch(job["id"])[1]["job"]["error"]["code"] == "worker_timeout"
    assert fetch("m_0000000000000000")[0] == 404
