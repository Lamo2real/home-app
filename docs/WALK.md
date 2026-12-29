# Walk inside a room

Walk about in your own home, the way you would in a game, and see how the lamps light it. You see yourself from behind;
one key or button shows it through your own eyes instead. Code comments cite this file as `docs/WALK.md`.

**Drawing:** `docs/drawings/walk.html` (UI-WK-001: sheet 1 the computer and phone layouts, centre dot, lamp name card, hint, help button, top bar chips and phone stick, `walk.png`; sheet 2 mouse look: the mouse locked to the view, and the edge bands where it can't be; the wall sheet; sheet 3 seen from behind: the camera on its arm from the side and from above, where it goes with less room, its button, the figure; sheet 4 like in a game: walls that open, what to press, the line round a lamp, the small map, Walk settings) and the motion film `docs/drawings/walk-motion.html` (your own eyes only).

## Getting in

| How | Where you stand |
|---|---|
| Double-click (computer) or double-tap (phone) a room in the 3D view. On Home the first tap already opens that room's own view; a second one within 0.4 s walks in | Where you tapped first, facing into the room |
| The **Walk in** button, once a room is chosen (at the top of the view) | The middle of the room, facing its longest side |

A spot that is inside a piece of furniture, a wall or outside the room is moved to the nearest free spot in
that room. When it is the middle that can't be stood on, as in an L-shaped room, you start wholly in the room and not in
one of its doorways. Seen from behind, you also face a way that leaves the camera room behind you.
Where walls open for the camera and nothing was tapped, you start where the first picture of the room is the best one (`firstView` in
`lib/walk-walls.ts`): the camera in the room with you and not out behind an opened wall, looking along the room, with its furniture and
a window before you. Walking is not offered
while arranging (Move), and not on a home with no walls.

## Which room is yours

One rule for everything that is about "your room" (the name in the top bar, whose scenes they are, which lamps you can switch,
the map's words): **the room you stand in; but in a doorway, the room you look into.** Turn round in the doorway and it is the
other one. It is the same with your own eyes. (`roomOfWalk` in `web/src/lib/walk-walls.ts`. What you hear underfoot is always
the floor you stand on.)

## On a phone

Held upright (to 479 px wide) the room has the screen. On top is one row: the room's name with a small map of the home at its end (the room you are in is blue, you are an arrow that points where you look, and two small arrows say that a press opens the large one), the time of day, **Leave**. The last
two have their picture over their word, and the weather is only in the menu, so the room's name is never cut short. At the
bottom is one row: **Scenes**, folded into a button that says which room they are for and which one is on, and **More**. The
shelf of scenes opens over that button, smaller than on Home, and shuts with it again or as you leave. Behind **More**: your
own eyes or from behind, how to walk, and the walk's settings. Whether the lamps are connected shows on top only when one did
not answer. By your left thumb is the stick, made like the keys: a cream plate with a sunk warm-grey well, a raised cap with the slider's bevel and four dark arrows (after dark the plate is dark and the arrows light), with "Push to walk" over it until it has been pushed once (`lumen.walkStick`, on
this device); by your right thumb, while there is a lamp to switch, **Turn off** or **Turn on**. All are at least 48 px.
On its side a phone has the layout of a computer, with the stick; there, and in any window to 1040 px wide, the keys on top have
their picture over their word too, so all four stand in one row.

## Moving

| | Computer | Phone and tablet |
|---|---|---|
| Look around | Just move the mouse, no button held: it is locked to the view and the arrow stands still in the middle, so you can turn round and round (docs/SOUNDS-AND-CURSOR.md). Where the browser won't lock it, move it over the view and keep it near an edge to keep turning | Drag anywhere on the view, with the other thumb on the stick if you like |
| Walk | W A S D, or the up and down arrows | The round stick bottom-left |
| Turn without the mouse | The left and right arrows, or Q and E (E switches a lamp instead while one has a line round it) | Drag |
| Walk faster | Hold Shift | Push the stick all the way |
| Your own eyes, or yourself from behind | V, or **More**, then **My eyes** | **More**, then **My eyes** |
| Turn a lamp on or off | Walk up to it, or put it under the dot in the middle, and press E or Enter; or click it ("Lamps") | Tap the lamp, or walk up to it and press the round lamp button by your thumb |
| Fix a wall | Put it under the dot and click | Tap it |
| Free the mouse | Esc (a click on the view locks it again) | |
| Show or hide the small map | M, or **More** | **More** |
| Leave | Esc with the mouse free (so Esc twice), or **Leave** | **Leave** |

A game controller does all of it too ("A game controller").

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
  a lamp or open a wall). While locked, the arrow stands in the middle of the view (drawn by Lumen, for the browser hides its own), and every move turns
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
- The scene bar stays, so you can try every scene from where you stand. On a computer or a tablet it is one low row while you
  walk, a small picture beside each name: it lies on the floor in front of you, not across your legs. In a room no Hue room is linked to, it
  stays too, with a short note that its scenes change the whole home.
