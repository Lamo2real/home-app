# The look of the app

The whole app is one plaster wall with solid parts on it: plates, keys, porcelain switches, dimmers, opal lamps,
photographs. The same sun that lights the 3D home lights the wall. By day the plates are light; after dark they are
dark and the lamps do the lighting. Nothing is see-through and nothing glints.

Code comments cite this file as `docs/LOOK.md "Section"`. How things move is in docs/MOTION.md. The tour at `/tour`
keeps its navy blueprint look (docs/TOUR.md "The look of the tour").

## One light

`uiLight()` in `web/src/ui/look/ui-light.ts` turns the sky into ten numbers and one word. `look/light.ts` writes them on
`<html>`, and every colour, edge and shadow in `web/src/styles/light.css` follows from them. No component draws again
when the light changes.

| On `<html>` | Meaning |
|---|---|
| `data-light` | `day` or `night`. Dark when the sun is below −3°, light again above −1°, so it never flickers at dusk |
| `--lx`, `--ly` | Where the light comes from: −1 left … 1 right, and above. Never from below |
| `--reach`, `--soft` | How far a shadow falls and how soft it is. A low clear sun: long and sharp. Clouds: short and soft |
| `--low-sun` | 0 % … 100 %: how far the day colours are warmed towards sunset |
| `--spill`, `--lamps` | How far a lamp's glow falls on what is round it; how many lamps are on: after dark they light the wall |

- The sky is the one the home shows: the real sun and clouds in Live, or the mood picked in "Time of day".
- The direction is the home's own, seen from Home's first camera angle. That angle is a constant: turning the home by
  hand never moves the shadows on the keys.
- A change fades over 600 ms. With *Reduce motion* it is at once.
- Before the app has started, a phone or computer that is set to dark starts dark (`firstLight`), so nothing flashes.

## Colours

All in `light.css`. There are two sets, day and night, and they are never mixed. Sunset is the day set with
`--low-sun` mixed in.

| Token | Day → sunset | Night | For |
|---|---|---|---|
| `--wall` | `#dcd9d3` → `#dacbbf` | `#212122` | the plaster behind everything |
| `--plate` | `#f4f2ee` → `#f5eae1` | `#343435` | plates and keys |
| `--slot` | `#cbc6be` → `#c9b5a6` | `#161617` | shallow cut-outs: fields, number windows, trays |
| `--channel` | `#6b6359` → `#6a5547` | `#161617` | the deep slot a porcelain cap slides in |
| `--rim` | `#7a7166` → `#7a6453` | `#8a847c` | the edge of everything cut out |
| `--ink`, `--ink-2`, `--ink-3` | dark browns | creams | words, from most to least important |
| `--enamel` | `#1f4fa8` → `#234c9c` | `#2a58b4` | blue enamel: where you are, and what to press next |
| `--red` | `#a92a1f` | `#b53a2c` | red enamel: the ring round a lamp that did not answer, a code that is gone, north |
| `--led-ok`, `--led-warn`, `--led-bad` | | | small status lamps, always beside words |

Rules, checked by `web/test/look-contrast.test.ts` (from the stylesheet itself, at every step from midday to sunset and
at night) and by `web/e2e/look.spec.ts` (on the real pages):

- Words stand out at least 4.5 to 1 from what they lie on. Do not put `--ink-3` in a slot. Blue and red words are `--link`
  and `--bad`, a little darker than the enamel by day.
- Edges that show where a control is stand out at least 3 to 1.
- Colour never says something alone: a word or a shape says it too.

## The wall

`base.css`. The plaster is a CC0 scan (Plaster001 by ambientCG), turned into light and shadow only and kept in two
versions, lit from the left and from the right (`public/assets/ui/plaster-l-1.webp` and `plaster-r-1.webp`, 53 kB each,
only one is loaded). `data-side` picks the one that fits the sun. The colour comes from `--wall`. If the picture does not
load the wall is plain. It is not in the service worker's first download.

## The parts

`parts.css`. Anything new is put together from these.

- **Plate** (`.plate`): a solid sheet standing a little off the wall. A plate never lies on a plate: inside one, a groove
  divides (`box-shadow: var(--sh-row)`), and a cut-out (`--slot` with `--cut` and `--cut-rim`) holds things.
- **Key** (`.btn`, `.chip`): goes down 1 px when pressed and catches a little more light under the pointer
  (`--mat-lit`). `.primary` is blue enamel, `.ghost` is words alone, `.danger` red words.
- **Switch** (`.switch`): a porcelain cap in a deep slot. On: the slot is filled with the lamp's own light and the cap
  is on the right. The cap stretches a little under the finger.
- **Dimmer** (`.slider`): the same cap on a long slot; the light fills it up to the cap. `.plain` (sounds) fills blue.
- **Number window** (`.value`), **field** (`.input`), **tray** (`.segmented`): cut into the plate.
- **Opal** (`<Opal>`, `.opal`): a lamp's glass. Off it is grey glass, on it shines. A ring round it (picked, failed, being
  moved) is `--mark`, a layer of its own, so the lamp's light never puts it out.
