"""Claude reads the plan or the room photos (Claude on Amazon Bedrock, vision + one strict tool).

- Calls go to Bedrock's `bedrock-runtime` InvokeModel API through the Anthropic SDK's `AnthropicBedrock`
  client, signed with the worker Lambda's IAM role. There is no API key or secret anywhere.
- The model ids are cross-region inference profiles (config, set by Terraform). Fable 5.2 has only a global
  profile, so requests may be processed outside the EU (owner decision 2026-12-13).
- Images go in as base64 JPEG blocks, each after its caption when there is one (where the photo was taken and
  why: docs/ROOM-PHOTOS.md "Prompt"); the answer must be one call of the strict tool.
- Claude Fable 5.2 at high effort (thinking is always on for it; no `thinking` field is sent). When the
  primary model's answer fails validation twice (a refusal counts), one more try on the escalation model.
  Bedrock has no server-side `fallbacks`, so this retry is the fallback.
- Claude takes at most 100 images in one request. A room read of more photos goes in passes (`passes`): the
  first reads its share of the photos, each later one gets the next share and the answer so far to check and
  complete (`refine_prompt`), so the last answer has seen every photo (docs/ROOM-PHOTOS.md "Reads in passes").
- Every call's token usage is added up and returned, also when the read fails, so the job can record it.
- Error messages from the SDK are never logged (only their type and status): they can echo request details.
"""

from __future__ import annotations

import base64
import json
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol

import anthropic
from anthropic.types import (
    ContentBlockParam,
    ImageBlockParam,
    Message,
    MessageParam,
    OutputConfigParam,
    ToolChoiceParam,
    ToolParam,
    ToolUseBlock,
)
from anthropic.types import Usage as ApiUsage
from pydantic import BaseModel, ValidationError

from home_api.importer import limits, outline
from home_api.log import logger


class Messages(Protocol):
    """The one SDK call a read makes (`anthropic.AnthropicBedrock().messages`)."""

    def create(
        self,
        *,
        model: str,
        max_tokens: int,
        system: str,
        messages: Iterable[MessageParam],
        tools: Iterable[ToolParam],
        tool_choice: ToolChoiceParam,
        output_config: OutputConfigParam,
    ) -> Message: ...


class Client(Protocol):
    @property
    def messages(self) -> Messages: ...


# Builds an SDK client for one call's timeout and SDK retries. Tests pass a stub with the same `messages.create`.
ClientFactory = Callable[[float, int], Client]

NOT_ENABLED = "The AI isn't switched on in AWS yet."
TOO_SLOW = "The AI took too long. Try again."


def default_client_factory(timeout: float, max_retries: int = limits.SDK_MAX_RETRIES) -> Client:
    # Region and credentials come from the Lambda environment (AWS_REGION and the function's role).
    return anthropic.AnthropicBedrock(timeout=timeout, max_retries=max_retries)


@dataclass
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0
    calls: int = 0

    def add(self, usage: ApiUsage) -> None:
        self.calls += 1
        self.input_tokens += (
            usage.input_tokens + (usage.cache_creation_input_tokens or 0) + (usage.cache_read_input_tokens or 0)
        )
        self.output_tokens += usage.output_tokens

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
    "You help a home owner copy their real home into a lighting app called Lumen, as an accurate 3D model. "
    "Report only what you can actually see, and measure it as carefully as you can. Never invent rooms, walls, "
    "furniture or lamps; when something is unclear, leave it out and say so in notes. Answer by calling the "
    "one tool you are given, once."
)


def image_block(jpeg: bytes) -> ImageBlockParam:
    return {
        "type": "image",
        "source": {"type": "base64", "media_type": "image/jpeg", "data": base64.standard_b64encode(jpeg).decode()},
    }


