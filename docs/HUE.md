# Philips Hue integration (Remote API, cloud)

> **Status (2026-12-12):** the live app runs against the owner's real Hue. The automated Hue tests were
> removed on 2026-12-12; Hue is tested by hand with the checklist at the end, and no test can reach the
> real Hue cloud.
>
> **CONTRACT.md v1.29** adds what the Hue app does beyond lamps and scenes. None of it has been tried on a real bridge:
> see the hardware checklist, items 16 to 33.

The backend talks to the owner's bridge through the **Hue Remote API**: OAuth2 against
`api.meethue.com`, then CLIP v2 proxied by the cloud. No local network access is needed, so the
Lambda can reach the bridge from AWS. Only the owner's own bridge and Philips account are used; the
bridge is paired with Philips' documented virtual link button, nothing is bypassed.

**Before linking:** the Philips Hue account used at **Settings → My lights → Connect my lights** must own a Home that
contains the bridge. Set the bridge up in the Philips Hue app, signed in with that account, first. The
Remote API only routes to bridges registered to the account; with none, the virtual link button or app
key step fails (`/settings?hue=error&reason=link_button_failed` or `app_key_failed`). Registering the
Remote API app and storing its credentials (Client ID, Client Secret, and the App ID, which is the app
name) is in `docs/DEPLOY.md` sections 4 and 5.

## Sources

`developers.meethue.com` is behind a login that was not used. The Philips pages were read from public
copies on GitHub (marked *copy*); these look faithful but could not be compared with the originals.

| Tag | Source | What it backs |
| --- | --- | --- |
| S1 | Philips "Remote Authentication and Controlling the Bridge" (OAuth2), *copy*: `github.com/Canellu/mote-desktop/blob/HEAD/docs/HUE/remote-authentication-oauth2-0.md` | authorize URL and params, token endpoint, HTTP Basic, form bodies, response fields, 7-day access token, refresh token "has no expiration time", code valid ~10 min / once |
| S2 | Philips "Remote API quick start guide", *copy*: same repo, `docs/HUE/remote-api-quick-start-guide.md` | `PUT /route/api/0/config {"linkbutton":true}`, `POST /route/api {"devicetype":…}` → `[{"success":{"username":…}}]`, `/route/clip/v2/resource/…` with `Authorization: Bearer` + `hue-application-key` |
| S3 | Philips "Cloud2Cloud getting started", *copy*: `github.com/sebascode/SpectraControl_App` (`docs/manual_hue/…`) | same link-button and app-key calls as S2 |
| S4 | openhue-api (community OpenAPI for CLIP v2): `github.com/openhue/openhue-api` `src/` | resource schemas: light, room, device, scene, zigbee_connectivity, bridge, grouped_light; `ApiResponse {errors, data}`; 40 room archetypes |
| S5 | Philips "CLIP API v2" and "Hue system performance", *copies*: `docs/HUE/hue-clip-api-v2.md`, `docs/HUE/hue-system-performance.md` | field names, `grouped_light` PUT accepts `dynamics.duration`, ~10 commands/s for lights and ≤1/s for groups on a bridge |
| S6 | Open-source clients: `peter-murray/node-hue-api` (`src/api/http/RemoteApi.ts`), `quentinsf/qhue` (`qhue_remote.py`), `michielpost/Q42.HueApi` (`RemoteAuthenticationClient.cs`), `qselle/hue-cli` (`internal/api/client.go`) | token response type (4 fields), the same two CLIP headers through the cloud |
| S7 | Philips "Remote Hue API error messages", *copy*: `docs/HUE/remote-hue-api-error-messages.md` | 429 "too many requests" (no numbers given), 401 for an expired access token, 400 `Invalid Refresh Token` |

All fetched 2026-12-10.

## Wire facts used by the code

