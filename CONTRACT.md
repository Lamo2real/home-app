# Contract

The only thing the engine, the web app and the backend share. Change it by adding a dated, versioned section at the bottom. Never remove a field; readers ignore fields and kinds they don't know.

Version: v1 (2026-12-10)

Implementations: web app in TypeScript (`web/`, types in `shared/contract.ts`), backend in Python (`api/`, pydantic models with camelCase aliases mirroring these types), infrastructure in Terraform (`infra/`).

## 1. Units and conventions

- Lengths in metres. Y is up. The floor is y = 0. Plan coordinates are `[x, z]`.
- Brightness is a percentage `0..100` (Hue `dimming.brightness`). `0` with `on: true` is allowed (Hue minimum).
- Colour temperature in mirek `153..500` (≈ 6500 K .. 2000 K). Colour as CIE `xy` `{ x, y }`.
- IDs are opaque strings. Hue resource IDs are passed through unchanged.
- All timestamps are ISO 8601 UTC strings.

## 2. Home state (`HomeState`)

What the app renders. Produced by a provider (Hue or demo); never edited by the engine.

```ts
type HomeState = {
  source: 'hue' | 'demo';
  bridge?: { id: string; name: string };
  rooms: Room[];
  lights: Light[];
  hueScenes: HueScene[];       // Hue's own scenes; [] in demo
  fetchedAt: string;           // when Hue last told the backend the lights' state
  stale?: boolean;             // v1.6: true = Hue is busy or down, this is the last good snapshot
  staleSince?: string;         // v1.6, with stale: since when Hue has been refusing
  retryInSeconds?: number;     // v1.6, with stale and a back-off: when the backend asks Hue again
};

type Room = {
  id: string;                  // Hue room id
  name: string;
  archetype: RoomArchetype;
  lightIds: string[];
  groupedLightId?: string;     // Hue grouped_light for the whole room
};

type RoomArchetype =
  | 'living_room' | 'kitchen' | 'dining' | 'bedroom' | 'kids_bedroom' | 'bathroom'
  | 'office' | 'hallway' | 'toilet' | 'balcony' | 'closet' | 'storage' | 'other';

type Light = {
  id: string;                  // Hue light id
  name: string;
  archetype: string;           // Hue light archetype, e.g. 'pendant_round', 'floor_shade', 'ceiling_round'
  roomId: string | null;
  on: boolean;
  brightness: number;          // 0..100
  mirek: number | null;        // null when the light is in xy mode or has no ct
  xy: { x: number; y: number } | null;
  colorMode: 'ct' | 'xy' | 'none';
  supports: { dimming: boolean; ct: boolean; color: boolean };
  mirekRange: [number, number];
  reachable: boolean;
};

type HueScene = { id: string; name: string; roomId: string | null };
```

## 3. Commands

The app sends commands; it never assumes they worked.

```ts
type LightCommand = {
  target: { type: 'light' | 'grouped_light'; id: string };
  on?: boolean;
  brightness?: number;
  mirek?: number;
  xy?: { x: number; y: number };
  transitionMs?: number;       // Hue dynamics.duration, default 400
};

type CommandResult = { target: LightCommand['target']; ok: boolean; error?: string };
```

Confirmation rule (app side): after a command, the affected lights show `pending` until a fetched `HomeState` matches:
- `on` equal; brightness within 1; mirek within 2; xy within 0.01.
- No match after 4 s → `failed` with the reason (`unreachable`, `rejected`, `timeout`). A later matching report clears it.
- Changes made elsewhere (Hue app, wall switch) arrive through the same fetch.

## 4. Scenes (app scenes)

Built-in and custom scenes are resolved by the app into commands. Resolution order for each light: `lights[id]` → `rooms[roomId]` → `archetypes[room.archetype]` → `default`. A missing entry means "leave the light alone" only when `default` is also missing.

```ts
type LightTarget = { on: boolean; brightness?: number; mirek?: number; xy?: { x: number; y: number } };

type AppScene = {
  id: string;                  // 'reading' | 'work' | 'movie' | 'evening' | 'dinner' | 'night' | custom
  name: string;
  builtIn: boolean;
  swatch: string;              // hex, for the chip
  timeOfDay?: TimeOfDay;       // atmosphere hint for the model
  default?: LightTarget;
  archetypes?: Partial<Record<RoomArchetype, LightTarget>>;
  rooms?: Record<string, LightTarget>;
  lights?: Record<string, LightTarget>;
};
```

Scope: applying a scene to the home resolves every light; applying it to a room resolves only that room's lights. When every light of a room resolves to the same target, send one `grouped_light` command instead of one per light.

## 5. Layout (`HomeLayout`)

The 3D apartment. Stored by the backend per home; the demo layout ships with the web app (`web/src/engine/demo-layout.json`).

```ts
type HomeLayout = {
  version: number;             // optimistic concurrency, incremented by the backend
  name: string;
  placeholder: boolean;        // true until built from the owner's real floor plan
  rooms: LayoutRoom[];
  walls: Wall[];
  fixtures: Fixture[];
  furniture: Furniture[];
};

type LayoutRoom = {
  id: string;
  name: string;
  archetype: RoomArchetype;
  polygon: [number, number][]; // floor outline, counter-clockwise
  hueRoomId?: string;          // link to a Hue room; else matched by name
  floor?: 'wood' | 'tile' | 'carpet' | 'stone';
};

type Wall = { a: [number, number]; b: [number, number]; height?: number; thickness?: number;
              openings?: { at: number; width: number; kind: 'door' | 'window'; sill?: number; head?: number }[] };

type Fixture = {
  id: string;
  kind: 'ceiling' | 'pendant' | 'floor_lamp' | 'table_lamp' | 'strip' | 'spot' | 'bulb';
  roomId: string;
  position: [number, number, number];
  hueLightId?: string;         // the real light this fixture shows
};

type Furniture = { id: string; kind: string; roomId: string;
                   position: [number, number, number]; rotation?: number; size?: [number, number, number] };
```

## 6. Engine API (`web/src/engine`)

```ts
const house = await createHouse(element, { layout, theme: 'night', quality: 'high' | 'low' });
house.setState(homeState, pending: Set<string>);  // full state; engine tweens to it
house.setTimeOfDay(t: TimeOfDay);                  // 'sunrise' | 'afternoon' | 'sunset' | 'blue_hour' | 'night'
house.focusRoom(roomId | null);
house.setEditMode(on: boolean);                    // fixtures become draggable
house.setActive(active: boolean);                  // false: draw nothing, queue state
house.on('select',  ({ kind: 'fixture' | 'room' | 'none', id }) => {});
house.on('move',    ({ fixtureId, position }) => {});   // edit mode only, on release
house.on('anchors', ({ [id]: { x, y, visible } }) => {}); // screen positions for cards
house.on('frame',   ({ count }) => {});               // tests: frames drawn so far
house.dispose();
```

Walking outside (v1.31, `docs/WALK.md` "Outside"):

```ts
house.walkOutside(by?: string): boolean;           // by: pointer type of the press, as walk(). False when it can't.
readonly outsideReady: boolean;                    // the Outside view is up, the street stands, and walkOutside() would work
house.leaveWalk(): void;                           // as before; outside it returns to the Outside view
readonly walkSpot: { pos: [number, number]; yaw: number; pitch: number; roomId: string | null; outside?: boolean } | null;
house.on('outside', ({ ready: boolean }) => {});   // sent when outsideReady changes
house.on('walk',    ({ on: boolean, roomId: string | null, outside?: boolean }) => {});
```

While outside: `view` stays `'building'`; there are no `aim` or `wall` events; the floor of a `step` is `'stone'`;
`walk()`, `goInside()` and `showBuilding()` do nothing. `pos` is in plan metres, as inside.

Rules: the engine draws only while something changes (tween, drag, damping, resize). It never changes light state itself; gestures are reported and the app decides. A fixture without a `hueLightId` draws as an unlinked lamp.

## 7. HTTP API (backend)

Base path `/api`, same origin as the app (CloudFront routes `/api/*` to API Gateway). JSON in and out. Every route except `/api/hue/callback`, `/api/health` and the phone camera's four `POST /api/snap/*` routes (docs/LAYOUT-IMPORT.md "Phone camera": a pairing code in the body opens one scan's photo tour, nothing else) requires `Authorization: Bearer <Cognito access token>`. Errors: `{ error: { code: string, message: string } }` with a matching HTTP status.

| Method | Path | Body / query | Response |
| --- | --- | --- | --- |
| GET | `/api/health` | | `{ ok: true, version }` |
| GET | `/api/me` | | `{ user: { sub, email }, hue: { linked: boolean, bridgeId?: string, linkedAt?: string, clientConfigured: boolean } }` |
| GET | `/api/hue/authorize` | | `{ url }` Philips OAuth URL with a one-time `state` (10 min TTL) |
| GET | `/api/hue/callback` | `?code&state` | 302 to `/settings?hue=linked` or `/settings?hue=error&reason=…`. Exchanges the code, presses the bridge's virtual link button, creates the application key. |
| DELETE | `/api/hue/link` | | `{ ok: true }` forgets tokens and key |
| GET | `/api/home` | | `HomeState` (`source: 'hue'`, `stale` always present). 409 `hue_not_linked` when not linked. Served from a shared cache (v1.6): 200 with `stale: true` while Hue is busy; 503 `hue_rate_limited` only when there is no snapshot yet. |
| POST | `/api/lights/commands` | `{ commands: LightCommand[] }` (max 50) | `{ results: CommandResult[] }` |
| POST | `/api/hue/scenes/{id}/recall` | | `{ ok: true }` |
| GET | `/api/layout` | | `HomeLayout` or 404 `no_layout` |
| PUT | `/api/layout` | `HomeLayout` | `HomeLayout` with `version + 1`; 409 `version_conflict` if `version` is stale |
| GET | `/api/scenes` | | `{ scenes: AppScene[] }` custom scenes only |
| PUT | `/api/scenes/{id}` | `AppScene` | `AppScene` |
| DELETE | `/api/scenes/{id}` | | `{ ok: true }` |

Backend rules:
- One household: every signed-in user shares home `default`. Users are created by the owner (no self sign-up).
- Hue OAuth client id/secret live in Secrets Manager (`home-app/hue-client`, JSON `{ clientId, clientSecret, appId }`), set by the owner. Tokens and the application key live in `home-app/hue-tokens`, written by the API and daylight Lambdas. Refresh the access token when it expires in under 1 hour.
- Be gentle with Hue: send commands one at a time, at most 10 per second, `grouped_light` counted the same. Retry a 429/503 once after 1 s.
- Never log tokens, keys or the OAuth code.

## 8. Web app runtime config

The deployed app fetches `/config.json` (written at deploy):

```json
{ "apiBase": "/api", "region": "eu-north-1",
  "auth": { "clientId": "…" } }
```

No `/config.json` (404, 403, or a page that is not this JSON), or `?demo=1`: the app runs on the demo provider with no
sign-in. No answer (no internet, nothing within 5 s, 408, 429 or 5xx) is not "no config": the app then uses the last
config that worked on this device (`localStorage` `lumen.config`), and with none kept it says "Can't reach Lumen right
now" and starts by itself when the internet is back. The demo never stands in for somebody's own home.

## v1.1 (2026-12-10) — additions found while building

Engine (§6), added:

```ts
house.setLayout(layout);                 // rebuild after lamps are placed or moved
house.beginDrag(fixtureId); house.dragTo(clientX, clientY); house.endDrag();  // edit mode, driven by the hotspot under the finger
house.resetView();                       // frame the whole home
```

Anchors (§6) also carry `room:<layoutRoomId>` keys at each room's centre, for room labels.

HTTP API error codes (§7), added: `hue_client_not_configured` (409; the app treats it like `hue_not_linked`),
`hue_rate_limited` (503), `hue_unavailable` (502), `too_many_commands` (400), `id_mismatch` (400).
`/api/hue/callback` `reason` values: `access_denied`, `authorization_failed`, `missing_params`, `invalid_state`,
`client_not_configured`, `token_exchange_failed`, `link_button_failed`, `app_key_failed`.

Hue tokens (§7): the Philips refresh token does not expire, so `refreshExpiresAt` is `null`.
`/api/me` reads the email with Cognito AdminGetUser (access tokens carry no email).

## v1.2 (2026-12-10) — sign-in inside the app

The Cognito hosted login page, its domain and the `/auth/callback` redirect are gone. The app's own
sign-in screens call the user pool API at `https://cognito-idp.<region>.amazonaws.com/` with the public
client: `InitiateAuth` (`USER_PASSWORD_AUTH`, `REFRESH_TOKEN_AUTH`), `RespondToAuthChallenge`
(`NEW_PASSWORD_REQUIRED`, `SOFTWARE_TOKEN_MFA`), `ForgotPassword`, `ConfirmForgotPassword`, `RevokeToken`.
`/config.json` `auth` is now `{ "clientId": "…" }` (§8). The HTTP API is unchanged: Bearer access token.

## v1.4 (2026-12-10) — live sun

Spec: `docs/LIVE-SUN.md`.

Layout (§5), added: an optional `site`, set in Settings → Location and the Plan's compass handle.

```ts
type HomeLayout = { /* …as §5… */ site?: Site };

type Site = {
  lat: number;       // degrees, WGS84, -90..90, kept to 4 decimals (~10 m)
  lon: number;       // degrees, WGS84, -180..180, kept to 4 decimals
  northDeg: number;  // clockwise angle in degrees from plan "up" (-z) to true north, 0..360; 0 = plan up is north
};
```

The API accepts `northDeg` in -360..360 (missing = 0) and stores it normalised to [0, 360) with one
decimal, always present. Any other key in `site` is dropped, never stored. The app drops a `site` it
reads back without finite, in-range `lat`, `lon` and `northDeg`.

Directions in the model: plan x = layout x, plan y = layout z, plan "up" is -z, y is up. A compass
azimuth `A` (0 = north, 90 = east, clockwise seen from above) points along plan angle `northDeg + A`,
measured clockwise from plan up, i.e. `(x, z) = (sin(northDeg + A), -cos(northDeg + A))`.
`web/src/lib/sun.ts` `sunDirectionInModel` implements this.

