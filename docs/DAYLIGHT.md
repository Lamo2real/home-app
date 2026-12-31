# Lights follow the daylight

From the owner (2026-12-13): when sunset is coming and it is cloudy, turn the lights on gradually as it gets
darker outside. When it is clear the sun shows for longer, so the lights come on later, roughly up to half an
hour later. Make it robust.

## What the owner sees

One thing, **Automatic** (CONTRACT v1.33). Lamps that are on follow the day, up and down: brightness and white
change with the time of day, the sun, the weather and each room's windows.

- A key on **Home**, **"Automatic"**, one press on and one press off. It works inside, outside and while walking.
  Beside it, when on, one sentence says what the lamps are doing ("Lamps follow the day: 62 %, warm white. Cloudy,
  dark at about 15:20."). Pressing it opens the card. On an upright phone the key is **Auto** in the bar
  at the bottom, blue while on, and the sentence stands at the top for five seconds after the press; its card is under More, **Automatic lamps**. Without
  a home location or a linked bridge the key says what is missing and goes there. A save that fails says so on the
  same line, and a slow one says "Saving…". On a small phone held sideways the key says "Auto" and has no sentence.
- A press, and every change on the card, is saved over the settings as they are at that moment, so a change made on
  another device is kept.
- A lamp **set by you** says so in its own panel, with "Give it back to Automatic" (that one lamp). A lamp changed
  on this screen is told as set by you at once, before the worker's next look.
- Settings → **Sun and weather** → the card **Automatic lamps**:
  - **"Automatic"** (`auto`): lamps that are on follow the day. Off by default.
  - **"Turn lamps on when it gets dark"** (`enabled`): the evening ramp below. Off by default.
  - **"Which lamps?"** (`lightIds`), a switch for each lamp (on when any of its bulbs is picked; clearing takes them all out), and **"How bright?"** (A little 40 %, Medium 70 %, Bright 100 %), for both.
  - The names of the lamps set by hand, and **"Give all lamps back to Automatic"**.
  - Where north is, and (with Automatic on) that a Hue scene that changes through the day takes over its lamps.
- **My day** (Settings → **My day**, also in this card and under More on a phone): the owner's own light, below. With
  one, "How bright?" is not shown while Automatic is on.
- **Off means off**: "A lamp you turn off stays off. Turn it on and it gets the light for that time." Below.
- Nothing starts after an update: `auto` is off until the owner presses the key. With `auto` off, "Turn lamps on
  when it gets dark" behaves exactly as it always has.
- The "Now" menu only changes the picture, never the lamps.

## Off means off

From the owner (2026-12-31): with Automatic on, a lamp they turn off must stay off, while the day goes on being counted;
off at 07:00 and on at 16:00, it gets the light for 16:00.

- **Off.** A lamp somebody turned off, in the app, in the Hue app or on the wall, is remembered (`off_by_hand` in
  `follow.py`) until somebody turns it on. Automatic never does, at dusk either, that day or later. "Turn lamps on when
  it gets dark" (with Automatic on) is therefore for lamps the off time turned off, and lamps never seen on.
- **On, in the app.** The switch says `follow` (CONTRACT v1.35), and the API sends the lamp the light for now in the same
  command (`daylight/switch.py`), so it never comes on in the morning's light first. It uses the weather of the worker's
  last look: nobody waits for a new one. A room whose lamps get the same is still one command.
- **On, anywhere else.** It comes on as it was, and the worker's next look, within 5 minutes, gives it the light for now.
- **Speed.** Off is sent before anything is written down. On waits at most 0.8 s for the worker to finish a look, and
  then goes out as it is.
- **Never on by accident.** A step for a lamp that is on carries brightness and white and no `on`, so it cannot turn on a
  lamp that was switched off that very moment.

## My day

`DaylightSettings.cycle` (CONTRACT v1.35), `daylight/cycle.py`, and the same sums under a clear sky in
`web/src/lib/cycle.ts` for the 24-hour circle (`ui/settings/MyDay.tsx`, `DayCircle.tsx`). Without one, the built-in curve
below decides.

- **Four parts**, each with how strong and how warm: Morning, Day, Evening, Night. For all lamps, and for any lamp alone
  ("Own light"). They are saved with the home and apply on every device.
- **When.** Day comes with daylight and goes with it: `level` below, so the sun, the season and the clouds. Morning begins
  at `morningAt` (night turns into it in the half hour before) and is there for half an hour whole, then for an hour on
  its way out, also in summer. Evening is the dark after noon. Night comes over the hour before `nightAt`.
- **Sunny rooms.** With `sunDims`, a room full of daylight gets less than its Day strength, by the light its windows let in
  (north counts), as in the built-in curve. Off: exactly what was chosen.
- **Lamps go off** (`offAt`, off at first): every picked lamp that is on goes off once, within a minute or two of the time.
  One turned on after that stays on. It is tried again for half an hour when Hue was busy.
- A change is on the lamps at once (those that follow; never one set by hand).

## Automatic

Code: `daylight/curve.py` (the curve), `rooms.py` (the floor plan's windows), `follow.py` (which lamps, by hand),
`worker.py` (`_auto`). The first three are pure.

### A press

`PUT /api/daylight` that turns `auto` on (or says `takeBack`) stores `pressedAt` and runs one look inside the
request (at most 7 s of sending; the API Lambda ends at 15). `giveBack: <light id>` does the same for one lamp: it
is marked in `DAYLIGHT#AUTO` under the lease (409 `busy` if a run holds it) and taken up by that look. Every lamp that is on, reachable and in the chosen
rooms is set in 3 s with no step limit, also a colour or effect lamp. What did not reach a lamp (Hue busy, another
run busy, a refusal, the call cap) is finished by the worker within a minute; after 10 minutes the press is let go,
so one lamp that keeps refusing does not keep it open. After that the worker looks every 5 minutes, app closed or
not.

### The curve

- **Inputs**: the sun's elevation and bearing, the weather factor `k` (below) and the sunshine share `s` (direct /
  (direct + diffuse) from the reading with the sun 5° up, else the clear-sky share times 1 − cloud), both smoothed
  over 15 minutes; the local clock in the settings' `timeZone` (without one, solar time at the site).
- **Light in a room**: from the outdoor light `G` (lux), its direct part `G·s` and the rest, each window gets
  `V = 0.5·diffuse + 0.1·G` and the sun `S` by its bearing; `E = 0.25 · Σ area·(V + 0.3·S) / floor area`.
- **Sun factor**: `d` runs from 0 (below 20 lux in the room) to 1 (above 300); `f = 1 − 0.65·d·(1 − level)`,
  `level` being how dark it is outside (below). A sunny room by day gets 35 % of the choice, a dark one all of it.
- **Late cap** on the share of the choice (local time): 100 % from 07:30 to 20:30, 40 % at 23:00, 15 % from 00:30
  to 05:30, straight lines between.
- **Brightness** = `top · min(f, late)`, never under 10 %.
- **White** = the warmer of the sun's (370 mirek at 3 lux outside, 333 at sunset, 286 at 5°, 222 in full day) and the
  hour's (454 mirek at night, 222 from 07:30 to 19:00, 370 at 21:00, 435 at 23:00). Cloud is darker, so warmer
  earlier. Clamped to what the lamp can do.

Medium (70 %), a 16 m² room with one 1.5 m² window, a made-up place at 59° N (north / south window):

| Local | 21 Dec clear | 21 Dec overcast | 21 Jun clear | 21 Jun overcast |
|---|---|---|---|---|
| 07:00 | 55 % 2700 K | 55 % 2700 K | 25 / 34 % 3550 K | 34 % 3550 K |
| 12:15 | 53 / 25 % 3700 K | 61 % 3400 K | 25 / 24 % 4400 K | 24 % 4250 K |
| 14:30 | 68 / 50 % 3350 K | 70 % 3150 K | 25 / 24 % 4400 K | 24 % 4250 K |
| 15:30 | 70 % 2950 K | 70 % 2900 K | 25 / 24 % 4400 K | 24 % 4200 K |
| 20:00 | 70 % 2700 K | 70 % 2700 K | 25 / 37 % 3400 K | 38 % 3400 K |
| 22:00 | 45 % 2500 K | 45 % 2500 K | 45 % 2500 K | 45 % 2500 K |
| 23:00 | 28 % 2300 K | 28 % 2300 K | 28 % 2300 K | 28 % 2300 K |
| 01:00 | 10 % 2200 K | 10 % 2200 K | 10 % 2200 K | 10 % 2200 K |

### Rooms

- A lamp's room: the plan lamp with its Hue id, else the plan room with its Hue room.
- A window belongs to the room whose edge it is on, faces out of it, and is turned by the site's `northDeg`
  (0 = the top of the plan is north). A window into another room does not count, unless that room is a balcony.
  Its area runs from the sill (0.9 m) to the head (2.15 m, never above the wall).
- With a building chosen, its own outline shades the direct sun (walls nearer than 2.5 m are ignored: that is the
  home's own wall). Neighbour houses, trees and blinds are not known.
- A lamp in no room, a plan with no windows, or the example plan: a typical room (1.5 m² of window on 16 m², no
  direct sun). A room without a window on a plan that has windows is never dimmed for daylight.

### By hand

- A lamp that is on is set to the curve. One that is off is left off.
- A change by someone else (another brightness or white, a colour, an effect: a scene, a light mode, an
  automation, the Hue app, a slider) makes the lamp **set by you**: left alone.
- A lamp turned off and on again as it was (a plain switch) follows at once; one that comes on differently (a
  scene, also one with only another colour) is set by you. A lamp that was without power or signal and is back is
  followed; one that was set by you and comes back just as it was stays yours.
- A lamp set by you follows again when it is turned off and on (a look, every 5 minutes, has to see it off), on
  "Give it back" or "Give all lamps back" (or the key off and on), or at 04:00.
- With "Turn lamps on when it gets dark": after two looks found it dark, with the sun going down and no lower than
  −12°, between 12:00 and 23:00, a lamp that is off comes on at 10 % and rises with the darkness towards your
  choice, never above what the curve gives that hour. Once a day, and
  not a lamp that was on after noon and then turned off. Plugs and on/off lamps come on half way and are not
  followed. It never turns a lamp off, but for the off time of My day.
- With Automatic on, a lamp somebody turned off does not come on at dusk ("Off means off").
- Turning the key on or off in the evening does not undo your "off": lamps the evening ramp already had today are
  not turned on by Automatic, and lamps Automatic saw on today are not turned on by the ramp.
- Where it would only get dark enough after 23:00 (far north in summer), the card says it does not get dark enough
  for lamps, as none will come on.
- A lamp that is on at 04:00 is taken up at the night values (10 %, 2200 K). A night light you set yourself (10 % or
  less, any colour) is not: it stays as you set it until it is turned off, so nobody is woken.

### Small steps and the Hue sum

- A lamp is sent something only for 5 points or 15 mirek (twice that against its last change, so passing clouds
  do not make it flicker), at most 10 points and 30 mirek a look, with a 60 s fade.
- One read a look (`GET resource` or the shared cache; the rooms are read again after an hour): at most 288 a day.
  In a simulation (one lamp, 21 Dec, Mar and Jun, weather flipping each look or clear) a lamp got 28 to 42
  commands a day: 15 lamps on all day are about 900.
- Cap **1500** calls per home and UTC day; over 1000 the thresholds double. One home: the app's polling 14 400 +
  automations 3 000 + 1 500 = 18 900 of 50 000. Legacy stays at 400. The shared 429 back-off and the 100 ms between
  commands hold. With `auto` and `enabled` both off there is no Hue call.
- Memory: `DAYLIGHT#AUTO` (per lamp: set by you, last sent, the reading while off; the press; the day's calls; what
  is shown). The lease and `lastRunAt` stay on `DAYLIGHT#STATE`.

The sections below describe the evening ramp with `auto` off, and the weather and darkness both use.

### The lamps you pick

With `lightIds` in the settings, only those lamps follow the day and only those are turned on when it gets dark. A lamp that is not picked (a bathroom lamp, say) is never touched. An empty list means no lamp. Neither switch starts without a list: the first press, on Home or on the card, asks "Pick the lamps that may change by themselves.", and **"Start with these lamps"** turns it on. A home where one of them was on before there was a list keeps the lamps of its rooms, ticked, until the first change writes the list. A newly picked lamp is taken up at the next look. Every bulb of a lamp with several bulbs takes the light of that lamp's room.

## How dark is it outside?

All in `api/src/home_api/daylight/model.py` (pure, unit tested). Times are UTC epoch seconds; nothing uses the
local clock, so daylight saving time changes nothing.

1. **Sun elevation** from the site's `lat`/`lon` (NOAA, the same formulas as `web/src/lib/sun.ts`, apparent
   elevation with refraction).
2. **Clear-sky outdoor light** in lux from the elevation, interpolated in log₁₀(lux) through measured
   reference points: 0° ≈ 400 lux (sunset), −6° ≈ 3 lux (end of civil twilight), −12° ≈ 0.01 lux.
3. **The weather factor** (≤ 1) dims that:
   - with the sun at least 5° up and a fresh reading, the measured light (direct + diffuse radiation from
     `GET /api/sky`'s Open-Meteo reading) divided by the clear-sky light for that elevation (the same
     clear-sky model as `web/src/lib/sun.ts`);
   - otherwise from cloud cover, the Kasten–Czeplak formula `1 − 0.75·c^3.4`, times 0.7 for rain or snow,
     0.6 for fog and 0.5 for thunder;
   - never below **0.4**. Near sunset the light falls about tenfold every 3–4° of sun, so the darkest sky
     makes lamps start at most about 30 minutes earlier than a clear one at 59° N (winter and summer), and
     about 15 minutes earlier at 40–50° N. That is the owner's "up to half an hour". (Measured in
     `test_overcast_starts_earlier_than_clear`.)
   - The factor is smoothed (time constant 15 minutes, in log space) so one passing cloud does nothing.
   - **No weather** (Open-Meteo down, no cached answer, or the answer is more than 90 minutes old): factor 1,
     a clear sky. Lamps then come on at the latest sensible time, never in the middle of the day.