| Call | Shape | Source | Code |
| --- | --- | --- | --- |
| Authorize | `GET https://api.meethue.com/v2/oauth2/authorize?client_id&response_type=code&state` (`appid`, `deviceid`, `devicename` optional, `appid` "might be removed") | S1 ✔ | `hue/oauth.py` |
| Token | `POST /v2/oauth2/token`, Basic `clientId:clientSecret`, form `grant_type=authorization_code&code=…` | S1 ✔ | `exchange_code` |
| Refresh | same endpoint, `grant_type=refresh_token&refresh_token=…`; returns a **new** refresh token | S1 ✔ | `refresh`, `hue/tokens.py` |
| Token reply | `{access_token, refresh_token, expires_in, token_type}`; `expires_in` 604799, once shown as a string | S1, S6 ✔ | parsed leniently |
| Link button | `PUT /route/api/0/config {"linkbutton":true}` with Bearer | S2, S3 ✔ | `press_link_button` |
| App key | `POST /route/api {"devicetype":"home-app#aws"}` → `[{"success":{"username":"…"}}]` | S2, S3 ✔ | `create_app_key` |
| CLIP v2 | `/route/clip/v2/resource/<type>[/<id>]`, `Authorization: Bearer`, `hue-application-key` | S2, S6 ✔ | `hue/client.py` |
| Envelope | `{errors: [...], data: [...]}` | S4 ✔ | |
| light | `owner.rid` (device), `metadata.name/archetype`, `on.on`, `dimming.brightness`, `color_temperature.mirek/mirek_valid/mirek_schema`, `color.xy` | S4, S5 ✔ | `hue/normalise.py` |
| room | `children` (rtype device), `services` (rtype grouped_light), `metadata.archetype` (40 values) | S4 ✔ | |
| zigbee_connectivity | `owner` (device), `status` ∈ connected, disconnected, connectivity_issue, unidirectional_incoming | S4 ✔ | |
| bridge | `bridge_id` (lower case); **no name**: the name is the owning device's `metadata.name` | S4 ✔ | |
| scene | `metadata.name`, `group.rid/rtype`, recall `PUT {"recall":{"action":"active"}}` | S4 ✔ | `hue/commands.py` |
| light / grouped_light PUT | `on`, `dimming`, `color_temperature`, `color.xy`, `dynamics.duration` (ms) | S4, S5 ✔ | `command_body` |
| Rate limit | 429 exists; no published numbers | S7 ✔ | |

**Added with v1.29.** From community copies (S4, and `aiohue/v2/models/` of
`github.com/home-assistant-libs/aiohue`, read 2026-12-27), none of them tried through the cloud from this app. Readers
ignore mode, effect, preset and state names they do not know.

| Call | Shape | Code |
| --- | --- | --- |
| Gradient | light `gradient`: `points_capable`, `mode`, `mode_values`; PUT `{"gradient":{"points":[{"color":{"xy":…}}],"mode":…}}` | `hue/commands.py` |
| Effects | `effects_v2.action.effect_values`, `.status.effect/parameters`; PUT `{"effects_v2":{"action":{"effect","parameters"}}}`; older lamps `effects.effect` | `effect_body` |
| Sunrise, sunset | `timed_effects.effect_values`; PUT `{"timed_effects":{"effect","duration"}}` (ms) | `command_body` |
| One breath | PUT `{"alert":{"action":"breathe"}}` | |
| After a power cut | light `powerup`; PUT `{"powerup":{"preset", "on", "dimming", "color"}}` | `power_up_body` |
| Zones, whole home | `zone.children` (rtype light); `bridge_home.services` (its `grouped_light`) | `hue/normalise.py` |
| Scene detail | `scene.actions[].target/action`, `palette`, `speed`, `auto_dynamic`, `status.active`; recall `action` `active`, `static` or `dynamic_palette`, `duration`, `dimming` | `hue/scene_changes.py` |
| Timed scenes | `smart_scene.state`; PUT `{"recall":{"action":"activate"}}` or `deactivate` | `routes/hue_scenes.py` |
| Hue automations | `behavior_instance`: `enabled`, `status`, `metadata.name`; PUT `{"enabled":…}`, DELETE | `hue/behaviours.py` |
| Devices | `device` (`product_data`, `services`), `zigbee_connectivity.mac_address`, `device_power.power_state` | `hue/devices.py` |
| Rename, icon, remove | PUT `device/{id}` `{"metadata":{"name","archetype"}}`, DELETE `device/{id}` | `routes/devices.py` |
| Motion sensor | `motion.enabled`, `.sensitivity.sensitivity/sensitivity_max`; PUT the same | `motion_body` |
| Firmware | `device_software_update.state`; PUT `{"install":{"install_state":"install"}}` | `INSTALL` |
| Rooms | POST `room` `{"type":"room","metadata":…,"children":[…devices]}`, PUT, DELETE | `hue/groups.py` |

## Assumptions not verified by any fetched source

