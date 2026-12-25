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

Owner goal (2026-12-11): "I add my layout as a PDF (or any format) and the app's layout simply changes to it,
as quickly as possible." So it is one step: add the file → Lumen reads it, and its size from the plan's own
measurements → **Use this layout**. The scale line is only asked for when the plan does not say how big it is.

1. **Add your floor plan.**
   - A file of the plan: PDF, PNG, JPG, WebP, HEIC or SVG. On a computer it can also be dropped anywhere
     on the first screen ("You can also drop the file here."; the hint is hidden on touch screens).
     - A PDF is drawn in the browser with pdf.js (free, loaded only when a PDF is added) at 2048 px on the
       long side, then re-encoded like a photo. A PDF with more than one page first shows small pictures of
       its pages (the first 20, each a 48 px+ button): "This PDF has 3 pages. Tap the page with your floor
       plan." A locked or broken PDF gets "Open it, take a screenshot of the plan, and add that."
       pdf.js also gives the page's size on paper (points → mm), sent with the read.
     - An SVG is drawn in the browser as an `<img>` (so no script in it runs) with its long side 2048 px,
       whatever its own size, then re-encoded like a photo. An SVG whose width and height are in real units
       (mm, cm, in, pt) also sends its size on paper, like a PDF page. One with no size gets the screenshot
       message.
     - A HEIC opens where the browser can decode it (Safari on iPhone, iPad and Mac). Chrome, Edge,
       Firefox and Windows have no HEIC decoder, and every free one for the page needs `eval` or
       WebAssembly, which the site's CSP (`script-src 'self'`) does not allow. There the owner reads
       "This browser can't open HEIC photos. Add it from an iPhone or a Mac (Safari), or take a
       screenshot of it and add that." (iPhones hand the page a JPEG anyway when a photo is picked.)
2. **Lumen reads the plan** straight away (about 20–60 s, with a progress card). It proposes outer walls,
   inner walls, doors, windows and rooms with names, all in cm, and works out the scale from the plan
   (see "Scale from the plan" below).
   - **Scale found:** the proposal opens at once and says where the scale came from: "Scale read from your
     plan: 4.20 m wall" (or "Scale read from your plan: 1:100"), with the dimension line it used drawn on
     the plan. **Scale looks wrong? Fix it** opens the scale line on that same dimension, its length filled
     in; **Use this size** rescales the proposal in the browser (no second AI read, no cost), **Back**
     returns to it unchanged.
   - **No reliable scale:** "Lumen read your plan, but could not find how big it is." The owner drags the
     line onto something they know the length of (it starts on the one measurement Lumen did read, if any,
     else across the top of the plan) and types it in cm (or in metres: "5.4 m"; "5400 mm" works too). **Use this size** rescales the proposal the read
     already returned, in the browser. **Trace it by hand** still works.
   - **The read failed** (or was stopped): the scale line, then **Read my plan** reads again with the
     owner's scale, as before.
   - Without the AI (demo, or not switched on in AWS) the plan goes straight to the scale line for tracing.
   - The owner sees the proposal over the plan image, adjusts it, and taps **Use this layout**.
     Adjusting here means: rename a room, change its type, leave rooms or walls out, and type a chosen
     wall's **Length** (its start stays; its end moves, and the walls and room corners joined there
     follow). Other exact changes (moving wall ends, thickness, doors and windows) are made in the Plan right after
     **Use this layout**, with the plan picture shown underneath, where every piece has cm fields.
   - The current layout is kept as a backup, with "Undo / go back to my old layout".
   - The plan image stays as a faint underlay in the Plan editor, with an on/off toggle, for tracing.
