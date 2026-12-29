# The street around the home

The home stands in a real street: houses across the road, parked cars, trees, lamps that come on at dusk, windows that
light up in the evening, rain and snow on the ground. You see it round the building, from the air, and through your own
windows while you walk (docs/WALK.md). Code comments cite this file as `docs/STREET.md`.

It is a picture of the place, not a map: nothing on it can be tapped, and nothing in it says who lives there.

## In the app

- **Where it shows:** wherever the building shows (docs/BUILDING.md), in the flight between the building and the home,
  round the open home, and while you walk inside. Never in the tour's navy blueprint look (docs/TOUR.md).
- **When it comes:** nothing is loaded, asked for or built before the first time it would show. Then it is made a
  piece at a time, so the page never stands still, and appears when it is ready. Nothing waits for it.
- **What it replaces:** the building's own ground (the plate, the photo, the soft shadows) and the home's disc are
  hidden while a street stands, because the street brings its own ground.
- **You can walk on it** (docs/WALK.md "Outside"): from the Outside view, on the ground and the pavements. Solid are the
  houses, water, parked cars, tree trunks, lamp posts, people and the things that stand there; flower beds and sandpits
  are not. Only what is drawn is solid (`walkable()` of `engine/street/in-home.ts` hands over those lists).
- **The views out of the windows:** a window with the owner's own photos (docs/WINDOW-VIEWS.md) shows those; every
  other window shows the street.
- **When something fails** there is simply no street, and the building stands on its own ground as before. A street
  that cannot be built is not tried again until there is another one.
- **While nothing moves, nothing is drawn.** Cars are parked or caught as in a photo, leaves are still, lamps do not flicker.
- **Which devices:** one with a graphics card. Drawn by the processor alone a picture takes about a second, so such a
  browser gets no street, and the map is not asked for one. `localStorage["lumen.street"]` is `on` (draw it anyway) or
  `off` (never). The browser tests start with `off`, so they see the same with and without a graphics card; the
  street's own test sets `on`.

The engine's part is `setStreet(spec | null)`, `setWeather({ ground, season })` and `street` (its state).
`engine/street/in-home.ts` decides when to build, `ui/useStreet.ts` brings the data and the weather.

## Where it comes from

`lib/street-source.ts` takes the first that fits:

1. **The owner's place pack**, a street measured for this very home. It is used only when its own house lies where the
   app has the building: most corners must match, or size and place must be alike. It may have been measured from
   another point than the home's pin; then the whole street is moved.
2. **The sample home:** its made-up street. It never asks the internet.
3. **A building found on the map** (Settings, My building): what OpenStreetMap knows around it, but only after the
   owner saved their home's place or pressed **Find the street around my home**. Until then the building stands on
   its own ground.
4. **Anything else:** no street. A building drawn by hand is no reason to ask a map about somebody's home.

## From the map

`lib/street-osm.ts`. One question to the same Overpass server that finds the building's outline: houses, streets,
parks, trees, lamps, crossings, benches within 260 m, and only houses up to 700 m for the skyline.

- **When:** never by itself, only after a press that has said what is sent and to whom: saving your home's place
  (docs/BUILDING.md "Saving your place"), or **Find the street around my home** in Settings, My building. The button
  shows for a building from the map when no place pack brings a street,
  and only on a device that draws streets (`drawsStreet` in `engine/light/no-card.ts`).
- **One yes for the home:** the yes is saved with the home's building (`streetOk`, CONTRACT v1.32), for that one
  building on the map, so every device signed in to the home asks by itself, with no second question. Another building is
  asked about anew. The device that pressed also remembers it (`lumen.streetYes`, `lib/street-yes.ts`). A yes given
  before the home kept it is passed to the home once, only over a saved layout that says nothing and is not the example.
- **Taken back:** **Forget the street** writes a no for the home. Every device then forgets the street it kept, asks no
  more, and does not offer it on Home; the button in Settings stays. Somebody else signing in clears the device's memory.
- **A home never asked:** Home offers **Show them** once, saying what is sent and that the houses then show on all your
  devices (`ui/StreetOffer.tsx`); **Not now** is remembered on that device for that building (`lumen.streetNo`). It waits
  while Home has something to say about the home itself, and the welcome card waits for it. A device that draws without
  its graphics card draws no street, and Settings says so.
- **The map does not answer:** Home says so in one line, and Lumen asks again by itself after ten minutes, for as long as
  the visit lasts (`lib/street-ask.ts`, `ui/useStreet.ts`). Before it does, it reads the home again: a no, another
  building or another place ends it. The wait also holds over a reload. A map that answers with no streets is an answer.