- **Photograph** (`<Photo>`, `.photo`): a picture on a mount, always 3 wide to 2 high.
- **Room parts** (`ui/parts/room.tsx`): what a room's lamps do in words, its dimmer, one line per lamp.
- **How bright, how warm** (`ui/parts/light-keys.tsx`): four picture keys, a slider and its number. Pressing the number
  opens the **number pad** (`NumberPad.tsx`) in the same plate. **Colours** (`ColourBeads.tsx`): eight with their names.

## True lamp light

A lamp is brighter than a screen can show. A camera makes its middle white and keeps the colour round it, so
`look/glow.ts` gives one lamp three colours: `--g-core` (the middle), `--g-body` (the glass, and the slot of its
switch) and `--g-halo` (what falls on the wall). They come from the lamp's real colour (`lib/color.ts`), its brightness,
and what the eye takes for white: daylight by day, lamplight after dark. The same bulb looks orange at noon and
cream at night, as it does at home. Only a lamp that is on and answers shines.

## Sizes

- 48 × 48 px is the smallest key anywhere (`--tap`), also for a mouse.
- 13 px (`--fs-s`) is the smallest text, with one exception: 12 px for the words under the Plan's tools, so that all of
  them fit beside each other on a phone, and for what is written on the drawing itself. The tour's drawing has its own
  sizes (docs/TOUR.md).
- Corners: 6 (`--r1`), 10 (`--r2`), 14 (`--r3`), 20 (`--r4`).
- One arrow cursor everywhere (docs/SOUNDS-AND-CURSOR.md).

### Larger letters, high contrast

- Every size of a word is in rem, so it grows with the letters set in the browser. The side plate grows with them up to
  28 % of the screen, a row in a list is as high as its two lines and the list scrolls, and the five words of a phone's
  bar grow as far as they fit beside each other (`--tab-most`).
- Windows' high contrast mode has its own colours (`forced-colors` in `parts.css`): what is chosen has the system's
  highlight, plates over the home are solid, and a slider is a line filled up to its cap.
- `e2e/access.spec.ts` checks both, and that the keyboard's ring shows on the Plan's drawing.

## The frame

`shell.css`. A computer has the side plate: the six pages (Home, Rooms, Scenes, Clock, Plan, Settings), then the rooms
with their opal and switch, then the download key. A phone has five at the bottom: the Plan opens from the first row of
Settings, **Draw my home**, and Settings stays lit there. A button's own page (`/go/<id>`) has neither. The chosen page
lies on a blue enamel plate that slides to the next one. Each page has its own title in the browser's tab
("Rooms, Lumen"; `pageTitle` in `Shell.tsx`).

Without internet a note says so in full for 6 seconds, then it is one small word, "Offline". It catches no press, stands
below the tools on the Plan, and says it in full again when a lamp could not be asked. The demo's lamps are pretend and
need no internet, so there it says nothing.

## Home

`home.css`, `ui/Stage.tsx`. The home is the picture. The keys round it are few and quiet: which home, the time of day,
Tour, **Move things**, and one switch with two ends, **Inside** and **Outside**: the end you see is blue. Pressed again, Inside shows
the whole home once more. A home with no building has **All rooms** in its place. Below is the shelf of scenes.

**A calm Home** (`ui/home/CalmBar.tsx`). A phone held upright shows the home and one low bar with three keys: **Auto** (the lamps
follow the day; blue while on), the name of the scene that is on, and **More**. All else is one tap away, in a sheet from below:

- The middle key opens the scenes, all of them at once, and under them the owner's buttons: All lamps, the pinned ones, New button.
- **More** has Outside (or Go inside), All rooms, Move things, Tour, Automatic lamps, Get the app until it is there, the time of day as six keys, and what the sky does.
- A scene leaves its sheet open, so several can be tried; a row under More closes it. A tap beside it, its cross, a swipe down, Esc and Back close it.
- The row at the top is kept free of the home (`fitInsets`) and mostly empty: the connection only when something is wrong (or in the demo), Start here until the home is set up,
  Go inside while outside, **Undo** in its right corner after a change, and for five seconds what Auto does.
- While you move things there are Done and All rooms, and walking has its own keys (docs/WALK.md).

There is no tip about what to tap, on any screen: the names and the lamps say it.

