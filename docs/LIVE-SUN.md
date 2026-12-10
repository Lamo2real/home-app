# Live sun

A **Live** mode where the light in the 3D home matches the real sky over the apartment right now:
the sun stands where it really stands, comes in through the real windows at the real angle, is as
strong as it really is, and disappears when it is cloudy or below the horizon.

## What the owner sees

- The time-of-day control gets a sixth option, **Live** (first, and the default once the home's
  location is set). The five fixed moods stay for previewing.
- In Live mode a small glass readout next to it says what the sky is doing, for example
  "Sunny · sun 24° high in the south-west · 610 W/m²", "Overcast · no direct sun",
  "Sun below the horizon · set 15:12 / rises 08:41" (before dawn the sunrise comes first:
  "rises 08:41 / sets 15:12"). Tapping it opens a card with sunrise,
  sunset, cloud cover, direct and diffuse light, and when the weather was last updated.
- Sun patches fall on floors, walls and furniture through the window openings drawn in the Plan, and
  move through the day. Cloud cover softens and dims the direct light and raises the soft sky light;
  fully overcast means no hard shadows. After sunset the sky goes through blue hour to night.
- If the location is not set, Live shows a one-line prompt linking to Settings.

## Where the home is (Settings → Location)

- **Use this device's location** (browser geolocation; asked once, used only when the owner taps it),
  or type latitude and longitude. The owner's street address is never sent anywhere.
- **Which way is north**: an angle in degrees, set in the Plan with a compass handle (drag or type),
  so the windows face the right way. Default 0 = plan "up" is north.
- Stored in the layout as `site: { lat, lon, northDeg }` (CONTRACT §5), so it syncs across devices
  and is editable like everything else. Coordinates are kept to 4 decimals (~10 m).

## How it works

- **Sun position** is computed in the browser every 30 s from the time and `site` (NOAA/SunCalc
  formulas, no network): azimuth and altitude, plus sunrise/sunset. The engine converts it to a
  direction in the model using `northDeg`.
- **Weather** comes from the API: `GET /api/sky` returns current cloud cover (%), direct and diffuse
  shortwave radiation (W/m², Open-Meteo's instant values, not its 15-minute means), `isDay`, a short condition (clear, partly cloudy, overcast, fog, rain,
  snow) and `fetchedAt`. The backend asks Open-Meteo (keyless) for the site's coordinates rounded
  to 2 decimals (~1 km), caches the answer for 10 minutes, and keeps serving the last good answer
  (flagged stale) if Open-Meteo is down. The app refreshes it every 10 minutes while visible.
- **Light model**: direct sun intensity follows the direct radiation (clamped and eased so night
  and full sun both look right), held against the clear sky at the time it was measured; sun colour warms near the horizon; sky (hemisphere) light follows
  the diffuse radiation and cloud cover; shadow softness grows with cloud cover. The sun also bounces off floors and walls into
  the soft light, so a sunny room is always brighter than an overcast one. The directional light
  fades out over the last 4° above the horizon and is off below it: twilight and moonlight are soft
  light only, never a sun patch. The readout's "up" follows the sunrise and sunset it shows. Glass in windows
  never casts shadows. Rendering stays on demand: the sun moves in small steps (every 30 s, no
  continuous animation), each step renders one frame.
