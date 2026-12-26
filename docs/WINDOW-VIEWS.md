# Views out of the windows

Stand inside a room in 3D (docs/WALK.md) and see your own view through the glass: the trees, the street, the
lights across the road at night. The owner takes the photos once, at the window, with a phone.
Code comments cite this file as `docs/WINDOW-VIEWS.md`. The HTTP API and data are CONTRACT.md v1.12.

**Drawing:** `docs/drawings/window-views.html` (UI-WV-001: the window's panel group, the page with its six
steps on a computer and a phone, the walk card, the backdrop plan and its codes and tables).

## The photos

Each window keeps up to **six photos**: two times and three angles.

| | To the left | Straight out | To the right |
|---|---|---|---|
| **Day** (it is light outside) | day · left | day · front | day · right |
| **Night** (it is dark; the room's lights off, so the glass does not shine) | night · left | night · front | night · right |

- Straight out is the photo taken with the phone pointing out through the middle of the glass. Left and right
  are taken from the same spot, the phone turned about 60° each way, as you look out.
- Any of them may be missing. A missing photo is stood in for by the same time's straight-out photo, then any of
  the same time, then the other time's; a day photo shown at night is dimmed to 30 %.
- A door is not a window: doors never have views. A window made a door keeps its photos for a day (see Removing).

## Window ids

A window's photos are kept under its id (`Opening.id`). The app gives every window an id the moment it is drawn,
pasted or made from a door, in the same step as that edit (so Undo takes both away), and once at load to a saved
layout from before ids (then it saves the layout). A copy of a window gets its own id. Ids look like `win-…`
and are never shown.

## Where to find it

- **Plan → a window → View out of the window → Photos of the view (n of 6).** Opens the page below. Choosing a
  window reads the list when it is older than 10 minutes (one read at a time), so the count is right.
- **Walking inside a room, tap or click the window glass.** A small card says how many photos there are and
  what is still missing, with **Take photos of the view** (or **See the photos of the view**). In the demo, which keeps no
  photos, the card says "Photos of the view need you to sign in." and has no key, so the walk goes on. From the dollhouse
  a tap still goes through the glass to the room behind it, as before.

## Screens

The page is `/plan/window?id=<windowId>`, part of the Plan tab. Title: "Views · Living room window".

1. One line of what is missing: "4 of 6 photos. Still missing: night, to the left and to the right.", "No photos
   yet.", or "All 6 photos are in."
2. **Day**, then **Night**, each with a hint ("Take these when it is light outside." / "Take these when it is dark
   outside. Turn the lights in the room off first, so the glass does not shine.") and three numbered steps:
   "1. To the left. Stand at the window. Point the phone to the left and take a photo." Each step shows the photo
   taken, or a dashed box with its number and "Still missing".
3. Each step's button:
   - **On a phone or tablet:** **Take photo** opens the camera (the back one). After a photo: **Take again**.
   - **On a computer:** **Pick a file**, and under each time **Use my phone for the day photos**: a QR code; the
     phone (`/snap`, no sign-in, docs/LAYOUT-IMPORT.md "Phone camera") shows the same steps one after another, for
     the photos of that time still missing (all three when none is). Each photo is kept as it arrives.
   - **Delete** (asks first: "Delete this photo? It is gone for good.").
4. **Delete all photos of this window** (asks first).

In the demo the page says "In the demo Lumen can't keep photos. Sign in to add the views out of your windows."
A window that is not in the plan any more: "Lumen can't find that window in your plan. Pick it again in the
Plan." Errors use the import's plain words (`importErrorText`); a clash says "Someone else is changing these
photos. Try again." Success plays Screen Tap, an error Double Buzz (docs/SOUNDS-AND-CURSOR.md). Every button is at least
48 px tall; the cursor is the one arrow.

## In 3D

- Round each window with photos stands a curved wall of them, **22 m** out from the window, from 95° to the left to
  95° to the right, at eye height (1.6 m). Straight out shows the front photo over 35° either side; past that the
  left and right photos, blended over 10° where they meet. Each photo keeps its own shape (it is not stretched).
- 22 m is about the other side of a street, so the view moves past the window as the real one does. It was 6 m: then
  two windows side by side showed the same strip of the view twice, the more so from behind you, where the camera is
  further back (docs/WALK.md "Seen from behind"). In the demo home that never happens now, wherever you stand, also in a
  doorway with the camera in the next room.
- The real view goes before anything built outside: a house or a tree **6 m** from the window or further is never in
  front of its photos.
- The wall is drawn **only through its own window's glass**: each window's glass marks the stencil with that
  window's number (1 to 255), and its photos draw only where that number is. So a view never shows inside another
  room or through the other window of the same room, and walls in front of the glass still hide it.
- Drawn only **while walking**, once the camera has reached you (behind you, or your own eyes: docs/WALK.md). From the
  dollhouse the windows look as before.
- **Day or night:** the day photos show at sunrise, afternoon and sunset; the night photos at blue hour and night.
  With Live (docs/LIVE-SUN.md) they follow the real sun: night once it is below the horizon, fading over the 3°
  round it. A change crossfades in 0.9 s (docs/MOTION.md: light takes a moment), at once with Reduce Motion. The
  fade waits until the photos it fades to have loaded (or failed to: that window then looks as before); nothing
  jumps in half-loaded.
- **Cost:** photos load when a walk starts, only for the windows of the room you stand in (the current time's
  first, the other time only when it is needed), at most 2048 px on the long side (1024 px on quality "low"),
  and are freed when you walk into another room or the walk ends. Seen from behind, the camera may still be in the
  room you came from while you stand in the doorway: that room's windows keep their views too, until you walk into
  another room, so a camera swinging in and out of a doorway loads nothing twice. A view seen through a door, in the
  window of a room neither you nor the camera is in, is not drawn: that window looks as before until you walk in. The
  view is still drawn only while something moves: standing still costs nothing (0 frames). A window with no photos
  costs nothing.
- The photos come from the private bucket with presigned links (15 minutes). While walking the app reads the
  list again once the links may have run out (every 10 minutes); a photo already loaded is kept.

## The glass itself

`web/src/engine/light/glass.ts`. Every window of the home has it, with photos or without.

Clean glass has no colour of its own. By day you see out through it. At night, in a lit room, it is half a mirror: you see
the yard and, over it, your own room.

- **How much:** at night a twentieth of the light straight on, a tenth at a slant of 60 degrees, a third along the glass. Of a wall, a
  shelf or a door only a sixth of that is left (on a phone an eighth): the yard is what you look at, and what shines (a lamp, the light round the TV) is
  what you see over it. What shines is told by how bright it looks to the eye in that room (`lgEye`). By day it mirrors
  as much as glass really does, but only what is light in the room counts: no milky veil over the view.
  In a dark room there is next to nothing to mirror: you, before a lit door, are only a breath on the glass (`dim_`), and what is lit next door is no
  lamp for an eye that has opened up for the dark. A lamp shows at a little over half of what the glass would give, so no roof line cuts it in two.
- **What:** one look into the room for each point of the glass: its walls, its lighter ceiling and its floor, darker where they meet; the furniture and the
  curtains as boxes in their own rough colours, the nearest before the rest (by day only as soft shapes); doorways, as light as the room behind them; the room's other windows, dark; every
  lamp that is on, sharp enough to know it by (`shapeOf`): its own shade with its hems, on its post, on its cord or as a bowl under the
  ceiling, at its real size where it really stands, so it moves over the yard as you walk; each of the two sheets gives a picture of it, a
  hair beside the other. Its pool of light lies on the wall behind it; and you, where you stand: hair, face, shoulders, arms and legs, round, with a light edge when the light is behind you.
  It is as bright as the room: lamps down, and it goes with them. Their colour is the lamps' colour.
- **Standing still at night** it is the real room: the still view draws it from behind the panes of the two walls with windows (on a phone the one) that
  fill most of the picture (`engine/mirrors.ts` `panes`), for one in four of its pictures each, without the street. It fades in over the boxes, which lie in the same
  place. It is a little soft (`SOFT`, the lamps in it too, over half as wide): the eye is set on the yard, not on the pane. While the view moves nothing more is drawn. There a phone leaves the boxes out,
  which are bands and slabs in its narrow panes: the walls are a breath, and what shines is seen with its post and its glow.
- **Its edge:** along the sash runs a hairline of shadow, 3 mm, where the glass goes into its groove. The green of glass is a hair beside it, and only
  when you look along the pane: a green rim round a window makes it a tinted card. From the side the pane mirrors its own white sash and the reveal of the wall. Both follow the measures of `windowFrame`
  (`furniture/wall-dressing.ts`): change them together. By day the room's other windows are bright in it, at night dark.
- **The yard at night** is seen with a wide eye (`NIGHT_OUT` in `light/home-light.ts`): lamps and the lit ground light the walls from below, strongest low down (`hsYard`
  in `house/material.ts`, the same in `street/light.ts`), ledges are grey, and the sky is a deep blue, darker the higher you look (`sky.ts`).
- **No glints:** a lamp in the glass is a dim shade, never a bright spot, and nothing in it moves unless you do.
- **The same moving and at rest:** the lamps, furniture and you are numbers of its own (`mirrored`), not three.js's lights. The
  still view (docs/LIVE-SUN.md "A still view gets better") puts those lights away and brings its own: read from there, the
  lamps went out in the glass the moment you stood still.
- **Over the photos too:** photos of a view are drawn after the glass and would cover what it mirrors, so the glass of such a
  window is drawn once more over them.
- **Cost:** no second drawing of the home and no picture kept: some sums for the points of the glass you see, at most
  18 boxes and 10 lamps of the room you stand in and those next to it. The numbers are written when a lamp, the room or
  the plan changes, and where you stand on each drawn frame. Standing still is 0 frames, as everywhere. One more draw for each window
  that shows photos.
- **Not there:** in the tour, which keeps its blueprint panes, and without a graphics card, where the window is three.js's own pale glass.

**What is across at night.** Seen from a lit room, the walls of the yard and the street get the light of all the windows round
them: each lit window throws a warm pool of its own (`light/pools.ts`, one light for the home's house and the street's), and between two
the wall is nearly dark; the moon is no even wash over it (it keeps a third of itself on upright walls); more low down, with a little of the town's grey light over it (`hsYard` in
`engine/house/material.ts`, the last of `stLamps` in `engine/street/light.ts`). It is there only while you stand inside: from
outside the houses are lit as docs/BUILDING.md and docs/STREET.md say. The night outside is a little bluer than the room, not navy
(`NIGHT_OUT` in `engine/light/home-light.ts`).

**What is across by day.** While you look out, the sun's and the sky's shadows are drawn for the home only, so what a cornice, a ledge
or a balcony keeps off the wall under it is in the house's own corners (`over` in `engine/house/build.ts`), and counts for more while
you look out (`hsOut` in `engine/house/material.ts`): darker right under them, darker low down in the yard. Walls have rain's broad veils and
the hand of whoever plastered them. The panes over there are dark, with the sky in their upper part down to the edge of the roofs.

Tested in `web/test/engine-glass.test.ts`.

## Storage

Like room photos (docs/ROOM-PHOTOS.md "Storage"), in the private import bucket and the one DynamoDB table.

| What | Where |
|---|---|
| A view | `windows/<windowId>/<fileId>.jpg`, its thumbnail `windows/<windowId>/<fileId>.t.jpg` |
| A removed window's views | `gone/.windows/<windowId>/…` (the bucket deletes `gone/` after a day; the dot keeps them apart from a room's `gone/<roomId>/`, as room ids have no dot) |
| The record | `HOME#default` / `WINDOWVIEWS#<windowId>`: `{ views: [{ time, angle, file, widthPx, heightPx, bytes, takenAt }] }`, `rev`, `state` kept or gone (gone: deleted by TTL 3 days later) |

