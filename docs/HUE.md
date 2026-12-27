# Philips Hue integration (Remote API, cloud)

> **Status (2026-12-12):** the live app runs against the owner's real Hue. The automated Hue tests were
> removed on 2026-12-12; Hue is tested by hand with the checklist at the end, and no test can reach the
> real Hue cloud.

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

1. **The code.** A lamp Hue already has is named ("This is Arc lamp."): **Show it on the plan** picks it there, where
   its type can be changed or it can be moved; a lamp with no place goes on to step 3. An unknown one offers **Add
   this lamp**. Only that press writes to the bridge.
2. **Adding.** The search of "Finding new lamps", with the code's install code (or the typed 6 characters): the same
   wait, then the lamp with its switch and its room. A bridge that refuses the code, or cannot search: "Add it in the
   Hue app, then scan it again. Lumen will know which one it is." There is no "Try again": it would be refused again.
3. **What is it?** Big pictures: Ceiling, Hanging, Wall, Floor, Table, Strip, and the other types under **More**.
4. **Place it.** The Plan opens with that lamp and type picked: one tap places it, and the tool goes back to Select. A
   table lamp tapped on a table stands on it (docs/LAYOUT-EDITOR.md "On the table").

A Hue lamp is never placed twice. While the sheet is open, a lamp that turns up is not given a place by itself
(`store.holdNewLamps`). In the demo, **Try with a pretend lamp** walks the whole way with a made-up code.

`ui/ScanLamp.tsx` is the first step: it finds out which lamp is in the person's hand, and only reports it
(`onFound({mac, code})` or `onFound({serial})`); it calls no API.

A Hue lamp's square code reads `HUE:Z:<36 hex> M:<16 hex> D:<..> A:<4 digits>` (`lib/hue-qr.ts`). M is the lamp's
Zigbee address. Z is its install code, a secret: never logged, stored or put in a URL, and no real one is ever
committed. A Matter code (`MT:`) can't be used with a Hue Bridge. The 6 characters printed on a lamp are not in
the square code.

- The camera starts only on a tap, asks for the back camera, and stops when a lamp's code is read, when the sheet
  closes and when the page is hidden (it starts again on return). The address is not changed while it is on.
- "Take a photo" and typing the 6 characters are beside it. A refused or missing camera leaves both.
- The reader is `lib/qr-read.ts`: the browser's `BarcodeDetector`. Where there is none (iPhone, Safari, Firefox),
  the `qr` library reads it in a worker (`lib/qr-library.ts`), so the camera picture stays smooth. Nothing is
  downloaded from anywhere else.
- In the desktop app the camera is never asked for (macOS ends an app that has no words for it): it says to scan
  with a phone, and offers typing.

## Being gentle

Commands go one at a time, at least 100 ms apart (`grouped_light` counted the same), with one retry
after 1 s on 429 or 503 (none when a 429's Retry-After asks for longer). A batch stops sending after 10 s (Lambda timeout 15 s); the rest fail with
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

## The last press wins

`state/store.ts` sends two requests about the same lamp one after the other, in the order they were pressed; requests
about other lamps go side by side. A slider move still waiting is dropped when a newer press (off, a room, a scene)
decides about the same lamp. A lamp has 4 seconds to report a change, counted from the answer to its request, not
from the press. Every request has a time limit (`lib/timeout.ts`), so one that never answers can't hold up the rest.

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
