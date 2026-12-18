# Your building

Lumen opens on the real building your home is in: the whole block, drawn as a clean model on a photo of the
ground from above, with your own floor glowing. Tap your home and the camera flies into it.
Code comments cite this file as `docs/BUILDING.md`.

**Drawing:** `docs/drawings/building.html` (UI-BD-001: the building view on a computer and a phone, the
**Your home** button and **Go inside** chip, the **Whole building** chip, and the Settings → Your building
screen; `building.png`) and the motion film `docs/drawings/building-motion.html` (the fly-in).

## What the owner sees

| Where | What |
|---|---|
| Home tab, when the app opens | **The whole building** (the default view): its walls with a row of windows on every floor, its roof, the ground photo around it, and your floor as a band of glass with your home glowing inside it |
| A tap on your home (the glowing part, the glass band, or the **Your home** button over it), or **Go inside** in the top bar | The fly-in (below), ending in today's 3D home |
| **Whole building** in the top bar, inside your home | The same flight backwards |
| Settings → **Your building** | Choose the building on a map, say how many floors it has and which one you live on, and put your home in the right place inside it |

Without a chosen building nothing changes: the Home tab opens on your home exactly as before, and there is no
**Whole building** chip.

In the building view the lamps' buttons, the room names, **Move**, **Walk in** and **Whole home** are hidden
(they belong inside); the time of day, Live and the scene bar stay (a scene still lights the whole home).
Choosing a room from the Rooms page while the building shows flies straight into that room.

## The fly-in

- 2 s, one eased move (`web/src/lib/flight.ts`), like the owner's reference recording's eased 1.5 to 2.5 s
  moves. It moves from the first frame and slows gently into the end (`flightEase`, CSS's
  `cubic-bezier(0.25, 0.1, 0.25, 1)`). The camera turns and tilts evenly over the whole flight from the building
  view's angles to the home view's (never down to straight down, never a late turn), and zooms at an even pace in
  scale, staying high over the roof until halfway: there it is over your home, about 1.3 times the building's height
  up (never less than 6 m over its top), and only then drops in. The distance and the target run through that point
  on a monotone cubic, so nothing overshoots.
- The fade runs on the same eased clock (`flightFade`, `fadeParts`), fastest at the start: the floors above, the
  roof and the rooms' glow go first (gone a fifth of the way in, long before the drop), and while they are
  see-through their windows give way to the plain wall, so no ghost of the window grid shows. Then the photo from
  above goes to the navy ground under it, then your floor's wall, the floors below and the shadows, and the navy
  last: the ground never passes through a flat grey. Going out runs it backwards: the floors above come back only
  once the camera is over the roof.
- The home's shaders are built ahead (`web/src/engine/compile-wait.ts`, not three's `compileAsync`, which throws
  from its timer when a material it waits on is thrown away by a new building or photo).
- **No stray wall:** the part of your floor's wall outside your home's own box fades with the floors above, so no
  piece of it is left standing beside your home.
- **No jump:** the home view's zoom-out limit is lifted while the camera flies (kept, it pulled the camera in on
  the flight's first frame) and set again when it lands.
- **Another building:** choosing another one, or moving or resizing this one by more than a fifth, while the
  building view shows frames it afresh.
- **Never through a wall:** each frame the camera is lifted to at least 6 m over the walls that still show
  (`flightFloor`, `web/src/lib/facade.ts`); outside the outline that floor falls away at 45°, so the path bends
  smoothly over the parapet and never cuts through a wall or the roof.
- **Lamp buttons and room names wait** until you are inside: they are hidden while the building still stands
  round the home (fade over 0.12).
- **No stall:** the flight's shaders are built before it (`compileAsync`) and its first frame is drawn once into a
  corner of the canvas with nothing culled (textures uploaded, the shadow map built), and again whenever the time
  of day, the building or the photo change (they change the shaders). No frame of the fly-in takes over 50 ms on a
  laptop (measured 17 ms worst, was 50 to 130 ms).
- A drag during the flight stops the camera there (as every flight does); the fade still finishes.
- **Reduce motion:** no flight and no fade, a cut to the end.
- The engine draws only while the camera or the fade moves: the building view, standing still, draws nothing
  (CONTRACT §6).

## Settings → Your building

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
   buttons around the number.