The street address is never stored or sent. Only `lat`/`lon` leave the browser, inside the layout.

HTTP API (§7), added:

| Method | Path | Body / query | Response |
| --- | --- | --- | --- |
| GET | `/api/sky` | | `SkyResponse` for the layout's `site` |

```ts
type SkyCondition = 'clear' | 'partly_cloudy' | 'overcast' | 'fog' | 'rain' | 'snow' | 'thunder';
type SkyResponse = {
  cloudCover: number;        // total cloud cover, % 0..100
  directRadiation: number;   // direct shortwave radiation on a horizontal plane, W/m² (>= 0), instant value
  diffuseRadiation: number;  // diffuse shortwave radiation on a horizontal plane, W/m² (>= 0), instant value
  isDay: boolean;
  condition: SkyCondition;
  fetchedAt: string;         // ISO 8601 UTC, when Open-Meteo answered
  stale: boolean;            // true: Open-Meteo failed and this is the last good answer
};
```

Errors: 409 `no_site` when there is no layout or the layout has no `site`; 502 `sky_unavailable` when
Open-Meteo fails and there is no cached answer to fall back to.

Backend rules: ask Open-Meteo (keyless) with `lat`/`lon` rounded to 2 decimals (~1 km); never send or
log coordinates with more than 2 decimals. Cache the answer per rounded location for 10 minutes; when
Open-Meteo fails, serve the last good answer with `stale: true`. The app refreshes every 10 minutes while
visible and computes the sun's position itself (no network).

Engine (§6): `TimeOfDay` is unchanged; the app's **Live** mode is not a `TimeOfDay` value but drives the
engine from `sunPosition` / `liveSky` in `web/src/lib/sun.ts`.

## v1.5 (2026-12-10) — light types

Spec: `docs/LIGHT-TYPES.md`.

Layout (§5), changed: `FixtureKind` gains `wall`, `chandelier`, `track` and `recessed`, and `Fixture` gains
optional fields. Absent means the kind's default.

```ts
type FixtureKind =
  | 'ceiling' | 'pendant' | 'wall' | 'chandelier' | 'floor_lamp' | 'table_lamp'
  | 'spot' | 'track' | 'recessed' | 'strip' | 'bulb';

type ShadeStyle = 'drum' | 'cone' | 'empire' | 'dome' | 'globe' | 'bell' | 'cylinder';
type Shade = {
  style: ShadeStyle;
  color: string;     // '#rrggbb'
  diameter: number;  // metres, 0.05..1.5
  height: number;    // metres, 0.03..1.0
};

type Fixture = {
  /* …as §5: id, kind, roomId, position, hueLightId… */
  rotation?: number;      // wall, spot, track, strip: degrees about the vertical axis, plan view, -360..360. Default 0
  tilt?: number;          // spot, track: degrees down from horizontal, 0..90 (90 = straight down). Default 90
  length?: number;        // track 0.3..8 m (default 1.5), strip 0.1..20 m (default 1.0)
  arms?: number;          // chandelier: whole number 3..16. Default 6
  heads?: number;         // track: whole number 1..8. Default 3
  shade?: Shade | null;   // pendant, wall, chandelier, floor_lamp, table_lamp. Absent: the kind's default shade; null: no shade
};
```

| Field | Kinds it applies to |
| --- | --- |
| `rotation` | `wall`, `spot`, `track`, `strip` |
| `tilt` | `spot`, `track` |
| `length` | `track`, `strip` |
| `arms` | `chandelier` |
| `heads` | `track` |
| `shade` | `pendant`, `wall`, `chandelier`, `floor_lamp`, `table_lamp` |

`position` is the mount point: the ceiling point for ceiling-hung kinds (the bulb height for `pendant`
and `chandelier`, whose drop is set by the height), the point on the wall face for `wall`, the floor or
table-top point for standing lamps, the start of the line for `strip` and the centre of the rail for `track`.

`rotation` turns a lamp the way it turns furniture (counter-clockwise on the plan, plan y = world z).
A `strip` and a `track` rail run along `(cos θ, −sin θ)`: rotation 0 runs along +x. A `wall` light
faces, and a `spot` and a `track`'s heads aim, along `(sin θ, cos θ)`: rotation 0 faces +z (down the
plan), like a piece of furniture's front. So a track's heads aim across its rail.

