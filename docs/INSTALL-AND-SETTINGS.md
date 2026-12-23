# Get the app, and Settings anyone can use

Two goals:

1. The owner can put Lumen on any device as a real app. The device they are on is highlighted. Once the
   app is installed, the offer disappears.
2. Settings are so plain that a 7-year-old can find things and nobody can break anything by accident.

## 1. Get the app

### How it installs

**Computers (Mac, Windows, Linux) lead with the free desktop download.** The full rules are in
[DESKTOP-APP.md](DESKTOP-APP.md) (owner decision 2026-12-10): one big button for this computer's file
("Download Lumen for Mac (.dmg)", ".exe" on Windows, ".AppImage" plus a ".deb" link on Linux), the
first-open steps for the unsigned build, and the version and SHA-256 under the button. Installing from
the browser is only a small collapsed link under it ("or install from the browser instead"): the
browser's own install dialog where it offers one, the address-bar steps in Chrome and Edge, otherwise
which browser to use. The Mac path is never **File → Add to Dock**.

**Phones, tablets and Chromebooks** install Lumen as a Progressive Web App, straight from the site: no
download file, no installer and no security warnings. Once installed it gets:
- its own icon on the home screen or in the app launcher
- its own window, with no browser bars
- updates on its own

| Platform | Browser | What the owner does |
|---|---|---|
| Windows, macOS, Linux | any | The desktop download (see [DESKTOP-APP.md](DESKTOP-APP.md)). Browser install is the collapsed secondary link. |
| ChromeOS | Chrome | One button, **Install Lumen**, opens the browser's own install dialog (`beforeinstallprompt`). If the browser doesn't offer the prompt, show the menu steps instead. |
| iPhone / iPad | Safari, and any browser on iOS 26+ | 3 picture steps: **Share** (□↑) → **Add to Home Screen** → **Add**. |
| Android | Chrome, Edge, Samsung Internet | **Install Lumen** button (prompt). Fallback: **⋮ menu → Install app** (Add to Home screen). |

### On an iPhone's Home Screen

The installed app runs behind the clock (`black-translucent` in `web/index.html`). Two rules in `app.css`, only for
`display-mode: standalone`, belong to that:
- The page is `100lvh` high. `100%` leaves out the clock's height (62 px), which showed as an empty strip under the tab bar.
- `--safe-t` adds up to 28 px under the clock, because iOS draws the first 36 px or so there soft.

No browser test can act as an installed app, so `web/test/installed-phone.test.ts` checks the rules as written. Look once
on an iPhone or in the simulator after changing them.

### The "Get the app" page (`/get-app`)

- **Top card, "This device":** the detected OS and browser ("Your Mac · Safari"), highlighted with the
  accent border and a "You're on this one" badge. It holds the one big action or the picture steps for
  exactly this device.
- **Below, "Other devices":** a row of tiles: Windows, Mac, Linux, iPhone & iPad, Android and Chromebook.
  Each opens its steps, so the owner can set up another device or help someone else. The current one
  is marked.
- **Detection** (`web/src/lib/install.ts`):
  - Read `navigator.userAgentData` (platform) where available, else the user agent string.
  - An iPad that reports as a Mac (touch points > 1) counts as an iPad.
  - It is a pure, tested function: `detectPlatform(ua, uaData?, maxTouchPoints?) → { os, browser, canInstall: 'prompt' | 'steps' | 'unsupported' }`.
- **The prompt:**
  - `beforeinstallprompt` is captured once at app start (in `main.tsx`), before React mounts, and kept in
    the install store.
  - `prompt()` shows it.
  - If the owner dismisses it, the button stays and the menu steps appear under it.

### When it disappears

The offer disappears from the sidebar, from the Settings list and from the phone's Settings when any of
these is true:
- **The app is running installed.** `display-mode` is `standalone`, `window-controls-overlay`,
  `minimal-ui` or `fullscreen`, or `navigator.standalone` is set on iOS.
- **The browser says it's installed.** `appinstalled` fired; the install store remembers this in
  `localStorage` (`lumen.installed=1`).
- **`navigator.getInstalledRelatedApps()` returns Lumen itself.** This needs the manifest to list itself
  in `related_applications`, with an `id`.

In the browser after installing, the sidebar item is replaced, once, by a quiet line: "Lumen is
installed. Open it from your desktop." If the owner opens `/get-app` while running installed, Lumen goes
to `/settings`.

### Where the offer lives

- **Desktop sidebar:** a highlighted **Get the app** item above the account footer, with a download
  icon and the detected OS: "Get the app for Mac".
- **Settings list:** a "Get the app" row.
- **Phone:** in Settings only. The tab bar keeps its 5 tabs.

### Manifest additions

- `id: "/"`
- `related_applications: [{ platform: "webapp", url: "<origin>/manifest.webmanifest" }]`. The manifest
  URL depends on the origin, so use a relative path where it works; otherwise this list may be empty and
  the `localStorage` flag covers it.
- `shortcuts` for Home, Plan and Scenes
- `screenshots`: one wide and one narrow, from `web/review` at proper sizes, for the richer install
  dialog in Chrome.

