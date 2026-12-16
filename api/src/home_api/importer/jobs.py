"""Import jobs: the API records a job and invokes the worker Lambda asynchronously; the worker reads the images
with Claude, validates and clamps the answer, and stores the proposal and the token usage.

Room reads come two ways. `source: "room"` (docs/ROOM-PHOTOS.md, `POST /api/import/rooms/{id}/read`) reads the
room's kept photos, never deletes them, and writes the room's `lastRead` when it ends (importer/rooms.py). The old
scan route reads scan photos and deletes them once the read is done. With many photos the worker makes the
pictures smaller first (importer/images.py); with more than Claude takes in one request it reads them in passes
(`_read_room`, docs/ROOM-PHOTOS.md "Reads in passes").

Every way a job can fail stores a specific error code (docs/LAYOUT-IMPORT.md "Job errors"). A failure gives the job's
daily AI read back only when no model call can have been paid for (the worker never started, a picture was missing or
broken, the AI is not switched on, a queued job the worker never picked up). Once Bedrock may have been called, the
read stays counted, so the daily budget is a hard ceiling on paid reads however often a read fails and is retried.
"""

from __future__ import annotations

import json
import secrets
import traceback
from collections.abc import Callable
from typing import TYPE_CHECKING, Any, Literal

from home_api.clock import iso, parse_iso
from home_api.errors import ApiError
from home_api.importer import ai, images, limits, photos, proposals, rooms, scale
from home_api.importer.jpeg import jpeg_size
from home_api.log import logger

if TYPE_CHECKING:
    from home_api.services import Services

JobType = Literal["plan", "room"]

STOPPED = ("worker_timeout", "Reading stopped before it finished. Try again.")
BROKE = ("internal_error", "Something went wrong while reading. Try again.")


def new_id(prefix: str) -> str:
    return f"{prefix}_{secrets.token_hex(8)}"


def ai_ready(svc: Services) -> bool:
    """False for a while after Bedrock said the Claude models are not switched on for this AWS account."""
    off_at = svc.imports.ai_off_at()
    return off_at is None or svc.clock.now() - off_at >= limits.AI_OFF_RECHECK_SECONDS


def ai_models(svc: Services) -> tuple[str, str, str]:
    return limits.model_plan(svc.settings.bedrock_primary_model, svc.settings.bedrock_escalation_model)


