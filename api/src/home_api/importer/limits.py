"""Cost guards and fixed values for the layout import (docs/LAYOUT-IMPORT.md "Cost guards" and "## API", and
docs/ROOM-PHOTOS.md "Limits and cost guards" for the kept room photos, docs/PLACE.md "Limits" for the place pack)."""

from __future__ import annotations

from typing import Final, Literal, get_args

from home_api.models import FixtureKind, RoomArchetype

# AI reads (plan reads + room reads) a UTC day may start; Terraform sets IMPORT_AI_READS_PER_DAY. Creating a scan
# is free. A read that fails before any model call gives its slot back; once a model may have been called it stays
# counted, so this is a hard daily ceiling on paid reads. The per-scan caps below are the cost guard for one scan.
AI_READS_PER_DAY = 40
AI_READS_PER_DAY_RANGE = (1, 1000)
# AI reads one person (any home but the owner's) may start a UTC day, so a stranger who signed up can't use the
# whole daily budget (docs/SIGNUP.md "Limits for strangers").
AI_READS_PER_PERSON_PER_DAY = 5
PLAN_READS_PER_SCAN = 3
# Room reads (each up to 3 AI calls) per scan, retries included: one per room for a big home, plus room to retry.
ROOM_READS_PER_SCAN = 30
# Upload URLs one scan may issue: tours with many added photos, and replaced photos (docs/ROOM-PHOTOS.md). Room
# photos are kept 150 a room, so a whole-home tour with many added photos fits in one scan.
PHOTOS_PER_SCAN = 1000
PLANS_PER_SCAN = 3
# Up to 150 photos of one room per read (owner, 2026-12-16: "more than 20, than 30, than 40, as long as it's more
# realistic"): every corner, a close-up of each wall top to bottom, across the room from each wall, and every photo
# the owner or Lumen added. Above READ_BIG_COUNT in one request the worker makes them smaller first
# (importer/images.py); above IMAGES_PER_CALL the read goes in passes (importer/ai.py `passes`).
PHOTOS_PER_ROOM_READ = 150
# Kept photos of one room (docs/ROOM-PHOTOS.md), and how many one keep call (PUT/POST .../photos) may name.
PHOTOS_PER_ROOM = 150
KEEP_PER_CALL = 150
# Reads of one room a UTC day (on top of the daily AI-read budget, which every read also takes).
ROOM_READS_PER_ROOM_PER_DAY = 6
# Claude takes at most 100 images in one request. A read of more photos is split into passes of at most this many:
# the first reads its share, each later one checks and completes that answer with the next share.
IMAGES_PER_CALL = 100
# The images of one request: raw JPEG bytes after resizing (about 20 MB once base64-encoded, comfortably inside the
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
ROOM_READ_COST_HINT = "About $1\u20135 a room read"  # en dash, as the UI shows it
FILES_PER_UPLOAD_CALL = 10
MAX_UPLOAD_BYTES = 5 * 1024 * 1024
UPLOAD_URL_SECONDS = 600
VIEW_URL_SECONDS = 900  # presigned GET links: the underlay, kept photos and their thumbnails
SCAN_TTL_SECONDS = 30 * 24 * 3600
# The place pack (docs/PLACE.md "Limits"): PLACE_LIMITS in shared/contract.ts, checked in the browser before anything is
# sent and here again. Keep the two in step.
PLACE_BYTES = 40 * 1024 * 1024  # everything in one pack
PLACE_DATA_BYTES = 8 * 1024 * 1024  # its JSON
PLACE_VALUES = 1_000_000  # values in the JSON, of every kind: ground heights are most of them
PLACE_DEPTH = 24
PLACE_NUMBER = 2**53 - 1  # the largest a browser holds exactly
PLACE_TEXT = 2000
PLACE_FIELD = 100
PLACE_PICTURES = 60
PLACE_PICTURE_BYTES = 10 * 1024 * 1024
PLACE_PICTURE_SIDE = 8192
PLACE_PICTURE_PIXELS = 4096 * 4096
PLACE_UPLOADS_PER_DAY = 20  # packs one home may start to send a UTC day
PLACE_UPLOAD_SECONDS = 1800  # its upload links: 40 MB over a slow line takes a while
PLACE_UPLOAD_TTL_SECONDS = 24 * 3600  # what was promised for one upload; its files go with the `gone-1-day` rule
# Claude Fable 5.2 ($8 per million input tokens, $40 per million output). A photo as uploaded is at most ~4,800
# tokens, one made smaller for a big request (1280 x 960 to 1600 x 1200) ~1,600-2,500: a room read of 10-20 photos
# is ~50-100k tokens in ($0.40-0.80), one of 60 photos ~150k ($1.20), plus up to 24k out, thinking included (up to
# ~$0.96): about $0.50-2.20 a one-pass read. 101-150 photos go in two passes of 51-75 photos (~130-190k in each,
# the second also carrying the first answer): ~$2.10-3.00 in, up to $1.92 out, about $3-5 a read. The scan's tour
# plans at most 20 photos a room, so 4-8 rooms plus a plan read ($0.15-0.30) is about $2-8 a home, retries and
# added photos not counted.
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
# Per-call HTTP timeout ceiling (seconds): one high-effort answer on 100 photos can take minutes. ai.read gives
# each call at most (time left - WORKER_RESERVE_SECONDS) / (SDK_MAX_RETRIES + 1); a read in passes first splits the
# time left evenly over its passes (importer/jobs.py). With a fresh 900 s worker a one-pass call gets 300 s and its
# one SDK retry another 300 s; each of two passes gets about 440 s, so a call about 220 s and its retry the same.
CALL_TIMEOUT_SECONDS = 300.0
SDK_MAX_RETRIES = 1
# A job still queued or running this long after its last update has lost its worker (the worker stops at 900 s):
# it is marked failed (`worker_timeout`); its daily read is given back only if it was never picked up (still queued).
JOB_STALE_SECONDS = 960
# Leave this much of the worker's time for writing the result and deleting photos.
WORKER_RESERVE_SECONDS = 20.0
# A model call is not started with less time than this left after the reserve: it could not finish.
MIN_CALL_SECONDS = 20.0

# A mood idea (mood/job.py) is a few words and a short answer: it has none of a room read's settings. All its tries
# together end inside the 90 s the app waits (web/src/state/mood.ts), so the SDK does not try again on its own.
MOOD_EFFORT: Final = "low"
MOOD_MAX_OUTPUT_TOKENS = 12_000  # thinking included; a scene for MOOD_LAMPS_MAX lamps fits
MOOD_SECONDS = 75.0
MOOD_SDK_RETRIES = 0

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
