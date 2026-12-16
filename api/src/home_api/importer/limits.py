"""Cost guards and fixed values for the layout import (docs/LAYOUT-IMPORT.md "Cost guards" and "## API", and
docs/ROOM-PHOTOS.md "Limits and cost guards" for the kept room photos)."""

from __future__ import annotations

from typing import Final, Literal, get_args

from home_api.models import FixtureKind, RoomArchetype

# AI reads (plan reads + room reads) a UTC day may start; Terraform sets IMPORT_AI_READS_PER_DAY. Creating a scan
# is free. A read that fails before any model call gives its slot back; once a model may have been called it stays
# counted, so this is a hard daily ceiling on paid reads. The per-scan caps below are the cost guard for one scan.
AI_READS_PER_DAY = 40
AI_READS_PER_DAY_RANGE = (1, 1000)
PLAN_READS_PER_SCAN = 3
# Room reads (each up to 3 AI calls) per scan, retries included: one per room for a big home, plus room to retry.
ROOM_READS_PER_SCAN = 30
# Upload URLs one scan may issue: tours with many added photos, and replaced photos (docs/ROOM-PHOTOS.md).
PHOTOS_PER_SCAN = 400
PLANS_PER_SCAN = 3
# Up to 60 photos of one room per read (owner, 2026-12-13: "whatever the AI needs to make it fully precise"):
# every corner, a close-up of each wall top to bottom, across the room from each wall, and every photo the owner
# or Lumen added. Above READ_BIG_COUNT the worker makes them smaller first (importer/images.py).
PHOTOS_PER_ROOM_READ = 60
# Kept photos of one room (docs/ROOM-PHOTOS.md), and how many one keep call (PUT/POST .../photos) may name.
PHOTOS_PER_ROOM = 60
KEEP_PER_CALL = 60
# Reads of one room a UTC day (on top of the daily AI-read budget, which every read also takes).
ROOM_READS_PER_ROOM_PER_DAY = 6
# The images of one read: raw JPEG bytes after resizing (about 20 MB once base64-encoded, comfortably inside the
# ~25 MB to stay under). With more than READ_BIG_COUNT images in one request, Claude refuses any image over
# 2000 x 2000 px; every step below is at most 1600 px. (long side px, JPEG quality), tried in order.
READ_BYTES_BUDGET = 15_000_000
READ_BIG_COUNT = 20
READ_MAX_EDGE_BIG = 2000
READ_STEPS: tuple[tuple[int, int], ...] = ((1600, 80), (1400, 78), (1280, 75), (1120, 72), (1000, 70))
# Kept photos are at most this on the long side (the browser re-encodes every photo to it).
MAX_PHOTO_SIDE = 2048
THUMB_EDGE = 384
THUMB_QUALITY = 70
ROOM_READ_COST_HINT = "About $1\u20132 a room read"  # en dash, as the UI shows it
FILES_PER_UPLOAD_CALL = 10
MAX_UPLOAD_BYTES = 5 * 1024 * 1024
UPLOAD_URL_SECONDS = 600
VIEW_URL_SECONDS = 900  # presigned GET links: the underlay, kept photos and their thumbnails
SCAN_TTL_SECONDS = 30 * 24 * 3600
# Claude Fable 5.2 ($8 per million input tokens, $40 per million output). A photo as uploaded is at most ~4,800
# tokens, one made smaller for a big read (1600 x 1200) ~2,500: a room read of 10-20 photos is ~50-100k tokens in
# ($0.40-0.80), one of 60 photos ~150k ($1.20), plus up to 24k out, thinking included (up to ~$0.96): about
# $0.50-2.20 a read. 4-8 rooms plus a plan read ($0.15-0.30) is about $2-8 a home, retries not counted.
COST_HINT = "About $2\u20138 per home scan"  # en dash, as the UI shows it

# The AI: Claude on Amazon Bedrock, through a cross-region inference profile. Fable 5.2 has only a global profile,
# so requests may be processed outside the EU (owner decision 2026-12-13). A read tries the primary model twice,
# then the escalation model once after two failed validations. Both default to Claude Fable 5.2, Anthropic's most
# capable model (owner decision 2026-12-13); Terraform sets BEDROCK_PRIMARY_MODEL / BEDROCK_ESCALATION_MODEL, so the
# third try can use a different model.
PRIMARY_MODEL = "global.anthropic.claude-fable-5-2"
ESCALATION_MODEL = "global.anthropic.claude-fable-5-2"


def model_plan(primary: str = PRIMARY_MODEL, escalation: str = ESCALATION_MODEL) -> tuple[str, str, str]:
    return (primary, primary, escalation)


# After Bedrock says the models are not switched on for this account, the app shows that for this long
# before it lets the owner try again (the owner may have just switched the models on).
AI_OFF_RECHECK_SECONDS = 600
# The room answer also checks every wall and corner and lists the photos it still needs.
MAX_OUTPUT_TOKENS = 24_000
# High effort: the room reads must be accurate (built-ins, mirrors, shower screens, true sizes).
EFFORT: Final = "high"
# Per-call HTTP timeout ceiling (seconds): one high-effort answer on 60 photos can take minutes. ai.read gives
# each call at most (time left - WORKER_RESERVE_SECONDS) / (SDK_MAX_RETRIES + 1), so with a fresh 600 s worker
# a call gets 290 s and its one SDK retry another 290 s: both fit inside the worker's 10-minute limit.
CALL_TIMEOUT_SECONDS = 300.0
SDK_MAX_RETRIES = 1
# A job still queued or running this long after its last update has lost its worker (the worker stops at 600 s):
# it is marked failed (`worker_timeout`); its daily read is given back only if it was never picked up (still queued).
JOB_STALE_SECONDS = 660
# Leave this much of the worker's time for writing the result and deleting photos.
WORKER_RESERVE_SECONDS = 20.0
# A model call is not started with less time than this left after the reserve: it could not finish.
MIN_CALL_SECONDS = 20.0

# Furniture kinds the engine draws (web/src/lib/catalog.ts FURNITURE_CATALOG). Keep in step with it.
FurnitureKind = Literal[
    "sofa", "armchair", "coffee_table", "tv_console", "tv", "bookshelf",
    "dining_table", "chair", "bench",
    "counter", "island", "fridge",
    "bed", "nightstand", "wardrobe",
    "desk",
    "bathtub", "sink", "toilet",
    "mirror", "shower", "cabinet", "shelf", "washing_machine",
    "rug", "plant",
]  # fmt: skip
FURNITURE_KINDS: tuple[str, ...] = get_args(FurnitureKind)

# The 11 light types (docs/LIGHT-TYPES.md).
LAMP_KINDS: tuple[str, ...] = get_args(FixtureKind)

Material = Literal["wood", "fabric", "leather", "metal", "glass", "stone", "plastic", "ceramic"]
MATERIALS: tuple[str, ...] = get_args(Material)

ROOM_ARCHETYPES: tuple[str, ...] = get_args(RoomArchetype)