3. **Photo tour.** For each room, Lumen shows a small plan with a "stand here" dot and an arrow for
   the direction to point, plus one plain sentence, e.g. "Stand in the bedroom doorway. Point at the
   far left corner."
   - Shots per room (owner, 2026-12-13: "I would be more willing to take more images"): 6 to 14 by floor area
     (below 6 m² 6, below 10 m² 8, below 20 m² 10, below 35 m² 12, else 14), plus one for every corner past four,
     plus one of the ceiling if lamps are unknown. In order: the doorway, every corner (corner to corner), a
     close-up of each wall ("Stand close to the wall the arrow points at. Take a photo of what is on it, top to
     bottom.", so built-in wardrobes up to the ceiling, mirrors and shower glass are seen), then across the room
     from the middle of each wall ("Stand on the dot with your back to the wall. Point at the wall across the
     room."), then two more close-ups on walls of 3.5 m or more. A 4 × 3 m bedroom gets 10 (+ ceiling), an
     L-shaped 27 m² room 14 (+ ceiling). `planShots` in `web/src/lib/shot-planner.ts`.
   - **Add another photo of this room** (on the computer and on `/snap`, at any time in a room) adds one more
     step at the end of the room ("Take a photo of something the other photos missed, like a cupboard, a mirror
     or a shelf."), up to 150 photos a room in all (`limits.photosPerRoom`; planned shots stay at most 20). An added photo gets the next shot
     number after the planned ones, so it goes to the room read with the rest; added from the middle of a room,
     **Next** goes back to where the owner was.
   - Every shot can be skipped or retaken. Progress shows as "Bedroom 2 of 4 · photo 3 of 11".
   - The phone camera opens directly (`<input type=file accept=image/* capture=environment>`).
     Computers can pick files instead.
4. **Lumen fills the rooms.** For each room the AI returns furniture with:
   - a kind from Lumen's existing catalog (`FURNITURE_CATALOG` in `web/src/lib/catalog.ts`; the API's
     `FURNITURE_KINDS` keeps the same order). Besides the living, dining, kitchen, bedroom and office
     pieces it has `mirror` (wall or full-length), `shower` (tray with glass screen or doors), `cabinet`
     (low or half-height storage), `shelf` (wall or key shelf, or a stone top on a cabinet) and
     `washing_machine`. Built-in wardrobes are `wardrobe` at their real height, never stretched to the
     ceiling, so a gap above them stays.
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

## Scale from the plan

- The plan-read tool asks Claude, as well as the walls and rooms, for every printed measurement it can read
  (`dimensions`: the text as printed, e.g. `4.20`, `420`, `4,2 m`, `4200`, `13' 6"`, and the two pixel ends of
  its dimension line), any printed scale (`stated_scale`, e.g. `1:100`) and paper size (`paper_size`, e.g.
  `A3`). The pixels are moved back from the size Claude saw to the uploaded image.
- The API (`api/src/home_api/importer/scale.py`, pure) turns each reading into cm per pixel:
  - `4.20` / `4,2` (a bare decimal) are metres; `m`, `cm`, `mm`, feet and inches as written. A bare whole
    number is centimetres or millimetres, the same for the whole plan: whichever makes more readings agree
    (a tie: the one whose plan is nearer a home's size). Room areas (`12 m²`), lengths outside 10–5000 cm and
    lines under 20 px are ignored.
  - The biggest group of readings within 8 % of each other wins; its median is the scale, and readings more
    than 8 % off it are dropped. At least **2 agreeing readings** are needed. Two equal groups that disagree
    are not trusted. The whole picture must come out 1.5 m to 200 m on its long side.
  - Otherwise a printed scale counts only with a **known page size**: a PDF page (pdf.js) or an SVG in real
    units. cm per pixel = page width in mm ÷ image width in px × the ratio ÷ 10. The page and the picture must
    have the same shape (3 %), and a printed paper size that is not the page (an A3 plan saved on A4: shrunk)
    rejects it. A photo or screenshot has no known paper size, so `1:100` alone is never used.
  - Dimensions win over a stated scale; when both agree, confidence goes up.
  - Confidence (0–1): 0.7 for 2 agreeing readings, 0.85 for 3, 0.95 for 4 or more, less by how far apart they
    are and by how many readings did not agree; 0.8 for a stated scale.
- With no reliable scale the result says `source: "none"` and its lengths use a first guess (doors are about
  90 cm, else the long side is about 15 m), so the ranges are about right; the web rescales it with the owner's
  line (`rescalePlan` in `web/src/lib/import-scale.ts`: every length × new/old, kept inside the same ranges as
  the API: thickness 5–60 cm, openings 30–600 cm and on their wall, openings under 15 cm and walls under 10 cm
  dropped). On a `none` read the API leaves those scale-dependent lengths unclamped and drops nothing for being
  too thin, narrow or short, so they are clamped once, at the owner's scale, and nothing is lost at the guess.
  A wall thickness the plan did not show is Lumen's default (25 cm outer, 10 cm inner), marked
  `thicknessDefault: true`, and is never rescaled. A rescale after "Scale looks wrong? Fix it" keeps the
  owner's renames and left-out items (same ids); a new plan that needs the scale line starts fresh.
- The page size is sent only when both sides are over 10 mm and at most 5000 mm; the API ignores one outside
  that range instead of refusing the read (an SVG exported 1:1 in real units, a huge custom PDF page).

## Backend

- **Photos and plan:**
  - The browser asks the API for presigned S3 PUT URLs (owner only, Cognito) and uploads directly.
  - Before upload the browser re-encodes each image to JPEG at most 2048 px on the long side, so
    EXIF and GPS data are stripped and the files stay small.
- **Bucket:**
  - Private, all public access blocked, SSE-S3 (AES256), TLS-only bucket policy, in eu-north-1.
  - A lifecycle rule deletes scan files (`scans/`) after 30 days. A read through the scan route deletes its
    photos straight away. The floor-plan underlay (`underlay/`) stays until the owner deletes it in Settings.
  - Kept room photos (`rooms/<roomId>/`, docs/ROOM-PHOTOS.md) have **no expiry**: they stay until the owner
    deletes them or their room. Photos of a room taken out of the layout wait under `gone/` and a lifecycle
    rule deletes them a day later (Undo brings them back before then). Only the API role writes `rooms/` and
    `gone/`; the worker may only read `rooms/`.
  - CORS allows only the Lumen origin to PUT.
- **AI (Claude on Amazon Bedrock):**
  - A Lambda job (the worker) sends the images (base64) and a JSON tool schema to Claude through
    Bedrock's `bedrock-runtime` **InvokeModel** API, with the Anthropic Python SDK's `AnthropicBedrock`
    client. Requests are signed (SigV4) with the worker's IAM role. It is asynchronous: the API returns a
    job id and the UI polls the job.
  - The plan tool (`submit_plan`) is strict. The room tool (`submit_room`) is not: since the room check grew,
    Bedrock refuses its strict form with "The compiled grammar is too large" (400, 2026-12-17). Its schema keeps
    the strict shape, and every answer is validated (`room_proposal`); one that does not fit is asked again.
  - Models are Bedrock **cross-region inference profiles**, called from eu-north-1. The owner chose Claude
    Fable 5.2 (2026-12-13). It has no EU profile on Bedrock, only a global one, so the owner chose
    `global.anthropic.claude-fable-5-2`: requests (photos and plans) **may be processed outside the EU**.
    An `eu.anthropic.claude-...` profile id still works and keeps requests in EU regions. Fable 5.2 is
    Anthropic's most capable model, used for every read, including the third try after two failed validations.
    Reads run at `high` effort (thinking is always on for Fable; no `thinking` field is sent), with up to 150
    photos per room read (more than 20 in one request are made smaller first, `importer/images.py`; more than
    100, Claude's most images in one request, are read in passes; docs/ROOM-PHOTOS.md "Reads in passes"), so
    built-ins, mirrors and shower screens are read with their true sizes. Both ids are Terraform variables
    (`bedrock_primary_model`, `bedrock_escalation_model`, passed to the worker as `BEDROCK_PRIMARY_MODEL`
    and `BEDROCK_ESCALATION_MODEL`), so a newer model is a variable change, not a code change.
  - **Which model reads the photos (decided 2026-12-16).** The owner asked whether "GPT 6.3 Astra" would read
    photos into layouts better than Claude Fable. Lumen stays on **Claude Fable 5.2**, for three reasons:
    1. The house rule is that every AI call runs through Amazon Bedrock with the worker's IAM role as the only
       credential (no outside API keys). GPT-family models are not offered to the owner's Bedrock account, so
       using one would mean a second provider, a stored API key, and the photos leaving AWS.
    2. Fable 5.2 is Anthropic's most capable model and already the default for every read, the third try
       included. It reads up to 100 images in one request with a 1M-token context, and the room reads use all
       of that (passes, below).
    3. What makes a room exact is more and better photos, and the checks Lumen already runs (walls, corners,
       "take these photos"), more than a change of model. So the room reader now takes up to 150 photos.
    A newer Claude model on Bedrock is still a Terraform variable change (`bedrock_primary_model`).
  - Bedrock has no server-side `fallbacks` (Anthropic's refusal fallback): a refusal counts as an unusable
    answer, so it is asked again and then given to the escalation model like a failed validation.
  - The room prompt (`importer/ai.py` `room_prompt`) asks for every object once even when several photos show
    it, and for built-ins too: each run of built-in wardrobe on its own with its true height (a gap up to
    the ceiling stays a gap), low cabinets and the shelf or stone top on them (`elevation` = the cabinet's
    height), mirrors (never a reflected object), showers with glass screens or doors, washing machines,
    sinks on cabinets. It gives known sizes to measure against (doors 200–210 × 80–90 cm, counters 90 cm,
    a toilet 40 cm, the ceiling) and the rotation rule (front faces +y at 0, counter-clockwise).
  - Wall snapping (`proposals.py` `_snap_to_wall`): an item that stands or hangs on a wall (wardrobe,
    cabinet, shelf, mirror, bookshelf, TV console, TV, counter, fridge, washing machine, sink, toilet,
    bathtub, shower, bed, desk, nightstand) whose front faces within 10° of straight out of an outline edge
    and whose back is within 15 cm of it (either side) is moved so its back is flush with the edge, facing
    straight out. Free-standing kinds (rug, tables, chairs, sofa, island, plant, bench) are never moved.
    The engine draws a bed's headboard and a desk's screen at its local +z, so a bed's or desk's turn is
    then turned half round (`BACK_AT_FRONT_KINDS`) to put that side on the wall.
  - The results are validated with pydantic against Lumen's layout contract. Results that are out of
    range are clamped or dropped and flagged in the review.
- **Access (IAM):**
  - The worker role may call only `bedrock:InvokeModel` (no streaming, no admin), only on the two
    inference profiles (`arn:aws:bedrock:eu-north-1:<account>:inference-profile/<eu|global>.anthropic.claude-...`)
    and the foundation models they route to (`arn:aws:bedrock:eu-*::foundation-model/...` for an EU profile;
    `arn:aws:bedrock:*::foundation-model/...` and the region-less `arn:aws:bedrock:::foundation-model/...` for
    a global one): a call through a cross-region profile is authorized on both.
  - The service boundary (`infra/bootstrap`) caps every service role at exactly that: InvokeModel on
    Anthropic Claude EU and global profiles and the models they route to, nothing else in Bedrock. The deploy role has no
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
  → **Model catalog**, open **Claude Fable 5.2** in the playground, and run one prompt. The account needs a valid AWS Marketplace payment method; no use-case form is needed
  (only for Anthropic models older than Claude Opus 4.7). CLI alternative and status check:
  docs/DEPLOY.md section 5b. Calls can still be refused for a few minutes afterwards (AWS says up to
  2 minutes, longer while the agreement is `PENDING`), on top of the app's own 10-minute wait. Until then
  the app says "The AI isn't switched on in AWS yet".
- **Cost guards:**
  - At most 3 plan reads, 30 room reads and 1000 photos per scan (the cost guard for one scan), and 150
    photos per room read (docs/ROOM-PHOTOS.md "Limits and cost guards"). A read of 101–150 photos goes in two
    passes but still takes one of the day's AI reads.
  - A daily budget of AI reads (plan reads + room reads), 40 by default (Terraform
    `import_ai_reads_per_day`, 1–1000, passed to the API as `IMPORT_AI_READS_PER_DAY`). It resets at
    midnight UTC. Creating a scan is free, so opening the import page or starting over never uses the
    budget. A read holds a slot from the moment it starts. It gives the slot back when it fails before any
    model call could be paid for: the worker could not start, a queued job was never picked up, an upload
    was missing or broken, the AI is not switched on in AWS, or time ran out before the first call. Once
    Bedrock may have been called (unreadable after the retries, timed out, busy, unreachable, the worker
    stopped mid-read, any other error after the first call) the read stays counted, so the budget is a hard
    ceiling on paid reads even if a read keeps failing and is retried in a loop.
  - When the day's reads are used up the UI says so in plain words, with the local time they come back
    ("You've used today's AI reads. More at 01:00."), and "Trace it by hand" still works.
  - The UI shows "About $2–8 per home scan" before starting (Claude Fable 5.2 at high effort, $8 per million
    input and $40 per million output tokens; a photo is at most ~4,800 tokens, so 10–20 photos a room is about
    $0.50–1.40 a room read; 4–8 rooms plus the plan read). The tour plans at most 20 photos a room; photos the
    owner adds cost more: up to 100 photos is about $1–2.20 a room read, 101–150 (two passes) about $3–5. The
    room photos page says "About $1–5 a room read" (`ROOM_READ_COST_HINT`).
  - Time: one call may take up to 300 s (`CALL_TIMEOUT_SECONDS`) with one SDK retry (`SDK_MAX_RETRIES`); each
    call gets at most (time left − 20 s) / 2, so a call and its retry always fit inside the 900 s worker. A
    read in two passes first splits the time left between them (about 440 s each).
  - Each job's token usage is recorded in DynamoDB.
  - Cost in AWS terms: Bedrock bills per input and output token on the AWS bill (Amazon Bedrock pricing
    page; Cost Explorer under "Amazon Bedrock"). Regional (EU) inference profiles cost 10 percent more than
    global ones on Claude 4.5 and later models. Lumen's default is the global profile (see above), so requests
    may be processed outside the EU; an `eu.` profile keeps them in EU regions for that 10 percent. There
    is no monthly fee and nothing is charged when no one scans. The recorded token usage per scan is what
    to compare with the bill.
- **Privacy:**
  - Photos are never put in the repo, tests or logs. Tests use generated images.
  - The address and photos are never sent anywhere outside AWS: only S3, and Claude on Amazon Bedrock. With
    the default global profile Bedrock may process them outside the EU; an `eu.` profile keeps them in EU
    regions.

## Phone camera

The owner asked (2026-12-11) for the photo tour to be done with the phone's camera, also when the scan was
started on the computer (the Mac app or a desktop browser).

- **On a computer** (a mouse or trackpad, not a phone or tablet), step 3 opens with **"Take the photos with
  your phone"**: a big QR code, one sentence ("Open the camera on your phone and point it at this code."),
  and **"Use this computer's camera instead"** as the second choice (the tour as before). On a phone or
  tablet the camera tour starts straight away, no QR code.
- **The QR code** says `https://<site>/snap#<code>`. It is drawn in the page as SVG with the MIT
  `qrcode-generator` package: no outside QR service, no picture download. The code is after the `#`, so it is
  never sent to CloudFront or API Gateway in a URL and is never in an access log.
- **The code:** 128 random bits (`secrets.token_urlsafe(16)`, 22 characters), made by the signed-in owner for
  one scan. Only its SHA-256 is stored (DynamoDB `PAIR#<sha256>` / `PAIR`, plus `SCAN#<id>` / `PAIRING`
  pointing at the scan's current one). It works for **30 minutes** from when it was made. **Stop** on the
  computer turns it off at once but keeps the photos and the place in the tour (the item gets `stoppedAt`
  and ends now; the computer still shows the photos, and **Continue** still works). A new code for the same scan (**Show a new code**, or the automatic one when
  the old code gets too old: "The old code got too old. Here is a new one. Your photos are kept.") replaces
  the old one, which stops working, and carries the photos taken so far and the place in the tour over (also
  after Stop). If a new code cannot be made (for example the 20-codes limit), the computer stops asking: one
  Double Buzz, "The code is off", and the choices **Show a new code** and **Use this computer's camera instead**.
- **Use this computer's camera instead** (after the phone started) stops the code and goes on from where the
  phone was: rooms the phone finished are read already, and the photos of the room it is in are kept and sent
  with that room.
- **The phone page `/snap`** needs no sign-in. It takes the code off the address bar (kept for this tab only,
  so a reload works; a new code scanned into the same tab starts again). It shows the same guided tour: the
  room, the small plan with the dot and the arrow, one sentence, **Take the photo** (the phone's camera,
  `<input capture="environment">`), **Skip this photo**, **Skip <room>**, **Stop the photo tour**. Each photo is
  re-encoded in the phone's browser exactly like on the computer (JPEG, at most 2048 px, no EXIF or GPS). The
  end is **Done**: "Go back to your computer." A code that no longer works (stopped, too old or replaced) says
  "This code has run out. On your computer, tap Show a new code and scan it again." Screen Tap on success, Double Buzz on error, 48 px targets, the arrow
  cursor. Works in iPhone Safari and Android Chrome (no camera permission prompt: the system camera opens).
- **Back from another app** (owner bug 2026-12-11: on an iPhone the owner went to Slack, came back, and
  **Take the photo** showed the press but the camera never opened). iOS stops a page in the background, so a
  photo that was saving can hang for ever and leave the button off. Now:
  - every call has a time limit (`web/src/lib/timeout.ts`, AbortController): 15 s for each API call, 30 s for
    the photo's bytes to S3, 90 s for a whole photo, so "Saving the photo…" always ends;
  - when the page comes back (`visibilitychange` → visible, or `pageshow`), a photo that was saving while it
    was away is given up (`web/src/lib/photo-attempt.ts`): one Double Buzz and
    "That photo didn't save. Take it again.", and the button works at once. If it saved after all (its late
    answer comes back good and no newer photo was started, or `/snap`'s new look at the API lists it), the
    photo is kept and those words go away, so the page never says both "didn't save" and "saved";
  - the camera input's own `change`/`cancel` listeners are taken off when React lets go of it (React 19
    StrictMode attaches a ref twice in `npm run dev`; without this one photo was saved twice);
  - the camera `<input>` is made new (a new React key) on coming back and after every photo or closed camera,
    because iOS Safari can stop opening an input that was there in the background or after a cancelled
    camera. The tap target is the `<label>` itself (the tap lets the browser open the camera), at least 48 px
    high; the input is hidden with `sr-only`, never `display: none` or `visibility: hidden`;
  - `/snap` asks the API again (`/api/snap/session`): a code that ran out shows the words above; photos saved
    meanwhile show as "This photo is saved."; the computer is told the phone's place again. The tour stays
    where it is on the phone. The code is kept in `sessionStorage` for that tab (never in the URL path or
    query, never logged), so a reload, or iOS loading a tab it put away, goes on at the same room and photo.
  - The same fixes work for the computer's own camera tour (the shared `TourStep`).
- **The computer** asks every 2 seconds where the phone is and shows "Your phone is connected", the place
  ("Living room · room 1 of 2 · photo 2 of 5") and each photo as it arrives (a 15-minute presigned link).
  A room's read starts as soon as the phone moves past it, as with the computer's camera; when the phone says
  it is done (or the owner presses **Continue**), the rest start, the code is stopped, and the flow goes on to
  the furniture review exactly as before. Leaving the step stops the code too. **Skip <room>** on the phone
  moves on; photos already taken of that room are still read.
- **What the code can do, and nothing else:** read that one scan's shot list and the small plan (room
  outlines, names and types, wall lines: no lamps, furniture, lights, scenes or settings), ask for upload links
  for room photos of that scan (one at a time; the scan's 200-photo cap counts), say a photo finished uploading
  (the API checks it is a JPEG of at most 2048 px with no EXIF, XMP, ICC or comment segments, or deletes it),
  and say where the phone is or that it is done. It cannot read or change the layout, lights, scenes,
  settings, plans, jobs or any other scan, and cannot start an AI read: the computer starts the room reads.
- **Limits:** 3500 calls per code in all (a full scan of 1000 photos needs about 3,200), 20 codes per scan, and API Gateway
  throttles each of the four `/api/snap/*` routes on its own at 5 requests a second (burst 10:
  `snap_rate_limit`, `snap_burst_limit`). The rest of the API keeps its own 20/40. API Gateway's throttle is
  shared by every caller (HTTP APIs have no per-caller limit and cannot take AWS WAF), so a flood of junk
  calls can slow the owner's phone down for a while; it cannot open anything (128-bit codes). The phone tries
  again by itself after API Gateway's own 429 (after 1, 2 and 4 seconds) and then says "Too many people are
  sending right now. Wait a moment and try again." Per-caller limits would need an AWS WAF rate rule on the
  CloudFront `/api/snap/*` path (a paid add-on, not set up).
- **Infra:** the four `POST /api/snap/*` routes are the only import routes without the Cognito authorizer
  (`infra/locals.tf` `snap_routes`); the three pairing routes for the owner keep it. The CSP needs nothing
  new: the QR code is inline SVG, phone thumbnails are `blob:`, uploads and the computer's thumbnails go to
  the import bucket, which `connect-src` and `img-src` already allow. Terraform tests check the exact set of
  unauthenticated routes, that the phone's routes are POST only, their throttle, and the CSP.
- **Code:** `api/src/home_api/importer/pairing.py`, `routes/pairing.py` (owner), `routes/snap.py` (phone);
  `web/src/lib/phone-pairing.ts`, `web/src/ui/import/PhoneTour.tsx`, `QrCode.tsx`, `web/src/ui/snap/SnapPage.tsx`.
- **Tests:** pytest (`tests/test_pairing.py`: issue, hash only, expiry, revoke, replace with photos kept,
  Stop keeps photos and place, one scan only, every owner route refused with a code, upload scope, clean-JPEG check, caps), vitest
  (`test/phone-pairing.test.ts`), Playwright (`e2e/phone-camera.spec.ts`: the computer shows the QR code, a
  second, phone-sized page opens `/snap#<code>`, takes photos and the computer shows them and reads the
  rooms; Stop keeps the photos and a new code works; the computer's camera goes on from the phone's place
  with its photos; an old code that cannot be renewed stops asking with one error sound; a phone gets no QR
  code; an upload that never answers, then away and back: the button and the input work again, on `/snap` and
  on the computer's own tour; a reload of `/snap` goes on with the kept code; a code that ran out while away),
  vitest (`test/phone-resume.test.ts`: time limits, the given-up photo, the code kept for the tab).

## Look back, choose, save

Added 2026-12-17 after an owner took 18 photos of one room and could not look back at them. The same on the
computer's tour and the phone page (`/snap`, still no sign-in): `ui/import/TourStep.tsx`, `ui/import/TourPhotos.tsx`,
pure logic in `lib/shot-planner.ts` (`prevShot`, `fillSlots`, `photoSignature`) and `lib/save-photos.ts`. Drawing:
`docs/drawings/tour-review.html`.

- **Back and forth.** **Back** sits next to Next: the shot before, and at a room's first shot the last shot of the
  room before (`prevShot`). Above the plan, a row of this room's shots, one 48 px square each (its photo, or its
  number while it has none, a tick for a photo saved earlier that this page has no picture of); the current one is
  marked; it scrolls sideways (up to 150). A tap goes to that shot.
- **See it big.** The current photo shows big (`object-fit: contain`, up to 52 % of the screen's height). A tap on
  it, or **See it full screen**, opens it full screen with **Previous** / **Next** through this room's photos (also a
  swipe and the arrow keys; Escape closes). **Close** stays on the photo shown, so it can be taken again at once.
  Tab stays inside the full-screen view, and focus goes back to what opened it.
- **Retake after sending.** A room that was sent to be read can be opened again (Back, or the row) and a photo
  taken again or added. When the owner leaves it again (Next past its end, Stop the photo tour, the end of the
  tour), it is sent again **only if its photos changed** since it was last sent: `photoSignature(byShot)` (which
  photo is on which shot) is kept per room, by the tour and by `ImportPage` (`roomFromTour`), so a look back costs no
  AI read. Rooms left with Back before they were sent go at the end of the tour. A room left with **Skip the room**
  is never sent at the end, even one sent before whose photos then changed (until it is left with Next again). On the computer with the phone,
  `roomsToRead` (`lib/phone-pairing.ts`) does the same with the phone's photos: a room sent already goes again
  when its photos changed and the phone is not in it.
- **A room sent twice** takes the place of its first read: the tour's photos are kept again with
  `PUT /api/import/rooms/{roomId}/photos` (the whole set: replaced, never added on top), then read; the older
  read's answer, if it comes later, is dropped (`readGen` in `ImportPage`), so one room never has two jobs. Photos
  the Furniture step kept with the room on top of the tour's (Lumen's "To make this exact, take these photos:")
  go in that set too, after the tour's, so they are not lost.
- **Back to the photos.** On the Furniture step (beside Try again / Next, and under the found items) **Back to the
  photos** opens the tour again on that room with every photo of the tour (on this device, also when the phone
  took them; the phone's picture links last 15 minutes), so the owner can check, retake or add and send again.
  The Furniture step then opens on the first room (in plan order) that was read again, or on that room when
  none was, so a room before it that was retaken is seen too. What the owner did on the Furniture step (items
  removed or fixed, wall checks answered, asked-for photos taken) is kept while the tour is open; only a room read
  again starts from its new result. A look with no new read plays no sound. Photos already saved are never lost.
- **Choose instead of take.** Beside the camera button: **Choose a photo** (a file input with `accept="image/*"` and
  no `capture`, so the phone opens its photos, not the camera; HEIC works through `prepare`) and **Choose several
  photos** (`multiple`). Several fill this shot, then the empty shots after it, in order, then become added photos
  up to the room's cap (`fillSlots`). Each goes through the same prepare and upload, one at a time, with the same
  busy, error and time limit as a taken photo. The page says "3 photos added." and, when some did not fit, "2 did
  not fit. A room takes 150 photos."; Screen Tap once at the end, Double Buzz on a failure (or when some did not fit).
- **Save to my phone.** A web page can't put a photo into the phone's Photos by itself. The photos taken with the
  camera in this page are kept as the camera gave them (memory only; never uploaded twice). On a phone the current
  photo has **Save to my phone**, and the room's last shot and the full-screen view have **Save this room's photos to
  my phone (N)**. They use `navigator.share({ files })` when `navigator.canShare({ files })` says yes (on an iPhone
  the share sheet's "Save N images" puts them in Photos), else download them one by one (`<room>-<shot>.jpg`).
  Called straight from the tap; a share the owner closes is not an error. A share the browser refuses downloads
  nothing by itself (the tap is over by then): the page says "Your phone did not open the share sheet." with
  **Download them**, which downloads them in a new tap. The kept photos belong to the import page, so they can still
  be saved after Back to the photos. Under the camera button on a phone:
  "Tip: photos taken here aren't kept on your phone. Tap Save to my phone, or take them with the Camera app and
  choose them here."
- **Tests.** vitest: `test/shot-planner.test.ts` (prevShot, photoSignature, fillSlots), `test/save-photos.test.ts`,
  `test/phone-pairing.test.ts` (a room sent again only when changed), `test/tour-step.test.ts` (Back, the row, sent
  once and only when changed, a skipped room not sent at the end, several chosen). e2e (`e2e/layout-import.spec.ts`
  "look back", "Back to the photos" (twice: reads, and the Furniture step and asked-for photo kept), "a room sent
  again while its first read runs" (one PUT, the older answer dropped), "choose several", "Save to my phone"; `e2e/phone-camera.spec.ts` "on /snap: back into the room before").

## Retake one room

Not happy with one room? Plan → select the room → **Retake photos of this room** (side panel, or the phone's
sheet). It opens `/plan/import?room=<roomId>` (`retakeRoomId` in `ui/import/ImportPage.tsx`; the Shell routes by
path, so the query does not change the tab).

- **No plan steps.** The header reads "Retake photos · <room>", and the steps are only Photos and Furniture. Once
  the overview says the AI is on, the photo tour of just that room starts (QR code for the phone on a computer,
  or this device's camera). In the demo, or with the AI off, the page says so and offers the way back.
- **Kept photos.** Since v1.8 every room keeps its photos and the room photos page replaces this flow for
  rooms that have them (docs/ROOM-PHOTOS.md): any photo can be replaced, deleted or added to, and the room read
  again with `POST /api/import/rooms/{roomId}/read`, which also says which extra photos Lumen needs.
- **More photos.** `planRoomTour` (`lib/shot-planner.ts`) plans up to 20 shots (`PLANNED_SHOTS_PER_ROOM`; a room
  read takes up to 150 photos, and the phone may send up to 150 of one room): the doorway, every corner, close-ups
  and across-the-room photos of the walls, then the ceiling, so the lamps are seen again too (17 or so for a
  4 × 3 m room). **Add another photo of this room** works here too. The page says "More photos from different corners give a better
  result."
- **One room read**, the same job, review, "Try again" and cost guards as the whole flow. A failed read keeps
  its photos.
- **Replace, after asking.** "Accept all" (or "Add N") asks first: "Replace the furniture in <room>? … Lamps
  linked to your lights stay." `replaceRoomFill` (`lib/import-merge.ts`) then takes out the room's furniture
  and its lamps with no `hueLightId`, keeps every linked lamp, skips a proposed lamp within 50 cm of a kept
  one (the same lamp seen again), and adds the rest as `applyRoomFill` does. Other rooms are never touched.
- **One undo step.** The change is one `editLayout`, so Undo on the last screen (or in the Plan) puts the room
  back. The old-layout backup of a whole import is not touched.

## UI rules

- Plain words for a 7-year-old. 48 px targets. The cursor is always the default arrow.
- Screen Tap sound on success, Double Buzz on error.
- Dimensional drawing and motion film for the import flow, the capture guide and the review screens.
- Works on the phone first (the camera). On a computer the photos are taken with the phone ("Phone
  camera"); the computer's own camera or a file pick is the second choice.

## Tests

- Unit tests for the scale maths, the image re-encode and EXIF strip, PDF pages and SVG rasterizing, the
  proposal-to-layout merge, the client-side rescale and the order of the screens (`import-flow.ts`).
- pytest for the scale read from the plan: parsing, consistent readings, an outlier, none, an explicit 1:100
  with a PDF page, and the plan tool schema.
- pytest with a stubbed Bedrock client: schema validation, clamping, cost caps, escalation, token usage,
  the "not switched on in AWS" state, and SDK error text never appearing in logs.
- Terraform tests for the bucket (private, encrypted, lifecycle, CORS).
- e2e with stubbed API and S3 for the whole flow on the phone and desktop: a plan whose read returns a scale
  goes straight to the proposal (no scale step); one with no scale asks for the line and rescales; PDF pages,
  SVG, a PDF's size on paper, and drag and drop (desktop).

## API

All routes are owner-only (Cognito JWT, like every other `/api/*` route), except the phone camera's four
`/api/snap/*` routes (below), and return JSON. Errors use the
usual shape `{ "error": { "code": "...", "message": "..." } }`; `message` is plain words the UI may show.
Times are ISO 8601 UTC (`2026-12-10T12:00:00.000Z`). **All AI lengths are centimetres.** Plan
coordinates are `[x, z]` like the layout contract: origin at the top-left of the plan image, `x` to the
right, `z` down the image (plan y = world z). The web divides by 100 when it merges into the layout
(metres). Furniture `sizeCm` is `[width (x), height (y), depth (z)]` before rotation, like
`web/src/lib/catalog.ts`. `rotation` is degrees, counter-clockwise on the plan, as in the contract.

### Limits (cost guards)

| Limit | Value | Error when hit |
|---|---|---|
| AI reads (plan + room) per UTC day; reads that fail before any model call give their slot back | 40 (Terraform `import_ai_reads_per_day`) | `429 daily_limit` on plan-read / room-read |
| Plan reads per scan | 3 | `429 plan_read_limit` |
| Room reads per scan (retries and repeats of the same photos included) | 30 | `429 room_read_limit` |
| Photos per scan (upload URLs issued, kind `photo`) | 1000 | `429 photo_limit` |
| Plan files per scan (kind `plan`) | 3 | `429 plan_limit` |
| Photos per room read | 1–150 (more than 20 in one request are each made at most 1600 px, each request within 15 MB; more than 100 go in two passes) | `400 invalid_request` |
| Kept photos per room | 150 | `429 room_photo_limit` |
| Reads of one room per UTC day (refused or free reads give theirs back) | 6 | `429 room_daily_limit` |
| Reads of one room at a time | 1 | `409 room_busy` |
| Upload size | 1 B – 5 MiB, `image/jpeg` only | `413 too_large` / `400 invalid_request` |
| Upload URL lifetime | 10 minutes | S3 answers 403 after that |

### `GET /api/import`

What the import screen needs before it starts.

```json
{
  "aiConnected": true,
  "limits": { "aiReadsPerDay": 40, "planReadsPerScan": 3, "roomReadsPerScan": 30, "photosPerScan": 1000,
              "plansPerScan": 3, "photosPerRoomRead": 150, "photosPerRoom": 150, "readsPerRoomPerDay": 6,
              "maxUploadBytes": 5242880 },
  "aiReadsToday": 3,
  "aiReadsResetAt": "2026-12-12T00:00:00.000Z",
  "costHint": "About $2–8 per home scan",
  "roomReadCostHint": "About $1–5 a room read",
  "underlay": null
}
```

`aiReadsToday`: reads holding a slot today (UTC); when it reaches `limits.aiReadsPerDay` the UI offers
tracing only, and says when more come (`aiReadsResetAt`, the next midnight UTC, shown in local time).
`aiConnected` is false for 10 minutes after Bedrock refused a call (the Claude models are not switched on
for the AWS account yet): the UI says "The AI isn't switched on in AWS yet" and tracing (plan upload +
underlay) still works. `underlay`, when set:

```json
{ "url": "https://<bucket>.s3.eu-north-1.amazonaws.com/underlay/plan.jpg?X-Amz-...", "expiresAt": "...",
  "widthPx": 2048, "heightPx": 1448, "cmPerPx": 0.6648, "updatedAt": "..." }
```

`url` is a presigned GET, valid 15 minutes (fetch `GET /api/import` again for a fresh one).

### `POST /api/import/scans`

Body: `{}` (or no body). Starts a scan. Free: it does not count against the daily AI reads. The web keeps one
scan per browser tab (`sessionStorage` `lumen.import.scan`) and reuses it across retries and visits to the
page; it makes a new one only when the API answers `404 no_scan` (expired after 30 days) or the scan's
`plan_read_limit` / `plan_limit` is reached.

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

Starts reading an uploaded plan. Both `scale` and `page` are optional:
- `scale`: the owner's known measurement: a line `pxLength` long in the pixels of the uploaded JPEG is `cm`
  centimetres. When it is given it is used as it is. Without it the scale is read from the plan.
- `page`: the plan's size on paper in mm (10–5000), from a PDF page or an SVG in real units. Only used with a
  printed scale like `1:100`.

```json
{ "photoId": "p_6b1e2f3a4c5d6e7f" }
{ "photoId": "p_6b1e2f3a4c5d6e7f", "page": { "widthMm": 420, "heightMm": 297 } }
{ "photoId": "p_6b1e2f3a4c5d6e7f", "scale": { "pxLength": 812.5, "cm": 540 } }
```

`202` → `{ "job": Job }`. Errors: `400 invalid_request`, `404 no_scan` / `no_photo` (not uploaded yet),
`409 ai_not_connected`, `429 plan_read_limit`, `429 daily_limit` (today's AI reads are used up; the scan's
own count is given back), `503 worker_unavailable` (both counts given back).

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
`429 room_read_limit` in place of `plan_read_limit` (1–150 `photoIds`). Every room read counts, also a
second read of the same photos. The result also has `check` (docs/ROOM-PHOTOS.md "Validation and clamping"). The kept-photo
routes `/api/import/rooms/{roomId}/photos…` and `POST /api/import/rooms/{roomId}/read` are in
docs/ROOM-PHOTOS.md and CONTRACT.md v1.8.

### `GET /api/import/jobs/{jobId}`

Poll every 2 s until `status` is `done` or `failed`. `404 no_job`. A job still `queued` or `running` 11
minutes after its last update has lost its worker (the worker stops at 10): this call marks it `failed` with
`worker_timeout`. A job that was still `queued` (never picked up) gives its daily read back; a `running` one
keeps it counted, as it may already have called the model. The web waits up to 12 minutes (`JOB_WAIT_MS`), longer than
this, so it never gives up on a read the worker may still finish.

```json
{ "job": {
  "id": "j_9a8b7c6d5e4f3a2b", "scanId": "s_...", "type": "plan",
  "status": "queued",
  "createdAt": "...", "updatedAt": "...",
  "model": "global.anthropic.claude-fable-5-2", "attempts": 1,
  "usage": { "inputTokens": 5120, "outputTokens": 2210, "calls": 1 },
  "result": null,
  "error": null
} }
```

`status`: `queued` → `running` → `done` | `failed`. `model` is the model of the last call
(`global.anthropic.claude-fable-5-2` for every try by default; the configured Bedrock model ids). `error` when failed:
`{ "code": "...", "message": "..." }`. Every failure has its own code, and the UI turns the code into plain
words (`web/src/lib/layoutImport.ts` `importErrorText`), so the owner sees why. A failed job always gives its
daily AI read back.

| `error.code` | Why | The UI says |
|---|---|---|
| `ai_not_connected` | Bedrock refused (models not switched on, no access, model not offered) | The AI isn't switched on in AWS yet. You can still trace your plan by hand. |
| `ai_timeout` | A call timed out, or the worker ran out of time before a call | The AI took too long to answer. Try again. |
| `ai_busy` | Bedrock throttled the call (429) after the SDK's retries | The AI is busy right now. Try again in a minute. |
| `ai_unavailable` | Any other Bedrock or connection error | Lumen could not reach the AI. Try again in a minute. |
| `ai_unreadable` | Three answers failed validation (a refusal counts) | Lumen could not read that. Try a clearer picture. |
| `no_photo` | An uploaded picture is not in S3 | The API's own sentence, "A picture is missing. Take it again." (with none: "A picture did not finish uploading. Add it again.") |
| `bad_photo` | An uploaded picture is not a JPEG | A picture could not be opened. Add it again. |
| `worker_unavailable` | The worker Lambda could not be started | Lumen could not start reading. Try again. |
| `worker_timeout` | The worker stopped without finishing (see above) | Reading stopped before it finished. Try again. |
| `internal_error` | Anything else in the worker | Something went wrong while reading. Try again. |

`result` for a **plan** job:

```json
{
  "kind": "plan", "units": "cm",
  "image": { "widthPx": 2048, "heightPx": 1448 }, "cmPerPx": 0.6646,
  "scale": { "source": "dimensions", "cmPerPx": 0.6646, "confidence": 0.85, "agreeing": 3, "readings": 4,
             "stated": "1:100", "example": { "text": "4.20", "cm": 420, "a": [312.0, 96.5], "b": [944.0, 96.5] } },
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

`scale.source` is `dimensions` (printed measurements agreed), `stated` (a printed 1:100 with the page size),
`owner` (the request's `scale`) or `none` (nothing reliable: `cmPerPx` is a first guess and `confidence` 0; the
web asks for the scale line). `example` is the longest measurement that agreed (or, for `none`, the longest one
read, as a place to start the line), with `a`/`b` in pixels of the uploaded image; null when there is none.
`agreeing` / `readings`: how many measurements agreed / were read. `stated` is the printed scale, normalised
(`1:100`), or null.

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

### `POST /api/import/scans/{scanId}/pairing` (owner) → 201

A new phone code for the scan ("Phone camera" above). Body: the tour and the small plan, in metres like the
layout. `tour`: 1 to 200 rooms, each `{ roomId, shots: [{ kind: "doorway"|"corner"|"closeup"|"wall"|"ceiling",
stand: [x, z], look: [x, z], text }] }` (1 to 20 shots a room, 200 in all, `text` at most 200 characters; every `roomId` must be
in `plan.rooms`). `plan`: `{ rooms: [{ id, name, archetype, polygon }], walls: [{ a, b, thickness? }] }`. Any
other field is dropped. Answer: `{ "pairing": { "code", "status": "waiting", "expiresAt", "at": { "room": 0,
"shot": 0 }, "done": false, "photos": [] } }`. The code is in this answer only. Errors: `404 no_scan`,
`400 invalid_request`, `429 pairing_limit` (20 a scan).

### `GET /api/import/scans/{scanId}/pairing` (owner)

`{ "pairing": { "status": "waiting"|"connected"|"done"|"expired"|"stopped", "expiresAt", "at": { "room", "shot" }, "done",
"photos": [{ "room", "shot", "photoId", "url" }] } }`. `url` is a presigned GET, 15 minutes. `404 no_pairing`
when no code was ever made. A stopped code still answers (`"status": "stopped"`), with its photos.

### `DELETE /api/import/scans/{scanId}/pairing` (owner)

Stop: the code stops working at once; the photos and the place in the tour stay (the next code carries them
over). `{ "stopped": true|false }` (`false` when there was no code, or it was already stopped).

### `POST /api/snap/session|uploads|photos|progress` (the phone: no sign-in)

Every body carries `"code"`. An unknown, malformed or stopped code: `404 no_pairing`; one older than 30
minutes: `410 pairing_expired`; over 1500 calls: `429 pairing_busy`. API Gateway's own throttle answers `429`
with `{ "message": "Too Many Requests" }` and no `error`: the phone waits and tries again.

| Route | Body (besides `code`) | Answer |
|---|---|---|
| `session` | | `{ tour, plan, at, done, taken: [{ room, shot }], expiresAt, limits: { maxUploadBytes, maxSide: 2048 } }` |
| `uploads` | `{ bytes }` | `{ upload: { photoId, method: "PUT", url, headers: { "Content-Type": "image/jpeg" }, expiresAt } }`; `413 too_large`, `429 photo_limit` |
| `photos` | `{ photoId, room, shot }` | `{ ok: true }`; `404 no_photo` (not uploaded), `400 not_jpeg` (not a clean JPEG of at most 2048 px: deleted), `400 invalid_request` (not on the tour: the room must be on it, the shot one of its planned ones or an added one, below 60) |
| `progress` | `{ room, shot, done? }` | `{ ok: true }`; `400 invalid_request` (not on the tour, as for `photos`) |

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
  which starts a new job (a plan read counts again against the 3 per scan; the failed one gave its daily read
back).
