# Your building

Lumen opens on the real building your home is in: the whole house as you would see it from the street or from the air,
with brick, plaster and stone, a roof with chimneys, and windows with rooms behind them that light up at night. Tap your
home and the camera flies into it. Code comments cite this file as `docs/BUILDING.md`.

**Drawing:** `docs/drawings/building.html` (UI-BD-001: the building view on a computer and a phone, the
**Your home** button and **Inside** and **Outside** switch, and the Settings → My building
screen; `building.png`) and the motion film `docs/drawings/building-motion.html` (the fly-in). They show the screens
and the buttons; the house itself is drawn there in its first, plain look.

## What the owner sees

| Where | What |
|---|---|
| Home tab, when the app opens | **The whole building** (the default view): the house itself, by day and by night, on the ground around it |
| A tap on your home (its floor, walls or windows, or the **Your home** button over it), or **Inside** in the top bar | The fly-in (below), ending in the 3D home |
| **Outside** in the top bar, inside your home | The same flight backwards |
| Settings → Sun and weather, saving your place | Lumen finds your building and the street round it, and asks the two things only you know ("Saving your place", below) |
| Settings → **My building** | Choose the building on a map, say how many floors it has and which one you live on, and put your home in the right place inside it |

Without a chosen building nothing changes: the Home tab opens on your home exactly as before, and there is no
**Outside** end of the switch.

In the building view the lamps' buttons, the room names, **Move things** and **Walk in** are hidden
(they belong inside); the time of day, Live and the scene bar stay (a scene still lights the whole home).
Choosing a room from the Rooms page while the building shows flies straight into that room.

## Opening Home

Once each time the app starts, Home opens like a film (`web/src/lib/home-show.ts`, `web/src/ui/HomeShow.tsx`): the
building settles (2 s), the fly-in lands straight above the plan under a soft blue wash (2 s), the plan holds for half a
second, the walls rise (2.4 s) and the rooms fill in as the camera comes to Home's own view (1.8 s). Without a building, or
when Lumen opens on *Just my home*, it starts on the plan (held 0.9 s). A tap, a click or a key skips to the end. With
**Reduce motion** there is none. The moves are the light part's (docs/LIVE-SUN.md "The fly-in"). Home ends in its own house,
cut open at its floor, with the street round it: the navy grid is only in the tour (docs/TOUR.md).

## The fly-in

- 2.4 s, one eased move (`web/src/lib/flight.ts`, `light/cut.ts`). It moves from the first frame and slows gently into the
  end. **Your home is what you look at all the way:** the look is on it well before halfway and the zoom runs a little ahead,
  while the camera keeps the building view's slant for longer (so walls stand upright) and turns evenly to the home view. Halfway the home is the largest thing in the picture, with its courtyard and the crossing beside it. On an upright phone it turns and looks down a little sooner, and looks a little to the side on the way, so that no corner of the home leaves the picture (`flightPose`, `tall`, `ASIDE`). The nearest thing drawn moves off with the distance (`nearFor` in `engine/camera-fit.ts`), or tiles and the plaster under them would fight for the same pixels from afar. The way
  out is the same way back. The tour's own flight goes through a point high over the home instead (`hoverPose`).
- **The house opens in one piece** (`BuildingView.setFade`, `HouseModel.setOpen`). You see the whole house for the first sixth
  of the way (0.4 s). Then all from your floor's line up, whole windows, balconies and roof, goes 5 m up
  and fades in half a second, so well before halfway your lit rooms lie open. There is no height in between, so nothing is ever cut through. A house lower than your floor
  keeps its roof. Only the outside of what fades shows (a depth picture of it is drawn just before: five more draw calls
  for that half second). Going out runs it backwards. Reduce Motion: at once.
- **What you see then is the same house, lower** (`house/low-roof.ts`): round your home stands the house's own roof, let down
  onto your floor's line and pressed to under a metre. The same slopes in the same sheet metal, the same top and the same
  chimneys, by the same shaders by day and by night, so the house seen from outside and the open one are one building. It is cut
  out round your rooms; no dormers, no lift house, and nothing that stands on it comes nearer than 1.3 m to them. One mesh.
  A house whose roof is flat has a flat one here too (`house/section.ts`): felt in welded lengths, a low stone edge and one fine line
  where a wall between two flats runs, and on each flat's piece a low rooflight and a pipe. So has every house without a graphics
  card, in plain colours.
- **The tops of the home's own walls** are drawn in the sky's even light alone (`materials/palette.ts`, `M.wall`), never in the
  shadow of the wall's own full height.
- **Your home keeps its piece of the front** (`house/front.ts`): the plaster, window trim, corner stones and glass of your floor
  stand right before your own outside walls, as high as those: cut low towards you, whole on the far side. Their foot goes 12 cm
  down over the wall under them, so there is no line between the two. At night a window there is lit when its room's lamps are on. A course runs round it at its floor, with its shade on the wall below, and the low roof lies in a soft shade where it meets the home's walls. Two draw calls. Not
  without a graphics card, and not while you walk inside.
- **The Your home mark** ends on one of the home's own windows (`BuildingView.markToward`): the one you see most of from where you
  stand, so a wide one that faces you, never a narrow one round the corner. It stays on that window as long as it shows, and it never
  changes in a flight, nor as one starts. It goes along on the way in, as a mark you cannot press: as the house opens it comes down
  and ends in the middle of your rooms, and it stays until the lamps and the room names take over. The hint about clicking a lamp waits for
  those too.
