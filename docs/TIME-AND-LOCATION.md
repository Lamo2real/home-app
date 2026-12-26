# Time-of-day dropdown and the apartment's location

From the owner (2026-12-10, with a phone screenshot of the Home top bar).

## 1. Time of day becomes one dropdown

**Today.** The Home top bar has a 6-segment control: Live, Sunrise, Afternoon, Sunset, Blue hour,
Night. On a phone it crowds the bar, so the bridge chip is cut off as "Hue B…".

**New.** One compact pill button that shows the current choice: its icon plus a short label.
- **Closed:**
  - Live: the sun or moon icon and the word "Now", plus a tiny weather glyph when there is one.
  - Any other mood: its icon and name, such as "Sunset".
  - A chevron (▾).
- **Open:** tapping it opens a menu under it, a solid panel (the sky chip under it hides while it is
  open), with one row per choice:
  - **Now (live)** first. Its subtitle reads, for example, "17:22 · cloudy · at home", in plain words
    (cloudy, a bit cloudy, rainy, stormy). It uses the current time, the live weather and the
    apartment's location. This is the existing Live sun mode.
  - Then Sunrise, Afternoon, Sunset, Blue hour, Night, each with its icon.
  - The chosen row has a check mark.
- **Choosing a row** closes the menu and the pill shows that choice. Success sound.
- **Default.** Live/Now is the default whenever the apartment's location is set. Without a location,
  the Now row reads "Set where your home is" and opens Settings → Sun and weather. The fixed moods
  still work without a location.
- **Behaviour:**
  - Rows are at least 48 px.
  - Full keyboard support: Enter or Space opens, arrows move, Enter picks, Escape closes.
  - A tap outside closes the menu.
  - `aria-haspopup="listbox"` and `aria-expanded`.
  - Focus goes back to the pill when the menu closes.
  - The cursor is the default arrow.
  - Reduced motion is respected.
  - It works the same on phone and desktop.
- **The Live readout chip** under the bar stays. Tapping it still opens the Live sky card.
- **The bridge chip** (green dot plus name, top left) must never be cut off ("Hue B…") at any width,
  phones from 360 px up included. The owner flagged this twice.
  - The compact dropdown frees the space. The chip hugs its text and is never squeezed: `flex: none`,
    no ellipsis.
  - If the bridge's own name is long, the chip shows "Hue Bridge" and puts the full name in the
    accessible label and a tooltip.
  - The top bar wraps cleanly to a second row rather than truncate anything.
  - e2e test at 360, 375 and 402 px wide: the chip's `scrollWidth` equals its `clientWidth`, so there is
    no overflow, and the visible text equals the full label.
- **Dimensional drawing.** Add the dropdown, open and closed, to docs/drawings/home.html, with
  measurements and the alignment rules. Update home-motion.html so it matches.

## 2. The location is the apartment's, never "where this device is"

The owner uses the app away from home, so the location must be the apartment's real location, set
once.

**Settings → Sun and weather → "Where is your home?"**
1. **Search box: "Type your home's address".**
   - On submit (Enter or a Search button), never on every keystroke, the browser asks OpenStreetMap's
     Nominatim directly:

     `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=<address>&accept-language=<ui lang>`

   - Results are listed in plain words. Picking one drops a pin.
   - The address is never stored or logged. It is never sent to Lumen's own API, and it is sent to
     Nominatim only when the owner searches.
   - Respect Nominatim's policy: at most one request per second, no autocomplete, the attribution
     "Search by OpenStreetMap" shown, and a clear error when it fails. The error points at the other
     way in that is on screen: the pin on the map, or, with no map shown, the two numbers (which open).