- **A home that kept an answer and says nothing now** (its building was removed and saved again) is offered anew, also
  on a device that once said yes.
- **What goes out:** the home's place to five decimals, as the building search already sends it. No cookies, no name.
- **What is kept:** shapes and kinds, on each device (the home keeps only the yes). Names, addresses and house numbers are never read into the street.
- **How often:** once per device. The street is kept on this device (IndexedDB `lumen-street`) for 90 days and is forgotten when
  somebody else signs in. After a "no" the server is left alone for ten minutes, and an old street is used if there is one.
- **What the map does not know** is filled in by plain rules, the same on every visit: floors like the houses around,
  calm wall colours, windows by the kind of house, cars along the kerb away from crossings, lamps every 27 m when the
  map has none, trees in a park that has none.
- **Credit:** "Street © OpenStreetMap contributors" in the credit line of the view.

A street from the map is believable, not exact. Heights without a tag, colours and windows are guesses, and the ground
is flat.

## The format

`lib/street-spec.ts`, version 1. A `StreetSpec` is plain JSON:

| Part | What it says |
|---|---|
| `ground` | Up to 4 square grids of heights in centimetres, finest first |
| `streets` | Middle line, width, pavements left and right, paving, painted lanes |
| `areas`, `crossings` | Grass, gravel, setts, slabs, asphalt, rock, beds, water, car parks; zebra crossings. A later area lies over an earlier one |
| `home` | The home's own house (and yard houses that belong to it): the street leaves its place free |
| `houses` | Outline, courtyards, eaves, roof, wall, windows, shops, and `fronts`: what really is on the ground floor (below, "Shop fronts and signs") |
| `far` | Plain blocks for the skyline. A tower whose `base` is null stands on the street's own ground |
| `trees`, `lamps`, `cars`, `things` | Place, size, kind, the way they face. Things: bin, bench, bike, stand, sign, box, bollard, signal, hedge (2.2 m a piece), table, shelter (3 m square), dome (a roof light in a yard), cafe (a table under a parasol), walker, person, caller (still people: walking, standing, on the phone), litter (a waste basket), container (a recycling bank), wheelie (a yard bin), reader (a tag reader on a post), planter, flowers (a clump), sandpit, swing, pergola. `row`: so many side by side, to the thing's own right; `colors`: theirs, in that order |
| `photos` | Photos of the ground from straight above, with where their edges lie |
| `credits`, `latitude` | Whom to thank; for the seasons |

- **Units:** metres. A place is `[east, north]` of the home's pin. Angles are compass degrees. Heights are above the
  ground at the building's foot, so no height above the sea is needed. A house's `eaves` and `roof.top` are above its
  own foot.
- **`readStreet` checks everything** before the engine sees it: numbers inside their limits, outlines with an area and
  all turned the same way, colours only as `#rrggbb`, links only to this site, this device or `https`. One broken tree
  is left out and counted; it never costs the whole street. A street from a newer Lumen is refused.
- **Its limits** are `STREET_MAX`. What is over them is cut off, the nearest kept. Every piece of a `row` counts as a
  thing.

## Limits

| | Computer | Phone |
|---|---|---|
| Triangles drawn at once, at most | 600,000 | 200,000 |
| Ground and houses together, at most | 60 % of that | 60 % of that |
| The town far away, at most | 130,000 | 30,000 |
| Pictures | `hi`, 1024 px | `lo`, 512 px (bumps go in at 256) |

- They hold for **any** street the format allows, from any place. `test/street-engine.test.ts` counts them on a street
  filled up to every limit, with every model loaded.
- **When there is too much**, houses lose balconies, sills and roof windows first, then become plain blocks; trees,
  cars and small things get plainer far away first (`levels.ts`), and are left out before the limit is ever crossed.
  Only what the camera sees counts.
- **Levels:** a near car or tree has a full model, further off a plain one, and a far tree is a crown of a few big twigs.
- The street has no real lamps and no shadow pass of its own, and the home's lamps are left out of its materials.

## Light

`light.ts`, `maps.ts`. The street uses the engine's sun and sky, so it always fits the home's own light. Everything
else comes from flat maps seen from above, worked out in the browser:

