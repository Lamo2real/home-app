# Philips Hue integration (Remote API, cloud)

> **Status (2026-12-12):** the live app runs against the owner's real Hue. The automated Hue tests were
> removed on 2026-12-12; Hue is tested by hand with the checklist at the end, and no test can reach the
> real Hue cloud.

The backend talks to the owner's bridge through the **Hue Remote API**: OAuth2 against
`api.meethue.com`, then CLIP v2 proxied by the cloud. No local network access is needed, so the
Lambda can reach the bridge from AWS. Only the owner's own bridge and Philips account are used; the
bridge is paired with Philips' documented virtual link button, nothing is bypassed.

**Before linking:** the Philips Hue account used at **Settings → Connect Hue** must own a Home that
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