3. **Put your home in place.** Your home's rooms are drawn on the map in the accent colour. Drag them (mouse or
   one finger), or use the arrow buttons (50 cm a press) and **Turn left / Turn right** (5° a press), until they
   sit where your home really is in the building. Turning starts from the north already set (Settings → Sun and
   weather, or the Plan's compass) and is the same thing: turning here sets north too.
4. **Save my building** keeps it (Droplet). **Remove the building** asks first, then forgets it; Undo brings it
   back (Ctrl/Cmd+Z, like any layout edit).
5. **When Lumen opens, show** *The whole building* (default) or *Just my home*. Kept on this device only
   (`lumen.startView`), like the sky choice.

Errors, in plain words, with Step down: "Lumen couldn't reach the building map. Check the internet and try again."
(network, timeout, a busy Overpass), and "No buildings were found right here. Check that the pin in Sun and weather
sits on your building." (none within 60 m).

## Where the data comes from, and what is kept

| What | From | When | Kept |
|---|---|---|---|
| Building outlines, floors, height, roof shape | OpenStreetMap, through the Overpass API (`overpass-api.de`, ODbL) | Only when **Find my building** is pressed | The chosen outline, in plan metres, in the layout (below). Names and addresses from the map are never kept |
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

Keeping things in step:
- Turning north (Settings → Sun and weather, the Plan's compass) turns the building and its `origin` about the
  middle of your home by the same angle: the building stays put in the real world and your home turns inside it.
- Moving the home's pin moves `origin` with it, so the photo still lies under the outline.
- Once saved, the 3D view needs no further Overpass call: the outline is in the layout. Picking another building
  asks Overpass again.

## How it is drawn

- **Massing:** one opaque volume per part (floors below your home, your floor, floors above), every wall facing
  out (a courtyard's into the courtyard), so there is no gap and no second box. With three floors or more the
  ground floor is 1.3 floors tall (`TALL_GROUND`, `web/src/lib/building.ts`). A flat roof has a 0.9 m parapet with
  a pale coping; inside it lies **the photo from above itself** (the sharpest layer that covers the whole roof,
  10 % darker, planar from the photo's east and north edges), so the roof is the real roof seen from above and not
  a lid over it; without a real photo it is a dark roofing. Either way it is a little darker along the parapet.
  Pitched roofs are the outline drawn up to a small ridge.
- **Grounded:** a contact shadow round the foot, 0.48 dark at the wall and gone 5.5 m out (`contactStrip`: bands
  of a strip, not a picture, so it is as sharp from 300 m as up close). By day the building also lays its sun
  shadow on the ground, drawn once into a picture: north, as from a midday summer sun 50° up in the south, which
  is when aerials are flown, so it falls the way the photo's own shadows do (`sunShadowOffset`). It fades out at
  dusk. Nothing is drawn again while still.
- **Windows:** drawn by the walls' shader, not a texture: each wall is split into bays about 3 m wide, one window a
  bay and floor, each with a dark frame, a mullion when wide, an 8 cm shaded reveal under the head and down one
  side (the glass sits back in the wall), a light stone sill, and glass that reflects a little sky. The render
  has a faint joint at every floor and between panels, each panel a shade different over a slow tone that drifts
  across bays and floors, with a soft shade under each floor joint and a deeper one under the coping. Where a bay
  is under about 2 px on screen it draws a quarter less window, so a far wall is a calm tone, never a mesh. The ground floor is shop
  glass on a plinth, with the entrance in the middle bay of the long street wall the building view's camera faces;
  walls too short for a window are blank. Edges are anti-aliased at any distance; along an axis too fine to draw
  (far away, or a wall seen edge-on) a window turns into its share of the bay, worked out per axis and a little
  dimmer, so the grid never shimmers and lit windows never smear into bright bars. One table a building says what
  each window is (`windowTable`, `web/src/lib/facade.ts`), one shader program for every wall.
- **Your windows:** only the bays at your home (within about one bay of your rooms, `homeColumns`) are yours: glass
  with 30 % of the accent in it, in an accent-tinted frame, faintly lit by day and always lit at night. The rest of
  your floor is the neighbours', lit like any other floor. Your floor is outlined top and bottom, and your rooms
  stand inside it as a glowing block, cut to the building's outline (`footprintMask`), so rooms drawn wider than
  the building never stick out past its walls. The floor heights are counted from your home's floor slab, so the home
  inside never moves.
- **At night** about 30 % of windows are lit, each at 40 to 100 % and a slightly different warm white, picked by a
  hash of the window and the building (the same every night). Each is brightest at the sill and dimmer at the
  head, with a faint line of its inner frame, and never brighter than about 0.85 luminance (never a white cut-out).
- **At night and blue hour (the Night Blueprint look):** nothing goes black. The ground light is navy, the photo is
  multiplied toward navy (`#16223f`, 40 % of the photo kept), the roof and parapet keep the navy floor, and a fine
  light edge runs along the parapet's coping, so the outline still reads.
- **Ground:** two photo layers on a navy plate that reaches past them. A sharp one **centred on the building**, at least
  40 m past its corners and grown in 10 m steps while its tiles last (up to 230 m), at zoom 19 where Esri's own photo is finer than a zoom 18 pixel (city aerials,
  about 0.3 m and better), else zoom 18; when that needs more tiles than it may have it keeps the zoom and covers
  what fits, never less than the building plus 10 m. A wide one 420 m out, one zoom coarser and never coarser than
  17 while it fits (`photoLayers`); it is sized first, the sharp one takes the rest of the tiles. Esri's source table says how sharp its photo is (`photoZoom`); without an
  answer, zoom 18. Each layer fades softly into the next and the wide one into the sky, with rounded corners, so
  there is no hard square edge. Tiles (`TILE_BUDGET`): up to 64 sharp and 49 wide on a computer (113 in all), 36
  and 49 on a phone (85 in all), 16 each (zoom 16 and a 300 m wide layer) on the low quality path. The far plane
  reaches past the widest ground from as far out as you may zoom, so the ground never ends in a hard line. The 5 m grid shows only without a photo (offline, tiles failed).
- **Credit:** Esri's credit and the outline's sit on a quiet, nearly solid navy pill at the bottom left, readable
  (4.5:1 or better) over any part of the photo.
- **Cheap:** a dozen draw calls, no shadows from the building (the contact shadow is a picture worked out once),
  the same render on demand: 0 frames while still. The building is built from the layout when the engine starts,
  so it is in the first frame; the photo arrives after and never holds a frame up. The low quality path uses the
  smaller photo and no anisotropic filtering.
- **Your home button** sits on the glass band of the wall between the middle of your rooms and the camera, so it
  marks the part of the building you can see. The camera looks at the building from your home's side.

## Demo

The demo home stands in a made-up six-floor block with a courtyard ("Demo block", not a real place), on the
third floor up. In the demo, **Find my building** offers that block and a made-up neighbour without asking the
internet, and the map shows no photo (the demo's place is only a rough area). The block stands on a made-up
street drawn from code (`web/src/lib/demo-ground.ts`, no downloaded picture): paving at its foot, pavements, a road
with a faint centre line, lawns with trees (leafy crowns lit from the south over a soft shadow) and a lawn in the courtyard, fading into a blue-grey haze far off (150 m past the block). It is never laid on the roof.

## Words

- Building view: **Your home** (the button over your floor), **Go inside** (top bar).
- Inside: **Whole building** (top bar).
- Settings row: **Your building**, status "Not chosen yet" (amber), or "6 floors · you're 3 floors up".

## Files

- `web/src/lib/building.ts`: pure rules. The Overpass query and its answer, metres around a point, outline to plan,
  turning and moving, the camera's start view, `cleanBuilding`. Tested in `web/test/building.test.ts`.
- `web/src/lib/facade.ts`: the outside as pure rules: which way walls face, the parapet's inner line, window bays,
  which windows are lit, the contact shadow, the roof's shading, the flight's floor. Tested in
  `web/test/facade.test.ts`.
- `web/src/lib/aerial.ts`: which photo tiles cover an area and where they lie; loads them into one picture; how
  sharp Esri's photo is there and which zoom to ask for; the two layers and their soft edge.
  Tested in `web/test/aerial.test.ts`.
- `web/src/lib/flight.ts`: the fly-in's two stages, its curve and its fade. Tested in `web/test/flight.test.ts`.
- `web/src/lib/demo-ground.ts`: the demo's made-up street.
- `web/src/engine/building.ts`: the massing, your floor, the ground. `web/src/engine/index.ts`: the view, the fly-in,
  taps on your home. Tested in `web/test/engine-building.test.ts` and `web/test/engine-flyin.test.ts`.
- `web/src/ui/settings/BuildingScreen.tsx`, `web/src/ui/BuildingMap.tsx`: the Settings screen and its map.
- `web/src/ui/Stage.tsx`: the chips and the **Your home** button.
- `api/src/home_api/models.py` `Building`: validation and limits.
- `web/e2e/building.spec.ts`. The other specs open inside the home: `web/e2e/test.ts` sets `lumen.startView` to
  `home` unless a spec chose a start view itself.