4. **How far into the evening** (`level`, 0..1): 0 while it is brighter than **1000 lux** outside, 1 at
   **3 lux** and darker, a smoothstep on log(lux) in between. On a clear day that starts with the sun about
   1.5° up (some 20–30 minutes before sunset at 59° N) and ends at −6° (the end of civil twilight).

## What the lamps do

- **Brightness**: 10 % at the start, up to the owner's choice (A little 40 %, Medium 70 %, Bright 100 %) at level 1.
- **Colour**: from 4000 K (250 mirek) at the start to 2700 K (370 mirek) at level 1, clamped to what each
  lamp can do. Lamps without white-colour control only get brightness; on/off-only lamps come on at level 0.5.
- **Only ever brighter and warmer**: the level never goes back down within an evening (a ratchet), so clouds
  clearing never dims a lamp, and the worker never sends `on: false`.
- **Gradual**: each change fades over 60 s. A lamp gets a new command only when its brightness would change
  by at least 4 points or its colour by at least 12 mirek, or the level reached 1. The worker runs every
  5 minutes, so a lamp gets at most one command per 5 minutes and about 15 per evening.
- **Hysteresis**: the evening starts only after two runs (at least 4 minutes apart, at most 12) found it dark
  enough.

## Never fight the owner

An **evening** runs from solar noon to the next solar noon (in local solar time, so DST-proof). The worker
remembers, per lamp, what it last sent this evening.

