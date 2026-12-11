# Your own layout: floor plan + guided photos → AI builds the home

From the owner (2026-12-10). The owner chose:
- **AI inside the app.** Claude, called by Lumen's backend.
- **Private S3 storage** in the owner's AWS account.

Owner decision (2026-12-11): **everything comes through AWS.** Claude runs on **Amazon Bedrock** in the
owner's AWS account and is billed by AWS. There is no Anthropic account, no API key and no secret: the
worker Lambda's IAM role is the only credential.

The owner adds their own floor plan. Lumen then asks for photos at specific places, so it can fill
in every room's furniture. Everything the AI makes is a **proposal** that the owner checks. Every
piece stays fully editable afterwards (see the full-control rule).

## Flow (Plan → "Use my own floor plan", also in Settings → Home)

1. **Add your floor plan.**
   - A photo or file of the plan: JPG, PNG, HEIC or PDF (first page).
     - A PDF's first page is drawn in the browser with pdf.js (free, loaded only when a PDF is added)
       at 2048 px on the long side, then re-encoded like a photo. A locked or broken PDF gets "Open it,
       take a screenshot of the plan, and add that."
     - A HEIC opens where the browser can decode it (Safari on iPhone, iPad and Mac). Chrome, Edge,
       Firefox and Windows have no HEIC decoder, and every free one for the page needs `eval` or
       WebAssembly, which the site's CSP (`script-src 'self'`) does not allow. There the owner reads
       "This browser can't open HEIC photos. Add it from an iPhone or a Mac (Safari), or take a
       screenshot of it and add that." (iPhones hand the page a JPEG anyway when a photo is picked.)
   - Then one known measurement for scale: "Draw a line over something you know the length of, and
     type it in cm". This defaults to the longest outside wall.
2. **Lumen reads the plan** (about 20–60 s, with a progress card). It proposes outer walls, inner
   walls, doors, windows and rooms with names, all in cm.
   - The owner sees the proposal over the plan image, adjusts it, and taps **Use this layout**.
     Adjusting here means: rename a room, change its type, and leave rooms or walls out. Exact changes
     (moving wall ends, wall length and thickness, doors and windows) are made in the Plan right after
     **Use this layout**, with the plan picture shown underneath, where every piece has cm fields.
   - The current layout is kept as a backup, with "Undo / go back to my old layout".
   - The plan image stays as a faint underlay in the Plan editor, with an on/off toggle, for tracing.
3. **Photo tour.** For each room, Lumen shows a small plan with a "stand here" dot and an arrow for
   the direction to point, plus one plain sentence, e.g. "Stand in the bedroom doorway. Point at the
   far left corner."
   - Shots per room: about 2–4 corner-to-corner photos, plus one of the ceiling if lamps are unknown.
   - Every shot can be skipped or retaken. Progress shows as "Bedroom 2 of 4 · photo 3 of 4".
   - The phone camera opens directly (`<input type=file accept=image/* capture=environment>`).
     Computers can pick files instead.
4. **Lumen fills the rooms.** For each room the AI returns furniture with:
   - a kind from Lumen's existing catalog
   - width, depth and height in cm
   - position and rotation against the walls
   - a colour or material, shown in the review to help tell items apart. The layout does not store
     colour or material yet (`Furniture` in CONTRACT.md has no such field), so the 3D view draws each
     kind in its own default materials.
   - lamps it sees, mapped to the 11 light types

   The owner reviews room by room (Accept all / tap an item to fix / remove), then the 3D view updates.
   "Tap an item to fix" uses the Plan's own cm fields and ranges: a size that does not fit is refused
   with the allowed range and the error sound, never silently changed. Anything that still cannot be
   added is counted and said ("1 thing could not be added. You can add it in the Plan.").
   Every room that was sent to be read is in the review, failed ones too: the reason, then **Try again**
   (a new job with the photos the room kept) unless the scan's room-read limit was reached. When every
   read failed, the last screen says "Lumen could not read your photos. You can add furniture in the Plan."
   Each room read sends `ceilingCm`: the highest wall along the room (250 cm when there are none), 200–500.

## Backend

- **Photos and plan:**
  - The browser asks the API for presigned S3 PUT URLs (owner only, Cognito) and uploads directly.
  - Before upload the browser re-encodes each image to JPEG at most 2048 px on the long side, so
    EXIF and GPS data are stripped and the files stay small.