1. The virtual link button stays "pressed" long enough for `POST /route/api`; on error `101` we retry twice, 1 s apart.
2. `/route/api` answers failures as HTTP 200 with `[{"error":{…}}]`, like the local v1 API.
3. Cloud CLIP PUT failures for a single light come back as 4xx or 207 with `errors`; anything non-empty is reported as `rejected`.
4. 10 commands/s through the cloud is safe. The only numbers are for the local bridge (S5).
5. An old access token may stop working once refreshed; we always use the newest and re-read the secret before refreshing (refresh tokens rotate, and two warm containers could race).
6. No `redirect_uri` is sent; Hue redirects to the callback URL registered with the app.
7. A 400 from the token endpoint on refresh means the refresh token is gone, so the link is cleared (`hue_not_linked`); 401 (bad client) and 5xx keep the tokens.
8. The cloud keeps working for the household after one bridge is linked; multiple bridges per account are not handled (the first `bridge` resource wins).
9. Room archetype mapping from Hue's 40 values onto the contract's 13 (e.g. `guest_room` → `bedroom`, `nursery` → `kids_bedroom`, unknown → `other`) is our choice.

## When connecting fails

The callback comes back to `/settings?hue=error&reason=…`. My lights shows, at the top and without scrolling: what
happened, one thing to try, and **Connect my lights**. The steps for doing it are folded under **Help me**.

| reason | What it says to try |
| --- | --- |
| `link_button_failed`, `app_key_failed` | "Lumen couldn’t find your Hue Bridge." Sign in to Philips with the same account as in the Hue app. |
| `access_denied` | Press the button again and say yes at Philips. |
| `invalid_state` | Start and finish in the same browser. |
| `token_exchange_failed`, `client_not_configured` | "This is a fault in Lumen, not in your lights." Tell the person who invited you. Never anything about the bridge. |
| anything else | Connecting didn’t finish; try again. |

## Finding new lamps

CONTRACT.md v1.27. **Settings → My lights → Find new lamps** asks the bridge to look, the way the Hue app's "Add
device" does, and asks which room each found lamp is in.

| Call | Shape | Code |
| --- | --- | --- |
| Find the search service | `GET /route/clip/v2/resource/zigbee_device_discovery` → `data[0].id`, `status` `ready` or `active` | `hue/lamps.py` |
| Start | `PUT …/zigbee_device_discovery/{id}` `{"action":{"action_type":"search"}}`, with a code also `"search_codes":["1A2B3C"]` inside `action` | `search_body` |
| Choose a room | `PUT …/room/{id}` `{"children":[…]}`: the whole list, with the lamp's **device**; a device is in one room | `room_changes` |
| Start with a QR's install code | `PUT …/zigbee_device_discovery/{id}` `{"add_install_codes":{"install_codes":[{"mac_address":"…","ic":"<36 hex>"}]}}`, then the search | `add_install_code` |
| Which lamp is at an address | `GET /route/clip/v2/resource`: `zigbee_connectivity` has `mac_address` and `owner` (device), the device's `services` has the light | `lamp_at` |

The code is the six characters (0-9, A-F) printed on a lamp; a typed letter O is read as 0.
`search_allow_default_link_key` is never sent: it lets a lamp join with the well-known Zigbee key. A room move
reads the rooms fresh just before writing, takes the lamp out of any other room first, and writes nothing if the
read is incomplete, because the PUT replaces the list. A home moves one lamp at a time (a lock in the table;
a second move meanwhile is `hue_room_busy`), so two presses, or two devices, never write over each other's list. The app looks every 5 s, does not believe the search is over
before 10 s, and stops after 2 minutes. A bridge with no search service, or a 403/404/405, is
`hue_search_unavailable`: the screen says to add the lamp in the Hue app.

A new lamp that Hue has in no room yet is still given a place on the plan when it appears
(docs/LAYOUT-EDITOR.md "Lamps that are not on the plan"). Choosing its room moves it to that room on the plan too.

**A scanned lamp** (CONTRACT.md v1.28). `POST /api/hue/identify` only reads, so it names a lamp Hue already has
(one added in the Hue app too) whatever the bridge does with install codes. A search given a QR's install code first
looks for `add_install_codes` on the search service. If the bridge refuses the code on its own, it is sent once more
with the search in the same `PUT`. No such field, or a refusal, is `hue_code_refused`: add the lamp in the Hue app,
then scan it again. The install code is the lamp's secret: it goes from the request to the bridge and is never
logged, stored or put in a URL or an error.