- **The line about scenes** (a room no Hue room is linked to) never lies on a control. From 480 wide it stands between
  the stick (or the small map) and the lamp's key; on a phone held upright, or in a window that narrow, the stick, the
  lamp's key and the small map stand over it, and the lamp's name is placed again when they move. In a window up to 600
  high it waits while the walking tip is up (`walk-play.css`, `web/e2e/small-screens.spec.ts`).
  A lamp's name beside its lamp never goes up onto the top row of keys. In the lowest window (568 × 320) the scene
  keys are a little narrower, so that All off shows whole without a scroll.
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

**The camera** is on an arm behind you. What follows is the arm itself; as you start, walls and furniture do not stop it but
open for it ("Walls open for the camera"), and only the last two points and the lens are then left of what is in its way.

- With nothing in the way it is 2.2 m behind your eyes, and where walls open for it 3.4 m on a wide screen and 2.65 m on a phone
  held upright (`THIRD.arm`, `THIRD.back`), so you are in the picture from head to foot, about two fifths as tall as it is. It looks past your right shoulder (0.25 m beside you on a phone
  held upright, up to 0.4 m on a wide screen; about 0.5 m where walls open, so you stand a third of the way in and the room is
  beside you), so the dot in the middle is never on your own head. On a phone held upright it is your left shoulder: you
  stand on the right, clear of the stick, and there it changes over only when it has to. With a wall on that
  side it looks past the left one. Where walls open, on a wide screen, it takes the shoulder on the side the room is on (`outlook` in
  `lib/walk-walls.ts`: how far you can look past you to the left and to the right): you stand by the near wall, and the sofa and the TV are
  beside you, not behind your back. Walking up to a door it moves in behind you before the frame is beside you.
- Where your room runs on into the next one it goes 0.15 m further beside you on a wide screen (`THIRD.wider`), and well inside your own room another
  0.08 m (`THIRD.aside`, on a phone too): you stand in the outer third of the picture, and the lamps, the armchair and the windows beside you are clear. Not where it would stand within 0.3 m of the room's edge (`withYou` in `lib/walk-walls.ts`).
- In a room that runs on into the next one, away from its doors, it is also turned 0.075 radians away from you on a wide screen
  (`THIRD.away`): you stand in the outer third of the picture and hide little of what is ahead. It goes there and back softly.
  Not where the picture's outer edge would look along a side wall (`alongWall` in `lib/walk-walls.ts`): its doors and frames stand there end on and show nothing. There it is
  turned the other way (`THIRD.along`), so the doors are out of the picture and the sofa, the TV, the plant and a whole picture on the far side are in it.