- Keeping a view: the upload is checked like a room photo (a real JPEG, no EXIF/GPS, at most 2048 px; the same
  `check_source`), copied to the window with a 384 px thumbnail, and the record written on `rev` (three tries, then
  `409 window_busy`). Only then are the photo it replaced and the scan upload deleted.
- The bucket allows `GET` from Lumen's own origin (CORS), since WebGL can only use a photo it may read.
- Only the API's Lambda role may read or write `windows/`; the import worker never needs it.
- Logs carry only ids and counts, never a link or a picture.

## Removing

- **Delete** on the page deletes at once (after the question).
- A **window taken out of the layout** (deleted, its wall deleted, or made a door): when the layout is saved its
  photos move to `gone/` and its record is marked gone. A later save with the window again (Undo) brings them
  back. After a day they are gone for good.
- A layout save never fails because of this; a problem is logged and tried again on the next save.

## Decisions

- Six fixed places (time × angle) instead of a free list: the guide can say exactly what is missing, and the
  engine knows where each photo goes without measuring anything.
- Ids are given in the store's `editLayout` and at boot (`withWindowIds`), not as their own undo step, so Undo
  and the save rebase stay as they were.
- The views reuse the scan upload and the phone pairing of the import, and the room photos' JPEG check and
  "gone" rule: no new upload path, no new bucket.