The shapes come from community copies, not from Philips' own pages: openhue-api
(`github.com/openhue/openhue-api` `src/zigbee_device_discovery/`), aiohue
(`github.com/home-assistant-libs/aiohue` `aiohue/v2/models/zigbee_device_discovery.py`) and huxel
(`github.com/janigowski/huxel` `packages/client/docs/clip-v2/`). Read 2026-12-27.

**Not proven, and no test covers it** (Hue tests stay removed):

1. That a search can be started through the cloud (`/route`) at all. No source shows one.
2. That `search_codes` works on a real bridge (openhue-api does not list it).
3. That the cloud accepts the room `PUT` from this app.
4. That the Remote API has no event stream, so the app has to poll; a found lamp may show up later than the search.
5. A lamp still paired with another bridge may not be found at all until it is reset or added by its code.
6. That a bridge takes a QR's install code (`add_install_codes`) through the cloud. Only a real bulb can tell.

**How the owner tries it.** Take a spare or reset Hue bulb, screw it in near the bridge and switch it on. Press
**Find new lamps** and wait. If it is found, choose its room and check in the Hue app that it is in that room and
that the room kept its other lamps. If the screen says it can't search, or nothing is found with or without the
code, add the bulb in the Hue app and note which message showed (CloudWatch has the status Hue answered with).

## Scan a lamp

**Scan a lamp** stands next to **Find new lamps** in My lights and under **Your lamps** in the Plan's Lamp tool. It
goes from the lamp's code to its place (`ui/ScanFlow.tsx`):

1. **The codes.** As many lamps as you like, one after another. Each code is looked up at once (`found` in
   `ui/ScanFlow.tsx`), and the answer is light in the frame, on the edge of the plate below it, and one plain sentence:
   - **Green, a tick, two blinks:** a new lamp. It lands in the tray, lit, and can be taken out again.
   - **Amber, "!":** "This lamp is already added." with its name, its room and **Show it on the plan** (or **Place it on
     the plan**). It is never added again. The same for a code scanned a moment ago: "You just scanned this one."
   - **Red, a cross:** not a lamp's code, or a Matter code.

   A bridge that takes longer than 0.9 s (`ASK_MS`) holds nobody up: the lamp goes in the tray, and its tile turns to
   "Already added" when the answer says so. Nothing is written to the bridge until **Add 2 lamps**.
2. **Adding.** The codes are given to the bridge one after another, then one search as in "Finding new lamps" finds them
   all. Lamps that did not turn up are counted. When the bridge refuses every code, or cannot search: "Add it in the Hue
   app, then scan it again. Lumen will know which one it is." There is no "Try again": it would be refused again. Lamps
   found together are placed one at a time: the sheet comes back for the next after each tap.
3. **What is it?** Big pictures: Ceiling, Hanging, Wall, Floor, Table, Strip, and the other types under **More**.
4. **Place it.** The Plan opens with that lamp and type picked: one tap places it, and the tool goes back to Select. A
   table lamp tapped on a table stands on it (docs/LAYOUT-EDITOR.md "On the table").
   The plan puts a lamp in the room that is tapped, whatever room its switches know it in. When the two differ, the
   sheet comes back ("A different room") and says it still goes on and off with the room picked, with **Tap again in
   the <room>** or **Leave it there**.

A Hue lamp is never placed twice. While the sheet is open, a lamp that turns up is not given a place by itself
(`store.holdNewLamps`). In the demo, **Try with a pretend lamp** walks the whole way with a made-up code.

`ui/ScanLamp.tsx` is the first step: it finds out which lamp is in the person's hand, and only reports it
(`onFound({mac, code})` or `onFound({serial})`); it calls no API.

A Hue lamp's square code reads `HUE:Z:<36 hex> M:<16 hex> D:<..> A:<4 digits>` (`lib/hue-qr.ts`). M is the lamp's
Zigbee address. Z is its install code, a secret: never logged, stored or put in a URL, and no real one is ever
committed. A Matter code (`MT:`) can't be used with a Hue Bridge. The 6 characters printed on a lamp are not in
the square code.

- On a phone the camera is on at once (the press on Scan a lamp was the press for it); a computer's waits for one. It
  asks for the back camera, stops when the sheet closes and when the page is hidden, and starts again on return. The
  address is not changed while it is on.
- **The frame.** Four round corners show where the code goes. The middle square of the picture is read, every 120 ms, and
  nothing is read while an answer shows. A code still held there is told once. After 7 seconds with nothing it says how to
  hold the phone. The phone's own light is a key in the corner where the camera has one. A photo is shown in the frame too.
