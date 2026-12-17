# Walk inside a room

Stand in your own room, at eye height, and see how the lamps light it, the way you would in a game.
Code comments cite this file as `docs/WALK.md`.

**Drawing:** `docs/drawings/walk.html` (UI-WK-001: sheet 1 the computer and phone layouts, centre dot, lamp name card, hint, help button, top bar chips and phone stick, `walk.png`; sheet 2 mouse look: the mouse locked to the view, and the edge bands where it can't be; the wall sheet) and the motion film `docs/drawings/walk-motion.html`.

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
| Look around | Just move the mouse, no button held: it is locked to the view, the arrow hides and the dot in the middle is the pointer, so you can turn round and round (docs/SOUNDS-AND-CURSOR.md). Where the browser won't lock it, move it over the view and keep it near an edge to keep turning | Drag anywhere on the view, with the other thumb on the stick if you like |
| Walk | W A S D, or the up and down arrows | The round stick bottom-left |
| Turn without the mouse | The left and right arrows, or Q and E | Drag |
| Walk faster | Hold Shift | Push the stick all the way |
| Turn a lamp on or off | Put it under the dot in the middle (which names it) and click, or press Enter | Tap the lamp |
| Fix a wall | Put it under the dot and click | Tap it |
| Free the mouse | Esc (a click on the view locks it again) | |
| Leave | Esc with the mouse free (so Esc twice), or **Leave** | **Leave** |

- Eye height 1.6 m, walking speed 1.4 m/s, 2.8 m/s with Shift. Nobody's head bobs: no sway, no bounce.
- You walk through doors, never through walls, windows or furniture taller than 15 cm (a rug is walked on;
  a TV on the wall, a shelf or a mirror is not in the way). You may walk into the next room through a door; the
  top bar then names the room you are in.
- Looking up or down stops 80° from level.
- Mouse look (a computer: a mouse, not a finger or pen) locks the mouse to the view (Pointer Lock). Walking in
  from a mouse click or a key locks it at once (a finger or a pen, even on a laptop with a touch screen, never
  locks it, and touch stays as it is); any click on the view while it is free only locks it (it does not switch
  a lamp or open a wall). While locked, the arrow hides, the dot in the middle is the pointer, and every move turns
  the view 0.0032 rad a pixel (a drag's rate), so turning never runs out; looking up or down stops at 80°. A single
  move of more than 400 px is dropped (some browsers send one huge jump right after locking). The edge bands do
  nothing while locked. A left click (press and let go without moving) acts on what is under the dot, not under the
  hidden arrow: a lamp switches, a wall opens its sheet, a window's glass opens its card; Enter switches the lamp
  under the dot too. Holding the button and moving just looks.
- The mouse is freed by Esc (the first Esc only frees it; Esc again, with it free, leaves), by going to another
  window, and by a wall's sheet or a window's card opening (the arrow is back, to reach it). While it is free, moving
  it turns nothing, and the top bar, the scenes and **Leave** are in reach; a click on the view locks it again. The
  browser lets go of the lock on Esc itself and may or may not pass the key on: an Esc that comes within 200 ms of
  any release of the lock is the same press, and does not leave.
- Where the browser won't lock the mouse (no Pointer Lock, the ask fails at once, or a click's ask is refused or
  not answered within 1.5 s before any lock worked in this visit, as a desktop app's web view may do), Lumen says so
  to itself once and looks round the old way for the rest of the visit: each pixel the mouse moves over the
  view turns it 0.0016 rad, half a drag's 0.0032, so the lamp you reach for comes to meet the arrow rather than
  running away, and the arrow stays. A band along each edge (12% of the width, or height, at least 48 px and at
  most a third) keeps turning while the mouse rests in it: from nothing at the band's inner side up to 2.2 rad/s
  sideways (1.1 rad/s up or down) at the edge. Looking up or down stops at 80°, and so do the frames. The first move
  over the view only says where the mouse is (nothing jumps), and moving the mouse off the view (onto the top bar,
  the scenes, a sheet, another window) stops it at once. While a sheet or menu has the keyboard (the wall sheet, the
  time of day menu), moving the mouse turns nothing, so you can reach for it; a click on the view gives the mouse
  back. A press starts a drag as before; a click without moving still switches the lamp, or opens the wall, under
  the arrow. Esc leaves at once.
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

- Hint, shown for 6 s after walking in, and again on the **?** button: computer "Move the mouse to look around. W A S
  D to walk. Click a lamp under the dot, or press Enter, to turn it on or off. Click a wall to measure it. Esc frees
  the mouse; Esc again to leave."; where the mouse can't be locked "Move the mouse to look. Keep it near an edge to
  turn round. W A S D to walk. Click a lamp, or press Enter, to turn it on or off. Click a wall to measure it. Esc to
  leave."; phone "Drag to look around. Use the stick to walk. Tap a lamp to turn it on or off. Tap a wall
  to measure it."
- With the mouse freed mid-walk (and no sheet or card open), a small note in the hint's place: "Click the view to
  look around.", until it is locked again (the **?** still shows the hint).
- Top bar: the room's name and **Leave**.

## Fix a wall from inside

A tap or click on a wall (a window's frame counts as its wall, its glass opens the window's views; a lamp, furniture, the floor or the ceiling does not) opens a
small sheet for that wall, where the light panel goes (computer: right, under the top bar; phone: a bottom sheet; the
stick and the scene bar step aside while it is open). You stay walking; a tap on another wall shows that
one. The sheet takes the keyboard and the mouse: the mouse is let go of (the arrow comes back), the walking keys
rest and moving the mouse turns nothing, so the wall stays in view while you reach for the sheet; click the view to
lock the mouse and look again (the sheet stays until you close it or click another wall). Where the mouse can't be
locked, dragging still looks.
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

- `web/src/lib/walk.ts`: pure walking rules (where you start, how far a step goes, what is in the way, how far a
  locked mouse move turns: `lockedLook`, how fast the mouse at an edge turns: `edgeLook`). Tested in `web/test/walk.test.ts`.
- `web/src/lib/layout-edit.ts`: `insideRun`, `setInsideLength`, `insideHold` (tested in `web/test/layout-edit.test.ts`);
  `web/src/lib/room-photos.ts`: `nearestPhoto`; `web/src/lib/shot-planner.ts`: `walkWallShot`.
- `web/src/engine/index.ts`: `walk`, `leaveWalk`, the walk camera, keys, drag and mouse look (the lock, the
  `walkmouse` event), the wall pick, the ceiling.
- `web/src/ui/Walk.tsx`: the stick, the hint, the lamp name under the dot. `web/src/ui/WallSheet.tsx`: the wall sheet.
- `web/e2e/walk.spec.ts`; the signed-in photo part in `web/e2e/room-photos.spec.ts`.