- **Bucket:**
  - Private, all public access blocked, SSE-S3 (AES256), TLS-only bucket policy, in eu-north-1.
  - A lifecycle rule deletes objects after 30 days. A finished scan deletes its photos straight away,
    except the floor-plan underlay, which the owner can delete in Settings.
  - CORS allows only the Lumen origin to PUT.
- **AI (Claude on Amazon Bedrock):**
  - A Lambda job (the worker) sends the images (base64) and a strict JSON tool schema to Claude through
    Bedrock's `bedrock-runtime` **InvokeModel** API, with the Anthropic Python SDK's `AnthropicBedrock`
    client. Requests are signed (SigV4) with the worker's IAM role. It is asynchronous: the API returns a
    job id and the UI polls the job.
  - Models are **EU cross-region inference profiles**, called from eu-north-1, so requests are only
    processed in EU regions. The owner chose `eu.anthropic.claude-opus-5-5` (2026-12-11), Anthropic's
    strongest model, for every read, including the third try after two failed validations. Both ids are Terraform variables
    (`bedrock_primary_model`, `bedrock_escalation_model`, passed to the worker as `BEDROCK_PRIMARY_MODEL`
    and `BEDROCK_ESCALATION_MODEL`), so a newer model is a variable change, not a code change.
  - Bedrock has no server-side `fallbacks` (Anthropic's refusal fallback): a refusal counts as an unusable
    answer, so it is asked again and then escalated to Opus like a failed validation.
  - The results are validated with pydantic against Lumen's layout contract. Results that are out of
    range are clamped or dropped and flagged in the review.
- **Access (IAM):**
  - The worker role may call only `bedrock:InvokeModel` (no streaming, no admin), only on the two
    inference profiles (`arn:aws:bedrock:eu-north-1:<account>:inference-profile/eu.anthropic.claude-...`) and
    the foundation models they route to in EU regions (`arn:aws:bedrock:eu-*::foundation-model/anthropic.claude-...`):
    a call through a cross-region profile is authorized on both.
  - The service boundary (`infra/bootstrap`) caps every service role at exactly that: InvokeModel on
    Anthropic Claude profiles and models in EU regions, nothing else in Bedrock. The deploy role has no
    Bedrock permissions.
  - When Bedrock refuses (AccessDenied 403, or 401/404: the models are not switched on for the account yet,
    or the boundary does not allow them yet), the job fails with `ai_not_connected` and "The AI isn't
    switched on in AWS yet." The API remembers that for 10 minutes (`HOME#default` / `AIOFF` in DynamoDB):
    `GET /api/import` then says `aiConnected: false` and plan reads answer `409 ai_not_connected`, while
    tracing still works. After 10 minutes the owner can try again; the first call that reaches a model
    clears it.
  - SDK error messages are never logged (only their type and status), since they can echo request details.
- **Owner step, once (AWS console, as the admin):** in commercial regions Bedrock switches a model on the
  first time someone invokes it, by starting an AWS Marketplace subscription in the background; there is
  no access request to submit (the **Model access** page is for GovCloud only). The first caller needs
  `aws-marketplace:Subscribe`, `aws-marketplace:Unsubscribe` and `aws-marketplace:ViewSubscriptions`. The
  worker role has only `bedrock:InvokeModel`, on purpose, so its own calls can never start the
  subscription: the admin must make the first call. Open the Bedrock console in **eu-north-1 (Stockholm)**
  → **Model catalog**, open **Claude Sonnet 5.5** and then **Claude Opus 5.5** in the playground, and run
  one prompt on each. The account needs a valid AWS Marketplace payment method; no use-case form is needed
  (only for Anthropic models older than Claude Opus 4.7). CLI alternative and status check:
  docs/DEPLOY.md section 5b. Calls can still be refused for a few minutes afterwards (AWS says up to
  2 minutes, longer while the agreement is `PENDING`), on top of the app's own 10-minute wait. Until then
  the app says "The AI isn't switched on in AWS yet".
- **Cost guards:**
  - At most 3 plan reads, 30 room reads and 60 photos per scan, and 5 scans per day.
  - The UI shows "About $0.05–0.30 per home scan" before starting.
  - Each job's token usage is recorded in DynamoDB.
  - Cost in AWS terms: Bedrock bills per input and output token on the AWS bill (Amazon Bedrock pricing
    page; Cost Explorer under "Amazon Bedrock"). Regional (EU) inference profiles cost 10 percent more than
    global ones on Claude 4.5 and later models; Lumen uses EU profiles so the photos stay in the EU. There
    is no monthly fee and nothing is charged when no one scans. The recorded token usage per scan is what
    to compare with the bill.
- **Privacy:**
  - Photos are never put in the repo, tests or logs. Tests use generated images.
  - The address and photos are never sent anywhere outside AWS: only S3, and Claude on Amazon Bedrock in
    EU regions.

## UI rules

- Plain words for a 7-year-old. 48 px targets. The cursor is always the default arrow.
- Droplet sound on success, Step down on error.
- Dimensional drawing and motion film for the import flow, the capture guide and the review screens.
- Works on the phone first (the camera) and on desktop (file pick).

## Tests

- Unit tests for the scale maths, the image re-encode and EXIF strip, and the proposal-to-layout merge.
- pytest with a stubbed Bedrock client: schema validation, clamping, cost caps, escalation, token usage,
  the "not switched on in AWS" state, and SDK error text never appearing in logs.
- Terraform tests for the bucket (private, encrypted, lifecycle, CORS).
- e2e with stubbed API and S3 for the whole flow on the phone and desktop.

## API

All routes are owner-only (Cognito JWT, like every other `/api/*` route) and return JSON. Errors use the
usual shape `{ "error": { "code": "...", "message": "..." } }`; `message` is plain words the UI may show.
Times are ISO 8601 UTC (`2026-12-10T12:00:00.000Z`). **All AI lengths are centimetres.** Plan
coordinates are `[x, z]` like the layout contract: origin at the top-left of the plan image, `x` to the
right, `z` down the image (plan y = world z). The web divides by 100 when it merges into the layout
(metres). Furniture `sizeCm` is `[width (x), height (y), depth (z)]` before rotation, like
`web/src/lib/catalog.ts`. `rotation` is degrees, counter-clockwise on the plan, as in the contract.

### Limits (cost guards)

| Limit | Value | Error when hit |
|---|---|---|
| Scans per day (UTC) | 5 | `429 daily_limit` on create scan |
| Plan reads per scan | 3 | `429 plan_read_limit` |
| Room reads per scan (retries and repeats of the same photos included) | 30 | `429 room_read_limit` |
| Photos per scan (upload URLs issued, kind `photo`) | 60 | `429 photo_limit` |
| Plan files per scan (kind `plan`) | 3 | `429 plan_limit` |
| Photos per room read | 1–6 | `400 invalid_request` |
| Upload size | 1 B – 5 MiB, `image/jpeg` only | `413 too_large` / `400 invalid_request` |
| Upload URL lifetime | 10 minutes | S3 answers 403 after that |

### `GET /api/import`

What the import screen needs before it starts.

```json
{
  "aiConnected": true,
  "limits": { "scansPerDay": 5, "planReadsPerScan": 3, "roomReadsPerScan": 30, "photosPerScan": 60,
              "plansPerScan": 3, "photosPerRoomRead": 6, "maxUploadBytes": 5242880 },
  "scansToday": 1,
  "costHint": "About $0.05–0.30 per home scan",
  "underlay": null
}
```

`aiConnected` is false for 10 minutes after Bedrock refused a call (the Claude models are not switched on
for the AWS account yet): the UI says "The AI isn't switched on in AWS yet" and tracing (plan upload +
underlay) still works. `underlay`, when set:

```json
{ "url": "https://<bucket>.s3.eu-north-1.amazonaws.com/underlay/plan.jpg?X-Amz-...", "expiresAt": "...",
  "widthPx": 2048, "heightPx": 1448, "cmPerPx": 0.6648, "updatedAt": "..." }
```

`url` is a presigned GET, valid 15 minutes (fetch `GET /api/import` again for a fresh one).

### `POST /api/import/scans`

Body: `{}` (or no body). Starts a scan and counts it against the daily limit.

`201` → `{ "scan": Scan }`

```json
{ "id": "s_0f3c9a1b2c3d4e5f", "createdAt": "...", "planReads": 0, "roomReads": 0, "photos": 0,
  "plans": 0, "usage": { "inputTokens": 0, "outputTokens": 0, "calls": 0 } }
```

### `GET /api/import/scans/{scanId}`

`200` → `{ "scan": Scan }`; `404 no_scan`. Scans expire after 30 days.

### `POST /api/import/scans/{scanId}/uploads`

Presigned S3 PUT URLs. The browser uploads straight to S3 with exactly these headers and a body of exactly
`bytes` bytes (the size is part of the signature).

Body:
```json
{ "files": [ { "kind": "plan", "bytes": 412345 }, { "kind": "photo", "bytes": 380000 } ] }
```
1–10 files per call. `kind` is `plan` or `photo`.

`200` →
```json
{ "uploads": [
  { "photoId": "p_6b1e2f3a4c5d6e7f", "kind": "plan", "method": "PUT",
    "url": "https://<bucket>.s3.eu-north-1.amazonaws.com/scans/s_.../p_....jpg?X-Amz-...",
    "headers": { "Content-Type": "image/jpeg" }, "expiresAt": "..." }
] }
```
Errors: `404 no_scan`, `413 too_large`, `429 photo_limit` / `plan_limit` (nothing is issued then).

### `POST /api/import/scans/{scanId}/plan-read`

Starts reading an uploaded plan. `scale` is the owner's known measurement: a line `pxLength` long in
the pixels of the uploaded JPEG is `cm` centimetres.

```json
{ "photoId": "p_6b1e2f3a4c5d6e7f", "scale": { "pxLength": 812.5, "cm": 540 } }
```

`202` → `{ "job": Job }`. Errors: `400 invalid_request`, `404 no_scan` / `no_photo` (not uploaded yet),
`409 ai_not_connected`, `429 plan_read_limit`.

### `POST /api/import/scans/{scanId}/room-read`

Starts filling one room from its photos. `polygon` is the room outline in cm, plan coordinates (from the
accepted plan). The photos are deleted from S3 as soon as the read finishes.

```json
{ "room": { "id": "r1", "name": "Bedroom", "archetype": "bedroom",
            "polygon": [[0, 0], [420, 0], [420, 350], [0, 350]] },
  "ceilingCm": 250,
  "photoIds": ["p_...", "p_..."] }
```

`ceilingCm` is optional (default 250, 200–500). `202` → `{ "job": Job }`. Errors as for plan-read, with
`429 room_read_limit` in place of `plan_read_limit` (1–6 `photoIds`). Every room read counts, also a
second read of the same photos.

### `GET /api/import/jobs/{jobId}`

Poll every 2 s until `status` is `done` or `failed`. `404 no_job`.

```json
{ "job": {
  "id": "j_9a8b7c6d5e4f3a2b", "scanId": "s_...", "type": "plan",
  "status": "queued",
  "createdAt": "...", "updatedAt": "...",
  "model": "eu.anthropic.claude-sonnet-5-5", "attempts": 1,
  "usage": { "inputTokens": 5120, "outputTokens": 2210, "calls": 1 },
  "result": null,
  "error": null
} }
```

`status`: `queued` → `running` → `done` | `failed`. `model` is the model of the last call
(`eu.anthropic.claude-sonnet-5-5`, or `eu.anthropic.claude-opus-5-5` after two failed validations; the
configured Bedrock model ids). `error` when failed:
`{ "code": "ai_not_connected" | "ai_unavailable" | "ai_unreadable" | "no_photo" | "internal_error",
"message": "..." }`.

`result` for a **plan** job:

```json
{
  "kind": "plan", "units": "cm",
  "image": { "widthPx": 2048, "heightPx": 1448 }, "cmPerPx": 0.6646,
  "walls": [
    { "id": "w1", "a": [0, 0], "b": [1200, 0], "outer": true, "thicknessCm": 25,
      "openings": [ { "kind": "door", "atCm": 310, "widthCm": 90 },
                    { "kind": "window", "atCm": 700, "widthCm": 140 } ] }
  ],
  "rooms": [
    { "id": "r1", "name": "Living room", "archetype": "living_room",
      "polygon": [[0, 0], [600, 0], [600, 450], [0, 450]] }
  ],
  "flags": [ { "path": "walls[3].openings[0]", "code": "dropped", "message": "A door was outside its wall." } ],
  "notes": "One short sentence from the AI, or empty."
}
```

`atCm` is the distance along the wall from `a` to where the opening **starts** (its edge nearer `a`, not its
centre); the opening spans `atCm` to `atCm + widthCm`, and the API keeps it in `[0, length − widthCm]`. The
layout's `at` is the opening's centre, so the web merges it as `at = (atCm + widthCm / 2) / 100` m. A plan cannot show sill or head heights, so windows get the
layout's defaults when merged. Ids (`w1`, `r1`, …) are local to the proposal; the web gives them layout ids.

`result` for a **room** job:

```json
{
  "kind": "room", "units": "cm", "roomId": "r1",
  "furniture": [
    { "id": "f1", "kind": "bed", "sizeCm": [180, 55, 210], "position": [210, 0, 175], "rotation": 0,
      "color": "#d9d4cc", "material": "fabric", "confidence": 0.8 }
  ],
  "lamps": [
    { "id": "l1", "kind": "pendant", "position": [210, 170, 175], "confidence": 0.7 },
    { "id": "l2", "kind": "track", "position": [100, 245, 50], "rotation": 0, "tilt": 30,
      "lengthCm": 150, "heads": 3, "confidence": 0.5 }
  ],
  "flags": [ { "path": "furniture", "code": "dropped", "message": "\"piano\" is not in Lumen's furniture list." },
             { "path": "furniture[0].position", "code": "outside", "message": "It was outside the room and was moved inside." } ],
  "notes": ""
}
```

- `position` is `[x, y, z]` cm: `x`/`z` in the room's plan coordinates, `y` the height above the floor
  (furniture: its underside, 0 on the floor; lamps: the mount point as in docs/LIGHT-TYPES.md).
- Furniture `kind` is always one of the catalog kinds in `web/src/lib/catalog.ts`. Lamp `kind` is one
  of the 11 light types. Lamp fields that do not apply to the kind are never present (`rotation`:
  wall/spot/track/strip; `tilt`: spot/track; `lengthCm`: track 30–800, strip 10–2000; `arms`:
  chandelier 3–16; `heads`: track 1–8).
- `material` is one of `wood`, `fabric`, `leather`, `metal`, `glass`, `stone`, `plastic`, `ceramic`, or null.
  `color` is `#rrggbb` or null. `confidence` is 0–1.
- `flags[].code`: `clamped` (a number was moved into range), `dropped` (an item was removed), `outside`
  (an item was moved inside the room). The review shows them next to the item. A path's index is the
  item's index in **this result's** `furniture` / `lamps` list (after anything was left out), never the AI's
  raw list. An item that was left out has no index: its flag's path is the list name alone (`furniture`,
  `lamps`), and the review shows it for the whole room.