- **A slow bridge.** A lamp Lumen already knows is named from its own copy, without asking the bridge. Any other is asked
  for in two small reads. The API ends every read of Hue within 10 s (`READ_BUDGET`), before the app and the function
  give up at 15, so a slow bridge gives the last known home and not an error. The app asks once more by itself, and only
  says the bridge did not answer when that is what the API said.
- "Take a photo" and typing the 6 characters are beside it. A refused or missing camera leaves both.
- The reader is `lib/qr-read.ts`: the browser's `BarcodeDetector`. Where there is none (iPhone, Safari, Firefox),
  the `qr` library reads it in a worker (`lib/qr-library.ts`), so the camera picture stays smooth. Nothing is
  downloaded from anywhere else.
- In the desktop app the camera is never asked for (macOS ends an app that has no words for it): it says to scan
  with a phone, and offers typing.

## One lamp, several bulbs

One lamp on the floor can hold two or more Hue bulbs, such as a floor lamp with two heads. Each bulb is its own Hue
light. The layout says they are one lamp: `Fixture.hueLightId` is the first bulb and `Fixture.bulbs` the others
(`shared/contract.ts`), at most 12 in all (`lib/bulbs.ts`). Nothing changes at Hue or on the bridge.

- **Putting them together.** The lamp's panel has "Bulbs in this lamp", which asks "Is another bulb in the same
  lamp?" and lists other lamps of the room. One press adds that bulb; it can be taken out again. Each is one undo step.
- **Changing it.** How bright, how warm and colour go to every bulb of the lamp, whichever bulb was pressed
  (`store.adjustLamp`). Each gets the nearest value it can do: a white bulb takes no colour. The panel says
  "2 bulbs in this lamp. They change together."
- **Joining lamps.** Several lamps, such as a rail of six spots, become one: "Join lamps" on a room's plate, beside "Pick
  several lamps", or "Join them into one lamp" there once two are ticked (`ui/lamp/JoinLamps.tsx`). Tick them (the eye
  blinks one), press "Join them", keep or change the name offered ("Ceiling spots"), Done. 2 to 12 lamps of one Hue room.
  It is one undo step (`store.joinLamps`, `lib/join-lamps.ts`). The name is `Fixture.name` (1 to 60 characters), shown
  wherever the lamp is, with "6 lamps in one". Only a lamp with two lights or more has one.
- **On the plan.** The first of them that is on the plan stays; the others' lamps go. With none on it, one is put in the
  room that shows their Hue room; without such a room the app says so and joins nothing. Ceiling lamps and spots can
  become a rail with a spot for each (at most 8 are drawn), along the line they stood in, or else along the room's longer
  side. A locked lamp is not moved and does not become a rail.
- **Apart again.** The panel's "Lamps in this one" has "Take apart" (`store.partLamps`) and "Take it out" for one. A rail
  comes apart into spots side by side where it was; others go back into their room.
- **Moving light.** The panel offers every moving light that any of its bulbs has, and a press reaches every bulb that
  has it, whichever bulb was pressed. "None" stops them all.
- **On and off.** If any of its bulbs is on, the press turns all of them off; else all come on (`store.toggleLamp`).
- Where a Hue room or zone has exactly these lights, one group command switches or dims them all at the same moment.
  Otherwise the commands go in one request and are paced like any others ("Being gentle"), so the lights follow one
  another, about 100 ms apart. Lumen makes no zone on the bridge for them.

## Being gentle

Commands go one at a time, at least 100 ms apart, and at least 1 s between two `grouped_light` commands: the bridge
takes about one group command a second (S5). Where waiting that second would leave a command of the batch unsent (only
an old app asks for so many groups), it goes on the 100 ms gap, so the value a slider was left at, which comes last, is
still sent. The pacing is inside one request only; the app holds a group to one command a second between requests.
There is one retry after 1 s on 429 or 503 (none when a 429's Retry-After asks for longer, and a POST only after a
429). A batch stops sending after 10 s (Lambda timeout 15 s); the rest fail with
`timeout`. `GET /api/home` does not ask Hue on every call (CONTRACT.md v1.6): Hue allows each app **50 000 cloud
calls per 24 hours** (`X-RateLimit-Limit: 50000;w=86400`), and on 2026-12-11 Lumen used them all up (windows
left open all day, 7 calls per refresh). Now the lights come from Hue at most every 6 s (sooner after a
command), the rest at most every 60 s, and whatever is due is read in ONE call (`GET /clip/v2/resource`),
through a cache every Lambda container shares (DynamoDB `HUE#…` items under `HOME#default`, code in
`api/src/home_api/hue/cache.py`). That is at most about 14 400 calls a day however many windows and phones
are open. After a 429 nobody asks Hue for the home until the back-off ends: Retry-After, or with the daily
allowance used up (`X-RateLimit-Remaining: 0`) `X-RateLimit-Reset`, else 30 s doubling to 5 min. Meanwhile
the app gets the last good snapshot marked `stale` and shows "Hue is busy. Lights may be a few seconds
behind."

