# Room photos: every room keeps its photos, and Lumen asks for the ones it needs

From the owner (2026-12-13): "I do not tolerate any mistakes. So whatever the AI needs to make it fully
precise without mistakes, I'm down for it. Because all I need to do is take images. And I want it to tell me
to take more images if that's what it takes."

The owner chose:
- **Every room keeps its photos**, for weeks and months, in the private import bucket. The owner can open a
  room, see all its photos, replace any one of them (Monday the wall was empty, Thursday a TV is on it), delete
  one, add more, and then have Lumen read the room again.
- **More photos per room read**: up to 150 (2026-12-16, was 60). The worker makes the pictures smaller before
  the read when there are many, and reads more than 100 in two passes, so every request stays inside what
  Bedrock and Claude accept ("Reads in passes").
- **Lumen says what is missing**: every room read also returns a short list of exact extra photos it needs
  and how sure it is. The review shows them first: "To make this exact, take these photos:".
- **Walls and corners are checked against the photos**: the read says, for every wall and corner of the room,
  whether the photos agree with the plan, and suggests a corrected length or angle when they clearly do not.
  Nothing is changed by itself: the owner taps "Use 3.42 m" or "Keep 3.30 m".

From the owner (2026-12-16): "if I need more images, I will give you more than 20, than 30, than 40, as long
as it's more realistic and exactly as my layout is and exactly as my rooms look." So a room now keeps up to 150
photos and one read takes all of them; the reads stay on Claude Fable 5.2 on Amazon Bedrock (docs/LAYOUT-IMPORT.md
"Which model reads the photos").

This spec extends docs/LAYOUT-IMPORT.md (the scan, the photo tour, the phone camera, room reads, the
review and "Retake one room"). Everything there still holds unless this file says otherwise. The HTTP API is
CONTRACT.md v1.9, with the limits of v1.14.

## Words used here

- **Scan:** what it was before (docs/LAYOUT-IMPORT.md "## API"): a free grouping of uploads. New photos are
  always uploaded to a scan first (`scans/<scanId>/photo/<photoId>.jpg`, the 30-day rule).
- **Kept photo (slot):** one photo of a room in its kept set. It has a stable **slot id** (`k_<16 hex>`) and
  points at one **file** (the scan photo id it was copied from, `p_<16 hex>`). Replacing a photo keeps the slot
  (its place in the list, its shot) and changes the file.
- **Keep:** copy scan photos into a room's kept set (server-side S3 copy). The scan copy stays until the scan's
  usual clean-up (end of the flow, or the 30-day rule).
- **Room read:** one AI read of a room. From now on it always reads the room's **kept** photos.
- **Outline:** the room's floor polygon (`LayoutRoom.polygon`, the inside face of the walls). **Wall _i_** of
  the outline runs from corner _i_ to corner _i + 1_ (the last one back to corner 0). The API and result use
  0-based indexes; the prompt, the tool and the UI say "wall 1", "corner 1".

## Storage

### S3 (the private import bucket)

| Key | What | Expiry |
|---|---|---|
| `scans/<scanId>/plan/<photoId>.jpg` | uploaded floor plans | 30 days (rule `scans-30-days`, unchanged) |
| `scans/<scanId>/photo/<photoId>.jpg` | new photos, before they are kept | 30 days (unchanged); also deleted at the end of a flow (unchanged) |
| `underlay/plan.jpg` | the kept plan underlay | none (unchanged) |
| `rooms/<roomId>/<fileId>.jpg` | a kept photo, exactly the bytes that were uploaded (JPEG, at most 2048 px, no metadata) | **none** |
| `rooms/<roomId>/<fileId>.t.jpg` | its thumbnail: long side 384 px, JPEG quality 70, made by the API when the photo is kept | **none** |
| `gone/<roomId>/<fileId>.jpg`, `gone/<roomId>/<fileId>.t.jpg` | photos of a room that was taken out of the layout ("Room deleted" below) | **1 day** (new rule `gone-1-day`) |

