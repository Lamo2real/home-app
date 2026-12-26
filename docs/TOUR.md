# The home tour, and its blueprint look

Lumen shows your home like a calm, well made presentation: a blueprint on a dark grid, walls that rise
out of it, then one room at a time in its real colours, with a few honest numbers beside it. This file
says what the owner sees, how it moves, how it looks, and what was left out on
purpose. Code comments cite it as `docs/TOUR.md "Section"`. The drawing is `docs/drawings/tour.html`
(UI-TOUR-001, Rev B: its values are measured on the build).

Not the same thing as the *photo tour* in "Use my own floor plan" (docs/LAYOUT-IMPORT.md). This one is
the **home tour**; in code it is `tour` (`lib/tour.ts`, `ui/Tour.tsx`), the photo tour keeps
`shot-planner.ts` and `PhoneTour.tsx`.

## What the owner sees

A **Tour** button sits in the Home top bar, on a phone held upright in the list under **More** (Play icon, the word "Tour", aria-label "Take a tour
of your home"). It shows when the layout has at least one room with a shape. It opens `/tour`, which is still
the Home tab (`tabFor` already sends unknown paths to `/`), so a link or a reload lands in the tour.

The tour fills the whole window: the sidebar and the phone tab bar step aside, the scene bar and the
lamp buttons hide. It never changes a lamp. It reads what the lamps are doing now and shows it.

The steps, for a home with R rooms (R = rooms with a polygon of 3 or more points, in layout order):

| Step | Numeral | What you see |
|---|---|---|
| 0 | `00` / R+1 | **Floor plan.** The plan seen from straight above, in blueprint blue on the grid, with dimension lines in metres and a rooms legend |
| — | | **The walls rise.** Same step, a second beat: the walls grow up out of the plan while the camera tilts into a 3/4 view. A thin bar says "Walls up 0–100 %" |
| 1 … R | `01` … | **One room.** The camera flies to the room. That room fills in with its real floor, walls, furniture and lamp light. The rest of the home stays blueprint |
| R+1 | `R+1` / R+1 | **Whole home.** Every room in its real look on a soft ring, with a summary card |

Top right, always: `STEP n / N` in small caps (n = 0 shows `PLAN`), N = R+1, and a Close button.

### 00 Floor plan

- Left HUD: the numeral `00` with `/ N` after it, the title "Floor plan", the caps line `ONE SQUARE · 1 M`
  (true: the ground grid under the plan is 1 m squares; a "1 : 100" would be made up, as the plan is fitted to
  the screen), then three stats stacked: **Floor area** (sum of the
  room polygons, m², one decimal), **Rooms** (R), **Ceiling** (the tallest wall height, metres, two
  decimals; `WALL_HEIGHT` when walls have none).
- Dimension lines: the home's overall width along the bottom and depth along the left side, from the
  layout bounds, in metres with two decimals ("10.40 m"). Drawn in HTML over the canvas at projected
  points (`anchors`), so they stay crisp.
- Inside each room on the plan: its name and area in white, both 13 px, on a small dark plate, so they read on the
  brightest blue (the same anchors as the room tags). The
  anchor is a point well inside the room's outline (its pole of inaccessibility, `labelPoint` in `lib/tour.ts`), so
  an L-shaped room's label sits in the room and not in the room its box covers. Its box keeps 8 px inside the room's
  walls on screen: when it would cross them it slides from the anchor (up to 48 px) to where it fits, else it shows the
  name alone, else the room's index (`03`, in its accent, as in the legend) with the area, then the same 4 px inside,
  else nothing (`placeLabel`): never a bare number. A label whose box would overlap one already
  placed is left out (`labelsThatFit`); the legend still lists the room.
- Right: a **Rooms** legend, one row per room: a dot in the room's accent colour, the index `01`, the
  name, the area right-aligned with tabular numbers. A row is a button (48 px tall on phones): it jumps
  to that room's step.
- The plan fills the space between the HUD's words and the legend (`planLeft` in the insets: the HUD's stat column,
  not its whole box), and furniture on the flat plan is drawn at 25 % of the fill (`PLAN_FURNITURE`), so the rooms
  read first; it comes up to full strength as the walls rise. Each room on the plan has its legend dot's accent: a
  15 % tint and a 2 px edge just inside its walls (half a wall's thickness and 1.5 px in, `insetPolygon`), so the
  legend and the plan read as one. On a phone the legend is its two columns of 48 px rows alone (6 px round them; its
  "Rooms" heading is for screen readers only), so the plan gets the height.
- The next button says **"Raise the walls"** on this step (title "Raise the walls (→)"), "Next room" after, and
  "End of the tour" (disabled) on the last step.

### The walls rise

After 3.5 s on the plan (or on Next), the walls grow from 2 cm to their full height in 2.4 s while the
camera turns from straight above to the Home view's angle. The "Walls up" bar fills with the same
progress. Then the first room starts.

### 01 … R, one room

- The camera flies to the room's dollhouse view in 2.0 s. From one room to the next it is a dolly: it pulls back and
  up (about 30 % further at the middle) and pushes into the new room (`dollyAt` in `lib/tour-shots.ts`).
- While it flies, a soft blue light wash covers the view (see "Motion"). As it arrives (from 85 % of the flight), the
  room fills in with its real materials in 0.8 s; the rest of the home stays blueprint.
- Which parts are "the room": its floor, the furniture and lamps with its `roomId`, and the walls that
  run along its outline (`roomWalls` in `lib/tour.ts`: a wall belongs to a room when at least 0.3 m of
  it lies within its thickness ÷ 2 + 5 cm of the room's polygon edge). A wall between two rooms belongs
  to both. A wall turns real only along the room: an outside wall that runs the length of the home is real from
  the room's one corner to the other and stays blueprint past them (two clipping planes along the wall, engine
  `setWallSpan`; out to the wall's end when the room reaches it). When the next room shares the wall along another
  stretch, the wall goes back to blueprint as the camera leaves and fills in again along the new room.
- Lamps in the room show their real light, as on Home. Blueprint parts are unlit lines, so the light of
  this room never spills onto them.

**Left HUD**, top to bottom:
1. The numeral `01` in the room's accent colour, `/ N` after it in grey.
2. The room's name, bold.
3. A caps sub-line naming what the card shows, two words at most, for example `LIGHT · WARMTH` or
   `DAYLIGHT · WINDOWS`.
4. **Floor area** (m², one decimal), **Width × depth** (the room's box along the plan axes, metres, two
   decimals, "5.20 × 4.10 m"), **Facing** (see "The numbers").

**Right card**: title with an accent bar before it ("| Light"), a caps tag top right
(`ROOM 01`), one big number with a small unit, a one-line caption in plain words, one chart, then a
row of three small stats (label above, value below).

### Whole home

The camera pulls back to the whole home (2.4 s) and turns slowly to a 3/4 view. Every room is in its real
look; a soft ring of light lies on the ground under the home (a flat ring, no glints), thin and low (its peak about
0.6), so it sits under the home like a plinth and is never the brightest thing on screen. The left HUD shows
the numeral, "Your whole home", the caps line `PLAN · ROOMS · LIGHT`, and Floor area and Rooms again.
The card is the summary (see "The numbers"). Two buttons under it: **Play again** and **Done**.

## The numbers (only real ones)

Everything comes from the layout, the lamps' state now (`HomeState`) and the sky now. Nothing is made up.
`lib/tour.ts` computes all of it, pure, so vitest covers it.

| Name | From | Shown as |
|---|---|---|
| Floor area | room polygon (shoelace) | `12.0 m²` |
| Width × depth | the polygon's box on the plan axes | `4.00 × 3.00 m` |
| Facing | the room's longest outside wall that has a window, its outward normal, turned by `site.northDeg`, named by `compassName` (lib/sun.ts) | `South`, `North-west`. No window: the longest outside wall. No site: the row is left out |
| Lamps on | the room's lights that are on and reachable | `2 of 4` |
| Brightness | mean brightness of the lamps that are on | `64 %` |
| Warmth | mean colour temperature of lamps in colour-temperature mode, `mirekToShownKelvin` | `2700 K`. All lamps in colour mode: "Colour" with a swatch |
| Light colour | the mean shown colour of the lamps that are on (`viewLight`) | a swatch |
| Sun now | `sunPosition` at the site, now | `23° up` or "Below the horizon" |
| Sunrise / sunset | `sunTimes` | `8:41` / `14:47` in the user's clock |
| Windows | openings of kind `window` on the room's walls, counted where their middle runs along the room | `3` |

Details `lib/tour.ts` settles: a wall is **outside** when no other room lies just past it; a room with no outside
wall has no Facing row. A room's lamps are its lamps on the plan, plus the lights of its Hue room that have no
lamp anywhere. Lamps that are unreachable count as off. Lamps in plain white (no colour temperature) count for
Brightness but not for Warmth. The colour is named in a word ("Warm white", "Blue"). Lights in no room on the plan
get a grey part of their own in the whole-home ring, so the ring adds up to every lamp.

### Which card a room gets

Three kinds of card with data, then fallbacks, so the steps don't all look the same. Room i (1-based) tries the kinds in the order
starting at `(i − 1) mod 3` and takes the first one that has data:

| Card | Needs | Big number | Chart | Three stats |
|---|---|---|---|---|
| **Light** | at least one lamp on (with every lamp off there is nothing to chart: the room gets the next kind with data) | Brightness `64 %` ("How bright the lamps are now") | bars, one per lamp, height = brightness, filled in the lamp's own colour; an off lamp is an empty outline as tall as a full bar | Lamps on · Warmth · Colour |
| **Warmth** | a lamp on in colour-temperature mode | `2700 K` ("Lower is warmer, like a candle"), counting up from the gauge's 2000 K | a half-ring gauge from 2000 K to 6500 K: a dim track all the way, a bright arc (warm amber toward cool white) filled from 2000 K to the value, and a dot and mark at the value | Lamps on · Brightness · Colour |
| **Daylight** | a site and at least one window on an outside wall | Hours of sun on its windows today `6.0 h` ("Sun on its windows today"): every 10 minutes of the day, the sun counts when it is up and less than 90° round from a window wall's outward bearing. The room's own number, by day and by night | today as one band from midnight to midnight: the hours the sun is up in a faint wash of the accent (22 %), the hours it is on the windows in full accent (they add up to the big number), a thin line and dot at now, 6, 12, 18 just under it (6 px below its ticks; the times, band and hours centred in the chart box together) (`sunDay`), and today's real sunrise and sunset as dashed ticks with their times over the band. On a computer the band is 52 px tall. A room whose windows get 0.0 h today has no Daylight data | Windows · Sun now (`23° up` or `Down`) · Sunset (or Sunrise when it is before sunrise) |
| **Lamps** (fallback) | lamps, every one off | How many lamps it has, `2` with `lamps` small ("All its lamps are off now"): never a 0 | the room's outline with a dot where each lamp stands (the Light card's bars, each an empty outline, when none is on the plan) | On now (`None`) · Windows · Doors |
| **Windows** (fallback) | a door or window in its walls | Windows `3` (`windows`) ("Its doors and windows"). With no window it is a **Doors** card: title "Doors", caps `DOORS · WALLS`, Doors `4` ("Its doors"), stats Walls · Outside walls · Lamps | the room's outline in its accent with a 10 % fill, as big as the chart box allows (its shape kept; the key beside it when that leaves it bigger, else under it), each window a 5 px white mark and each door a grey one along it; the key lists only the kinds it shows | Doors · Outside walls · Lamps |
| **Walls** (last) | always | The length all the way round its walls `20.8 m` ("All the way round its walls") | the outline | Corners · Walls · Lamps |

No card's big number repeats a HUD number (its floor area, width or depth). Without data for the first three kinds a
room takes a fallback: odd rooms try Lamps first, even rooms Windows, so two such rooms in a row alternate.

A room whose first kind is the same kind as the step before (whatever its number) takes its next kind with data
(Walls last), so no two steps in a row show the same kind of card (`roomCards`).

The Light card's bars are thin (at most 16 px) with air between them, each over its own faint full-height track (6 %
white, so equal bars still read as one per lamp), a faint 100 % guide and 50 % ticks in `--line`, each lamp's first
word in 10.5 px caps under its bar, or its first letter when the word does not fit (never a word cut short). The
computer's chart box is 112 px tall.