`PUT /api/layout` (§7), added errors: a field on a kind it does not apply to (`shade` on a `ceiling`, say,
even `null`) is refused with **422 `invalid_layout`**, the message naming the fixture, the field and the
kind. A value out of range (including a `length` outside its kind's range) is refused like every other
out-of-range layout value: 400 `invalid_request`.

When the owner changes a light's kind in the Plan, fields the new kind does not use are dropped and the
ones it uses but were absent are written with their defaults; a shade is kept when both kinds carry one.
After a three-way merge (§5 saving) the app drops any field the merged kind does not use, so a save never
fails on a kind change made on one device and a field set on another.

## v1.6 (2026-12-11) — Hue busy: fewer calls, never a dead end

Hue's cloud answered 429 and the app stopped at "Can't reach your home right now". Now:

`GET /api/home` (§7) no longer asks Hue for all seven resource types on every call. A cache shared by every
Lambda container (DynamoDB, `HOME#default` / `HUE#RES#<type>`, plus each warm container's memory) keeps:

- `light` and `grouped_light`: asked again at most every 6 s, and on the next call after a light command
  or scene recall (`HUE#DIRTY`). Every container looks at that mark before it answers, at most once a second, so
  a lamp changed through one container does not come back in its old state from another. Whatever is due is read
  in one call (`GET /clip/v2/resource`), because Hue allows 50 000 calls per app per 24 h;
- `room`, `device`, `scene`, `zigbee_connectivity`, `bridge`: asked again at most every 60 s.

When Hue answers 429 (to a poll, a command or a scene recall), no container calls Hue for `GET /api/home`
until the back-off ends (`HUE#BACKOFF`): `Retry-After` when Hue sends it, else 30 s, doubling on each 429
in a row up to 5 minutes; the first answer that works ends it. Commands and recalls still go out during a
back-off (they are what the owner just asked for).

While Hue is busy (429) or down (5xx, timeout, network), `GET /api/home` answers **200** with the last good
snapshot and:

```ts
stale: true;
staleSince: string;      // ISO 8601 UTC: the first 429 of this back-off, else when the lights were last fetched
retryInSeconds?: number; // only during a back-off
```

`fetchedAt` is when the lights in the answer were fetched from Hue (no longer the time of the call). A fresh
answer carries `stale: false`. With no snapshot at all the old errors stand: 503 `hue_rate_limited`,
502 `hue_unavailable`. When Hue is down (not busy) and the snapshot is more than 10 minutes old, the real
error comes back too (502 `hue_unavailable`), so a broken Hue never hides behind an ever older snapshot; a
429 always serves the snapshot. A 401/403 still forgets the link (409 `hue_not_linked`).

Linking, unlinking or a refused link (401/403) empties the cache for every container (`HUE#RESET`), so a new
bridge never shows the old bridge's rooms. A command 429 with a `Retry-After` longer than 1 s is not retried
and its `Retry-After` sets the back-off.

The web app:

- `hue_rate_limited` (or any 429) before the home first loads shows "Hue is busy — Trying again by itself…"
  with a Try again button, and tries again by itself after 3 s, 6 s, 12 s … up to every 60 s. When an answer
  comes, it goes straight into the home. Never the "Can't reach your home" screen for this.
- After the home loaded, a `hue_rate_limited` poll or a `stale: true` answer keeps the home on screen with a
  quiet note, "Hue is busy. Lights may be a few seconds behind." (no sound, nothing to press), and polls
  slow down: 10 s, 20 s, 40 s, then every 60 s (or `retryInSeconds`, if longer). The first fresh answer
  removes the note and polling goes back to every 5 s.
- A stale answer never times a waiting command out (§3): it says nothing new about the lamp.
- A scene recall refused with `hue_rate_limited` shows "Hue is busy. Try that scene again in a moment."
  (something the owner asked for did not happen).
- While a command waits to be confirmed, polls come every 1.5 s (was 700 ms).
- Each open window still polls for itself; the shared cache makes extra windows and devices cost Hue nothing
  extra (they read the same snapshot).

## v1.7 (2026-12-13) — lights follow the daylight

Spec: `docs/DAYLIGHT.md`. A scheduled worker turns lamps on, a little at a time, as it gets dark outside.

HTTP API (§7), added:

| Method | Path | Body / query | Response |
| --- | --- | --- | --- |
| GET | `/api/daylight` | | `DaylightResponse` |
| PUT | `/api/daylight` | `DaylightSettings` | `DaylightResponse` |

```ts
type DaylightSettings = {
  enabled: boolean;          // default false
  roomIds: string[] | null;  // Hue room ids (HomeState rooms); null = every room. At most 100, each 1..64 chars
  brightness: number;        // whole number 20..100: how bright the lamps get when it is fully dark. Default 70
};

type DaylightPhase =
  | 'off'          // enabled is false
  | 'no_site'      // the layout has no site
  | 'no_hue'       // Hue is not linked
  | 'waiting'      // on, and it is not dark enough yet (or the evening has not started)
  | 'following'    // the lamps are on their way up
  | 'done'         // this evening's ramp is finished
  | 'too_light';   // it does not get dark enough in the next 24 h (midnight sun)

type DaylightStatus = {
  phase: DaylightPhase;
  level: number;             // 0..1, how far into the evening the lamps are
  startsAt: string | null;   // ISO 8601 UTC: when the next (or this) evening's ramp starts, by the forecast
  darkAt: string | null;     // ISO 8601 UTC: when it reaches level 1, by the forecast
  weather: 'live' | 'clear_sky';  // clear_sky: no usable weather, the timing assumes a clear sky
  handsOff: string[];        // light ids left alone this evening because the owner changed them
  lastRunAt: string | null;  // when the worker last ran
};

type DaylightResponse = { settings: DaylightSettings; status: DaylightStatus };
```

Before anything is saved, `GET` answers the defaults (`enabled: false`). `PUT` refuses unknown keys, a
`brightness` outside 20..100 and a bad `roomIds` with 400 `invalid_request`. Neither route calls Hue.

Backend rules: the worker (`home-app-daylight`, every 5 minutes) only ever sends `on: true`, brightness and
mirek, never `on: false`; a lamp that was on before it got to it, or that the owner changed after, is left
alone until the next solar noon. It makes no Hue call outside the evening ramp, none during a Hue back-off
(v1.6), and at most 400 a UTC day.

## v1.8 (2026-12-13) — light modes

Spec: `docs/MODES.md`. The owner makes, names, edits and deletes their own light **modes** (Cinema, Reading,
Deep work, …) and switches to one with a tap. A mode is a custom `AppScene` (§4) with `builtIn: false`, stored
through the existing `/api/scenes` routes (§7). No new route and no new field.

What the mode editor writes (readers still accept every §4 field):
- `default`: "Whole home, all the same": every lamp, rooms or not, gets this one target.
- `rooms`: Hue room id (`HomeState` `Room.id`) → one target for the whole room.
- `lights`: Hue light id → a target for that lamp. A room or lamp in neither map is left alone.
- `swatch`: the colour of the mode's main warmth, for the card. `timeOfDay` is not set.
- Warmth is shown as Kelvin, 2000..6500 K, and stored as mirek `round(1 000 000 / K)` clamped to 153..500.

`PUT /api/scenes/{id}`, added rules (400 `invalid_request` unless said otherwise):
- `builtIn` must be `false`.
- `name` is trimmed and must then be 1..40 characters.
- `rooms` and `lights` have at most 500 entries each, keys 1..64 characters.
- At most 100 saved modes: saving a new id when 100 exist is 409 `too_many_scenes`. Saving an existing id
  (an edit or rename) is always allowed.

Applying (app side, §4 unchanged otherwise): a lamp that already shows its target (§3 tolerances) gets no
command; a room whose lamps all resolve to one target gets one `grouped_light` command, or none when all its
lamps already show it. Every command carries `transitionMs: 600`. The mode whose every resolved lamp shows its
target is the active one.

Modes belong to the household (home `default`, §7), so every signed-in device sees the same modes.

## v1.9 (2026-12-13) — every room keeps its photos

Spec: `docs/ROOM-PHOTOS.md` (it extends docs/LAYOUT-IMPORT.md). Every room keeps its photos in the private import
bucket until the owner deletes them or the room; any one can be replaced, deleted or added to, and the room read
again. A room read now also says which extra photos Lumen needs, how sure it is, and checks every wall and corner
of the room against the photos. Nothing is changed by itself: the owner accepts or declines each suggestion.

HTTP API (§7), added. All need the Cognito token. `{roomId}` must match `^[A-Za-z0-9_-]{1,64}$` (else 400
`invalid_request`); `{slotId}` is `k_<16 hex>`.

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/api/import/rooms/{roomId}/photos` | | `RoomPhotos` (never 404: a room with none has `photos: []`) |
| PUT | `/api/import/rooms/{roomId}/photos` | `{ scanId, photos: KeepPhoto[] }` (1..60) | `RoomPhotos`: the whole set, these photos in this order |
| POST | `/api/import/rooms/{roomId}/photos` | `{ scanId, photos: KeepPhoto[] }` (1..60) | `RoomPhotos`: added at the end; a photo already kept here is skipped |
| DELETE | `/api/import/rooms/{roomId}/photos` | | `{ deleted: number }` (photos deleted) |
| PUT | `/api/import/rooms/{roomId}/photos/{slotId}` | `{ scanId, photoId, shot?, ask? }` | `RoomPhotos`: one photo replaced, its slot (place, shot, `takenAt`) kept |
| DELETE | `/api/import/rooms/{roomId}/photos/{slotId}` | | `RoomPhotos` |
| POST | `/api/import/rooms/{roomId}/read` | `RoomReadBody` | 202 `{ job: Job }` (a room job, below) |

New error codes (plus the existing `invalid_request`, `no_scan`, `no_photo`, `too_large`, `ai_not_connected`,
`room_read_limit`, `daily_limit`, `worker_unavailable`):

| Status | Code | When |
| --- | --- | --- |
| 400 | `not_jpeg` | a photo to keep is not a clean JPEG of at most 2048 px (or has metadata) |
| 400 | `no_photos` | a read of a room with no kept photos |
| 409 | `room_busy` | the set changed under another change three times; or a read of this room is already queued or running |
| 429 | `room_photo_limit` | an add would pass 60 photos in the room |
| 429 | `room_daily_limit` | the room was read 6 times today (UTC) |

```ts
type RoomShotKind = 'doorway' | 'corner' | 'closeup' | 'wall' | 'ceiling' | 'extra';
type RoomShotInfo = {
  kind: RoomShotKind;
  stand: [number, number] | null;   // metres on the plan, where the owner stood
  look: [number, number] | null;    // metres on the plan, what the camera pointed at
  text: string;                     // 1..200 chars: the words the tour showed
};
type RoomPhotoSource = 'tour' | 'added' | 'missing';
type RoomPhoto = {
  id: string;                       // slot id k_<16 hex>, stable when the photo is replaced
  url: string; thumbUrl: string;    // presigned GETs (15 minutes): the photo, its 384 px thumbnail
  widthPx: number; heightPx: number; bytes: number;
  takenAt: string; replacedAt: string | null;   // ISO 8601 UTC
  source: RoomPhotoSource;
  shot: RoomShotInfo | null;
  ask: string | null;               // the "take this photo" text it answers (source 'missing')
};
type RoomMissingKind = 'wall' | 'corner' | 'closeup' | 'ceiling' | 'floor' | 'window' | 'door' | 'object';
type RoomMissingPhoto = { id: string; text: string; kind: RoomMissingKind; wall: number | null; corner: number | null };
type RoomLastRead = {
  jobId: string; at: string; status: 'done' | 'failed';
  confidence: number | null; missing: RoomMissingPhoto[]; photosRead: number;
};
type RoomPhotos = {
  roomId: string; photos: RoomPhoto[]; expiresAt: string;
  lastRead: RoomLastRead | null;    // the last read; a failed read never replaces a done one
  reading: { jobId: string } | null;
  readsToday: number;
  limits: { photosPerRoom: number; photosPerRead: number; readsPerRoomPerDay: number };
};
type KeepPhoto = { photoId: string; shot: RoomShotInfo | null; source: RoomPhotoSource; ask: string | null };
                                    // photoId: uploaded to the scan as kind 'photo'; ask: 1..160 chars, exactly when source is 'missing'
type RoomOpeningIn = { wall: number; kind: 'door' | 'window'; centerCm: number; widthCm: number };
type RoomReadBody = {
  room: { id: string; name: string; archetype: RoomArchetype; polygon: [number, number][] }; // cm; id = {roomId}
  ceilingCm?: number;               // 200..500, default 250
  openings: RoomOpeningIn[];        // the plan's doors and windows on this room's walls (at most 64); [] when left out
  scanId: string | null;            // inside an import flow: counts on that scan's room reads
  slotIds: string[] | null;         // a subset to read, in order; null = every kept photo (at most 60)
};
```

Walls and corners are 0-based here: wall _i_ runs from `polygon[i]` to `polygon[i + 1]` (the last back to 0);
the UI says "wall 1", "corner 1".

The room result (`job.result` of a room job) gains `check: RoomCheck`; older results have none (treat a missing
`check` as nothing to check):

```ts
type CheckStatus = 'matches' | 'different' | 'not_seen';
type RoomWallCheck = { wall: number; planCm: number; status: CheckStatus;
  seenCm: number | null; suggestCm: number | null; confidence: number; reason: string };
type RoomCornerCheck = { corner: number; planDeg: number; status: CheckStatus;
  seenDeg: number | null; suggestDeg: number | null; confidence: number };
type RoomFeature = { id: string; wall: number; kind: 'door' | 'window' | 'niche';
  centerCm: number; widthCm: number; sillCm: number | null; headCm: number | null;
  planOpening: number | null;       // index into the read's `openings` it corrects, or null (the plan lacks it)
  confidence: number };
type RoomCheck = {
  confidence: number | null;        // 0..1: how sure Lumen is that the room is exact
  missing: RoomMissingPhoto[];      // at most 8 extra photos it needs
  walls: RoomWallCheck[];           // exactly one per outline wall, in order
  corners: RoomCornerCheck[];       // exactly one per outline corner, in order
  features: RoomFeature[];          // at most 12
};
```

`suggestCm` / `suggestDeg` are set only when the photos clearly show a different, plausible length or angle
(docs/ROOM-PHOTOS.md "Validation and clamping"); the web applies one only when the owner taps it.

Changed: the job document's `scanId` is `string | null` (a read from the room photos page has no scan), and it
gains `roomId: string | null` (set for room jobs). `GET /api/import` `limits` gains `photosPerRoom` (60) and
`readsPerRoomPerDay` (6), `photosPerRoomRead` becomes 60 and `photosPerScan` 400, and the answer gains
`roomReadCostHint` ("About $1–2 a room read"). The phone's `POST /api/snap/session` `limits` gains
`maxPhotosPerRoom` (60), and a tour's shot `kind` may be `extra`. A room's planned shots stay at most 20.

Backend rules: kept photos are only ever in the private import bucket and are sent only to Claude on Amazon
Bedrock; logs never carry photo bytes, captions, asks or AI text. Deleting a photo deletes its file at once;
saving a layout without a room moves that room's photos to `gone/`, deleted a day later, and a save with the room
back (Undo) brings them back.

## v1.10 (2026-12-14) — walk inside a room

Spec: `docs/WALK.md`. No data or HTTP change. Engine (§6), added:

```ts
house.walk(roomId: string, at?: { clientX: number; clientY: number }): boolean; // false: no such room or no walls
house.leaveWalk(): void;
house.walkInput(input: { forward: number; right: number; run?: boolean }): void; // -1..1 each, the phone's stick
house.look(dx: number, dy: number): void;          // screen pixels, as a drag moves
readonly walking: boolean;
readonly walkSpot: { pos: [x, z], yaw, pitch, roomId } | null;  // where you stand (plan metres)
house.placeForTests(pos: [x, z], yaw, pitch): void;            // tests only
readonly drawing: boolean;                                      // tests: a frame is booked, something still moves
house.on('walk',  ({ on: boolean, roomId: string | null }) => {});  // in, out, or into another room
house.on('aim',   ({ fixtureId: string | null }) => {});            // the lamp under the centre dot
```

Rules: a double tap (or double click) on a room, outside edit mode, walks into it; the engine reports it with
`walk`. `focusRoom` while walking only sets the room the camera goes back to on `leaveWalk`. While walking the engine still draws only while something moves. Keys are read only while walking and never
while a text field has focus. A tap or click on a lamp while walking, or Enter with a lamp under the centre dot, is a `select` of that
fixture; the app decides what it does (it turns the lamp on or off).

## v1.11 (2026-12-16) — look with the mouse, fix a wall from inside

Spec: `docs/WALK.md` ("Moving", "Fix a wall from inside"). No data or HTTP change: the wall sheet's photos use the
v1.9 room photo routes, and a photo added there is a `KeepPhoto` with `source: 'added'` and a `shot` of kind `wall`.
Engine (§6), added and changed:

```ts
house.on('wall', ({ roomId: string | null, wallIndex: number, at: [x, z] }) => {});
// while walking, a tap or click on a wall (a window's frame counts as its wall; its glass is the window's `select`, v1.12), not on a lamp: wallIndex into layout.walls,
// at the plan point (metres) tapped on its face, roomId the room you stand in (null in a doorway)
```

Rules: on a computer (`pointerType` mouse), moving the mouse over the view with no button held turns it (half a
drag's turn per pixel), and the mouse resting in a band along an edge keeps turning (docs/WALK.md "Moving"); there is
never a pointer lock. Leaving the view stops it, and so does focus in a dialog or menu (the wall sheet) until a
click on the view. The engine still draws only while something moves. Touch is
unchanged. The `select` of a lamp is unchanged; a tap on a wall is never a `select`.

## v1.12 (2026-12-16) — views out of the windows

Spec: `docs/WINDOW-VIEWS.md`.

**Layout (§5).** An opening may have an id. Every window has one, unique among the layout's openings; the app
gives it (`win-…`) to a window that has none, in the same step as the edit that made it, and once at load to a
saved layout from before. A door may keep its id (it can be made a window again). `PUT /api/layout` answers
`400 invalid_request` for two openings with one id.

```ts
interface Opening { id?: string; /* [A-Za-z0-9_-]{1,64} */ at: number; width: number; kind: 'door' | 'window'; sill?: number; head?: number }

type WindowViewTime = 'day' | 'night';
type WindowViewAngle = 'left' | 'front' | 'right';
interface WindowView {
  time: WindowViewTime; angle: WindowViewAngle;
  url: string; thumbUrl: string;        // presigned GET, 15 minutes; thumbnail 384 px on its long side
  widthPx: number; heightPx: number; bytes: number;
  takenAt: string;                      // ISO, when it was kept
}
interface WindowViews { windowId: string; views: WindowView[] }       // day then night; left, front, right
interface AllWindowViews { windows: WindowViews[]; expiresAt: string } // windows with at least one view
```

**HTTP (§7).** Behind the Cognito token, like every import route. The photo is uploaded to a scan first
(`POST /api/import/scans/{id}/uploads`, kind `photo`, v1.9), from this tab or from the phone (pairing).

| Route | Body | Answer |
|---|---|---|
| `GET /api/import/windows` | | `AllWindowViews` |
| `PUT /api/import/windows/{windowId}/views/{time}/{angle}` | `{ scanId, photoId }` | `WindowViews` (puts it in that place; the photo there before is deleted) |
| `DELETE /api/import/windows/{windowId}/views/{time}/{angle}` | | `WindowViews` |
| `DELETE /api/import/windows/{windowId}/views` | | `{ deleted: number }` |

Errors: `400 invalid_request` (bad window id, time or angle), `404 no_scan`, `404 no_photo` (no such upload, or no
view in that place), `400 not_jpeg` and `413 too_large` as for room photos (v1.9: the same JPEG
check), `409 window_busy` (another save got there first, three times). Keeping a view deletes the scan upload.
A window taken out of the layout keeps its views for a day (Undo brings them back with the window); then they
are gone. A door is not a window.

**Engine (§6), added:**

```ts
house.setWindowViews(windows: WindowViews[]): void;  // drawn outside the glass while walking
readonly windowViews: { windows: number; drawn: number; loaded: number; night: number }; // tests
house.on('select', { kind: 'window', id })            // a tap on window glass, only while walking (never a `wall`)
```

Rules: photos load only while walking, for the windows of the room you stand in (the current time's first), and
are freed when you leave that room or the walk ends. Each window's view draws only through its own glass. 'day' photos
show at sunrise, afternoon and sunset, 'night' ones at blue hour and night; with Live, by the real sun. A change
crossfades in 900 ms (at once with reduced motion). No photos: the window looks as before. Still 0 frames when
nothing moves.

## v1.13 (2026-12-16) — your building

Spec: `docs/BUILDING.md`. Layout (§5), added: an optional `building`, set in Settings → My building.

```ts
type HomeLayout = { /* …as §5… */ building?: Building };

type Building = {
  footprint: [number, number][];   // plan metres, the building's outline, 3..500 points, each -1000..1000
  holes?: [number, number][][];    // courtyards, at most 20, each 3..500 points
  levels: number;                  // whole floors above the ground, integer 1..200
  levelHeight: number;             // metres per floor, 2..10
  floor: number;                   // the floor the home is on, integer, 0 = ground floor, below `levels`
  roof: 'flat' | 'pitched';
  roofHeight?: number;             // pitched only: metres from the eaves to the top, 0.5..30 (default 3)
  origin: [number, number];        // the plan point where site.lat/lon is: the ground photo is pinned here
  osmId?: string;                  // 'way/<id>' or 'relation/<id>', where the outline came from
};
```

The API refuses (400) a building outside these ranges, a `floor` not below `levels` and a `roofHeight` on a flat
roof. Any other key in `building` is dropped, never stored (an address or a name from the map must not ride along).
The app drops a `building` it reads back that is not one.

Rules: turning `site.northDeg` by an angle turns `footprint`, `holes` and `origin` by the same angle about the
middle of the rooms; moving `site.lat`/`lon` moves `origin` by the same distance on the plan
(`web/src/lib/building.ts`). The outline and photo come from OpenStreetMap (Overpass) and Esri World Imagery,
asked by the browser directly; no HTTP route changes.

Engine (§6), added:

```ts
createHouse(el, { /* …as §6… */ startView?: 'building' | 'home' }); // with a building: where it opens (default 'building')
house.setGround(photo: GroundPhoto | readonly GroundPhoto[] | null): void; // the photo from above, placed by layout.building.origin and site.northDeg (v1.19: layers, widest first)
type GroundPhoto = { image: HTMLCanvasElement; west: number; east: number; south: number; north: number }; // metres from site
house.goInside(roomId?: string): void;             // the fly-in (2 s, two stages); into one room when given
house.showBuilding(): void;                        // the fly-out, back to the whole building
readonly view: 'building' | 'home';                // 'home' whenever there is no building
house.on('view', ({ view }) => {});                // at the start of each flight, and when a building comes or goes
```

Rules: a tap on the home's floor in the building view is `goInside()`; nothing else in that view is picked.
`focusRoom(id)` in the building view goes inside to that room; `focusRoom(null)` there does nothing.
`setEditMode(true)` goes inside at once. `walk()` is false in the building view. The `anchors` event adds
`building:home` (the top of the home's floor) while the building view shows.

## v1.14 (2026-12-16) — more photos per room, read in passes

Spec: `docs/ROOM-PHOTOS.md` ("Limits and cost guards", "Reads in passes") and `docs/LAYOUT-IMPORT.md` ("Which
model reads the photos"). No type or shape change (`shared/contract.ts` and `api/src/home_api/models.py` are
unchanged); only limit values the API already reports:

| Where | Was | Now |
|---|---|---|
| Kept photos per room (`RoomPhotos.limits.photosPerRoom`, `GET /api/import` `limits.photosPerRoom`, `429 room_photo_limit`) | 60 | 150 |
| Photos in one room read (`limits.photosPerRoomRead`, `RoomPhotos.limits.photosPerRead`, `photoIds` and `slotIds`) | 1..60 | 1..150 |
| Photos in one keep call (`PUT`/`POST /api/import/rooms/{roomId}/photos`) | 1..60 | 1..150 |
| Photos the phone may send of one room (`POST /api/snap/session` `limits.maxPhotosPerRoom`) | 60 | 150 |
| Photos per scan (`limits.photosPerScan`, `429 photo_limit`) | 400 | 1000 |
| `roomReadCostHint` | "About $1–2 a room read" | "About $1–5 a room read" |

A room read of more than 100 photos (Claude's most images in one request) is read in passes inside the one job;
the `Job` it returns, its `usage` (added up over the passes) and its result are as before. It takes one daily AI
read. `lastRead.photosRead` is the number of photos the answer has seen, which can be fewer than were sent when a
later pass failed (the room photos page then says how many it looked at). A job is now called lost (`worker_timeout`) after 960 s, as the worker runs up to 900 s.

## v1.15 (2026-12-17) — the mouse locked to the view while walking

Spec: `docs/WALK.md` ("Moving", "Words", "Fix a wall from inside") and `docs/SOUNDS-AND-CURSOR.md` (the owner's
exception to the one-arrow rule). No data or HTTP change (`shared/contract.ts` and `api/src/home_api/models.py` are
unchanged). Engine (§6), added:

```ts
house.on('walkmouse', ({ locked: boolean, supported: boolean, asking: boolean }) => {});
// while walking on a computer: locked = the mouse is locked to the view; supported = false once the browser refused a
// lock it never granted (the v1.11 hover look and edge bands then stay for the session); asking = a lock was asked
// for and has not come yet
readonly walkMouse: { locked: boolean; supported: boolean; asking: boolean };  // as the last `walkmouse` said
house.walk(roomId: string, at?: { clientX: number; clientY: number }, by?: string): boolean;
// by: the pointerType of the click or tap that walked in ('mouse', 'touch', 'pen'; '' or left out for a key)
```

Rules (changing v1.11's "there is never a pointer lock"): on a computer (not a coarse pointer), `walk()` called in a
mouse click or a key (`by` is `'mouse'`, `''` or left out; a finger or a pen never locks) locks the mouse to the canvas (Pointer Lock). While locked every `pointermove` turns the view by
its `movementX`/`movementY` at a drag's rate (a single move over 400 px is dropped), the edge bands do nothing, and a
click acts on what is under the centre dot: a lamp is a `select`, a wall a `wall`, window glass a `select` of the
window. A `wall` or window `select` from a click lets go of the lock. While the mouse is free in a browser that
locks, moving it turns nothing and a click on the view only locks it again (no `select`, no `wall`). Esc with the
mouse locked only frees it; Esc with it free leaves the walk (an Esc within 200 ms of any release of the lock while
walking is ignored). Only the left button clicks while locked, and only mouse events turn the view or click under the
dot. The lock is given up for the session (`supported` false) only when the browser has no Pointer Lock, the request
throws, or a request made in a known click or key is refused or not answered within 1.5 s, before any lock was granted
this session; other refusals leave the mouse free and the next click asks again. `leaveWalk()` and `dispose()` let go
of the lock. Touch and pen are unchanged.

## v1.16 (2026-12-17) — people: more than one home

Spec: `docs/PEOPLE.md`. The owner adds people; there is no self sign-up.

**Whose home.** Every stored thing belongs to a home. An account in the Cognito group `owner` or `household` uses the
first home (everything stored before v1.16, unmoved). Every other account has its own home, keyed by its `sub`:
its own layout, scenes, Hue link, daylight settings, import scans, photos and floor-plan underlay. No route takes a
home from the request, so another home's ids answer as ids that do not exist (404, or nothing to delete). This
changes §7's "one home" and the storage keys of v1.3 and later for new homes only.

**Types** (`shared/contract.ts`, mirrored in `models.py`): `MeResponse.user.owner`, `Person`, `PeopleResponse`,
`PersonResponse`.

**HTTP API (§7), added.** All need a signed-in account in the group `owner`; anyone else gets 403 `not_owner`.

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/api/users` | – | `{ people: Person[] }`, owner first, then by name |
| POST | `/api/users` | `{ name, email }` | 201 `{ person }`; Cognito emails the invite |
| PUT | `/api/users/{id}` | `{ name?, email? }` | `{ person }`; a new email for an invited person sends a new invite |
| POST | `/api/users/{id}/invite` | – | `{ person }`; a new temporary password by email |
| PUT | `/api/users/{id}/active` | `{ active }` | `{ person }`; off takes effect on their next request |
| DELETE | `/api/users/{id}` | – | `{ ok: true }`; their home, photos and Hue link go too |

`name`: 1 to 60 characters, no `<`, `>` or control characters. `email` is kept in lower case, at most 128 characters.

New error codes: `not_owner` (403), `owner_protected` (403: the owner can't be turned off, deleted or given a new
email), `account_off` (401, on **any** signed-in route: this account was turned off or deleted), `no_person` (404),
`email_taken` (409), `already_active` (409), `person_off` (409), `email_limit` and `too_busy` (429),
`email_not_sent` and `accounts_unavailable` (502).

**Hue linking.** For an account with its own home, `GET /api/hue/authorize` also sets the cookie `lumen_hue`, and
the callback finishes only in the browser that carries it (otherwise `?hue=error&reason=invalid_state`). This stops
one person sending another a sign-in link that would put the other's bridge into the sender's home.

**Email.** A Cognito custom-message trigger writes the invite and the forgotten-password email. The invite links to
`<app>/?invite=1#email=<address>`; the password is never in a link.

## v1.17 (2026-12-18) — anyone can sign up; the price of Lumen is the owner's emails

Spec: `docs/SIGNUP.md`. Replaces v1.16's "there is no self sign-up". Lumen is free; in return the person agrees to
get emails from the owner (news and offers) and ticks a box to say so. Leaving the list ends access. No email is
sent by Lumen for this yet: only the list and the consent record exist.

**Sign-up** is Cognito's own `SignUp` (name, email, password) and `ConfirmSignUp` (the 6-digit code from the email),
called by the web app, with `allow_admin_create_user_only` off. The account is unusable until the email is verified.
The owner's Add a person still works.

**Consent record.** One per account, kept outside the home (it survives nothing but the account: deleting the
account deletes it). The source of truth for "may Lumen be used": `subscribed`, `at` (ISO time), `version` (the
wording the person saw, `api/src/home_api/consent.py`), `how`, and an `events` history (up to 20) as proof.
`how`: `signup` (the tick when making the account), `retick` (the tick on the gate screen), `stop` (Settings → Stop
emails), `link` (the unsubscribe link in an email), `owner` (reserved).

**The gate.** An account with no record, or `subscribed: false`, gets **403 `consent_required`** on every route that
touches a home. `GET /api/me`, `/api/consent`, `DELETE /api/account` and `/api/unsubscribe` stay open. The groups
`owner` and `household` are exempt. Stopping the emails also stops the daylight worker for that account; ticking
again starts it as it was, and turning the person off and on leaves it stopped until then. The phone camera routes
(`/api/snap/*`, no sign-in) answer the same **403 `consent_required`** when the pairing code belongs to such an
account's home. The web app shows its gate screen while `GET /api/me` says `consent.subscribed: false`,
and sends `PUT /api/consent` with `how: "retick"`; a 409 `consent_version` there asks for a reload.

**Types**: `MeResponse.consent`, `Consent`, `Person.consent`, `PeopleResponse.subscribers`.

| Method | Path | Auth | Body | Response |
|---|---|---|---|---|
| GET | `/api/consent` | signed in | – | `{ consent: Consent, current: { version, wording } }` |
| PUT | `/api/consent` | signed in | `{ subscribed, version, how }` | `{ consent }`; ticking needs the current `version` (else 409 `consent_version`) |
| DELETE | `/api/account` | signed in, not owner/household | – | `{ ok: true }`; home, photos, Hue link, consent and the account go |
| POST | `/api/unsubscribe` | none (signed token) | `{ token }` or `?token=` | `{ ok: true }`; one click, `List-Unsubscribe-Post` ready |
| GET | `/api/users/subscribers.csv` | owner | – | `text/csv`: name, email, subscribed since, wording version; subscribed people only |

`GET /api/users` also returns each person's `consent` and the number of `subscribers`.

The unsubscribe token is `v1.<sub>.<hmac>`: HMAC-SHA256 over the `sub` with a random key kept in the table, no expiry
(an old email must still work). A wrong token is 400 `bad_token`. The web page `/unsubscribe#t=<token>` asks for one
tap and then sends the POST.

**Limits for strangers.** Each account other than the owner's home may start at most 5 AI reads a UTC day on top of
the global budget: 429 `user_daily_limit`. Hue's own back-off is unchanged.

New error codes: `consent_required` (403), `consent_version` (409), `bad_token` (400), `user_daily_limit` (429).

**Email.** The custom-message trigger also writes the sign-up code email (`CustomMessage_SignUp`,
`CustomMessage_ResendCode`) in Lumen's words.

## v1.18 (2026-12-18) — the home tour

Spec: `docs/TOUR.md` ("Engine API (CONTRACT v1.18)", "Performance"). No data or HTTP change (`shared/contract.ts` and
`api/src/home_api/models.py` are unchanged). Engine (§6), added; the shot types and times are in `web/src/lib/tour-shots.ts`:

```ts
type TourShot =
  | { kind: 'plan' }                          // straight above, walls at 2 cm, all blueprint, lamps not drawn
  | { kind: 'rise' }                          // walls grow from 2 cm and the camera tilts to the 3/4 view (2.4 s)
  | { kind: 'room'; roomId: string }          // fly to the room (2.0 s), then its parts fill in (0.8 s)
  | { kind: 'whole' };                        // fly out (2.4 s), the rest fills in (0.8 s), the ring shows
house.tour.start(insets: { top: number; right: number; bottom: number; left: number; planLeft?: number }): void;
// CSS px the HUD and card cover; planLeft (optional): a smaller left inset for the plan shot only
house.tour.setMask(rects: { x: number; y: number; w: number; h: number }[] | null): void;
// the boxes (CSS px from the canvas's top left, at most 6) the blueprint fades from on a room shot; null: the insets
house.tour.show(shot: TourShot, opts?: { instant?: boolean }): void;
house.tour.end(): void;                       // back to the camera, view and look from before start()
readonly house.tour.running: boolean;
readonly house.tour.shot: TourShot | null;
house.tour.viewOf(shot): { pos, target } | null;  // where a shot's camera lands, for the canvas and insets now
house.on('tour', ({ shot, phase: 'moving' | 'filling' | 'still', progress }) => {});
// every frame of a move or a fill, once when still; progress 0..1, eased while moving, linear while filling, 1 when still
house.on('anchors', …)  // while the tour runs, also 'tour:nw' | 'tour:ne' | 'tour:se' | 'tour:sw': the corners of the
                        // home's box on the plan (lib/tour.ts homeBox) at floor level, for the dimension lines;
                        // an anchor that does not project to a finite point is { x: 0, y: 0, visible: false }
```

Rules: while the tour runs the orbit controls are off and taps on the canvas do nothing, the building is hidden,
`walk()` returns false, `setEditMode` and `focusRoom` (and `resetView`) only record what to do when it ends,
`goInside` and `showBuilding` do nothing, and the canvas is cleared to opaque `--bg` navy. start() leaves a walk and
a drag, builds the edge lines and builds every shader the tour uses (one drawn pixel per look, then a GPU fence); start() again only takes new
insets. The projection's middle moves to the middle of the free space (`setViewOffset`). A room's parts are its floor,
its furniture and lamps (`roomId`) and its walls (`roomWalls`, lib/tour.ts); parts real before a shot and not after
go back to blueprint in the first 0.5 s of the move. Blueprint parts swap their meshes' material only; no light is
ever hidden or added. One shadow pass when a shot is still, none while moving. Reduce motion, or `instant`, makes a
shot one frame and one 'still' event. The engine draws 0 frames once a shot is still. Home also gets the ground grid
(1 m cells, 5 m major lines, fading out 12 m from the home), hidden in the building view and while walking:
`createHouse(el, { …, grid?: boolean })`, default `true`; `false` leaves it off on Home (the tour still draws it).
Tests read `house.groundGrid: { shown, opacity }`. The whole building stands on a navy plate (`--bg-raised`, unlit,
its rim fading out) with a faint 5 m grid round it (25 m major lines, out to 45 m); neither writes depth.

## v1.19 (2026-12-18) — locked things and groups on the Plan

Spec: `docs/LAYOUT-EDITOR.md` ("Layers, lock and groups"). HomeLayout (§5) gains two optional fields; no HTTP change.

```ts
// LayoutRoom, Wall, Furniture, Fixture:
locked?: boolean;   // true: picked, but not moved, resized, turned or deleted until unlocked; absent = false
// Furniture, Fixture:
group?: string;     // 1..64 chars; things with the same group are picked and moved together; absent = none
```

Old layouts read as before (nothing locked, no groups). The API keeps both fields as given (`_In`, `extra="allow"`,
and `models.py` names them). A group of one is the same as none. The layer view (which kinds are shown, hidden or
locked on the Plan) is a choice on this device (`lumen.plan.layers`), not part of the layout.

## v1.20 (2026-12-23) — the building outside, sharper

No stored data and no HTTP route changes. Engine (§6): `house.setGround` also takes several photos, laid as layers
(the widest under, the sharpest over, each fading at its edge). The fly-in keeps the camera over the walls, hides the
lamp and room anchors while the building still stands round the home, and builds its shaders and first frame
before it starts. The browser also asks Esri's `World_Imagery/MapServer/identify` (same host as the tiles, 4
decimals, no credentials) how sharp its photo is there; the site's `connect-src` allows it (docs/BUILDING.md).

## v1.21 (2026-12-23) — walk seen from behind

Spec: `docs/WALK.md` ("Seen from behind", "The figure"). No data or HTTP change (`shared/contract.ts` and
`api/src/home_api/models.py` are unchanged): whose eyes you walk with is a choice on this device
(`lumen.walkCamera`), which the app reads and stores; the engine only takes it and says when it changed. Engine (§6),
added:

```ts
type WalkCamera = 'third' | 'first';                         // a camera behind you, or your own eyes
createHouse(el, { /* …as before… */ walkCamera?: WalkCamera });  // how you walk at first (default 'third')
house.setWalkCamera(camera: WalkCamera): void;               // at any time; while walking the camera moves there
readonly walkCamera: WalkCamera;
house.on('walkcamera', ({ camera: WalkCamera }) => {});      // it changed: the V key, or setWalkCamera
readonly walkFigure: WalkFigure | null;                      // tests: you and the camera now (engine/walk-rig.ts); null when not walking
```

Rules (what v1.10, v1.12 and v1.15 say about walking stays, with these changes):

- `walkSpot` is where *you* stand, not where the camera is, and `yaw` and `pitch` are the way the camera looks. The room
  in `walk`, `wall` and `walkSpot` is yours too. With `'third'` you speed up, turn and stop as a person does, so `pos`
  still changes for a moment after the last key; with `'first'`, or Reduce Motion, you stop at once, as before.
- `aim`, `select` and `wall` (the dot, a tap, a click, Enter) reach the first thing ahead of you: your own figure and
  anything between the camera and you are passed over. `wall` is only for a wall's side that you are on.
- V changes it while walking, where the walking keys are read, not as a repeat and not with Cmd, Ctrl or Alt. What is under the
  dot stays there while the camera moves.
- The windows of the room the camera is in show their views too (`setWindowViews`).
- The figure is never in a pick, and is drawn only while walking with `'third'`. Still 0 frames when nothing moves.

## v1.22 (2026-12-23) — the place pack

Spec: `docs/PLACE.md`. What the real building and street around a home look like, as private data the app gets at run
time: one JSON and its pictures, kept per home. Types: `PlaceSpec`, `PlaceData`, `PlaceFile`, `Place`, `PlaceResponse`,
`PlaceUploads` and `PLACE_LIMITS` in `shared/contract.ts`; the Python mirror is `Place…` in `models.py` and `PLACE_…`
in `importer/limits.py`. Nothing else in the app needs a pack: without one everything looks as before.

```ts
type PlaceData = { v: 1; house?: PlaceSpec; street?: PlaceSpec; files: string[] };  // the JSON; at least one of the two
```

`house` and `street` are opaque to the API and the store. Their size, depth, texts and numbers are checked; what they
mean is checked by what draws them. `files` names the pack's pictures, and a spec points at a picture by that name.

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/api/place` | | `PlaceResponse`: `{ place: Place \| null, expiresAt }`, with 15-minute links to the JSON and each picture |
| POST | `/api/place/uploads` | `{ dataBytes, files: { name, bytes }[] }` | 201 `PlaceUploads`: an `id`, and one presigned PUT for the JSON (`application/json`) and for each picture (its own type), good for 30 minutes |
| PUT | `/api/place` | `{ id }` | `PlaceResponse`: the files sent under `id` are checked and become the home's one pack, in place of the old one. Asking again with the same `id` gives the same answer |
| DELETE | `/api/place` | | `{ deleted }`: how many files went |

Errors: 400 `place_data` (the JSON), `place_picture` (its name is in the message), `place_too_big`; 404 `no_place_upload`
(an unknown or day-old `id`); 409 `place_not_sent` (a file is missing or has another size), `place_busy` (another device
changed the pack meanwhile: ask again); 429 `place_daily_limit`; 500 `place_not_removed` (ask again); 403 `not_owner`.

Rules:

- **Only the home's owner**, reading included: `household` people, who share the first home, get 403 `not_owner` on all
  four routes. Everybody else owns their own home, and only that one.
- A pack changes as a whole. Its `id` changes with it, and a file's content never changes under one `id`.
- Deleting a person deletes their pack.

## v1.23 (2026-12-23) — walk like in a game

Spec: `docs/WALK.md` ("Walls open for the camera", "The figure", "Lamps", "Steps you hear", "The small map", "A game controller").
No data or HTTP change (`shared/contract.ts` and `api/src/home_api/models.py` are unchanged). What is chosen while walking is kept on this
device by the app (`lumen.walkWalls`, `lumen.walkMap`, `lumen.footsteps`). Engine (§6), added:

```ts
type WalkWalls = 'open' | 'solid';                           // what is in the way of the camera behind you opens for it, or stops it
createHouse(el, { /* …as before… */
  walkWalls?: WalkWalls;                                     // default 'solid' (as in v1.21); the app starts with 'open'
  walkPerson?: boolean });                                   // a person from his file walks (assets/person); default false: the figure built from code
house.setWalkWalls(walls: WalkWalls): void;                  // at any time
readonly walkWalls: WalkWalls;
house.on('aim', ({ fixtureId, near?: true }) => {});         // near: not under the dot, but beside you and within reach
house.on('step', ({ floor, run, left }) => {});              // a foot came down on this floor ('wood' | 'tile' | 'stone' | 'carpet')
house.walkInput({ forward, right, turn?, run?, look?: [yaw, pitch] });  // look: turning, rad/s, to the left and up
house.walkUse(): void;                                       // switches the lamp of the last `aim`, as Enter does
house.walkMeasure(): void;                                   // what a click on what is under the dot does, lamps left out
house.walkLevel(): void;                                     // look straight ahead
```

Rules (what v1.21 says stays, with these changes):

- `aim` names the lamp that Enter, E and `walkUse` switch: the one under the dot, else one beside you, else (a finger is the pointer) one
  very near the dot. One with a Hue light gets a line round it. E still turns you when there is none.
- What is open for the camera is never hit by the dot, a tap or a click. It still casts its shadow.
- The app switches the lamp on `select`, as before; the figure's hand follows by itself.
- `walkFigure` (tests) also says what is `open`, how much of the line is there (`outline`, 0..1), and whether the figure is the `person`.
- Still 0 frames when nothing moves.

## v1.24 (2026-12-23) — a real house

Spec: `docs/BUILDING.md` ("How it is drawn"). No data or HTTP change (`shared/contract.ts` and
`api/src/home_api/models.py` are unchanged). The building round the home can wear a HouseSpec: a file that says what the
house looks like (`web/src/lib/house-spec.ts`, version 1). Engine (§6), added:

```ts
createHouse(el, { /* …as before… */ house?: HouseSpec | null });  // what the building looks like (default null)
house.setHouse(spec: HouseSpec | null): void;                     // at any time; the building is drawn afresh
```

Rules:

- Without a spec (null), the house is worked out from `HomeLayout.building`. A spec without a building shows nothing: the
  building in the layout says whether there is one, and where.
- The caller checks a spec that came from outside first (`cleanHouse`); the engine builds what it is given. A spec that is
  not the picked building (30 % bigger or smaller, or 40 m away) is left out, and the house is worked out from the outline.
- `home.seen` (optional, a direction in the spec's own plan) says from which side the building view first looks at the house;
  without it, from the side the home is on.
- A real home's spec is private: it is fetched at run time and never committed.
- The pictures of the materials are fetched once the 3D view is there and go into the graphics card one a frame: they
  never hold the first view or a flight up. Still 0 frames when nothing moves.

## v1.25 (2026-12-23) — the street, the light and the photographs

Specs: `docs/STREET.md`, `docs/LIVE-SUN.md`, `docs/LOOK.md`. No data or HTTP change. Engine (§6), added:

```ts
house.setStreet(street: StreetSpec | null): void;      // the street round the building and out of the windows
house.setWeather(weather: StreetWeather): void;        // what lies on its ground, and which leaves its trees wear
readonly street: StreetHost['stats'];                  // `able`: this device draws streets at all; the rest is for tests
readonly light: { still; pictures; level; exposure; aside };  // tests: the still view and the tour's old look
readonly ui: UiHooks;                                  // for the interface round the home, below
readonly photos: Studio;                               // photographs of the home for the room and scene cards
```

What the interface asks of the engine (`web/src/engine/photo/ui-hooks.ts`; `docs/LOOK.md` "The home makes room"). All of it
moves the picture, never the scene; sizes are px on the canvas:

```ts
type Rect = { l: number; t: number; r: number; b: number };
type Move = { x: number; y: number; k: number };       // px to the right and down, and how big (1: as it was)
type UiHooks = {
  readonly heading: number;                            // Home's first camera angle round the upright axis, radians
  homeBox(): Rect | null;                              // where the home stands before any move; null while the tour or a walk has the camera
  roomBox(roomId: string): Rect | null;                // the same for a room, once the camera is where it is going
  move(m: Move | null): void;                          // moves and shrinks the picture; null: as it was. Off in the tour and while walking
  readonly moved: Move | null;
  sight(): Sight | null;                               // the way the camera sees now, the move included (lib/room-sight.ts)
  bar(px: number): void;                               // how far down the keys at the top reach: the home stands clear of them
  lamp(id: string | null): void;                       // the lamp whose panel is open: by day its light is drawn stronger. The lamp itself never changes
  plain(): THREE.PerspectiveCamera;                    // the camera without the move, for framing
};
house.settleOutside(ms?: number): number;              // the building view's opening settle; how long it takes (0: none, or Reduce Motion)
house.orbitForTests({ distance, polar, azimuth? });    // tests and judged pictures only
house.paceForTests(level: number): void;               // tests: the device counts as this fast (0: full speed)
```

Rules:

- The street is a StreetSpec (`web/src/lib/street-spec.ts`, version 1), checked with `readStreet` before it is given. It
  needs a building in the layout; without one nothing shows.
- Where the house and the street come from, best first: the owner's place pack (v1.22), the demo's own made-up ones, and
  for a street the map. The app checks both again before a pack is sent: one that can't be built is refused in plain
  words, and the pack from before stays.
- Home stands in its own house, cut open at the home's floor, with the street round it. Walking, the house stands whole,
  so its walls and yard show through the windows. The navy blueprint look is only in the tour.
- One sky lights the rooms, the house and the street. The street's lamps light all three; without a street there are eight
  round the block.
- Nothing waits for a street, a house or a photograph. 0 frames when nothing moves.

## v1.26 (2026-12-26) — the building's colour

Spec: `docs/BUILDING.md` "Saving your place". Added to `Building` (v1.13), optional:

```ts
type Building = { /* …as v1.13… */ colour?: string }; // the walls' colour as the owner said it, '#rrggbb', lower case
```

The API refuses (400) anything else. The app drops a colour it reads back that is not one, keeping the building. Without
a HouseSpec the house is drawn in this colour; a HouseSpec keeps its own. Without the field the house is drawn as before.
No HTTP route changes.

## v1.27 (2026-12-27) — find new lamps

Spec: `docs/HUE.md` "Finding new lamps". The bridge searches for bulbs and Lumen puts a found one in a Hue room. **NOT
VERIFIED over Hue's cloud**: nobody has yet added a real bulb this way. All three routes (§7) need sign-in.

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| POST | `/api/hue/search` | `{ code?: string }` | `{ ok: true }` the bridge starts looking |
| GET | `/api/hue/search` | | `LampSearch` = `{ active: boolean }` |
| PUT | `/api/hue/lights/{id}/room` | `{ roomId: string }` | `{ ok: true }` the lamp is in that Hue room |

- `code` is the six characters printed on a lamp: `0-9` and `A-F`. The API upper-cases it and reads a letter O as zero;
  anything else is 400 `invalid_request`. It is passed to the bridge as its `search_codes`.
  `search_allow_default_link_key` is never sent.
- `GET /api/hue/search` also marks the cached Hue lamps, devices and rooms as due (v1.6), so the next `GET /api/home`
  shows what arrived. The app finds the new lamps by comparing lamp ids with the ones it had when the button was pressed.
  It shows "Searching" for at least 10 s before it believes `active: false`, asks every 5 s and stops after 2 minutes.
- The room move reads the rooms afresh, takes the lamp's device out of any other room and appends it to the chosen
  room's full list. A room's list is replaced whole, so when the read fails nothing is changed.
- One move at a time in a home: while one runs, another is 409 `hue_room_busy` (a lock that runs out by itself after
  20 s). A move is not all-or-nothing: when Hue refuses or fails after the lamp has left its old room, it is in none.
- 409 `hue_search_unavailable`: the bridge has no search, or Hue answers 403, 404 or 405 to it. The lamp is added in the
  Hue app. 409 `hue_room_unavailable`: Hue answers 403, 404 or 405 to the room change. 404 `not_found`: no such lamp or
  room. 503 `hue_rate_limited` during a back-off, when Hue is not asked at all. 409 `hue_not_linked` and 502
  `hue_unavailable` as elsewhere.

## v1.28 (2026-12-27) — scan a lamp, and keep a table lamp on its table

### Scan a lamp

Spec: `docs/HUE.md` "Scan a lamp". A lamp's Hue QR code holds its Zigbee address and its install code. **NOT
VERIFIED over Hue's cloud**: nobody has yet given a real bridge an install code this way. Both routes (§7) need
sign-in. Types: `InstallCode`, `LampIdentity`.

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| POST | `/api/hue/identify` | `{ mac: string }` | `LampIdentity` = `{ lightId: string }` that lamp has the address, or `{ lightId: null }` none has |
| POST | `/api/hue/search` | `{ code?: string }` or `{ installCode?: InstallCode }` = `{ mac, code }` | `{ ok: true }` the bridge starts looking |

- `mac` is 8 bytes with colons, any case. `installCode.code` is 36 characters, `0-9` and `A-F`, any case (the v1.27
  `code` is still the 6 printed characters). Anything else, or `code` and `installCode` together, is 400
  `invalid_request`.
- The install code is a secret. It is passed to the bridge and nowhere else: never logged, stored, put in a URL or
  repeated in an error.
- `identify` only reads. A lamp in Lumen's own copy of the home is named without asking the bridge (2026-12-31); any
  other is asked for in two small reads. It also marks the cached Hue lamps, devices and rooms as due when it finds one (v1.6), so a
  lamp just added in the Hue app shows on the next `GET /api/home`.
- With `installCode` the API gives the bridge the code (`add_install_codes`) and then starts the search.
  `search_allow_default_link_key` is never sent. 409 `hue_code_refused`: the bridge has no search or does not offer
  `add_install_codes`, or Hue refuses the code or the search that goes with it. 503 `hue_rate_limited`, 409
  `hue_not_linked` and 502 `hue_unavailable` as elsewhere.

### On the table

Spec: `docs/LAYOUT-EDITOR.md` "On the table". Added to `Fixture` (§5), optional:

```ts
type Fixture = { /* …as before… */ standsOn?: string }; // table_lamp only: the id of the furniture it stands on
```

The API checks the id's shape only (as every layout id) and keeps what it gets. A link to a piece that is not there, to
one with no flat top, on another kind of lamp, or with the lamp beside the piece or off its top's height is not an
error: the app drops it, and such a table lamp stands on what is under it (else the floor). A table lamp saved without
`standsOn` at the height of the top under it is read as standing on that piece.
A linked lamp's `position` is still where it is drawn (its height the top of the piece), so a reader that does not know
the field draws it right. No HTTP route changes.

## v1.29 (2026-12-27) — everything the Hue app does, kept simple

Specs: `docs/HUE.md` (also what is not built and why, and the hardware checklist), `docs/SHORTCUTS.md`,
`docs/AUTOMATIONS.md`, `docs/MODES.md`, `docs/LOOK.md`. Types: `shared/contract.ts`, the v1.29 block. Ids like A13 are
rows of the feature list.

**Old clients keep working.** Every field added to a stored or sent shape is optional, no field or route changes its
meaning, and no old request becomes wrong. What Lumen keeps about order, hiding, folders and shortcuts is in a new
document (`HomePrefs`), so an old app that saves a mode or a layout cannot drop it. Readers ignore preset, effect,
mode and state names they do not know.

**NOT VERIFIED over Hue's cloud:** every POST and DELETE below, the firmware install, and every field marked
*unproven* in `docs/HUE.md`. Hue answering 403, 404 or 405 to one of these gives its one plain sentence (the table
under "Errors").

### Groups

A `GroupId` names a set of lamps: a Hue room id, a Hue zone id, a Lumen zone id (`z_<16 hex>`) or `'home'` (every
lamp). Hue rooms and zones have a `groupedLightId`; `'home'` has `HomeState.allGroupedLightId`; a Lumen zone has none
and is switched lamp by lamp.

### HomeState (§2), added

```ts
type HomeState = { /* …as before… */
  hueZones?: Room[];            // zones made in the Hue app; the same shape as a room (A18, A14, A16)
  allGroupedLightId?: string;   // the grouped_light of bridge_home: every lamp in one command (A6, A10)
  smartScenes?: SmartScene[];   // the Hue app's timed scenes (D19)
};
type Light = { /* …as before… */
  deviceId?: string;            // its Hue device (rename, delete, details)
  connectivity?: 'connected' | 'disconnected' | 'connectivity_issue' | 'unidirectional_incoming';  // B21
  gradient?: { points: XY[]; mode: GradientMode; modes: GradientMode[]; maxPoints: number };       // B9, B10
  effects?: string[];           // the effects this lamp offers (B13), 'no_effect' not listed; absent: none
  effect?: LightEffect | null;  // the one running
  effectColour?: boolean;       // its effects take `xy`, `mirek` and `speed` (`effects_v2`); absent: the name only (B14)
  timedEffects?: string[];      // 'sunrise' | 'sunset' (E2, E3)
  powerUp?: PowerUp;            // what it does when the power comes back (B19); absent: it can't be set
};
type GradientMode = 'interpolated_palette' | 'interpolated_palette_mirrored' | 'random_pixelated' | 'segmented_palette';
// shown as Linear, Mirrored, Scattered, Segmented; the colour count is the number of points (2..maxPoints, at most 5)
type LightEffect = { name: string; xy?: XY; mirek?: number; speed?: number };  // speed 0..1; strength is brightness
type PowerUp = {
  preset: 'safety' | 'powerfail' | 'last_on_state' | 'custom';
  on?: 'on' | 'off' | 'toggle' | 'previous'; brightness?: number; mirek?: number; xy?: XY;  // 'custom' only
};
type HueScene = { /* …id, name, roomId… */
  zoneId?: string | null;       // set when the scene belongs to a Hue zone (roomId is then null)
  dynamic?: boolean;            // it has a palette that can play (D13)
  speed?: number;               // 0..1
  autoDynamic?: boolean;        // it starts playing by itself
  status?: 'inactive' | 'static' | 'dynamic';
};
type SmartScene = { id: string; name: string; roomId: string | null; zoneId: string | null; active: boolean };
```

The demo and older backends leave all of these out. A missing field means the app offers nothing for it, or shows the
control greyed with the reason; it is never faked.

### Commands (§3), added

```ts
type LightCommand = { /* …target, on, brightness, mirek, xy, transitionMs… */
  gradient?: { points: XY[]; mode?: GradientMode };   // 2..5 points
  effect?: LightEffect;                               // name 'no_effect' stops it
  timedEffect?: { name: 'sunrise' | 'sunset' | 'no_effect'; durationMs?: number };  // 1000..3_600_000, needed unless no_effect
  alert?: 'breathe';                                  // one breath: identify a lamp (B18), the end of a timer (E4)
};
```

- A command needs at least one of `on, brightness, mirek, xy, gradient, effect, timedEffect, alert`.
- `gradient`, `effect` and `timedEffect` are for `target.type: 'light'` only; on a `grouped_light` they are 400
  `invalid_request`. A lamp that lacks the thing answers `ok: false`, `error: 'rejected'`.
- The backend sends `effect` as `effects_v2` when the lamp has it, else as `effects` (name only).
- There is one breath and no flashing: nothing Lumen sends repeats an alert.
- Confirmation: `gradient` = the same mode and every point within 0.01; `effect` = the same name. `timedEffect` and
  `alert` are not confirmed: they are done when accepted.

**Pacing (replaces §7's "10 per second, grouped_light counted the same").** Hue allows about one `grouped_light`
command a second.
- Backend: at least 100 ms between any two commands, and at least 1 s between two `grouped_light` commands of a batch.
  Where waiting that second would leave a command unsent inside the batch's 10 s (only an old app can ask for so many),
  it goes on the 100 ms gap.
- App: a batch holds at most one `grouped_light` command; the other lamps go one by one (every lamp alike: the
  `allGroupedLightId`). A held slider sends a group at most once a second, newest value wins, and **the value it was
  left at is always sent**; if that last one comes back `rate_limited` or `unavailable` it is sent once more.

**Undo (O4)** is the app's: it keeps what the lamps of the last change showed before it, in memory only, and sends that.

### Scenes (§4), added

```ts
type LightTarget = { /* …on, brightness, mirek, xy… */ gradient?: { points: XY[]; mode?: GradientMode }; effect?: LightEffect };
type AppScene = { /* …as before… */ groupId?: string };   // the zone or room it was made for (D16, D18)
```

- A scene for a zone names the zone's lamps in `lights`. `groupId` only says where it is listed.
- **Ready-made scenes (D8, D9)** ship with the app, in categories. A change to one is kept in
  `HomePrefs.readyScenes[id]`; Reset removes that entry. `PUT /api/scenes` still refuses `builtIn: true`.
- **Shared scene (D17):** the link `/scenes#share=<base64url of SharedScene>`. It carries colours, never an id, and the
  part after `#` is never sent to a server.
  `type SharedScene = { v: 1; name: string; swatch: string; targets: LightTarget[] }` (1..20).
- **From a photo (D11), shuffle (D10), placed by where lamps are (D21)** are worked out in the app and saved as
  ordinary modes. A photo never leaves the device.

### Lumen's own data: `HomePrefs`

One document per home, kept by the backend (the demo: on the device), saved like the layout: `version` is checked, a
stale save is 409 `version_conflict`, and the app reads again and makes its change on the newer one.

```ts
type RoomSection = 'scenes' | 'lamps' | 'switches' | 'automations';
type LumenZone = { id: string; name: string; archetype: RoomArchetype; lightIds: string[] };      // A18
type ShortcutAction =
  | { type: 'set'; groupId: string; on: boolean; brightness?: number; kelvin?: number; xy?: XY }  // O1, O2
  | { type: 'scene'; sceneId: string; groupId?: string }                                          // a mode or ready-made
  | { type: 'hueScene'; sceneId: string };
type Shortcut = { id: string; name: string; pinned: boolean; action: ShortcutAction };
type SceneFolder = { id: string; name: string; sceneIds: string[] };                              // D14
type ReadyScene = { swatch?: string; default?: LightTarget; rooms?: Record<string, LightTarget>; lights?: Record<string, LightTarget> };
type HomePrefs = {
  version: number;
  shortcuts: Shortcut[];                  // in the owner's order (O5); pinned ones are on Home
  groupOrder: string[];                   // rooms and zones (A8); those not listed follow in their own order
  hiddenGroups: string[];                 // A7
  allSwitchHidden: boolean;               // A6
  zones: LumenZone[];
  sectionOrder: RoomSection[];            // the room screen (A12); missing ones follow
  lightOrder: Record<string, string[]>;   // GroupId -> light ids (A20)
  sceneOrder: Record<string, string[]>;   // GroupId -> scene ids (A20, D15)
  sceneFolders: SceneFolder[];
  readyScenes: Record<string, ReadyScene>;
};
```

Limits (`PREFS_LIMITS`; more is 400 `prefs_too_large`, a wrong value 400 `invalid_request`): 50 shortcuts, 40 zones of 200 lamps,
40 folders of 200 scenes, 500 entries in an order list or record, names 1..40 characters. `kelvin` is a whole number
2000..6500, sent to the lamps as mirek `round(1 000 000 / kelvin)` kept inside each lamp's `mirekRange`; the tile and
the sheet show the number that was typed. Ids that are not there any more are skipped, not errors.

**Shortcuts and links.** `/go/<id>` (id: `^[A-Za-z0-9_-]{1,64}$`) is a page of the app for one shortcut (O3). Opened
from a Home Screen icon (display mode standalone) it runs at once, and again when the phone brings it back, and shows
Done and Undo; in a browser tab it shows one Turn on key (Turn off for a button that turns lamps off), so a preview or a
reload changes nothing. Two ids are always there: **`leaving`** ("I'm leaving",
every lamp off) and **`home`** ("I'm home", the ready-made Evening until the owner chooses another; a saved shortcut
with that id replaces the default). They stand in for location automations, which a web app cannot run.

**Kept on the device only:** recent colours (`lumen.recentColours`, at most 8, B5) and compact room cards
(`lumen.home.compact`, A5).

### Automations (E1 to E7, D19, D20)

Lumen's own, run by Lumen's worker with PUT. Those made in the Hue app are listed beside them, switched and deleted,
never edited.

```ts
type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
type TimeSpec =
  | { at: 'clock'; time: string }                              // 'HH:MM' in the automation's timeZone
  | { at: 'sunrise' | 'sunset'; offsetMin: number };           // -180..180, at the layout's site (E7)
type AutoTargets = { groupIds: string[]; lightIds: string[] }; // at least one of the two has an entry
type AutoLook =
  | { kind: 'state'; state: LightTarget }
  | { kind: 'lights'; name: string; sceneId?: string; lights: Record<string, LightTarget> }  // a scene as it was saved
  | { kind: 'hueScene'; sceneId: string };                     // recalled; targets are the scene's own
type DaySlot = { time: TimeSpec; look: AutoLook; fadeMin: number };
type AutomationBase = { id: string; name: string; enabled: boolean; timeZone: string; targets: AutoTargets };
type Automation = AutomationBase & (
  | { kind: 'wake'; time: TimeSpec; days: Weekday[]; fadeMin: number; brightness: number; mirek?: number; offAfterMin?: number }
  | { kind: 'sleep'; time: TimeSpec; days: Weekday[]; fadeMin: number; end: 'off' | 'nightlight' }
  | { kind: 'schedule'; time: TimeSpec; days: Weekday[]; look: AutoLook; fadeMin: number; end?: TimeSpec }
  | { kind: 'day'; days: Weekday[]; slots: DaySlot[] }         // natural light (D19) and all-day scenes (D20)
  | { kind: 'timer'; minutes: number; flash: boolean; look: AutoLook }
);
type AutomationState = {
  id: string; running: boolean;
  nextAt: string | null; endsAt: string | null; lastRunAt: string | null;  // ISO 8601 UTC
  lastError: string | null;                                    // one plain sentence
};
type BridgeAutomation = { id: string; name: string; enabled: boolean; status: string | null };
```

- Limits (`AUTOMATION_LIMITS`): 40 automations; names 1..40; `fadeMin` 1..60 (`schedule` and a slot: 0..60);
  `brightness` 1..100; `offAfterMin` 1..720; `minutes` 1..720; 2..10 slots; 50 groups and 200 lamps in `targets`.
  `timeZone` is an IANA name the app fills from the browser.
- `days: []` runs once and then switches itself off (`enabled: false`); a `day` automation names 1..7 days.
- A scene in a look is a copy of its settings, because the worker does not know the ready-made scenes. When the owner
  changes a mode, the app saves the automations that carry its `sceneId` again.
- A sun time needs the layout's `site`: saving without one is 409 `no_site`.
- **Running.** A `wake` or `sleep` uses the lamp's `sunrise`/`sunset` timed effect where it has one, else one step
  every five minutes, faded to over that time (a room that gets the same is one group command). A `day` automation never
  switches a lamp on or off: it sets the lamps that are on, and leaves one that somebody else changed until the next
  slot, or until it was off and on again (so the app offers no "Off" in its slots). A `timer` waits, then breathes once
  (`flash`, never again on a second try) and applies `look`. An event more than 10 minutes late is left out; one with
  `days: []` whose time was missed switches itself off, it does not run the next day.
- The worker ticks every minute. It asks Hue only when something is due or running (a `day` automation: at its steps,
  else at most every 5 minutes, all of a home's on the same tick; while the bridge does not answer, after 1, 5, 10, 20
  and then every 30 minutes), never during a back-off (v1.6), and at most 2000 times a home a UTC day, with 1000 more
  kept for switching off, a schedule's end and timers. Daylight (v1.7) behaves as before.
- **Saving again.** A `PUT` that changes only `name`, or the colours of a `lights` look with the same `sceneId`, keeps
  what is running. Any other change starts it afresh; lamps it switched on are still switched off by the new `end` or
  `offAfterMin` (at the next tick when that time has passed). A `sleep` saved while it dims goes on: the same lamps, from
  where they are, to the new `end` over the new `fadeMin` counted from when it began (at least a minute from now). One
  not started by `run` whose `time` is moved to within the next 12 hours waits for that time instead.
- **Lamps that do not answer.** A sunrise or sunset that a lamp did not take is tried once more at the next tick; the
  fade of the others goes on whatever it answers, and it is still part of the end. A `run` of a `schedule` or `day` that
  did not reach every lamp says so in `lastError`, and the next one sends the lamps not showing it yet first.
- **Play and stop (E5).** `run` does the first step itself, so the lamps answer at once: `wake`/`sleep` start the fade
  now, `schedule` applies its look, `day` the slot of this hour, `timer` starts counting. `stop` ends the fade, the
  sunrise or the countdown; it switches nothing off. A `timer` is started by `run` (the app saves it and runs it).

### Devices (B16 to B21, C3 to C6, F8, F10)

```ts
type DeviceCategory = 'light' | 'plug' | 'switch' | 'sensor' | 'bridge' | 'other';
type Device = {
  id: string; name: string; category: DeviceCategory; archetype: string;
  roomId: string | null; lightIds: string[];
  productName: string; modelId: string; manufacturer: string; firmware: string;
  zigbeeAddress?: string;                  // Hue gives no serial number: this address is what there is
  connectivity?: Light['connectivity'];
  battery?: { level: number | null; state: 'normal' | 'low' | 'critical' | null };
  motion?: { enabled: boolean; sensitivity: number | null; maxSensitivity: number | null };
  buttons?: number;
  update?: 'no_update' | 'update_pending' | 'ready_to_install' | 'installing' | 'unknown';
};
type DevicesResponse = { devices: Device[]; fetchedAt: string; stale: boolean };
```

Lumen never reads or shows whether a sensor sees motion (Hue's terms bar security functions).

### AI: describe a mood (D22)

Claude on Amazon Bedrock through the import worker, as for floor plans. It proposes; nothing is saved and no lamp
changes until the owner presses Try or Keep.

```ts
type MoodRequest = { text: string; groupId?: string; timeZone: string };  // text 1..300 characters
type MoodResult = { say: string; scene: AppScene | null; automation: Automation | null };  // at least one of the two
type MoodJob = {
  id: string;                               // m_<16 hex>
  status: 'queued' | 'running' | 'done' | 'failed';
  createdAt: string; text: string; groupId: string | null;
  result: MoodResult | null;
  error: { code: string; message: string } | null;
};
```

Sent to the model: the owner's words, the rooms' and lamps' names and what each lamp can do. Nothing else. The
backend drops anything in the answer that names no lamp of the request or that a lamp cannot do. A `scene` has
`builtIn: false` and an id `mood-…`. Jobs are kept one day. Daily limit (UTC): 20 for the first home, 5 for any other
home, 80 for the other homes together, so the first home's 20 are always there and 100 is the most in all (429
`mood_daily_limit`). A job is not counted when no model call can have been paid for: it failed before the call, or
the model was not switched on, was busy or could not be reached (`ai_not_connected`, `ai_busy`, `ai_unavailable`). One
that timed out, or whose answer was no use, is counted.

### HTTP API (§7), added

All need the Cognito token and pass the gate (v1.17). Calls that ask Hue answer 503 `hue_rate_limited` during a
back-off without asking, 409 `hue_not_linked`, 502 `hue_unavailable` and 404 `not_found` as elsewhere. Ids match
`^[A-Za-z0-9_-]{1,64}$` (else 400 `invalid_request`).

| Method | Path | Body | Response | Rows |
| --- | --- | --- | --- | --- |
| GET | `/api/prefs` | | `HomePrefs` (never 404: nothing saved is `version: 0` with empty lists) | |
| PUT | `/api/prefs` | `HomePrefs` | `HomePrefs` with `version + 1`; 409 `version_conflict`; 400 `prefs_too_large` | |
| GET | `/api/devices` | | `DevicesResponse`, from the shared cache (stale as `/api/home` is) | C5 |
| PUT | `/api/hue/devices/{id}` | `{ name?, archetype? }` (name 1..32) | `{ ok: true }`: renames a lamp, switch or sensor | B16, B17 |
| DELETE | `/api/hue/devices/{id}` | | `{ ok: true }`: the bridge forgets it (a reset) | C3, F8 |
| PUT | `/api/hue/devices/{id}/motion` | `{ enabled?, sensitivity? }` | `{ ok: true }` | F10 |
| POST | `/api/hue/devices/{id}/update` | | `{ ok: true }`: the install is asked for | C6 |
| PUT | `/api/hue/power-up` | `{ lightIds: string[], powerUp: PowerUp }` (1..50) | `{ results: CommandResult[] }`; 409 `hue_power_unavailable` when none took it | B19 |
| POST | `/api/hue/rooms` | `{ name, archetype, lightIds? }` (name 1..32) | 201 `{ id }`; `{ id, partial: true }` when the room was made but not all its lamps moved in | A13 |
| PUT | `/api/hue/rooms/{id}` | `{ name?, archetype?, lightIds? }` | `{ ok: true }`; `lightIds` is the room's whole list | A14, A15, A17 |
| DELETE | `/api/hue/rooms/{id}` | | `{ ok: true }` | A16 |
| PUT | `/api/hue/zones/{id}` | `{ name?, archetype?, lightIds? }` | `{ ok: true }` | A14, A15 |
| DELETE | `/api/hue/zones/{id}` | | `{ ok: true }` | A16 |
| GET | `/api/hue/scenes/{id}` | | `HueSceneDetail` = `HueScene` + `{ lights: Record<lightId, LightTarget>, palette: XY[] }` | B6, B7, D7 |
| PUT | `/api/hue/scenes/{id}` | `{ name?, speed?, autoDynamic?, lights? }` (`lights` replaces the list) | `{ ok: true }` | D7, D13 |
| DELETE | `/api/hue/scenes/{id}` | | `{ ok: true }` | D7 |
| PUT | `/api/hue/smart-scenes/{id}` | `{ on: boolean }` | `{ ok: true }` | D19 |
| PUT | `/api/hue/automations/{id}` | `{ enabled: boolean }` | `{ ok: true }` | E1 |
| DELETE | `/api/hue/automations/{id}` | | `{ ok: true }` | E1 |
| GET | `/api/automations` | | `{ automations: Automation[], states: AutomationState[], bridge: BridgeAutomation[] }`; Hue down or not linked: `bridge: []` | A11, E1 |
| PUT | `/api/automations/{id}` | `Automation` | `{ automation, state }`; 409 `too_many_automations`, 409 `no_site` | E2 to E4, E6, E7 |
| DELETE | `/api/automations/{id}` | | `{ ok: true }` | E1 |
| POST | `/api/automations/{id}/run` | | `{ state: AutomationState }` | E5 |
| POST | `/api/automations/{id}/stop` | | `{ state: AutomationState }` | E5 |
| POST | `/api/mood` | `MoodRequest` | 202 `{ job: MoodJob }`; 429 `mood_daily_limit`, 409 `ai_not_connected`, 503 `worker_unavailable` | D22 |
| GET | `/api/mood/{id}` | | `{ job: MoodJob }`; 404 `no_job` | D22 |

Changed, old bodies still right:

- `POST /api/hue/scenes/{id}/recall` takes an optional `{ action?: 'active' | 'dynamic_palette' | 'static', speed?,
  brightness?, transitionMs? }`: `dynamic_palette` plays, `active` stops playing (D13).
- `PUT /api/hue/lights/{id}/room`: `roomId` may be `null`, which takes the lamp out of its room (A17).
- `POST /api/hue/search` takes an optional `for: 'accessory'` (a switch, sensor or module, C4): the same search, and
  the sentences say so.

Room changes are one at a time in a home (409 `hue_room_busy`) and, as in v1.27, not all-or-nothing. When a write has
succeeded and a later one of the same change fails, the answer says so: `PUT /api/hue/rooms/{id}` is 409
`hue_room_partly`, and `POST /api/hue/rooms` still gives the new room's `id`, with `partial: true`, so saving again
changes that room instead of making a second one. The app reads the home again after a failed room write.

### Errors, added

| Status | Code | Sentence |
| --- | --- | --- |
| 409 | `hue_room_unavailable` | "Lumen couldn't change that room. Do it in the Hue app." (v1.27's sentence stays for moving a new lamp) |
| 409 | `hue_room_partly` | "Only part of this was saved. Check the room and press Save again." |
| 409 | `hue_zone_unavailable` | "Lumen couldn't change that group of lamps. Do it in the Hue app." |
| 409 | `hue_rename_unavailable` | "Lumen couldn't rename it. Rename it in the Hue app." |
| 409 | `hue_delete_unavailable` | "Lumen couldn't remove it. Remove it in the Hue app." |
| 409 | `hue_motion_unavailable` | "Lumen couldn't change that sensor. Do it in the Hue app." |
| 409 | `hue_update_unavailable` | "Lumen couldn't start the update. Start it in the Hue app." |
| 409 | `hue_power_unavailable` | "Lumen couldn't set what happens after a power cut. Set it in the Hue app." |
| 409 | `hue_scene_unavailable` | "Lumen couldn't change that scene. Change it in the Hue app." |
| 409 | `hue_automation_unavailable` | "Lumen couldn't change that. Change it in the Hue app." |
| 409 | `too_many_automations` | "Your Clock is full. Delete one first." |
| 400 | `prefs_too_large` | "That is more than Lumen can keep. Delete some buttons or groups of lamps." |
| 429 | `mood_daily_limit` | "That is all the ideas for today. More tomorrow." |

### Stored (backend)

Under `HOME#<home>`, all removed with the person (v1.16): `PREFS` (`doc`, `version`); `AUTOMATIONS` (`doc`,
`version`); `AUTOMATION#STATE` (the worker's memory, `lease`, the day's Hue calls); `MOODJOB#<id>` (`ttl` one day);
`MOODUSER#<day>`. Besides: `AUTOHOMES`/`INDEX` (the homes besides the first with an automation on; turned off with the
daylight worker when a person is turned off or stops the emails) and `MOODDAY#<day>` (`ttl`; counts the homes besides the first).

## v1.30 (2026-12-28) — shop fronts, signs and small things on the street

Specs: `docs/STREET.md` "Shop fronts and signs", `docs/BUILDING.md`. No HTTP or storage change: a place pack's `street`
and `house` are opaque to the API (`shared/contract.ts` and `api/src/home_api/models.py` are unchanged). `StreetSpec`
stays version 1: every new field is optional, and an older app leaves it out.

`web/src/lib/street-spec.ts`, added:

```ts
type StreetHouse = { /* …as before… */ fronts?: StreetFront[] };
type StreetThing = { /* …as before… */ row?: number; colors?: string[] };   // so many side by side, to the thing's right
type ThingKind = /* …as before… */ | 'litter' | 'container' | 'wheelie' | 'reader' | 'planter' | 'flowers' | 'sandpit' | 'swing' | 'pergola';

type StreetFront = {
  at: [number, number];                      // its middle, on the house's wall: [east, north] metres
  kind: 'shop' | 'gym' | 'window' | 'door' | 'garage' | 'gate';
  trade: 'clothes' | 'books' | 'flowers' | 'bread' | 'office' | 'grocery' | 'cafe' | 'salon' | 'gym' | 'empty';
  width: number; height: number; sill: number;   // the opening reaches from sill to sill + height over the pavement
  panes: number;                             // side by side; a garage: sections one above another
  transom: number | null;                    // a bar this far under the top
  frame: string; clad: string | null;        // colour round the opening; null: the wall's own
  leaf: 'glass' | 'wood' | 'steel' | 'slats'; leafColor: string;   // doors, garages, gates
  door: number | null;                       // entrance within a shop: 0 left .. 1 right
  film: { from: number; to: number; color: string; cover: number } | null;   // metres over the sill
  awning: { color: string; stripe: string | null; out: number; drop: number } | null;
  lit: number; warm: number;                 // light inside at night 0..1; kelvin
  access: { how: 'code' | 'tag' | 'both'; side: 'left' | 'right'; z: number; color: string } | null;
  signs: FrontSign[];
};
type FrontSign = {
  text: string;                              // may be '' only with an icon
  how: 'board' | 'letters' | 'box' | 'blade' | 'glass' | 'plate';
  font: 'sans' | 'bold' | 'condensed' | 'serif' | 'slab' | 'script';
  color: string; back: string | null;
  icon: 'none' | 'cross' | 'cup' | 'barbell' | 'scissors' | 'leaf' | 'book' | 'bag' | 'arrow';
  x: number;                                 // metres from the front's middle, to the right seen from outside
  z: number;                                 // the letters' foot, metres over the pavement
  size: number;                              // height of a capital, metres
  wide: number | null;                       // board width; null: fits the text
  glow: 'none' | 'face' | 'halo' | 'lamps';
};
```

Limits, as `readStreet` holds them. A number outside its limits is brought inside; what is cut or left out is counted
in `lost`. Colours are `#rrggbb`.

| Field | Limit | If missing or wrong |
| --- | --- | --- |
| fronts | 16 a house, 240 a street, nearest kept; a house's first 64 are looked at | |
| signs | 4 a front, 320 a street | |
| `at` | within 1.5 m of the outline or a courtyard wall | front left out |
| `kind` | the words above | front left out |
| `width` / `height` / `sill` | 0.7..24 / 1.8..6 (window: 0.5..6) / 0..1.6 | shop, gym 4 / 2.9 / 0.4; window 1.3 / 1.5 / 1; door 1.2 / 2.4 / 0; garage 2.6 / 2.3 / 0; gate 3 / 2.8 / 0 |
| `trade` | the words above | gym: `gym`, others: `empty` |
| `panes` / `transom` | 1..12 / 0.2..1.5 | width / 1.8 rounded (garage: 4) / null |
| `film` | 0..4 m, `from` < `to`, `cover` 0..1 (0.8) | null |
| `awning` | `out` 0.4..2.5 (1.2), `drop` 0.1..1.2 (0.4) | null |
| `lit` / `warm` | 0..1 / 2200..6500 | shop, gym 0.8, others 0.3 / 3000 |
| `access` | `z` 0.9..1.6 (1.25), `side` (`right`) | `how` unknown: null |
| sign `x` / `z` / `size` / `wide` | -12..12 / 0.3..12 / 0.04..1.2 / 0.2..24 | 0 / 0.1 m over the opening / 0.32 / null |
| sign `how` / `font` / `icon` / `glow` | the words above | `board` / `sans` / `none` / `none` |
| `row` / `colors` | 1..8 / 8 | 1 / the kind's own colour |

A thing counts as `row` pieces toward the 1200.

- **On the wall:** `at` is put on the nearest wall (`wallAt`). A front wider than its wall less 20 cm is made narrower,
  then slid to lie on it; one whose wall has no room for 0.7 m is left out. Of two that overlap by more than 15 cm the
  first stays.
- **Height:** an opening ends at least 20 cm under `windows.ground` and under `eaves`. Signs may hang higher. Both are
  over the pavement: where that stands high on a slope, what is drawn still ends by 60 cm over `windows.ground` and
  under `eaves` (the sill goes down first, then the height; a front with less than its kind's least height left is not
  drawn). A `door` front stands on the pavement at its middle; a shop's or gym's entrance goes down to the pavement at
  its own place, and `access.z` is over that.
- **A wall with fronts owns its ground floor:** it draws no window, sill, awning or shop pattern of its own there, and no
  rain pipe where a front or its sign stands, so the data lists every ground-floor opening that should show, plain
  windows too.
- **Flat signs never overlap** on a wall: a later one moves over or under an earlier one, or is left out. Blades, which
  stand out from the wall, are not moved: the data keeps two of them apart.
- **Text:** control, format (direction marks too) and private-use characters are taken out, tabs and line breaks are a
  space, spaces are joined, and 28 letters stay. Nothing left and no icon: the sign goes. A text is only ever drawn to a
  canvas: never HTML, a link, a log line, a label or an error text. There is no field for a logo or a picture.
- **Privacy:** signs are for businesses: no resident's name, no door code, no phone number. There is no field for a code,
  and a keypad's keys show only what every keypad shows (v1.31). All of it stays in the place pack, behind sign-in (v1.22).

The home's own building is not in the street, so what is on it is in the HouseSpec (`web/src/lib/house-spec.ts`,
version 1). Added, optional, checked by `cleanHouse` like the rest of the file (what is wrong refuses the file):

```ts
type HouseFront = { /* …as before… */
  signs?: { text: string; x: number; z: number; size: number; board?: string; letters: string }[];   // x: middle; board, letters: material names
  access?: { how: 'code' | 'tag' | 'both'; x: number; z: number; body: string; keys: string }[];      // body, keys: material names
};
type HouseMaterial = { /* …as before… */ glow?: number };   // 0..1: how softly it is lit at night
```

At most 12 signs and 12 access units a body, texts cleaned as above, `size` 0.05..1. A sign's text needs at least one
character that can be drawn (A to Z, Å, Ä, Ö, digits, a few marks). A panel takes 0.2 by 0.32 m of its wall. With a
house file in use, the street around it lies at the file's own `ground`.

## v1.31 (2026-12-29) Walk outside

Spec: `docs/WALK.md` "Outside". No data or HTTP change. The keys of every code pad, on the street and on the home's own
house, now carry 1 to 9, a star, 0 and a hash (`lib/keypad.ts`); there is still no field for a code. Engine (§6), added:

```ts
house.walkOutside(by?: string): boolean;           // by: pointer type of the press, as walk(). False when it can't.
readonly outsideReady: boolean;                    // the Outside view is up, the street stands, and walkOutside() would work
house.leaveWalk(): void;                           // as before; outside it returns to the Outside view
readonly walkSpot: { pos: [number, number]; yaw: number; pitch: number; roomId: string | null; outside?: boolean } | null;
house.on('outside', ({ ready: boolean }) => {});   // sent when outsideReady changes
house.on('walk',    ({ on: boolean, roomId: string | null, outside?: boolean }) => {});
```

While outside: `view` stays `'building'`; there are no `aim` or `wall` events; the floor of a `step` is `'stone'`;
`walk()`, `goInside()` and `showBuilding()` do nothing. `pos` is in plan metres, as inside.

## v1.32 (2026-12-29) One yes to the street, on every device

The yes to asking OpenStreetMap for the street round the home (`docs/STREET.md` "From the map") was kept on each device.
It is now kept with the home, in the layout's `building` (§5, v1.13):

```ts
streetOk?: boolean;   // the owner's answer for this building (its osmId only)
```

- `true`: every device signed in to the home may ask the map by itself; no second question. `false`: the owner took it
  back; no device asks, none offers it on Home, and each forgets the street it kept. Absent: never said.
- It is set only by the owner: a press that said what is sent and to whom (**Show them** on Home, **Find the street**
  in Settings, saving the home's place). One other way: a device that was given its yes before this version writes `true`
  once, over the layout it has just read, only when that is saved on the server, is not the example plan and says nothing.
  A newer copy refuses it (`version_conflict`). It never writes over a `false`.
- It stays with the building: moving the pin, turning, a new colour or floor keep it; another `osmId` starts without it.
  It is not an undo step. In a merge of two devices it is merged apart from the rest of the building.
- HTTP: `PUT /api/layout` takes a boolean or nothing (`400 invalid_request` otherwise). An older server drops the field,
  and an older app leaves it out of what it saves; a device that saw the home keep the answer then offers it once more.
- A device's own yes counts only until the server was seen to keep an answer for that building. Before a device asks again by itself (ten minutes after a
  map that did not answer) it reads the layout again, and stops when it says no or the building or the place changed.

## v1.33 (2026-12-29) Automatic lamps

Spec: `docs/DAYLIGHT.md` "Automatic". "Lights follow the daylight" (v1.7) grows into **Automatic**: with `auto`, the
lamps that are on follow the day, up and down. `enabled` keeps its meaning (lamps come on when it gets dark). With
`auto` false everything is as in v1.7. No new route.

```ts
type DaylightSettings = {
  enabled: boolean; roomIds: string[] | null; brightness: number;
  auto?: boolean;              // default false; always present in answers
  timeZone?: string | null;    // IANA zone of the home, sent by the app; left out of answers while unset
};
type DaylightPut = DaylightSettings & {
  takeBack?: boolean;          // never stored or returned
  giveBack?: string;           // a light id: this one lamp follows again; never stored or returned
};
type DaylightAuto = {
  brightness: number | null;   // median target of following lamps (else a typical room's), whole %
  mirek: number | null;
  sky: SkyCondition | null;    // null: no usable weather
  following: number;           // lamps following now
};
type DaylightStatus = { /* v1.7 fields */ auto?: DaylightAuto | null };  // null when auto is off
```

- `GET /api/daylight` answers `DaylightResponse`; `PUT /api/daylight` takes `DaylightPut`. Without `auto` or
  `timeZone` the stored values stay. `takeBack` is a boolean, `giveBack` a string of 1..64 characters; unknown
  keys and bad values are 400 `invalid_request`.
- A PUT that turns `auto` on, or says `takeBack` while it is on, sets the lamps within the request (Hue is called);
  it answers 200 even when that fails, and the worker finishes it. A PUT with `giveBack` while `auto` is on does the
  same for that lamp; while a worker run holds the lamps it answers 409 `busy`. No other GET or PUT calls Hue.
- With `auto`: `handsOff` = the lamps set by hand; `phase` is `off` only when neither `enabled` nor `auto`;
  `level` is how dark it is this evening (0 while the sun is rising) and `following`/`done` follow it.
- With `auto` and `enabled`, a start that would fall outside 12:00..23:00 is not promised: `startsAt` is null and
  `phase` `too_light`.
- The worker never sends `on: false`; it turns lamps on only with `enabled`, at dusk, and never one the owner has
  switched off that day, also across turning `auto` on or off. At most 1500 Hue calls per
  home and UTC day with `auto` (400 without). A press takes a running effect off the lamps it sets
  (`effect: { name: 'no_effect' }`).

## v1.34 (2026-12-30) One lamp, several bulbs; Automatic for the lamps you pick

### HomeLayout (§5), added
- `Fixture.bulbs?: string[]`: the other Hue lights in the same lamp, beside `hueLightId`. 1..11 ids, each once, never the fixture's own `hueLightId`, only on a fixture that has one, and never an explicit `null`. A bulb may not be another fixture's `hueLightId` or bulb. Refused like any other bad layout.

### Daylight settings (v1.33), added
- `DaylightSettings.lightIds?: string[] | null` (at most 200): the lamps the owner picked. With a list, only these lamps follow the day (`auto`) and only these are turned on when it gets dark (`enabled`); `roomIds` does not count then. An empty list: no lamp. Null or absent: the lamps of `roomIds`, as before. Returned only when set. A `PUT /api/daylight` that leaves it out keeps the stored list; `null` clears it.
- The app turns neither switch on without a list: it asks for the lamps first. A home where one was on before keeps its rooms until the first tick writes the list.
- Every bulb of a lamp takes the daylight of that lamp's room.

## v1.35 (2026-12-31) My day; a lamp you turn off stays off

Spec: `docs/DAYLIGHT.md` "My day" and "Off means off". No new route.

### Daylight settings, added: `cycle`

```ts
type DayPart = 'morning' | 'day' | 'evening' | 'night';
type PartLight = { brightness: number; mirek: number };   // whole 1..100, whole 153..500
type DayCycle = {
  parts: Record<DayPart, PartLight>;                       // every lamp
  lamps?: Record<string, Partial<Record<DayPart, PartLight>>>;  // light id -> its own light for some parts; at most 200
  morningAt: string; nightAt: string;                      // 'HH:MM', local time in `timeZone`
  offAt?: string | null;                                   // 'HH:MM': picked lamps that are on go off. Null or absent: never
  sunDims: boolean;                                        // a room full of daylight gets less than its Day strength
};
type DaylightSettings = { /* v1.34 fields */ cycle?: DayCycle | null };
```

- With a cycle, `auto` takes brightness and white from it, not from `brightness` and the built-in curve. The sun and the
  weather decide when Day begins and ends; `morningAt` and `nightAt` are the owner's.
- From `morningAt` to `nightAt` at least 4 hours, from `nightAt` to `morningAt` at least 2 (round the clock); else 400.
- Returned only when set. A PUT that leaves it out keeps the stored one; `null` clears it.
- A PUT that changes `cycle` while `auto` is on sets the lamps that follow within the request, like a press, but leaves
  the lamps set by hand. A failure is still a 200.
- `offAt` works while `auto` is on. Each picked lamp that is on goes off once, within 5 minutes; one turned on again
  after that stays on. A time that had passed when it was set, or when `auto` was turned on, waits for the next day.

### Commands (§3), added: `follow`

- `LightCommand.follow?: boolean`, with `on: true`: a plain switch on. A lamp Automatic has comes on in the light for
  now, and `brightness` and `mirek` in the command are not used for it. For every other lamp `follow` changes nothing.
- `CommandResult.lights?: Record<string, { brightness?: number; mirek?: number }>`: what those lamps were given.
- Any command with `on: false` is the owner's: with `auto`, that lamp is not turned on again by Lumen at dusk until
  somebody has turned it on. So is a lamp the worker sees go off. Only a lamp `offAt` turned off, or one never seen on,
  comes on at dusk (`enabled`). With `auto` off, v1.7 is unchanged.
- The worker says `on` only when it turns a lamp on or off. A step for a lamp that is on carries brightness and white
  alone, so it cannot turn on a lamp switched off that very moment.
- This replaces v1.33's "The worker never sends `on: false`": it does, at `offAt` only.

## v1.36 (2026-12-31) Which lamps, in the Clock; lamps joined as one

### Automations (v1.29), added: `targets.offLightIds`

```ts
type AutoTargets = {
  groupIds: GroupId[]; lightIds: string[];
  offLightIds?: string[];   // at most 200: lamps that go off when it starts
};
```

- `groupIds` may hold several rooms and zones, and `lightIds` single lamps, as before. The app now asks for them.
- A lamp in `offLightIds` is never one the automation lights, also when its room is in `groupIds`: it is switched off when
  the automation starts (a `wake`: when it begins to get light; a `day`: at each of its times), if it is on. Nothing else
  of the automation reaches it: no fade, no end, no "Off after".
- `groupIds` and `lightIds` may both be empty only when `offLightIds` is not: then the automation only switches off.
- Absent or empty: nothing. Returned only when not empty. An id that is not there any more is left out when it runs.

### Lamps joined as one

- A joined lamp is a `Fixture` with `hueLightId` and `bulbs` (v1.34), at most 12 lights. Added: `Fixture.name?: string`, 1..60
  characters, the owner's own name for it; absent: the first light's name.