2. **Map with a draggable pin**, only after a press (the owner's rule: no map server is asked by itself):
   - Under the saved place stands **Show the map**, with "The map comes from OpenStreetMap. It is asked for the
     streets around your home." Until that press, or until a place that was found is picked, nothing is asked of
     OpenStreetMap. It is asked anew on each visit to the page. The words under **What is sent?** say so too.
   - Leaflet with OpenStreetMap tiles, `https://tile.openstreetmap.org/{z}/{x}/{y}.png`.
   - Zoomed to the building, around zoom 18. The owner drags the pin, or taps the map, onto the exact
     building.
   - Shows "© OpenStreetMap contributors".
   - The page always scrolls past the map: the mouse wheel never zooms it (the + and − buttons do). On a
     touch screen one finger scrolls the page and two fingers move and zoom the map ("Use two fingers to
     move the map."); a tap or a drag of the pin still places the home.
   - The pin and map controls are big and easy to use. The cursor is the default arrow, even while
     dragging.
3. **Save:** "This is my home" stores `site.lat` and `site.lon`, rounded to 4 decimals (~10 m), as today.
   `northDeg` is kept.
   - Success sound and a plain confirmation: "Saved. The sun now follows your home."

**Two big choices first** (docs/GETTING-STARTED.md "Say where you live"): **I'm at home now**, then the address
box. **I'm at home now** uses this device's location (the line under it says "phone", "tablet" or "computer") and
is the blue key until a place is saved. It needs the existing confirm when replacing a saved home. It never runs
automatically. Live sun never reads the device's location; it uses only the saved `site`.

**What is sent?** The long words about what goes to whom, and what Lumen keeps, are folded under this one line,
all of them. **Set which way is north** shows only once a place is saved.

**The row status** stays as it is, for example "Stockholm area · all set". It is worked out on the
device from the stored coordinates.

**Privacy.** Coordinates sent to Open-Meteo stay rounded to 2 decimals, as today. The repo is public:
never put the owner's address or exact coordinates in code, tests or docs. Tests use made-up places.

**Content Security Policy.** The site's CSP is in the CloudFront response-headers policy under `infra/`.
It must allow:
- `connect-src https://nominatim.openstreetmap.org`
- `img-src https://tile.openstreetmap.org`

Load Leaflet from the npm bundle, not a CDN, so `script-src` stays `'self'`. Update the infra tests.

**Tests**
- Unit: rounding, result parsing, the throttle, and that the address isn't persisted.
- e2e: route Nominatim and the tiles with stubs, then search, pick, drag the pin, save, and check the
  stored site and that Live uses it. Also check that the device-location button asks first.
- Infra: the CSP includes exactly those hosts.

**Saving does the rest.** Saving the place (this screen's three ways) also finds the building and the street round it;
the screen says first what is sent to the public map server (docs/BUILDING.md "Saving your place").

## Status (built 2026-12-10)

- **Dropdown:** `web/src/ui/TimeOfDayMenu.tsx` (pill + listbox, scrim that swallows the outside tap so no lamp
  is pressed under it). The top bar no longer truncates: every control hugs its content, the bar wraps, and
  `Stage` measures its height into `--topbar-h` / `--below-bar`. Bridge names longer than 18 characters show
  as "Hue Bridge" with the full name in the tooltip and for screen readers.
- **Location:** `web/src/lib/geocode.ts` (Nominatim URL, result parsing, 1 request/s throttle, 4-decimal
  rounding, no storage) and `web/src/ui/HomeMap.tsx` (Leaflet from npm, loaded on first use, OSM tiles,
  48 × 56 pin with drag, tap-to-place and arrow keys). Typed coordinates moved into "Or type the two
  numbers". The line under the device-location button says "phone", "tablet" or "computer" to match the device.
- **CSP:** `infra/site.tf` adds only `https://nominatim.openstreetmap.org` (connect-src) and
  `https://tile.openstreetmap.org` (img-src); `infra/tests/main.tftest.hcl` checks exactly that.
- **Tests:** `web/test/geocode.test.ts`, `web/test/time-of-day.test.ts`, `web/e2e/time-and-location.spec.ts`
  (Nominatim and tiles stubbed; made-up places only).
- **Drawings:** `docs/drawings/home.html` sheet 3 (dropdown), `docs/drawings/settings.html` sheet 3
  (location card); motion films updated.