- A curved wall with a stencil, not a skybox: each window has its own view, and the photo sits outside the glass
  so it moves the right way as you walk past.
- Day and night only (not five moods): two photos per angle are all an owner will take; the mood picks one.

## Files

- `web/src/lib/window-views.ts`: the words of the guide, what is missing, where a window is and which way is out,
  the phone's shots, the blend weights, day or night, which photo stands in, and the list cache. Tested in
  `web/test/window-views.test.ts`.
- `web/src/lib/layout-edit.ts` `withWindowIds`; `web/src/state/store.ts` (`editLayout`, boot).
- `web/src/engine/window-views.ts`: the curved walls, their shader, loading and freeing the photos, the crossfade.
  `web/src/engine/build.ts`: the glass marks the stencil and is tagged `window`. `web/src/engine/index.ts`:
  `setWindowViews`, `windowViews`, the `window` select.
- `web/src/ui/import/WindowViewsPage.tsx` (the page and its phone dialog), `web/src/ui/plan/PlanPanel.tsx`
  (the group), `web/src/ui/Walk.tsx` (`WalkWindowCard`), `web/src/ui/Stage.tsx` (reading the list while walking).
- `api/src/home_api/importer/windows.py`, `api/src/home_api/routes/windows.py`, the store's `WINDOWVIEWS#` items;
  tests `api/tests/test_window_views.py`.
- `infra/locals.tf` (the four routes), `infra/api.tf` (the API role may use `windows/*`), `infra/import.tf` (CORS
  GET).
- e2e: `web/e2e/window-views.spec.ts` (all network stubbed, made-up pictures).
