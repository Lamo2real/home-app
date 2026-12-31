# Layout editor (Plan)

The owner must have full control over the model of the home: create, read, update and delete every
element, by dragging and by typing exact measurements. Nothing in the model is fixed.

## What can be edited

| Element | Create | Update (drag) | Update (exact fields) | Delete |
|---|---|---|---|---|
| Wall | draw with the Wall tool (click start, click end; keeps chaining until Esc / double-click) | move whole wall, drag either end; ends joined when the drag starts move together (passing over another wall's end does not pick it up) | start x/y, end x/y, length, angle, thickness, height | yes (its openings go with it) |
| Door / window (opening) | Door / Window tool: click on a wall (lands in a free spot); "Add a door/window" on a wall | slide along its wall; drag an end handle to change the width | gap to the start corner, gap to the end corner, width, sill (window), head height | yes |
| Room | Room tool: drag a rectangle, or click points and close the shape | move whole room, drag corners, add a corner on an edge midpoint handle | name, type (archetype), floor, Hue room link, each corner x/y, area shown read-only | yes (its furniture and lamps are kept and re-assigned to the room they now stand in, else the nearest room) |
| Furniture | pick from the catalogue, then click to place (default size from the catalogue) | move, rotate handle, side and corner handles stretch it | width, depth, height, turned (degrees), x, y, raised | yes; also duplicate |
| Lamp (fixture) | Lamp tool: pick a kind, click to place (a strip or track: click-drag from start to end) | move; a strip or track: drag either end to make it longer, shorter or turned (the other end stays) | x, y, height above floor, kind, Hue light link; a strip or track also length and rotation | yes (a Hue light stays on the bridge; it is just not placed) |

Also: undo and redo (at least 100 steps), snapping (off, 1, 5, 10 cm; default 5 cm; "off" still keeps
whole centimetres; wall ends snap to other wall ends within 15 cm whatever the grid step; a door or
window snaps its near edge, the number its fields show; drags also stick to walls, corners and other things, see
"Smart snapping"), keyboard (Delete/Backspace, arrows nudge 1 cm, Shift+arrows
10 cm, Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z, Cmd/Ctrl+D duplicate, Esc ends a tool/clears selection),
"Start from an empty plan" and "Restore the sample home" (both confirm first, both undoable). An empty
plan shows where to start (draw walls or a room).

Hue lights are placed automatically only while the layout is still the starting copy, and after
that only for a light the bridge never reported before (a new bulb). A lamp the owner deleted or
unlinked is never brought back by itself; it waits in the Lamp tool's "Your lamps", and only the
owner's own press puts it back (see "Lamps that are not on the plan"). No two lamps are ever placed
on the same spot.

## A home from your Hue rooms

While the plan is still the untouched example home, the Plan says **"This is an example home."**
with **Use my Hue rooms** (with no bridge yet: **Connect my lights**) and **Use a picture of my floor
plan**. With the lights connected, Home says it too, in a slim bar with **Use my Hue rooms** and
**Not now** (put away for this device). An empty plan also offers **Use my Hue rooms**.

It is never offered over a plan the owner made (`isSampleHome` in `lib/rooms-from-hue.ts`: anything
about a wall, room, piece or sample lamp changed or gone, a lamp added by hand, a lamp the app added
since moved or changed, or one taken off, makes it theirs; its name, place, building, window ids and
links to Hue do not count). The press reads the server's plan first: one drawn on another device is
shown and left as it is. If another device saves one while the new home (or its Undo) is on its way,
that change is dropped, not merged, and the app says so.

**Use my Hue rooms** draws one box for each Hue room that has lamps, named and linked as in Hue, in
two rows at most so every room has an outer wall. Each has a window; doors join the rooms so walking
reaches all of them; lamps with no Hue room stand in a room "Other lamps". Held upright, the rows run
down the screen. It is one edit: one Undo takes it back. Home then frames the new home
again (`otherHome`), as after any change that moves or resizes the home a lot.

## Lamps that are not on the plan

Whenever a connected lamp has no place on a drawn plan, Home and the Plan say **"N lamps are not on
your plan"** with **Put them in their rooms** (one undo step) and **Not now**, which puts the note
away for those lamps on this device. A lamp only ever goes into the room that shows its Hue room (`matchRooms`: linked,
else the same name, else the same type; "other" is no type, and a link to a Hue room that is gone counts for nothing). Where the plan has no such
room the lamp stays off the plan, the room is named, and **Show where** picks the lamp so that one tap on the plan places
it. It is never guessed into another room. A lamp in no Hue room goes into the first room that is no bathroom, toilet, hall or closet. With some lamps already placed, Home shows it as a slim bar, so the home
stays in sight. Two devices placing the same lamp give one lamp, not two on one spot.

**A lamp in the wrong room** (`misplaced` and `moveToRoom` in `lib/placement.ts`, `WrongRoomNote` in `ui/LampsNote.tsx`). A lamp
already on the plan is never moved by itself. When the plan has it in another room than Hue, its panel says so, "This lamp
is in the Toilet here, but Hue has it in the Living room.", with **Move it to the Living room** (one undo step) and **It is
right here**, which ends the question for that lamp on this device. Home says it once too, in the slim bar, for all such
lamps together. A table lamp, or a bare bulb nobody chose a shape for, goes onto a desk with no lamp on it, as a table lamp; any other
goes to a free spot. When Hue's room is not on the plan, only a lamp in a bathroom, hall or the like is asked about, with **Show where it is**, which opens the Plan on it.

The **Lamp tool** lists **Your lamps** first, with the first one without a place already picked: tap
the plan where it is. The next is then picked and the tool stays on. **Scan a lamp** under the list finds a lamp
by the code on it (docs/HUE.md "Scan a lamp"); a scanned lamp is placed alone, and the tool goes back to Select.
The lamp shapes come after.

Lamps that were connected and no longer are (disconnected on Philips' side) are said so on Home and
the Plan: **"Your lamps were disconnected."** with **Connect my lights**. A bridge that does not
answer when the app starts offers **Try again** and **Connect my lights again**.

## On the table

A table lamp stands on a piece of furniture and goes where it goes (CONTRACT v1.28, `lib/layout-edit.ts`
`standLamp`). Floor lamps stand on the floor and ceiling lamps hang, so they need no link.

- **Flat tops** (`lib/catalog.ts` `TOPS`): coffee table, TV console, nightstand, dining table, desk, counter,
  kitchen island, cabinet, shelf, bookshelf. The top is the piece's underside plus its height. With one over
  another, the highest counts.
- **Put a table lamp over a top** (add, drag, arrow keys, X and Y, or a lamp changed into a table lamp): it
  stands on that piece, at the height of its top. Off every top it stands on the floor. A lamp read from a
  photo with nothing under it keeps the height that was read. The Plan says "On the coffee table. Move the
  coffee table and the lamp comes too." and, off it, "Now on the floor." A lamp newly put down with no table
  under it says "On the floor." A finger's tap a few pixels beside a top counts as on it. While a table lamp
  is being placed, the Plan says "Tap the table where <name> stands."
- **Dragging**: the lamp covers much of a small table, so a drag that starts on a table lamp standing on a piece
  moves the piece (the lamp comes along), also right after the lamp was placed. A press on the lamp picks it;
  a drag then moves the lamp. A picked piece is drawn with its lamps on top of it. In 3D Arrange a dragged piece
  takes its lamps along, and a dragged table lamp climbs onto the top the pointer is over.
- **A table comes to a lamp**: a piece drawn, or moved, resized or made another kind over a table lamp on the
  floor takes it up, in the same edit. A drag does this where it ends, not on the way.
- **The piece changes, its lamps follow**: moved or turned, they move and turn round with it, into its room;
  resized, raised or made another kind, their height follows and they keep their spot, pulled in where the new
  top no longer reaches. Made a kind with no flat top, they go to the floor.
- **The piece goes** (deleted, or its room photographed again): the lamps stay, on the floor, with their Hue
  lamp. "The coffee table is gone. The lamp is on the floor now."
- **Copies**: duplicating or copying a piece copies its lamps, standing on the copy, with no Hue lamp yet. Cut
  takes only what is picked: an unpicked lamp stays behind on the floor. A copied lamp without its table stands
  on what is under it.
- **Many at once**: a lamp picked together with its table goes with the table and is not moved a second time.
  A locked lamp still rides its table.
- **Panel**: a table lamp says "Stands on: Coffee table" or "Stands on: the floor" ("something not on the
  plan" for one at a height of its own). Typing a height takes it off its table.
- All of it is part of the one edit, so one Undo takes it back. A dragged piece does not snap to its own lamps.
- **Plans from before, or changed elsewhere**: a table lamp with no link within 3 cm of the height of the top
  under it stands on that piece, without moving. A link that no longer fits (the piece gone or moved away) is
  dropped and the lamp stands on what is under it. In a merge of two devices' changes a lamp follows the piece
  from where it was on the side that put the lamp there.

## Units and coordinates

- The stored layout stays in metres (CONTRACT §5): plan x = layout x, plan y = layout z. Heights are
  the layout y.
- Every field in the UI is in **centimetres**, whole numbers, except angles (degrees, one decimal).
  Values round-trip exactly: typing 347 cm stores 3.47 m.
- Dimensions are drawn on the plan: each wall's length, the size of the selected item (a room: each
  edge's length), and while dragging furniture or a lamp, the distance to the nearest wall on each side.
- A typed value that does not fit is **made to fit, never refused**, and the field says what happened
  under the box ("Made it 465 cm so it fits.", "Made it 150 cm, the most it can be here."); Undo takes
  it back. Only text that is no number at all ("long") is refused: "Type a number of centimetres, like 81."
- Lengths can be typed the way people say them: "81", "81 cm", "0.81 m", "810 mm", "4,5 m"; "81.5"
  is rounded to 82 cm, with a note. Every cm field has − and + buttons (48 px, hold to repeat).

## Easy editing

The Plan is made so a first-time owner cannot get it wrong (the owner's words: "make it easy, idiot proof").

- **Doors and windows.** The Door / Window tool shows "Width of the new door" before placing (so an 81 cm
  door can be set first) and a pill "Tap a wall to add a 81 cm door". A new opening goes to the nearest
  free stretch of that wall: it never lands on another opening (narrowed to the widest gap if needed).
  A selected opening has a square handle at each end: drag one to make it wider or narrower (the other
  end stays). Dragging the opening slides it, stopping at its neighbours and the wall ends. Its fields:
  Width, Sill, Head height, "Gap to the start corner", "Gap to the end corner"; a too-wide width keeps
  the near edge and slides back, capped at the free stretch. A wall's sheet has "Add a door" / "Add a window".
- **Walls.** Length has "When the length changes, keep still: Start / Middle / End"; walls joined at the
  moving end follow (a parallel wall stretches, a crossing wall moves with it), so the house stays
  closed. The wall start is marked "S". Dragging a wall carries its joined ends and room corners.
  Angle and the end coordinates are under "Exact position". Drawing walls keeps the phone sheet down;
  **Done** (or Esc) goes back to Select with the last wall chosen, ready to type its length.
- **Rooms.** The Room tool adds walls round the new room only where there are none ("Put walls round
  the new room" checkbox, on by default), names it "Room 1", "Room 2" …, then goes back to Select. A
  rectangular room has Width and Length fields; every side's length on the plan is a button that opens
  a box to type it. Corners are numbered. A tap on an edge's + only says "Drag the + to add a corner there."
- **Furniture.** Size comes first in the sheet (Width, Depth, Height, Turned); "Exact position" holds
  X, Y and Raised. A selected piece has square handles on its sides and corners to stretch it. On a piece
  narrower on screen than two of their press circles, the circles lie wholly outside it (and the turn knob stands
  farther out), so a drag inside a small piece always moves it.
- **Furniture kinds** (`FURNITURE_CATALOG` in `web/src/lib/catalog.ts`, by picker group): Living: sofa,
  armchair, coffee table, TV console, TV, bookshelf. Dining: dining table, chair, bench. Kitchen: counter,
  kitchen island, fridge. Bedroom: bed, nightstand, wardrobe. Office: desk. Bathroom: bathtub, sink,
  toilet, mirror, shower, washing machine. Storage: cabinet, shelf. Decor: rug, plant.
  - **Mirror** hangs at 1.1 m by default (a full-length one on a wall or wardrobe door is the same kind,
    made taller and raised less): a thin dark frame with a reflective pane on its front.
  - **Shower** is a low tray with clear glass on the front and both sides, a line where the doors meet,
    and a riser with a head at the back. The glass casts no shadow.
  - **Cabinet** is low storage (hall cabinet, sideboard, vanity unit): doors under a slightly wider top.
  - **Shelf** is one stone slab, at 1.0 m by default: a wall or key shelf, or a stone top laid on a cabinet.
  - **Washing machine**: a white box with a round dark door and a control strip along the top.
  - A built-in wardrobe is a wardrobe at its real height: it is never stretched to the ceiling, so a
    gap above it stays visible.
- **Picking.** One tap picks the top thing under the finger; tapping the same spot again picks the next
  thing there, and "Also here:" chips list everything under that spot (a table under its lamp). A tap
  never puts the keyboard up or moves focus into a field; on the phone the sheet opens once the finger
  lifts, and the plan moves up so the chosen item stays in view above the sheet (and back when it closes).
  A wall's length label is a tap target for that wall.
- **Tools** show a short word under each icon (Select, Wall, Room, Door, Window, Furniture, Lamp, Undo,
  Redo, Magnet, Show all). After picking a piece or lamp, the sheet steps down and a pill says "Tap the
  plan to place the bed", with **Change** to pick again.
- **The 3D home.** Top bar buttons have words ("Move things", "Inside", "Outside"); the home name opens the lights
  settings. A lamp's sheet says how high the lamp hangs and has **Change where it is**, which opens that
  lamp on the Plan; a swipe down on the sheet closes it; the welcome card steps aside while it is open.
  In Arrange ("Move"), tapping furniture opens a small sheet with its exact sizes and **Open in Plan**.
  With every lamp off, the scene bar shows **All off** as the scene that is on.

## Line lamps (LED strips and track lighting)

The owner's words: "when I click on the end of that line, which is a LED strip, then I should be able to
make it smaller or larger". A selected strip or track has a round handle at each end (the drawing is
`docs/drawings/plan-snap.html`, UI-PLAN-003).

- **Drag one end** and only that end moves: the other end stays where it was, and the length and
  rotation follow the pointer, live. The panel's Length and Rotation (and X, Y when the start moves)
  show the new numbers at once. One drag is one undo step. Shift keeps the line on 45° steps.
- While an end is dragged the length shows on the strip, and its angle near the fixed end when it is
  not 0°, 90°, 180° or 270°. The length stays inside the kind's range (strip 10 cm to 20 m, track 30 cm
  to 8 m): dragging shorter stops at the shortest.
- The end keeps the spot it was grabbed by, so it never jumps under the pointer.
- Each handle is a 6 px dot with a 48 px target round it. On a short strip the targets sit mostly
  outside the line, reaching at most a quarter of the way in, so a drag from the middle still moves the
  whole strip. Under the mouse a soft ring shows round the dot; while dragged the dot fills. The cursor
  never changes.
- Wall ends work the same way: 48 px targets, the same ring, the length on the wall and its angle while
  dragged, and they keep the spot they were grabbed by.
- Typed values stay exact: Length and Rotation take typed numbers as before. A snapped end is stored in
  metres to the micrometre (`r6`), so 1.030776 m stays 1.030776 m with no float noise.

## Smart snapping

Drags snap like draw.io: "it should jump into a point if it's a corner, if it's a wall". The math is
pure and tested in `web/src/lib/snap.ts`; the canvas builds the targets once when a drag starts.

- **What it snaps to.** For a strip end, a whole strip, a lamp or furniture: the inside corners where
  walls meet (and the square corners of a wall end that meets nothing), the nearest point on a wall's
  face (so a strip hugs the wall), room corners that are not buried in a wall, furniture corners and edge
  midpoints, other strip and track ends, lamp centres, and guides: the same x or y as any of those (and,
  for a strip end, as its own fixed end, so it can be dragged straight). A wall end or room corner snaps
  to other wall ends within 15 cm first (so walls join), then to wall ends, wall centre lines and room
  corners, and to guides. A moved thing snaps by its own corners, ends, edge midpoints or centre.
- **What wins.** The reach is in screen pixels (10 px with a mouse, 16 px with a finger), so it works the
  same at every zoom. Inside it a corner beats an end, an end beats an edge, an edge beats a guide; inside
  one kind the nearest wins. An edge also slides to a guide that crosses it nearby. A guide snaps one axis;
  the other goes on the grid. Nothing in reach: the Snap setting (5 cm by default) is used as before;
  a strip end then rounds its length to the step and its angle to 0.1°.
- **What it shows.** While snapped, a small marker sits on the target (a square on a corner, a circle on
  an end, a diamond on a wall face, a cross on a guide), the wall face being hugged is drawn as a thin line,
  and thin dashed guide lines run from the thing it lines up with. They go when the drag ends.
- **Turning it off.** Hold Alt (Option on a Mac) to drag freely: whole centimetres, nothing pulls. The tool
  bar's **Magnet** button holds both choices in one small card (kept on this device): **Jump to walls and
  corners**, on or off, and **Move in steps of** None, 1, 5 or 10 cm. With jumping off, drags use only the
  steps, and wall ends still join within 15 cm.

## The picture look

The Plan looks like a picture of the home seen from above, not a dark drawing: a warm wood floor,
black walls, white windows, real-looking furniture with soft shadows, and the home floating over a
soft, blurry photo. It is still a precise editor: every handle, length, snap guide, lamp, selection
and warning stays and works as before. The drawing sheet is `docs/drawings/plan-picture.html`
(UI-PLAN-002); its tables hold the exact colours and sizes.

- **Behind the home:** a blurry photo of one of the owner's own rooms, if the app already has one
  (room photos first, a corner or doorway shot, then a day window view), shown from its small
  thumbnail. No photo, an expired link, or the demo: a soft out-of-focus room drawn in CSS gradients
  (bright window light at the top right, a pale wall, a warm wood floor, a few blurred shapes). It
  stays still while the plan moves. The home throws a wide soft shadow on it, a little downwards, so
  the plan lifts off it like a board (painted once with the light, below).
- **Floors (lib/plan-floors.ts):** pale natural oak, not honey. Each room shows its floor (wood, tile, carpet, stone) as a texture
  worked out pixel by pixel in code. Wood planks are 14 cm wide, 100 to 230 cm long, each row starting
  at its own offset with no end joint within 15 cm of the next row's, and run one way through the whole
  home (along the longest wall of the biggest wooden room), as one floor laid through open rooms. Each
  board has soft grain streaks and fine fibres inside it (now and then an arch or a small knot), boards
  differ from each other by at most about 5 %, and the seams are a faint bevel, not a drawn line. One
  wood repeat is 4.8 × 3.36 m (24 rows), so the pattern does not show; a plank that crosses its edge is
  painted the same on both sides, so there is no seam. Tiles (30 cm, in a 2.4 m repeat) and limestone
  slabs (60 cm, in a 3.6 m repeat, with soft bands and small pits) each have their own tone, a soft
  mottle, a narrow chamfer and a grout about 25 % darker, at least 2 px wide. Carpet has a pile: each
  tuft a little lighter or darker, with soft shading where it lies. No light is painted into a floor
  (no glints or sweeps). Each texture is made once per floor and zoom step and then reused, so moving
  and zooming stay smooth.
- **Wood** floors then take the photograph the 3D home's floor is made of (the small one, already here from the 3D
  view): planks in bedrooms, herringbone elsewhere. The worked-out planks show until it is here.
- **Walls** are near-black, as thick as they really are (never thinner than 4 px), with square ends.
  **Windows** are a pale glass pane inside the wall, the wall's two faces as hairline frames and a
  mullion across the middle, quieter than the wall. **Doors** are gaps with the door and its swing,
  the very doors of the 3D home (`doorSwings` in `engine/furniture/wall-plan.ts`): each opens to the side where it is
  clear of walls and furniture, a front door wider than 1.3 m has two leaves, and a doorway inside the home wider than
  1.05 m is an open passage with no door. Nothing of this is saved. Names keep off an open door. A
  door in an outside wall also gets a small arrow outside it, and the words "Front door" on a tag like the rooms' names
  beside the arrow (`doorTagOutside` in `ui/plan/labels.ts`), always level, on two lines near the edge of a phone, which leaves a
  little more room on that side. With no room out there it stands on the floor just inside (`placeDoorTag`), clear of lamps,
  furniture, walls and the open door. The room's own name then finds a place clear of the tag.
- **Light (lib/plan-light.ts, ui/plan/lightmap.ts):** one still sun from the top left of the screen.
  Each outside window that faces it throws one broad sunlit patch about 2.6 m along the light (a little
  more or less per window, and a little brighter or dimmer), widening and fading as it goes, with wide
  soft edges: no bars, stripes, glints or streaks. The other outside windows get a soft glow inside. Floors are
  a little darker along the walls and in the corners. All of it is painted once on a canvas and laid on
  the plan as one image, made again only when walls, windows or rooms change: no filter while moving.
- **Furniture:** each piece is a picture of the 3D home's own model and materials seen from straight above, so the
  Plan and the 3D view show the same things. `web/scripts/plan-tops.mjs` makes them (about 50 small files in
  `public/assets/plan`; run it again when a model, a material or a catalogue size changes), and
  `lib/plan-tops.ts` picks the one nearest a piece's shape. A long table has a picture of its own, a counter gets
  its sink and hob where the 3D home puts them, a chair at a desk is the desk's. Until a picture is here, when it
  does not come, or when a piece would have to be stretched by more than a third, its drawing shows instead:
  every kind has its own top-down drawing (a sofa has a back, arms and cushions, a
  plant has leaves in three tones, a bed has shaded pillows and a turned-down duvet, a worktop is
  flecked quartz with a darker front edge and a sink and hob, or a chopping board and a bowl when it is
  too short for both, an island has a fruit bowl, a wardrobe or cabinet shows its door splits and bar
  handles, a bench its seat cushions, a shelf its top and the things on it), drawn at its real size and
  turn. A rug is a woven picture (a soft two-tone check on cream with ragged knot edges and the weave
  over it), inside a woven border with a soft outer edge and tassels at the short ends. Each piece has a tight dark edge where it meets the floor and a soft shadow cast down
  and to the right, longer for taller pieces; a rug only a faint edge. Cushions have a soft roll at
  their edges and a fine weave; plants are three layers of leaves, each its own length, turn and green.
  A bed's headboard and pillows and a desk's screen are on the piece's front (local +z), as the 3D
  view and the importer have them, so a bed with its back to a wall shows its head there. The demo's table has four chairs. A kind
  the app does not know is a tidy rounded block with its name. Names show only on the selected piece.
- **Room names** stand on small light plates, in empty floor
  where the room has some (clear of furniture and rugs, then of the standing furniture), with the
  area under them. Phones show smaller names and no area line, and on phones a name keeps clear of
  the lamp symbol itself rather than its whole glow, so small rooms still have empty floor for it. The
  length of a wall inside the home shows only while that wall is selected or under the mouse, as a
  thin dimension line with a tick at each end and the number on it; the outer lengths of the home
  always show. Lengths say their unit and are exact to the centimetre: "10.4 m", "3.47 m", "81 cm". A wall length that would sit on furniture moves to the other side of its wall.
  **Overlays** (the tool bar, the drawing note, hints, the scale, the compass, the phone's sheet) are
  kept clear: room names find floor outside them, and a wall length that would sit under one hides
  until the wall is in the clear (a selected wall's always shows).
- **Walls** are cut through, as built: a thin dark edge, the plaster, and the masonry inside in a warm grey; where they meet they
  are one (`wallLayers`). At their foot is a close shade, and the sun throws their shadow on the floor. Areas have one decimal.
- **Grid:** hidden while selecting; faint while the Wall or Room tool is on, or the plan is empty.
- **Lamps** keep their symbols and sizes. Only a lamp that is on is warm and glows; one that is off is a plain grey
  symbol, and one with no light linked is grey with a dashed edge. A ceiling light's
  30 cm disc is see-through, so the piece under it still shows. A lamp that stands (by the bed, on the desk, on the floor) is a cloth
  shade seen from above, and its one sign, which says its kind as on Home, is beside it on a short stem, on clear floor where there is some (`signsBeside`). Selection, handles and lengths get a dark edge or a light
  halo for the same reason.
- **Cheaper, not different:** on phones with fewer than four cores there are no furniture shadows, the light image
  is smaller, and so are the textures. With reduced motion nothing fades. The cursor is the same arrow.

## Where it lives

- A **Plan** tab (route `/plan`) in the sidebar and phone tab bar, between Rooms and Scenes.
- Desktop: plan canvas on the left, inspector on the right; tool bar on top.
- Phone: plan canvas full screen, tool bar at the top, inspector as a bottom sheet. On a phone at least 780 px high the closed
  sheet shows a key for each room (its name and size; a tap picks the room), and the home stands above it, clear of the compass. It stays there when a
  tool or a picked piece takes the keys away. What the tool does next stands just under the home, not over its top wall. One finger drags
  the selected item or pans empty space; two fingers pinch-zoom and pan.
- The 3D home shows the same layout. Its Arrange mode drags lamps and furniture (floor plane, keeps
  height; a wall light lands on the nearest wall face, facing into the room, as in the Plan) and tapping a piece of furniture in Arrange opens a sheet with its exact sizes and **Open in Plan**.

## Saving

Every edit goes through the store as one operation, is added to the undo history and is saved with
the existing debounced, conflict-merging `PUT /api/layout`. Any edit sets `placeholder: false`.

Nobody loses their own plan (`state/store.ts`, `lib/unsent.ts`):

- The saved plan is read with or without Hue connected. The sample home shows only when the API says 404
  `no_layout`, and nothing is saved before the API's copy was read.
- A save that does not get through (no connection, no answer, a 5xx) is tried again after 5 s, 10 s, 20 s … up to a
  minute, and at once when the internet is back or the app is opened again. One message says so and stands until it is
  saved. The edit and its undo stay on screen, and the Plan keeps a small sign, "Not saved yet", also offline and after
  the message was dismissed.
- Until the API has it, the plan is also kept on the device, in `localStorage` under the account's own key
  (`lumen.unsent.<account>`; a second window with changes of its own takes a key of its own), also while an earlier
  save is still on its way. The next start puts those changes on top of the API's copy, as one step that can be
  undone. If the browser will not take the newest copy, no older one is left in its place (with no
  internet the older one stays until there is internet again, for nothing newer can have been saved). Signing out tries to save
  once more, the newest edit too, and then forgets it; so does somebody else signing in.
- Leaving the app sends a waiting edit at once. The save goes on after the page is closed (`keepalive`), if the plan is under
  60 kB; a larger one is kept on the device and sent at the next start.
- A clear no (a 4xx about the plan itself, in the API's own error shape) is not asked again; the next edit is. A 401,
  or a page from something in between (a gateway, a Wi-Fi sign-in), is tried again.
- Another device saved first: this device's changes go on top of its copy and are sent again, up to five times in a
  row, then after a pause. Edits are never dropped for it. A save that got through without its answer, and was then
  changed on the other device, is recognised by what only it had (a new wall, room, piece or lamp), so nothing is doubled.
  Only when the rest of what that save changed is there too, it was not sent with no internet, and the server's version
  moved at least twice: two devices can draw the same wall, and in doubt this device's changes are applied again.

## Validation

The editor never draws a wall longer than 50 m. The plan shows a warning (not a blocker) for: a room whose outline crosses itself, an opening that
does not fit on its wall, furniture or a lamp outside every room. The API rejects (400) only what
cannot be drawn: non-finite numbers, sizes ≤ 0 or > 50 m, coordinates beyond ±200 m (an opening's offset
along its wall: up to the longest wall two such ends allow, about 566 m), rooms with fewer
than 3 corners, more than 500 walls / 200 rooms / 1000 furniture / 500 fixtures, duplicate ids.

## Many at once

Like draw.io, more than one thing can be picked and changed together (`lib/multi.ts`, docs drawing
`drawings/plan-many.html`, UI-PLAN-004).

- **Picking.** A mouse drag that starts on the floor (open space or a room that is not picked) draws a
  dashed box; everything wholly inside it is picked, rooms included. Shift or Cmd click adds a thing or
  takes it away; Shift with a box adds to what is picked. **Many** in the tool bar (on a computer), or
  **Pick more** in the panel once one thing is picked (on a phone, where the bar has no room), turns
  taps into "add or take away" and lets a finger draw the box; on a phone the sheet goes down while
  picking, and its bar says how many are picked. Letting go of everything turns it off again. Cmd+A picks everything; **Pick all like this** on one thing picks
  every one of its kind (all chairs, all ceiling lamps, all walls). Esc lets go.
- **What can be done.** Drag any picked thing to move them all (one undo step); arrow keys nudge them all
  (1 cm, Shift 10 cm). The panel lists them as chips (tap one to pick just that), and offers **Line these
  up** (left, centre, right, top, middle, bottom edges, against the box round them all) and **Space these
  evenly** (across or up and down; three or more; the first and last stay put, the gaps come out equal).
  Copy, Duplicate and Delete all work on the lot, and so do Cmd+C, Cmd+X, Cmd+V and Delete.
- **Pasting.** A paste lands 30 cm to the right and down, and each further paste 30 cm more, so copies
  never sit on top of each other; the first paste after a cut lands where the things were. Pasted rooms
  get "(copy)" on their name and no Hue room; pasted lamps have no Hue light yet; doors and windows go
  with their wall. Nothing is added when it would pass the layout's limits.
- **Order.** Walls and doors are kept by number, so a delete of many takes doors and windows first,
  then walls, highest number first, then the rest; a door whose wall is picked too goes with the wall.

## The bar, the menu and the keys

Next to whatever is picked floats a small bar (`ui/plan/SelectionBar.tsx`; the lists and its place are
`lib/plan-actions.ts`; drawing `drawings/plan-bar.html`, UI-PLAN-005). Every button has an icon and a
word and is at least 48 px.

- **The bar.** One thing: **Turn** (a quarter to the right; furniture, strips and tracks), **Copy** (a
  copy beside it; not for doors and windows), **Delete**, **More**. Many: **Line up**, **Copy**,
  **Delete**, **More**. It sits above the selection, or under it when the tool bar is in the way, and
  stays inside the plan. It hides while something is dragged or drawn, and when no spot near the
  selection is free. On a phone the open sheet has its own buttons, so the bar shows when the sheet is down.
- **The menu.** More, or a right-click on a thing or on the floor, opens one menu. On a thing: Turn a
  quarter, Make a copy, Copy to paste later, Cut to paste later, Paste, Pick all like this, Pick more,
  Delete, Keys. On many: Line these up (six edges), Space these evenly (across, up and down; three or
  more), then the same copy, paste and delete. On the floor: Paste, Pick everything, Show the whole
  plan, Keys. Each row shows its key. Arrow keys move through it, Esc or a tap outside closes it.
- **The keys sheet.** `?` (or More → Keys, or "All the keys" in the panel) lists every key in plain
  sentences: picking, changing, moving around. R turns what is picked a quarter.
- **A room's name on the plan.** Double-click a room's floor, or pick the room and tap **Name** on the
  bar (More → Change the name), and a box opens right there with the name ready to type; Enter or Done
  keeps it, Esc leaves it. One undo step.

## First-use tips

Each tool says what a tap does while it is on (the line under the tool bar). On top of that, the first
time something new shows, one sentence says what to do with it, with **Got it** (`lib/first-hints.ts`):
the plan itself ("Click a thing to pick it…", or "Tap…" on a phone), the bar next to a picked thing,
and many picked. One shows at a time, the newest first.

The tip stands in the panel, never on the plan, so it lies on no room name or door tag: at the top of
the side panel or the open sheet, and in the head of a phone's sheet while it is down (on a phone on its
side it takes the title's place; on the smallest upright phone the title's and More's, and the grab still
opens the sheet). It names only what is on screen: the buttons the bar has for that very thing, and where
no bar shows, the panel ("All you can do with it is right here"). A plan nobody moved takes the room back
when the sheet gets lower. A tip counts as seen once the owner does what it
says (picking a thing passes the first, using the bar passes the second) or taps Got it, and it is kept
as seen on this device (`lumen.plan.hints`). Nothing shows while a tool is on, something is being drawn,
or the plan is empty (the empty plan has its own card). Browser tests start with every tip seen.

## Layers, lock and groups

`lib/arrange.ts`, CONTRACT v1.19.

- **Lock one thing.** Pick it and tap **Lock** in the panel (or More → Lock it, or the L key). A small
  padlock shows on the plan. A locked thing can still be picked and copied, but it has no handles, a drag
  on it moves the plan instead, the arrows and Delete do nothing (with the error sound), and its fields
  in the panel are greyed out under "Locked, so it cannot be moved, changed or deleted." The bar shows
  only **Unlock** and More. A door or window locks with its wall. Many picked: Lock them / Unlock them,
  and Line up, Space evenly and Delete leave the locked ones where they are.
- **Groups.** Pick two or more pieces of furniture or lamps and tap **Group** (⌘G). From then on a tap on
  any of them picks the whole group, and a drag moves it all. **Ungroup** (⇧⌘G) takes the group apart.
  In the panel's "N things picked" a chip still picks just one. Groups are kept in the layout
  (`group` on furniture and lamps); a group of one is no group.
- **To the front, to the back.** Furniture is drawn in list order and so are lamps: **Front** draws the
  picked ones over the rest of their kind, **Back** under. Rugs stay under all furniture, and lamps over
  furniture.
- **Show and lock** (the panel with nothing picked): one row each for Rooms, Walls, Doors and windows,
  Furniture and Lamps, with an eye to hide or show it and a padlock to lock the whole kind. Hidden kinds
  are not drawn; a locked kind is drawn but a tap goes through it to what is under it, and Pick
  everything leaves it out. This is a choice on this device (`lumen.plan.layers`), not part of the home.

## Draw.io and beyond: the gap table (audit 2026-12-18)

The owner asked for "every feature that Draw.io has ... and even more", and "stupid user friendly ...
even an 8-year-old should be able to use it". This table maps draw.io's drawing and editing features
against the Plan as it stood on 2026-12-18 (after PR #58), and says which PR closes each gap. **Have**
= already there, **Part** = partly there, **Gap** = missing. "Plan PR" names the step in the build
order below; the table is updated as each one ships.

| Area | draw.io feature | Plan today | Status | Plan PR |
|---|---|---|---|---|
| Selection | Click to select | one tap picks the top thing; a second tap picks the next one down; "Also here" chips | Have | — |
| Selection | Marquee (drag a box on empty space) | a mouse drag on the floor draws a box; with Many or Pick more on, a finger drag does | Have | 1 |
| Selection | Shift / Cmd click to add or remove | Shift or Cmd click; on a phone, Pick more and tap | Have | 1 |
| Selection | Select all (Cmd+A), select similar (same kind) | Cmd+A; "Pick all like this" | Have | 1 |
| Editing | Move by drag, arrow keys nudge (1 cm, Shift 10 cm) | every element, one or many | Have | 1 |
| Editing | Resize handles | furniture sides and corners, door/window ends, strip ends, wall ends, room corners | Have | — |
| Editing | Rotate handle | furniture by handle; Turn (and R) a quarter for furniture and strips; lamps and walls by typed degrees | Part | 6 |
| Editing | Duplicate (Cmd+D) | anything but doors and windows, one or many | Have | 1 |
| Editing | Copy, cut, paste (Cmd+C/X/V), paste in place | Cmd+C/X/V; a paste after a cut lands in place | Have | 1 |
| Editing | Delete | one or many | Have | 1 |
| Editing | Multi-level undo / redo, history | 200 steps, one drag = one step | Have | — |
| Arranging | Align left / centre / right / top / middle / bottom | "Line these up" | Have | 1 |
| Arranging | Distribute horizontally / vertically | "Space these evenly" | Have | 1 |
| Arranging | Group / ungroup | furniture and lamps; a tap picks the group, a drag moves it (⌘G, ⇧⌘G) | Have | 3 |
| Arranging | Lock | any one thing, or many (L); a padlock on the plan; no handles, no moving, no delete | Have | 3 |
| Arranging | Z-order (to front / back) | To the front / To the back within furniture and within lamps; kinds stay in order (rugs, furniture, lamps) | Have | 3 |
| Arranging | Layers with show / hide / lock | "Show and lock" in the panel: rooms, walls, doors and windows, furniture, lamps; kept on this device | Have | 3 |
| Walls | Connectors that stay joined when one end moves | wall ends joined at a point move together; a dragged wall carries its joints | Have | — |
| Walls | Corner and T joins | corners join by end snapping (15 cm); a T is drawn but a wall end on the middle of another wall is not kept on it | Part | 4 |
| Walls | Split a wall, merge two walls in a line | none | Gap | 4 |
| In-place | Edit labels in place | wall lengths and room sides are buttons with a box to type; a room's name: double-click its floor, or Name on the bar | Have | 2 |
| Canvas | Grid, snap to grid | Snap off / 1 / 5 / 10 cm; grid shown while drawing | Have | — |
| Canvas | Zoom, pan, fit (Show all) | wheel, pinch, trackpad, Show all | Have | — |
| Canvas | Rulers | the scale bar only | Gap | 4 |
| Canvas | Minimap (outline) | none | Gap | 4 |
| Adding | Shape library with search | furniture picker grouped by room, no search; lamp picker by group | Part | 5 |
| Adding | Drag from the library onto the canvas | pick, then tap the plan | Part | 5 |
| Adding | Arrays (repeat N) | none | Gap | 5 |
| Adding | Mirror / flip | none | Gap | 5 |
| Adding | Format painter (copy style) | none | Gap | 5 (copy size and look) |
| Help | Keyboard shortcuts and a cheat sheet | the Keys sheet (`?`, or More → Keys, or "All the keys" in the panel) | Have | 2 |
| Help | Right-click context menu | right-click on a thing or the floor; the bar's More opens the same menu | Have | 2 |
| 3D | Edit in 3D | Arrange drags lamps and furniture on the floor only | Part | 6 (select, move, turn, raise, place on a wall or ceiling) |
| Beyond | Draw a room by tapping corners, closes itself | Room tool: tap corners, tap the first again, or drag a box | Have | — |
| Beyond | Walls into a room automatically | rooms put walls round themselves; not the other way | Gap | 4 |
| Beyond | Measuring tape | none | Gap | 4 |
| Beyond | Doors and windows slide along walls, snap to centre | they slide and stop at neighbours; no centre snap | Part | 4 |
| Beyond | Smart lamp spots: room centre, along a wall, evenly spaced | none | Gap | 5 |
| Beyond | One-tap "line these up" and "space these evenly" | in the panel for many | Have | 1 |
| Beyond | Room templates | "Restore the sample home" only | Gap | 5 |
| Beyond | Clear hints for overlaps and wall gaps | warnings for crossing outlines, openings that don't fit, things outside rooms | Part | 4 (wall gaps, overlaps) |
| Simple | Icon + word on every tool | yes | Have | — |
| Simple | A floating bar next to the selection with 4–5 actions and More | Turn, Copy, Delete, More (many: Line up, Copy, Delete, More) | Have | 2 |
| Simple | First-use hint per tool | each tool's line while it is on, and first-use tips for picking, the bar and many | Have | 2 |
| Simple | Big visible Undo; everything undoable | Undo in the tool bar; every edit undoable | Have | 2 (bigger on phones) |
| Simple | Touch-first, 48 px targets, one arrow cursor | yes | Have | — |

**Build order (small PRs from main, each merged green, deployed and checked live on `?demo=1`):**
1. Many at once: marquee, Shift/Cmd click, select all and similar; move, nudge, delete, duplicate,
   copy, cut and paste many; "Line these up" and "Space these evenly".
2. The floating bar next to the selection, right-click menu, shortcut sheet (`?`), first-use tips,
   room names typed on the plan. (Lamps turn with Turn and R; a lamp rotate handle moves to step 6.)
3. Layers (show, hide, lock), lock one thing, group and ungroup, to front / to back — shipped.
4. Walls: split, merge, T joins that stay, walls into a room, wall gap and overlap hints, doors and
   windows snap to a wall's centre, measuring tape, rulers, minimap.
5. The library: search, drag onto the plan, room templates, repeat N, mirror, copy the look, smart lamp spots.
6. 3D: tap to pick, a simple gizmo to move, turn and raise, lamps placed on a wall or the ceiling.

## Nothing overlaps

Nothing stands inside a wall or inside another thing, and nothing is carried out of the home. The rules are in `web/src/lib/clash.ts` (what meets) and `web/src/lib/fit.ts` (what a change may do); the one place they are enforced is `store.editLayout` and `endLayoutGesture`.

**What counts.** Every piece and lamp is a few solid boxes, as it is drawn. A wall is solid along its whole length, its doors and windows too. Meeting by 1 cm or less is touching, which is fine: flush against a wall or a neighbour (half the height for what is only a centimetre tall, a rug or a recessed light). A kitchen counter's cupboards count only where they are drawn, so a lamp may hang in front of a window over it.

**What is allowed, because nothing is inside anything:** a lamp on a table top; a chair or desk chair tucked under a table or desk (they are a top on legs); anything on a rug (two rugs may not lie in each other); a wall light on a wall's face; a strip of tape along anything but through no wall.

**A dining table's own chairs** (the ones it has while the plan has none at it) are drawn only where there is room: a table goes flush to a wall, and the chairs on that side are left out. They never stop a move and are never inside anything.

**While you hold it** the thing is painted red over its real shape, on the Plan and in the 3D view, with the reason beside it. The red preview under a tool says the same before anything is placed.

**Let go** somewhere it may not be, and it moves to the nearest clear spot within 40 cm (flush against what it was in), in the same room. With none that close, the change is not made: it goes back, a red note says what is in the way and the error sound plays. A copy or paste looks up to 3 m for a clear spot inside the home. A shelf, TV, mirror or other raised piece with its back to a wall slides along that wall and never comes off it; a new shelf, TV or mirror put over something lower goes above it. A lamp on a table stays on its table. An arrow key never moves a thing anywhere but where it points. A wall moved into a piece slides it along by just as much, with whatever that then meets; if that can't be, to the nearest clear spot in its room, at most 40 cm further than the wall came (dragged, typed, or measured from inside); if one has no room or is locked, the wall stays. A wall drawn right past a piece does the same, so nothing is left outside the home or in the room next door. Wall lights, strips and what hangs on the wall go with it. A newly drawn or pasted wall moves nothing: it is refused, or pasted beside. While something is held, the only keys are R (turn) and Esc.

**A plan that already overlaps** (drawn before this rule, or from another device) still opens and can be edited. Those things are red, "To check" lists them, and **Move them out** moves them to the nearest clear spots as one undo step, leaving what is locked where it is. Nothing moves until it is pressed. A change may slide or shrink an old overlap, never make it deeper or push the thing into another wall.

**Put there by the app.** Lamps placed for Hue rooms take a clear spot. Furniture read from room photos is moved up to 60 cm to a clear spot, else left out and counted.

## Make it neat

One key in the Plan's bar, on computer and phone: **Make it neat**. It tidies what was drawn by hand (near corners
joined, near-straight walls made straight, things lined up; the rules are `web/src/lib/neat.ts`), as one undo step.

A small plate then says what was done with real numbers, for example "4 corners joined, 2 walls made straight.
Nothing moved more than 6 cm." It has **Keep it** and **Put it back**. Put it back shows only while the drawing has not
changed since. A plan with nothing to do says "Your plan is already neat."

To hold the drawing against the real rooms, the same plate has a key to one room's photos ("Check Kitchen with
photos", docs/ROOM-PHOTOS.md): the first room with no photos seen on this device.