Starting a search, looking in on it and moving a lamp mark the lights, groups, devices, rooms and connectivity as
due, so the next `GET /api/home` reads them again instead of waiting out the 60 s. The back-off still holds.

A change to a room, zone, scene, device or Hue automation marks everything as due (`changed` on `HUE#DIRTY`), so the
next read fetches it again, still in one call. What a motion sensor saw is taken out before anything is kept.

## The last press wins

`state/store.ts` sends two requests about the same lamp one after the other, in the order they were pressed; requests
about other lamps go side by side. A slider move still waiting is dropped when a newer press (off, a room, a scene)
decides about the same lamp. A lamp has 4 seconds to report a change, counted from the answer to its request, not
from the press. Every request has a time limit (`lib/timeout.ts`), so one that never answers can't hold up the rest.

## Colour points and effects

`Light` says what a lamp can do (`gradient`, `effects`, `timedEffects`, `powerUp`); a field that is not there means the
app offers nothing for it. `gradient`, `effect` and `timedEffect` go to one lamp, never a group. An effect goes as
`effects_v2` to a lamp that has it (with colour, white and speed; only such a lamp gets the Speed keys), else as
`effects` (the name only). There is one
breath and nothing Lumen sends repeats it.

## Writes to the bridge

A PUT is documented; a POST, a DELETE and the firmware install through the cloud are **not proven**. For those, and for
every write here, Hue saying no (403, 404, 405, another 4xx that is not 401 or 429, or errors with no data) is one plain
sentence that sends the owner to the Hue app (CONTRACT.md v1.29 "Errors, added"). Nothing is written during a back-off.

- **Rooms and zones** (`routes/hue_rooms.py`). Lists are read fresh just before writing and written whole. A device is
  in one room, so a moved lamp leaves its old room; switches and sensors placed in a room stay. A new room takes the
  lamps that are in no room with it, and the others move only after it exists, so a bridge that will not make rooms
  takes no lamp out of anything. One change at a time in a home (`hue_room_busy`); several PUTs are not all-or-nothing.
- **Zones** made in Lumen are Lumen's own (`HomePrefs.zones`), switched lamp by lamp; nothing is POSTed for them. Zones
  made in the Hue app can be renamed, changed and removed.