def plan_prompt(width_px: int, height_px: int, cm_per_px: float | None = None) -> str:
    known = (
        f"The owner measured the scale: 1 pixel is about {cm_per_px:.3f} cm. "
        if cm_per_px
        else "The scale is not known yet: Lumen works it out from the measurements printed on the plan. "
    )
    return (
        f"This is a floor plan image, {width_px} x {height_px} pixels as uploaded. {known}"
        "Find every wall (outside and inside) as straight centre-line segments, every door and window in "
        "them, and every room with its name and kind. Also copy every printed measurement you can read, with "
        "the two ends of its dimension line, and any printed scale (like 1:100) and paper size. Give "
        "coordinates in pixels of the image as you see it, origin top-left. Use submit_plan."
    )


def _outline_lines(polygon: Sequence[Sequence[float]], openings: Sequence[dict[str, Any]]) -> str:
    """The walls, corner angles and the plan's doors and windows, numbered as the tool's answer uses them."""
    n = len(polygon)
    lengths = outline.wall_lengths(polygon)
    walls = [
        f"Wall {i + 1}: corner {i + 1} ({polygon[i][0]:g}, {polygon[i][1]:g}) to corner {(i + 1) % n + 1} "
        f"({polygon[(i + 1) % n][0]:g}, {polygon[(i + 1) % n][1]:g}), {lengths[i]:.0f} cm."
        for i in range(n)
    ]
    angles = ", ".join(f"corner {i + 1} {a:.0f}\u00b0" for i, a in enumerate(outline.corner_angles(polygon)))
    plan_openings = [
        f"{k + 1}. A {o['kind']} on wall {int(o['wall']) + 1}, its middle {float(o['centerCm']):.0f} cm from corner "
        f"{int(o['wall']) + 1}, {float(o['widthCm']):.0f} cm wide."
        for k, o in enumerate(openings)
    ]
    return (
        "The outline's walls, as the plan has them (inside faces):\n"
        + "\n".join(walls)
        + f"\nCorner angles inside the room: {angles}.\n"
        + "Doors and windows on the plan: "
        + ("\n" + "\n".join(plan_openings) if plan_openings else "none.")
    )


ROOM_CHECK = (
    "Check the walls: for every wall, say whether the photos agree with its length. Measure against things of "
    'known size (doors, tiles, counters, the ceiling height, furniture you measured). Only say "different" when '
    "the photos clearly show it, and give the inside length you measured. Do the same for every corner's angle. "
    'Say "not_seen" for a wall or corner the photos do not show well enough.\n'
    "Doors, windows and niches: list only the ones the plan does not have, or has at a clearly different place or "
    "size (then give its number from the list above as plan_opening). center_cm is measured along the wall from "
    "its first corner.\n\n"
    "What is missing: if anything stops you from being exact (a wall you cannot see, the top of a wardrobe, a "
    'dark corner, a hidden lamp, the floor under a bed), list the photos you need in "missing", at most 8. Each '
    "one is one plain sentence a 7-year-old understands: where to stand, what to point the camera at, and why. "
    'Give the wall or corner number when you know it. Example: "Stand by the door and take a photo of the top of '
    'the wardrobe on wall 3, so I can see the gap up to the ceiling." Never ask for a photo the ones you have '
    "already show.\n"
    "confidence: how sure you are, 0 to 1, that the furniture, the sizes and the walls are exact. Below 0.85, "
    'always say in "missing" what would make you sure.'
)


