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

- 1.2 s, `easeInOut` (the engine's camera curve; docs/MOTION.md "Timing": a moment, like a lamp's bloom, not a
  state change). The camera flies from the building view to the home's own view while the floors above your home
  fade away first (the first 60 %), then your floor's glass, the floors below and the ground (the last 60 %), so
  you seem to drop through the roof into your home. Going out runs it backwards: the ground and the floors below
  come back first, the floors above land last.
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
  out (a courtyard's into the courtyard), so there is no gap and no second box. A flat roof has a 0.9 m parapet
  with a pale coping and a roof inside it, a little darker along the parapet; pitched roofs are the outline drawn
  up to a small ridge. A soft contact shadow lies under the building, about 5 m wide.
- **Windows:** drawn by the walls' shader, not a texture: each wall is split into bays about 3 m wide, one window a
  bay and floor, each with a dark frame, a mullion when wide, a lintel shadow and glass that reflects a little sky.
  The ground floor is taller-looking shop glass on a plinth, with the entrance in the middle bay of the longest
  outside wall; walls too short for a window are blank. Edges are anti-aliased at any distance, and far away a
  wall fades to its average colour, so the grid never shimmers. One table a building says what each window is
  (`windowTable`, `web/src/lib/facade.ts`), one shader program for every wall.
- **At night** about 30 % of windows are lit, each at 40 to 100 % and a slightly different warm white, picked by a
  hash of the window and the building (the same every night). Your floor's windows are always lit.
- **Your floor:** opaque like the rest, its windows tinted with the accent colour, outlined top and bottom, and your
  rooms stand inside it as a glowing block. The floor heights are counted from your home's floor slab, so the home
  inside never moves.
- **Ground:** two photo layers on a navy plate that reaches past them. A sharp one round the building (60 to 130 m
  out) at zoom 19 where Esri's own photo is finer than a zoom 18 pixel (city aerials, about 0.3 m and better), else
  zoom 18; a wide one 420 m out two zooms coarser (17). Esri's source table says how sharp its photo is
  (`photoZoom`); without an answer, zoom 18. Each layer fades softly into the next and the wide one into the sky,
  with rounded corners, so there is no hard square edge. Tiles: up to 64 and 49 on a computer, 36 and 25 on a phone,
  16 each (and a 300 m wide layer) on the low quality path. The 5 m grid shows only without a photo (demo,
  offline, tiles failed).
- **Cheap:** a dozen draw calls, no shadows from the building (the contact shadow is a picture worked out once),
  the same render on demand: 0 frames while still. The building is built from the layout when the engine starts,
  so it is in the first frame; the photo arrives after and never holds a frame up. The low quality path uses the
  smaller photo and no anisotropic filtering.
- **Your home button** sits on the glass band of the wall between the middle of your rooms and the camera, so it
  marks the part of the building you can see. The camera looks at the building from your home's side.

## Demo

The demo home stands in a made-up six-floor block with a courtyard ("Demo block", not a real place), on the
third floor up. In the demo, **Find my building** offers that block and a made-up neighbour without asking the
internet, and the map shows no photo (the demo's place is only a rough area).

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
- `web/src/engine/building.ts`: the massing, your floor, the ground. `web/src/engine/index.ts`: the view, the fly-in,
  taps on your home. Tested in `web/test/engine-building.test.ts` and `web/test/engine-flyin.test.ts`.
- `web/src/ui/settings/BuildingScreen.tsx`, `web/src/ui/BuildingMap.tsx`: the Settings screen and its map.
- `web/src/ui/Stage.tsx`: the chips and the **Your home** button.
- `api/src/home_api/models.py` `Building`: validation and limits.
- `web/e2e/building.spec.ts`. The other specs open inside the home: `web/e2e/test.ts` sets `lumen.startView` to
  `home` unless a spec chose a start view itself.
