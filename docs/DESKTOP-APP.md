# Desktop app downloads

The owner's decision (2026-12-10): "just download it as a dmg or save to homescreen for apple or other
for other OS". The installers are free and unsigned; the owner has not bought signing certificates.

| Device | What the owner gets |
|---|---|
| **Mac** | **Download Lumen for Mac (.dmg)**: a universal build for Apple silicon and Intel |
| **Windows** | **Download Lumen for Windows (.exe)**: an NSIS installer that adds Start menu and desktop shortcuts |
| **Linux** | **Download Lumen for Linux**: an .AppImage (main button) and a .deb (secondary link) |
| **iPhone / iPad** | **Add to Home Screen**, tap by tap (INSTALL-AND-SETTINGS.md "The phone guide"); this is the Apple-sanctioned way without the App Store |
| **Android** | **Install Lumen** in the browser, or the ⋮ → Install app steps. Unchanged |
| **Chromebook** | Browser install. Unchanged |

The detected OS stays highlighted first, as now. On desktop, the big button becomes the download. The
browser install stays as a secondary "or install from the browser" link on Windows and Linux, because it
has no warnings.

## The app

**Built with Tauri 2** in `desktop/` (the Rust shell is about 10 MB). It uses the system web view:
WKWebView on macOS, WebView2 on Windows and WebKitGTK on Linux.

**It loads the live site**, `https://d30bqvn809xoi1.cloudfront.net`, in its window. So the app is always
the newest version: web updates arrive through the update pop-up (docs/UPDATES.md), and the shell itself
rarely changes.
- The origin comes from a build-time setting. The default is the production CloudFront URL.

**Window:**
- title "Lumen"
- 1280×820, minimum 960×640, remembers its size
- the dark background colour, so there is no white flash
- the app icon generated from `web/public/icons/icon.svg`

**Navigation:**
- Navigation stays inside the app for the Lumen origin, Cognito and the Philips Hue sign-in and consent
  pages, so Connect Hue works in the app.
- Any other link opens in the default browser.

**Telling the page it's in the app:**
- The shell appends ` LumenDesktop/<version>` to the user agent.
- It sets `window.__LUMEN_DESKTOP__ = { version, os }` before page scripts run.
- `install.ts` treats either as "installed". Then:
  - The Get the app sidebar item, Settings row, welcome card and phone chip are all hidden.
  - `/get-app` redirects to `/settings`.
  - Settings → Me shows "Lumen for Mac 1.0.0".

**Location:** `navigator.geolocation` must work for Sun and weather.
- macOS: needs the `NSLocationWhenInUseUsageDescription` Info.plist key, in plain words.
- Windows and Linux: WebView2 and WebKitGTK prompt on their own.
- If location fails, the typed-coordinates path still works.

**Sound and WebGL** work in all three web views. Check WebGL2 in WKWebView and WebView2.

## Building and hosting (free)

**`.github/workflows/desktop.yml` runs on:**
- a push to `main` that changes `desktop/**`
- manual dispatch

**It has a matrix of three runners:**
- `macos-14`: a universal `.dmg`, ad-hoc signed (`codesign -s -`), which Apple silicon requires before it
  runs at all
- `windows-latest`: the NSIS `.exe`
- `ubuntu-22.04`: `.AppImage` and `.deb`

**Publishing:**
- The files are attached to a GitHub Release with the fixed tag `desktop-latest`, on the public repo. Each
  run swaps the files, the notes and the tag in place (the release is only created when there is none), so
  the release never disappears and Get the app never says "being prepared" while a new build goes up. A link
  can only miss its file for the seconds that one file takes to upload (GitHub removes the old copy first).
  There is no AWS cost.
- The files have stable names, so the links never change:
  - `Lumen-mac.dmg`
  - `Lumen-windows-setup.exe`
  - `Lumen-linux.AppImage`
  - `Lumen-linux.deb`
- Download URL: `https://github.com/Lamo2real/home-app/releases/download/desktop-latest/<file>`.
- The release notes and the Get the app page show the version and a SHA-256 for each file.

**Permissions:** `contents: write` for the release only. Use `GITHUB_TOKEN` and no secrets.

