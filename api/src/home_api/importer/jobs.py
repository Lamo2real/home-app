"""Import jobs: the API records a job and invokes the worker Lambda asynchronously; the worker reads the images
with Claude, validates and clamps the answer, stores the proposal and the token usage, and deletes room photos.
"""

from __future__ import annotations

import json
import secrets
import traceback
from collections.abc import Callable
from typing import TYPE_CHECKING, Any, Literal

from home_api.clock import iso
from home_api.errors import ApiError
from home_api.importer import ai, limits, photos, proposals, scale
from home_api.importer.jpeg import jpeg_size
from home_api.log import logger

if TYPE_CHECKING:
    from home_api.services import Services

JobType = Literal["plan", "room"]


def new_id(prefix: str) -> str:
    return f"{prefix}_{secrets.token_hex(8)}"


def ai_ready(svc: Services) -> bool:
    """False for a while after Bedrock said the Claude models are not switched on for this AWS account."""
    off_at = svc.imports.ai_off_at()
    return off_at is None or svc.clock.now() - off_at >= limits.AI_OFF_RECHECK_SECONDS


def ai_models(svc: Services) -> tuple[str, str, str]:
    return limits.model_plan(svc.settings.bedrock_primary_model, svc.settings.bedrock_escalation_model)


def start_job(svc: Services, scan_id: str, job_type: JobType, job_input: dict[str, Any]) -> dict[str, Any]:
    now = iso(svc.clock.now())
    job: dict[str, Any] = {
        "id": new_id("j"),
        "scanId": scan_id,
        "type": job_type,
        "status": "queued",
        "createdAt": now,
        "updatedAt": now,
        "model": None,
        "attempts": 0,
        "usage": {"inputTokens": 0, "outputTokens": 0, "calls": 0},
        "result": None,
        "error": None,
    }
    svc.imports.create_job(job, job_input)
    try:
        svc.lambdas.invoke(
            FunctionName=svc.settings.import_worker_function,
            InvocationType="Event",
            Payload=json.dumps({"importJobId": job["id"]}).encode(),
        )
    except Exception as exc:
        logger.warning("worker invoke failed", extra={"errorType": type(exc).__name__})
        _finish(svc, job, error=("internal_error", "Lumen could not start reading. Try again."))
        raise ApiError(503, "worker_unavailable", "Lumen could not start reading. Try again.") from exc
    return job


def _finish(svc: Services, job: dict[str, Any], *, error: tuple[str, str] | None = None) -> None:
    job["updatedAt"] = iso(svc.clock.now())
    if error:
        job["status"] = "failed"
        job["error"] = {"code": error[0], "message": error[1]}
        job["result"] = None
    else:
        job["status"] = "done"
    svc.imports.save_job(job)


def run_job(svc: Services, job_id: str, time_left: Callable[[], float], client_factory: ai.ClientFactory) -> None:
    """Run one queued job. Safe to call twice: only the call that moves it from queued to running does work."""
    job = svc.imports.get_job(job_id)
    job_input = svc.imports.get_job_input(job_id)
    if job is None or job_input is None or job["status"] != "queued":
        return
    job["status"] = "running"
    job["updatedAt"] = iso(svc.clock.now())
    if not svc.imports.save_job(job, expect="queued"):
        return
    try:
        _run(svc, job, job_input, time_left, client_factory)
    except Exception as exc:
        # Where it failed, but not the message: an exception's text can carry request details.
        where = traceback.format_list(traceback.extract_tb(exc.__traceback__)[-6:])
        logger.error("import job failed", extra={"errorType": type(exc).__name__, "jobId": job_id, "where": where})
        _finish(svc, job, error=("internal_error", "Something went wrong. Try again."))


def _run(
    svc: Services,
    job: dict[str, Any],
    job_input: dict[str, Any],
    time_left: Callable[[], float],
    client_factory: ai.ClientFactory,
) -> None:
    models = ai_models(svc)
    bucket = svc.photos
    images: list[bytes] = []
    for object_key in job_input["keys"]:
        data = bucket.read(object_key)
        if data is None or jpeg_size(data) is None:
            _finish(svc, job, error=("no_photo", "A picture is missing. Take it again."))
            return
        images.append(data)

    if job["type"] == "plan":
        size = jpeg_size(images[0])
        assert size is not None
        width, height = size
        # The owner's scale line when they drew one; else the scale comes from the plan itself (importer/scale.py).
        owner = job_input.get("scale")
        owner_cm_per_px = float(owner["cm"]) / float(owner["pxLength"]) if owner else None
        page = job_input.get("page")
        page_mm = (float(page["widthMm"]), float(page["heightMm"])) if page else None
        outcome = ai.read(
            client_factory=client_factory,
            models=models,
            tool=proposals.PLAN_TOOL,
            raw_model=proposals.RawPlan,
            prompt=ai.plan_prompt(width, height, owner_cm_per_px),
            images=images,
            time_left=time_left,
        )
        result = None
        if isinstance(outcome.raw, proposals.RawPlan):
            found = (
                scale.owner_scale(owner_cm_per_px)
                if owner_cm_per_px
                else proposals.plan_scale(outcome.raw, width, height, page_mm)
            )
            result = proposals.plan_proposal(outcome.raw, width, height, float(found["cmPerPx"]), found)
            logger.info(
                "plan scale",
                extra={"source": found["source"], "confidence": found["confidence"], "readings": found["readings"]},
            )
    else:
        room = job_input["room"]
        outcome = ai.read(
            client_factory=client_factory,
            models=models,
            tool=proposals.ROOM_TOOL,
            raw_model=proposals.RawRoom,
            prompt=ai.room_prompt(
                room["name"], room["archetype"], room["polygon"], job_input["ceilingCm"], len(images)
            ),
            images=images,
            time_left=time_left,
        )
        result = (
            proposals.room_proposal(outcome.raw, room["id"], room["polygon"], job_input["ceilingCm"])
            if isinstance(outcome.raw, proposals.RawRoom)
            else None
        )

    job["model"] = outcome.model
    job["attempts"] = outcome.attempts
    job["usage"] = outcome.usage.as_dict()
    svc.imports.add_usage(job["scanId"], job["usage"])
    if outcome.error_code == "ai_not_connected":
        svc.imports.set_ai_off()
    elif outcome.usage.calls:
        svc.imports.clear_ai_off()  # a model answered: the AI is on
    logger.info(
        "import job usage",
        extra={"jobId": job["id"], "type": job["type"], "model": outcome.model, **job["usage"]},
    )
    if result is None:
        _finish(svc, job, error=(outcome.error_code or "ai_unreadable", outcome.error_message or "Try again."))
        return
    job["result"] = result
    _finish(svc, job)
    if job["type"] == "room":
        # The photos have done their job: delete them now rather than waiting for the 30-day rule.
        bucket.delete(list(job_input["keys"]))


def scan_or_404(svc: Services, scan_id: str) -> dict[str, Any]:
    if not photos.ID_PATTERN.match(scan_id) or not scan_id.startswith("s_"):
        raise ApiError(404, "no_scan", "That scan was not found. Start again.")
    scan = svc.imports.get_scan(scan_id)
    if scan is None:
        raise ApiError(404, "no_scan", "That scan was not found. Start again.")
    return scan