- **Devices** (`routes/devices.py`): the list comes from the shared cache. The bridge itself cannot be removed. Whether
  a sensor sees anything is never read, kept or shown (Hue's terms bar security functions).
- **Bridge scenes** (`routes/hue_scenes.py`): read, rename, speed, auto-play, replace what each lamp shows, remove.

## Lumen's own settings

`GET`/`PUT /api/prefs` (`HomePrefs`: shortcuts, order, hidden groups, Lumen's zones, scene folders, changed ready-made
scenes). One item `PREFS` under the home, saved only when `version` matches (`409 version_conflict`). Neither route
calls Hue.

## Automations on the server

Lumen's own automations are run by Lumen with PUT; nothing is made on the bridge (`api/src/home_api/automations/`). The
daylight Lambda runs **every minute**: it ticks the automations, then runs daylight for a home whose last daylight run
is 5 minutes old. With Automatic on (docs/DAYLIGHT.md), what an automation, a scene, a light mode or the Hue app
sets on a lamp counts as set by hand: Automatic leaves it until the lamp is off and on again, or 04:00.

- `time` means: **wake up**, when the lamps are fully on (the fade ends then); **sleep** and **schedule**, when it
  starts. A sun time is worked out for the layout's site (`409 no_site` without one). A time saved after it passed does
  not count; an event more than 10 minutes late is left out. No days: once, then it switches itself off.
- Wake up and sleep use a lamp's `sunrise` or `sunset` where it has one, else one step every five minutes, faded to
  over that time. A room, zone or home whose lamps all get the same is one group command. A plug is switched on once.
  A lamp switched off during the fade is left off. Sleep never switches a lamp on; it closes a minute early, while its
  lamps are still on to take a night light.
- The day's light never switches a lamp on or off. It looks at its steps and every 5 minutes; a lamp somebody else
  changed is left alone until the next step, or until it was off and on again.
- A timer counts to the minute (it may ring up to a minute late), breathes once and applies its look.
- Lamps chosen to go off (`offLightIds`, v1.36) are left out of everything above. They are switched off once, as it
  starts (a day: at each of its times; a timer: when it is up), only those that are on, a whole room or zone of them as
  one group command. Steps, ends, Stop and saving again under way leave them alone. A Hue scene that would light one of
  them, or a lamp not chosen, is sent lamp by lamp in place of being played.
- Play runs the first step at once; Stop ends a fade, sunrise or countdown and switches nothing off. A press has the
  app's 10 s to send (the API Lambda ends at 15); lamps of a fade not reached in that are started by the next tick. A
  schedule or day that did not reach every lamp says so, and pressing again starts with those.
- A lamp that refuses its command never holds up the others' fade, and stays part of its end.
- Saving Go to sleep while it dims does not call it off: it goes on to the new end over the new length.
- Saving one while its lamps are on keeps the switch-off (CONTRACT.md "Saving again"). One without days that missed
  its time switches itself off.
- Hue is asked only when something is due or running, never during a back-off. While the bridge does not answer it is
  asked after 1, 5, 10, 20 and then every 30 minutes (about 50 calls a day), and once a tick.
- **The budget** (the worker; a press in the app is not counted), per home and UTC day: **2000** calls, and **1000**
  more kept for switching lamps off, a schedule's end, going to sleep and timers, so the ceiling never leaves a lamp on.
  A busy day is under 1000: the day's light 300 to 400 (288 looks), a half-hour fade of 20 lamps one by one about 130
  (14 for a room as one group), a schedule or timer a few. Hue allows the whole app 50 000 a day. Busy or down: it
  tries again the next minute, inside the 10.
- Memory: `AUTOMATION#STATE`. The app and the worker both write it; what the app changed while a run was going stands.
- The Hue app's own automations are listed beside Lumen's, switched and removed, never read further or edited.

**For later screens and behaviour:** the list, `run` and `stop` are all the web needs. A new kind is a model in
`models.py`, its times in `automations/model.py` and its steps in `automations/run.py`.

## Describe a mood

`POST /api/mood` records a job and invokes the import worker (`mood/job.py`); `GET /api/mood/{id}` polls it. Claude on
Amazon Bedrock, the same models and role as floor plans. Sent: the owner's words, the rooms' and lamps' names and what
each lamp can do, with made-up refs for ids. The model is a global inference profile, so this may be handled outside
the EU; a line in the box and `/terms` say what is sent. The answer is a strict tool call; whatever names no lamp of the request or
asks a lamp for something it cannot do is dropped (`mood/model.py`). Nothing is saved and no lamp changes until the
owner presses Try or Keep. Limits a UTC day: 20 ideas for the first home, 5 for another, and the others share 80, so they
can never use up the first home's 20 (100 in all); a job is not counted when no model call can have been paid for (the
model not switched on, busy or not reached), and is when it timed out or its answer was no use. A mood is a
small ask: low effort, at most 12,000 output tokens, one more try, and 75 s in all, inside the app's 90 s. Jobs are kept a day.

## Not built, and why

Nothing here is faked in the app.

| What | Why |
| --- | --- |
| Hue's scene gallery (D23) | Signify's content; no endpoint was found. |
| Screen, video, game and music sync; entertainment areas (G1, G2) | They stream to the bridge on the home network, which the cloud link cannot carry. |
| Sync box, Hue Sync TV app, Spotify, sports, strips without a bridge (G3 to G8) | Signify's own apps and services, or a sync box API nobody has researched. |
| Hue Secure: arming, alarms, cameras, doorbells, listening, alerts, plans (H1 to H12) and mimic presence (E8) | Hue's developer terms bar security functions. |
| Coming and leaving home by the phone's location (E9, E10) | A web app cannot watch location in the background. The one-tap shortcuts "I'm leaving" and "I'm home" stand in. |
| Switch buttons and dials, wall modules, motion and contact rules, sensor groups, MotionAware (F1 to F7, F11 to F17) | The bridge's configuration shape is unpublished; it needs a real bridge to read. |
| Suggesting a group of lamps while a switch is added (A19) | It belongs to button setup (F1), which is not built. Adding a switch or sensor offers only **Name it**. |
| Gradient orientation, direction styles, two-part lamps (B11, B12, B15) | No API field is known. |
| Automatic firmware updates on or off (C7) | No resource was found. |
| Bridge setup, moving to a Bridge Pro, Hue accounts, other smart-home platforms, widgets, Bluetooth (I1, I3, I6, I8, I11, I12) | They happen on the device, inside Signify's account or in another platform. |
| Sonos from Hue switches, several bridges or homes, Hue's family permissions, Matter, Siri phrases, message choice (F9, I4, I5, I7, I9, I10, I13) | Not researched or not proven at API level. |