## 2. Settings for everyone

### Rules (every screen follows these)

1. **Plain words, at the reading level of a 7-year-old.** No jargon: never "OAuth", "API", "bridge ID" or
   "standalone".
   - Say "Hue Bridge (the small white box your lights talk to)" the first time.
   - Short sentences. Verbs on buttons: "Connect my lights", not "Submit".
2. **One thing per screen.**
   - The Settings home is a list of big rows, each with an icon, a name and a one-line status. A row opens
     its own screen.
   - A big **← Settings** back button sits at the top of every sub-screen.
   - On desktop the list stays on the left and the chosen screen shows on the right.
   - On a phone it is list → screen → back.
3. **Status in colour and words**, never colour alone: "● Your lights are connected" (green), or
   "● Not connected yet — tap to connect" (amber).
4. **You can't break it by accident.**
   - Anything that removes or disconnects asks first, in a dialog that names what will happen.
   - In that dialog the safe choice (Cancel / Keep) is the big, focused button.
   - The risky button is red and says exactly what it does ("Yes, disconnect my lights").
   - Escape and tapping outside mean Cancel.
   - Inputs refuse bad values with a friendly line saying what to type.
5. **Big targets:** rows at least 56 px tall, buttons at least 48 px, on every screen size.
6. **Errors say what to do next**, never only what went wrong.
7. **Accessible:**
   - real headings and buttons
   - full keyboard use
   - visible focus
   - labels for screen readers
   - contrast AA or better
   - respects reduced motion

### The list (in this order)

| Row | Icon | Status line | Screen holds |
|---|---|---|---|
| **My lights** | lightbulb | "Connected · 4 lights" / "Not connected yet" | The Philips Hue connection: connect (with the 3 plain steps), connected state, "Add more lights" help (Hue app → Add device → Lights). Under "More", Disconnect with a confirm. |
| **My home** | house | "6 rooms" | Match each room in the model to a Hue room (big pickers), **Draw my floor plan** (→ /plan), **Move my lamps** (arrange mode). |
| **Sun and weather** | sun | "Stockholm area · north set" / "Not set up" | The existing Location settings (`LocationSettings`) and a shortcut to set north in the Plan. Reworded to the plain-words rules; the logic is unchanged. |
| **Your building** | building | "6 floors · you're 3 floors up" / "Not chosen yet" | Find the building on the map, its floors and yours, place and turn the home in it, what Lumen opens on (docs/BUILDING.md "Settings → Your building"). |
| **Get the app** | download | "Put Lumen on this Mac" | The Get the app page content. Hidden when installed. |
| **Me** | person | the email | Who is signed in, and **Sign out** with a confirm. Demo mode: **Sign in**. |
| **Help** | question mark | "Something not working?" | 5–7 short answers with a button each where possible. Topics: "A lamp doesn't turn on", "How do I add a new bulb?", "How do I add a lamp to the plan?", "The sun looks wrong", "I'm offline", "How do I get the app?" |

Sub-routes are `/settings/lights`, `/settings/home`, `/settings/sun`, `/settings/building`, `/settings/app`, `/settings/me`
and `/settings/help`. They work with the browser's back and forward and with deep links (`navigate` and
`usePath`). An old `?hue=linked|error` return from Philips lands on `/settings/lights` and keeps its
current handling. The Shell's tab detection treats `/settings/*` as the Settings tab.

### Kept behaviour

Hue connect and disconnect, room matching, location and north, demo mode, the `?hue=` handling and the
offline toast all keep working exactly as they do now. Only the wording, structure and safety change.

## 3. Encourage installing (added 2026-12-10)

The owner wants installing to be actively encouraged on every device, phones included, and the offer
gone once Lumen is installed on that device.

- **Welcome card.** The first time Lumen opens in a browser on a device where it isn't installed, a
  glass card appears over the 3D view, after the home has loaded and never during sign-in. It reads:
  "Put Lumen on this <Mac / Windows computer / iPhone / Android phone …>. It opens like a real app,
  full screen, with its own icon." Below that:
  - The one big action for this device: **Install Lumen**, or **Show me how**, which opens the picture
    steps right there in the card.
  - A quiet **Not now** link.
- **Gentle reminders.** After **Not now**, the card comes back no sooner than 3 days later, and at most
  3 times in all. After that, only the sidebar item and the Settings row remain. Both always stay
  visible until Lumen is installed. Stored in `localStorage` as `lumen.install.nudge` =
  `{ dismissedAt, count }`.
- **Phone.** The same card, sized for the phone and sitting above the tab bar.
  - On iPhone the steps are Share → Add to Home Screen.
  - On Android there's an Install button, or the ⋮ → Install app steps.
  - The phone gets a small "Get the app" chip in the top bar of Home, next to the bridge chip, because
    the phone has no sidebar. It is hidden once installed.
- **After a successful install.** Success sound, then a short "Lumen is installed. Open it from your
  <desktop / Home Screen>." The welcome card, chip, sidebar item and Settings row all disappear for good
  on that device.
- **Never** shown while running as the installed app, in demo screenshots for tests (a query flag turns
  it off), or on top of a dialog or Plan gesture.
