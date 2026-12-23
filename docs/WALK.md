# Walk inside a room

Walk about in your own home, the way you would in a game, and see how the lamps light it. You see yourself from behind;
one key or button shows it through your own eyes instead. Code comments cite this file as `docs/WALK.md`.

**Drawing:** `docs/drawings/walk.html` (UI-WK-001: sheet 1 the computer and phone layouts, centre dot, lamp name card, hint, help button, top bar chips and phone stick, `walk.png`; sheet 2 mouse look: the mouse locked to the view, and the edge bands where it can't be; the wall sheet; sheet 3 seen from behind: the camera on its arm from the side and from above, where it goes with less room, its button, the figure) and the motion film `docs/drawings/walk-motion.html` (your own eyes only).

## Getting in

| How | Where you stand |
|---|---|
| Double-click (computer) or double-tap (phone) a room in the 3D view. On Home the first tap already opens that room's own view; a second one within 0.4 s walks in | Where you tapped first, facing into the room |
| The **Walk in** button, once a room is chosen (at the top of the view) | The middle of the room, facing its longest side |

A spot that is inside a piece of furniture, a wall or outside the room is moved to the nearest free spot in
that room. When it is the middle that can't be stood on, as in an L-shaped room, you start wholly in the room and not in
one of its doorways. Seen from behind, you also face a way that leaves the camera room behind you. Walking is not offered
while arranging (Move), and not on a home with no walls.

## Moving

| | Computer | Phone and tablet |
|---|---|---|
| Look around | Just move the mouse, no button held: it is locked to the view, the arrow hides and the dot in the middle is the pointer, so you can turn round and round (docs/SOUNDS-AND-CURSOR.md). Where the browser won't lock it, move it over the view and keep it near an edge to keep turning | Drag anywhere on the view, with the other thumb on the stick if you like |
| Walk | W A S D, or the up and down arrows | The round stick bottom-left |
| Turn without the mouse | The left and right arrows, or Q and E | Drag |
| Walk faster | Hold Shift | Push the stick all the way |
| Your own eyes, or yourself from behind | V, or the button at the top right | The button at the bottom right |
| Turn a lamp on or off | Put it under the dot in the middle (which names it) and click, or press Enter | Tap the lamp |
| Fix a wall | Put it under the dot and click | Tap it |
| Free the mouse | Esc (a click on the view locks it again) | |
| Leave | Esc with the mouse free (so Esc twice), or **Leave** | **Leave** |

- Your eyes are 1.6 m up. You walk 1.4 m/s, 2.8 m/s with Shift. The view never bobs: no sway, no bounce (seen from
  behind, the figure moves as it walks and the camera does not).
- You walk through doors, never through walls, windows or furniture taller than 15 cm (a rug is walked on;
  a TV on the wall, a shelf or a mirror is not in the way). What you see is what is in the way: the chairs a dining table
  is drawn with as well. You may walk into the next room through a door; the top bar then names the room you are in.
- A door that leads out of the home is shut while you walk, and drawn shut: a white door as to the stairs, or one of glass
  in an outside wall of a room you live in, as to a balcony (the sun still shines in through it). Out of the home is where
  the plan has no room within about a metre behind the door and no walls all round. A balcony drawn as a room you walk out on.
- When the plan changes while you walk (a length you type here, another device) you stay where you stand, out of anything
  new. A wall that came past you takes you along to the nearest free spot in your room: you never end up outside.
- Keys held while the camera still glides in count from the moment you stand there, Shift too.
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
- The view is wider when you walk in (70° through your own eyes instead of 32°; "Seen from behind" has its own), the
  walls are full height (no dollhouse cut), and the rooms get a ceiling that the lamps light.
- Walking keys are not read while a text field, a menu or a dialog has the keyboard (the time-of-day menu keeps
  its arrows). On a Mac, pressing Cmd drops every held key, since the Mac never says when they are let go.
- Keyboard and screen readers: walking in moves the keyboard to the view (W A S D and Enter work at once), the lamp
  under the dot is read out as it changes, a change of eyes is read out too, and leaving puts the keyboard back on
  **Walk in**. V is not read where the walking keys are not, nor with Cmd, Ctrl or Alt.

## Seen from behind

This is how you walk until you choose otherwise. The choice is kept on this device (`lumen.walkCamera`: `third` or
`first`), never in the account. The numbers are `THIRD` in `web/src/lib/third-person.ts`.

**You.** W walks away from the camera, S towards it, A and D to the sides: you turn round first and then walk, never
backwards or sideways. You speed up over a fifth of a second and stop in about a tenth of a metre. Half a turn takes
about half a second. Looking round with the mouse, a drag or an edge turns the camera round you, and your head follows it
as far as a neck goes; your body turns when you walk, or with the turning keys. With W held you walk where you look.
Walls, doors and furniture stop you where they do with your own eyes: slanting along a wall you turn to go along it, and
pushed nearly straight at one you stand and face it, instead of creeping along it.

**The camera** is on an arm behind you.

- With nothing in the way it is 2.2 m behind your eyes and looks past your right shoulder (0.25 m beside you on a phone
  held upright, up to 0.4 m on a wide screen), so the dot in the middle is never on your own head. With a wall on that
  side it looks past the left one. Walking up to a door it moves in behind you before the frame is beside you.
- You start looking 8° down. The lens is 52° up and down on a wide screen and 70° on a tall one, and opens to 70° as the
  camera comes near, so a tight corner still shows the room.
- It is never in or behind a wall, the ceiling, a tall or low piece of furniture (as it is drawn: a table's chairs, a
  bed's headboard, a desk's screen) or a lamp's shade or pole, and none of them is ever between it and you, not even the
  end of a thin wall: it keeps 0.12 m from all of them, round their corners too, and stays 0.7 m off the floor. A door is
  open to it (not one that leads out of the home), a window is not. Over a thing behind you it goes 0.25 m higher still, or stays in front of it, so
  you see all of your back and not just your head over a lamp. While you walk the picture starts 0.05 m in front of the
  camera (0.1 m on Home), so it never cuts into a wall it stands beside.
- It comes in fast (about a quarter of a second, and at once if a wall is already there) and goes out slowly (about a
  second), so a door post you pass does not make it jump. While you turn or walk it looks a third of a second ahead,
  behind you and beside you, and comes in before something is in the way, not after: just as fast as it takes to be there
  in time, in even steps, never all at once, and no further than it has to. Only what is right beside its way as you
  begin to turn can still bring it in at once.
- In a small room, or with your back to a wall, there is no room for it: it comes in to your own eyes. Nearer than
  0.34 m you are not drawn, and you are again from 0.42 m.

**Aiming.** The dot acts on what is ahead of *you*, not on what the camera sees first. Your own figure is never in the
way of a tap, and neither is anything between the camera and you. Only the side of a wall that you are on can be measured.
When you change eyes, what is under the dot stays under it, so a lamp you were about to click is still the one.

**Room, views and light.** The room you are in is the one the figure stands in, wherever the camera is. The figure's
shadow falls where the sun falls: it is drawn again only while you stand in the sun, and at rest nothing is drawn at all.

## The figure

A grown-up of 1.75 m, hair included, in a jumper, trousers and socks, built from code: no download, and nobody in particular. It has
18 bones, about 31,000 triangles and 6 materials, and is made the first time someone walks seen from behind. It comes in
once the graphics chip is ready to draw it, so it never holds up the camera on its way to you.

- Four states: standing, walking, running and turning on the spot. Its legs move by the ground it covers, so a foot on
  the floor never slides: a left and a right step together are 1.4 m at walking speed and 2.1 m running, as a real
  grown-up's are. When something holds it, its legs slow down too.
- It casts a shadow from the sun, takes shadows and lamp light, and has a soft patch of shade under its feet, so it stands
  on the floor also where there is no sun. It has a little light of its own, dark hair and trousers as well, so you see
  yourself from head to foot also at night with every lamp off.
- It comes and goes in 0.14 s, grain by grain (not see-through: half gone, you never see into its head), and is gone
  before the camera is 0.2 m from its head, however fast that comes in. When you change eyes it walks on until it is gone.
- It is not part of what can be tapped or picked, and it is not in Home, the tour or the Plan.
- **A character from a file** can take its place without touching the rest: `Avatar` in `web/src/engine/avatar.ts` has
  `load`, `setPose`, `tick` and `dispose`. Its feet are at the origin and it faces −z. `web/src/lib/gait.ts` moves it on
  its own legs (`Legs`: how long they are), so its feet stay put at every speed; a recorded walk fits only the speed it
  was made for. One that is played anyway has to be at `Figure.phase` (0: the left heel lands, 0.5: the right one). It
  isn't there before its file is; if that does not load you still walk, without a figure. Hair cut out of a picture
  (`alphaTest`) stays a cut-out while the rest comes and goes grain by grain, or it would look grainy for good.

## Motion

Going in, the camera glides from the dollhouse view down behind you (or to your own eyes) in 0.9 s while the view
widens; leaving glides back to the room from above in 0.8 s. It goes over the walls, tall furniture and lamps in between,
never through one: at your end it comes down and goes up nearly straight, and from a doorway or under a cupboard it first
comes out from under it. Coming down it looks at you, not over you. V brings it in to your eyes in about half a second, and out behind
you again in about a second. The engine draws only while you move, look or a lamp fades: standing still costs nothing
(CONTRACT §6). After the last key you and the camera come to rest within two and a half seconds.

With Reduce Motion on, all of these are instant, you walk at full speed and stop at once, and the camera stays right
behind you instead of swinging after you. While you move it still comes in and goes out softly, for a camera that cuts at
every door post and table flickers; when you stop it stops, where it is, or in one cut at its place when that is much
better. Nothing moves on by itself. The figure's legs still step.

## Words

- Hint, shown for 6 s after walking in, and again on the **?** button: computer "Move the mouse to look around. W A S
  D to walk. Click a lamp under the dot, or press Enter, to turn it on or off. Click a wall to measure it. V to see
  through your own eyes. Esc frees the mouse; Esc again to leave."; where the mouse can't be locked "Move the mouse to
  look. Keep it near an edge to turn round. W A S D to walk. Click a lamp, or press Enter, to turn it on or off. Click a
  wall to measure it. V to see through your own eyes. Esc to leave."; phone "Drag to look around. Use the stick to walk.
  Tap a lamp to turn it on or off. Tap a wall to measure it." With your own eyes the V sentence is "V to see yourself
  from behind."
- The button: **My eyes** while you see yourself, **From behind** with your own eyes (to a screen reader "See through my
  eyes" and "See me from behind"; on a computer the tip adds "(V)"). It says what it will show, as Leave says what it will
  do. After the change a screen reader hears "You see through your own eyes." or "You see yourself from behind."
- With the mouse freed mid-walk (and no sheet or card open), a small note in the hint's place: "Click the view to
  look around.", until it is locked again (the **?** still shows the hint).
- The hint and the note never lie over a button: in a narrow window they take the row under the camera button (where
  the **?** comes after them), and on a phone on its side the hint leaves the stick's width free.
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
to add or see them (docs/WINDOW-VIEWS.md). Seen from behind, the windows of the room the camera is in show theirs too.

## Files

- `web/src/lib/walk.ts`: pure walking rules (where you start, how far a step goes, what is in the way, how far a
  locked mouse move turns: `lockedLook`, how fast the mouse at an edge turns: `edgeLook`). Tested in `web/test/walk.test.ts`.
- `web/src/lib/third-person.ts`: walking seen from behind: how you speed up, turn and stride, where the camera may be, what
  is between it and you, the choice kept on the device. Tested in `web/test/third-person.test.ts`.
- `web/src/lib/catalog.ts`: `furnitureParts`, each piece of furniture as it is drawn, for your feet and for the camera;
  `web/test/furniture-parts.test.ts` holds it, and the lamps, against the drawing in `web/src/engine/build.ts`.
- `web/src/lib/gait.ts`: how the figure moves its body (`web/test/gait.test.ts`). `web/src/engine/avatar.ts`: the figure,
  behind the `Avatar` interface (`web/test/avatar.test.ts`).
- `web/src/engine/walk-rig.ts`: you and the camera from frame to frame, the figure's fade and shade.
  `web/test/engine-walk.test.ts` tests it in the engine, `web/test/walk-rig.test.ts` with a character from a file.
- `web/src/lib/layout-edit.ts`: `insideRun`, `setInsideLength`, `insideHold` (tested in `web/test/layout-edit.test.ts`);
  `web/src/lib/room-photos.ts`: `nearestPhoto`; `web/src/lib/shot-planner.ts`: `walkWallShot`.
- `web/src/engine/index.ts`: `walk`, `leaveWalk`, `setWalkCamera`, keys, drag and mouse look (the lock, the
  `walkmouse` event), what the dot reaches, the wall pick, the ceiling.
- `web/src/ui/Walk.tsx`: the stick, the hint, the button between your eyes and the camera behind you, the lamp name under the dot. `web/src/ui/WallSheet.tsx`: the wall sheet.
- `web/e2e/walk.spec.ts`; the signed-in photo part in `web/e2e/room-photos.spec.ts`.