The shelf has the same margin at both ends. Where not all scenes fit (a phone, a tablet, beside an open panel; `shelfCards` in
`ui/Stage.tsx`) it shows whole cards only, as many as fit (three on a phone, two on a narrow one), and stops at the edge of a card.
The arrow to the next ones, with its word **Next**, has a place of its own beside them, and at the end it leads back. **All off** has
its own place last of all: it is needed most, so it is always in sight.
Every scene is a raised key, on Home, outside and while you walk; the chosen one is blue. Night light has a yellow moon on its picture there: a room lit at
5 % is only a dark smudge at that size.
Outside, the street is what you came to see: there the shelf is one short low row in the middle, a small picture with its name under it, and the camera looks a little lower (`aimDown`), so the shops and the pavement stand clear of it.
So small a picture of a whole room tells nothing, so it comes close to the one thing its scene is about (`lib/scene-aim.ts`): the chair you read in (without one,
the lamp you read by), the television, the desk, the lamp over the dinner table; found from the plan and the photograph's own camera, so it holds in every home. All off has its power sign.

- Every lamp has a button of 48 px round it, never closer than 48 px to the next (`lib/hotspots.ts`), and never under
  the keys.
- The home stands in the middle of the free part, not of the screen, when it can be bigger there (`fitHome` in
  `engine/camera-fit.ts`): on a short phone, and on one held sideways.
- On a tall phone it stands straighter and is seen more from above (`homeStance`), so it fills the height there is.
- A phone held sideways has every bar as low as a finger allows: five small keys at the side, one row of keys, the
  scenes by name, the sky at the right.
- A very small phone held sideways (narrower than 768 px, not higher than 430) has its keys in two columns, left and right of
  the home, one row of scenes by name, and words beside the pictures in the bar of tabs. All the height between is the home,
  so at least five room names fit (`fitInsets` with a bar below 0). The time of day shows the weather there; the sky's own
  chip steps out. An open panel stands at the right, as high as the screen, and the home moves over beside it.
- A room's name is a small plate. Press it to go to the room.

### A room's light key

`look/places.ts` `keySides`, `Stage.tsx`. Every room with a lamp that answers has a small round key with a power sign at one end of its name:
lit in its lamp's own light while any lamp there is on. One press turns the whole room off, or on; **Undo** takes it back.
The name beside it still opens the room. The key is drawn 26 px wide and is 48 px to a finger, and those 48 px lie on no other key, no other name, no
lamp's button and no panel: it stands at the right end, or the left where that is free. The name rather takes another place in its room than have no key (`fits` in
`standNames`); only where neither end is free has the room none, and its switch is in its plate. While the home turns, a key
stays at its end. It goes wherever the names go: not there outside, on a walk, on the tour, or while things are moved.

### A name stands in its own room

`lib/room-sight.ts`. A room's floor is partly behind its walls, so the middle of the floor is often drawn over another
room. So the name asks what the eye sees: from the camera through a spot of the picture, past the wall tops, down to the
first wall or floor. A name stands wholly on its own room, on the floor before the walls and off the windows (`HANG`), as near the middle of the
floor you can see as it can and off the furniture, most of all off what the room is known by (a bed, a dining table, a worktop: `KNOWN`, `FITTED`).
On a phone it takes smaller letters, with the same air round them, before it lies on furniture. On a computer free floor comes first (a rug is floor), then a wall, off its windows. Over the house behind is the last place of all: only a room with no other place has it; its middle is always on its own room. It is
never on a lamp or the pole of a standing one, another name, a key, the shelf or a panel, and it keeps well clear of the whole lamp whose panel is open. Where it does not fit, it stands just outside
the home, with a short thin line to the near side of its room, which passes no lamp, no name and no other line. When a
name finds no place at all, the names outside are placed again with that one first, once the home stands still; and last
of all it stands with its middle on its own room and its ends over the walls. On a phone the name is the way to a room's
lamps, so it should not be missing. In a small picture a name is as big as a bed, so there it is written in smaller letters (12 px for 13, `less`)
where that keeps it wholly inside its room or off the furniture (`SMALL`); only a room with no such place lets it over the top of its outer wall.
The cupboards over a worktop count as furniture too (`CUPBOARDS`). While the home turns, a name keeps its place as long as it can, so names do not jump.

### Lamps

One family of marks, so the home is a picture and not a map of pins. The lamp itself is what you see; its button of 48 px lies
round it (`FixtureView.middleDelta`, measured from the drawn parts).

- **On a computer, and on a phone while a lamp's panel is open, at rest: a small sign** (`signLamps` in `look/places.ts`). Beside the shade, never over it, with a
  short stem that ends at the shade; a lamp that is gone with the ceiling, or stands behind a wall, has it on its room, at its place or a little aside, with no line. Always on the lamp's
  own room, off the tops of the walls and, where it can, off windows, furniture and the other lamps (from too low to see the rooms: `besideLamps`). 20 px (`data-quiet`), the same size and with the same picture on and off, so anyone can tell it is a lamp: dim stone (`--key-dim`) while it is off, in its own light while it is on. It grows into the round key, away from the lamp, when the pointer or the keyboard comes to it and in the room you
  chose. The place to press is 48 px all the time, over the lamp and its small bulb both.