- Nothing is saved to the layout by these routes: the web merges the accepted proposal and saves with
  `PUT /api/layout` as today.

### `DELETE /api/import/scans/{scanId}/photos`

Deletes the scan's room photos now. `?includePlan=true` deletes its plan files too. `200` →
`{ "deleted": 7 }`. The kept underlay (below) is a separate copy and is not touched.

### `PUT /api/import/underlay`

Keeps an uploaded plan as the Plan editor's underlay (tracing works without the AI).

```json
{ "scanId": "s_...", "photoId": "p_...", "cmPerPx": 0.6646 }
```

`200` → `{ "underlay": Underlay }` (as in `GET /api/import`). The underlay is not removed by the 30-day rule.

### `DELETE /api/import/underlay`

`200` → `{ "ok": true }` (also when there was none).

### Notes for the web

- Upload with `fetch(url, { method: "PUT", headers, body })`. The browser sets `Content-Length` from the
  body; it must equal the `bytes` asked for. S3 answers 403 for any other size or type.
- Show the underlay with a plain `<img>` or SVG `<image>` (no `crossOrigin`): the bucket allows only PUT
  for CORS. The site's CSP allows the bucket in `connect-src` (uploads) and `img-src` (underlay).
- A job's photos are deleted by the worker once a room read is `done`. A `failed` room read keeps them so
  it can be started again. The web calls `DELETE /api/import/scans/{scanId}/photos?includePlan=true` as soon
  as the flow reaches its last screen and when the owner leaves the import page, so photos and plan copies
  of failed, skipped or stopped rooms do not wait for the 30-day rule (which still removes anything left,
  e.g. when the tab is closed).
- The worker never retries by itself (no double AI cost). After `failed`, the owner taps "Try again",
  which starts a new job (a plan read counts again against the 3 per scan).