def room_prompt(
    name: str,
    archetype: str,
    polygon: Sequence[Sequence[float]],
    ceiling_cm: float,
    photos: int,
    openings: Sequence[dict[str, Any]] = (),
    captioned: bool = False,
) -> str:
    captions_note = (
        "Each photo comes after a line saying which photo it is and, when known, where it was taken from and what "
        "it was meant to show (plan coordinates in cm).\n\n"
        if captioned
        else ""
    )
    corners = ", ".join(f"({x:g}, {z:g})" for x, z in polygon)
    kinds = ", ".join(limits.FURNITURE_KINDS)
    lamps = ", ".join(limits.LAMP_KINDS)
    return (
        f'These {photos} photos all show one room, "{name}" ({archetype}), taken from different spots. An object '
        "seen in several photos is one object: list it once. Its floor outline in centimetres, plan coordinates "
        f"(x right, y down the plan), is: {corners}. The ceiling is about {ceiling_cm:g} cm high.\n\n"
        f"Furniture: list every piece you can see, each with a kind from: {kinds} (use 'other' for anything "
        "else). Include the built-in and fixed items too:\n"
        "- Built-in wardrobes: each separate run of wardrobe is its own item (one on each side of a hall is "
        "two). Give its true height. If there is a gap between the top of the wardrobe and the ceiling, the "
        "height must be less than the ceiling so the gap shows; never stretch it to the ceiling.\n"
        "- Half-height cabinets, hall storage, sideboards and vanity units are 'cabinet'. A shelf, key shelf or "
        "stone or marble top lying on a low cabinet is a 'shelf' of its own, on top of the cabinet: "
        "elevation_cm = the cabinet's height. A sink on a cabinet is a 'sink' and a 'cabinet'.\n"
        "- Mirrors on walls and on doors are 'mirror'. A mirror shows reflections: never list a reflected "
        "object as a real one.\n"
        "- A shower with a glass screen or glass doors is one 'shower', the size of its tray or enclosure.\n"
        "- Also washing machines, toilets, bathtubs and wall shelves.\n\n"
        "Sizes in cm: width_cm along the item's front, depth_cm from front to back, height_cm from the item's "
        f"own bottom to its top. Measure against what you know: the ceiling ({ceiling_cm:g} cm), interior doors "
        "(about 200-210 cm tall and 80-90 cm wide), kitchen counters (about 90 cm tall), a toilet (about 40 cm "
        "tall), standard tiles.\n"
        "Position: x_cm and z_cm are the item's centre on the plan, in the outline's coordinates. An item "
        "against a wall has its back touching that wall: its centre is depth_cm / 2 in from the wall. "
        "rotation_deg is the way the item's front faces, counter-clockwise on the plan: 0 = +y (down the "
        "plan), 90 = +x, 180 = -y, 270 = -x. So an item on the wall with the smallest y faces +y (0), one on the wall "
        "with the largest x faces -x (270). elevation_cm is 0 for anything standing on the floor; for a "
        "wall-mounted item it is its bottom edge (a mirror) or underside (a shelf) above the floor.\n\n"
        f"Lamps: list the lamps you can see as one of these light types: {lamps}, with the mount point in cm "
        "(y_cm is its height above the floor). Only fill fields that apply to a lamp's kind; use null for the "
        "others.\n\n"
        f"{_outline_lines(polygon, openings)}\n\n"
        f"{ROOM_CHECK}\n\n"
        f"{captions_note}"
        "If you are not sure something is there, leave it out and say so in notes. Never invent anything. "
        "Use submit_room."
    )