- **The sign says what kind of lamp it is** (`parts/LampSign.tsx`): from the ceiling, on the floor, on a table, on a wall, a spot, a strip of light.
- **A raised round key**, 30 px, with that sign on it: there on a phone, close over its lamp (`MARK_OVER`) so the fitting shows. It is made
  like the other keys: lit on its upper edge, a soft shadow under it. The Plan has a bulb on every lamp (`.pl-sign`).
- **Off**: cream, with a dark sign; after dark a dim grey, so it never looks like a light. **On**: filled with the lamp's own light, with a
  glow round it.
- **Behind a wall** (`hiddenBy` in `lib/room-sight.ts`) or on a wall that is cut (`house.ui.cutAway`) it stands at the lamp's place just the same.
- **Pointed at**: its name shows while the pointer or the keyboard is on it, and in the chosen room wherever there is
  a free side for it (`tagLamps` in `look/places.ts`: right, left, over, under).
- **Pressed**: nothing lies over or round the lamp; its name stands beside it on a blue plate with a short line to it; by day its light is drawn stronger (`house.ui.lamp`), so what the
  panel does can be seen in the room. Only the picture: the real lamp does what the panel says.

Two lamps close together: their buttons make room for each other to 48 px, the keys that are drawn only so far that none lies on
the next (`MARK_GAP`), and a press on a key is always that lamp (`pressedMark` in `Stage.tsx`). While you move things every button stands on its lamp.
On a phone, seen from far away (less than 44 px a metre), a room's name stands for its lamps, with a small lit bulb on it
when some are on, and no keys lie on the home; come closer or go to the room, and each lamp has its button.

A lamp fixed to the ceiling is not drawn when you look into the home from above: the ceiling is gone, and it would hang in
mid-air. Its button says where it is, lit when it is on. It is there again when you walk, when its panel is open and while you
arrange. One on a cord stays.

### The cut

