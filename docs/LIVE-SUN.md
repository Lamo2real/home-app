# Live sun, and the light of the 3D home

The 3D home, the building and the street stand in one real light, by day and by night. In **Live** mode that light
matches the real sky over the apartment right now: the sun stands where it really stands, comes in through the real
windows at the real angle, is as strong as it really is, and disappears when it is cloudy or below the horizon.

## What the owner sees

- The time-of-day control gets a sixth option, **Live** (first, and the default once the home's
  location is set). The five fixed moods stay for previewing.
- In Live mode a small readout next to it says what the sky is doing, in a few plain words on every screen: "Sunny · sun low",
  "Overcast · no direct sun", "Sun down · up 08:41". Tapping it opens a card with the numbers: "Sunny · sun 24° high in the
  south-west · 610 W/m²" or "Sun below the horizon · set 15:12 / rises 08:41" (before dawn the sunrise comes first), sunrise,
  sunset, cloud cover, direct and diffuse light, and when the weather was last updated.
- Sun patches fall on floors, walls and furniture through the window openings drawn in the Plan, and
  move through the day. Cloud cover softens and dims the direct light; fully overcast means a grey sky, even light
  and no hard shadows. After sunset the sky goes through blue hour to night.
- The five fixed moods (Sunrise, Afternoon, Sunset, Blue hour, Night) are five moments of the same light. Their sun
  stands where it lights one of the two walls you see, whatever way the home faces.
- A moment after you stop, the picture quietly gets better: softer shadows, darker corners, cleaner edges.
- The tour (`/tour`, docs/TOUR.md) keeps its own blueprint look. None of this touches it.
- If the location is not set, Live shows a one-line prompt linking to Settings.

## Where the home is (Settings → Location)

- **Use this device's location** (browser geolocation; asked once, used only when the owner taps it),
  or type latitude and longitude. The owner's street address is never sent anywhere.
- **Which way is north**: an angle in degrees, set in the Plan with a compass handle (drag or type),
  so the windows face the right way. Default 0 = plan "up" is north.
- Stored in the layout as `site: { lat, lon, northDeg }` (CONTRACT §5), so it syncs across devices
  and is editable like everything else. Coordinates are kept to 4 decimals (~10 m).

## Where Live's numbers come from

- **Sun position** is computed in the browser every 30 s from the time and `site` (NOAA/SunCalc
  formulas, no network): azimuth and altitude, plus sunrise/sunset. The engine converts it to a
  direction in the model using `northDeg`.
- **Weather** comes from the API: `GET /api/sky` returns current cloud cover (%), direct and diffuse
  shortwave radiation (W/m², Open-Meteo's instant values, not its 15-minute means), `isDay`, a short condition (clear, partly cloudy, overcast, fog, rain,
  snow) and `fetchedAt`. The backend asks Open-Meteo (keyless) for the site's coordinates rounded
  to 2 decimals (~1 km), caches the answer for 10 minutes, and keeps serving the last good answer
  (flagged stale) if Open-Meteo is down. The app refreshes it every 10 minutes while visible.
- **Live is a mood too** (`liveMood`): the sun's height picks the mood between the fixed ones, the clouds pull it toward
  the grey one. The sun's own light comes up from nothing over the first 4° above the horizon and is off below it:
  twilight and moonlight are soft light only, never a sun patch. The readout's "up" follows the sunrise and sunset it
  shows.
- **Every 30 s there is a new sun, but not a new picture.** Less than half a degree or 1.2 % of the light since the last
  picture draws nothing at all, and small steps add up until they show. A small step (up to 1.5° or 5 %) keeps the
  finished picture on the screen and the new one fades in over it. Only a real change (a cloud, another mood) starts
  over.

## One light for everything

The code is `web/src/engine/light/`. One sky lights the rooms, the building and the street, and one sun throws all the
shadows. What it is made of:

| Part | What it does | File |
|---|---|---|
| The sky | A photograph of a real sky lights everything from all sides, and is what you see behind the houses | `skies.ts`, `sky.ts` |
| The mood | How strong and which colour sun and sky are, and how the picture is taken | `moods.ts` |
| The sun | One light with a shadow | `caster.ts`, `home-light.ts` |
| The rooms | The light that walls send back, for each room | `plan-map.ts`, `rooms.ts` |
| Contact | The soft dark at the foot of furniture | `contact.ts` |
| Outside | Walls, windows, roof, ground, street lamps | `surfaces.ts` (the house's own shaders: `engine/house/material.ts`) |
| The fly-in | The cut through the building | `cut.ts` |
| The still view | The better picture once nothing moves | `still.ts` |
| All shaders | One change to three.js's own materials, shared by every one | `shaders.ts`, `shared.ts` |

three.js's own materials need nothing to take part: they read shared numbers. All zeros mean "as three.js draws it":
that is how the light steps aside for the tour.

**The picture.** One curve for all moods (AgX with a little more punch): bright things roll off softly instead of
turning flat white, and a strong colour stays that colour: the curve alone would turn bright blue toward sky blue and
bright green toward yellow, so the light's own hue is put back after it (`ltHue` in `shaders.ts`). It opens up in the dark
as an eye does, never all the way: dark stays dark.

**Lamp colours stay true.** The eye gets used to warm lamps, so white lamps look white-ish and candlelight stays warm
(`adaptTo`). A coloured lamp must not be shifted by that: the same balance is taken out of its light first
(`lampLight`), so red, green, blue, pink, purple and teal look like their Hue swatches next to warm white lamps too.
On a cream wall red, green and blue lie within 2° of their swatch's hue, purple, orange and teal within 6°, pink 11°.
How warm or cool a white lamp is still shows: 2200 K is amber, 6500 K is cool. Where a white lamp shines on the same
wall as a coloured one the colour is paler, as in a real room.

## The skies

Eight photographs of real skies from Poly Haven, all CC0 (`web/public/assets/sky/CREDITS.md` names each one and who took
it): `morning`, `day`, `low`, `winter`, `golden`, `blue`, `night`, `overcast`. For each there are two files: the sky's
light (`_env.jpg`, 1024 × 512, a JPEG with a gain map, so it holds far more light than a screen can show) and the sky as
you see it (`_sky.webp`, up to 4096 × 1152, from straight up to 11° under the horizon). Phones and slow computers get half
the size from `s/`. All full ones are 0.9 MB together, all small ones 0.4 MB; a visit loads only the skies it shows, and the
sharp picture only once you stand in a room (from above there is no sky to see).

- **The sky you see is the light that falls on the home.** Both files of a sky are made from the same photograph with the
  same colours and hold the same light, the sharp one as c = L / (1 + L). Measured over each height of the sky they are
  within 3 % of each other. A new sky must keep to that, or the horizon shows a line.
- **What is far fades into the sky right behind it**, in its own direction: warm toward the sunset, dark away from it. The
  ground, and the ground beyond the ground in the sky's own shader, ask the same function (`ltBehind`), so there is no edge.
- **Nothing waits for a picture.** `skies.ts` holds a small table of each sky's colours. The first picture is lit by that,
  and the photograph takes its place when it is there. If it does not load, the painted one stays. A file is never asked
  for twice, and the service worker does not store any of them ahead of time.
- **The sun in the photograph is turned to where the sun really is**, and taken out of its light: the sun is a light of
  its own, with a shadow. Glass never mirrors it, so nothing glints.
- **The moon in the night photograph is held back** (`MOON_CUT` in `sky.ts`): it stands low, and seen with a night's long
  exposure it was a white glow over the roofs. The light this takes is given back to the whole sky.
- No WebAssembly: the files are read by the browser itself, under the live security header.

## The moods

| Mood | Sky | Sun |
|---|---|---|
| Sunrise | `morning` | low, warm |
| Afternoon | `day` | high |
| Sunset | `golden` | low, orange |
| Blue hour | `blue` | none |
| Night | `night` | one faint, cool moon to the side; the lamps and windows are the light |
| Live, clear, by the sun's height | `night` under -6°, `blue` up to the horizon, `morning` or `golden` up to 3°, `winter` up to 12°, `low` up to 36°, `day` over that | where it is |
| Live, cloudy | the same, over to `overcast` as the sun is veiled | fades out |

Each mood says how bright the street is seen, how the open home from above, and how a room you stand in: they are three
different places to take a photograph (`out`, `home`, `walk`). Between two moods the light slides; the photograph of the sky
is the nearer one's.

Afternoon's sun stands to one side of the building's front, so one street front is in the sun and the next in shade, and
the front across the yard is sunlit when you look out of a yard window. It lies in patches on the floors on the street side.
The fixed moods turn their sun from the way the building's middle sees the home. A house that says from which side it is
seen (`home.seen`) may have its home elsewhere, and the afternoon sun could then stand nearly behind the viewer (walls
lit flat and pale, shadows hidden) or behind the house. So there the afternoon sun is kept 50 to 125 degrees round from
the view, on its own side (`litFrom` in `moods.ts`). The other fixed moods are not turned.
**Walking, a fixed mood's sun comes in at the windows of the room you walked into** (`sunInto` in `rooms.ts`): slanting, on the
sill and the floor, no higher than the mood has it, and it stays there for the whole walk. Where enough of it came in already
nothing moves. In a room with windows on two sides Afternoon has two of them, one light and one colour: the sun in the room (`sunIn` in `home-light.ts`) lies on
the sill and the floor, and the sun outside (`toSun`, `ltSunOut` in the shaders) skims the house you see, so that wall
stands in the sun with the shadows of its own eaves, sills and balconies on it. From inside nobody can tell. Everywhere else they are the same. Going out puts it back. Live's sun is the real one and never moves for this. With a high sun behind you the houses across
stand in it, and the view out of the window is held back (`SUN_ACROSS`), so they are bright but not washed out. Those shadows are real: one picture of the
house as the sun sees it (`house/sun-map.ts`, 2048 points wide, 1024 on a phone), made at the first step into a room by day and again only when the
sun has moved, never without a graphics card. The sun gives flat ground about
four times the sky's light, as on a real clear day: sunlit plaster is nearly white and the shade keeps its colour. In the
shade the pavement throws a little warm light up the foot of a wall (`ltFill`); under a grey sky there is none of that. By day
paint, brick and leaves outside get a little of the colour back that the tone curve takes (the end of `AIR` in `shaders.ts`).
Outside, the still view also smooths small grain between
points that look alike (`soft` in `still.ts`); inside it does not.

## The rooms

Rooms with no wall between them are one space (an open kitchen and living room). For each space the light of its lamps
and windows, times what its walls send back, gives one soft colour (`rooms.ts`). That is why a lit room's walls are never
black, and why a red lamp warms a whole room. Seen from above, the open rooms get the sky's light too: a little less
under Live's roof, so the sun's patches stand out. An open doorway lets each room's light into the next. While the view moves,
a lamp lights only its own space, so no light comes through a wall. At most 12 spaces, 16 lamps with a light of their own.

**Light through a doorway** goes the way it would (`ltDoorway` and `ltThrough` in `shaders.ts`). For each spot within 2 m of a
doorway the shader knows which one it is (`plan-map.ts`; at most 14, `ltDoor`) and works out how much of what the spot can see is that
opening: so much of the next room's light reaches it. It falls off softly over the floor and the side walls, the wall the door is in gets none,
and the wall over the door keeps it off the ceiling beside it. A lamp next door reaches a spot when the line between them goes through the opening.

By day an upright wall outside gets more of the sky on the sun's side and less low down in the street (`ltFront` in
`shaders.ts`), so walls in the shade are not one flat colour. Metal keeps about a third of the sky's blue.

