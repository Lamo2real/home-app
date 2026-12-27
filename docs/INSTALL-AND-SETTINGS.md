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
| iPhone / iPad | any | The phone guide, below: every tap in order, as this browser has them. |
| Android | any | **Install Lumen**, one button, where the browser offers its install box. Otherwise the phone guide. |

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

### The phone guide

Drawing: [UI-GUIDE-001](drawings/phone-guide.html). `lib/phone-guide.ts` holds the taps, `ui/PhoneGuide.tsx` draws them, on `/get-app`, in Settings and in the welcome card.

- **Every tap in one numbered list**, because the phone's own menus cover the page while you follow it. Each line names the
  button exactly as the phone writes it and shows its sign. The first one also shows where it is, on a little address bar.
- **The right taps for this phone.** An iPhone's user agent stopped counting at iOS 18, so Safari's own number tells them apart:

| Where | Taps |
|---|---|
| Safari 27 (walked through on a simulated iPhone, iOS 27.2, 2026-12-25) | small lines by the address → Share → View More → Add to Home Screen → Add |
| Safari 26 | ⋯ by the address → Share → View More → Add to Home Screen → Add |
| Safari 18 and older | Share → Add to Home Screen → Add |
| iPad, and Chrome and others on an iPhone | Share → View More → Add to Home Screen → Add |
| Chrome on Android (Google's help page, 2026-12-25) | ⋮ → Install and create shortcut → Install |
| Samsung Internet | ☰ → Add page to → Home screen → Add |
| Firefox on Android | ⋮ → Install → Add |

- A step that can look different says what else to look for ("No such button? Scroll down instead.").
- **Inside another app** (Instagram, Messenger…) nothing can be added, so it first says to open Safari or Chrome, with the link to copy.
- **It ends with a question:** "Is Lumen on your Home Screen now?" **Yes, it's there** counts as installed: every offer goes away
  for good. Safari can't tell by itself, because an app on the Home Screen keeps its own storage. `/get-app` then has
  **It's not there. Show me the steps**, which takes it back.

### When it disappears

The offer disappears from the sidebar, from the Settings list and from the phone's Settings when any of
these is true:
- **The app is running installed.** `display-mode` is `standalone`, `window-controls-overlay`,
  `minimal-ui` or `fullscreen`, or `navigator.standalone` is set on iOS.
- **The browser says it's installed.** `appinstalled` fired; the install store remembers this in
  `localStorage` (`lumen.installed=1`).
- **The owner says so** on a phone: **Yes, it's there** in the phone guide (the same flag).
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
- `screenshots`: one wide and one narrow, for the richer install dialog in Chrome. Both show Home in the demo (`/?demo=1`), in the
  Afternoon, once the still view and the scene photos are done: 1512 × 982, and 402 × 874 at 1.5 pixels per point (603 × 1311).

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
3. **Status in words**: "Your lights are connected". A small amber dot stands beside the words only where something still
   needs you ("● Not connected yet"), so a dot always means the same.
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
| **My lights** | lightbulb | "Connected · 4 lights" / "Not connected yet" | The Philips Hue connection: one question and one key to connect (the steps folded under "Help me"), connected state with the lamps' names, "Find new lamps" (docs/HUE.md "Finding new lamps"). Under "More", Disconnect with a confirm. |
| **My home** | house | "6 rooms" | Match each room in the model to a Hue room (big pickers), **Draw my floor plan** (→ /plan), **Move my lamps** (arrange mode). |
| **Sun and weather** | sun | "Stockholm area · all set" / "Stockholm area · turn the compass" / "Not set up yet" | The existing Location settings (`LocationSettings`) and a shortcut to set north in the Plan. Reworded to the plain-words rules; the logic is unchanged. |
| **My building** | building | "6 floors · you're 3 floors up" / "Not chosen yet" | Find the building on the map, its floors and yours, place and turn the home in it, what Lumen opens on (docs/BUILDING.md "Settings → My building"). |
| **Get the app** | download | "Put Lumen on this Mac" | The Get the app page content. Hidden when installed. |
| **Me** | person | the email | Who is signed in, and **Sign out** with a confirm. Demo mode: **Sign in**. |
| **Help** | question mark | "Something not working?" | 5–7 short answers with a button each where possible. Topics: "A lamp doesn't turn on", "How do I add a new bulb?", "How do I add a lamp to the plan?", "The sun looks wrong", "I'm offline", "How do I get the app?" |
| **Credits** | two hands and a heart | "Who made the pieces" | Who made the surfaces, furniture, skies, maps and code Lumen uses, with a link to each. The words are the root `CREDITS.md`, the one list of sources (`web/src/lib/credits.ts` reads it): add a new source there and nowhere else. |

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
  - On iPhone **Show me how** opens the phone guide (§1) in the card.
  - On Android there's an Install button, or the phone guide.
  - The phone gets a small "Get the app" chip in the top bar of Home, next to the bridge chip, because
    the phone has no sidebar. It is hidden once installed.
- **After a successful install.** Success sound, then a short "Lumen is installed. Open it from your
  <desktop / Home Screen>." The welcome card, chip, sidebar item and Settings row all disappear for good
  on that device.
- **Never** shown while running as the installed app, in demo screenshots for tests (a query flag turns
  it off), or on top of a dialog or Plan gesture.