- **A small room** (its own walls all round, 6.5 m² and less wholly, from 8.5 m² not at all) has a picture of its own (`THIRD.snug`):
  the camera draws back through the open wall (2.6 m on a wide screen, 2.7 m on a phone, so no wall's head crosses the top) and on a wide screen its lens is narrower, so tiles and a
  mirror at the side keep their shape, and you, the bath and the mirror are in one picture. It looks from about as high as elsewhere (`up`),
  so his head only touches the window's lower edge, the mirror has all of it with clear glass over it (the mirror is 0.8 m high and hangs 0.32 m over the basin), and the window is clear of the buttons; on a phone, too narrow for you, the bath and the mirror, it is turned towards you and the mirror is left out whole, not cut in half; it is turned a little away from you, towards the mirror, and on a wide screen tipped down enough that your shoes stand clear of the scenes. From further back a wide screen shows the
  plaster beside the open wall, not more of the room (tried, and three judges liked it less). A doorway is the same: 2.85 m, and a lens 9° narrower, looking from 0.16 m lower and 0.62 m beside him, turned in so that the room is in the middle and hardly any of the wall round it shows, and tipped down so that his shoes and their shade stand clear of the scenes; on a phone 2.6 m, a wider lens (76°) and 0.32 m lower (`up`), so the head of the wall that has gone stays behind the buttons on top (`THIRD.doorway`). What would show past the ends of the room's side
  walls (the hall, a door's frame) is behind plain plaster in line with the open wall (`WING` in `web/src/engine/walk-open.ts`), as if you looked
  in through a wide opening. It is there only while the camera looks in through one wall of a small room. It changes softly as you walk in.
- You start looking 8° down, and the camera is tipped down 8° more, 11° on a phone, so its middle is the room above the stick and not the floor behind it (`THIRD.dip`; on a wide screen, away from doors, it also looks from 0.14 m lower, `THIRD.lower`, so less bare floor is before you and no open wall's head juts in at the top; a little more in a doorway and when it is close to you, so your shoes stand clear of the scenes): the room and you fill the picture, not the
  ceiling, and your feet stand clear of the scenes. Looking up, or far down, takes that back (`tip`).
- The lens is 56° up and down on a wide screen, so tiles at the picture's edges keep their shape, and 76° on a phone held upright (`THIRD.narrow`, tipped down 2° less: with 3° more half of the picture was empty floor, and the bench under the TV was cut off): that is
  still only 42° side to side, and with less you stood before the window and the armchair. It opens
  to 70° as the camera comes near, so a tight corner still shows the room.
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
- In a small room, or with your back to a wall, there is no room for it when walls stop it: it comes in to your own eyes.
  Nearer than 0.34 m you are not drawn, and you are again from 0.42 m.

**Aiming.** The dot acts on what is ahead of *you*, not on what the camera sees first. Your own figure is never in the
way of a tap, and neither is anything between the camera and you. Only the side of a wall that you are on can be measured.
When you change eyes, what is under the dot stays under it, so a lamp you were about to click is still the one. How far the camera turns away from you is chosen once, for the way you looked then, and after three seconds at most the place is let go of: so the camera always comes to rest.

**Room, views and light.** The room you are in is the one the figure stands in, wherever the camera is. The figure's
shadow falls where the sun falls: it is drawn again only while you stand in the sun, and at rest nothing is drawn at all.

## Walls open for the camera

With walls that stop it, the camera has 1.5 m behind you in only half of all places, and in one of ten you are not in
the picture at all. So they open: from 97 of 100 places in the demo home, looking any way, the camera is at least 1.8 m
away and you see yourself (`web/test/walk-walls.test.ts` asks 1,500 places; in the rest your back is against an outer
wall). The numbers are `OPEN` in `web/src/lib/walk-walls.ts`.

- **Inner walls** never stop the camera. **An outer wall** lets it 1 m out and no further, and only where there is a
  wall: never into the house next door. The ceiling and the floor stop it as before.
- **A whole stretch goes,** from corner to corner, not a hole: when it hides you, or when the camera has passed it and
  you are more than 0.5 m into your room, or stand still for a third of a second. Its door, window glass, skirting and
  what hangs on it go along. Where one wall is shared by two stretches it is cut straight at the corner.
- **Also the walls of the rest of your space.** A wall of your room round its corner (the hall's other arm), or of a room yours runs on into without a wall
  (`one` in `openPlan`), opens too when the camera is behind it and it stands in the front of the picture. A test asks a grid of places over the whole home, 12 ways each:
  no wall of another room fills half the picture before you.
- **A beam stays** where the wall between two rooms was: its uppermost 0.07 m, across the ceiling (`BEAM` in
  `web/src/engine/walk-open.ts`). Each room has its own light; without the beam their two ceilings would meet in a bare line.
  Not when the camera itself stands in a next room that is no brighter: then your room's light runs on along the ceiling over it
  (`ltOver`), and the beams and the other rooms' mouldings are not drawn (`trimOf` in `build.ts`): over you is one whole ceiling.
- **The clear shoulder.** Of the places beside you the camera leaves those from where a wall that stays would fill the front
  of the picture: the hall's wall next to the open bathroom, or a side wall seen end on. It moves over to your other shoulder,
  or comes in softly to 1.85 m until that wall is out of the picture. It keeps its shoulder as you turn.
- **The picture holds your room.** From out behind an open wall it would also show what is past that wall's ends: the end of
  your side wall, its back, the floor next door. That counts as a wall in front of the camera does (`BEYOND`), so in a small room
  it comes in, softly, until it is out of the picture, or to 1.85 m. In a doorway it counts less, and not at all in a room
  that runs on into the next one without a wall.
- **In a doorway** the wall round the door goes too, from corner to corner, at once: from 0.75 m before a door you look through
  until 0.45 m behind it (`lookThrough` in `web/src/lib/walk-walls.ts`). You stand in the room you go into and that room fills
  the picture, not a frame with your back in it. The camera is turned in past you (`THIRD.doorway`),
  over the shoulder where the walls that stay fill least of the
  picture. It goes there and back softly as you walk. Looking along the wall, or at the wall beside the door, nothing opens.
- **A door that stands open** against its wall goes, whole, when it would fill more than a fifth of the picture, and is back
  when it would fill less than 14 % (`LEAF` in `web/src/engine/walk-open.ts`). One that stands nearer to the camera than you do is a blank slab at the
  side of the picture, end on: 1.2 % and 0.8 % there (`NEAR_LEAF`). One that the side of the picture cuts, so that less than half of it is seen, goes too (`CUT_LEAF`): a white strip at the edge shows nothing.
- **A little higher.** It looks from 0.08 m over your eyes, and from up to 0.28 m over them within half a metre of a door, so
  you see the way through over your own head; never up into the ceiling. Walking across the picture it leads you by a tenth
  of a second. With walls that stop it, it does neither.
- **Furniture and lamps** go when they stand nearer to the camera than you do and within 1.9 m of the way to you (a lamp, a
  plant or a chair in the front of the picture; a standing lamp also beside you, up to 0.25 m past you: its shade is large), when they are between the camera and you, when the camera is about to be in them, or when
  they stand against a wall that has gone and you would see their backs. A lamp's light and its pool on the floor stay.
- It goes in 0.16 s, evenly, without grain, and comes back half a second after it was last in the way, so it never
  flickers; at once when the camera is well clear of it, with you both on one side. So the wall you turn to look at is
  there. The camera looks a moment ahead: what it is about to go through is gone by then, and only your own side of it.
- **Light and shadow stay.** What has gone still keeps the sun out and still throws its shadow, so no light comes in
  through an open wall. Furniture that has gone takes its shadow and the dark at its foot with it: a shadow of nothing looks wrong.
- What is open can't be tapped or be under the dot. With your own eyes, and on Home, nothing is open.
- **Walls open for you**, in Walk settings, turns it off (`lumen.walkWalls`: `open` or `solid`, on this device): walls
  then stop the camera, as "Seen from behind" says.

## The figure

**A person** of 1.75 m in a sweater, jeans and shoes, and nobody in particular. He comes from a file of the app's own
(`web/public/assets/person/`: 1.1 MB, 0.8 MB with smaller pictures for phones, about 50,000 triangles). All of him is
free of rights (CC0; `CREDITS.txt` there says who made what). The file is plain glTF packed with gzip, which every
browser unpacks by itself: the site's security header allows no WebAssembly, and he needs none. It is fetched while Home
is at rest, or as you walk in, never before the first view, and is not kept by the service worker.
`web/scripts/person.mjs` makes it, `person-folds.mjs` puts the folds in his clothes and `person-face.mjs` does his face, his hair and the creases at elbow and knee.

- **He walks by your steps, not by a recording** (`web/src/lib/gait.ts`, on his own legs). A foot that is down stays
  where it is to within a centimetre, at every speed, round bends and turning on the spot. So it does when he sets off
  (the foot with less weight goes first) and when he stops: then each foot steps to its place beside the other, one after
  the other, within about half a second. With his feet far apart he stands a few centimetres lower. In a quick turn a
  foot goes round on its ball, heel up, and that stays within 2.5 cm. When you turn the view as you walk, a foot that is
  turned or pulled too far steps after him instead of being dragged; only as fast as a hand can swing the mouse (5 radians
  a second) a part of a sole may still move up to 4 cm. His hands hang open with loose fingers, hardly bent, the thumb beside them (`CURL`, `THUMB`, `THUMB_IN` in `engine/person.ts`), and go along with his arms. A left and a right step together are 1.4 m at walking speed and 2.1 m running. His arms swing against his legs, he leans into a run and a
  bend, and his eyes and head go where you look. When something holds him his legs slow down too. Standing, nothing
  moves.
- **His shadow** in the sun is his own: the home's is kept, and only his is drawn again for each step ("Cheap"). Under
  each sole and close round it is dark, and gone when the shoe is 9 cm off the floor. From his shoes one shadow with his own shape goes
  away from the light he stands in: two legs, his back up to the shoulders and his head, softer and fainter the further it goes; a lamp's has clearer edges
  than a window's (`SHADE`). It comes by day from the
  room's windows, in the evening from the one lamp of the room that shines on him most (`HomeLight.comesFrom`). One flat piece of
  floor works it all out in its shader (`makeShade` and `underFoot` in `engine/walk-rig.ts`), so he stands on the floor also where there is no sun.
- **He is never a black shape.** He has a little light of his own, more of it on the jeans and the hair (`OWN_MORE` in
  `engine/person.ts`), so you see him from head to foot at night with every lamp off.
- **He is lit as the room is** (`LIGHT` in `engine/person.ts`). A room's light comes from a side: its windows by day, its lamps
  in the evening (`ltRoomFrom`). What of him faces it gets more of all light, the far side and the folds that lean from it much
  less. His own arms, the hem of his sweater and his legs keep light off what is beside and under them, and there is less down at the floor:
  worked out once for each point, as he stands (`pits`): no light or shade is painted on his clothes. What of him faces up gets more than what hangs over (`ABOVE`), so his shoulders and the
  top of each fold are light also where his back is to the windows. The nap of the wool and the cotton is a little lighter looked along (`NAP`): soft, never a line.
- He comes and goes in 0.14 s, grain by grain (not see-through: half gone, you never see into his head), and is gone
  before the camera is 0.2 m from his head. His hair is cut out of a picture and stays a cut-out:
  grain by grain it would look grainy for good. When you change eyes he walks on until he is gone.
- **At ease** he stands in one of three ways (`LOOSE` in `lib/gait.ts`), chosen by where he stops (`wayToStand`: places a step or two apart have
  their own): twice on his right leg, once on his left, his elbows bent, no two arms alike, and in one of the ways his right hand at his hip (its forearm and hand lean over in his own shade, and never get less of the room's light than `ARM_LEAST` in `engine/person.ts`, or they were black). His hips go over the leg he stands on, his shoulders tip the other way, the other leg is eased out, and his head is turned to the left, where the room is beside
  him, so you see his cheek. The way is chosen while he walks and he comes to it softly as he stops; standing, he never changes over, and nothing moves. No hand or sleeve goes into his body (a test holds it), and none is in a
  pocket: it went through the cloth and looked cut off. The figure built from code stands straighter. His ears lie close to his head and are round, and his nape has its two cords with the hollow between them. His neck, the slope of his shoulders and his collar are put
  right as the file comes in (`NECK` in `web/src/engine/person.ts`), and the sweater goes in under the ribs of its collar, with a line of shade in the seam (`COLLAR`).
- **What he wears and his hair** are made by code, in the file. The sweater is stocking stitch, 8.4 mm a stitch (`KNIT`: larger and darker than in the file, so you see it from the camera behind him), laid on
  pieces that are flattened without stretching them, with ribbed collar, cuffs and hem, and folds that are each put where cloth is pulled: round the elbows, down from the
  armpits, over the hem, no two sides alike. The folds are not painted: one picture for the whole sweater (the file's
  occlusion picture) says how the cloth leans at each place (green, blue) and how deep it lies (red, for the light from all
  round only), so the room's light draws them from whichever side it comes (`FOLDS` in `engine/person.ts`). Under the
  hem his brown belt shows, in the loops of his jeans. The jeans have a picture of their
  own, drawn for each place on the legs: greyish indigo of uneven threads, with side seams that pucker, pockets and a sewn hem, and the dye rubbed off where denim rubs (`worn`: thigh, knee, seat, the backs of the creases). No light or shade is painted. Their folds are put on by
  `web/scripts/person-folds.mjs` (it also makes the cloth over his hem one soft roll, without pulling a stitch, and the folds of the sweater soft and shallow): dragged from the seat, creased behind the knees, twisted down the calf and piled on the shoes. They are a relief like the
  sweater's, the corners of the mesh move out with them. The same script takes the clouds out of the wool, spins its yarn of slightly lighter and darker grey, takes out the uneven bits between the sweater's folds, gives his skin its tone and pores
  (the shine of the skin is uneven with it: `uneven`) and lets the hair painted on his forehead and temples get thinner hair by hair. His hair is short and dark: some 2,200 thin locks that each end in a point, lying the
  way hair grows (round from the crown, forward on top, down at the back), over a darker layer, so nothing pale shows
  between them. They lie in tufts, each a little lighter or darker (`TUFTS`); none stands off the others, for by a window the gaps were bald grey patches. It hardly shines (`SHEEN.hair`). Down the neck the locks get finer and shorter and end over hairs painted on the skin, which get thinner softly (the only part of him that is drawn see-through): no hard lower edge, no specks at the temples. The last locks at the nape go over into the colour of the skin toward their points (`NAPE`), and there each hair ends at a height of its own (`ends` in `engine/person.ts`), and the hair painted
  on the skin under them ends as softly (`person-folds.mjs`): no row of thorns.
- **His hair is soft at its edge** (`HAIRLINE` and `HAIRS` in `engine/person.ts`). Over his forehead and beside his eyes there are fewer and fewer locks over the last
  2.5 cm, on the short hairs painted under them: it was a row of dark teeth. While the view moves each point of a lock is there or not, as
  before; in the still view chance decides, anew for each of its pictures (`ltShade.x`), and their average is fine hair with nothing to sort. On his crown the locks
  lie along his head (`person-face.mjs`): they stood up in spikes. They still stood up to 9 mm off his scalp there, and near its edge the room showed through as pale specks: his
  scalp comes up under them. The short hairs painted over his forehead end where his hair does.
- **Light goes into his skin** (`SKIN`): it runs a quarter further round him than round cloth, and in the half-shade red is what comes out. All of him still has one shader.
- **His face** (`web/scripts/person-face.mjs`) is painted by where a point is on his head, in the large and the small picture alike: brows hair by hair, the fold
  of the lid, shade under brow, nose and lower lip, the line of his lips, a hint of beard, redder ears and knuckles. His eyes lie 3 mm deeper and his brows stand
  out by 1.7 mm, so he has a face from the side too.
- **Creases where a limb bends** (`crease` in the same script): from the inside of the elbow and the back of the knee they run round the limb and
  spread. They are part of the same reliefs as the folds, and are there also when the limb is straight, as in worn cloth.
- He is not part of what can be tapped or picked, and he is not in Home, the tour or the Plan.
- **While his file is on its way** (offline the first time, a slow line) nobody is drawn, never a cruder figure that is
  then swapped for him: you walk as always, and he fades in as soon as he is there. A file that can't be had is asked for
  again after 3 s, then 6, 12 and so on up to a minute, only while you walk seen from behind, and when you next walk in.
  The figure built from code (18 bones, about 31,000 triangles, no download) walks only where `createHouse` is not told
  `walkPerson`.
- **Another character** can take his place: `Avatar` in `web/src/engine/avatar.ts` has `load`, `setPose`, `tick` and
  `dispose`. Its feet are at the origin and it faces −z, and `Legs` in `gait.ts` says how long its legs are. A recorded
  walk fits only the speed it was made for; one that is played anyway has to be at `Figure.phase` (0: the left heel
  lands, 0.5: the right one).

It breathes, calmly, one breath in four seconds, but only in frames that the camera's own moving asks for (`breath` in
`engine/walk-rig.ts`): standing still, nothing is drawn for it, and the still picture that builds up at rest stays sharp.

## Lamps

**Which one.** The lamp under the dot; else one beside you: within 0.95 m of you, between knee and head high and no
further than 55° to the side of where you look; else, when a thumb aims, one within 5° of the dot. The one you mean
stays the one a little longer, so it never goes to and fro between two (`web/src/lib/walk-aim.ts`). Only lamps with a
Hue light behind them, and only in your room.

**What you see.** A thin light line comes round it in 0.12 s, 2 px wide near and far, with a dark one outside it so it
shows on a white wall too. It stands still: no pulse, no glow. Where you or a chair stand in front of the lamp there is
no line: it would look printed on your back. Beside the lamp, on the side you are not on (on a phone on its side at the top, beside you), stands its name, whether it is on, and what to press: "On · E to turn off" (by mouse also "or
click", with a controller "A", on a phone "tap"). A lamp Hue can't reach has a dull line and says "Can’t reach this
lamp".

**What happens.** The lamp is asked at once: the name says "Turning off…", the app's own sound plays, and your right
hand goes to it, under its shade, and is down again in under a second. The light itself changes when the bridge says it
has, as everywhere in the app: in the demo about a second and a half after you press. If it is more than 60° to your
side and you stand still, you turn to it first; a ceiling lamp, or one across the room, you point at; walking away from
it you leave your hand down. For a lamp Hue can't reach, with your own eyes, and with Reduce Motion the hand stays down.

A finger is wider than a point: a tap up to 24 px beside a lamp is meant for it. And on a phone a button (56 px high) that says **Turn off** or **Turn on**
by your right thumb switches the lamp with the line.

## Steps you hear

One short, soft sound as each foot comes down, by the floor under it: wood, tiles, stone or carpet, and a rug is as soft
as a carpet. No two are quite alike, and running is a little louder. They are always less than half as loud as a click
of the app's (docs/SOUNDS-AND-CURSOR.md), follow its volume, and are silent when its sounds are off. **Footsteps** in
Walk settings turns them off alone (`lumen.footsteps`, on this device). Made by code as they are needed, no files
(`web/src/lib/footsteps.ts`).

## The small map

The home from above, on a card 120 px wide at the lower left, over the scenes: there is floor there, no TV, mirror or window. The room you
are in is blue, with its name under it, and two small arrows in the corner say that the card opens. On a phone the stick is there: a still, small map lies in the room's
own key in the top row, and that key opens the large one under it (`WalkMini`); shown by itself it lies under the top row, 104 px wide (beside the stick when a phone lies on its side). Pressed it is twice as big (236 px; 222 px on a phone), with
the lamps, and pressed again it is small. With the mouse locked to the view, Esc frees it for that. It shows the rooms, the walls with their doors open, each lamp as a dot (the big one), and you as an arrow. A room with a lamp on is
warm, and so is the lamp's dot. North is as on the Plan. **M**, or
**Small map** in Walk settings, shows and hides it. A computer starts with it, a phone without it (`lumen.walkMap`, on
this device). To a screen reader it says which room you are in and which rooms are lit (`web/src/lib/walk-map.ts`,
`web/src/ui/WalkMap.tsx`).

## A game controller

Any controller the browser calls "standard" (Xbox, PlayStation and most others). It is asked 16 times a second while you
walk and nothing is pressed, and that draws nothing; every frame while something is.

| | |
|---|---|
| Left stick, right stick | Walk, look round. Half pushed is slow |
| Press the left stick, or hold a trigger | Run (pressed: until you stop) |
| A (cross) | The lamp with the line, or the scene you are on |
| X (square) | Measure the wall under the dot |
| Y (triangle) | Your own eyes, or yourself from behind |
| LB, RB | One scene back or on (on a phone they open the scenes first) |
| View (share) | The small map |
| Menu (options) | Leave |
| Press the right stick | Look straight ahead |

While one is there the words say A instead of E, and Walk settings lists its buttons (`web/src/lib/walk-pad.ts`).

## Walk settings

Behind **More**, the last key on top (on a phone held upright, bottom right), on every screen: **My eyes** or **From behind**, **How to
walk**, and the switches Small map, Walls open for you and Footsteps, each kept on this device and never in the account. Esc or
a press anywhere else shuts it; a finger on the view does only that. So the
keys over the room are only where you are, the time of day, **Leave** and **More**; how the lamps are connected shows on top
only when something is wrong. V and M work without opening it. There are no goals, no points and no badges: walking is for looking at your lamps.

## Cheap

- **Nothing moves, nothing is drawn.** Also with walls open, a line round a lamp, the map or a controller there.
- **The first walk does not stall.** While Home is at rest the person is fetched and every wall, lamp and piece of
  furniture is made ready in its fading look, with the line round a lamp, in a corner nobody sees, and the picture
  is drawn again as it was: a shader or two a frame (`light/warm.ts`) and at last all of it once. Whatever you do meanwhile comes
  first, and it goes on when you rest. Without a graphics card the last drawing is left out: all at once it froze the page for
  5 to 8 s. There it also waits until nobody has pressed anything for 4 s, and stops at the next press. The app's frame counter leaves those drawings out, as it does the fly-in's. A picture
  only that corner or a card's photograph has used (the brass of a door) comes in without waking the resting home (`rehearse`). Done again
  when the lights change what that needs. Measured on a MacBook Pro: walking in skips a frame or two, and then a walk
  through all the rooms none.
- **Only his own shadow is drawn again when he moves** (`web/src/engine/person-shadow.ts`): the sun's map of the home is
  kept without him, copied back for each step, and he is drawn over it. The picture is the same to the last pixel, with
  290 draw calls instead of 700. (The kept map has the same kind of depth as the sun's own: Safari copies onto no other.)
- **What walls hide is not drawn** (`lib/walk-seen.ts`, `engine/walk-hide.ts`): furniture and lamps in rooms the camera
  cannot see into. Doors, windows and open walls let it see through. In doubt a thing is drawn. Its light and its shadow stay.

What hangs on walls you cannot see (curtains, tiles, pictures) is left out the same way, for one picture at a time.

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
better. Walls, furniture and lamps open and shut in one cut, the line round a lamp is there at once, and your hand stays
down. Nothing moves on by itself. The figure's legs still step.

## Words

- Hint, shown for 6 s after walking in, and for 6 s again from **More**, **How to walk** (also while it is still up):
  computer "Move the mouse to look around. W A S D to walk. Click a lamp under the arrow, or press E, to turn it on or off. Click a wall to measure it. V to see
  through your own eyes. Esc frees the mouse; Esc again to leave."; where the mouse can't be locked "Move the mouse to
  look. Keep it near an edge to turn round. W A S D to walk. Click a lamp, or press E, to turn it on or off. Click a
  wall to measure it. V to see through your own eyes. Esc to leave."; phone "Drag to look around. Use the stick to walk.
  Tap a lamp to turn it on or off. Tap a wall to measure it." With your own eyes the V sentence is "V to see yourself
  from behind."
- In **More**: **My eyes** while you see yourself, **From behind** with your own eyes (to a screen reader "See through my
  eyes" and "See me from behind"; on a computer with its key, V). It says what it will show, as Leave says what it will
  do. After the change a screen reader hears "You see through your own eyes." or "You see yourself from behind."
- With the mouse freed mid-walk (and no sheet or card open), a small note in the hint's place: "Click the view to
  look around.", until it is locked again (**How to walk** still shows the hint).
- The hint and the note never lie over a button: they stand under the row on top, and on a phone on its side the hint leaves the stick's width free.
- Under a lamp's name: "On · E to turn off", "Off · E or click to turn on", on a phone "On · tap to turn off", with a
  controller "On · A to turn off"; "Turning on…", "Turning off…"; "Can’t reach this lamp".
- Walk settings: **Small map** "Where you are, and what is lit.", **Walls open for you** "You see yourself in small rooms
  too.", **Footsteps** "You hear each step." or, with the app's sounds off, "All sounds are off in Settings."
- Top bar: the room's name, the time of day, **Leave** and **More**.
- Over the left end of the scenes: "For Office". A scene that leaves this room dark shows its own light on the mount and a
  small moon, not one more black picture.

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

## Outside

Walk about on the street round your building, seen from behind, as you do inside. You walk the street side: you can't go
into a yard or through an archway, so doors, gates and code pads that face a courtyard cannot be walked up to.

- **Getting out.** In the Outside view, once the 3D street stands (docs/STREET.md), a key says **Walk outside**. It is in
  the middle, over the scenes and the credit. It comes once the first picture is ready. On a short phone it waits while the
install card or the update note is up. A device that draws no street has no key. Press it and you stand on the
  pavement in front of a door of your building, facing it (a door first, then a gate, then the garage, the one nearest the
  home's middle; never a door in a yard that no street reaches). With no way in that will do, you stand on the pavement by
  the nearest street, facing home.
- **Moving.** The same controls as inside: W A S D and the arrows, Shift to run, the mouse to look (locked, as inside),
  the phone's stick, a game controller. V shows the street through your own eyes.
- **What you can do.** Go right up to the garage door, its code pad, the gate, doors and shop fronts. Nothing opens and
  nothing presses: you look.
- **What stops you.** Houses and your own building, water, parked cars, tree trunks, lamp posts, people, benches, bins and
  the other things on the street. Flower beds and a sandpit are flat: you walk over them. Low leaves and a cafe's parasol
  stop only the camera. What is not drawn because it would stand in your home is not there to stop you either.
- **The ground.** You follow it as it is drawn, up and down the hill, and step up from the road onto the pavement.
- **Code pads** have their digits, so you can read them from a metre off. Nothing is pressed.
- **How far.** About 95 m from home (65 m on a phone or a slow device). There you simply stop.
- **The camera** never goes into a building. Against a wall it comes close; very close, you are not drawn, as inside. A
  parked car behind you does not pull it in: close by a parked car it rides just over its roof (higher by a van) and
  looks down at you. Where a cherry's leaves or a parasol hang about your head it stays within about
  1.3 m behind you, so they don't hide you.
- **On the screen** the top says **Outside**. There is no dot in the middle, no small map, no lamp to switch, no scenes and
  no wall to measure. The credit line stays. A room pressed in the side bar takes you in to it.
- **Back.** Esc (twice with a locked mouse) or **Leave** takes you to the Outside view, and the keyboard is on **Walk
  outside** again.
- **Still is free.** While you stand and nothing changes, nothing is drawn. You cast no shadow from the sun out here; the
  soft shade at your feet goes with you.
- The hint: phone "Drag to look around. Use the stick to walk."; computer "Move the mouse to look around. W A S D to walk,
  Shift to run. V to see through your own eyes. Esc frees the mouse; Esc again to leave." With a mouse that is not locked
  it says "Move the mouse to look. Keep it near an edge to turn round.", as indoors.
- **Not there, on purpose:** walking out through your own door from inside; going into a building, a yard or through an
  archway; pressing the code pad; cars or people that move; coming back outside after a reload.

The engine's part is `walkOutside`, `outsideReady` and the `outside` event (CONTRACT.md "v1.31").

## Files

- `web/src/lib/street-walk.ts`: walking outside, pure: what is solid, what the camera stays out of, what you stand on and
  where you begin (`web/test/street-walk.test.ts`). `web/src/lib/street-sizes.ts`: the sizes of the street's things, shared
  with what draws them; `web/src/lib/street-ground.ts`: the height of the ground, shared the same way; `web/src/lib/keypad.ts`:
  what is on a code pad's keys. `web/test/engine-walk-outside.test.ts` tests it in the engine, `web/e2e/outside.spec.ts` in the browser.
- `web/src/lib/walk.ts`: pure walking rules (where you start, how far a step goes, what is in the way, how far a
  locked mouse move turns: `lockedLook`, how fast the mouse at an edge turns: `edgeLook`). Tested in `web/test/walk.test.ts`.
- `web/src/lib/third-person.ts`: walking seen from behind: how you speed up, turn and stride, where the camera may be, what
  is between it and you, the choice kept on the device. Tested in `web/test/third-person.test.ts`.
- `web/src/lib/catalog.ts`: `furnitureParts`, each piece of furniture as it is drawn, for your feet and for the camera;
  `web/test/furniture-parts.test.ts` holds it, and the lamps, against the drawing in `web/src/engine/build.ts`.
- `web/src/lib/gait.ts`: how the figure moves its body, and its hand (`web/test/gait.test.ts`). `web/src/engine/person.ts`: the
  person, with `person-file.ts` (his file), `person-reach.ts` (his arm) and `person-shadow.ts` (his shadow) (`web/test/person.test.ts`,
  `web/test/person-shadow.test.ts`). `web/src/engine/avatar.ts`: the figure built from code, behind the `Avatar` interface
  (`web/test/avatar.test.ts`).
- `web/src/lib/walk-walls.ts`: what opens for the camera (`web/test/walk-walls.test.ts`). `web/src/engine/walk-open.ts`: fades it
  (`web/test/walk-open.test.ts`).
- `web/src/engine/walk-rig.ts`: you and the camera from frame to frame, the figure's fade and shade, your hand, your steps.
  `web/test/engine-walk.test.ts` tests it in the engine, `web/test/walk-rig.test.ts` with a character from a file.
- `web/src/lib/walk-aim.ts`, `web/src/engine/walk-outline.ts`: which lamp you mean, and the line round it. `web/src/lib/footsteps.ts`: your
  steps. `web/src/lib/walk-map.ts`: the small map. `web/src/lib/walk-pad.ts`: a game controller. Each has its test in `web/test/`.
- `web/src/lib/layout-edit.ts`: `insideRun`, `setInsideLength`, `insideHold` (tested in `web/test/layout-edit.test.ts`);
  `web/src/lib/room-photos.ts`: `nearestPhoto`; `web/src/lib/shot-planner.ts`: `walkWallShot`.
- `web/src/engine/index.ts`: `walk`, `leaveWalk`, `setWalkCamera`, keys, drag and mouse look (the lock, the
  `walkmouse` event), what the dot reaches, the wall pick, the ceiling.
- `web/src/ui/Walk.tsx`: the stick, the hint, the button between your eyes and the camera behind you, the lamp name under the dot, the
  lamp button by your thumb, Walk settings. `web/src/ui/WalkMap.tsx`: the small map. `web/src/ui/walk-pad.ts`: asks for the controller.
  `web/src/styles/walk-play.css`: how the new ones look. `web/src/ui/WallSheet.tsx`: the wall sheet.
- `web/e2e/walk.spec.ts`; the signed-in photo part in `web/e2e/room-photos.spec.ts`.