## Secrets

`home-app/hue-client` (`{clientId, clientSecret, appId}`, set by the owner) and `home-app/hue-tokens`
(`{accessToken, refreshToken, accessExpiresAt, refreshExpiresAt: null, appKey, bridgeId, linkedAt}`,
written by the API Lambda, and by the daylight Lambda when it refreshes the token). Neither value is in
Terraform state. Tokens, the OAuth code and the app key are never logged; the Lambda does not log events.
Unlinking (`DELETE /api/hue/link`) only forgets them on our side. To also revoke access, remove the app at account.meethue.com.

## Hardware checklist (run once, with the owner's bridge)

1. `GET /api/hue/authorize` returns a URL; the Philips login and consent pages open and name the app.
2. Approving lands on `/settings?hue=linked`; CloudWatch shows `hue linked` with a `bridgeId` and no secret values.
3. `home-app/hue-tokens` holds all seven fields; `accessExpiresAt` is about 7 days ahead.
4. `GET /api/home` lists every room, light and scene the Hue app shows; room assignment, `reachable` (unplug one lamp) and `colorMode` match.
5. A light command (on, brightness, mirek, xy) changes the lamp, and the next `GET /api/home` reports the new values within 4 s.
6. A `grouped_light` command changes a whole room with one call and honours `dynamics.duration`.
7. A scene recall activates the Hue scene.
8. Dragging a slider fast (the app's worst case) never produces a 429 in the logs.
9. Set `accessExpiresAt` 30 minutes ahead by hand; the next call refreshes, saves a new refresh token, and keeps working.
10. Decline consent once: the app lands on `/settings?hue=error&reason=access_denied`.
11. **Find new lamps** with a spare bulb (see "Finding new lamps"): it is found, or the screen says how to add it.
12. Choose the found lamp's room: the Hue app shows it there, and every lamp that was in the room still is.
13. Search with the 6-character code of a second bulb, if there is one.
14. Scan the QR code of a lamp that is already added: Lumen says which one it is.
15. Scan the QR code of a new bulb and add it: it is found, or the screen says to add it in the Hue app (CloudWatch
    says `hue takes no install codes` or `hue refused the install code`, never the code).

Added with v1.29. None is tried; a refusal shows its sentence, and CloudWatch has `hue refused a change` with the status.

16. Make a room with two lamps, one of them already in another room: the Hue app shows it, and the other room kept
    its other lamps (POST).
17. Rename that room, change its icon, move a lamp into it and take one out of it (no room).
18. Remove that room (DELETE). Rename and remove a zone made in the Hue app.
19. Rename a lamp and change its icon. Remove a spare lamp or switch (DELETE), then add it again.
20. Search with `for: accessory` finds a switch or sensor.
21. A motion sensor: off, on, another sensitivity.
22. A firmware update that is waiting starts to install.
23. What a lamp does after a power cut: set each preset, then cut the power.
24. A gradient strip takes 2 to 5 colours and each mode. Each effect starts, changes colour and speed, and stops.
25. `sunrise` and `sunset` run for the time asked, and `no_effect` stops them. Note whether sunset switches the lamp off.
26. A Hue scene: open it, change a lamp, rename it, play and stop it, remove one made for this test (DELETE).
27. A timed (smart) scene on and off.
28. A Hue app automation off, on and removed (DELETE).
29. Wake up with light on a lamp with `sunrise` and one without: both arrive at the set time.
30. Go to sleep, both endings. A schedule with an end. A 2-minute timer with the flash.
31. The day's light for an evening: change a lamp by hand, and it is left alone until the next step.
32. Watch CloudWatch for a day: `automation run` only when something was due, and no 429.
33. Drag a room's slider for 10 s: about one group command a second, and the last value is what the room shows.