**No room is black.** Every space is seen with a least light (`LEAST` in `home-light.ts`): at night a dim, slightly cool
one, as moonlight leaves a room with its lamps off (seen from above less of it, `LEAST_ABOVE`, and a cool grey, the moon in it too, `MOON_ABOVE`, its patches on the floors plainer than when you stand there, `MOON_ROOMS`, and more of a lit room comes through its open doors, `DOORS_ABOVE`: a dark room is as much in the night as the street, and an open door throws a warm pool in, and the night comes in at the windows of the rooms with no lamp on and fades across them, `NIGHT_PANE`, softly: no bright spot on the wall beside a window that is cut away; some falls in from the open top, `SKY_ABOVE`, most of it on what faces up, so a bed, a desk and a bath stand out from their own sides and from the floor, and the corners are darker). Standing in a room with no lamp on, what a lit room sends in by the door is kept (`ROUND_ADOOR`): a dim warm fill; by day the light that finds its way into a hall or a bathroom with no
window. A room with light of its own hardly gets any of it, and it has no side it comes from. By day the eye also takes most
of the sky's blue out of a room, so white walls and ceilings are white; a sunset stays warm. Between two doorways that lead to
different rooms neither counts, so the light has no edge there (`plan-map.ts`).

Standing in a room by day, its windows are what lights it: bright near the glass, less than half as bright across the room, so
what comes round from the walls is held back (`ROUND_DAY`) and corners and the feet of things are darker. A pane shines
evenly to all sides, more down to the floor than up to the ceiling (`ltPane`). The outside is seen brighter than the room, but not
so bright that its colours go: they get a little back, and the sky more, so it keeps its blue (`sky.ts`). The
still view draws each window as a lamp of its size with real shadows; while you move the shader adds the same light without
them (`ltWindows`, 8 windows at most). What comes round is less where surfaces meet (`ltCorner`: skirting, ceiling, corners; where a wall meets the ceiling runs a thin cornice, `cornice` in `build.ts`; living rooms, dining rooms, kitchens, bedrooms and offices have a plaster frame on the ceiling and a rose round a hanging lamp, `plasterwork`),
and curtains let the day through (`LT_SHEER`, and a window's own light goes past them); they hang a hand from the glass, so the whole pane lights them, never one point of it. The sun's patch is never so bright that the tiles under it are gone
(`ltInside`, `PATCH_MOST`; a floor's own sheen of the sun and of the windows is held back by day, `SHEEN`, so the wood's grain shows in the patch), it lights the room from where it falls: the floor there sends warm light up at the wall, the radiator and the furniture beside it (`sunPatches`, `ltBounce`). A bathroom's white tiles send more of it back.

The ceiling is lightest over a patch and toward the windows (`ltCeil`), and wood in the sun is a deeper, warmer wood, not a paler one.

**Out of a window by day** you mostly look toward the sun, at the shady side of the houses across. The eye opens for that (`SHADE_ACROSS`): the
yard is brighter than the room, as in a photograph, and never so bright that its paint turns pale. The wall across is the nearest thing out
there: its paint is deep and full, its ledges and reveals dark, and no sheen of the sky lies over it (`seen` in `house/material.ts`; the street's houses the same in `street/light.ts`). What the sun hits over there is held back (`ltAgainst` in `shaders.ts`),
so a roof keeps its colour and its seams and never turns into a white strip. The air over the yard shows a little (`YARD_AIR`), and in the
still view only what is far goes soft (`LENS`: from 35 m on, all of it at 120 m). That costs nothing, as each of its pictures stands on another point of the lens.

In the evening what comes round is held back too (`ROUND_NIGHT`): each lamp is a pool of light and the wall between two lamps is darker.
White paint is seen as white there: most of the lamps' yellow is taken out of what comes round (`ROUND_WHITE`), and a lamp's own pool stays warm.
A coloured lamp keeps its colour. In the still view a lamp is taken larger than its shade (`SOFTER` in `still.ts`), so a leaf's shadow is sharp on
the pot and soft on the wall behind.
A room with its lamps on gets hardly any of the least light either: that would be one flat grey over the pools. **A lamp's shade shapes its
light** while you stand in the room (`ltShaded`; `buildFixture` says which shade it is): a drum of cloth lets it out above and below and
only a little to its sides, a hanging lamp shines down, a dish under the ceiling more down than along it. **Leaves let light through**
(`LEAF_MARK`, on the one shader all furniture shares): one with the lamp or the window behind it glows a little yellower, and none is black.

**A room of white tiles is brighter.** Its walls hand the light on again and again, so more of all its light comes round
(`TILED` in `rooms.ts`; by day `ROUND_TILED`), its least light is higher (`WHITE_TILES`) and the eye opens a little wider for it
(`TILED_WIDE`): white tiles are seen as white. That holds for a space that is a bathroom and nothing else. The tiles and the bath
mirror the window as a shape with edges, a little different in each tile. Glaze takes that from the
shader's own windows, moving and at rest (`ltMirrored`), never from the still view's window lamps as well: the two together
burnt a patch of the wall out, and a lamp's few places left stripes in it.

**With no lamp on** a room's window is its light at night (`WINDOW_KEY.dark` in `rooms.ts`): the desk, the sill and the far end can be told apart, and it is still night.

Wall paint has a fine roller grain (`ROLLED` in `materials/palette.ts`), gone where it would be smaller than a point of the picture.

At night the window glass mirrors the lit room (a lamp's shade four times as bright as it is drawn in the room, or it is a brown box in the glass), moving and at rest: docs/WINDOW-VIEWS.md "The glass itself".

### Light that bounces

**Switched off** (`BOUNCE` in `light/shared.ts`), judged in finished pictures at five fixed cameras, on a big screen. In place of the room's own falling off
it made a dark room beside a lit one flat and grey-blue and the rooms duller. Only as a part of it, as it is written now, nothing looked worse, but hardly
anything looked different either: not worth a worker and a picture on the graphics card.

Standing in a room, what comes round is followed with rays (`light/bounce-rays.ts`) and not one colour a room: the floor sends its colour up
a wall, a cupboard darkens the corner beside it, and a lit room shines in by an open door and is gone at the far wall.

- **Points.** Every space has its own box of points, 28 cm apart (36 cm on a phone), 160 rays from each (96). A ray that meets the plan's plain
  blocks (`lib/photo-rays.ts`) keeps which small piece of a surface it met. The lamps', the windows' and the sun's own light is worked out for
  those pieces, with what stands in its way, and goes round four times. Another lamp or sky is only added up again; only another plan needs new rays.
  A point inside a thing takes what those round it have, and no point ever takes anything from another space, so nothing gets through a wall.
- **Only the shape of the light** comes from there. How strong and what colour a room's light is altogether stays with `lightRooms` and `lift`: each point is a
  share of the middle of its own space (`pack`). So the exposure, the eye and all their limits are as they were.
- **In the shader** `ltBaked` goes on top of the formula in `ltRound` (`BAKED_SHAPE`: how much of it), for walls, furniture and you alike, by numbers only: no shader of its own
  (`ltBake.w` 0: the formula alone). Through an open doorway both rooms' light is mixed as before, so there is no line on the threshold. The drawn shade in the corners stays.
- **When.** `light/bounce.ts` asks `bounce.worker.ts` once you stand in a room, beside the page's own work: never before the first picture, never from above, on
  the tour or without a graphics card. What it says never goes into a still view that is being made: it waits for the end, and the new picture fades in over the finished one.
  Until then, and when a worker cannot run, the formula does it alone. `BOUNCE = false` turns all of it off, and takes it out of the shaders' text.

## Shadows

- **The sun's**, one map for everything. The home's walls and furniture are merged into two colourless shapes (`caster.ts`),
  so drawing it again costs two calls (none in Live's night: a sun weaker than `SUN_LEAST` counts for nothing and throws no shadow; the fixed Night's moon does), and it can follow the fly-in's cut. Its edge is as soft as the real sun's at that
  distance, softer behind thin clouds.
- **At the foot of furniture** the floor is darker, whatever the light (`contact.ts`), in the still view too: its shadow maps are too coarse for the last
  hand's width under a sofa or round a pot. How it is made: looked at from below once per plan,
  and again when furniture fades out of the camera's way or comes back while you walk (`leaveOut` in `caster.ts`): what has gone
  leaves no dark patch on the floor. A polished floor shows it too: at a thing's foot the sheen is that thing and not the
  bright room behind it (`ltStood` in `shaders.ts`, the same picture looked up where the mirrored ray passes), so a pot has a faint dark reflection.
- **On the wall behind them** (`ltBeside` in `shaders.ts`): that same picture also knows how high what stands on a spot goes. The walls' paint looks it up at three
  distances from the wall, a little toward the light, and is darker there, softly, up to the thing's height: behind a plant, under a desk, beside a curtain. The thin shades
  drawn on a wall (round a picture, a door frame, a radiator, `halo` in `furniture/wall-dressing.ts`) are as dull as the wall and take part in it (`WALL_MARK`), so they only ever darken.
- **The light that comes round** comes evenly from all sides. Made stronger from the side of the lamps it left smears on bare walls and ceilings.
- **The moon in a dark room** is taken much wider than it is (`MOON_SOFT` in `still.ts`): a soft patch, never a wedge with an edge.
- **On tiles** the wall is darker round what stands or hangs close to it: the bath, the shelf, a towel, the mirror. That is on
  the tiles' own corners (`shaded` in `furniture/wall-dressing.ts`, docs/MATERIALS.md "On the walls").
- **Grain**: each picture of the still view looks at a lamp's or a window's shadow in other places, by a number that is *added* on
  from picture to picture (`ltSpun`). A window has one picture in five or so: multiplied in, that number came out the same each time, and
  the grain stayed where a shadow meets the sheen of a window on the floor. A phone's still view has fewer pictures, so each sends
  nine rays into its piece of the sky instead of five. In a room of white tiles what is near sends half of that light on by itself
  (`ltLampRoom[0].z`), so the corner behind a bath is not a grainy dark patch.
- **What hangs on a wall and stands out from it** (curtains, radiators, open doors) is in that shape too, so it darkens the wall and
  the floor beside it. What lies flat on it (less than 3 cm: picture frames, trim) is not. An open door that goes for the camera
  takes its shadow along, as furniture does (`leafKey`). A curtain's shadow ends a hand under its rod (`UNDER_ROD`): a lamp close by
  shines up past it, and every fold drew a grey scratch on the wall over the rod. Toward that end its folds go flat behind the cloth (`FLATTENS`), or their
  shade on each other would stop in a straight line across the curtain.
- **Lamps' own shadows** are in the still view only.
- Glass throws none.

## The building and the ground

The house and its windows are drawn as docs/BUILDING.md says ("How it is drawn"); this part gives them their sun, shadow,
sky, exposure and lamps. The street (docs/STREET.md) gets the same sky and sun, and while it shows it is the ground. The photo from above, where there is one,
is lit as the ground it shows; it goes on past its edge as plain ground until the haze takes it. A home with no building
round it stands on a lawn. The light the ground sends back up is nearly grey, so grass never turns the walls green. Street
lamps light the ground and the lower walls at night: the street's own, the 12 nearest to the building, or eight round the
block when there is no street.
**The moon of the fixed Night is a real light**: cool and faint, so a roof's two sides can be told apart (`MOODS.night`). It is not what lights the picture: the street lamps, the shops and the lit windows are, or the night looks like a dim grey day. The rooms get it as strong as before (`moonIn`). It is on the house, the street and, a good deal weaker (`MOON_IN`), in the open home. Standing in a room with its lamps on there is as good as none of it (`MOON_LAMPS`), and the floor mirrors no window: next to lamplight nobody sees moonlight, it would be a grey patch on the wood that comes from nowhere.
The sky gives so little that a side the moon does not reach is plainly dark, most under cornices, sills and balconies. A night's blue changes how bright a thing is, not its paint: roofs keep their own copper, tile or zinc, dark, a slate or zinc slope a cool grey, a flat roof a plain one, with the moon's pale light only along their seams (`stTown` in `street/light.ts`, the roof lines of `house/material.ts`). All of this comes in with the street lamps (`hsMoon`), not with the first lit window (`hsLit`): at dusk the home still stands in the blue light its whole street stands in. Live does not know where the moon is, so there no moon is drawn and nothing throws a shadow: the town's sky is only paler on one side, the side the fixed Night's moon is on (`StreetSky.side`, `hsNoMoon`, `stNoMoon`).
Its colour is held back on the house (`hsGrey`), and the light over a yard is low, so that a lit room is always
brighter than what is seen through its windows (`hsGrey`, `hsDim`, `hsYard` in `house/material.ts`). Beside the open home the walls
outside get about half of that light, the roofs more, the street and its lit pavement about half (`homeOpen`, `stHush`), so the lit rooms are the brightest thing in the picture. From blue hour on the
lit sky over a town (weak: the moon is the light) also reaches the roofs, most what faces up, the sides of dormers and the chimneys (`hsMoonlit`), and sheet metal mirrors it, so their own
colour and seams can be read; the houses around get a little less (`stMoonlit` in `street/light.ts`). Pale walls in the sun
are held back a little, so their plaster shows and does not turn white.

### Shapes from far away
In a fly-in the whole home is a hand wide, yet every tile, cushion and curtain fold was drawn in full, and once more for the
sun's shadow. `engine/lod.ts` makes a simpler shape of each: corners of one piece that lie in the same small cell (2.2 cm on a
phone, 1.2 cm on a computer) and face the same way are one, and triangles left without a surface go. A piece thinner than that
(a chair's leg, a rail) has smaller cells, so it never vanishes. It is only another list of triangles over the corners the
graphics card has, put in just before a picture is drawn and taken out right after, and only when a cell is under about two
points of that picture. The still view always draws the whole shapes. The home's one shadow (`light/caster.ts`) is made of
such shapes too (4 cm on a phone, 1.2 cm on a computer). On a phone your
own shadow, and you in a mirror, are simpler as well. Without a graphics card none of this is made.

**Only the side you look at** (`engine/sectors.ts`). The street and the building stand all round the home in a few large shapes. Out of
a window all of each was drawn for the little that shows. Their triangles lie in order round the home, in 48 slices like a cake's, and a
picture draws the one run of slices it can see. It is still one draw, and nothing that shows is ever left out; a shadow has all of it.
While you walk the outside shows only through the windows: `walk-hide.ts` finds the part of the picture they lie in, and the slices, the cars and the
people outside it are left out too (all of it counts again when a wall to the outside opens for the camera). When only the shadows are asked for (before a mirror's picture, or for your own shadow), nothing else is drawn (`drawShadows`).

## The fly-in

Going in, the building stays whole until the camera is near; then all from the home's floor up lifts off as one piece and
fades (docs/BUILDING.md "The fly-in"), and going out it is put back. It takes 2.4 s, the camera moves at once and holds an
even speed, and the rooms are open before it arrives (`cut.ts`). The house's cut walls are soft dark, at night too. Street,
sky and exposure go over from one to the other on the way. Reduce Motion: a cut to the end, one picture.

## A still view gets better

When nothing moves, the same view is drawn 128 times (48 on a phone or a slow computer), each time with every light
standing somewhere else on itself: the sun within its disc, the sky as one direction after another with a real shadow, each
lamp and each window as a small area. The average is what a camera would see. It fades in over the plain picture (with
Reduce Motion it takes its place at once) and then stops: **0 frames while nothing changes.**

- It never holds the page up: at most 7 ms of work a frame, and nothing new is sent before the graphics card is done with
  the last of it. A touch gets the plain view back on the next frame.
- **It is sharpened at the end** (`SHARPER`, a phone's more): averaging takes the edge off fine things. A point that differs from the four beside it
  differs a little more, in light only, never in colour, and hardly past the lightest or darkest of them: no rim round a lamp or a window bar.
- **The sun's patch on a floor has the window's shape** (`sunWide`): by day the sun keeps its true size indoors, so the bars and a plant's leaves show. The moon stays soft.
  How bright a patch may be is `PATCH_MOST`; what it sends up to the ceiling has its own, lower limit (`PATCH_BACK`), or the ceiling turns pink.
- **A finished picture keeps its own colours.** The still view puts its curve over the whole picture at the end, so a photo
  out of the window first goes through that curve the other way round (`LT_FINISHED` in `shaders.ts`): out comes the photo.
  The picture's alpha says which part of it is such a picture, so its hue is left alone.
- The working pictures are given back 0.4 s after it is done, before a photograph for a card is begun. Only the finished picture is kept, as it stands on the screen (`redraw` puts it back). A very large window (over 9.5 million points) has no still view.
- The tab coming back shows the finished picture again, with nothing worked out twice. After a lost graphics context
  everything is made again, and the picture is the same as before.

## Graphics memory

A phone closes a page that holds too much of it, so on a phone (the screen's shorter side under 600 px, `smallScreen` in `pace.ts`)
the light keeps to about 40 MB, the sun's shadow map and the still view's working pictures included:

- The still view's average has 1.5 million points at most (all that a phone's canvas has), and each picture that goes into it 80 % of its width and height.
  Every picture is taken a little aside and put back in its place, so together they fill the finer points. The steps aside
  are even in every second to eighth picture too, as the sun is only in one in four (`jitter`): edges in the sun are smooth.
- Shadow maps: the sun's 1024, a lamp's 512 (spot) and 192 a side (all round). On every device their depth has 16 bits: it
  only sorts, the shadow itself is kept in full.
- The map of the sky's light is made of cube sides of 128 instead of 256, from the small set of pictures.

On every device only the sky that shows stays on the graphics card, and the working pictures go when the view has moved for 0.7 s.

## A first visit

A device that has never opened the app has none of its shaders, and the graphics card needs many seconds for those of the full
look. So the very first picture is drawn with a few small stand-ins (`quick.ts`): the same home from the same camera, every wall,
roof and chair in its own colour, with the sun and its shadows, the soft light of the sky, the lamps that are on and the street
lamps, but no reflections and no fine grain. It moves and answers like the full one. Behind it `buildFirst` (engine/index.ts) has the full look's
shaders built in the background, draws with each once in a corner while nothing moves, then fades the full look in over
0.6 s, once (at once with Reduce Motion). The street comes in with it: the building's own ground lies there until then. A device that has the shaders saved goes
straight to the full look when it is ready within 0.4 s. The studio's little pictures wait for the full look (`simple` in the `frame` event).
On another page the home is out of sight and no frame is booked: what can be built without one still is, and the rest waits
until Home shows.

What keeps the full look's shaders few and small:

- three.js writes the number of lamps into every shader. While the home is hidden, as many dark lamps stand in for its own
  (`darkLamps`), so the building from outside and the open home share theirs.
- A wall that turns see-through keeps its shader (`seeThrough`, house/material.ts).
- The home's lamps are one short loop, and what is only for rooms is left out of everything outside (`shaders.ts`).
- A shader is asked whether it is done, never read before (`compile-wait.ts`): reading waits for all that the card still has to do.
- As soon as a shader is done the names in it are read (`readNames`, compile-wait.ts), before anything is drawn with it. three.js asks for them
  in the middle of the first picture that needs them, and the answer comes only when the graphics card is done with everything before it:
  that alone held the page up for six seconds of a first visit on a busy Mac.
- What comes in later (the person, the street) is built for the plain view's lamps, never for those of a still view being made (`plainLights`).
- Shadows are drawn with shaders of their own, which three.js's `compile()` leaves out: they are built with the others (`shadow-ready.ts`), the
  person's own shadow too (`FigureShadow.prepare`), and so is what puts the still view and the photographs together (`flatReady`).
- Walking in before its shaders are ready leaves the old picture up for half a second at most (`waitForWalk`). Are they not there by then, you
  walk in the simple look of a first visit, and the full one comes in over it. The page never stops. The person's shaders are drawn with one a frame, in a corner under the picture, before he comes in (`figureStep`).

Without a graphics card none of this happens: that drawing has few shaders and shows as before.

The first picture comes first. The sky's light is made once, when that picture is drawn, from the painted sky; the photograph is
asked for after it. What the fly-in cuts is built for its cutting plane from the start (`compile-wait.ts`), not twice.


The graphics card builds its own code for a shader when something is first drawn with it. `warm.ts` draws one thing with each
new shader into a corner nobody sees, one after another, before a new kind of picture is shown, so the page never stands
still for long. Shaders that come out of the store are drawn with many at a time, on a busy machine too, where every picture takes long.
The simple picture is drawn once meanwhile, and that copy put back (`keepSimple`). The browser keeps them for the next visit.

## A slow device

`pace.ts` watches the time between frames while the view moves. When the middle one of 20 is over 26 ms, the picture is
drawn with fewer points (three quarters, then 62 %, then half), then with half the shadow map and a shorter still view. A
step that does not help is taken back and stays so: then it is not the drawing that takes the time. Standing still counts
for nothing. **Only what moves is drawn with fewer points:** as soon as
the view rests it is drawn once more with all of them, and the still view is made from that. A graphics card that is busy with
something else is waited for, up to five seconds a picture, with nothing more sent. When single pictures take over a quarter of a second, there is a tenth of a second between them, so
the page gets its turn; every picture is still made. A device that is really too slow (over 0.6 s a picture, or a minute and a half for all, `TOO_SLOW_MS`, `TOO_LONG_MS`) gets the
plain view back, sharp, and one more try with fewer pictures (never under `STILL.least`; under `FEW` what hangs on the walls keeps only the sun off, and the grain is smoothed); after that it is left alone for half a minute. If the shorter one came easily, the machine was only busy: from the next picture on (you move, a lamp changes) everything is
as it was before (`Pace.finished`). Given up a fourth time, it stays at the lowest step. A browser with no
graphics card is drawn another way (next section). The tour is never stepped
down: it is drawn as it always was. Tests that count the canvas's points fix the step first (`house.paceForTests(0)`).

The canvas gets a new size only right before a picture is drawn in it (`resizeDue`): a new size empties it, and on a busy machine the next
picture may be a second away.

## Without a graphics card
A remote desktop or a test machine works every point out on the processor. With the full look the first picture took over a
minute there and each moving one several seconds. So such a browser gets a plain drawing, about as quick as before the new light:

- **One answer** (`light/no-card.ts`), known before any shader is built, for the light, the rooms' pictures, the street and the
  wall photographs. The renderer's name says it. Where the name is hidden (Safari's "Apple GPU"), Apple's own chips are known by a
  kind of packed picture only they read. Only an unknown machine that hides its name does a small sum against the clock: three runs,
  the best one counts, over 25 ms means no graphics card. No iPhone, iPad or Mac with an Apple chip ever does the sum.
- **The light** is three.js's own: the sun, a soft light from above and the lamps, with the sky's plain numbers from `sun.ts`,
  as on the tour. The lamps are one short loop in the shader instead of sixteen written out (`installPlain`), and one that is off
  is passed over. Edges are not smoothed. One colour stands for the sky. There is no light map, no contact shadow, no still view and nothing to warm up.
  A picture has at most one million points, however big the screen is, in the tour too; while something moves on Home, in the
  building or on a walk 350,000, and all of them again once it stands still.
- **The house and the ground** have flat colours (`house/material.ts` `plainly`). The cut, the fade, the open rooms, what is
  left out when you look out, and the shadows are the same as ever. Street lamps do not light the walls.
- **The demo's ground** is a quarter the size and painted straight into memory (`lib/demo-ground.ts`): its soft shadows alone took half a minute.

To try it, start Chromium with `--use-angle=swiftshader --enable-unsafe-swiftshader`.

## Joining the light

For the street, the building, the rooms and the figure: `web/src/engine/light/index.ts`.

| Call | What for |
|---|---|
| `registerMaterial(m, { outside, cut, finished })` | Once per material of the building or the street: no home lamps on it, the outside's exposure, and `cut: true` when the fly-in takes it off. Materials inside the home need nothing. `finished: true` for a picture that is right as it is (`toneMapped: false`: a photo out of the window, the mark round a chosen piece), with `outside: false` |
| `skyState()` | The way to the sun, its colour and strength, the sky's light, `night` (0 by day to 1), the haze's colour and the outside's exposure. Always the same object; read it, never change it |
| `onSky(fn)` | Calls `fn` now and at every change of the sky; returns a function that stops it |
| `requestRender()` | One more frame, because something of yours changed. The still view starts over after it |
| `setStreetLamps(at)` | Where the heads of the street's lamps are, in metres (`[x, y up, z]`); `null` for the usual eight |
| `cutPlane` | The fly-in's cut, for a shader of your own |

A `ShaderMaterial` must end with three's `tonemapping_fragment` and `colorspace_fragment`, and lights itself from
`skyState()`. At most 16 textures reach any one shader: the light itself uses up to five of them.

## Moving light

From the owner (2026-12-31): candle and fire "wherever it might be", and extremely clear in the 3D home, like a game.

- **Where.** One lamp: its panel, **Moving light**. A room or a group: **Candle, fire and more** on its plate
  (`ui/room/RoomSheet.tsx`). The whole home or a room: the scenes **Fireplace** and **Candle night**
  (`lib/ready-scenes.ts` `MOVING_SCENES`), which also stand on Home's shelf when a lamp can play them. A lamp that cannot
  gets their still, warm white. The lamp plays its effect by itself; nothing is sent again and again.
- **What you see** (`lib/moving-light.ts`): each effect has a highest and a lowest light and a way to move. A flame's
  colours are those of a glowing body, 2700 K down to 2000 K. Every lamp has a beat of its own. Large swings come less
  than three times a second: nothing flashes.
- **How** (`engine/light/flame.ts`). The home is not drawn again and again. When the view stands still two pictures are
  taken, the lamps at their highest and at their lowest, and mixed about thirty times a second in one flat pass, near each
  lamp by its own beat. It starts at once with two plain pictures; two still views are made behind it, with all their
  shadows, and come in over them. While the view moves the lamps themselves go up and down.
- **The eye** (`home-light.ts` `glowing`, `steady`): by a fire the picture is hardly turned towards white and the dark of
  the room stays dark. It does not adapt to a flame that sinks, or nothing would be seen of it.
- **At rest.** Nothing plays, the page is hidden, the building is seen from outside, there is no graphics card, or Reduce
  Motion is on: no picture is drawn, and the lamps stand at their highest. Moving the view gives both pictures back.
- On Home the lamp's mark and its room's name carry a small flame.
