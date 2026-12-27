"""Lambda entry point of the import worker: `home_api.importer.worker.handler`.

Invoked asynchronously by the API with `{"importJobId": "j_...", "home": "..."}` (Lambda retries are off in Terraform; a
job that fails is marked failed and the owner can start it again). Up to 10 minutes per job. An id that starts with
`m_` is a mood idea (home_api/mood/job.py, docs/HUE.md "Describe a mood"): the same worker, role and model.
"""

from __future__ import annotations

from typing import Any

from aws_lambda_powertools.utilities.typing import LambdaContext

from home_api.homes import DEFAULT_HOME, check_home
from home_api.importer import ai
from home_api.importer.jobs import run_job
from home_api.log import logger
from home_api.mood.job import run_job as run_mood
from home_api.services import get_services

# Tests swap this for a stub.
client_factory: ai.ClientFactory = ai.default_client_factory


# Never log the event or the context's client data; the job id is the only input.
@logger.inject_lambda_context(log_event=False, clear_state=True)
def handler(event: dict[str, Any], context: LambdaContext) -> dict[str, Any]:
    job_id = event.get("importJobId") if isinstance(event, dict) else None
    if not isinstance(job_id, str) or not job_id.startswith(("j_", "m_")) or len(job_id) > 40:
        logger.warning("worker called without a job id")
        return {"ok": False}
    try:  # a job started before homes had ids is the default home's
        home = check_home(str(event.get("home") or DEFAULT_HOME))
    except ValueError:
        logger.warning("worker called with a bad home")
        return {"ok": False}
    run = run_mood if job_id.startswith("m_") else run_job
    run(get_services().for_home(home), job_id, lambda: context.get_remaining_time_in_millis() / 1000, client_factory)
    return {"ok": True}