- A lamp that is **already on** when the worker first gets to it this evening belongs to the owner: left alone.
- A lamp the worker turned on that is now **off**, in **colour mode**, or at a brightness or colour the worker
  did not send (allowing the fade in between and Hue's rounding: ±3 brightness points, ±8 mirek) was changed
  by hand: left alone **until the next evening**.
- Unreachable lamps are skipped and tried again later; that is not a hand change.
- Lamps the worker never touched are never touched later in the night either, once the evening is done.

## When it does not start

- Only while the sun is going **down** (between solar noon and solar midnight). Dark mornings are left alone.
- An evening only **starts** while the sun is higher than −12°. Switching the feature on late at night (or a
  long outage) never turns lamps on in the middle of the night; it waits for the next evening.
- **Midnight sun** (it never gets darker than 1000 lux): nothing happens. **Polar night**: lamps come on after
  solar noon as long as the sun is above −12° then; below that all day, nothing happens.
- No location, Hue not linked, or the feature off: nothing happens, and Open-Meteo is not asked.

## Being gentle with Hue

Hue allows 50 000 cloud calls a day and the app's own polling may use up to about 14 400.

- Between evenings the worker makes **no Hue calls** and no weather calls.
- During an evening it reads the lamps only right before it sends something (one `GET light`, or none when
  the shared cache already has a reading newer than its last command), plus one `GET resource` per evening
  for the rooms. Commands go out one at a time, 100 ms apart, through the same sender as the app.
- During a Hue back-off (`HUE#BACKOFF`, CONTRACT v1.6) it does nothing; a 429 starts or lengthens the shared
  back-off.
- A hard cap of **400 Hue calls per UTC day** for the worker. A typical evening with 15 lamps uses about 250.
- What it reads goes into the shared cache, so the app's next poll is free.

## How it runs

- A Lambda `home-app-daylight` (same zip as the API, handler `home_api.daylight.worker.handler`, 300 s
  timeout) runs every 5 minutes from an EventBridge rule. It has its own role: the table, the two Hue secrets
  (the access token refreshes itself), and its log group.
- It visits the first home, then every other home with `enabled` or `auto` on (docs/PEOPLE.md), at most 40 s each; one
  home failing does not stop the others.
- DynamoDB items under the home's pk (`HOME#default` for the first home):
  - `DAYLIGHT`: the settings (`DaylightSettings`, CONTRACT v1.7 and v1.33) as JSON in `doc`, and `pressedAt`.
  - `DAYLIGHT#AUTO`: Automatic's memory (above).
  - `DAYLIGHT#STATE`: the evening's memory (evening key, armed time, smoothed weather factor, level, per-lamp
    last sent value or "owner", the day's Hue call count, last run), JSON in `doc`, and `lease` (epoch
    seconds): a run takes the lease with a conditional write, so two runs never act at once.