def start_job(
    svc: Services, scan_id: str | None, job_type: JobType, job_input: dict[str, Any], job_id: str | None = None
) -> dict[str, Any]:
    """Record the job and hand it to the worker. `job_input["day"]`: the day its daily AI read counts on. A room
    read from the room photos page has no scan (`scan_id` None)."""
    now = iso(svc.clock.now())
    room = job_input.get("room")
    job: dict[str, Any] = {
        "id": job_id or new_id("j"),
        "scanId": scan_id,
        "roomId": room["id"] if job_type == "room" and isinstance(room, dict) else None,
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
        message = "Lumen could not start reading. Try again."
        _fail(svc, job, job_input, ("worker_unavailable", message), expect="queued", refund=True)
        raise ApiError(503, "worker_unavailable", message) from exc
    return job


def _fail(
    svc: Services,
    job: dict[str, Any],
    job_input: dict[str, Any],
    error: tuple[str, str],
    *,
    expect: str,
    refund: bool,
) -> bool:
    """Mark the job failed with a specific code, only while its stored status is still `expect` (so a job fails at
    most once). `refund`: give its daily AI read back; only when no model call can have been paid for."""
    job["updatedAt"] = iso(svc.clock.now())
    job["status"] = "failed"
    job["error"] = {"code": error[0], "message": error[1]}
    job["result"] = None
    if not svc.imports.save_job(job, expect=expect):
        return False
    day = job_input.get("day")
    if refund and isinstance(day, str):
        svc.imports.give_back_daily_read(day)
    rooms.finish_read(svc, job, job_input, refund=refund)
    return True


def expire_if_stale(svc: Services, job: dict[str, Any]) -> dict[str, Any]:
    """A job queued or running far longer than the worker may run has lost its worker (Lambda stopped it at its
    time limit, or the invoke never arrived): fail it with `worker_timeout`. Only a job still queued (never picked
    up, so no model call) gives its daily read back; a running one may already have called Bedrock."""
    if job["status"] not in ("queued", "running"):
        return job
    if svc.clock.now() - parse_iso(job["updatedAt"]) < limits.JOB_STALE_SECONDS:
        return job
    stale = dict(job)
    job_input = svc.imports.get_job_input(job["id"]) or {}
    if _fail(svc, stale, job_input, STOPPED, expect=job["status"], refund=job["status"] == "queued"):
        logger.warning("import job lost its worker", extra={"jobId": job["id"], "was": job["status"]})
        return stale
    return svc.imports.get_job(job["id"]) or job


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
    progress = {"ai": False}  # set just before the first model call: after that a failure keeps the read counted
    try:
        _run(svc, job, job_input, time_left, client_factory, progress)
    except Exception as exc:
        # Where it failed, but not the message: an exception's text can carry request details.
        where = traceback.format_list(traceback.extract_tb(exc.__traceback__)[-6:])
        logger.error("import job failed", extra={"errorType": type(exc).__name__, "jobId": job_id, "where": where})
        _fail(svc, job, job_input, BROKE, expect="running", refund=not progress["ai"])


def _run(
    svc: Services,
    job: dict[str, Any],
    job_input: dict[str, Any],
    time_left: Callable[[], float],
    client_factory: ai.ClientFactory,
    progress: dict[str, bool],
) -> None:
    models = ai_models(svc)
    bucket = svc.photos
    kept_photos = job_input.get("source") == "room"
    missing = ("no_photo", "A picture is missing. Take it again.")
    broken = ("bad_photo", "A picture could not be opened. Add it again.")
    pictures: list[bytes] = []
    captions: list[str] = []
    all_captions: list[str] = list(job_input.get("captions") or [])
    for i, object_key in enumerate(job_input["keys"]):
        data = bucket.read(object_key)
        if data is None:
            if kept_photos:
                continue  # the owner deleted that photo while the read waited: read the others
            _fail(svc, job, job_input, missing, expect="running", refund=True)
            return
        if jpeg_size(data) is None:
            _fail(svc, job, job_input, broken, expect="running", refund=True)
            return
        pictures.append(data)
        captions.append(all_captions[i] if i < len(all_captions) else "")
    if not pictures:
        _fail(svc, job, job_input, missing, expect="running", refund=True)
        return
    passes: list[list[bytes]] = [pictures]
    pass_captions: list[list[str]] | None = None
    if job["type"] == "room":
        groups = ai.passes(len(pictures))
        try:
            passes = [images.fit_for_read([pictures[i] for i in group]) for group in groups]
        except images.BadImage:
            _fail(svc, job, job_input, broken, expect="running", refund=True)
            return
        if kept_photos:
            # Captions count the photos actually sent ("Photo 3 of 24"); the API built them for the whole set.
            captions = [_renumber(c, i, len(pictures)) for i, c in enumerate(captions)]
            pass_captions = [[captions[i] for i in group] for group in groups]
            job_input["photosRead"] = len(pictures)

    progress["ai"] = True
    if job["type"] == "plan":
        size = jpeg_size(pictures[0])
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
            images=pictures,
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
        openings = list(job_input.get("openings") or [])
        outcome, seen = _read_room(job_input, openings, passes, pass_captions, models, time_left, client_factory)
        result = None
        if isinstance(outcome.raw, proposals.RawRoom):
            result = proposals.room_proposal(outcome.raw, room["id"], room["polygon"], job_input["ceilingCm"], openings)
            if kept_photos:
                job_input["photosRead"] = seen

    job["model"] = outcome.model
    job["attempts"] = outcome.attempts
    job["usage"] = outcome.usage.as_dict()
    if job.get("scanId"):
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
        error = (outcome.error_code or "ai_unreadable", outcome.error_message or "Try again.")
        # Free only when no model call was made (out of time before the first) or the model refused us outright
        # (not switched on): timeouts, throttles and unreadable answers come after calls that may be billed.
        unpaid = outcome.usage.calls == 0 and (outcome.attempts == 0 or outcome.error_code == "ai_not_connected")
        _fail(svc, job, job_input, error, expect="running", refund=unpaid)
        return
    job["result"] = result
    job["status"] = "done"
    job["updatedAt"] = iso(svc.clock.now())
    if not svc.imports.save_job(job, expect="running"):
        return  # already marked as lost (worker_timeout) by a status poll
    if kept_photos:
        rooms.finish_read(svc, job, job_input)  # kept photos stay: they are the room's
    elif job["type"] == "room":
        # Scan photos read through the old scan route have done their job: delete them now rather than waiting for
        # the 30-day rule. Only keys under scans/ ever get here.
        bucket.delete([k for k in job_input["keys"] if k.startswith("scans/")])


def _read_room(
    job_input: dict[str, Any],
    openings: list[dict[str, Any]],
    passes: list[list[bytes]],
    captions: list[list[str]] | None,
    models: tuple[str, str, str],
    time_left: Callable[[], float],
    client_factory: ai.ClientFactory,
) -> tuple[ai.ReadOutcome, int]:
    """A room read in one pass or several (`ai.passes`), the time left split evenly over them. The outcome of the
    last pass that answered, with the usage and attempts of every pass, and how many photos its answer has seen. A
    later pass that fails leaves the answer so far: its photos were read and paid for."""
    room = job_input["room"]
    usage = ai.Usage()
    share = (time_left() - limits.WORKER_RESERVE_SECONDS) / len(passes)
    answer: ai.ReadOutcome | None = None
    seen = attempts = 0
    for k, pictures in enumerate(passes):
        prompt = ai.room_prompt(
            room["name"],
            room["archetype"],
            room["polygon"],
            job_input["ceilingCm"],
            len(pictures),
            openings,
            captioned=captions is not None,
        )
        if answer is not None:
            assert answer.raw is not None  # only an answer that validated is kept
            prompt += "\n\n" + ai.refine_prompt(answer.raw, seen, len(pictures))
        reserve = (len(passes) - 1 - k) * share  # kept for the passes after this one

        def left(reserve: float = reserve) -> float:
            return time_left() - reserve

        outcome = ai.read(
            client_factory=client_factory,
            models=models,
            tool=proposals.ROOM_TOOL,
            raw_model=proposals.RawRoom,
            prompt=prompt,
            images=pictures,
            captions=captions[k] if captions is not None else None,
            time_left=left,
            usage=usage,
        )
        attempts += outcome.attempts
        if not isinstance(outcome.raw, proposals.RawRoom):
            if answer is None:
                return outcome, 0
            logger.warning(
                "room read pass failed, kept the answer so far",
                extra={"pass": k + 1, "passes": len(passes), "errorCode": outcome.error_code},
            )
            break
        answer = outcome
        seen += len(pictures)
    assert answer is not None
    answer.attempts = attempts
    return answer, seen


def _renumber(text: str, index: int, count: int) -> str:
    """'Photo 3 of 24. …' with the numbers of the photos actually sent (some may have been deleted meanwhile)."""
    if text.startswith("Photo ") and ". " in text:
        return f"Photo {index + 1} of {count}." + text[text.index(". ") + 1 :]
    if text.startswith("Photo ") and text.endswith("."):
        return f"Photo {index + 1} of {count}."
    return text


def scan_or_404(svc: Services, scan_id: str) -> dict[str, Any]:
    if not photos.ID_PATTERN.match(scan_id) or not scan_id.startswith("s_"):
        raise ApiError(404, "no_scan", "That scan was not found. Start again.")
    scan = svc.imports.get_scan(scan_id)
    if scan is None:
        raise ApiError(404, "no_scan", "That scan was not found. Start again.")
    return scan
