# Your own layout: floor plan + guided photos → AI builds the home

From the owner (2026-12-10). The owner chose:
- **AI inside the app.** Claude, through Anthropic's API, called by Lumen's backend.
- **Private S3 storage** in the owner's AWS account.

The owner adds their own floor plan. Lumen then asks for photos at specific places, so it can fill
in every room's furniture. Everything the AI makes is a **proposal** that the owner checks. Every
piece stays fully editable afterwards (see the full-control rule).

## Flow (Plan → "Use my own floor plan", also in Settings → Home)

1. **Add your floor plan.**
   - A photo or file of the plan: JPG, PNG, HEIC or PDF (first page).
   - Then one known measurement for scale: "Draw a line over something you know the length of, and
     type it in cm". This defaults to the longest outside wall.
2. **Lumen reads the plan** (about 20–60 s, with a progress card). It proposes outer walls, inner
   walls, doors, windows and rooms with names, all in cm.
   - The owner sees the proposal over the plan image, adjusts it, and taps **Use this layout**.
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
   - a colour or material
   - lamps it sees, mapped to the 11 light types

   The owner reviews room by room (Accept all / tap an item to fix / remove), then the 3D view updates.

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
- **AI:**
  - A Lambda job calls Anthropic's Messages API with the images (base64) and a strict JSON tool
    schema. It is asynchronous: the API returns a job id and the UI polls the job.
  - Model: `claude-sonnet-5-5`, which has vision and costs less. Escalate to `claude-opus-5-5` only
    when validation fails twice.
  - The results are validated with pydantic against Lumen's layout contract. Results that are out of
    range are clamped or dropped and flagged in the review.
- **API key:**
  - Stored only in Secrets Manager (`lumen/anthropic-api-key`). The owner enters it with
    `scripts/set-anthropic-key.sh` (`read -s`, never an argument).
  - The key is never logged, returned or sent to the browser. If no key is set, the UI says "Ask the
    owner to connect the AI" and tracing still works.
- **Cost guards:**
  - At most 3 plan reads and 60 photos per scan, and 5 scans per day.
  - The UI shows "About $0.05–0.30 per home scan" before starting.
  - Each job's token usage is recorded in DynamoDB.
- **Privacy:**
  - Photos are never put in the repo, tests or logs. Tests use generated images.
  - The address and photos are never sent anywhere except S3 and Anthropic.

## UI rules

- Plain words for a 7-year-old. 48 px targets. The cursor is always the default arrow.
- Droplet sound on success, Step down on error.
- Dimensional drawing and motion film for the import flow, the capture guide and the review screens.
- Works on the phone first (the camera) and on desktop (file pick).

## Tests

- Unit tests for the scale maths, the image re-encode and EXIF strip, and the proposal-to-layout merge.
- pytest with a stubbed Anthropic client: schema validation, clamping, cost caps, and the key never
  appearing in logs.
- Terraform tests for the bucket (private, encrypted, lifecycle, CORS).
- e2e with stubbed API and S3 for the whole flow on the phone and desktop.