- `GET /api/daylight` returns the settings and a status computed from the state and a forecast (the clear-sky
  model with the current weather factor, stepped forward 5 minutes at a time). `PUT /api/daylight` saves the
  settings; turning it off or changing rooms forgets nothing about tonight's hand changes. Only a press of
  Automatic calls Hue. A PUT without `auto` or `timeZone` keeps the stored ones.
- Logs carry no coordinates, tokens or lamp names: only counts, the level and error types.

## Tests

- `api/tests/test_daylight_model.py`: sun elevation against known values, the lux curve, weather factor
  (radiation, clouds, rain, missing and old readings), cloudy evenings starting earlier than clear ones by
  10–35 minutes at 59° N and 40° N, DST days, polar night and midnight sun, the forecast.
- `api/tests/test_daylight_plan.py`: the per-lamp decisions: ratchet, thresholds, owner already on, hand
  changes (off, colour, brightness), the fade in between, unreachable lamps, room selection, capabilities.
- `api/tests/test_daylight_worker.py`: a whole evening against a fake lamp port and a fake clock (no Hue, no
  network): no calls between evenings, the call cap, back-off, lease, weather down, no site, not linked;
  and the `GET`/`PUT /api/daylight` routes.
- `api/tests/test_daylight_curve.py`: the table above, cloud, the late cap, the sunshine share, the local day.
- `api/tests/test_daylight_rooms.py`: window bearings and `northDeg`, inner windows and balconies, the building's
  shade, which room a lamp is in, the fallbacks.
