"""A mood job: the API records it and invokes the import worker; the worker asks Claude and stores the answer
(docs/HUE.md "Describe a mood"). The day's idea is given back when no model call can have been paid for: the worker
never started, or Bedrock refused, was busy or could not be reached. A call that timed out may have been paid for."""

from __future__ import annotations

import json
import traceback
from collections.abc import Callable
from typing import TYPE_CHECKING, Any

from home_api.clock import iso, parse_iso
from home_api.errors import ApiError
from home_api.importer import ai, limits
from home_api.importer.jobs import BROKE, STOPPED, ai_models, ai_ready
from home_api.importer.photos import new_id
from home_api.log import logger
from home_api.mood import model

if TYPE_CHECKING:
    from home_api.services import Services

NO_IDEA = "Lumen couldn't make an idea from that. Try other words."


def daily_limit() -> ApiError:
    return ApiError(429, "mood_daily_limit", "That is all the ideas for today. More tomorrow.")


def start(svc: Services, job_input: dict[str, Any]) -> dict[str, Any]:
    """Record the job and hand it to the worker. `job_input`: text, groupId, wholeHome, timeZone, lamps."""
    if not ai_ready(svc):
        raise ApiError(409, "ai_not_connected", ai.NOT_ENABLED)
    day = svc.moods.take()
    if day is None:
        raise daily_limit()
    now = iso(svc.clock.now())
    job: dict[str, Any] = {
        "id": new_id("m"),
        "status": "queued",
        "createdAt": now,
        "updatedAt": now,
        "text": job_input["text"],
        "groupId": job_input["groupId"],
        "result": None,
        "error": None,
    }
    job_input = {**job_input, "day": day}
    svc.moods.create(job, job_input)
    try:
        svc.lambdas.invoke(
            FunctionName=svc.settings.import_worker_function,
            InvocationType="Event",
            Payload=json.dumps({"importJobId": job["id"], "home": svc.home}).encode(),
        )
    except Exception as exc:
        logger.warning("worker invoke failed", extra={"errorType": type(exc).__name__})
        message = "Lumen could not start thinking. Try again."
        _fail(svc, job, job_input, ("worker_unavailable", message), expect="queued", refund=True)
        raise ApiError(503, "worker_unavailable", message) from exc
    return job


def public(job: dict[str, Any]) -> dict[str, Any]:
    """MoodJob as the contract has it."""
    return {k: job[k] for k in ("id", "status", "createdAt", "text", "groupId", "result", "error")}


def _fail(
    svc: Services,
    job: dict[str, Any],
    job_input: dict[str, Any],
    error: tuple[str, str],
    *,
    expect: str,
    refund: bool,
) -> bool:
    job.update(status="failed", updatedAt=iso(svc.clock.now()), result=None)
    job["error"] = {"code": error[0], "message": error[1]}
    if not svc.moods.save(job, expect):
        return False
    if refund and isinstance(job_input.get("day"), str):
        svc.moods.give_back(job_input["day"])
    return True


def expire_if_stale(svc: Services, job: dict[str, Any], job_input: dict[str, Any]) -> dict[str, Any]:
    """A job whose worker is long gone fails with `worker_timeout` (as importer/jobs.expire_if_stale)."""
    if job["status"] not in ("queued", "running"):
        return job
    if svc.clock.now() - parse_iso(job["updatedAt"]) < limits.JOB_STALE_SECONDS:
        return job
    stale = dict(job)
    if _fail(svc, stale, job_input, STOPPED, expect=job["status"], refund=job["status"] == "queued"):
        return stale
    found = svc.moods.get(job["id"])
    return found[0] if found else job


def run_job(svc: Services, job_id: str, time_left: Callable[[], float], client_factory: ai.ClientFactory) -> None:
    """Run one queued job. Safe to call twice: only the call that moves it from queued to running does work."""
    found = svc.moods.get(job_id)
    if found is None or found[0]["status"] != "queued":
        return
    job, job_input = found
    job.update(status="running", updatedAt=iso(svc.clock.now()))
    if not svc.moods.save(job, "queued"):
        return
    asked = False
    began = svc.clock.now()
    first, *_, last = ai_models(svc)

    def mood_time_left() -> float:
        """The worker's time, cut to what the app will wait for (ai.read keeps its own reserve off this)."""
        spent = svc.clock.now() - began
        return min(time_left(), limits.MOOD_SECONDS + limits.WORKER_RESERVE_SECONDS - spent)

    try:
        lamps = job_input["lamps"]
        asked = True
        outcome = ai.read(
            client_factory=client_factory,
            models=(first, last),
            effort=limits.MOOD_EFFORT,
            max_tokens=limits.MOOD_MAX_OUTPUT_TOKENS,
            sdk_retries=limits.MOOD_SDK_RETRIES,
            tool=model.TOOL,
            raw_model=model.RawMood,
            prompt=model.prompt(job_input["text"], lamps),
            images=[],
            time_left=mood_time_left,
            system=model.SYSTEM,
        )
        if outcome.error_code == "ai_not_connected":
            svc.imports.set_ai_off()
        elif outcome.usage.calls:
            svc.imports.clear_ai_off()
        logger.info("mood job usage", extra={"jobId": job_id, "model": outcome.model, **outcome.usage.as_dict()})
        found_result = None
        if isinstance(outcome.raw, model.RawMood):
            found_result = model.result(
                outcome.raw,
                lamps,
                job_id=job_id,
                group_id=job_input["groupId"],
                whole_home=job_input["wholeHome"],
                time_zone=job_input["timeZone"],
            )
        if found_result is None:
            if outcome.raw is not None or outcome.error_code in (None, "ai_unreadable"):
                error = ("ai_unreadable", NO_IDEA)
            else:
                error = (outcome.error_code, outcome.error_message or NO_IDEA)
            # No answer at all: Bedrock charges nothing for a call it refused or never got, but may for one it was still
            # working on when we gave up.
            unpaid = outcome.usage.calls == 0 and (outcome.attempts == 0 or outcome.error_code != "ai_timeout")
            _fail(svc, job, job_input, error, expect="running", refund=unpaid)
            return
        job.update(status="done", updatedAt=iso(svc.clock.now()), result=found_result)
        svc.moods.save(job, "running")
    except Exception as exc:
        # Where it failed, but not the message: an exception's text can carry request details.
        where = traceback.format_list(traceback.extract_tb(exc.__traceback__)[-6:])
        logger.error("mood job failed", extra={"errorType": type(exc).__name__, "jobId": job_id, "where": where})
        _fail(svc, job, job_input, BROKE, expect="running", refund=not asked)