### The whole-home card

Big number: **Lamps on** `5` with `/ 15` small ("Lamps on right now"). Chart: one ring as big as
the chart box (136 px tall on a computer, 64 on a phone), 7 px wide, split into one arc per room, its length =
that room's lamps, the part that is on in the room's accent, the rest in that accent at 25 %. On a phone the card
keeps its title row like every other card. Stats: **Brightness** (mean of lamps on), **Warmth** (mean K, or "Colour"),
**Daylight** (`Sun up` / `Sun down`, with the next sunrise or sunset under it; left out with no site).
Under the ring, a key: on a computer two columns, one row per arc (accent dot, room name, `3 of 4 on`; lamps in no
room are "Other lamps"); on a phone one line instead, "Most lamps on: Living room" (left out with every lamp off).

No energy number: Hue does not report watts, and a guess from bulb types would be a made-up number.

## Controls

- **Autoplay** is on when the tour opens. Plan 3.5 s, walls 2.4 s, each room 2.0 s flight + 0.8 s fill
  + 5 s to read, then the next. The whole-home step stays until you leave (nothing loops).
  The reading time starts only once the camera has landed (the engine's `still`), so a slow phone never moves
  on before a step was seen; the walls go on to the first room as soon as they are up (`lib/tour-play.ts`).
- **Computer or phone layout** is chosen by the window, not the device: the computer layout from 1100 × 640
  (side inset 32 px, HUD 300 px, card 320 px below 1300 wide), the docked phone layout below it.
  **In a low window** (under 560 high and at least 560 wide: a laptop's page at 200 %, a phone on its side; and under
  640 high from 900 wide, a short computer window) the words stand left, the card or the room list right and the home
  between them, so nothing lies on the plan. Under 500 high the list is two rooms a line, each area under its name, so
  seven rooms show at once; a longer list scrolls.
  **On a short phone held upright** (under 600 high, as 320 × 568) the words are smaller and the walls' bar stands
  beside them, so they end above the plan. Under 375 wide each room's area stands under its name, and under 400 wide
  each of the HUD's three numbers is as wide as it is. Docked, the card's three numbers are thirds, and a longer one
  takes what it needs, so no name is cut and neither a size nor "Warm white" breaks in two
  (`web/e2e/small-screens.spec.ts` checks the boxes).
  The owner's letter size counts as the window's: letters twice as large get the layout of a window half as
  large (`tourLayout`, `textScale`, `sideSizes` in `lib/tour-play.ts`). Under 740 wide the two columns are narrower
  (140 and 216), so the keys stay off the list. In a docked window from 900 wide the plan's room list is four in a
  line and the plan comes down to it, so its names fit.
  **A phone held sideways with letters twice as large** (docked, large letters, wider than high and under 500 high;
  `sideBySide`) has no height for words over a card: the words take the left half and the card or the room list the
  right, each scrolling on its own, over a navy shade, with the keys at the foot. The plan's own labels are left out
  there, as they would lie under the words.
- Bottom centre: **Previous**, **Pause / Play**, **Next**, each 48 × 48, with a row of N + 1 thin step
  marks above them. The current mark fills as its time runs out (a plain line growing, no glow).
- Keys (computer): **→** / **←** next and previous, **Space** pause / play, **Home** / **End** first and
  last step, **Esc** leaves. Number keys 0–9 jump to that step.
- Phone: swipe left / right on the view (more than 40 px, mostly sideways) for next / previous. The
  view cannot be turned by hand during the tour; any swipe, key or button pauses autoplay for 10 s, then
  it carries on.
- The tour pauses while the tab is hidden, and when Reduce motion is on autoplay holds each step 6 s.
- **Close** (top right, 48 × 48, X) or Esc leaves: back to `/`, the Home view comes back exactly as it was
  (camera, focused room, sky), with the keyboard on the Tour button (or on More, which holds it).
- Words (a 7-year-old can read them): "Tour", "Floor plan", "Walls up", "Your whole home", "Play again",
  "Done", "Pause", "Play", "Next room", "Previous room", "Leave the tour".
- Sounds: none while it plays. **Done** and the end of the tour make no sound either; the only sound is
  Double Buzz if the tour could not start (the engine is not ready). Success is Screen Tap, as everywhere.
- Cursor: the default arrow, always. The tour never locks the mouse.
- Screen readers: the HUD and the card are one live region (`aria-live="polite"`) that reads "Step 2 of 8,
  Kitchen, 7.0 square metres, lamps on 1 of 2" once per step. Counting numbers are `aria-hidden`, the
  final value is in the region.

## The look of the tour

The navy blueprint look is the tour's own (`web/src/styles/tour.css`). The rest of the app looks like the real thing:
docs/LOOK.md. On `/tour` the tokens below take the place of the app's.

### Colour tokens (`tour.css`)

| Token | Value | Use |
|---|---|---|
| `--bg` | `#05080f` | near-black navy behind the tour |
| `--bg-raised` | `#0a1120` | cards, sidebar |
| `--bg-sunken` | `#03050a` | inputs, wells |
| `--glass` | `rgba(8, 14, 28, 0.76)` | chips and bars over the 3D view |
| `--line` | `rgba(120, 170, 255, 0.12)` | 1 px borders |
| `--line-strong` | `rgba(120, 170, 255, 0.24)` | hover, card brackets |
| `--grid` / `--grid-major` | `rgba(80, 140, 255, 0.06)` / `0.11` | the grid backdrop |
| `--text` / `--text-2` / `--text-3` | `#eef3fb` / `#a3b3cb` / `#71839d` | text; `--text-3` is ≥ 4.5 : 1 on `--bg` |
| `--bp` | `#1e6bff` | blueprint fill |
| `--bp-edge` | `#6fb6ff` | blueprint lines |
| `--accent` | `#4d9bff` | chrome: selection, focus ring, primary buttons |
| `--accent-ink` | `#03101f` | text on `--accent` |
| `--lamp` | `#f2b35c` | only for "a lamp is on" (switches on, the on count). Light stays warm |
| `--danger`, `--ok` | unchanged hues, re-checked on navy | |

Room accents, in layout order, repeating after eight: `#38d6ff` cyan, `#5b8cff` blue, `#a98bff` violet,
`#2fe0c0` teal, `#7be07a` green, `#e8c27a` sand, `#ff8a7a` coral, `#ff7ac8` pink (`ROOM_ACCENTS` in
`lib/tour.ts`). The same colour marks that room in the tour and its legend.

### Type

The system sans stays (`--font`, `--font-display`). New roles:

| Role | Size | Weight | Other |
|---|---|---|---|
| Numeral (tour) | `clamp(64px, 3rem + 4vw, 120px)` | 200 | tabular, letter-spacing −0.02em, line-height 0.9 |
| Big metric | `clamp(44px, 2rem + 2.4vw, 72px)` | 300 | tabular; unit at 0.32 em, weight 500 |
| Title (tour) | `clamp(24px, 1.2rem + 1.2vw, 36px)` | 700 | |
| Page title | `--fs-2xl` | 700 | unchanged size, heavier |
| Caps | 10.5px | 600 | uppercase, letter-spacing 0.16em, `--text-3`. Labels of three words at most; never a sentence |
| Stat label / value | 11px `--text-3` / 15px `--text` | 500 / 600 | value tabular |

These are the sizes at the usual letter size. In `tour.css` they are written in `--u` (one px of the drawing, a
sixteenth of a rem), so they grow with the letters the owner has set; the numeral and the big metric, already large,
keep theirs unless their column grew too, and a chart grows whole with its card.

Body text stays `--fs-m` in sentence case. Every number on screen uses `font-variant-numeric:
tabular-nums` (the `.num` class already exists).

### The card

- 1 px `--line` border, `--radius-xs` corners (2 px in the tour), background `--bg-raised` at 0.82 with
  the existing blur, no drop shadow.
- **Bracket corners**: four L marks, 12 px long, 1.5 px thick, in `--line-strong` (the room accent in the
  tour), sitting 4 px outside the box. CSS only (`.bracket` with two pseudo elements and two
  background gradients), no images.
- Title row: a 3 × 16 px accent bar, the title in 15px 700, a caps tag on the right.

### The grid backdrop

A ground grid in the engine (1 m cells, a stronger line every 5 m), fading to nothing 12 m from the home, so it sits
in perspective. One `LineSegments`, built once per layout. Only the tour shows it.

Readability rules: body copy never goes below 13px or into caps; contrast stays AA (4.5 : 1 for text,
3 : 1 for lines that carry meaning); touch targets stay at least 48 px (`--tap`).

## Motion

Same rules as docs/MOTION.md (one-shot, idle costs nothing, entrances never use `transform`), plus:

| What | Time | Ease |
|---|---|---|
| Walls rise + camera tilt | 2.4 s | `easeInOut` (cubic) |
| Fly to a room | 2.0 s | `easeInOut` for the target and the angles; the distance even in log space with a sine ease (`radiusAt`), so the push-in is a steady glide; room to room a dolly: back and up 30 % at the middle, then in (`dollyAt`) |
| Fly out to the whole home | 2.4 s | as the fly to a room |
| Room fills in | 0.8 s, from 85 % of the flight, as the camera lands | ease-out, the wash from 0.35 |
| Blue wash during a flight | light: rises to 0.25 by 35 %, held to 55 % (round the top speed), gone by 80 % (`washAt`) | ease-out |
| Soft blur during a flight (high quality only) | 2.5 px, only round the top speed: none to 20 %, full from 35 to 55 %, gone by 70 % (`blurAt`) | smoothstep |
| HUD text and card in | 300 ms, 120 ms after the fill starts; out 160 ms before a flight | opacity + blur 6 → 0 px |
| Screen mask on the blueprint | out over 240 ms as a flight starts, back over 300 ms with the words (`maskStrength`) | ease-out |
| The card's big number counts up | 900 ms from 0 (from 2000 K for a colour temperature, where its gauge starts). The HUD's stats (floor area, size, facing) are facts and show at their final values as they fade in | `easeOut` (cubic), tabular so nothing shifts |
| Charts draw in | 700 ms: lines by `stroke-dashoffset`, bars and arcs by `clip-path` | `--ease-out` |
| Step mark fill | the step's hold time | linear |

The blue wash is a full-view radial gradient of `--bp` at the centre, nothing else: no streaks, no
sweeps, no glints. The wash and blur layers stay on screen at 0; each flight plays `flightFrames` on them with Web
Animations, so a flight mounts nothing. The move's clock starts at its first drawn frame, not when it is asked for,
and a stall mid-move (a frame over three typical ones and 50 ms, `stallSkip`) is left out of it, so the camera never
jumps. **Reduce motion**: every move is an instant cut, nothing counts, charts appear drawn,
no wash, no blur.

## Phone (390 wide) and computer layouts

The drawing has every size. In short:

**Computer (1512 × 982 and up):** the tour covers the window. Left HUD at left 56 px, its top at 22 % of
the height, 360 px wide. Card on the right, right 56 px, vertically centred, 360 px wide (400 px from
1728). `STEP n / N` and Close top right (24 px in). Controls bottom centre, 32 px up. The legend on step 0
sits where the card goes. Dimension lines and room labels float over the canvas.

**Phone (390 × 844):** the canvas fills the screen. HUD at the top-left under the safe area: numeral
56 px, title 22 px, and the three room stats in one row of three columns. `STEP` and Close top right.
The card is docked at the bottom, full width minus 2 × 12 px, above the controls: title row, then the big
number on the left and the chart on the right (chart 150 × 64), then the three stats. Controls
(Previous, Pause, Next, 48 px) sit at the very bottom above the safe area. On step 0 the legend takes the
card's place as a two-column list (rows 48 px) with no index column, so a whole name fits ("Living room"); the
area in 12 px tabular figures. On a phone a light shade behind the HUD (0.6 navy down to 55 % of its height, then
fading) keeps its words off bright blueprint lines; it is there only while the words show, fading out with them
before a flight and back in with them, so no dark band hangs over a move. A computer has no shade: the camera keeps
the shot out of the HUD column, and on a room step the screen mask keeps the blueprint off the words. Top left on a computer, a small caps line anchors the screen with real
data: `YOUR HOME · 7 ROOMS · 79.0 M²`. The camera fits the home into the space between the HUD
and the card (the same `fitDistance` with those insets).

## Engine API (CONTRACT v1.18)

The engine knows nothing about steps or cards; `ui/Tour.tsx` drives it with shots.

```ts
type TourShot =
  | { kind: 'plan' }                          // straight above, walls at 2 cm, all blueprint
  | { kind: 'rise' }                          // walls grow and the camera tilts; emits progress
  | { kind: 'room'; roomId: string }          // fly in, then that room fills in
  | { kind: 'whole' };                        // fly out, every room real, the ring shows
house.tour.start(insets: { top: number; right: number; bottom: number; left: number; planLeft?: number }): void;
house.tour.setMask(rects: { x: number; y: number; w: number; h: number }[] | null): void; // what the blueprint fades from
house.tour.show(shot: TourShot, opts?: { instant?: boolean }): void;
house.tour.end(): void;                       // back to the camera, view and look from before start()
house.on('tour', ({ shot, phase: 'moving' | 'filling' | 'still', progress }) => {});
```

While the tour runs: the orbit controls are off, the building is hidden (also when its photo from above arrives
late, as on a machine without a graphics card), edit mode and walking are not
allowed (`walk()` returns false), and `focusRoom` only records where to go back to.

How the engine does it (`engine/blueprint.ts`, `lib/tour-shots.ts`):

- **Plan** moves for 1.4 s: the camera turns to straight above (the plan's up is the screen's up), the walls and the
  furniture lower to 2 cm, the lamps stop being drawn (their lights stay on: hiding a light would rebuild every shader).
  Furniture under 0.5 m² of floor is left off the flat plan, so the room fills read clean; it comes back as the walls
  rise.
- **Room**: the camera lands low and close, 0.92 rad from straight down (nearer the 3/4 view, as a presentation pushes
  into a room), when from there it still sees at least 85 % of the floor it sees from higher up (`pickPolar`); else
  0.76 rad, or 0.5 rad for a room under 8 m² or with furniture over 1.5 m tall, so its floor shows past it. It lands
  near the middle of the room's box, slid on the ground so what is seen (its
  floor and wall tops) sits in the middle of the free space (`centreOn`, engine/camera-fit.ts), framed on the room's own
  outline and its wall tops (a corner where both walls are cut at the cut's height, `roomFramePoints`). On a computer
  a ring of the home 0.5 m round its box (0.15 m for a room under 12 m², so a small room is not left a third of the
  space; `roomContext`; clamped to the home) is in the frame too, with 32 px more air than the whole
  home; on a phone the room alone, 12 px into the margin, so it fills the space between the HUD and the card (a
  vitest checks at least 60 % at 390 × 844). The angle is the one that sees most of the room's floor past the walls
  and the furniture in the way (`visibleShare` with `blockOccluders` in `lib/tour-shots.ts`) among where the camera
  is now, the tour's own swing for that room and the four diagonals: the current angle (or the nearest) is kept
  unless another sees 15 % more of the floor (5 % in a room under 8 m²), and a move never turns more than 60°, so
  going to the next room is a short move, not a swing round the home. The angle is picked once per shot. Every own
  wall that faces the camera at all (dot over 0.05), or that stands between the camera and the room's centre of
  area (an L's inner leg, `ownWallCut`), is cut to 40 % like the dollhouse along the room's stretch only. The rest of the home is cut as any wall of the
  home (an outside wall facing the camera), and also wherever it stands within 3 m of the room on the camera's side of
  its middle (`frontWallCut`): the next rooms' walls that meet its cut front wall, the blueprint rest of a split wall
  past its corner, and the other rooms' furniture there (a tall shelf behind the front wall), so nothing blueprint
  stands full height over the real room. Every cut eases over about 0.2 s instead of jumping.
- **The real room** (the room on a room shot, the whole home at the end): while the tour runs the hemisphere light
  turns neutral and at least 0.72 strong, and a warm key light at 0.9 (no shadow) comes up, so floors, walls and furniture
  read at night with the lamps off. The lamps' warm pools stay on top. The key light is in the scene from the start
  at 0 and the tour changes only strengths and colours, so nothing compiles; `end()` gives the sky its own back.
- **One focus**: on a room shot the rest of the home's blueprint fades, eased with the move, to 35 % of its fill,
  25 % on floors and 60 % on its edges (opacity only, one value for all parts). The plan, the rise and the whole home
  keep it at full strength. On a room shot the blueprint also fades to nothing toward the HUD, the card and the
  controls (a screen mask on the blueprint shaders), and only there: a union of the boxes they take on screen (the
  HUD's words, the card, the step marks, the buttons, STEP and Close, the eyebrow; `setMask`, measured as each step's
  words are laid out), each rounded 24 px, the blueprint gone on them and back over a smoothstep 96 to 160 px out (a
  quarter of the free space's short side). Everywhere else the blueprint runs to the screen's edges: no blob, no
  vignette. It follows the words: out while the camera flies, back as they come in.
- **Clean lines**: walls and floors outline in `--bp-edge`; furniture and lamps in the same colour at 35 %, so their
  many edges never add up to white. A mesh thin on two of its sides (under 6 cm: a leg, a lamp stem, a rail) draws
  nothing in blueprint. A plant, and any piece with more than 12 solid parts (a full bookshelf), is one box.
- **Fill in**: the part takes its real materials under a blue copy of itself (the same shader as the blueprint fill,
  normal blending in `--bp` at about 60 % of its value, so it tints and never adds light) that fades from 0.35 to 0
  in 0.8 s with an ease-out, with its edge lines. Going back to blueprint is the same backwards in the first
  0.5 s of the next move.
- **Framing**: `start(insets)` gives the space the HUD and card take; the shot is fitted into the rest with a 24 px
  margin, and the projection's middle is moved to the middle of that space. The plan keeps 0.25 m round the home and
  16 px more on the left and the bottom for its dimension lines (on the left at least 52 px from the screen's edge,
  so the depth label is never cut off on a phone); the risen walls and the whole home are framed on the
  home's footprint and its wall tops (the corner facing the camera at the cut's height), nothing round it, and the
  risen walls, still the plan's step, may come up to `planLeft` too (the home slides left by half of it). On a tall free space the 3/4 view turns
  the home's long side up the screen. On a phone the whole home is framed with its ring (90 % of its radius), and a
  card taller than the dock (the whole home's, or any card at a large text size) moves the free space's bottom up to
  it: the shot is framed again above it. A phone's room card is at least 184 px tall and grows upward with its text.
- **Colour**: the canvas is opaque navy during the tour, so the blueprint can add light (on a see-through canvas
  WebKit shows added light in false colours). The ground grid on Home fades by alpha instead.
- **Dimension lines** use the anchors `tour:nw`, `tour:ne`, `tour:se`, `tour:sw` (the home box's corners).

## Performance

- **Render on demand.** The engine draws only while a tour move, the wall rise, the fill-in or a lamp
  tween runs; while you read a step it draws 0 frames. Counting numbers, charts, the wash and the step
  marks are DOM and CSS, not 3D frames.
- **Frame budget**: 16 ms a frame on a MacBook (high), 33 ms on the low path. The blueprint parts are
  unlit `MeshBasicMaterial` (one shared material, additive, no depth write) plus one `LineSegments` of
  edges per wall and floor, built once per layout and cached by the layout key, so the tour adds no
  shader compile mid-flight. `start()` draws every look once (real with its wash, every lamp's glow plane, the ground
  and the ring, as the whole home stands; split walls; blueprint) into a 192 × 128 corner of the canvas with the whole
  view squeezed in and nothing culled, uploads every texture of the real look, runs one shadow pass, then clears to
  navy (the glow planes are shown for it even before the lamps' state
  is in, as when the tour opens straight at /tour): three's `compile()` leaves out the clipped materials. It then waits on a GPU fence, so
  the first move starts only once the shaders are built; the tour opens in blueprint. The person's file, when it comes in
  late, and the photographs on the cards wait until the tour is over: their shaders would be built in the middle of a move. An e2e check counts 0 program
  links from the plan to the whole home, still (again opened straight at /tour from the building view), and no frame of a move over three times the median or 100 ms, whichever is more (a lit room's frames reach
  about twice the median on software GL; in WebKit the median is the screen's 17 ms). Pacing is judged only where the
  median frame is under 100 ms: CI's software GL on a big screen is too slow to judge, and there the link count is the check.
- **Sky changes wait**: Live's sun steps every 30 s, too little to see. While the tour runs, `setLiveSky` and
  `setTimeOfDay` only keep the newest sky, and `end()` applies it, so reading a step stays at 0 frames.
- **One pass a part**: the blueprint's two-sided see-through fills are drawn in one pass (`forceSinglePass`; added
  light, so the order of their faces changes nothing). Three otherwise draws each twice and looks its program up again
  both times, some 700 look-ups a frame for the demo home: the stall at the start of a move on a slow machine.
- **The fill-in wash** is one merged mesh per part (one draw, front faces only); a part with more than 12 000
  triangles (a full bookshelf) is washed as its box.
- **The ring** comes in over the second half of the fly-out, once the camera is high.
- **Shadows** are updated once when a room has filled in, not during flights.
- **Low quality path** (`quality: 'low'`, phones with fewer than four cores: `lowEnd` in `ui/media.ts`; Safari says 4 on every iPhone, so none is one): no blur, no edges on furniture (walls and floors
  only), the ring is a flat texture, pixel ratio stays at 1.5.
- **Reduced motion**: instant cuts, so each step costs one frame.
- Tests read `window.__lumen.frames()`: it must not grow while a step is being read.

## Demo and tests

- `?demo=1` has everything: the demo home has 7 rooms, a site (north 180°) and lamps on in two rooms, so
  every card kind shows. `/tour?demo=1` opens it directly.
- `web/test/tour.test.ts` covers `lib/tour.ts`: steps, accents, areas, box sizes, facing, `roomWalls`,
  card choice, the light and sun numbers. `web/test/engine-tour.test.ts` covers the engine side: rise
  progress, which meshes are real per step, the camera shots, no frames while idle.
- `web/e2e/tour.spec.ts` (imports `test` from `e2e/test.ts`): opens from the Tour button, steps with keys
  and buttons, swipes on the phone project, Esc goes home, reduced motion cuts, 0 frames while reading,
  every target ≥ 48 px, screenshots into `review/`.

## Left out on purpose

- **Light streaks, sweeps and glints** (the reference's airflow lines, the light wipe between shots, shiny
  highlights): the owner does not want them. A soft blue wash and a soft blur are the only transition.
- **Invented numbers** (sound levels, airflow, air changes, design scores, energy use): Lumen does not
  measure them. Every number here is from the layout, the lamps or the sun.
- **A radar chart of scores**: it would need scores. The whole-home card uses a ring of real lamp counts.
- **Callout tags inside rooms** ("Inflow 1.4 m/s"): no real data to put in them. Room labels on the plan
  are the only in-scene text.
- **Photoreal render shots** at the end: Lumen draws in real time; the whole-home step is the ending.
- **Names, logos and words from the recording**: only the style is used.

## Files

- `web/src/lib/tour.ts`: steps, `ROOM_ACCENTS`, `roomWalls`, room numbers, card choice, sun curve.
- `web/src/lib/tour-shots.ts`: the shot types, times, the wall level, the cut easing, the fill-in, the wash and blur curves, the push-in, the stall skip and the screen mask.
- `web/src/engine/blueprint.ts`: blueprint material, edges, ground grid, the building's plate and grid, ring.
- `web/src/engine/index.ts`: `house.tour` (CONTRACT v1.18).
- `web/src/lib/tour-play.ts`: the autoplay clock, keys and swipe, what each step says, the layout sizes.
- `web/src/ui/Tour.tsx`, `web/src/ui/tour-charts.tsx`: HUD, card, charts, legend, controls.
- `web/src/styles/tour.css`: the tour's tokens, type, card, brackets and layout.
- `web/src/ui/Stage.tsx`: the Tour button on Home.
- Tests: `web/test/tour.test.ts`, `web/test/tour-play.test.ts`, `web/test/tour-shots.test.ts`, `web/test/engine-tour.test.ts`,
  `web/e2e/tour-engine.spec.ts` (the engine shots alone), `web/e2e/tour.spec.ts`, `web/e2e/home-easy.spec.ts`
  (the Tour button; no blueprint grid on Home).