- `roomId` must match `^[A-Za-z0-9_-]{1,64}$` (every id `newId` makes, and the demo's ids). A room whose id does
  not match cannot keep photos: the routes answer `400 invalid_request` and the web hides the Photos button
  (`roomPhotosSupported(id)` in `lib/room-photos.ts`).
- There is no expiry under `rooms/`: photos stay until the owner deletes them (one, all of a room) or deletes the
  room. The `scans-30-days` rule still covers every scan file (scratch copies, plans), so a closed tab or an
  abandoned tour still leaves nothing for longer than 30 days.
- Each kept photo's record remembers the scan it was copied from (`scan`, never sent to the browser). When a photo
  leaves the room (deleted, replaced, all deleted, or its room taken out of the layout) that scan upload is deleted
  too, so a photo the owner deleted never waits 30 days under `scans/`. Undo of a deleted room brings the photos
  back from `gone/`, never from a scan.
- The bucket stays as it is: private, all public access blocked, SSE-S3, TLS only, CORS PUT from the Lumen origin
  only. Thumbnails and photos are shown with presigned GET URLs (15 minutes, `VIEW_URL_SECONDS = 900`) in plain
  `<img>` tags, which need no CORS.
- Object tagging is not used: the service boundary (`infra/bootstrap`, not changed) allows only
  `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` and `s3:ListBucket` on objects. "Gone" is therefore a prefix
  with its own lifecycle rule, and moving there is copy + delete.

### DynamoDB (the single table, `importer/store.py` docstring gets these)

| pk / sk | Attributes |
|---|---|
| `HOME#default` / `ROOMPHOTOS#<roomId>` | `doc` (S, JSON: `{ "photos": PhotoRecord[] }`, list order is the photo order), `rev` (N, optimistic version, +1 on every change of `doc`), `state` (S `kept` or `gone`), `goneAt` (N epoch seconds, only when gone), `ttl` (N, only when gone: `goneAt + 3 days`), `moved` (BOOL, only when gone: true once its files are under `gone/`), `lastRead` (S, JSON `RoomLastRead`, written by the worker), `job` (S, the room read now queued or running, removed when it ends), `readDay` (S `yyyy-mm-dd` UTC) and `reads` (N, room reads that day), `inTok`, `outTok`, `calls` (N, token totals of every read of this room) |
| `HOME#default` / `ROOMPHOTOINDEX` | `ids` (SS): every room id that has a `ROOMPHOTOS#` item (kept or gone); `gone` (SS): the ids whose item is gone. DynamoDB cannot change two items in one `UpdateItem`, so the index is a separate call: an id is `ADD`ed **before** its item is created and `DELETE`d **after** its item is deleted. An id whose item has expired (TTL) is dropped from the index by the next reconcile |

`PhotoRecord` (stored, not sent as is):

```json
{ "id": "k_0123456789abcdef", "file": "p_0123456789abcdef", "widthPx": 2048, "heightPx": 1536, "bytes": 412345,
  "takenAt": "2026-12-13T10:00:00.000Z", "replacedAt": null,
  "source": "tour", "shot": { "kind": "corner", "stand": [1.2, 0.4], "look": [3.0, 2.0], "text": "Stand in …" },
  "ask": null }
```

- `source`: `tour` (a planned shot of a photo tour), `added` ("Add photos", "Add another photo of this room"),
  `missing` (taken for one of Lumen's "take these photos" asks; `ask` holds that ask's text).
- `shot.stand` / `shot.look` are metres on the plan (layout units), or null when not known (a picked file).
- At most 150 records (`PHOTOS_PER_ROOM`). With 200-character shot texts and asks an item stays under 150 KB,
  well inside DynamoDB's 400 KB.
- Every change of `doc` is read-modify-write with `ConditionExpression: rev = :seen`, retried up to 3 times on a
  conflict, then `409 room_busy` ("Someone else is changing these photos. Try again.").
- The worker writes only `lastRead`, `inTok`, `outTok`, `calls` and removes `job` (UpdateItem, which is all
  its role has on the table). It never touches `doc` or `rev`, so it cannot race an edit.

### Migrations

None. Existing scans, jobs, pairings and the underlay are untouched. A room has no kept photos until the next
time its photos are kept (a tour or "Add photos"). Old job results have no `check` (the web treats a missing
`check` as "nothing to check").

## Limits and cost guards

`importer/limits.py` (new and changed values):

| Name | Value | What |
|---|---|---|
| `PHOTOS_PER_ROOM` | 150 (was 60) | kept photos of one room; `429 room_photo_limit` when an add would pass it |
| `PHOTOS_PER_ROOM_READ` | 150 (was 60, at first 20) | photos in one room read (also the old scan route's cap) |
| `IMAGES_PER_CALL` | 100 | Claude's most images in one request; a read of more goes in passes ("Reads in passes") |
| `PLANNED_SHOTS_PER_ROOM` | 20 | planned shots of one room on a tour (`routes/pairing.py` `TourRoom.shots`, was `MAX_SHOTS_PER_ROOM`) |
| `MAX_SHOTS_PER_ROOM` (`routes/pairing.py`) | 150 (was 60) | photos the phone may send of one room, added ones included (`snap._check_place`); it is `PHOTOS_PER_ROOM` |
| `PHOTOS_PER_SCAN` | 1000 (was 400) | upload URLs one scan may issue (tours with many added photos, replacements) |
| `CALLS_PER_PAIRING` (`importer/pairing.py`) | 3500 (was 1500) | calls one phone code may make: a full scan of 1000 photos needs about 3,200 |
| `KEEP_PER_CALL` | 150 (was 60) | photos in one keep call (`PUT`/`POST .../photos`), so a whole set is still one `PUT` |
| `ROOM_READS_PER_ROOM_PER_DAY` | 6 | reads of one room a UTC day; `429 room_daily_limit` |
| `ROOM_READS_PER_SCAN` | 30 (unchanged) | still counted when a room read names its `scanId` (inside an import flow) |
| `READ_BYTES_BUDGET` | 15,000,000 | raw JPEG bytes of all images in one request (one pass) after resizing (about 20 MB base64, under the ~25 MB to stay inside) |
| `READ_BIG_COUNT` | 20 | more images than this in one request: every image at most 2000 × 2000 px (a Claude rule) |
| `READ_STEPS` | `[(1600, 80), (1400, 78), (1280, 75), (1120, 72), (1000, 70)]` | (long side px, JPEG quality) tried in order |
| `THUMB_EDGE`, `THUMB_QUALITY` | 384, 70 | thumbnails |
| `VIEW_URL_SECONDS` | 900 | photo, thumbnail and underlay GET links (15 minutes) |
| `MAX_OUTPUT_TOKENS` | 24,000 (was 16,000) | the room answer is longer now (walls, corners, missing photos) |
| `ROOM_READ_COST_HINT` | "About $1–5 a room read" (was $1–2) | shown under "Read the room again" |
| `JOB_STALE_SECONDS` | 960 (was 660) | a job queued or running this long has lost its worker (the worker now runs up to 900 s) |

Cost guards for a read:
- **Every room read takes one of today's AI reads** (`take_daily_read`, unchanged), also a read in two passes
  (the photo cap per read and the per-room daily cap bound what one read and one room cost), with the same give-back
  rules (docs/LAYOUT-IMPORT.md "Cost guards"): given back only when no model call can have been paid for.
- **Per room per day:** at most 6 reads of one room a UTC day, counted on the `ROOMPHOTOS#` item: first try
  `SET readDay = :today, reads = :one` with `attribute_not_exists(readDay) OR readDay <> :today`; if that
  condition fails, `ADD reads :one` with `readDay = :today AND reads < :max`; if that fails too,
  `429 room_daily_limit` ("Lumen has read this room 6 times today. Try again tomorrow."). Given back (ADD -1,
  never below 0) exactly when the daily read is given back.
- **Per scan:** when the read request has a `scanId` (the whole import flow, the retake tour), the scan's
  `roomReads` counter is taken too (`429 room_read_limit`, unchanged). A read from the gallery (no scan) is
  not tied to a scan; the per-room and daily caps guard it.
- **One read per room at a time:** while the room's `job` is queued or running (checked through
  `expire_if_stale`), a new read answers `409 room_busy` ("Lumen is reading this room now. Wait for it to
  finish."). Set with `ConditionExpression: attribute_not_exists(job) OR job = :seen`.
- **Money:** Fable 5.2 at $8 / $40 per million tokens. A 1600 × 1200 photo is about 2,500 tokens, so 60 photos
  are about 150k tokens in ($1.20) plus up to 24k out ($0.96): $1–2.20 a read, about $1.50 typical. 20 photos
  at 2048 px are about 80k in, as before. 100 photos in one request are made about 1000–1120 px (1,000–1,300
  tokens each): 100–130k in, still about $1–2.20. 101–150 photos go in two passes of 51–75 photos (each made
  1280–1600 px, about 130–190k tokens in a pass, the second also carrying the first answer, a few thousand
  tokens): about $2.10–3.00 in plus up to 2 × 24k out ($1.92), so **about $3–5 a read**. Worst case for a day:
  the 40 daily reads at $5 is $200, the same ceiling the daily budget already set for reads, now at a higher
  price per read; the owner can lower `import_ai_reads_per_day`. Token usage is added to the scan (when there is one, unchanged) and
  always to the room's item (`inTok`, `outTok`, `calls`).

## Images for the read (worker)

New module `api/src/home_api/importer/images.py` (Pillow; `uv add pillow`):

```python
def fit_for_read(images: list[bytes]) -> list[bytes]: ...
def thumbnail(jpeg: bytes) -> bytes: ...
```

`fit_for_read` rules, in order:
1. `Image.MAX_IMAGE_PIXELS = 2048 * 2048 + 1` (every kept photo is at most 2048 px; anything bigger is refused
   as broken, `bad_photo`).
2. If `len(images) <= READ_BIG_COUNT` and `sum(len) <= READ_BYTES_BUDGET`: send them exactly as uploaded
   (at most 2048 px; Claude reads them at up to 2576 px / 4,784 tokens, as before).
3. Otherwise, for each `(edge, quality)` in `READ_STEPS`: re-encode every image with its long side at most
   `edge` (never made bigger), `img.draft("RGB", ...)` first for a fast JPEG decode, `ImageOps.exif_transpose`
   not needed (uploads have no EXIF), `convert("RGB")`, `resize` with `Image.LANCZOS`, saved as JPEG at
   `quality`, `optimize=True`, no EXIF, no ICC. Stop at the first step whose total is within
   `READ_BYTES_BUDGET`. If even the last step is over (cannot happen with 100 photos, the most in one
   request: about 120 KB each at 1000 px, 12 MB), use the last step anyway and log `{"photos": n, "bytes": total}` (never contents).
4. With more than 20 images every image ends at most 1600 px, inside the 2000 × 2000 rule.
5. A picture Pillow cannot open fails the job with `bad_photo`, refunded, as today (`jpeg_size` stays the
   first, cheap check).

`thumbnail`: `draft("RGB", (384, 384))`, `thumbnail((384, 384), Image.LANCZOS)`, JPEG quality 70, no metadata.

Packaging: Pillow ships `manylinux_2_28_aarch64` wheels (no `manylinux2014` wheel for 3.13). `api/build.sh`
changes `--python-platform aarch64-manylinux2014` to `--python-platform aarch64-manylinux_2_28` (the python3.13
Lambda runtime is Amazon Linux 2023, glibc 2.34); every other locked wheel is older-glibc compatible. `mypy
--strict` passes with Pillow's own type hints; `ruff` unchanged. The worker's memory goes from 1024 to 1536 MB
(Lambda CPU grows with memory: 60 decodes and encodes in a few seconds), and to 2048 MB with 150 photos a read
(2026-12-16).

`fit_for_read` works on the pictures of one request: a read in passes calls it once per pass, all of them before
the first model call, so a broken picture still fails the job as free (`bad_photo`, refunded).

## Reads in passes (worker, 2026-12-16)

Claude takes at most 100 images in one request. A room read of more photos (up to `PHOTOS_PER_ROOM_READ`, 150)
goes in passes, all inside one job, one worker run and one daily AI read:

1. **Split** (`importer/ai.py` `passes(count)`): one pass up to `IMAGES_PER_CALL` (100) photos, so every read
   that worked before is sent exactly as before. Above that, as few passes as fit (two for 101–150), the photos
   dealt out in turn: photo 1 to pass 1, photo 2 to pass 2, photo 3 to pass 1, and so on (150 → 75 + 75, 101 →
   51 + 50). The tour's order is doorway, corners, wall close-ups, across the room, ceiling, then added photos,
   so each pass sees the whole room, not one half of it. Captions keep the numbers of the whole read ("Photo 3
   of 150. …").
2. **Fit**: `fit_for_read` per pass, each pass within `READ_BYTES_BUDGET` and the 2000 px rule on its own.
3. **Time**: the time left (less `WORKER_RESERVE_SECONDS`) is split evenly over the passes; a pass sees only its
   share plus what earlier passes did not use, so the last pass always has time. The worker Lambda runs up to
   900 s (was 600): a call of a two-pass read gets about 220 s, its SDK retry the same.
4. **Pass 1** is a normal room read of its photos (`room_prompt`, the `submit_room` tool, primary,
   primary, escalation).
5. **Each later pass** gets the same room prompt for its photos, then `refine_prompt`: the answer so far as JSON
   (the `submit_room` fields), and the rule: keep what these photos agree with or do not show, correct what they
   clearly show differently, add what only they show, remove a piece only when these photos clearly show it is
   not there (one object seen in both sets is one object), give every field in full, and in `missing` keep only
   what neither set shows. Its answer replaces the earlier one.
6. **Result**: the last answer that validated goes through `room_proposal` as before. Usage and attempts are
   added up over the passes (one `Usage` shared by every `ai.read`). `lastRead.photosRead` is the number of
   photos that answer has seen.
7. **A later pass that fails** (unreadable after its three tries, timed out, busy) leaves the answer so far: the
   read is `done` with the photos of the passes that answered (`photosRead` says how many, and the room photos
   page tells the owner, "Room photos page"), and the log says
   `room read pass failed, kept the answer so far` with the pass and error code only. Those photos were read and
   paid for, so throwing the answer away would only cost the owner another read. A failed first pass fails the
   job exactly as a one-pass read fails.

Decisions (2026-12-16): passes rather than separate reads merged in code, because merging two furniture lists
by position is guesswork while Claude can match objects it sees against an answer it is given; dealt-out photos
rather than "the first 100, then the rest", because the first answer then already covers every wall; one daily
AI read per read whatever the passes, because the daily budget counts what the owner starts.

## HTTP API (CONTRACT.md v1.9)

All owner-only (Cognito), new router `api/src/home_api/routes/rooms.py`, mounted in `app.py`. Errors are always
`{"error":{"code":"snake_case","message":"Plain sentence."}}` raised as `ApiError`. Every route checks the
path's `roomId` against `^[A-Za-z0-9_-]{1,64}$` first (`400 invalid_request`, "That room id cannot keep
photos."). Times are ISO 8601 UTC.

Shared types (TypeScript in `shared/contract.ts`, the same JSON in Python):

```ts
// v1.9 — room photos (docs/ROOM-PHOTOS.md)
export type RoomShotKind = 'doorway' | 'corner' | 'closeup' | 'wall' | 'ceiling' | 'extra';
export type RoomShotInfo = {
  kind: RoomShotKind;
  stand: [number, number] | null;   // metres on the plan, where the owner stood
  look: [number, number] | null;    // metres on the plan, what the camera pointed at
  text: string;                     // 1..200 chars: the words the tour showed
};
export type RoomPhotoSource = 'tour' | 'added' | 'missing';
export type RoomPhoto = {
  id: string;                       // slot id k_<16 hex>, stable when the photo is replaced
  url: string;                      // presigned GET, the full photo
  thumbUrl: string;                 // presigned GET, 384 px thumbnail
  widthPx: number; heightPx: number; bytes: number;
  takenAt: string;                  // when this slot was first filled
  replacedAt: string | null;        // when the photo in this slot was last replaced
  source: RoomPhotoSource;
  shot: RoomShotInfo | null;
  ask: string | null;               // the "take this photo" text it answers (source 'missing')
};
export type RoomMissingKind = 'wall' | 'corner' | 'closeup' | 'ceiling' | 'floor' | 'window' | 'door' | 'object';
export type RoomMissingPhoto = {
  id: string;                       // m1, m2, … inside one read
  text: string;                     // 1..160 chars, plain words: where to stand, what to photograph, why
  kind: RoomMissingKind;
  wall: number | null;              // 0-based outline wall, or null
  corner: number | null;            // 0-based outline corner, or null
};
export type RoomLastRead = {
  jobId: string; at: string;
  status: 'done' | 'failed';
  confidence: number | null;        // 0..1
  missing: RoomMissingPhoto[];
  photosRead: number;
};
export type RoomPhotos = {
  roomId: string;
  photos: RoomPhoto[];              // in order
  expiresAt: string;                // when the links stop working
  lastRead: RoomLastRead | null;
  reading: { jobId: string } | null;// a read queued or running now
  readsToday: number;               // reads of this room today
  limits: { photosPerRoom: number; photosPerRead: number; readsPerRoomPerDay: number };
};
export type KeepPhoto = {
  photoId: string;                  // p_<16 hex>, uploaded to the scan as kind 'photo'
  shot: RoomShotInfo | null;
  source: RoomPhotoSource;
  ask: string | null;               // 1..160 chars when source is 'missing'
};
export type RoomOpeningIn = { wall: number; kind: 'door' | 'window'; centerCm: number; widthCm: number };
export type RoomReadBody = {
  room: { id: string; name: string; archetype: RoomArchetype; polygon: [number, number][] }; // cm, like today
  ceilingCm?: number;               // 200..500, default 250
  openings: RoomOpeningIn[];        // the plan's doors and windows on this room's walls, at most 64 ([] when left out)
  scanId: string | null;            // the import flow's scan (counts on its roomReads), or null
  slotIds: string[] | null;         // a subset to read, in order; null = every kept photo
};
// The room result (job.result for type 'room') gains `check`:
export type RoomWallCheck = {
  wall: number; planCm: number;
  status: 'matches' | 'different' | 'not_seen';
  seenCm: number | null; suggestCm: number | null; confidence: number; reason: string;
};
export type RoomCornerCheck = {
  corner: number; planDeg: number;
  status: 'matches' | 'different' | 'not_seen';
  seenDeg: number | null; suggestDeg: number | null; confidence: number;
};
export type RoomFeature = {
  id: string;                       // x1, x2, …
  wall: number; kind: 'door' | 'window' | 'niche';
  centerCm: number;                 // from the wall's first corner along the wall to the middle
  widthCm: number; sillCm: number | null; headCm: number | null;
  planOpening: number | null;       // index into the request's openings it corrects, or null (the plan lacks it)
  confidence: number;
};
export type RoomCheck = {
  confidence: number | null;
  missing: RoomMissingPhoto[];
  walls: RoomWallCheck[];           // exactly one per outline wall, in order
  corners: RoomCornerCheck[];       // exactly one per outline corner, in order
  features: RoomFeature[];
};
```

The job document (`GET /api/import/jobs/{id}`) changes: `scanId` is `string | null`, and it gains
`roomId: string | null` (set for room reads).

### `GET /api/import/rooms/{roomId}/photos` → 200 `RoomPhotos`

A room with no item (or a gone one) answers 200 with `photos: []`, `lastRead: null`. `reading` is the room's
`job` when that job (after `expire_if_stale`) is still queued or running; otherwise null (and `job` is removed).
Links: two presigned GETs per photo, `expiresAt = now + 900 s`. Never 404. The gallery loads the photos again a
minute before `expiresAt`, and at once when the page comes back into view after it, so a page left open never shows
a broken picture.

### `PUT /api/import/rooms/{roomId}/photos` → 200 `RoomPhotos` (the whole set, from a tour)

Body `{ "scanId": "s_…", "photos": KeepPhoto[] }` (1..150). The room's kept set becomes exactly these photos, in
this order, as new slots. Used when a photo tour of the room finishes (the whole import, "Take all photos again").
A room the owner went back to in the tour and changed (docs/LAYOUT-IMPORT.md "Look back, choose, save") is sent
with `PUT` again: its new whole set takes the place of the first one. A room only looked at is not sent again.
The photos the review kept on top of the tour's (`POST`, Lumen's asks) are put in that new set too, after the
tour's, so none is lost.

Steps (all of them for `POST` too):
1. `scan_or_404(scanId)`; pydantic body check (`400 invalid_request`): ids match `photos.ID_PATTERN` and start
   with `p_`, no id twice, `shot.text` 1..200, `ask` 1..160 and only with `source: "missing"`, stand/look
   within ±200 m.
2. Every source `scans/<scanId>/photo/<photoId>.jpg`: exists (`404 no_photo`, "A picture has not finished
   uploading. Try again."), at most 5 MiB (`413 too_large`), a JPEG at most 2048 px on its long side with no
   metadata (`importer/jpeg.py` `jpeg_size` + `has_metadata`, moved from `routes/snap.py` `jpeg_metadata`;
   `400 not_jpeg`, "A picture could not be used. Take it again."). Nothing is copied until all pass.
3. Copy each to `rooms/<roomId>/<photoId>.jpg` and write its thumbnail (`images.thumbnail`), 8 at a time
   (`ThreadPoolExecutor(max_workers=8)`; 60 photos take about 1–2 s, so 150 about 3–5 s, inside the API's 15 s).
4. Write the item (`rev` condition, create with `attribute_not_exists(pk)` when new; `state = kept`, remove
   `goneAt`/`ttl`), `ADD ids :room` on the index.
5. Only then delete the files of the slots that are no longer in the set (`PUT`) and their thumbnails.
6. A failure after step 3 deletes the files it copied (best effort) and answers the error; the old set stays.

### `POST /api/import/rooms/{roomId}/photos` → 200 `RoomPhotos` (add)

Body as `PUT`. The photos are added at the end as new slots. A `photoId` that is already a file of this room is
skipped (so a retry or a phone photo seen twice adds it once). More than 150 in all after the add:
`429 room_photo_limit` ("This room has 150 photos. Delete some first."), nothing added.

### `PUT /api/import/rooms/{roomId}/photos/{slotId}` → 200 `RoomPhotos` (replace one)

Body `{ "scanId": "s_…", "photoId": "p_…", "shot"?: RoomShotInfo | null, "ask"?: string | null }`. The slot keeps
its id, its place, its `takenAt`, `source`, and its `shot` and `ask` unless the body gives them; `file`,
`widthPx`, `heightPx`, `bytes` become the new photo's and `replacedAt` is now. The old file and thumbnail are
deleted after the item is written. Unknown slot: `404 no_photo` ("That photo is not there any more."). The same
`photoId` as the slot's own file changes only `shot`/`ask`; a `photoId` that is already the file of **another**
slot is refused (`400 invalid_request`), so one file is never in two slots.

### `DELETE /api/import/rooms/{roomId}/photos/{slotId}` → 200 `RoomPhotos`

Removes the slot, then deletes its file and thumbnail. Unknown slot: `404 no_photo`.

### `DELETE /api/import/rooms/{roomId}/photos` → 200 `{ "deleted": number }`

Deletes every object under `rooms/<roomId>/` and `gone/<roomId>/` (listed, so stray files go too), the item and
the index entry. `lastRead` goes with the item. The furniture in the layout stays.

### `POST /api/import/rooms/{roomId}/read` → 202 `{ "job": Job }`

Body `RoomReadBody`. Checks, in this order:
1. `room.id == roomId`, polygon 3..`MAX_ROOM_CORNERS` points with area (`400 invalid_request`, as the scan
   route), `openings[].wall` within the polygon's walls, `centerCm` and `widthCm` finite and ≥ 0.
2. The kept set (or `slotIds` from it, every id must be in it, `404 no_photo`) has 1..150 photos
   (`400 no_photos`, "This room has no photos yet. Take some first.").
3. `require_ai` (`409 ai_not_connected`), one read per room (`409 room_busy`).
4. When `scanId` is given: `scan_or_404`, then `take(scanId, "roomReads", 1, ROOM_READS_PER_SCAN)`
   (`429 room_read_limit`).
5. Per room per day (`429 room_daily_limit`), then the daily AI read (`429 daily_limit`). Each later failure
   gives back what the earlier steps took, as `_start_read` does now.
6. `start_job(svc, scanId or None, "room", job_input)` with
   `job_input = { "source": "room", "roomId", "keys": [rooms/<roomId>/<file>.jpg …], "photoNotes": [str …],
   "room": {id, name, archetype, polygon (cm)}, "ceilingCm", "openings", "day" }`, and the item's `job` set.

`photoNotes[i]` is what is known about photo _i_ (`rooms.note`); the worker numbers the photos it actually sends
and puts each caption before its image in the request (below). The scan route
`POST /api/import/scans/{scanId}/room-read` stays as it is (the web no longer calls it); its reads also go through
`fit_for_read` and also return `check`.

### Phone camera (pairing)

No new phone routes. The owner's computer makes a pairing for a scan as today, with a tour of one room:
- `routes/pairing.py` `Shot.kind` gains `"extra"` (the planned-shot list may now hold the gallery's asks).
- `TourRoom.shots` stays at most 20 (`PLANNED_SHOTS_PER_ROOM`); `MAX_SHOTS_PER_ROOM` (photos the phone may send of
  one room) becomes 60, and 150 in v1.14.
- `POST /api/snap/session` `limits` gains `maxPhotosPerRoom: 60` (150 in v1.14), so the phone's "Add another photo of this
  room" stops at the right place.
- The phone uploads to the scan exactly as today. The **computer** turns arrived photos into kept ones: it polls
  `GET .../pairing` and calls `POST /api/import/rooms/{roomId}/photos` (add) or
  `PUT .../photos/{slotId}` (replace) with the arrived `photoId`s. A slot retaken on the phone (same
  `room_shot`, new `photoId`) replaces the photo the computer kept for it. The phone never gets a room route.

### Room deleted

`PUT /api/layout` (`routes/layout.py`), after the layout is saved, calls `rooms.reconcile(svc, room_ids)` with the
saved layout's room ids. Best effort: any error is logged by type only and never fails the save.
- Read `ROOMPHOTOINDEX`. Each id there that is **not** in the layout and is `kept`: set `state = gone`, `goneAt =
  now`, `ttl = now + 3 days` (`rev` condition), then move its files and thumbnails `rooms/… → gone/…` (copy,
  then delete). The lifecycle rule deletes `gone/` objects a day later, DynamoDB TTL the item after 3.
- Each id there that **is** in the layout and is `gone` (the owner pressed Undo, or the room came back): move the
  objects that are still in `gone/` back to `rooms/`, drop the records whose files are no longer there, set
  `state = kept`, remove `goneAt` and `ttl`.
- A gone item whose objects are still under `rooms/` (a move that failed) is moved again on the next save.
- The Plan says it when a room with photos is deleted: "Kitchen's photos go tomorrow. Undo brings them back."
  (Plan's room delete, `ui/Plan.tsx` `onDelete`, shows it as the store's message when
  `roomPhotoCount(roomId) > 0`; the count comes from the gallery cache in `lib/room-photos.ts`, 0 when unknown,
  in which case no message.)
- Replacing the whole layout with an import ("Use this layout") gives new room ids, so the old rooms' photos go
  the same way.

### IAM and Terraform

- `infra/api.tf` API role, `ImportFiles`: add `"${bucket}/rooms/*"` and `"${bucket}/gone/*"` to
  Get/Put/DeleteObject. `ImportListScan`: `s3:prefix` also `rooms/*` and `gone/*`.
- `infra/import.tf` worker: `ReadScanFiles` also `"${bucket}/rooms/*"` (GetObject only; the worker never writes or
  deletes kept photos). `DeleteScanPhotos` stays on `scans/*/photo/*` (the old route still deletes its scan
  photos after a read). Memory 1536 MB. Lifecycle: rule `gone-1-day`, `filter { prefix = "gone/" }`,
  `expiration { days = 1 }`, next to `scans-30-days` and the multipart rule. Comment above the rules updated:
  kept room photos under `rooms/` never expire.
- `infra/locals.tf` `routes`, all `true` (Cognito): `GET /api/import/rooms/{id}/photos`,
  `PUT /api/import/rooms/{id}/photos`, `POST /api/import/rooms/{id}/photos`, `DELETE /api/import/rooms/{id}/photos`,
  `PUT /api/import/rooms/{id}/photos/{slotId}`, `DELETE /api/import/rooms/{id}/photos/{slotId}`,
  `POST /api/import/rooms/{id}/read`.
- `infra/tests/main.tftest.hcl`: the lifecycle has `scans-30-days` (30, `scans/`) and `gone-1-day` (1, `gone/`)
  and no rule on `rooms/`; the worker policy has no write on `rooms/*`; the new routes need a token.
- `infra/bootstrap` is not touched (everything above is inside the existing boundary).

## The AI: what the room read now returns

### Prompt (`importer/ai.py` `room_prompt`)

The request content is, per photo, a text block then its image block, then the prompt:
- Caption for photo _i_ of the _n_ sent (`rooms.caption`, in the worker, from the note the API stored with the
  job): `Photo {i+1} of {n}. {shot words}` where shot words are, when `shot` has stand and look:
  `Taken standing at ({x} cm, {y} cm), looking towards ({x} cm, {y} cm): "{shot.text}"`; with only text:
  `"{shot.text}"`; for source `missing`: `This photo answers your request: "{ask}"`; nothing known: empty.
  Coordinates are the plan's, centimetres, whole numbers.
- The prompt keeps every current paragraph and gets these (exact text, `{}` filled in):

```
The outline's walls, as the plan has them (inside faces):
Wall 1: corner 1 ({x1}, {y1}) to corner 2 ({x2}, {y2}), {len} cm. …one line per wall…
Corner angles inside the room: corner 1 {deg}°, corner 2 {deg}°, …
Doors and windows on the plan: Door 1 on wall 2, its middle {c} cm from corner 2, {w} cm wide. …or "none"…

Check the walls: for every wall, say whether the photos agree with its length. Measure against things of known
size (doors, tiles, counters, the ceiling height, furniture you measured). Only say "different" when the photos
clearly show it, and give the inside length you measured. Do the same for every corner's angle. Say "not_seen"
for a wall or corner the photos do not show well enough.
Doors, windows and niches: list only the ones the plan does not have, or has at a clearly different place or
size (then give its number from the list above). center_cm is measured along the wall from its first corner.

What is missing: if anything stops you from being exact (a wall you cannot see, the top of a wardrobe, a dark
corner, a hidden lamp, the floor under a bed), list the photos you need in "missing", at most 8. Each one is one
plain sentence a 7-year-old understands: where to stand, what to point the camera at, and why. Give the wall or
corner number when you know it. Example: "Stand by the door and take a photo of the top of the wardrobe on wall
3, so I can see the gap up to the ceiling." Never ask for a photo the ones you have already show.
confidence: how sure you are, 0 to 1, that the furniture, the sizes and the walls are exact. Below 0.85, always
say in "missing" what would make you sure.
```

### Tool schema additions (`proposals.ROOM_TOOL`, strict)

Strict rules kept: no numeric or string bounds, every key required, `additionalProperties: false`, a nullable
enum is `anyOf [ {type: string, enum}, {type: null} ]`, never an enum with a type list. New top-level keys
(added to `_obj({...})` after `lamps`, before `notes`):

```json
"confidence": {"type": "number", "description": "0 to 1: how sure you are that the furniture, sizes and walls are exact."},
"missing": {
  "type": "array",
  "description": "Extra photos you need to be exact, at most 8. Empty when you need none.",
  "items": {"type": "object", "additionalProperties": false,
    "required": ["text", "kind", "wall_number", "corner_number"],
    "properties": {
      "text": {"type": "string", "description": "One plain sentence: where to stand, what to photograph, and why."},
      "kind": {"type": "string", "enum": ["wall", "corner", "closeup", "ceiling", "floor", "window", "door", "object"]},
      "wall_number": {"type": ["integer", "null"], "description": "Wall it is about (wall 1 runs from corner 1 to corner 2), or null."},
      "corner_number": {"type": ["integer", "null"], "description": "Corner it is about, or null."}}}},
"walls": {
  "type": "array",
  "description": "One entry for every wall of the outline.",
  "items": {"type": "object", "additionalProperties": false,
    "required": ["wall_number", "status", "seen_length_cm", "confidence", "reason"],
    "properties": {
      "wall_number": {"type": "integer"},
      "status": {"type": "string", "enum": ["matches", "different", "not_seen"]},
      "seen_length_cm": {"type": ["number", "null"], "description": "Inside length you measured, or null."},
      "confidence": {"type": "number", "description": "0 to 1."},
      "reason": {"type": "string", "description": "What you measured it against, short. Empty when it matches."}}}},
"corners": {
  "type": "array",
  "description": "One entry for every corner of the outline.",
  "items": {"type": "object", "additionalProperties": false,
    "required": ["corner_number", "status", "seen_angle_deg", "confidence"],
    "properties": {
      "corner_number": {"type": "integer"},
      "status": {"type": "string", "enum": ["matches", "different", "not_seen"]},
      "seen_angle_deg": {"type": ["number", "null"], "description": "Angle inside the room you measured, or null."},
      "confidence": {"type": "number"}}}},
"features": {
  "type": "array",
  "description": "Doors, windows and niches the plan does not have or has wrong.",
  "items": {"type": "object", "additionalProperties": false,
    "required": ["wall_number", "kind", "center_cm", "width_cm", "sill_cm", "head_cm", "plan_opening", "confidence"],
    "properties": {
      "wall_number": {"type": "integer"},
      "kind": {"type": "string", "enum": ["door", "window", "niche"]},
      "center_cm": {"type": "number", "description": "Along the wall from its first corner to the middle."},
      "width_cm": {"type": "number"},
      "sill_cm": {"type": ["number", "null"], "description": "Windows and niches: bottom edge above the floor."},
      "head_cm": {"type": ["number", "null"], "description": "Top edge above the floor."},
      "plan_opening": {"type": ["integer", "null"], "description": "Its number in the plan's list when it corrects one; null when the plan lacks it."},
      "confidence": {"type": "number"}}}}
```

`RawRoom` gains, with defaults so old answers and fixtures still validate:
`confidence: float | None = None`, `missing: list[RawMissing] = []`, `walls: list[RawWallCheck] = []`,
`corners: list[RawCornerCheck] = []`, `features: list[RawFeature] = []` (each model mirrors its schema above,
`allow_inf_nan=False` on every float). `test_tool_schemas_are_strict` covers the new keys unchanged.

### Validation and clamping (`proposals.room_proposal`, new `check` block)

`room_proposal(raw, room_id, polygon, ceiling_cm, openings)` (new `openings` argument, the request's list) adds
`"check": room_check(...)` to the result. Flags use paths `missing`, `walls[i]`, `corners[i]`, `features[i]`
(result indexes) and the codes `clamped` / `dropped`. Constants:

| Name | Value |
|---|---|
| `MAX_MISSING` | 8 |
| `MISSING_TEXT_CHARS` | 160 (whitespace collapsed, cut at the last space before 160, `…` added) |
| `SUGGEST_MIN_CONFIDENCE` | 0.6 |
| `LENGTH_MIN_DIFF_CM` | 3 |
| `LENGTH_MAX_DIFF_CM` | `max(60, 0.25 × plan length)` |
| `ANGLE_MIN_DIFF_DEG`, `ANGLE_MAX_DIFF_DEG` | 2, 20 |
| `RECT_PAIR_CM` | 5 |
| `MAX_FEATURES` | 12 |
| `FEATURE_MIN_CONFIDENCE` | 0.5 |
| `EXACT_CONFIDENCE` | 0.85 (the web's "sure" line, `web/src/lib/room-photos.ts`; not in the API) |

- **confidence:** `None` stays `None`; otherwise clamped to 0..1, 2 decimals.
- **missing:** empty texts dropped; duplicates (case and spaces ignored) dropped; at most 8 (`dropped` flag on
  `missing` for the rest); `wall_number` outside 1..n → `wall: null`, else `wall = wall_number - 1`; same for
  corners; ids `m1…`.
- **walls:** `planCm` = the outline edge length, 1 decimal. An entry whose number is outside 1..n, or a second
  entry for the same wall, is dropped (`dropped` on `walls`). Walls with no entry get `not_seen`. `seenCm` is
  clamped to `MIN_WALL_CM`..2000 (flag `clamped`) and rounded to whole cm. `suggestCm = seenCm` only when
  status is `different`, `confidence ≥ 0.6` and `3 ≤ |seen − plan| ≤ LENGTH_MAX_DIFF_CM`; a bigger difference
  keeps `suggestCm: null` and flags `walls[i]` "Lumen sees this wall differently but is not sure enough.
  Measure it." The same flag is given to a `different` wall whose confidence is below 0.6 (the owner still
  learns the wall may be off), and corners get the same rule with their own sentence. A `matches` or `not_seen` entry always has `seenCm`/`suggestCm` null. `reason` collapsed, at
  most 120 chars.
- **rectangles** (4 corners at right angles, as `layout-edit.ts` `isRectRoom`, within 0.5°): opposite walls
  (0/2, 1/3) are one length. When both have a suggestion: within 5 cm of each other, both become their average
  (whole cm); otherwise the one with the lower confidence loses its suggestion (flag "The photos do not agree
  about this wall's length."). Corner suggestions on a rectangle are dropped unless at least two corners
  suggest the same change (a real rectangle that is a little off is shown by its walls).
  When only one wall of a pair suggests and its opposite wall says `matches` with at least the same
  confidence, that suggestion is dropped with the same flag (the walls of a rectangle cannot differ).
- **corners:** `planDeg` = the interior angle (signed by the outline's winding, 0..360, 1 decimal).
  Same dropping and filling as walls. `seenDeg` clamped to 30..330. `suggestDeg` only when `different`,
  `confidence ≥ 0.6` and `2 ≤ |seen − plan| ≤ 20`.
- **features:** dropped when `confidence < 0.5`, the wall is outside 1..n, or more than 12. `centerCm` clamped
  to 0..wall length, `widthCm` to `OPENING_WIDTH_CM` and the wall length; doors: `sillCm: null`, `headCm`
  clamped to 150..ceiling (null stays null); windows and niches: `sillCm` 0..ceiling − 30, `headCm`
  sill + 20..ceiling. `plan_opening` is 1-based in the prompt's list; outside it, or naming an opening on a
  different wall, becomes `null`. Ids `x1…`.

### Worker (`importer/jobs.py`)

- `source == "room"` jobs: read every key; a key that is gone (the owner deleted that photo while the job was
  queued) is skipped together with its note; none left → `no_photo` (refunded). Then `fit_for_read`, and each
  photo left gets its caption, numbered among the photos sent ("Photo 2 of 23").
- `ai.read(..., images=fit, captions=captions)`: `content` becomes `[text(caption_i), image_i …, text(prompt)]`
  (an empty caption adds no block).
- After a done or failed room-source read: `rooms.finish_read(svc, roomId, job)` writes `lastRead`
  (`{jobId, at, status, confidence, missing, photosRead}`; `confidence`/`missing` from `result.check`, or
  null/[] when failed), adds the usage, removes `job` (only when it is this job). A refunded failure also gives
  back the room's day count. A failed read never replaces a `lastRead` that is `done`, so the last "take these
  photos" list stays on screen after a failure; it only takes the place of an earlier failed one.
- Room-source jobs **never delete** photos. The `bucket.delete(...)` after a done read runs only for jobs whose
  keys are under `scans/` (the old route), unchanged.
- `job["scanId"]` may be null: `add_usage` to the scan only when there is one.

## Web

**Drawing:** `docs/drawings/room-photos.html` (UI-RP-001: the page column, asks box, photo tile, add-photo
sheets; `room-photos.png`) and the motion film `docs/drawings/room-photos-motion.html`. Note 5 there flags a
phone bug: the tiles overflow their 158 px column because the Replace / Delete row sets the track to 181 px.

### Types and client (`web/src/lib/layoutImport.ts`)

- Imports the v1.9 types from `shared/contract.ts`; `RoomResult` gains `check?: RoomCheck`; `Job` gets
  `scanId: string | null` and `roomId?: string | null`.
- `ImportApi` gains:
  ```ts
  roomPhotos(roomId: string): Promise<RoomPhotos>;
  setRoomPhotos(roomId: string, scanId: string, photos: KeepPhoto[]): Promise<RoomPhotos>;      // PUT
  addRoomPhotos(roomId: string, scanId: string, photos: KeepPhoto[]): Promise<RoomPhotos>;      // POST
  replaceRoomPhoto(roomId: string, slotId: string, scanId: string, photoId: string): Promise<RoomPhotos>;
  deleteRoomPhoto(roomId: string, slotId: string): Promise<RoomPhotos>;
  deleteAllRoomPhotos(roomId: string): Promise<number>;
  readRoom(roomId: string, body: RoomReadBody): Promise<Job<RoomResult>>;
  ```
- `importErrorText` gains: `room_photo_limit` "This room has 150 photos. Delete some first.", `room_busy`
  (the API's own sentence, which says whether a read is running or someone else is changing the photos; with none,
  "Lumen is reading this room now. Wait for it to finish."), `no_photo` (the API's sentence too, "That photo is not
  there any more." for a gone slot), `no_photos` "This room has no photos yet. Take some
  first.", `room_daily_limit` "Lumen has read this room 6 times today. Try again tomorrow.", `not_jpeg` "That
  photo could not be used. Take it again.".
- `ImportInfo.limits` gains `photosPerRoom`, `readsPerRoomPerDay` (`GET /api/import` returns them;
  `photosPerRoomRead` is now 150, `photosPerScan` 1000). `ImportInfo` gains `roomReadCostHint`
  ("About $1–5 a room read") for the gallery's Read button (`RoomPhotosPage` `COST_TEXT` shows the same words).

### Pure logic (tested in `web/test`)

`web/src/lib/room-photos.ts` (new):
- `roomPhotosSupported(id)`; `photosUrl(roomId)` = `/plan/photos?room=<id>`; `photosRoomId(search)`.
- `keepFromTour(shots: Shot[], photoIds: (string | undefined)[], planned: number): KeepPhoto[]` (planned shots →
  `source: 'tour'`, added → `'added'`, shot info from the tour in metres).
- `askAnswered(lastRead, photos)`: the missing items with a photo whose `ask` equals their text taken after
  `lastRead.at` ("You took this one").
- `newSinceRead(lastRead, photos)`: photos taken or replaced after the last read (the "Read the room again"
  button is the main button when > 0).
- `unreadByLastRead(lastRead, photos)` (2026-12-16): photos older than the last finished read, less
  `lastRead.photosRead` (never below 0; the page always reads the whole set, so these are the ones a failed later
  pass left out). `partialReadWords(lastRead, photos)`: the sentence the page shows when it is above 0, else null.
- `readState(photos, info)`: `{ can: boolean; why: string | null; left: number }` (no photos, reading now, AI off,
  no reads left today, 6 reads of this room today).
- `roomPhotoCount(roomId)` and a tiny cache of the last `RoomPhotos` per room (module-local; `reset*ForTests()`).

`web/src/lib/room-check.ts` (new), all metres on the layout, all through existing `layout-edit.ts` ops:
- `wallAlongEdge(l, a, b): number | null` — the wall whose centre line is parallel to the outline edge a→b
  (`|cross| < 0.02`), both ends within `thickness / 2 + 0.03 m` of the edge's line (`distanceToWall` /
  `projectOnWall`), and overlapping at least half the edge; the nearest such wall, or null.
- `roomOpenings(l, roomId): RoomOpeningIn[]` — for each outline edge, the openings of `wallAlongEdge`, their
  centre moved onto the edge and measured from the edge's first corner (cm), for the read body.
- `checkItems(l, roomId, check): CheckItem[]` — the suggestions still worth asking: a wall whose current edge
  length is already within 1 cm of `suggestCm`, or a corner within 0.5° of `suggestDeg`, is left out (accepting
  a rectangle's wall fixes its opposite wall too). Features with `planOpening` whose opening already matches
  within 5 cm are left out.
- `applyWallLength(l, roomId, wall, metres): { layout, ok }` —
  - Rectangle (`isRectRoom`): the side across (wall + 1, corners wall + 1 and wall + 2) moves by
    `d = u · (metres − current)` (u: the edge's direction). The wall along that side (`wallAlongEdge`) moves with
    `moveWallCarry(l, w, d[0], d[1])` (joined walls stretch, T-walls and corners on its centre line follow).
    Then every room corner that lies on either face of that wall (this room's two moving corners, and a
    neighbour room's corners on the other face) goes to its old place + d with `moveVertex` (absolute, so a
    corner `moveWallCarry` already moved is not moved twice). No wall found: only `setRoomEdgeLength`.
  - Any other shape: `setRoomEdgeLength(l, roomId, wall, metres)` (moves corner wall + 1), and the wall along
    this edge gets its end nearest that corner moved by the same `d` with `moveWallEnd(l, w, end, p + d, true)`
    (joined walls follow, so the next wall turns with the outline).
  - `ok` is false when the op refused (the layout came back the same): the UI says "Lumen could not change that
    wall. Change it in the Plan." and plays Double Buzz.
- `applyCornerAngle(l, roomId, corner, deg): { layout, ok }` — keeps wall `corner − 1` and the length of wall
  `corner`; turns wall `corner` about its first corner to the new interior angle: corner `corner + 1` moves to
  the new point with `moveVertex`; the wall along that edge gets its far end moved with
  `moveWallEnd(..., true)` by the same offset.
- `applyFeature(l, roomId, f): { layout, ok }` — `door`/`window` with `planOpening: null`:
  `addOpeningFitted(l, w, kind, at, { width, sill, head })` where `w = wallAlongEdge` and `at =
  projectOnWall(wall, point on the edge at centerCm)`, metres; with `planOpening`: `updateOpening(l, w, index,
  { at, width, sill, head })`. A `niche` has no op (info only). No wall along the edge: `ok: false`.
  `planOpening` indexes the openings the read was sent, so the page keeps `openingRefs(l, roomId)` (layout wall
  and opening index of each) from when the read started and `checkItems` / `applyFeature` resolve through them: a
  door added meanwhile ("Add it", here or next door) shifts the live list and must never make "Move it" move a
  different opening.
- In the review only the newest "Use" shows Undo (the store's Undo takes back the newest layout change).
- `shiftReviewItems(items, roomBefore, roomAfter)` — after a wall change, proposed furniture and lamps whose
  centre is within `depth / 2 + 0.15 m` of a side that moved move with that side (cm), so the review's furniture
  still stands against the wall.
- `confidenceWords(c)`: ≥ 0.85 "Lumen is sure about this room.", ≥ 0.6 "Lumen is fairly sure.", below "Lumen is
  not sure yet.", null "".

`web/src/lib/shot-planner.ts`:
- `MAX_SHOTS_PER_ROOM = 150` (photos of one room on the phone or this device, added ones included),
  `PLANNED_SHOTS_PER_ROOM = 20` (what `planShots`, `shotCount` and `planRoomTour` cap at; they use it where
  they used `MAX_SHOTS_PER_ROOM`), `PHOTOS_PER_ROOM_READ = 150`, `MAX_PHOTOS = 1000` (a scan's photos).
- `missingShot(room, item: RoomMissingPhoto): Shot` — `kind: 'extra'`, `text: item.text`; with a wall: stand 1 m
  in from the wall's middle (`CLOSE_UP`), look at the middle; with a corner: stand 1 m from the corner along its
  bisector, look at the corner; `ceiling`/`floor`/neither: the room's middle, as `extraShot`.
- `againShot(photo: RoomPhoto, room): Shot` — the old shot with the text "Take this photo again: <old text>"
  (cut to 200 chars), or `extraShot` words when the photo had no shot.

`web/src/lib/import-merge.ts`: `roomHasFill(l, roomId)` — the room has furniture, or lamps with no `hueLightId`.

### Screens

**Room photos page** `web/src/ui/import/RoomPhotosPage.tsx`, route `/plan/photos?room=<roomId>` (Plan tab;
`Shell.tsx`: `importing` also covers `/plan/photos`, rendering this page). Header "Photos · <room name>", Back
to the Plan.
- Demo (`importApiFor` null): "In the demo Lumen can't keep photos. Sign in to see this room's photos." and Back.
- Room not in the layout: "Lumen can't find that room in your plan. Pick it again in the Plan."
- Top line: "24 photos of 150. Last read 3 days ago." (or "Not read yet.") and `confidenceWords(lastRead)`.
- When the last finished read could not look at every photo (a later pass failed, "Reads in passes"), under it:
  "Last time Lumen could only look at 51 of these photos. Read the room again so it sees them all."
  (`partialReadWords`), and **Read the room again** is the primary button.
- **"To make this exact, take these photos:"** card when `lastRead.missing` is not empty: one row per item, the
  text, a mini plan with the wall or corner marked, and **Take this photo** (48 px). A row already answered
  shows a check and "You took this one".
- **Grid** of tiles (thumbnail, number, the shot words in two lines, "Changed 2 days ago" when replaced). Each
  tile has **Replace** and **Delete** (icon + word, 48 × 48 px at least). Tapping the picture opens it full size
  (the `url`) with Previous / Next.
- Buttons: **Add photos** (primary while there are none), **Read the room again** (primary once there are
  photos newer than the last read; with "Uses 1 of today's AI reads (12 left). About $1–2 a room read."),
  **Take all photos again** (the retake tour, `/plan/import?room=<id>`), and at the end **Delete all photos**
  (danger).
- How a photo is taken: on a phone or tablet (`!browserWantsPhone()`), a hidden
  `<input type="file" accept="image/*" capture="environment">`; on a computer a small choice: **Use my phone**
  (QR code, below) or **Pick a file** (`accept="image/*"`, more than one allowed for Add). Every picture goes
  through `reencodeImage` (≤ 2048 px, metadata stripped) and is uploaded to the tab's scan (`scanKeeper`;
  `photo_limit` or `no_scan` makes a new scan, as now), then kept: Add → `addRoomPhotos` (source `added`, or
  `missing` with `ask` for "Take this photo"), Replace → `replaceRoomPhoto`.
- **Use my phone** (`web/src/ui/import/RoomPhoneDialog.tsx`, new): makes a pairing for the scan with a one-room
  tour (`phoneTourBody`): Replace → `[againShot(photo)]`; Take this photo → `[missingShot(item)]` for that item,
  or all unanswered asks for "Take them with my phone"; Add → `[extraShot]`. It polls the pairing; each arrived
  photo is kept once (add or replace, as above; a retaken slot replaces what it kept). "Done" stops the pairing.
- Delete one: `ConfirmDialog` "Delete this photo? It is gone for good." Delete all: "Delete all 24 photos of
  Kitchen? They are gone for good. The furniture stays."
- **Read the room again**: `readRoom(roomId, { room (cm), ceilingCm: roomCeilingCm, openings: roomOpenings,
  scanId: null, slotIds: null })`, then `navigate('/plan/import?room=<id>&job=<jobId>')`. A room already being
  read (`reading`) shows "Lumen is reading this room…" and the same link.
- Sounds: Screen Tap when a photo is kept, replaced or deleted, or a read starts; Double Buzz on every error. One
  arrow cursor, nothing changes it.

**Where it opens from**
- Plan → select a room → the room panel's "Photos" group (`PlanPanel.tsx`): "See this room's photos (24)"
  (`photosUrl(id)`, the count when the cache knows it) above the existing "Retake photos of this room", which
  is renamed **Take all photos again**. Both 48 px. Hidden when `!roomPhotosSupported(id)`.
- Rooms page (`ui/Pages.tsx` `RoomPanel`): a **Photos** button when a layout room is linked to this Hue room
  (`matchRooms(layout, home)` from `lib/placement.ts`); it opens the same page.
- The import flow's review (below): "See all photos of this room".

**Import flow changes (`ImportPage.tsx`)**
- When a room's photos are final (`startRoomRead`), the page first keeps them:
  `setRoomPhotos(roomId, scanId, keepFromTour(...))` (the whole set: these new photos take the place of the old
  ones), then `readRoom(roomId, { …, scanId, slotIds: null })`. The tour's start line says so on a retake:
  "These new photos take the place of the old ones."
- `?room=<id>&job=<jobId>` (from the gallery): no tour; straight to "filling" with that job, polled with
  `waitForJob`, then the review.
- Applying a room: `replaceRoomFill` (with the existing "Replace the furniture in <room>?" question) when
  `retakeId` is set **or** `roomHasFill(layout, roomId)`; otherwise `applyRoomFill`, as now. Hue-linked lamps
  always stay.
- "Try again" after a failed read calls `readRoom` again (the photos are already kept).

**Review additions (`ReviewStep.tsx`)**, per room, above the furniture, in this order:
1. `confidenceWords(check.confidence)`.
2. **"To make this exact, take these photos:"** — each missing item with **Take this photo** (this device's
   camera, or the phone dialog on a computer). Kept with `source: 'missing'`, `ask: text`. Under the list:
   **Read the room again** (primary once one of them is taken): a new `readRoom`, the page goes back to
   "filling" for this room, and the review shows the new result (the old one's edits are dropped).
3. **"Check the walls"** — one card per `checkItems` entry, with the mini plan marking it:
   - wall: "Lumen thinks the wall between corner 2 and corner 3 is 3.42 m. Your plan says 3.30 m." —
     **Use 3.42 m** / **Keep 3.30 m**;
   - corner: "Lumen thinks corner 3 is 92°. Your plan says 90°." — **Use 92°** / **Keep 90°**;
   - feature: "Lumen sees a window on the wall between corner 1 and corner 2 that your plan does not have." —
     **Add it** / **No**; a moved one: "…the door on wall 2 is 20 cm further along." — **Move it** / **No**;
     a niche: the sentence only, "Lumen can't draw niches yet.";
   - a wall Lumen sees 3 cm or more off with no suggestion (flagged "not sure enough"): "Lumen sees the wall
     between corner 2 and corner 3 differently, but is not sure enough. Measure it in the Plan." (no Use button);
   - a corner flagged "not sure enough": "Lumen sees corner 3 differently, but is not sure enough. Measure it in
     the Plan." (no Use button).
   The check's own flags on one wall, corner or door (`walls[i]`, `corners[i]`, `features[i]`) are not shown
   again as notices beside the furniture: the card names which one.
   Use → one `store.editLayout((l) => applyWallLength(...).layout)` (one undo step each), then
   `shiftReviewItems` on this room's review items, Screen Tap; refused → the message above, Double Buzz. Keep / No
   just hides the card. Lengths are shown in metres with 2 decimals, like the Plan's fields.
4. The furniture list as now.

**Phone (`ui/snap/SnapPage.tsx`, `PhoneTour.tsx`, `TourStep.tsx`)**: the "Add another photo of this room" cap
comes from `limits.maxPhotosPerRoom` (session) / `info.limits.photosPerRoom`, 150 (60 before v1.14), instead of 20. Planned shots
stay at most 20.

All words above are the exact UI strings. Touch targets ≥ 48 px, the default arrow cursor everywhere, Screen Tap
on success and Double Buzz on error, as docs/SOUNDS-AND-CURSOR.md.

### From inside the room (walking)

While walking (docs/WALK.md "Fix a wall from inside"), a tap on a wall opens a sheet with the kept photo nearest to
your view (Replace), Add photo (kept with a `wall` shot from where you stood to the spot you tapped), See all photos
and Read the room again. It uses the same keeper, routes and limits as the photos page; no new endpoint.

## Privacy

- Kept photos live only in the private import bucket (`rooms/`, `gone/`), are shown only through 15-minute
  presigned links to the signed-in owner, and are sent only to Claude on Amazon Bedrock for a room read.
- Logs carry ids, counts, sizes and error types, never photo bytes, captions, asks or AI text.
- Deleting a photo or all of a room's photos deletes the objects at once. Deleting a room deletes its photos a
  day later (Undo brings them back until then).
- The repo, tests and e2e use only generated images (Pillow in pytest, canvas in the web tests).

## Tests

API (`api/tests`, moto S3 + DynamoDB, the stubbed Bedrock client; no real AWS):
- `test_room_photos.py` (new): keep (PUT) copies, thumbnails and order; a missing, too big, metadata-carrying or
  over-2048 source refuses the whole call and copies nothing; add skips a repeated photo; add past 150 → 429;
  replace keeps slot id, order, shot, `takenAt` and deletes the old file; delete one / all; GET links and
  `reading`; the per-room daily cap and its give-back; `room_busy`; a read with `scanId` takes the scan's
  `roomReads`; the read never deletes kept photos; a photo deleted while queued is skipped; `lastRead` written;
  reconcile: removed room → gone (objects under `gone/`, ttl set), back in the layout → restored, a failed move
  retried; layout save never fails because of reconcile.
- `test_images.py` (new): ≤ 20 small photos pass untouched; 21+ end ≤ 1600 px; 60 large photos fit
  `READ_BYTES_BUDGET` by stepping down, and so do 100 (one full pass); no EXIF in the output; a broken JPEG
  fails as `bad_photo`.
- Reads in passes (`test_room_photos.py`, `test_import.py`): `passes` splits 1–100 into one pass and 101–150
  into two dealt-out passes; a read of 150 kept photos makes two calls of 75 images each, each within the
  budget, the second carrying the first answer, captions numbered of 150; usage added up; `photosRead` 150; a
  failed second pass keeps the first answer (`photosRead` 75); a failed first pass fails the read; the time is
  split between the passes.
- `test_import.py`: the strict-schema test covers the new keys; `room_check` cases: matches, a clear 12 cm
  difference suggested, a 3 m difference not suggested and flagged, low confidence not suggested, rectangle
  pairs averaged or one dropped, wall numbers out of range and duplicates dropped, missing deduped and cut to 8
  and 160 chars, features clamped and `plan_opening` mapped; the prompt lists walls, angles and openings and has
  the "missing" paragraph; captions go before each image.
- `test_pairing.py` (pairing and snap routes): `extra` shots accepted, 150 photos per room, `maxPhotosPerRoom` in the session.
- Terraform: lifecycle rules, IAM resources, routes (`infra/tests/main.tftest.hcl`).

Web (`web/test`, vitest): `room-check.test.ts` (wallAlongEdge, roomOpenings, checkItems, applyWallLength on a
rectangle with a neighbour room and on an L shape, applyCornerAngle, applyFeature, shiftReviewItems, refused
ops), `room-photos.test.ts` (keepFromTour, askAnswered, newSinceRead, unreadByLastRead and partialReadWords, readState,
the cache),
`shot-planner.test.ts` (missingShot, againShot, the 20/150 caps), `import-merge.test.ts` (roomHasFill), the
client methods in the existing import client test file.

e2e (`web/e2e/room-photos.spec.ts`, new; `import { test } from './test'`, helpers from `e2e/helpers.ts`, every
`/api/import/*` and S3 call stubbed, images generated on a canvas): Plan → room → "See this room's photos" →
grid; Replace one (slot keeps its place); Delete one with the question; Add photos; a missing ask → Take this
photo → "You took this one" → Read the room again → review with a wall suggestion → Use 3.42 m changes the wall
(checked through the Plan's length field) and Undo puts it back; Keep hides it; the phone dialog shows a QR code
on a computer; 48 px targets and the default cursor on every new button; Screen Tap and Double Buzz. Runs on
iphone-17 and macbook-14. `layout-import.spec.ts` and `phone-camera.spec.ts` move from the scan `room-read`
stub to the keep + `rooms/{id}/read` stubs.

## Work split

Two disjoint sets of files, so two people can work at once. The shared types in `shared/contract.ts` are
exactly the ones above; the web set only imports them.

**Set 1: API, infra, contract**
- `CONTRACT.md` (v1.9 addendum, dated 2026-12-13, first), `shared/contract.ts` (the v1.9 types above),
  `docs/LAYOUT-IMPORT.md` (Bucket, Cost guards, Limits table, "Retake one room": photos kept, the new routes)
- `api/pyproject.toml`, `api/uv.lock` (pillow), `api/build.sh` (`aarch64-manylinux_2_28`)
- `api/src/home_api/models.py` (`ID_PATTERN`, `RoomShotKind`, mirroring the contract)
- `api/src/home_api/importer/limits.py`, `photos.py` (room and gone keys, `view_url` lifetime, `copy` of photos
  with their content type, `move`), `images.py` (new), `rooms.py` (new: the kept set, keep, replace, delete,
  captions, reconcile, `finish_read`), `store.py` (`ROOMPHOTOS#`, `ROOMPHOTOINDEX`, the per-room day count,
  `job`, usage), `jobs.py`, `ai.py`, `proposals.py`, `jpeg.py` (`has_metadata`)
- `api/src/home_api/routes/rooms.py` (new), `routes/importer.py` (overview limits), `routes/pairing.py`,
  `routes/snap.py`, `routes/layout.py` (reconcile after save), `app.py` (mount), `services.py` (if the room store
  needs wiring)
- `api/tests/test_room_photos.py` (new), `api/tests/test_images.py` (new), `api/tests/test_import.py`,
  `api/tests/test_pairing.py`, `api/tests/test_layout.py` (reconcile after save), `api/tests/conftest.py` (only if a fixture is needed)
- `infra/import.tf`, `infra/api.tf`, `infra/locals.tf`, `infra/tests/main.tftest.hcl`

**Set 2: web**
- `web/src/lib/layoutImport.ts`, `room-photos.ts` (new), `room-check.ts` (new), `shot-planner.ts`,
  `phone-pairing.ts` (session `limits.maxPhotosPerRoom`), `import-merge.ts`
- `web/src/ui/import/RoomPhotosPage.tsx` (new), `RoomPhoneDialog.tsx` (new), `ImportPage.tsx`, `ReviewStep.tsx`,
  `TourStep.tsx`, `PhoneTour.tsx`, `MiniPlan.tsx` (mark one wall or corner)
- `web/src/ui/snap/SnapPage.tsx`, `web/src/ui/plan/PlanPanel.tsx`, `web/src/ui/Plan.tsx` (the room-deleted
  message), `web/src/ui/Shell.tsx`, `web/src/ui/Pages.tsx`, `web/src/styles/app.css`
- `web/test/room-check.test.ts` (new), `web/test/room-photos.test.ts` (new), `web/test/shot-planner.test.ts`,
  `web/test/import-merge.test.ts`, `web/test/phone-pairing.test.ts`, `web/test/phone-resume.test.ts` (the import client), `web/test/tour-step.test.ts`
- `web/e2e/room-photos.spec.ts` (new), `web/e2e/layout-import.spec.ts`, `web/e2e/phone-camera.spec.ts`
- `docs/drawings/` spec sheet and motion film for the room photos page and the review additions
- `docs/ROOM-PHOTOS.md` (this file: kept in step with what the web ends up doing)