- **It can stay instead of fading out** (`BuildingView.stays`): then your home stands on the open house, on its ground. While
  you are inside at eye height, `lookOut` lets the whole building stand round you, but for the piece of wall right before
  your rooms, with its windows: so your windows look at the wing or the house across the yard, and the sun comes in by them
  alone. The walls you are behind are not drawn either (of those only odd edges would show), so a window that your plan has
  where the building has none looks past it, not at its insides. For the view from above `lookOut` is off, or the building
  would hide your home.
- The home's shaders are built ahead (`web/src/engine/compile-wait.ts`, not three's `compileAsync`, which throws
  from its timer when a material it waits on is thrown away by a new building or photo).
- **No jump:** the home view's zoom-out limit is lifted while the camera flies (kept, it pulled the camera in on
  the flight's first frame) and set again when it lands.
- **Another building:** choosing another one, or moving or resizing this one by more than a fifth, while the
  building view shows frames it afresh.
- **Never through a wall:** each frame the camera is lifted to at least 6 m over the walls that still show
  (`flightFloor`, `web/src/lib/facade.ts`); outside the outline that floor falls away at 45°, so the path bends
  smoothly over the parapet and never cuts through a wall or the roof.
- **Lamp buttons and room names wait** until you are inside: they are hidden while the building still stands
  round the home (fade over 0.12).
- **No stall:** the flight's shaders are built before it (`compileAndWait`) and two moments of it are drawn once into a
  corner of the canvas with nothing culled, the house solid and the house see-through (a graphics card builds code for
  each), and again whenever the time of day, the building or the photo change (they change the shaders). Then the whole
  house's own shadow is drawn again. Measured on a laptop with shaders it had never seen: no frame of the flight over
  22 ms.
- **The first flight out, when Lumen opened on *Just my home*:** the house has never been drawn, so its shaders are built
  when it is asked for (`readyHouse`). The camera leaves at once; the house comes in as soon as it can be drawn (about a
  third of a second), and on a slow device your home stays in view until then. That first time two or three frames take
  0.1 to 0.2 s; after it every flight is even. The same when the light changed while you were inside (day to night).
- A drag during the flight stops the camera there (as every flight does); the fade still finishes.
- **Outside, the camera looks a little lower the nearer and the lower it is** (`camera-fit.ts` `aimDown`): what the scene bar would hide is
  the foot of the building and its pavement. The whole building on screen: at its middle, as the flight leaves it. On an upright phone
  the camera stays a little higher (`LOWEST`), or the roof across the street hides the street.
- **The cut is a real section** (`house/front.ts`): one stone coping lies on all the home's outer walls, over the plaster's edge and over the bricks, with broken edges, a small overhang, mortar joints and the shade it throws. At a corner where a whole wall meets a low one, the whole one ends in one straight cut from its stone down to the low one's: nothing stands in between (`frontTops`). The ends of walls are plastered (`MARK.sawn`: the side that looks into the room), at a corner over the end of the home's own wall too, so an end is one colour.
- **From the street** the whole house stands between the bars (`fitUpright`, camera-fit.ts): the lower the camera, the further off it stays, so no roof is behind the keys. From the air the camera rests where the whole building, with its chimneys and lift house, just fits under the keys (`holdWhole`); zoom in further and it goes as near as you like. The home's sign stands clear of the chimneys (`signOff`, lib/hotspots.ts), up on a longer pole first, or a little aside with its pole and foot: the pole is always at its middle. It never touches the sun's line: in a low window, where there is no room between that line and the photo's credit, a sign that is clear of the credit sideways may stand as low as the shelf. On a very small phone held sideways the keys outside are one row, each its own size, and the sun's line stands at the right under them.
- **Reduce motion:** no flight and no fade, a cut to the end.
- The engine draws only while the camera or the fade moves: the building view, standing still, draws nothing
  (CONTRACT §6).

On the way the camera stands up to 1.7 times as far off as it looks, with a lens as much longer (`lib/flight.ts` `flightLens`):
the home is as large in the picture, but its walls stand up instead of leaning outward. At both ends it is the home's own lens.
A room's name that has no place in its room yet stays away until the camera has landed, rather than hang far off on a line.

## Saving your place

Saving where your home is does the rest, without a visit to My building (`lib/place-auto.ts`,
`ui/settings/PlaceFinding.tsx`). It starts from a press only: **This is my home**, **Save location** or **Use this
device's location**.

- **Said first.** Above those buttons stands, in plain words: the two numbers of the place are sent to
  OpenStreetMap's free map server (`overpass-api.de`), Esri is asked for the photo of the area, and the name and the
  address are not sent. In the demo it says that nothing is sent to the map. A screen reader hears it with each button.
- **Progress.** A card, **Setting up your home**, lists four steps with a word each (Done, Working…, Your turn, Next):
  your home's place, your building, floors and colour, the street around you.
- **Your building.** The same question to the map as **Find my building**. The house under the pin (or the one within
  10 m, with no other within 15 m) is taken. Where the map holds that house as several parts (outlines that touch),
  it asks **Which part is yours?**; where it cannot tell between houses, **Which building is yours?** Both show the
  outlines, north up, drawn from the answer already there (no map is loaded), and one tap picks. Houses in a row
  touch too, so the words say only that the parts are built against each other. **Choose it on the
  map** opens My building, and **Not now** leaves everything as it was.
- **Floors and colour.** The floors start as in My building. **What colour is your building?** has seven swatches and
  **Not sure**. Nothing is picked for you unless the map says the colour (`building:colour`, the nearest swatch, and it
  says so), and **That's my building** waits for an answer. A place file that holds your house brings its own colours,
  so then it is not asked. **Not this one** goes back to the outlines. The two brick colours are painted deeper
  than their swatches, or the daylight turns red brick pink.
