"""Claude reads the plan or the room photos (Anthropic Messages API, vision + one strict tool).

- Images go in as base64 JPEG blocks; the answer must be one call of the strict tool.
- `claude-sonnet-5-5` first. When its answer fails validation twice, one more try on `claude-opus-5-5`.
- Every call's token usage is added up and returned, also when the read fails, so the job can record it.
- The API key is passed to the SDK client only. It is never logged, stored with the job, or returned; error
  messages from the SDK are not logged either (only their type), since they can echo request details.
"""

from __future__ import annotations

import base64
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Any

import anthropic
from pydantic import BaseModel, ValidationError

from home_api.importer import limits
from home_api.log import logger

# Builds an SDK client for a key. Tests pass a stub with the same `beta.messages.create`.
ClientFactory = Callable[[str, float], Any]


def default_client_factory(api_key: str, timeout: float) -> Any:
    return anthropic.Anthropic(api_key=api_key, timeout=timeout, max_retries=limits.SDK_MAX_RETRIES)


@dataclass
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0
    calls: int = 0

    def add(self, usage: Any) -> None:
        self.calls += 1
        if usage is None:
            return
        self.input_tokens += sum(
            int(getattr(usage, name, 0) or 0)
            for name in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")
        )
        self.output_tokens += int(getattr(usage, "output_tokens", 0) or 0)

    def as_dict(self) -> dict[str, int]:
        return {"inputTokens": self.input_tokens, "outputTokens": self.output_tokens, "calls": self.calls}


@dataclass
class ReadOutcome:
    raw: BaseModel | None
    model: str | None
    attempts: int
    usage: Usage = field(default_factory=Usage)
    error_code: str | None = None
    error_message: str | None = None


SYSTEM = (
    "You help a home owner copy their real home into a lighting app called Lumen. "
    "Report only what you can actually see. Never invent rooms, walls, furniture or lamps; when something "
    "is unclear, leave it out and say so in notes. Answer by calling the one tool you are given, once."
)


def image_block(jpeg: bytes) -> dict[str, Any]:
    return {
        "type": "image",
        "source": {"type": "base64", "media_type": "image/jpeg", "data": base64.standard_b64encode(jpeg).decode()},
    }


def plan_prompt(width_px: int, height_px: int, cm_per_px: float) -> str:
    return (
        f"This is a floor plan image, {width_px} x {height_px} pixels as uploaded. "
        f"The owner measured the scale: 1 pixel is about {cm_per_px:.3f} cm. "
        "Find every wall (outside and inside) as straight centre-line segments, every door and window in "
        "them, and every room with its name and kind. Give coordinates in pixels of the image as you see "
        "it, origin top-left. Use submit_plan."
    )


def room_prompt(name: str, archetype: str, polygon: Sequence[Sequence[float]], ceiling_cm: float, photos: int) -> str:
    corners = ", ".join(f"({x:g}, {z:g})" for x, z in polygon)
    kinds = ", ".join(limits.FURNITURE_KINDS)
    lamps = ", ".join(limits.LAMP_KINDS)
    return (
        f'These {photos} photos show one room: "{name}" ({archetype}). Its floor outline in centimetres, '
        f"plan coordinates (x right, y down the plan), is: {corners}. The ceiling is about {ceiling_cm:g} cm. "
        f"List the furniture you can see, each with a kind from: {kinds} (use 'other' for anything else), its "
        "size in cm, and its centre on the plan. List the lamps you can see as one of these light types: "
        f"{lamps}, with the mount point in cm. Only fill fields that apply to a lamp's kind; use null for the "
        "others. Use submit_room."
    )


def _tool_input(message: Any, tool_name: str) -> Any:
    for block in getattr(message, "content", None) or []:
        if getattr(block, "type", None) == "tool_use" and getattr(block, "name", None) == tool_name:
            return block.input
    return None


def read(
    *,
    api_key: str,
    client_factory: ClientFactory,
    tool: dict[str, Any],
    raw_model: type[BaseModel],
    prompt: str,
    images: Sequence[bytes],
    time_left: Callable[[], float],
) -> ReadOutcome:
    """Ask until the answer validates: Sonnet, Sonnet, then Opus. Never raises for an AI problem."""
    usage = Usage()
    content: list[dict[str, Any]] = [image_block(img) for img in images]
    content.append({"type": "text", "text": prompt})
    retry_note = ""
    model: str | None = None
    for attempt, model in enumerate(limits.MODEL_PLAN, start=1):
        remaining = time_left() - limits.WORKER_RESERVE_SECONDS
        if remaining < 20:
            return ReadOutcome(None, model, attempt - 1, usage, "ai_unavailable", "The AI took too long. Try again.")
        timeout = min(limits.CALL_TIMEOUT_SECONDS, remaining / (limits.SDK_MAX_RETRIES + 1))
        messages: list[dict[str, Any]] = [{"role": "user", "content": content}]
        if retry_note:
            messages = [{"role": "user", "content": [*content, {"type": "text", "text": retry_note}]}]
        try:
            client = client_factory(api_key, timeout)
            message = client.beta.messages.create(
                model=model,
                max_tokens=limits.MAX_OUTPUT_TOKENS,
                system=SYSTEM,
                messages=messages,
                tools=[tool],
                tool_choice={"type": "auto"},  # forced tool use is refused on these models; the prompt asks for it
                output_config={"effort": limits.EFFORT},
                # On a safety decline the API retries on a fallback model inside the same call.
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
            )
        except anthropic.AuthenticationError:
            logger.warning("ai call failed", extra={"errorType": "AuthenticationError", "model": model})
            message_text = "The AI key did not work. Ask the owner to connect the AI."
            return ReadOutcome(None, model, attempt, usage, "ai_not_connected", message_text)
        except (anthropic.APIStatusError, anthropic.APIConnectionError) as exc:
            # After the SDK's own retries. Log the type and status only: never the message or the request.
            status = getattr(exc, "status_code", None)
            logger.warning("ai call failed", extra={"errorType": type(exc).__name__, "status": status, "model": model})
            message_text = "The AI could not be reached. Try again soon."
            return ReadOutcome(None, model, attempt, usage, "ai_unavailable", message_text)
        usage.add(getattr(message, "usage", None))
        stop = getattr(message, "stop_reason", None)
        problem: str
        if stop == "refusal":
            problem = "refused"
        elif stop == "max_tokens":
            problem = "too long"
        else:
            data = _tool_input(message, tool["name"])
            if data is None:
                problem = "no tool call"
            else:
                try:
                    return ReadOutcome(raw_model.model_validate(data), model, attempt, usage)
                except ValidationError as exc:
                    problem = f"{exc.error_count()} schema errors"
        logger.info("ai answer not usable", extra={"model": model, "attempt": attempt, "problem": problem})
        retry_note = (
            f"Your last answer could not be used ({problem}). Call {tool['name']} once, with every field filled "
            "exactly as the schema says."
        )
    return ReadOutcome(
        None, model, len(limits.MODEL_PLAN), usage, "ai_unreadable", "The AI could not read this. Try clearer pictures."
    )