- **What stands on the ground throws the sun's shadow** without a shadow pass (crowd.ts). People: each one's outline is
  kept from eight ways round on one small picture (`outlineSheet`), and the one the sun sees is laid on the ground
  (`street-people-shade`). Cars, lamp posts, parasols, benches, signs: one or two plain bodies each, and the drawing asks
  how far the way to the sun runs through them (`street-cast`). One draw call each, none in the shade of a house.
  Under everything lies a soft dark of its own (`street-under`), in the shade as in the sun: under a person it is darkest
  between the feet and wide and soft round that, so nobody floats. It goes when its thing is not drawn. A
  machine without a graphics card has neither: there the cars' shade is in the map, as before.
- **The sun's shade** is swept over a map of heights, again only when the sun has moved by about half a degree. The map
  knows how far each house's edge reaches into its cells, so a shadow's edge is a straight line, never a staircase.
  On the ground its edge is softer the further off the roof that throws it (`FAR_EDGE`), and the shade there is a grey, with most of the sky's blue taken out (`SHADE`).
  Houses are two cells smaller in it, or a wall slantwise to the map throws a row of scallops along its foot.
- **How much sky** each place sees, worked out once: narrow streets and courtyards are darker.
- **A clear day** has an eye set for the sun: outside there is a sixth more of it and three tenths less of the sky (`stTone`), so shaded sides are darker and cooler. Not under cloud, not at night, not out of a room.
- **The street lamps** are one picture of light, worked out once, with houses in the way. From dusk it fades in. No
  real light is added, however many lamps there are. Each lamp has a pool of its own (`lampMap`), a little stronger, longer or yellower than the next one's and never white on pale paving: brightest right under its head, less with every metre and with no rim anywhere, and its soft edge runs into the next one's: between two lamps the road falls gently to a dim grey, a little warm, that you can still read, never to navy or black (`TOWN` and the end of `ground.ts` take the night's blue out of it). No strong warm light is spread over open ground, or it would all be one muddy brown. People and what stands about take the lamps' light on the side that turns to them, and the town's sky all round. At night a small warm glow stands at each lamp's
  head, so you can see where the light comes from, from the air too (one draw call for all; none without a graphics card).
  Shop windows, and the home's own building, light the pavement right before them.
- **The light that comes back** (`engine/light/street-glow.ts`, `glowOf` in `maps.ts`): one more flat picture, 0.64 MB (0.2 on a phone), made with the lamps'.
  In rgb what each shop window throws on the pavement, warm or paler by the shop, never near white (beside the lamps that is a cold patch); in a how light the ground is round about, the pools run into one another.
  Walls read it two metres before themselves, all else right below: most goes to what faces down (balconies, bays, awnings), none to what faces up, and it
  is gone about four floors up. The home's own house reads the same picture (`hsStreet`). Without a street, or without a graphics card, nothing of it is there.
- **Night** is dark over the roofs and lit below: a yard or a lane also gets a little light from the windows round it. What no lamp
  reaches has only cool moonlight, and shadows of the fixed Night's moon, so a block keeps its corners, and from the second floor up a faint cool light of the town's sky, less on pale walls, so roofs do not sink into one flat black (the end of `TOWN`; the home's own house has the same). Dry asphalt has a long soft sheen toward a street lamp. A lamp's ball of milk glass is brightest where its bulb is, dimmer and warmer toward its rim, with the holder dark in it; no part of it is one flat white, and the glow round it begins at the glass. A street lamp is a cone that points down: on a wall its
  light ends in a soft edge about the second floor, and over that only a weak warm glow from the pavement is left. Open ground between the lamps gets a little of the town's lit sky, so a crossing still reads: the pools are wide and run into each other, and between them the road is dim and even, never black. The same sky lies faintly on every car's lacquer, so a black car keeps its shape. A post's lamp is a ball of milk glass under a small cap, lit from the air too, with a small halo that gets fainter with distance.
- **Warm where no lamp is.** Walls far from every lamp take a little warm light of the town's windows, in soft patches, a dark
  one as much as a pale one; open ground beside a house a little, and roofs a faint grey-warm, so a slate roof is not navy
  black. Where a lamp's glow lies there is none of it, so a lit street looks as before. The lamps over the doors of the home's
  house light the street too (docs/BUILDING.md "At night").
- **Lit windows** glow from dusk on, about a third of them (`share` in `houses.ts`), each a room with its own lamp behind the glass.
- **Haze** goes in before the tone curve, so far houses sink into the sky's own colour. In the home's scene the street adds
  none near you (`air: 0`): engine/light draws the haze over everything there, and twice of it was a grey veil over the whole town.
  Only seen from outside, and only from about 150 m on, the street lays some air of its own between the houses: paler and cooler with every block, never over the home or the street beside it.
  A big building seen whole stands the eye much further off than the sample home does, above all on a phone: from 200 m
  on, all the air (the engine's haze too) and the fading of the lamps' halos begin that much further out (`PAST` in
  `engine/light/shared.ts`).
- **Night's blue** is taken out of the neighbours' plaster and stone, and half of it out of their roofs (`stTown`), as the home's own house has it (`hsTown`): pale and pink walls beside it looked lilac.

`setSky` takes the engine's sky. A scene with a real sky behind it passes its colours (`haze`, `zenith`), its
exposure, and `air: 0` when it draws its own haze.

## The sky

`sky-dome.ts` is a plain sky from the horizon's colour to the zenith's, for a scene that has none. Hide it
(`street.dome.visible = false`) where a real sky is drawn.

## The ground

`ground.ts`. The carriageway, a pavement 12 cm above it and a granite kerb between them, with painted lines, drains and
covers. **At your own building's walls** the ground runs as one clean line, read just outside each wall and smoothed, so a
door, a gate or the wall itself stands on it with no teeth and no dips; it is the ground's own again 3 m out, and cut finer
there (`web/src/lib/street-ground.ts`). Walking goes by the same height, so feet neither float nor sink. **Inside the
building** it stays that line, and is drawn 2.5 m in (`RECESS`), so a garage or a gate set back in a deep wall stands on
the pavement's own run, with no hole in front of it and no slope from under the house. A wall between two parts of your
own building, or against the house next door, has no line. On a slope the foot of a wide garage door is level while the
ground is not, so one end of it lies a little under the ground, cut off in one clean line.
It has the grain of its stone chips, and all that years do to it is fine or has a sharp edge (`WORN`): long thin cracks filled with tar (seen from the pavement only: from the air they would be lines of a pen), squares cut out and closed again, a joint along the parking lane. No broad soft clouds or blots: they look like soot, and like the shadow of a house, which has to stay the darkest thing on a road. Dirt gathers by the kerb, covers lie every dozen metres, fine nets of hair cracks show from close by, and a row of small stones runs along the kerb on both sides. Dashes run in the middle of the road only. Every parked car has a place of its own at the kerb: a line across at both ends with a short foot (`spec.cars`), never a line along or under it. Hatches lie in the pavement. Where the road ends is a map of distances, so its edge stays a clean curve up close.

Tiling pictures cover the ground near you. **A photo from above**, when there is one, tells between 26 and 70 m over the
street where something grows: there the ground turns green. The picture itself is never laid on the ground. A street without its own photo uses
the one the building already has (docs/BUILDING.md). The photo was taken in daylight, so at night it is not read at
all.

**Seen from the air** the ground is not one tone. By day asphalt and paving are a cool grey of their own, or a low sun would make them sand; the shade on them is cooler than the sun beside it. A road was laid load by load, each another grey with a straight joint; wheels polish two paler tracks along every lane, with a darker one between them. A pavement lies in strips (`PAVED`): kerb, small stones, slabs where people walk, small stones again up to the houses. Its slabs are nearly one grey (the picture's own chequers are toned down), each stretch from another year, and where somebody dug the hole is closed with asphalt, among the slabs: along the kerb, and cut straight across the way, however the street at the home runs (`streetWay`). A machine without a graphics card leaves all of this out.

**A car park** (`parking`) is asphalt with painted bays. One area is one row: a rectangle as deep as a bay (2 to 7.5 m), which gets a line round it and one every 2.5 m or so along its longest side. Cars parked in it keep the headings the data gives them. A deeper area is plain asphalt.

**Straight sides.** Every area, every path without a kerb and the small gardens give the cells along a side their share by the distance to it (`EDGE_RAMP`, fewer cells for a narrow strip), so a side at any angle is a straight line and no row of saw teeth.

Slabs, setts, gravel, grass and asphalt are tiling pictures. Beds (dark earth with low plants), water (dark, with small
still waves; near its edge and from low down it mirrors the far bank, the trees and the sky) and rock are worked out over the picture that comes nearest; a street without any
of them keeps no map for it. A lawn is never one tone: dry and clover patches, tufts, a trodden way, and bare earth at its rim. What lies where is a map of small cells, half a metre wide (75 cm on a phone); a cell on an
edge holds the share each kind has of it, so the edge of a bed or a lawn is a straight line, not stairs.

**A yard** is what many windows look at, so it deserves as much as the street: say what lies there with `areas`, and
put bushes, hedges, tables, benches, bikes and a low lamp in it.

## The houses

`houses.ts`. A wall is one flat sheet. Its windows are worked out for every pixel: glass set back in the wall, a room
with its own walls and furniture behind it, curtains, and the sky and the houses across mirrored in the glass. So a
whole town of windows costs no more than plain walls. Ledges, sills, pipes, balconies, chimneys, roof windows and the
roofs themselves are real shapes. A balcony near a computer's eye has real bars; further off, and on a phone, its bars are
drawn on a flat pane; where they are finer than a pixel, every third column of pixels is a bar. A wall right behind a house that is nearly as tall has no windows.
Out of a home's window by day you stand close to the house across (`near_`, up to about 50 m): its panes then mirror as two real panes do, so you see the room behind them,
its curtains and the plants on its sill; the sky in the glass ends at a roof with a chimney, and a dark line of rubber runs round each pane. From the street and the air nothing of this is drawn.

Shops have wide panes on the ground floor, a name board, and some an awning. Three panes make one shop, and each shop has a
trade: clothes, books, flowers, bread, or an office with a frosted band. What stands in the window and the shelves
behind it are worked out for every pixel too.

**Roofs that do not repeat.** The picture of the clay tiles is eight by eight; every tile on a roof takes one of the 64 by lot.
Sheet metal has its standing seams drawn by the shader. A roof has one coat of paint: a sheet is only a shade off its neighbour, and from far off
not even that; what shows is the weather, in broad soft patches, and thin runs of dirt down from the laps. A few lengths of a metal roof were replaced and stay paler or darker, and a flat roof is mended in whole fields of darker or paler felt. Every roof out to 220 m (150 m on a
phone, `ROOFED`) has a folded cap of its own metal or tiles on its ridge and hips (`crest`), gutters, boards along its gables, panes in its
slopes, chimneys and dormers, a pitched one too; past the walls' own detail they are simpler shapes. Without a graphics card none of this is added.

**A face of its own.** By its own number each older house gets bands between the floors, corner stones or pilasters, a
frieze, little gables over the best floor's windows, a ground floor of another colour, wider windows in the middle or
slimmer ones at the ends, and more or less dirt. Newer ones get coloured panels and slab edges. All of it is worked out
for every pixel. Some fronts also have bays that stand out, over which the wall's own windows simply go on, under a small roof of three slopes. Each side of a bay has a narrow window of its own on every floor. A wall against a lower neighbour is a fire wall (`FIREWALL`): brick showing faintly where the plaster wore thin, the chimneys' breast, iron ties and a few small stair windows. The end wall under a pitched roof has a ledge at the eaves, two loft windows and a small round one (`GABLE`). Roofs near
the home carry panes, pipes, boxes, aerials, rails and walks (`roofKit`), and show welds, patches and moss.

**Up close it stands out for real.** On a computer, within 95 m, each window has a real sill and the best floors real hoods or little
gables (`trims`), exactly where the shader draws the window; none where a balcony hangs right above. Roofs near the home have
ridge tiles, a snow rail (`ridges`) and dormers with a gable, cheeks, valleys and a white frame (`dormers`); pots and vents are round (`tube`). On a phone the houses within 50 m have
real sills and hoods too (`trims`). The first ring (66 m, `CARVED`, a computer only)
also has a stone frame round every old window, a ledge at each floor and a row of blocks under the roof (`carve`, `surround`), pipes with a hopper, and here and there a box of flowers.
On every size old windows sit 36 cm deep (`REVEAL`), their sides darker toward the frame, and years lie on the paint (`WEATHER`): bleached fields, dirt at the foot, and here and there one run of dirt from a joint of the gutter or one end of a sill, each as wide, long and strong as it happens to be, with clean wall between; a lift's house on a flat roof has ribs, a door, a grille and a vent; a machine without a graphics card leaves that out.
They are all part of the one `bits`
mesh, so they cost triangles but no draw calls.

## Shop fronts and signs

`fronts.ts`, `shop-glass.ts`, `sign-sheet.ts`, `lib/sign-text.ts`; the data is `StreetFront` and `FrontSign` in
`lib/street-spec.ts` (CONTRACT.md v1.30). The home's own house has its own way of writing names (docs/BUILDING.md
"Shops").

**What it says.** A house may list `fronts`: shops, a gym, plain windows, doors, garages and gates, each at a place on a
wall, with its width, height, panes, frame and colours. A shop says its trade (clothes, books, flowers, bread, office,
grocery, café, salon, empty; a florist and a grocer have boxes at the back, not shelves of books) and where its entrance is; an awning, frosted film on the glass, a code or tag panel
beside the door and up to four signs are its own choice.

- **A wall with fronts owns its ground floor.** It draws no window, sill, awning or shop pattern of its own
  down there, no rain pipe where a front or its name stands, and no bay window hangs over a front. So the data must
  list every ground-floor opening of that wall, the plain windows too. A wall without fronts looks as before, its shop
  light on the pavement too.
- **On a slope** a front stands on the highest of the pavement along it and reaches down to the lowest (the step, or the
  colour round it). It still ends under the windows of the first floor and under the roof: the sill goes down first,
  then the height. With less left than its kind needs it is not drawn, and a wall with none drawn keeps its own windows.
  A door on its own stands on the pavement where it is. A shop's or gym's entrance keeps its windows where they are and
  takes its door, step, handle and keypad down to the pavement at the door, with glass over the door.
- **Nothing lies over something else.** Two fronts that overlap a little are each cut half way. A flat sign that would lie
  over another on the same wall goes over or under it, or is left out; beside a neighbour that has a name, a board
  stays on its own side of the middle between them. An awning ends short of a sign that stands out across it.
- **Signs** are a board, letters alone, a lit box, a blade out from the wall, letters on the glass or a small plate, with
  one of six kinds of lettering, a plain shape beside the words (cup, barbell, leaf, book and so on) and light at night
  on their face, behind them or from small lamps over them. A text is at most 28 letters, is cleaned of everything that
  cannot be seen, and is only ever drawn to a canvas: never HTML, a link, a log line or an error text.
- **One sheet of letters** for the whole street, a distance field, so a name stays sharp from the window and does not
  shimmer. The letters are the device's own fonts and nothing is downloaded, so a sign looks a little different from
  one device to the next.
- **A panel by a door** has a small light, twelve keys, a field to hold a tag to, or both. The keys carry 1 to 9, a star,
  0 and a hash, as every code pad does (`web/src/lib/keypad.ts`: lines worked out in the shader, sharp from a metre and
  nothing to load; the post by a drive has the same). There is no field for a code, and none is ever drawn.
- **Lit at night** by `lit` and `warm`: a lit front shows its room and lights the pavement before it, an unlit one does
  not.

**Privacy.** Signs are for businesses and plain notices such as "No parking". Never a resident's name, a door code, a
phone number or a logo. A name is text only. Real names belong in the owner's private street file (docs/PLACE.md), never
in this repository, where every name is made up. The street from the map reads no names, so it has no signs.

**What it costs.** All panels, signs and keypads are one mesh with one material (`street-fronts`); what stands out
(awnings, sign boxes, handles, ledges, panel housings) goes into the houses' own `bits` mesh.

| | Computer | Phone |
|---|---|---|
| Triangles of all fronts and signs, at most | 24,000 | 8,000 |

- One front takes at most 220 triangles within 60 m of the home, 60 up to 150 m and 12 beyond. Signs come first; an
  awning with no room for all its stripes has wider ones.
- At most 16 fronts a house and 240 a street, 320 signs a street; the farthest are left out first.
- Without a graphics card nothing stands out (no awnings, boxes or handles) and a gym shows plain glass.

## Seen from outside

`clear.ts`. In the building view a house that hides more than a tenth of the near walls of the home's own house goes, and
comes back when it hides less than a twentieth. So does one that hides more than 16 % of the pavement and the street at the foot of
those walls: a building seen without its street stands on nothing. It fades in a quarter of a second as a fine grain; with Reduce Motion it
is simply gone. On its plot lies a small garden, with shrubs of five sizes (`SHRUBS`) and four greens (`stShrub`) and a sunken row of stones between lawn and path: a lawn with narrow gravel paths (`ground.ts`), bushes along its rim, a small tree or two and a bench (`crowd.ts` `gardens`); nothing of what grows there is drawn while the house stands. While you fly in, walk or look out of a window every house stands. The lamps'
wires stay to be seen from the air, fainter with distance, and end at 170 m: a lamp never hangs on nothing.

In a tall picture (a phone) every house goes that is nearer to the eye than 86 % of the way home (`TALL`): from so far off its roof would fill the lower half of the screen and hide the street.
In a wide one so does a house right before the home (`WIDE`), up to 76 m from the eye: its roof filled a corner of the picture.
A house also goes when it stands within 52 m right before the eye, between it and the home (`LOOMS`): only a cropped piece of its wall or roof would be in the picture. While the camera moves there is some play, so nothing flickers; once it rests the choice is made again without play. The same view so always shows the same houses, whichever way the camera came.

**With the home open** (the home view) a house goes only when it stands between the eye and the home's rooms: it hides more
than 5 % of a few points 1.2 m over their floors, and comes back under 2 %. That is mostly the other part of a house the map
holds in two, or the neighbour built against it: without this it covered the rooms whole. From inside the rooms nothing
stands before them, so while you walk every house stands.
Only your own eye judges this: a mirror’s camera and the ones that draw shadows stand elsewhere and are not asked.

## Nothing of it in your home

`keep.ts`. A street is never exact: a map may draw a road along your wall or the house next door into it, and a home may
be saved a metre or two out. Nothing of the street is ever drawn in your rooms (with their walls) or inside your own
building (its yards are outside), on any floor, by day or night.

- **Every material of the street** leaves out what would be drawn there: ground, houses and their balconies and awnings,
  tree crowns, shadows, wires, the lamps' glow. So what a new part of the street is made of must use `outside` or
  `keptOut`; `test/street-keep.test.ts` asks every one of them.
- **What would stand there whole** is not put there at all, so there is never half of it outside your wall: cars, people,
  lamps, bikes, benches, signs, bushes, and a tree whose trunk is in it. A long thing is measured from end to end, and a
  lamp from its pole to its glass.
- **What goes with a thing goes with it**: its shadow, and a lamp’s glow at night. A lamp left out lights nothing, no
  pool on the ground and no wall, and a car on its way that is left out has no headlights on the road: the map of the
  lamps' light is then worked out again, once for each home or place (`leaveOut` in `light.ts`).
- **Nothing drives into your home:** the street is a still picture, so a car never comes or goes while you look.
- With the home open nothing hangs over your rooms either. In the building view it does: a crown over your roof stays.
- Under your floor the street is as it is: higher up, the cars below are still there.

## Trees, cars and small things

`crowd.ts`, `trees.ts`, `shapes.ts`. **A tree** is grown by code: a trunk, limbs, branches, and a
tuft of leafy twigs at the end of each branch, with gaps between them where branches and sky show. Near, further off and
far away are the same tree with fewer and bigger twigs. In winter it is the same tree again, and its twigs carry no leaves; they are dark, thick and fairly straight.
A leaf takes the light the way its tuft and its crown face, the sun gets dimmer on its way through the crown, some of it
comes through the leaves, and a house's shadow creeps over a crown softly. A crown keeps one dull green: the blue of the
sky is taken off it. At night a street lamp lights the leaves round it, and the town's sky and windows light every crown a little, so none is a black hole. The pictures of the twigs are drawn by code too,
and their edges are soft where the screen has several points a pixel.

Limes, cherries, bushes, pines; parked cars; bicycles, benches, tables, hedges, bins, signs and
lamps, each kind drawn in one go. The four kinds of car are one model: stretched, taller, and cut in another way behind (a steep back, or a boot). A car far off is a rounded one made by code (`farCar`), with bonnet, glass, pillars, wheels and lights; only past 240 m is it a plain one (a phone draws at most 80 of the rounded ones).
**What a car is made of** is worked out in the drawing itself, from where a point lies on the car (`paint.ts`): no picture, no model and no draw more. Paint has a coat of lacquer that mirrors the sky, the houses across with their windows and the road; doors, bonnet and boot have joints; glass is dark, with the seats behind it and the light of the windows on the other side; lamps, chrome, plates (grey marks, no letters) and the spokes of the wheels are told apart. Right under a car it is black, with a soft rim (`blob` 3). A machine without a graphics card keeps the plain cars.
**On their way** (`traffic.ts`): at most ten cars stand in their lane as if caught by a photo, clear of crossings, corners and everybody. By night only these have their lights on, and `beams` lays the light on the road before them into the lamps' own map. Parked cars are dark.
**People** stand still, upright and calm: a man in a jumper, a woman in a coat with a bag and someone with a backpack
walk; somebody in a long coat and a scarf and a woman in a skirt stand (a phone has three of the five). Coat, trousers,
hair, skin, bag, height and build differ from one to the next. The drawing itself bends each one (`bodyShape`): six steps of a walk in turn, slighter or stouter, short or long hair, a knot or a hat; it costs no model and no draw. About 1000 triangles each across the street, a few simple
shapes far away (`farPerson`, one draw for all of them, seen up to 460 m off, on a phone too; bikes and café tables have such a
plain shape as well: `farBike`, `farCafe`). A street whose data has none gets a few on its pavements (`passersBy`); a `caller` stands like anybody
else. A bicycle across the street is `airBike` (round tyres with a pale rim, a frame of round tubes); its shadow is its own outline, in the same
sheet and draw as people's. `ready` marks a person's hands so that a changed step never pulls them, and darkens what the body keeps the light from. No parked car has the colour of the two before it (`carColor`). The demo keeps the pavement right under the home empty: there the eye is on the rooms. Round the home somebody is on every crossing, and people meet under the lamps. **Cafés** put tables under parasols on the pavement. Lamps hang on wires over the street, stand on
iron posts with a bell-shaped head, or are low ones for a park. One stands on three corners of the home's block, by the crossings. Round the sample home they are posts, clear of trees and parked cars.

## Far away

`far.ts`. The town up to the skyline is one mesh of blocks with a hint of roofs and windows. Near and tall ones come
first when there is not room for all. The nearer long blocks are rows of houses (`buildRow`): every 15.5 m another one, with a height, a colour,
a roof (ridge, mansard or flat), a chimney and windows of its own size and spacing. Other near blocks have slanted roofs with three chimneys each, on a phone too.

**From high up the town stays a town.** The haze is measured as if you stood lower: from 60 m up, most of the height is taken off the distance (`light.ts`).

**A street from the map** (`lib/street-osm.ts`):

- Courtyard blocks, driving streets, parks, woods and water are asked for as far out as the houses (700 m), not only 260 m. What is sent is the same: the home's place, rounded as before. The answer is bigger (about 12 % for a made-up dense town), under the same 32 MB limit.
- Past the near ground, streets, parks and water are one flat mesh (`ground.ts`, `street-beyond`, one draw).
- A far block round a courtyard is built as its wings, so no roof covers the yard.
- Past 700 m the town goes on to about 1 km by a rule: the blocks of the outer part are mirrored over the rim. These are not real houses. Where there are few houses, nothing is added.
- Within 180 m, courtyards and open spots between houses get a patch of grass, a tree or two and here and there a hedge, since the map seldom says what grows there.
- More green and water than a street holds (300 areas): the nearest stay.

**The photo from above** is never laid on the ground as a picture: a roof on it would lie flat beside its house. Where the photo is green, the ground is green.

## Weather and seasons

- **On the ground:** rain and thunder make it wet, snow covers it, everything else leaves it dry. Only while the light
  follows the real sky (Live, docs/LIVE-SUN.md); otherwise it is dry.
- **On the trees:** bare from November to March, fresh leaves in April, yellow and brown ones in October, green in
  between. South of the equator half a year later. Near the equator always green.

## The sample street

`demo.ts` makes the sample home's street from rules and a fixed list of numbers: about 380 houses, 550 cars, 580 trees
and bushes, furnished yards and a park with a pond, the same on every visit. By the home every street has a row of bicycle hoops between its parked cars. The yard inside the home's own block has a
lawn with a tree, beds, a table, bikes and a lamp (`ownYard`), because back windows look down on it. No place in it is real.

Across the back street, where the home's north windows look, stand a café with a striped awning (Puddle & Crumb), a book
shop (Tinderleaf Books), a gym (Bramblewick Gym), a flower shop (Fernwhistle Flowers), a door and a garage with code
panels and two plain windows, with two waste baskets and a row of four recycling banks on the pavement. Café tables
stand before the café only, so no parasol hides another name. The yard has three yard bins, a small pergola with a
planter and two rows of flowers along the wall (in winter the blooms are gone and brown clumps stay). The names are made
up. The home's own house has a sign and a garage with a code panel of its own (docs/BUILDING.md "The demo house").

## Files

- `web/public/assets/street/1/` and `ground/1/`: pictures (WebP) and models (`.pack`). A computer
  loads at most 3.6 MB of them, a phone at most 1.8 MB. All CC0, with their makers in `CREDITS.txt`.
- **`.pack`** is a plain list of corners and triangles in gzip, unpacked by the browser itself (`pack.ts`). No wasm and
  no workers, so the site's security header stays as it is.
- They are loaded the first time a street shows, never before, and are not in the service worker's first download.
  Until one arrives, or if it never does, a plain stand-in of the same colour is used.
- The folder's number goes up with every change: files under `/assets/` are kept for a year.

## Tests

`street-spec`, `street-engine`, `street-osm`, `street-source`, `street-host`, `street-keep`, `street-fronts`,
`street-things`, `sign-sheet` and `engine-street` in `web/test`, and `web/e2e/street.spec.ts` (with a picture at night
from the window across from the fronts). No test asks the real map: `web/e2e/test.ts` answers for it.
