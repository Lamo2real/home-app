# Walk inside a room

Stand in your own room, at eye height, and see how the lamps light it, the way you would in a game.
Code comments cite this file as `docs/WALK.md`.

**Drawing:** `docs/drawings/walk.html` (UI-WK-001: sheet 1 the computer and phone layouts, centre dot, lamp name card, hint, help button, top bar chips and phone stick, `walk.png`; sheet 2 the mouse look edge bands and the wall sheet) and the motion film `docs/drawings/walk-motion.html`.

## Getting in

| How | Where you stand |
|---|---|
| Double-click (computer) or double-tap (phone) a room in the 3D view | Where you tapped, facing into the room |
| The **Walk in** button in the top bar, once a room is chosen | The middle of the room, facing its longest side |

A spot that is inside a piece of furniture, a wall or outside the room is moved to the nearest free spot in
that room. Walking is not offered while arranging (Move), and not on a home with no walls.

## Moving

| | Computer | Phone and tablet |
|---|---|---|
| Look around | Just move the mouse over the view, no button held; keep it near an edge to keep turning (dragging works too). The arrow cursor stays: docs/SOUNDS-AND-CURSOR.md | Drag anywhere on the view, with the other thumb on the stick if you like |
| Walk | W A S D, or the up and down arrows | The round stick bottom-left |
| Turn without the mouse | The left and right arrows, or Q and E | Drag |
| Walk faster | Hold Shift | Push the stick all the way |
| Turn a lamp on or off | Click it, or put it under the dot in the middle (which names it) and press Enter | Tap the lamp |
| Fix a wall | Click it | Tap it |
| Leave | Esc, or **Leave** | **Leave** |

- Eye height 1.6 m, walking speed 1.4 m/s, 2.8 m/s with Shift. Nobody's head bobs: no sway, no bounce.
- You walk through doors, never through walls, windows or furniture taller than 15 cm (a rug is walked on;
  a TV on the wall, a shelf or a mirror is not in the way). You may walk into the next room through a door; the
  top bar then names the room you are in.
- Looking up or down stops 80° from level.
- Mouse look (a computer: a mouse, not a finger or pen): each pixel the mouse moves turns the view 0.0016 rad, half a
  drag's 0.0032, so the lamp you reach for comes to meet the arrow rather than running away. There is no pointer
  lock (the house rule: one plain arrow that never changes), so the view can't turn past where the arrow stops. A
  band along each edge (12% of the width, or height, at least 48 px and at most a third) keeps turning while the
  mouse rests in it: from nothing at the band's inner side up to 2.2 rad/s sideways (1.1 rad/s up or down) at the
  edge. Looking up or down stops at 80°, and so do the frames. The first move over the view only says where the
  mouse is (nothing jumps), and moving the mouse off the view (onto the top bar, the scenes, a sheet, another
  window) stops it at once. While a sheet or menu has the keyboard (the wall sheet, the time of day menu), moving
  the mouse turns nothing, so you can reach for it; a click on the view gives the mouse back. A press starts a drag
  as before; a click without moving still switches the lamp, or opens the wall, under the arrow.
- The scene bar stays, so you can try every scene from where you stand. In a room no Hue room is linked to, it
  stays too, with a short note that its scenes change the whole home.
- The name under the dot says whether the lamp is on, and "Can’t reach this lamp" when Hue can't reach it; such a
  lamp is not switched (the error sound plays), the same as in the light panel.
- The view is wider when you walk in (70° instead of 32°), the walls are full height (no dollhouse cut), and the
  rooms get a ceiling that the lamps light.

- Walking keys are not read while a text field, a menu or a dialog has the keyboard (the time-of-day menu keeps
  its arrows). On a Mac, pressing Cmd drops every held key, since the Mac never says when they are let go.
- Keyboard and screen readers: walking in moves the keyboard to the view (W A S D and Enter work at once), the lamp
  under the dot is read out as it changes, and leaving puts the keyboard back on **Walk in**.

## Motion

Going in, the camera glides from the dollhouse view down to your eyes in 0.9 s while the view widens; leaving
glides back to the room from above. With Reduce Motion on, both are instant. The engine draws only while you move,
look or a lamp fades: standing still costs nothing (CONTRACT §6).

## Words

