# Lights follow the daylight

From the owner (2026-12-13): when sunset is coming and it is cloudy, turn the lights on gradually as it gets
darker outside. When it is clear the sun shows for longer, so the lights come on later, roughly up to half an
hour later. Make it robust.

## What the owner sees

Settings → **Sun and weather** → **Lights follow the daylight**:

- One big switch: **"Turn my lights on when it gets dark"**. Off by default.
- When it is on:
  - **"Which rooms?"**: a switch for **Every room**, and one switch per Hue room when Every room is off.
  - **"How bright when it is dark?"**: **A little** (40 %), **Medium** (70 %, the default), **Bright** (100 %).
  - A status line in plain words, for example:
    - "Today your lights start at about 15:40 and are all the way on by 16:25."
    - "It's getting dark. Your lights are at 45 % and getting brighter."
    - "Done for today. Your lights are all the way on."
    - "It's too light for lamps today." (the sun does not go down far enough, e.g. midsummer up north)
    - "Set where your home is first." (no location) / "Connect Hue first." (no bridge)
    - Under it, when the weather cannot be reached: "No weather right now, so Lumen guesses a clear sky."
  - The rules, in one line: "Lumen never turns a light off. If you change a light yourself, Lumen leaves it
    alone until tomorrow evening."
- Switches and choices are at least 48 px, play the success sound when saved, and use the default arrow cursor.
- **Drawing:** `docs/drawings/daylight.html` (UI-DL-001: the card, its states, the switch row, room rows and
  brightness choice; `daylight.png`) and the motion film `docs/drawings/daylight-motion.html`.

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
- It visits the first home, then every other home with the setting on (docs/PEOPLE.md), at most 40 s each; one
  home failing does not stop the others.
- DynamoDB items under the home's pk (`HOME#default` for the first home):
  - `DAYLIGHT`: the settings (`DaylightSettings`, CONTRACT v1.7) as JSON in `doc`.
  - `DAYLIGHT#STATE`: the evening's memory (evening key, armed time, smoothed weather factor, level, per-lamp
    last sent value or "owner", the day's Hue call count, last run), JSON in `doc`, and `lease` (epoch
    seconds): a run takes the lease with a conditional write, so two runs never act at once.
- `GET /api/daylight` returns the settings and a status computed from the state and a forecast (the clear-sky
  model with the current weather factor, stepped forward 5 minutes at a time). `PUT /api/daylight` saves the
  settings; turning it off or changing rooms forgets nothing about tonight's hand changes.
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
- `web/test/daylight.test.ts`: the status line, the room switches and the demo's guess.
- `web/e2e/daylight.spec.ts`: the card in the demo: switch, rooms, brightness, 48 px targets, the arrow cursor.
- `infra/tests/main.tftest.hcl`: the rule's schedule, the target, and the role's permissions.
- The worker's thin Hue glue (`daylight/hue_port.py`) has no automated test on purpose: no test may talk to
  Hue, mocked or not (docs/HUE.md). Hardware checklist, run by the owner:
  1. Switch it on for one room an hour before sunset. Settings shows a start time.
  2. At that time the room's lamps come on at 10 % and get brighter and warmer every few minutes.
  3. Change one lamp by hand: it stays as you left it; the others carry on.
  4. Turn one lamp off: it stays off.
  5. CloudWatch (`/aws/lambda/home-app-daylight`) shows one line per run, with no coordinates.

## Status

Built 2026-12-13: `api/src/home_api/daylight/` (`model.py`, `plan.py`, `store.py`, `worker.py`, `hue_port.py`,
`status.py`), `api/src/home_api/routes/daylight.py`, `infra/daylight.tf`, `web/src/lib/daylight.ts`,
`web/src/ui/settings/Daylight.tsx`. The demo has no worker: its status is a rough guess from today's sunset.
