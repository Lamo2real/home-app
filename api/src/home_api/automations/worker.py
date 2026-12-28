"""One tick of every home's automations (docs/HUE.md "Automations on the server"). The daylight Lambda calls `tick`
every minute, before daylight (home_api/daylight/worker.py). Hue is asked only when something is due or running."""

from __future__ import annotations

import json
from collections.abc import Callable
from functools import partial
from typing import Any

from aws_lambda_powertools.utilities.typing import LambdaContext

from home_api.automations.run import Engine, Entry, Port, done_for_good
from home_api.clock import utc_day
from home_api.daylight.worker import site_of
from home_api.homes import DEFAULT_HOME
from home_api.log import logger
from home_api.models import Automation
from home_api.services import Services

# A home's Hue calls a UTC day (docs/HUE.md "Automations on the server" has the sums). A busy day is under 1000: the
# day's light 300 to 400 (one look in five minutes), a half-hour fade of 20 lamps one by one about 130, a schedule or a
# timer a few. Hue allows the whole app 50 000. The second number is kept for switching lamps off and for timers, so the
# ceiling never leaves lamps on.
DAILY_HUE_CALLS = 2000
ENDING_HUE_CALLS = 1000
HOME_SECONDS = 30.0  # do not start another home with less left


def calls_today(state: dict[str, Any], today: str) -> int:
    calls = state.get("calls")
    if isinstance(calls, dict) and calls.get("day") == today:
        return int(calls.get("n") or 0)
    return 0


def run_home(svc: Services, port_factory: Callable[[], Port]) -> str:
    """One home's tick. The word for the log."""
    store = svc.automations
    automations = store.load()
    if not automations:
        return "none"
    if not any(a.enabled for a in automations) and not _running(store.state()):
        return "off"
    if svc.tokens.load() is None:
        return "no_hue"
    if not store.take_lease():
        return "busy"
    try:
        _tick(svc, port_factory)
    finally:
        store.release_lease()
    return "ran"


def _running(state: dict[str, Any]) -> bool:
    entries = state.get("entries")
    return isinstance(entries, dict) and any(e.get("run") for e in entries.values())


def _tick(svc: Services, port_factory: Callable[[], Port]) -> None:
    store = svc.automations
    automations = store.load()
    state = store.state()
    now = svc.clock.now()
    today = utc_day(now)
    entries = {k: Entry.from_json(v) for k, v in (state.get("entries") or {}).items()}
    port = port_factory()
    engine = Engine(
        port,
        now,
        site_of(svc),
        svc.prefs.zones(),
        used=calls_today(state, today),
        limit=DAILY_HUE_CALLS,
        reserve=ENDING_HUE_CALLS,
    )
    touched: dict[str, tuple[float, Entry]] = {}
    finished: set[str] = set()
    for auto in automations:
        entry = entries.get(auto.id) or Entry()
        # As text: a step changes `run` in place, and that must be seen and kept.
        before, stamp = json.dumps(entry.to_json()), entry.stamp
        try:  # one automation's trouble never stops the others
            engine.tick(auto, entry)
        except Exception as exc:
            logger.exception("automation failed", extra={"errorType": type(exc).__name__, "kind": auto.kind})
            continue
        if json.dumps(entry.to_json()) != before:
            touched[auto.id] = (stamp, entry)
        if done_for_good(auto, entry):
            finished.add(auto.id)

    if not touched and not finished and not port.calls:
        return
    ids = {a.id for a in automations}
    kept: set[str] = set()

    def merge(doc: dict[str, Any]) -> None:
        saved = dict(doc.get("entries") or {})
        kept.clear()
        for auto_id, (stamp, entry) in touched.items():
            # The app changed it while this run was going: the app's word stands.
            if float((saved.get(auto_id) or {}).get("stamp") or 0.0) == stamp:
                saved[auto_id] = entry.to_json()
                kept.add(auto_id)
        doc["entries"] = {k: v for k, v in saved.items() if k in ids or k not in entries}
        doc["calls"] = {"day": today, "n": calls_today(doc, today) + port.calls}

    store.update_state(merge)
    off = {auto_id for auto_id in finished if auto_id in kept or auto_id not in touched}
    if off:

        def disable(current: list[Automation]) -> list[Automation]:
            return [a.model_copy(update={"enabled": False}) if a.id in off else a for a in current]

        store.change(disable)


def tick(shared: Services, context: LambdaContext, port_factory: Callable[[Services], Port]) -> None:
    """Every home with an automation on, and the first one."""
    homes = shared.for_home(DEFAULT_HOME).automations.homes()
    for done, home in enumerate(homes):
        if context.get_remaining_time_in_millis() < HOME_SECONDS * 1000:
            logger.warning("automations ran out of time", extra={"homes": len(homes), "done": done})
            break
        svc = shared.for_home(home)
        try:  # one home's trouble never stops the others
            word = run_home(svc, partial(port_factory, svc))
        except Exception as exc:
            logger.exception("automation home failed", extra={"errorType": type(exc).__name__, "home": home})
            continue
        if word not in ("none", "off"):
            logger.info("automation run", extra={"home": home, "phase": word})
