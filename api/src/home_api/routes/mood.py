"""POST /api/mood and GET /api/mood/{id} (CONTRACT.md v1.29, docs/HUE.md "Describe a mood")."""

from __future__ import annotations

from typing import Any

from aws_lambda_powertools.event_handler import Response
from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter

from home_api.automations.steps import resolve
from home_api.errors import ApiError
from home_api.models import AutoTargets, MoodRequest
from home_api.mood import job as jobs
from home_api.mood import model
from home_api.routes.common import home, json_response, parse_body
from home_api.routes.hue_common import home_state, path_id

router = APIGatewayHttpRouter()


@router.post("/api/mood")
def ask_mood() -> Response[str]:
    svc = home(router)
    req = parse_body(router, MoodRequest)
    state = home_state(svc)
    lamps = state["lights"]
    if req.group_id is not None and req.group_id != "home":
        zones = svc.prefs.zones()
        if req.group_id not in zones and req.group_id not in {
            g["id"] for g in [*state["rooms"], *state.get("hueZones", [])]
        }:
            raise ApiError(404, "not_found", "No such room or group of lamps.")
        lamps = resolve(state, zones, AutoTargets(group_ids=[req.group_id], light_ids=[]))
    if not lamps:
        raise ApiError(400, "invalid_request", "There are no lamps there.")
    group_id = None if req.group_id == "home" else req.group_id
    job = jobs.start(
        svc,
        {
            "text": req.text,
            "groupId": group_id,
            "wholeHome": group_id is None and len(lamps) <= model.MOOD_LAMPS_MAX,
            "timeZone": req.time_zone,
            "lamps": model.facts(state, lamps),
        },
    )
    return json_response(202, {"job": jobs.public(job)})


@router.get("/api/mood/<job_id>")
def get_mood(job_id: str) -> dict[str, Any]:
    svc = home(router)
    path_id(job_id)
    found = svc.moods.get(job_id)
    if found is None:
        raise ApiError(404, "no_job", "That idea was not found. Ask again.")
    return {"job": jobs.public(jobs.expire_if_stale(svc, *found))}