`engine/home-cut.ts`. The open home is cut as a model is cut, never squeezed: the outer walls on your side end about
30 cm over the floor (`CUT_SHARE` in `lib/room-sight.ts`), under the windows' boards, so you see the pillows, the bedside tables and the desk behind them. Of what
is on them only the skirting stays: curtains, radiators, door frames, a TV or a cupboard go. A window down to the floor shows the posts of its frame (`sashOf` in `engine/build.ts`). A wardrobe, a
bookcase, a cupboard or a fridge that stands against such a wall is not sliced: a low one of the same make (0.4 of the room's height, `PIECE_SHARE`), whole, with its own
top, doors and books, stands in its place (`LOWERED`), with a framed back of thin board where you see it from behind (`caseBack`), and a framed top with a joint and a few things on it (`lowTop` in `engine/furniture/pieces.ts`): folded blankets and a box, or books and jars. Where an outer wall ends at a corner that is cut open, that end is the house's stone.
Behind a kitchen's worktops and its fridge a low wall of the house's stone stays (`BEHIND_KITCHEN`, `lowWall`), a hair under the worktop so it hides nothing on it, on to the corner and the inner wall it reaches: no cupboard stands on the open edge of a floor. The
top of a wall is bricks in mortar between two coats of plaster (`capOf` in `engine/build.ts`), in the sky's even light by day and a quiet
warm grey at night. The lamp whose panel is open is never behind a wall: the inner wall before it goes down to the same height, all of it, with
the walls that go on in its line (`lampRays`, `wholeWalls`), in 320 ms (at once with *Reduce motion*), and up again after. Shadows of walls and photographs keep the
whole shape (`userData.whole`). A machine with no graphics card makes nothing new: there a wall is drawn low as it is.

### The home makes room

`lib/make-room.ts`, `look/make-room.ts`. When a panel opens, the picture of the home moves out from under it, and gets
smaller only when it must (380 ms; at once with *Reduce motion*). Where a whole home has no place (over a phone's sheet,
on a tablet, in a room you opened) the room of the lamp you pressed fills what is free (up to 1.7 times as big). Free is the part beside
the panel, or the part under it where the room gets a good deal bigger there, as on a tablet held upright (`roomiest`). On every screen the
lamp you pressed stays in sight. In a room on a tablet the shelf of scenes keeps the whole width and the room's plate ends over it. Lamps behind the panel wait there; none is pushed out of its place. The
engine only shifts the picture (`house.ui.move`), so the camera and what you can press are the same as before. While you
move things (Move) it stands still, so nothing slips away from under your finger. The step is worked out before the next
picture is drawn, for the place the camera is on its way to, so leaving a walk ends the same with and without *Reduce motion*;
a walk begins without it, in its very first picture. So the camera is sent to a chosen
room before the step is worked out (`Stage.tsx`), or the home would stand where the last room was.

### The lamp panel

The lamp panel and a room's sheet have the same two questions: **How bright?** (Tiny 10, Low 40, Bright 70, Full 100 %) and
**How warm?** (Candle 2200, Warm 2700, Soft 4000, Cool 5500 K), each with its slider and its number, which opens a number pad
for an exact one (`ui/parts/light-keys.tsx`, `ui/parts/NumberPad.tsx`). The room's sheet shows kelvin and percent.

`ui/Inspector.tsx`. The lamp's glass in its own light, its switch, brightness, warmth and glass beads for colour. The
words under the name say what the lamp says it is doing: "Waiting for the lamp" until it has answered.
The switch stands in the row of the name on every screen; only a lamp that has not answered has words over it. Brightness stands between a small sun and a big one.
Warmth is a word ("Warm white") on a dimmer between a candle and a snowflake (the sun means bright, on the dimmer over it). The exact kelvin, how high the lamp hangs and whether it
answered are behind the small **Details**; on a small screen the panel scrolls to them. On a phone the sheet covers less than half of the screen. There, on Home, a **Colour** key under the brightness
opens the colours on their own page, and the name, switch and Close stay at the top while the panel scrolls.

Over the beads: **Colours of <scene>**, those of the scene that is on in the lamp's room (a Hue app scene first), or
else **From your scenes** (`ui/lamp/SceneColours.tsx`); several lamps picked at once have the same row. While a moving
light runs, its page offers a warmth and a colour for it where the lamp can (`Light.effectColour`); How bright is how
strong it is.

### A room on Home

`ui/RoomView.tsx`, `ui/room/RoomSheet.tsx`. The camera goes to the room and a plate stands beside it: the room's switch at the very top, wide, with **On** or **Off** written in it,
**How bright?**, **How warm?**, **Colour** and **Keep this**, its lamps, **Pick several lamps**, and at the foot the room
before, **Walk in** and the room after. A phone's plate is at most 58 % of the screen high (480 px): the light is all there,
the lamps and this room's scenes come by scrolling. On a computer the lamps scroll under the light. While a number is typed
or a button is kept the plate is for that alone. Esc or the arrow goes back. Scenes then change only this room; a line over
the shelf says so.

The owner's buttons, the row over the shelf, **Undo** and the button's own page are in docs/SHORTCUTS.md.

**Back** (`lib/home-history.ts`, `useHomeSteps` in `ui/home-keys.ts`). The browser's or the phone's Back closes the top
one: the walk, then the lamp, then the room, then it goes to the page before. Each of them is one step in the browser's
history, at the same address, with what is open written in it.

- From room to room, or lamp to lamp, the step is written over: going through all the rooms is still one Back.
- Closed by its key, the arrow, a swipe or Escape, its step is taken out again, so no Back ever does nothing. A page
  opened in the same moment waits until that is done (`navigate`).
- Forward opens again what was open. Coming back from another page or the tour, the room is open and the lamp and the
  walk are not. After a reload the whole home shows and the old steps are gone.
- Outside is no step: it closes the room. The installed app on a computer has no Back key; every panel has its own.
- A Clock form and Change room take their page's place, so each is one step too (`ui/use-card-step.ts`): Back closes the
  number pad first, then the form, and the page stays. Of cards on top of each other only the top one hears Back
  (`cardStep`).

**The keyboard** (`useKeyboardPlace`). A panel opened with a key gets the keyboard. Closed, the keyboard goes back to the
name, the mark or the line that opened it, as soon as that shows again. After Outside it is on Go inside, and the other
way round. A finger or a mouse moves nothing, so no ring is drawn for them.

**No 3D.** Where the browser can't draw the home, or its files did not come, one sentence says so with a large **Open
Rooms**. The names, the lamps, Move things, Inside, Outside and Walk in are left out; the scenes stay.

### The opening

`lib/home-show.ts`, `ui/HomeShow.tsx`. Once each time the app starts, a home with a building is first seen from outside
for 2 seconds, then the camera flies in for 2. A tap, a click or any key ends it at once. With *Reduce motion* it is not
played (docs/BUILDING.md "The fly-in").

## Pages

`pages.css`, `ui/Pages.tsx`.

- **Rooms**: a plate for each room with its photograph, switch, dimmer and lamps: two plates side by side on a computer,
  the photograph beside the lamps on a tablet where the card has room for both in its letters, else on top. Two plates side by side are the same line for line: photographs of one height, then the name, the
  slider and the lamps; what the card with fewer lamps has left over is shared by them, so its last line and its scenes stand level with the other's and there is no hole. On a computer every card has the same row at its foot: three scenes for that room alone, each with a
  small picture of what the scene is about there, blue for the one that is on (`RoomScenes`); the three come in together, and every key is as wide as the
  next. A card with fewer lamps than the one beside it has six where the room has six. The room's own photos open from a key beside its name, with its word (under the sign on a phone): nothing lies on the photograph. The
  dimmer has a small sun at one end and a big one at the other.
- **Scenes** says in words what is on where: "Evening is on in Living room. Dining has its own light. 5 rooms are dark."
  (`roomScenesText` in `lib/scenes.ts`), and a scene that is on in some rooms says so on its card. On a phone held upright the pictures
  come first: the sentence is only read aloud, and **New scene** stands beside the title. The pictures are as high as it takes for the end of the screen to fall through a row of pictures, never through their words (`--rows`).
- **Scenes**: every scene is a photograph of your own home in that light: the room it is made for, or the one you pick
  there. For the whole home each is seen from the spot that tells it best (`OF` in `lib/photo-plan.ts`): Reading is the armchair, Movie
  the television; in one room they all share a spot, so they can be compared. Evening is the sofa from its front. A laptop shows four in a row, every card one column wide, so all eight stand on its screen. The one that is on has a blue frame and says so. An idea says "Add" under its words. **Keep this light**
  is the last of the ready-made cards (`.scene-grid.all`): its picture is the room as it is now, and it
  saves how the lights are. The words say "pick", not "tap": a computer has no finger. On the screen the word is
  always "scene"; "mode" is only a name in the code and the API.
- **The mode editor** (`modes.css`): a plate on a computer, a sheet from below on a phone.

## Settings

`settings.css`. A list of rows on one plate; on a computer and a tablet on its side the page stands beside it (from 1024 px,
and on a phone held sideways); on an upright tablet and a phone there is one at a time (`SPLIT_QUERY`). The start checklist, People, the
questions before something goes (`ConfirmDialog`: the safe answer is blue, the other is red words), sounds. Each row's sign has
a quiet colour of its own. "My lamps now" is one line a room: what it does, the signs of its
lamps (`parts/LampSign.tsx`, the same as over the 3D home, each in its own light) and one switch; a press opens its lamps, each
with its own switch, one room at a time, so the page stays on one screen. On a tall screen the rows stand further apart.

## Maps

`maps.css`. Maps are dimmed after dark so they do not blind you; a photo from above stays as it is.

## Sign in, get the app

`account.css`. Sign in stands on the wall with a lamp above it. Before sign-in there is no home to ask for the sun, so
the light is that of the clock.

## Plan

`plan.css`. The Plan is a drawing lying on the plaster wall; its tools are keys on a plate. The picture of the rooms has
its own look (docs/LAYOUT-EDITOR.md). On a phone, pieces of furniture and lamps are picked from a low sheet, and the
whole plan moves up to stay in sight above it. On an upright tablet the panel stands under the drawing, not beside it.

## Import

`import.css`. "Use my own floor plan", the photo pages and the phone page at `/snap`: four numbered steps on the wall, one
plate at a time. While Lumen reads a plan, a slot fills once, in the longest time it usually takes; nothing slides round and
round.

## Photographs

Room and scene cards show the person's own 3D home. The app takes the pictures itself, on the device.

**What each shows** (`lib/photo-plan.ts`)
- A room: as its lamps are now (only what Hue has confirmed) under the sky of now.
- A scene or an idea: always after dark, so scenes can be compared, in the room you picked (on Scenes, the one picked
  there). For the whole home each shows in the room it is made for (`ROOM_OF`: work in the office, dinner at the table),
  the rest in the living room. A room that is not on the plan has no picture.
- Small pictures of one room (the shelf while you walk, the keys on a room's card) are all of that very room, never of another: a bathroom's
  Reading is not an armchair somewhere else. Each is of the thing the scene is about there (`NEAR`): the place to read, the desk or the
  worktop, the television, the sofa, the table. A room without one shows another part of itself: a piece of its own (`other`: the sink, the
  shelf), the room seen the other way (`across`), or its lamps; no two of the ready-made scenes share a view while there is another left. The large
  ones of one room on Scenes are all from one spot, to be compared. A card never keeps
  the picture of the room you left: until its own is ready it is a plain mount,
  and one finished after you left waits until you are back. These are 210 by 140 with fewer drawings and a
  made-up yard outside. Where the camera stands for them is worked out while the home rests, before you walk in (`ahead`), and they are made while the view you stand before is still getting finer (`house.refining`), the chosen scene's first. Until the
  last one is there all of them are the same plain mount (`usePhotosComing`), and then they come in together; while you walk nobody waits
  longer than three seconds: then what is there is shown, and the rest follow.
- Shown much smaller than it was taken (a card, a key), a photograph comes in at the size of its mount
  (`lib/photo-small.ts`): the browser's own shrinking leaves jagged edges.
- A scene with no lamp on in that room (`goesDark` in `lib/scenes.ts`) says what a press does: "Lights go off", with a small power sign, on its picture or under its name. On Home and while you walk it shows
  the room with its lamps off (All off's own picture, shown a little lighter so the room can be made out; nothing more is taken). Where the room is dark already such a key could do nothing (`nothingToDo`): on Home, on Scenes and while you walk it lies pressed in and says "No lamp for it" (in two lines on a phone's key, "No lamp" on a still smaller picture).
  All off has a power sign, and Night light a small moon in the corner (`SceneMark`): its picture is of the dim lamp, seen to be on in the dark room. On a small key of a room it leaves dark the moon is large and in the middle, so nobody takes it for All off. A lamp of the room's own, however low, is always seen to be on (`exposure`).
- A photograph has a key made of everything that can be seen in it. It is made again only when the key changes: a lamp,
  the furniture, a wall, or 5° of sun (about 20 minutes), a step of cloud. The whole night is one light.

**Where the camera stands** (`lib/photo-spot.ts`): in a corner or a doorway, 1.45 m up. Every spot is tried with a
coarse picture of plain blocks (`lib/photo-rays.ts`). The best one shows depth, the room's own things and its lamps, has
nothing right in front, and no bare wall or tall cupboard in the middle, and hardly any of a fridge or a wardrobe. The sofa is seen from its front, down to its feet, with a lamp of the room whole in the picture (a room's card is there to work its lamps) and no strip of a shelf beside the camera. The room's main piece (`MAIN`: the table, the bed,
the desk, the worktop, the bath, the bench in the hallway) stands whole in it, and the next room's things count against it.
A hallway is seen straight down it, at its bench and coats, from about two and a half metres (`downTheHall`): from a corner a
narrow hallway is only a wall. A picture of its lamps is taken from further off. Choosing takes a while, so it waits for the
home's own first picture and is then done one room at a time, between frames.

The lens is level and narrow (42 to 57 degrees, nearer for one thing), and the picture slides down behind it (`shift`), as an architect's
camera does: what stands upright stands upright. A spot with a wall along one side of the picture, or with a lamp cut in two by its edge, counts less.

**How it is taken** (`engine/photo/`)
- Under a mood you picked, the sun comes in at the room's own windows where the camera sees it lie (`sunFor`), as when you walk
  there. Live's sun stays where it really is.
- Where things meet there is a soft shade (`CONTACT` in `prints.ts`), worked out once from the surfaces in the picture.
- The room is drawn from a scene of its own, in the renderer Home already has: whole walls, ceilings, shut outer doors.
- It is drawn once for each light, in white: a little light from everywhere, the sky in three parts, the sun, and each
  lamp with its glow. Light that bounces off walls and floors is followed with a few hundred rays and added.
- Every scene is then only a sum of those layers, each times its colour and brightness. Fifteen scenes cost hardly more
  than one.
- The sum is lifted, white-balanced and curved like a camera does it, and kept as a JPEG of about 50 to 100 kB. By day the window is held back as a
  photographer does it: a front in the sun out there keeps its colour and its drawing, and what is in the shade stays as it was. What is outside
  has an exposure of its own, not the room's: it is as clear and as full of colour as when you walk there.
- Out of the windows stands what you see when you walk there: the home's own building round its yard (`BuildingView.lend`),
  and behind it the real street (docs/STREET.md) and the sky, all lent for a few drawings (`StreetHost.lend`) and lit as
  they are now, or as at night for a scene. A phone has the building without the street; where that leaves a gap, and for a
  home without a building, there is a made-up yard (`yard` in `prints.ts`): a row of houses, each with its own height, colour
  and roof, under a sky with a few clouds (`air`). The room and what is outside are developed apart and then mixed, so window
  bars have smooth edges, and the picture is sharpened a little.
- After dark the eye gets used to warm lamps, the more the warmer they are (`seenLamp` in `lib/photo-sky.ts`): a night light
  is a soft amber, never an orange fog. Coloured lamps keep their colour.
- The camera corrects a lamp's colour only half way, so a golden scene looks golden and Work looks cool beside it (`whiteBalance`).
- Light to read or work by, with its lamps near full, has a bright picture (`brightness`).
- A scene that sets its lamps low has a low picture (`dimness`): darker and warmer, as Movie really is. On a picture as small as a stamp only a night light may be that dark: a dinner at 15 % is lifted until a child sees the lamp and what it lights (`lifted`), and cool light to work by is brighter and whiter there than light to read by (`coolness`). Night light is only one
  small lamp, so its picture is of that lamp, all of it, in the bathroom (`OF_LAMPS` in `lib/photo-plan.ts`), not of the furniture. By day a lit shade is
  drawn stronger, or it would vanish before a white door, and a lamp's light on walls and floors is nearly lost in daylight
  (`lampShare`), as when you walk there.
- A TV's backlight shines on the wall round the TV (`halo` in `engine/photo/set.ts`), with the fall-off the 3D view's paint has.
- Every drawing is a hair off to one side, by chance: in step with the lights, edges stay jagged. Floors mirror less than
  in the 3D view, or a few hundred single directions of sky would bleach them.
- 1080 by 720 on a computer, 780 by 520 on a phone.
- Half-float targets, which iPhones can blend.

**When** (`ui/look/photos.ts`)
- Only for cards on the screen (Home behind another page asks for none), only while nothing else goes on: 450 ms after
  the last touch, in slices of 7 ms with a wait for the graphics card between them. Never while you take a step, drag or the
  page is hidden; standing still in a room is fine. Go to another room, and a picture begun for the last one is dropped.
- Several bare cards on the screen: each gets a quick picture first (few drawings, no street), so the row stands there in seconds.
  On a small card it is half as wide; on a large one it has all the points of the card (`mountWidth`), so it is never stretched. The small pictures of the cards further down come before a large one is made finer.
  The full ones follow, fade in over them, and are the only ones kept.
- Then it stops: 0 frames.
- What a home brings in after its first picture (the pictures of its surfaces, the models of its furniture) is waited for
  first, and asked for when Rooms was opened before Home (`Finer` in `studio.ts`). When some of it never comes, the
  photograph is good for this visit and is not kept.
- On a slow graphics card it uses fewer rays; when even that is too slow it waits 15 seconds (something else may keep the
  card busy), three times at most; then it stops and the mounts stay plain.
- A phone may take the graphics away from an app that is in the background. A photograph begun before that is thrown away
  and begun again, so a half-made one is never shown or kept. Three tries in a row without a picture, and it stops for
  this visit.
- `localStorage['lumen.photos']`: `off` (none), `quick` (small and coarse, for tests), anything else is on.

**Where they stay**: in memory and in this browser's own store (`lib/photo-cache.ts`), up to 30 MB, the oldest go
first. They are never sent anywhere and never logged. They are deleted at sign-out and when somebody else signs in, and
one that was just being made is thrown away.

**Until one is ready**, and where none can be taken, a mount shows a room out of focus
(`public/assets/ui/room-soft-1.webp`, 1 kB, made from a picture of the demo home) in that scene's own light, or in the light
of this hour on a room's card. Nothing shimmers, and nothing is drawn for it. A card says everything in words too, so a home that cannot take pictures loses nothing.

## Words

Plain, short, true. Whites are "warm white", "soft white", "cool white"; colours have the names of the beads
(`look/words.ts`). Numbers (percent and kelvin) are in the lamp's own panel, the room's sheet, the owner's buttons and
behind Details on a scene's card.

## Installed on an iPhone

iOS 27 gives the installed app the whole screen only when the page is as tall as the screen; with `height: 100%` alone it takes the
height of the clock away at the bottom, and the tab bar hung that far up. So the page under the app has `min-height: 100lvh`, and
the app itself (`#root`) is held at the four edges of what is really seen (`position: fixed; inset: 0`, `base.css`). Never give `#root` a height
in `lvh`: that was tried and taken back, because one launch in ten cut off the tab bar (`web/test/look-contrast.test.ts` keeps it out).
Held at the edges it follows the screen, whatever iOS says; checked with 12 cold starts in the simulator. Should anything be left under it, it has
the bar's own colour (the root's and the body's background, `shell.css`). `web/e2e/installed-phone.spec.ts` looks at the pixels, with
a clock of 62 px and a swipe line of 34 px.

## Files

| File | What |
|---|---|
| `web/src/styles/light.css` | tokens: day, sunset, night, sizes |
| `web/src/styles/base.css`, `parts.css` | the wall, words, the parts |
| `web/src/styles/shell.css`, `home.css`, `pages.css`, `modes.css`, `settings.css`, `maps.css`, `account.css`, `plan.css`, `import.css` | one per area |
| `web/src/styles/motion.css` | every keyframe (docs/MOTION.md) |
| `web/src/styles/tour.css` | the tour's own colours and parts |
| `web/src/styles/app.css` | the list of these files, then walking, window views and the building page |
| `web/src/ui/look/` | light, glow, names, make room, words, the photograph maker |
| `web/src/ui/parts/` | `Opal`, room parts, `Photo` |
| `web/src/lib/make-room.ts`, `photo-*.ts` | the sums |
| `web/src/engine/photo/` | `set.ts` (the scene), `studio.ts` (the light layers), `prints.ts` (the darkroom), `ui-hooks.ts` (where things are on the screen, moving the picture) |

Tests: `web/test/ui-light`, `glow`, `name-places`, `make-room`, `words`, `look-contrast`, `photo-rays`, `photo-spot`,
`photo-sky`, `photo-plan`, `photos` (when they are made); `web/e2e/look.spec.ts` (every screen in every light),
`web/e2e/photos.spec.ts` and `web/e2e/home-show.spec.ts` (the opening, and a room on Home).

## Credits

- Plaster001 by ambientCG (https://ambientcg.com/a/Plaster001), CC0 1.0. No credit is required; it is given gladly.
- Everything else is made by code. Every source is in the root `CREDITS.md`, which Settings, Credits shows.