- **Where the rooms go.** By the dot, and inside the chosen outline: where the dot is on the other part of the
  house, on the street or close to a wall, the rooms are moved the shortest way in (`homeShift`).
- **The street.** Asked for at once after that press, as **Find the street around my home** does (docs/STREET.md
  "From the map"). If it does not come, the card says so and the building stays.
- **North.** The save never turns north, and never counts it as set: the map says where the walls are, not which way
  your rooms face inside them. The card says to turn them in My building, which sets north.
- **A building already saved** under the new pin (within 10 m of its outline) is kept as it is: only the street is
  looked for, and **Choose it on the map** stays offered. Moving the pin elsewhere starts again.
- **By hand meanwhile.** A building saved or removed in My building while the card still asks ends the card:
  its answer never replaces that.
- **Errors** are the two of **Find my building**, with Double Buzz, **Try again** and **Choose it on the map**.
- Leaving the screen does not stop it; the card is there on the way back. A reload forgets the card, not what was saved.

## Settings → My building

Needs the home's place (Settings → Sun and weather). Without it the screen says so and has one button there.

1. **Find my building.** The map (a photo from above, Esri World Imagery) opens on the home's pin. The button
   asks OpenStreetMap (through the Overpass API) for the buildings within 60 m: only when pressed, once per press.
   Each one is drawn on the map and listed below it as a big button ("Building 1 · 6 floors · about 24 × 12 m");
   the one under the pin is picked first, and the map zooms to show them all. A tap on an outline or a button
   picks another. Asking again with a building saved keeps how it was placed when the map still knows it.
2. **Floors.** "How many floors does the building have?" (1..200) starts from OpenStreetMap's `building:levels`
   (or its `height` ÷ 3 m). When the map doesn't know, it starts at 4 and says: "The map doesn't say. Count the
   floors and set it here." "Which floor is your home on?" counts up from the ground: "On the ground floor",
   "1 floor up", "2 floors up"… (the same in every country, unlike "first floor"). Each is a − / + pair of 48 px
   buttons around the number. Under them, **What colour is your building?** (the swatches of "Saving your place");
   not shown when your place file holds your house.