def passes(count: int) -> list[list[int]]:
    """The photo indexes of each pass of a read of `count` photos: one pass up to IMAGES_PER_CALL, else as few
    passes as fit, the photos dealt out in turn (photo 1 to the first pass, photo 2 to the second, ...), so every
    pass sees the whole room: corners, walls, across the room and the added photos."""
    n = max(1, -(-count // limits.IMAGES_PER_CALL))
    return [list(range(k, count, n)) for k in range(n)]


def refine_prompt(previous: BaseModel, photos_before: int, photos_now: int) -> str:
    """Goes after the room prompt in a later pass: the answer so far, from photos this pass does not carry."""
    answer = json.dumps(previous.model_dump(mode="json"), separators=(",", ":"))
    return (
        f"You already looked at {photos_before} other photos of this same room, and answered with this (the "
        f"submit_room fields):\n{answer}\n\n"
        f"Now check that answer against these {photos_now} photos, which you have not seen before. Keep what they "
        "agree with or do not show. Correct what they clearly show differently: sizes, places, colours, walls and "
        "corners. Add what only they show. Remove a piece only when these photos clearly show it is not there; "
        "the same object seen in both sets is one object. Your answer replaces the earlier one, so give every "
        "field in full, the earlier items you keep included. In missing, keep only what neither set of photos "
        "shows. Use submit_room."
    )


def _tool_input(message: Message, tool_name: str) -> object | None:
    for block in message.content:
        if isinstance(block, ToolUseBlock) and block.name == tool_name:
            return block.input
    return None


def _failure(exc: anthropic.APIError) -> tuple[str, str]:
    """The job error for an SDK error that is left after the SDK's own retries."""
    if isinstance(exc, anthropic.AuthenticationError | anthropic.PermissionDeniedError | anthropic.NotFoundError):
        # Bedrock's AccessDeniedException (403): the role may not use the model, or the model is not switched on
        # for the account yet (the admin's first call starts it; this role can't). 404: not offered there.
        return "ai_not_connected", NOT_ENABLED
    if isinstance(exc, anthropic.RateLimitError):
        return "ai_busy", "The AI is busy. Try again in a minute."
    if isinstance(exc, anthropic.APITimeoutError):
        return "ai_timeout", TOO_SLOW
    return "ai_unavailable", "The AI could not be reached. Try again soon."


def read(
    *,
    client_factory: ClientFactory,
    models: Sequence[str],
    tool: ToolParam,
    raw_model: type[BaseModel],
    prompt: str,
    images: Sequence[bytes],
    time_left: Callable[[], float],
    captions: Sequence[str] | None = None,
    usage: Usage | None = None,
    system: str = SYSTEM,
    effort: Literal["low", "high"] = limits.EFFORT,
    max_tokens: int = limits.MAX_OUTPUT_TOKENS,
    sdk_retries: int = limits.SDK_MAX_RETRIES,
) -> ReadOutcome:
    """Ask until the answer validates: primary, primary, then escalation. Never raises for an AI problem.
    `captions[i]` goes as a text block just before image i (an empty one adds no block). `usage`: add this read's
    tokens to it (the passes of one room read share one). `system`, `effort`, `max_tokens`, `sdk_retries`: the mood
    ideas have their own (mood/job.py). `models` is one try each."""
    usage = Usage() if usage is None else usage
    content: list[ContentBlockParam] = []
    for i, img in enumerate(images):
        text = captions[i] if captions is not None and i < len(captions) else ""
        if text:
            content.append({"type": "text", "text": text})
        content.append(image_block(img))
    content.append({"type": "text", "text": prompt})
    retry_note = ""
    model: str | None = None
    for attempt, model in enumerate(models, start=1):
        remaining = time_left() - limits.WORKER_RESERVE_SECONDS
        if remaining < limits.MIN_CALL_SECONDS:
            return ReadOutcome(None, model, attempt - 1, usage, "ai_timeout", TOO_SLOW)
        timeout = min(limits.CALL_TIMEOUT_SECONDS, remaining / (sdk_retries + 1))
        note: list[ContentBlockParam] = [{"type": "text", "text": retry_note}] if retry_note else []
        messages: list[MessageParam] = [{"role": "user", "content": [*content, *note]}]
        try:
            client = client_factory(timeout, sdk_retries)
            message = client.messages.create(
                model=model,
                max_tokens=max_tokens,
                system=system,
                messages=messages,
                tools=[tool],
                tool_choice={"type": "auto"},  # forced tool use is refused on these models; the prompt asks for it
                output_config={"effort": effort},
            )
        except (anthropic.APIStatusError, anthropic.APIConnectionError) as exc:
            # After the SDK's own retries (APITimeoutError is an APIConnectionError). Log the type and status only:
            # never the message or the request.
            status = exc.status_code if isinstance(exc, anthropic.APIStatusError) else None
            logger.warning("ai call failed", extra={"errorType": type(exc).__name__, "status": status, "model": model})
            code, text = _failure(exc)
            return ReadOutcome(None, model, attempt, usage, code, text)
        usage.add(message.usage)
        problem: str
        if message.stop_reason == "refusal":
            problem = "refused"
        elif message.stop_reason == "max_tokens":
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
        None, model, len(models), usage, "ai_unreadable", "The AI could not read this. Try clearer pictures."
    )