- `api/tests/test_daylight_follow.py`: taking a lamp up, steps and hysteresis, by hand, plain off and on, a scene,
  a power cut, a new day, a press, dusk once, never off.
- `api/tests/test_daylight_cycle.py`: the parts, the off time, saving, and a switch pressed in the app.
- `web/test/cycle.test.ts`, `day-circle.test.ts`, `my-day.test.ts`, `store-follow.test.ts`; `web/e2e/my-day.spec.ts`.
- `api/tests/test_daylight_worker.py` also: a whole day under 1500 calls, the cap, the first PUT sending at once
  through the fake, a busy lease, a refusing lamp, an old app's PUT, dusk in Automatic.
- `web/test/daylight.test.ts`: the status line, the room switches, the demo's guess, saving over fresh settings and
  lamps changed a moment ago.
- `web/e2e/daylight.spec.ts`: the Home key (phone and computer, walking, outside), a failed save, a lamp's panel,
  and the card in the demo: switch, rooms, brightness, 48 px targets, the arrow cursor.
- `infra/tests/main.tftest.hcl`: the rule's schedule, the target, and the role's permissions.
- The worker's thin Hue glue (`daylight/hue_port.py`) has no automated test on purpose: no test may talk to
  Hue, mocked or not (docs/HUE.md). Hardware checklist, run by the owner:
  1. Switch it on for one room an hour before sunset. Settings shows a start time.
  2. At that time the room's lamps come on at 10 % and get brighter and warmer every few minutes.
  3. Change one lamp by hand: it stays as you left it; the others carry on.
  4. Turn one lamp off: it stays off.
  5. CloudWatch (`/aws/lambda/home-app-daylight`) shows one line per run, with no coordinates.

  And for Automatic:
  1. Turn two lamps on and press Automatic: both change within seconds.
  2. Over an hour around sunset they grow brighter and warmer in small steps.
  3. Turn one up by hand: it stays. Turn it off and on: it follows again.
  4. Start a scene: its lamps stay as the scene set them. "Give all lamps back" takes them.
  5. A lamp with an effect running follows after a press (the effect stops).
  6. Switch a lamp's power at the wall and back: it follows again.

## Status

Built 2026-12-13: `api/src/home_api/daylight/` (`model.py`, `plan.py`, `store.py`, `worker.py`, `hue_port.py`,
`status.py`), `api/src/home_api/routes/daylight.py`, `infra/daylight.tf`, `web/src/lib/daylight.ts`,
`web/src/ui/settings/Daylight.tsx`. The demo has no worker: its status is a rough guess from today's sunset.

Added 2026-12-29 (CONTRACT v1.33): Automatic, in `curve.py`, `rooms.py` and `follow.py`.