3. **Put your home in place.** Your home's rooms are drawn on the map in the accent colour. Drag them (mouse or
   one finger), or use the arrow buttons (50 cm a press) and **Turn left / Turn right** (5° a press, less when
   your walls come level with the building's longest wall on the way: a compass is easily some degrees off), until they
   sit where your home really is in the building. Turning starts from the north already set (Settings → Sun and
   weather, or the Plan's compass) and is the same thing: turning here sets north too.
4. **Save my building** keeps it (Screen Tap). **Remove the building** asks first, then forgets it; Undo brings it
   back (Ctrl/Cmd+Z, like any layout edit).
5. **When Lumen opens, show** *The whole building* (default) or *Just my home*. Kept on this device only
   (`lumen.startView`), like the sky choice.
6. **Find the street around my home** asks OpenStreetMap for the houses, streets and trees around it, once, after a
   press (docs/STREET.md "From the map"). **Forget the street** takes that back.

Errors, in plain words, with Double Buzz: "Lumen couldn't reach the building map. Check the internet and try again."
(network, timeout, a busy Overpass), and "No buildings were found right here. Check that the pin in Sun and weather
sits on your building." (none within 60 m).

## Against the outside wall

A flat's windows are in the house's own walls, but the saved placement comes from a pin and is often some metres in,
which drew the home as a box set back on the roof. So the 3D view stands it against the wall (`lib/seat-home.ts`):

- The home's windows in outside walls say which way it looks. With no window drawn, its outside walls do. A window
  in a slanted bay side says nothing, and a balcony counts as outside, so it hangs out like a real one.
- The building is moved under the home until the window wall is flush with the outline's wall that faces the same way,
  a courtyard's too. Pieces of outline under 3 m (cut-off corners, jogs) are no wall to stand against.
- A corner flat then slides along its first wall to the second (within 8 m, and only one that runs square to it).
- A building that stands askew (the compass was off, up to 35 degrees) is turned to stand square. North and the sun
  turn with it.
- A home already within 15 cm is left where it is, and a place file drawn on the plan is never moved.

It is only how the home is drawn: nothing saved changes. In **My building** the arrows still choose where along the
wall the home sits, and a move towards another wall puts it against that one.

## Your balcony

A balcony right before the home's own rooms reads as the home's, on whatever floor it hangs. So it is drawn only when
the plan has a door out to it (`house/build.ts` `yours`): one in a wall that runs along the facade, just behind it, with
no room indoors on its far side (`build.ts` `doorWays`; a room drawn as a balcony counts as outdoors). A wide door
needs only half a metre of itself at the balcony. Without one the whole column is left out and the windows stay; a
door-high one becomes an ordinary window. The neighbours' balconies stay.

## Where the data comes from, and what is kept

| What | From | When | Kept |
|---|---|---|---|
| Building outlines, floors, height, roof shape, colour | OpenStreetMap, through the Overpass API (`overpass-api.de`, ODbL) | Only when **Find my building** is pressed, or your home's place is saved | The chosen outline, in plan metres, in the layout (below). Names and addresses from the map are never kept |
| The street round the building (docs/STREET.md) | OpenStreetMap, the same server | Only after your home's place is saved, or **Find the street around my home** is pressed (and only when no place pack brings a street). The yes is kept with the home, for that building, so every device has it | On this device for 90 days, without names or addresses |
| The photo from above | Esri World Imagery tiles (`server.arcgisonline.com`) | Settings map, and once per app start in the building view | Not by Lumen (the browser's own cache) |
| How sharp Esri's photo is there | Esri's source table (`World_Imagery/MapServer/identify`, the same host) | Once per app start in the building view | Not kept |

- **Esri:** the World Imagery tiles may be shown in an app with their credit visible. Lumen shows
  "Photo: Esri, Vantor, Earthstar Geographics, and the GIS User Community" (the credit Esri's item page gives
  today) on the map and in the building view, and "Building outline ©
  OpenStreetMap contributors". Esri's terms are for the owner's own, non-commercial use here; a commercial
  Lumen would need an ArcGIS Location Platform key and is out of scope.
- **Not Google.** Google Maps' and Google Earth's satellite images may not be downloaded, cached or used outside
  Google's own map (Google Maps Platform terms, "no scraping" and "no use outside a Google map"), so Lumen never
  uses them.
- The browser asks Overpass and Esri directly (no Lumen server in between, nothing logged). They see the home's
  rough area (the coordinates it is asked about, 4 decimals, about 10 m), the same as the address search already
  sends to OpenStreetMap. No cookies or credentials are sent.
- Nothing about the building is hard-coded or committed: it is fetched at run time from the owner's own saved
  place. The demo home's building (below) is made up.
- Site rules: `img-src` allows `https://server.arcgisonline.com`, `connect-src` allows `https://overpass-api.de`
  and `https://server.arcgisonline.com` (the source table)
  (`infra/site.tf`). The desktop app opens the live site, whose own policy applies; its offline page loads
  nothing from the network, so its policy is unchanged (docs/DESKTOP-APP.md).

## The data (CONTRACT v1.13)

`HomeLayout.building` (optional), all in plan metres, the same frame as the rooms:

- `footprint`: the building's outline, `holes`: its courtyards. Turned and moved so your rooms sit inside it where
  they really are.
- `levels`, `levelHeight`, `floor` (0 = the ground floor), `roof` (`flat` or `pitched`) and `roofHeight`.
- `origin`: the plan point where the home's saved place (`site.lat`/`lon`) is. The ground photo is pinned there,
  turned by `site.northDeg`, so the photo and the outline always agree.
- `osmId`: where the outline came from (`way/123`), for the credit.
- `colour` (CONTRACT v1.26): the walls' colour as the owner said it (`#rrggbb`). The house drawn without a HouseSpec
  takes it: brick for the two brick swatches, plaster or render for the others (`engine/house/auto.ts`).

Keeping things in step:
- Turning north (Settings → Sun and weather, the Plan's compass) turns the building and its `origin` about the
  middle of your home by the same angle: the building stays put in the real world and your home turns inside it.
- Moving the home's pin moves `origin` with it, so the photo still lies under the outline.
- Once saved, the building needs no further Overpass call: the outline is in the layout. The street round it is asked for
  only after a press that says so (docs/STREET.md "From the map"). Picking another building
  asks Overpass again.

## How it is drawn

`web/src/engine/building.ts` puts three things round your home: the house, the ground and a soft shadow where they meet.

- **The house** (`web/src/engine/house/`) comes from a HouseSpec: a file that says what the house looks like. When your
  home has one it is used; otherwise one is worked out from the outline on the map.
- **The ground:** the photo from above, in two layers, on plain worn paving that reaches past them. A sharp one **centred
  on the building**, at least 40 m past its corners and grown in 10 m steps while its tiles last (up to 230 m), at zoom 19
  where Esri's own photo is finer than a zoom 18 pixel (city aerials, about 0.3 m and better), else zoom 18; when that
  needs more tiles than it may have it keeps the zoom and covers what fits, never less than the building plus 10 m. A wide
  one 420 m out, one zoom coarser and never coarser than 17 while it fits (`photoLayers`); it is sized first, the sharp one
  takes the rest of the tiles. Esri's source table says how sharp its photo is (`photoZoom`); without an answer, zoom 18.
  Each layer fades softly into the next and the wide one into the sky, with rounded corners, so there is no hard square
  edge. Tiles (`TILE_BUDGET`): up to 64 sharp and 49 wide on a computer (113 in all), 36 and 49 on a phone (85 in all), 16
  each (zoom 16 and a 300 m wide layer) on the low quality path. The far plane reaches past the widest ground from as far
  out as you may zoom, so the ground never ends in a hard line.
- **The ground is lit like the house**, by the same sun, sky and street lamps, and the house's shadow falls on it.
- **Grounded:** a contact shadow round the foot, 0.48 dark at the wall and gone 5.5 m out (`contactStrip`: bands of a
  strip, not a picture, so it is as sharp from 300 m as up close).
- **A flat roof made from the map** takes only its colour from the photo from above, when the sharpest layer that covers
  all of it is a real photo. The photo is read very coarsely and mixed with the roof's own felt, and chimneys and vents
  stand on it, so no blurred picture lies in the roof.
- **Credit:** Esri's credit and the outline's sit on a quiet, nearly solid plate at the bottom left, readable
  (4.5:1 or better) over any part of the photo.
- **Your home button** stands over the roof. A thin stem comes down from it to the wall between the middle of your
  rooms and the camera, on your own floor. Your own windows are warmer and brighter than any
  neighbour's, by day a little too (`house/material.ts`, `mine`); nothing is drawn on the walls. The camera looks at the building from your home's side.

### How it is built

`build.ts` turns the spec into triangles once: 20 ms on a laptop for the demo house (49,000 triangles). Walls are cut round
their openings, so a window really sits back in the wall; mouldings, sills, frames round the windows, corner stones, bay
windows, balconies, dormers and chimneys are real shapes that throw real shadows. A dormer is cut to the big roof where the two
meet (`dormers`): valleys, metal turned up along its cheeks, boards along its gable; one too high for the roof falls to it towards the
back. The sheets of a slope are laid in whole numbers from its corners, so their seams meet at the hip, under a rolled edge; along the flat top lies a cap folded from the same metal. Vents and
chimney pots are turned shapes, smooth all round (a chimney's `pot`: what its pots are made of). A `walkway` is the sweep's narrow bridge of metal grating, on feet, with the shade it leaves on the felt. A `box` of 1.5 m and wider is the lift's house: ribs over the joints of its sheets, a door with a frame and a step, a grille on the other sides, a low roof of sheet metal with a vent (`boxKit`); a small one has slats, a hatch a pane in its lid. Without a graphics card there is none of that, no walkway, no open sash, no flowers and no lamp on the wall. The house is four pieces (the floors below
your home, your floor, the floors above, the roof), each with its walls and its openings: **seven draw calls** at most, nine
with the ground and the contact shadow, before the photo's layers. Under 80,000 triangles, a tower and a huge block too
(`web/test/house-build.test.ts` holds it to that).

It is built anew when the building, the rooms, north or the house's data change. While another page shows (a drag on the Plan
changes the rooms with every step) it waits and is built once, when Home shows again; the new one takes over the pictures of the one
before, so nothing is fetched twice.

The home's floor lies at y 0, as everywhere in the engine, so the home inside never moves.

### The HouseSpec

`web/src/lib/house-spec.ts` is the format, version 1, with its checks. It is plain data in metres, general enough for any
European city house:

| Part | What it says |
|---|---|
| `frame` | Where the outlines' zero lies and which way they point: on your plan, or on the map (metres east and north of the home's pin) |
| `ground` | The pavement's height at the front door. A street around the house lies at this height, not at what the saved floors and floor height work out to |
| `materials` | Named surfaces: a kind (`plaster`, `render`, `brick`, `blocks`, `ashlar`, `rustic`, `granite`, `tiles`, `seam`, `felt`, `plain`), a colour, for brick the joints' colour, and `glow` (0 to 1) for one that is softly lit at night |
| `windows` | Named openings: a window, shop, door, gate, garage or louvre, with its size, arch, sashes, bars, colour, the band round it and its sill; `flowers`: some of them have a box of flowers; `lamp`: a lamp on the wall over it |
| `bodies` | The houses: a house on the street, its wings, one in the yard. Each has an outline, courtyards, the height of every floor, a front for every wall, mouldings, corner stones, rain pipes (`pipes`), a roof and what stands on it |
| `home` | Which body your home is in, which windows are yours, and (`seen`) which way out to look at the house from at first. Your floor is the one saved in the app, never the file's |

A **front** is bands of material from the foot up, panels over them, windows as grids (every x on every z), bay windows
(square, slanted, pointed or round) and balconies (out from the wall or sunk into it, with bars, a metal sheet or a wall in
front, a handrail over it and ends of their own make). A front may also have `signs` and `access` (below, "Shops").
Everything on a wall is placed as you see it standing in front of it: x from its left end, z up.

`cleanHouse` checks a file before anything is built from it, whoever wrote it: it keeps only what the format knows, within
limits (`HOUSE_LIMITS`: 8 houses, 3,000 windows), and answers in plain words what is wrong with the rest ("a window at x 4.10
sticks out of a wall 3.90 m wide"). It never throws. `seatHouse` puts the house on the building picked in Settings: a house
drawn on the map is moved onto that outline (a pin can be some metres off, the walls not); when the two are not the same
building (30 % bigger or smaller, or 40 m apart) the spec is left out and the house is worked out from the outline.

**A real home's file is private.** It says exactly where a home is and what it looks like, so it never goes into this
repository: the app gets it at run time (`house.setHouse`, CONTRACT v1.24). Only the made-up demo house is in the code.

### Without a HouseSpec

`auto.ts` makes a believable house from what the map knows: outline, courtyards, floors and kind of roof. A number made
from the outline picks the rest, so a house looks the same every time and its neighbours look different: old plaster with
stone round the windows, brick, or a newer rendered block; shops on the ground floor of some; a small house with a tiled
roof, a coloured
front door with a lamp or a little roof over it and a plain door at the back; a tower with big plain windows. A long front (the front door's wall, 27 m or
more, three floors or more) has a door about every 18 m, one for every stair. The kind of roof is the map's: a pitched one
stays pitched round a courtyard unless the wings are too narrow to carry it. Windows are divided in one of a few ways, and
some houses have flower boxes. An old street front of four floors or more is dressed by the same number: bay windows
one in from its ends or one in its middle, an iron balcony over the door, stones at its corners, arches under the cornice. A
newer house has balconies in columns, a plain oblong under a pitched roof mostly has gables, an old one dormers. The front door is on the street wall the first view looks at. A big block (700 windows
or more) has plain windows without stone, and a huge one about 1,500 windows. A tower of very many floors and walls, where
each wall's one column would come to more than the 3,000 a house file holds, leaves its narrowest walls blank, the ones
about as wide spread all round it, and never the front door's. It is a guess: a believable
house of that size, not your house.

### The demo house

`demo-house.ts`: a made-up block of about 1900 round a courtyard, on the demo building's outline. On the main street stands
the front house: ochre plaster with cream stone round the windows, cut blocks and shops at the bottom, an arched front door
under an iron balcony, bay windows with copper tops, a red-brown sheet-metal roof with dormers (the wing's is dark grey). The demo home is behind it, on
the third floor of a six-floor wing at the back of the yard. Its living side looks across the yard at the lower front house and the
sky over it, and every window of the home has its opening in the wall, on every floor (a test holds that). On the back street, under the
home, a name stands over the ground floor (Quillmoss Paper), with a garage and a code panel by it; you see them from
the air with the home open. It is nobody's
real house, and every name on it is made up.

By day the walls in the shade are also lit by what the sunny ground and walls opposite send back (`setHouseBounce` in
`house/material.ts`, set with every sky): less of it lower down in the yard, none at night, and none without a graphics card.

The yard (`building.ts`, the mesh `ground-yard`): slabs along the walls, gravel and a round lawn, for every building with a
courtyard, until a real photo from above shows it. The grain of the three is made in the shader and melts away with distance.

### Materials

Each kind has two pictures, its tone and its relief (`web/public/assets/facade/v1`, 1024 px, and 512 px in `s/` for phones; a phone's reliefs go in at 256
and the low quality path); the house's own colours go on top. The shader (`material.ts`) adds what a photo of one square metre
cannot: slow patches, mended plaster over metres, dirt splashed up from the pavement, hollows that see less sky, pale and warm fields metres wide and less daylight low down between the houses. Plaster is one coat: its colour hardly changes over a metre, what you see is its
grain, in two sizes that go before they are smaller than a pixel; what the pictures have wider than a hand is taken out, or it would come back as blotches every two metres. Rain leaves its dirt only where it runs: at a few joints
of the cornice, one end of a sill now and then, a leaking pipe, the ends of a balcony. Each is a strip of its own (`house/build.ts` `tear`), as wide, long and strong as it happens to be; most of a front has none. Under sills and eaves thin threads of dust run down (the wall's own shade says where). Cracks start at a window's corner and nowhere else (`cracks`, at most 80 a house): short, slantwise, broken, never of one width. Round every surround, under every sill and behind every rain pipe lies a narrow strip of
the wall's own plaster in the dark of that corner (`house/build.ts` `contact`). A pale sill or cornice in the shade
sees the walls round it (`hsOntoLedge`), or it would be dark blue. On a sheet-metal roof it draws the standing
seams, broad soft weathering over all of it, runs of dirt from the laps and soot below the chimneys (`hsStacks`); one sheet is only a shade off the next, and from far off not even that; on felt the welds, patches and dried puddles. Together
they are 2.1 MB in the big size and 0.6 MB in the small one, and a house fetches only the kinds it has (the demo's eight:
1.4 MB or 0.4 MB). They are fetched once the 3D view is there and go into the graphics card one a frame, so they never hold
the first view or a flight up; a picture that does not come leaves its material the plain colour. They are plain `<img>`
WebP from Lumen's own site, so the security header stays as it is, and the service worker does not fetch them ahead.

All are free to use without conditions (CC0). Credits (also in `web/public/assets/facade/credits.txt`):

| Kind | From |
|---|---|
| plaster | "White Stucco", Amal Kumar, Poly Haven |
| render | "Plastered Wall", Amal Kumar, Poly Haven |
| ashlar | "Stone Tile Wall", Charlotte Baglioni, Poly Haven |
| rustic | "Stone Wall 05", Charlotte Baglioni, Poly Haven |
| felt | "Tarred Gravel", Dimitrios Savva, Poly Haven |
| granite | "Granite 002 B", ambientCG |
| tiles | "Roofing Tiles 006", ambientCG |
| seam | "Metal 038" (its grain; the seams are ours), ambientCG |
| brick, blocks | made by code for Lumen |

### Windows

One flat pane fills each opening, and its shader draws the rest: the frame, sashes and bars, sharp at any distance; the
glass; and **a room behind it** (one ray against a box: walls, floor, ceiling, furniture, a picture, a plant, curtains or a
blind, a lamp). Every room is a little different, picked by a number of its own, and the same every time. A shop has shelves
full of goods, a gate shows the passage and, past its end, the yard with the house across it, a door is a door. A glazed
way in (a door with a low bar across) has a rail at the lock, a steel pull and, behind the glass, **the stair hall**: a
stone floor, a painted dado, post boxes on one wall, the stairs going up at the far end and a lamp overhead
(`hwHall` in `material.ts`).

**The door step.** The house file gives a door's foot by the street's ground, and the pavement lies a kerb (12 cm) over
it. A door, gate or garage whose foot is under the pavement starts at the pavement, on a worn step, and its top stays
where it was; one up a step or two is left as the file has it. The nominal ground is one number while a street slopes: a
way in whose foot the file puts under it stands downhill, and rises by the kerb only, so it neither floats nor grows
short. A way in at the pavement, raised onto it or given there, has the floor of its reveal 8 cm under its foot (`SUNK`):
in one plane with the paving drawn under it the two would flicker, and on a slope a step close under the foot shows at
the downhill corner. The wall below the opening stops at that floor, or it would stand across the way in. The gap this leaves under the leaf and at the foot of
both sides is closed.

**A sign box.** A panel of one plain colour, 1.5 m wide or more and 0.3 to 1.2 m high, is a sign's box with nothing
written on it: it stands 8 cm out of the wall in a dark rim, made of two or more sheets (`signBoard` in `build.ts`). The glass mirrors the sky above, the houses across and
the road below, softly. By day the rooms are dark, and the glass mirrors more the flatter you look along it; every pane hangs
a hair its own way and has some of the sky in it, more near its top; looked down on from the air most show the dark street instead, and only a few still catch the sky.
Some windows have a blind, plain or in slats, pulled down as far as it happens to be, some curtains, some nothing. Of the windows with two sashes about one in seven stands open (`OPEN`, `AJAR` in `mesh.ts`: the
window's own number says so; the sash is two flat panes more), never on the home's floor. The lintel and the sides keep daylight off the frame and the glass. The sun and the lamps are never mirrored, so nothing glints.

Looked at out of the home's own windows (`hsOut`) no opening across the yard is a bare hole: many have a thin net over the lower half,
the ones without get a pair of curtains at their sides, and there is a room behind to look into: its back wall, its shelf and the curtains'
edge can be told apart. The glass is two panes: it mirrors about an eighth straight on, more at a slant, and one sash in four hangs so that it
catches more. In it the sky ends at a roof with a chimney, bent by the old glass, over the yard's own wall. A dark line of putty runs round each pane.

**What the weather does to the stone** (`WALLS`): every length of a surround, a corner stone or the cornice has a shade of its own, with soot in soft runs.
What lies open to the rain (the top of the cornice, a hood, a sill) is covered with folded zinc: bare plaster there was a white band round the house.
At night the town's sky lies on it, low down too: zinc is dark, and without that light it was a black line round every floor. With the home open the walls round it also keep a warm breath of the lit windows, so the home stands in a yard and not in a hole.
Window frames were not all painted in the same year: some are white, most have gone cream or grey.

### Shops

Two shop windows beside each other are one shop, and no two shops beside each other sell the same (`house/shops.ts`): books, a cafe,
flowers, clothes, a bakery. Through the glass you see its goods on a deck right behind the pane, tables or a counter, and what stands
along the walls; the lamps are on by day too, bright enough to be seen from the street. Over its windows, or over one of them where a bay or
a pipe is in the way, is a painted board with one word on it in raised letters, what it sells and never a name; small lamps light it softly at
night. A cafe and a flower shop have an awning: a roller on the wall, cloth that hangs a little between its seams, a hem in scallops, a bar and two
iron arms; under it the wall and the glass are in the shade. A house's first ten shops (`DRESSED`) have all of that, the rest of a very big one a
simpler kind, so it stays within its triangles. Letters, boards and awnings are added to the house's own materials, when its spec has shop
windows and room for them, so no spec changes: a house with shop windows has room for 26 materials of its own. Without a graphics card there are neither.

**The file's own signs.** A front may give `signs`: the words, where their middle and foot are, a capital's height, the
letters' material and, for a board behind them, its material. They are raised capitals made of lines, drawn on any
device, and glow when the letters' material has `glow`. A front with signs has no word of the engine's own on its shops;
the awnings stay. The letters are A to Z with Å, Ä and Ö (drawn a little lower under their ring or dots), digits and a
few marks; any other accent is left off, another character leaves a gap, and a text with nothing that can be drawn is
refused. **`access`** is a code or tag panel beside a door or garage: `how` (code, tag or both), its middle, and
the materials of the box and the keys. It is drawn larger than a real one (20 by 32 cm), with a green status light that
shines at night and a pale wave mark on its round tag field, or nobody would make it out. The keys carry 1 to 9, a star,
0 and a hash in raised lines (`lib/keypad.ts`); there is no field for a code. At most 12 signs and 12 panels a house, counted on every wall that shows them, and never one
over another; they are not checked against windows and doors, so the file keeps them clear of those. A sign or panel
that would reach over the home's floor or ceiling, where the house comes apart, is not drawn. Signs are for businesses only, never
a resident's name, a code or a phone number.

### At night

Seen from outside, plaster, stone and woodwork lose the night's blue whatever way they face (warm paint and lamplight keep their colour), a pale surround is no lighter than its wall, and a window without a lamp is dark with a breath of sky in its upper half.

Rooms light up one after another as it gets dark, a good third of them in the end, each with its own warm white, some behind
drawn curtains; most shops stay lit. **Your own windows** (the ones the spec names, or those within 1.05 m of one of your
rooms) come on first and stay on, so you can find your home from the street. Each shows **its own room as it is really lit**:
as bright as the lamps it has on (`hsMuch`), in their colour. Behind each pane is a room you can look into: side curtains, a lamp under the ceiling, walls that get darker away from it.
What the window lets out lies on the reveal, on the sill and a little under it; the wall beside it gets nothing, because light leaves a window outward. A small bloom, a few points
wide on the screen however far off you are, keeps your floor the warmest thing in the picture, on a phone too (`windowGlow`, `GLOW_REACH`, one draw call, only at
night, none without a graphics card or once the house opens). In a room with its lamps off the window keeps only the faintest light. Pale
sills, cornices and old copper are held back under the night sky (`hsHeld`; `stHeld` in the street), or they would look lit by themselves. Light from eight street lamps falls on the lower floors and the pavement, and what the lit
pavement sends back fades over the lowest two floors (`hsStreet`; added up in the shader: no real lights). Over that a wall has the moon on one side and the town's cool sky on the others (`hsDim`), and until the house opens a faint cool light on its roofs and upper walls, held back on pale ones, as the houses round it have. The lamps themselves are not drawn here; a street can say where its own stand
(`setLamps`).

**Lamps over the doors.** Every door, gate and garage at street level has a small lamp just over it, taken from the spec's own
openings, so any house gets them. Its glass and a small bloom are drawn, and the sixteen nearest the home light the wall, the
yard and the street round them (`stDoor` in `light/street-glow.ts`: added up in the shader, no real lights).
**The neighbours' lit windows** lay a soft warm spill on the wall round them and under the sill (`nightLightMaterial`: one draw
together with the lamps' glass, made the first time the lamps come on; gone from inside, and above the floor the house opens on).
**No wall is black.** Where no lamp reaches, a wall takes a little warm light from the town's windows, in soft patches: a dark
brick as much as a pale render, a little less higher up, so red brick still reads as red. The houses round it take the same, and
their roofs a little of it (docs/STREET.md "Light"). None of these three is there without a graphics card.

### Cheap

Seven draw calls for the house (nine at night), nine with the ground, and one shadow picture that is drawn again only when the sun or the cut
moves. 0 frames while still. The house is built from the layout when the engine starts, so it is in the first frame. Phones
and the low quality path take the smaller pictures. When the graphics card throws everything out (a phone that slept), the
pictures are put in again, one a frame; until they are back the materials are plain.

"While still" counts at the ends of the zoom too, and from the street, where the camera is held at the nearest it may come:
three.js reads the distance back from the camera's place, a last decimal outside the limit it was put on, and took that for a
zoom on every frame (`engine/steady-orbit.ts`). A shader thrown away while it is still being built (your own place arrives
during the first visit) is deleted once it is built: deleted sooner, Chrome asks after it and warns in the console
(`engine/compile-wait.ts`).

## Demo

The demo home stands in a made-up six-floor block round a courtyard ("Demo block", not a real place), on the third floor up,
and wears the demo house above (`Stage.tsx` gives it to the engine; without it, or after another building was picked, the
house is worked out from the outline). In the demo, **Find my building** offers that block and a made-up neighbour without asking
the internet, and the map shows no photo (the demo's place is only a rough area). The block stands on a made-up street
drawn from code (`web/src/lib/demo-ground.ts`, no downloaded picture): paving at its foot, pavements, a road with a faint
centre line, lawns with trees and a lawn in the courtyard, fading into a blue-grey haze far off (150 m past the block). It
is never laid on the roof.

## Words

- Building view: **Your home** (the button over your floor), **Inside** (top bar).
- Inside: **Outside** (top bar).
- Settings row: **My building**, status "Not chosen yet" (amber), or "6 floors · you're 3 floors up".

## Files

- `web/src/lib/building.ts`: pure rules. The Overpass query and its answer, metres around a point, outline to plan,
  turning and moving, the camera's start view, `cleanBuilding`. Tested in `web/test/building.test.ts`.
- `web/src/lib/place-auto.ts`: saving your place: which house and which part, the questions, the run. `web/src/ui/settings/PlaceFinding.tsx`
  (the note and the card) and `HouseQuestions.tsx` (floors and colour). Tested in `web/test/place-auto.test.ts` and
  `web/e2e/place-auto.spec.ts`.
- `web/src/lib/house-spec.ts`: the HouseSpec, its checks, where the house stands. Tested in `web/test/house-spec.test.ts`.
- `web/src/lib/facade.ts`: which way walls face, where the front door is, the contact shadow, the flight's floor. Tested in
  `web/test/facade.test.ts`.
- `web/src/lib/aerial.ts`: which photo tiles cover an area and where they lie; loads them into one picture; how
  sharp Esri's photo is there and which zoom to ask for; the two layers and their soft edge.
  Tested in `web/test/aerial.test.ts`.
- `web/src/lib/flight.ts`: the fly-in's two stages, its curve and its fade. Tested in `web/test/flight.test.ts`.
- `web/src/lib/demo-ground.ts`: the demo's made-up street.
- `web/src/engine/building.ts`: the house on its ground, the cut of the fly-in. `web/src/engine/house/`: `index.ts` (the
  house in the scene), `build.ts` and `mesh.ts` (spec to triangles), `low-roof.ts` (the house's own roof, let down round the open home), `section.ts` (the same for a flat roof, and the floor under the home), `rings.ts` (moving an outline in and out), `front.ts` (your home's piece of the front then), `clear-rooms.ts` (nothing of the house inside your rooms), `material.ts` (how walls and windows look),
  `pictures.ts` (the materials' pictures), `auto.ts` and `demo-house.ts`. `web/src/engine/index.ts`: the view, the fly-in,
  taps on your home. Tested in `web/test/engine-building.test.ts`, `web/test/house-build.test.ts`,
  `web/test/house-material.test.ts`, `web/test/house-clear-rooms.test.ts` and `web/test/engine-flyin.test.ts`.
- `web/src/ui/settings/BuildingScreen.tsx`, `web/src/ui/BuildingMap.tsx`: the Settings screen and its map.
- `web/src/ui/Stage.tsx`: the chips and the **Your home** button.
- `api/src/home_api/models.py` `Building`: validation and limits.
- `web/e2e/building.spec.ts`. The other specs open inside the home: `web/e2e/test.ts` sets `lumen.startView` to
  `home` unless a spec chose a start view itself.

## Out of the windows

Walking inside, you look out at the yard and the house across it: the whole building stands round you, but for the wall right before your rooms.
By day the sun's own shadows lie on it, from eaves, sills, balconies, dormers and the wings (`house/sun-map.ts`): one picture of the house from the
sun, drawn at the first walk by day and again only when the sun has moved. Without a graphics card it is not made.

**Nothing of your own building shows inside your rooms**, also when the home is saved a little out of the building:

- What of a wall, balcony, floor or window passes more than 5 cm into a room is left out while you look out
  (`house/clear-rooms.ts`). From the street it is there as ever. What only reaches into your home's own wall is left
  alone, so a home that sits right in its building is drawn as before.
- From above, your home's piece of the front stands out before your wall as far as your rooms reach past the house's
  wall, and the fronts beside it go on to meet it. Past about 1 m that side has no front: your own wall stands there
  under the stone edge.
- Only your own building is meant. Houses of the street are kept out of the way by other rules (docs/STREET.md).
