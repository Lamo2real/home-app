"""The automations made in the Hue app (`behavior_instance`): Lumen lists, switches and deletes them, and never reads
or edits what they do (docs/HUE.md "Automations on the server"). Pure."""

from __future__ import annotations

from typing import Any

from home_api.models import BridgeAutomationOut

BEHAVIOUR_TYPE = "behavior_instance"


def bridge_automations(resources: list[dict[str, Any]]) -> list[BridgeAutomationOut]:
    out: list[BridgeAutomationOut] = []
    for item in resources:
        if not isinstance(item.get("id"), str):
            continue
        meta = item.get("metadata")
        name = meta.get("name") if isinstance(meta, dict) else None
        status = item.get("status")
        out.append(
            {
                "id": item["id"],
                "name": str(name or "Automation"),
                "enabled": bool(item.get("enabled")),
                "status": str(status) if isinstance(status, str) else None,
            }
        )
    return out