- Hint, shown for 6 s after walking in, and again on the **?** button: computer "Move the mouse to look. Keep it near
  an edge to turn round. W A S D to walk. Click a lamp, or press Enter, to turn it on or off. Click a wall to measure
  it. Esc to leave."; phone "Drag to look around. Use the stick to walk. Tap a lamp to turn it on or off. Tap a wall
  to measure it."
- Top bar: the room's name and **Leave**.

## Fix a wall from inside

A tap or click on a wall (a window's frame counts as its wall, its glass opens the window's views; a lamp, furniture, the floor or the ceiling does not) opens a
small sheet for that wall, where the light panel goes (computer: right, under the top bar; phone: a bottom sheet; the
stick and the scene bar step aside while it is open). You stay walking; a tap on another wall shows that
one. The sheet takes the keyboard and the mouse: the walking keys rest and moving the mouse turns nothing, so the
wall stays in view while you reach for the sheet (dragging still looks); click the view to walk and look again.
Escape in it closes it.

- **Inside length**, in cm: what the owner measures with a tape inside the room, from one corner to the other. The
  plan keeps walls as centre lines with a thickness, joined at their centre lines, so Lumen works out the face on
  your side (`insideRun`, `web/src/lib/layout-edit.ts`): it runs from the face of the wall that stops it before the
  spot you tapped to the one after it: a wall at a corner, or a wall meeting it partway along (a T) on your side; at
  an outside corner your face runs on to the far face of the other wall; at a free end to the wall's drawn end (half
  its thickness past the centre line). Angled corners meet where the faces meet. Walls carried straight on in a
  second piece count as one wall. A wall meeting it from the other side does not stop your face.
- Typing a length moves the **far corner** (`setInsideLength`): the corner nearer to where you stood when you tapped
  stays, and the wall that stops the face at the other end moves along this wall, exactly as dragging that wall in
  the Plan does (`moveWallCarry`: walls joined to it stretch, the floors and walls against it come along, so the
  room next door shrinks or grows to match). At a free end the wall's own end moves. No angle changes.
- **Height**, in cm: the wall's height (floor to ceiling), as in the Plan's wall panel.
- Each change is one undo step in the store's history; **Undo** shows in the sheet after a change (and the Plan's
  Undo works as always).
- No angle field: an angle can't be measured with a tape from inside, and the Plan's wall panel and the room read's
  corner check already set it.
- **Photos** (signed in; docs/ROOM-PHOTOS.md, with no new endpoint): the room is the one you stand in.
  - The photo nearest to your view (`nearestPhoto`, `web/src/lib/room-photos.ts`): of the kept photos whose camera
    aimed within 40 cm of this wall's face, the one whose view turns least from yours (you, to the spot you tapped);
    when none aimed at it, the one turning least of all. Photos with no shot or no direction can't be placed.
    Shown small, with **Replace photo** (the same slot, `PUT …/photos/{slotId}`).
  - **Add photo**: a photo of this wall, kept with a `wall` shot from where you stood to the spot you tapped
    (`walkWallShot`), so the next sheet finds it.
  - **See all photos** opens the room's photos page; **Read the room again** is the room read of that page
    (`POST …/read`, with its cost line and limits), and opens the review.
  - Taking a photo works as everywhere: on a phone the camera opens; on a computer **Use my phone** (QR code) or
    **Pick a file**.
- In the demo (no server), the photos part says "Photos need you to sign in. Here in the demo you can still measure
  the wall." and the length and height still work.

## Views out of the windows

Windows with photos show the owner's own view through the glass while walking; a tap on the glass (not the wall round it) opens a card
to add or see them (docs/WINDOW-VIEWS.md).

## Files

- `web/src/lib/walk.ts`: pure walking rules (where you start, how far a step goes, what is in the way, how fast the
  mouse at an edge turns: `edgeLook`). Tested in `web/test/walk.test.ts`.
- `web/src/lib/layout-edit.ts`: `insideRun`, `setInsideLength`, `insideHold` (tested in `web/test/layout-edit.test.ts`);
  `web/src/lib/room-photos.ts`: `nearestPhoto`; `web/src/lib/shot-planner.ts`: `walkWallShot`.
- `web/src/engine/index.ts`: `walk`, `leaveWalk`, the walk camera, keys, drag and mouse look, the wall pick, the ceiling.
- `web/src/ui/Walk.tsx`: the stick, the hint, the lamp name under the dot. `web/src/ui/WallSheet.tsx`: the wall sheet.
- `web/e2e/walk.spec.ts`; the signed-in photo part in `web/e2e/room-photos.spec.ts`.