**`ci.yml`** gains a cheap job: `cargo check` for `desktop/` on Linux, and a unit test that the
download URLs in the web app match the file names the workflow produces. `desktop/src-tauri/Cargo.lock`
is committed and both workflows run cargo with `--locked`, so the published installers are built from
the same crate versions CI checked.

## Install steps shown to the owner (unsigned builds, in plain words, with pictures)

**Mac**
1. Open the downloaded **Lumen-mac.dmg** and drag **Lumen** into **Applications**.
2. The first time you open it, macOS says it "can't check it for malware". Click **Done**.
3. Open **System Settings → Privacy & Security**, scroll down, and click **Open Anyway** next to Lumen.
   Confirm with your password or Touch ID.
4. After that it opens normally, forever.

On macOS 15 and later, right-click → Open no longer skips this step. Show the System Settings route.

**Windows**
1. Run **Lumen-windows-setup.exe**.
2. If "Windows protected your PC" appears, click **More info → Run anyway**.
3. Lumen appears on the desktop and in the Start menu.

**Linux**
- AppImage: right-click the file → Properties → **Allow executing as program**, then double-click it.
  In a terminal: `chmod +x Lumen-linux.AppImage`.
- .deb: open it with Software Install, or run `sudo apt install ./Lumen-linux.deb`.

## Hiding the offer after install

- **Inside the installed app** (desktop shell, or the Home Screen / installed web app): the offer is
  never shown. This is the owner's main requirement.
- **In the browser on a machine that downloaded the app:** after the owner clicks a download, the browser
  remembers it (`lumen.install.downloaded` = `{ os, at }`). The nudges stop: no welcome card and no
  reminders. The sidebar item turns into a quiet "On this computer" row, with a small
  "Download again" link on the same row.
- A web page can't reliably tell whether the native app is installed, so the offer isn't hidden more
  aggressively than that.

## Encouraging the install

Keep docs/INSTALL-AND-SETTINGS.md §3: the welcome card, reminders and the phone chip. On desktop their
main action is now the download.

## Owner feedback (2026-12-10, 18:08): the download must be the obvious action

The owner looked at Get the app on a Mac in Chrome. They didn't see a download, only guidance to use
the browser's File menu, which they don't want. The rules are now strict:

- **Mac, Windows and Linux always lead with one big download button** for that OS's file, labelled
  with the OS and the format:
  - "Download Lumen for Mac (.dmg)"
  - "Download Lumen for Windows (.exe)"
  - "Download Lumen for Linux (.AppImage)", with a .deb link underneath
- **Browser-install steps are never the main content on a desktop OS.** At most there is one small
  text link, "or install from the browser instead", collapsed by default. Never use the File → Add to
  Dock steps as the Mac path.
- **The main button never turns into "Download again".** After a click it stays the same button. A
  small line under it says "Your download has started. Can't find it? Look in your Downloads folder, or
  click the button again."
- **The sidebar item** says "Download for Mac" with a download icon on one line, and never wraps
  or truncates. After a download it becomes "On this computer", with "Download again" as a
  small secondary link on the same row.
- **Phones and tablets keep the right path for their OS:** iPhone and iPad use Add to Home Screen,
  Android uses Install (that OS's compatible format).
- **The files must exist before the button points at them.** `desktop.yml` must have published the
  `desktop-latest` release at least once before the web build that shows the buttons is deployed. After
  merging, run the desktop workflow and confirm that all four files download, then deploy.
- **The page checks too.** Before it shows a download button, Get the app asks
  `https://api.github.com/repos/Lamo2real/home-app/releases/tags/desktop-latest` (in `downloads.ts`; the CSP
  `connect-src` allows `https://api.github.com`). The answer is kept in `sessionStorage`
  (`lumen.release.check`): a yes for 10 minutes, a 404 for 1 minute.
  - 404: "The download for Mac is being prepared. Try again in a few minutes.", with the browser install
    as the small fallback link.
  - Any other failure (offline, rate limit, no answer in 5 s): the button shows anyway.
- A click on a download plays the Screen Tap sound.
