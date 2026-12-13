"""Cost guards and fixed values for the layout import (docs/LAYOUT-IMPORT.md "Cost guards" and "## API")."""

from __future__ import annotations

# AI reads (plan reads + room reads) a UTC day may start; Terraform sets IMPORT_AI_READS_PER_DAY. Creating a scan
# is free. A read that fails before any model call gives its slot back; once a model may have been called it stays
# counted, so this is a hard daily ceiling on paid reads. The per-scan caps below are the cost guard for one scan.
AI_READS_PER_DAY = 40
AI_READS_PER_DAY_RANGE = (1, 1000)
PLAN_READS_PER_SCAN = 3
# Room reads (each up to 3 AI calls) per scan, retries included: one per room for a big home, plus room to retry.
ROOM_READS_PER_SCAN = 30
PHOTOS_PER_SCAN = 60
PLANS_PER_SCAN = 3
# Up to 10 photos of one room per read: enough to see every wall, corner and built-in from several spots.
PHOTOS_PER_ROOM_READ = 10
FILES_PER_UPLOAD_CALL = 10
MAX_UPLOAD_BYTES = 5 * 1024 * 1024
UPLOAD_URL_SECONDS = 600
UNDERLAY_URL_SECONDS = 900
SCAN_TTL_SECONDS = 30 * 24 * 3600
# Claude Fable 5.2 at high effort, up to 10 photos a room: roughly $0.30-0.60 a room read, a few rooms a home.
COST_HINT = "About $1\u20134 per home scan"  # en dash, as the UI shows it

# The AI: Claude on Amazon Bedrock, through the EU cross-region inference profiles (requests stay in EU
# regions). Claude Fable 5.2, Anthropic's most capable model, for every read (owner decision 2026-12-13): the
# primary model twice, then the escalation model once after two failed validations. Terraform sets
# BEDROCK_PRIMARY_MODEL / BEDROCK_ESCALATION_MODEL; these are the defaults.
PRIMARY_MODEL = "eu.anthropic.claude-fable-5-2"
ESCALATION_MODEL = "eu.anthropic.claude-fable-5-2"


def model_plan(primary: str = PRIMARY_MODEL, escalation: str = ESCALATION_MODEL) -> tuple[str, str, str]:
    return (primary, primary, escalation)


# After Bedrock says the models are not switched on for this account, the app shows that for this long
# before it lets the owner try again (the owner may have just switched the models on).
AI_OFF_RECHECK_SECONDS = 600
MAX_OUTPUT_TOKENS = 16_000
# High effort: the room reads must be accurate (built-ins, mirrors, shower screens, true sizes).
EFFORT = "high"
# Per-call HTTP timeout ceiling (seconds). The worker also keeps every call inside its own 10-minute limit.
CALL_TIMEOUT_SECONDS = 240.0
SDK_MAX_RETRIES = 2
# A job still queued or running this long after its last update has lost its worker (the worker stops at 600 s):
# it is marked failed (`worker_timeout`); its daily read is given back only if it was never picked up (still queued).
JOB_STALE_SECONDS = 660
# Leave this much of the worker's time for writing the result and deleting photos.
WORKER_RESERVE_SECONDS = 20.0

# Furniture kinds the engine draws (web/src/lib/catalog.ts FURNITURE_CATALOG). Keep in step with it.
FURNITURE_KINDS: tuple[str, ...] = (
    "sofa", "armchair", "coffee_table", "tv_console", "tv", "bookshelf",
    "dining_table", "chair", "bench",
    "counter", "island", "fridge",
    "bed", "nightstand", "wardrobe",
    "desk",
    "bathtub", "sink", "toilet",
    "mirror", "shower", "cabinet", "shelf", "washing_machine",
    "rug", "plant",
)  # fmt: skip

# The 11 light types (docs/LIGHT-TYPES.md); same order as models.FixtureKind.
LAMP_KINDS: tuple[str, ...] = (
    "ceiling", "pendant", "wall", "chandelier", "floor_lamp", "table_lamp",
    "spot", "track", "recessed", "strip", "bulb",
)  # fmt: skip

MATERIALS: tuple[str, ...] = ("wood", "fabric", "leather", "metal", "glass", "stone", "plastic", "ceramic")

ROOM_ARCHETYPES: tuple[str, ...] = (
    "living_room", "kitchen", "dining", "bedroom", "kids_bedroom", "bathroom",
    "office", "hallway", "toilet", "balcony", "closet", "storage", "other",
)  # fmt: skip
