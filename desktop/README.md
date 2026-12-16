# Lumen for Mac, Windows and Linux

A small [Tauri 2](https://tauri.app) app: one window that shows the live Lumen site. The plan and the
owner's decisions are in [docs/DESKTOP-APP.md](../docs/DESKTOP-APP.md).

## Download

The newest builds are on the GitHub Release `desktop-latest`. The file names never change:

| Computer | Link |
|---|---|
| Mac (Apple silicon and Intel) | https://github.com/Lamo2real/home-app/releases/download/desktop-latest/Lumen-mac.dmg |
| Windows | https://github.com/Lamo2real/home-app/releases/download/desktop-latest/Lumen-windows-setup.exe |
| Linux | https://github.com/Lamo2real/home-app/releases/download/desktop-latest/Lumen-linux.AppImage |
| Linux (.deb) | https://github.com/Lamo2real/home-app/releases/download/desktop-latest/Lumen-linux.deb |
| SHA-256 of each | https://github.com/Lamo2real/home-app/releases/download/desktop-latest/SHA256SUMS.txt |

`web/src/lib/downloads.ts` holds the same names for the Get the app page.

## How it works

- **It opens the live site.** The window loads `https://d30bqvn809xoi1.cloudfront.net`, so the app is
  always the newest Lumen; web updates arrive through the update pop-up (docs/UPDATES.md). The app has
  no copy of the web app. The only page inside it is `src/` (the "No internet" page), which opens the
  site straight away and shows a Try again button when the internet is down.
- **The site is a build-time setting**: `LUMEN_ORIGIN`, default the CloudFront URL above
  (`src-tauri/src/nav.rs`). `build.rs` refuses anything but `https://` (or `http://localhost`).
  In GitHub Actions, set the repository variable `LUMEN_ORIGIN` to change it.
- **Window:** titled "Lumen", 1280 × 820, never smaller than 960 × 640, dark `#14100d` before the page
  paints (no white flash). It remembers its size, place and whether it was maximised
  (`tauri-plugin-window-state`).
- **What stays in the window** (`src-tauri/src/nav.rs`, with unit tests):
  - Lumen itself, and the bundled "No internet" page.
  - Philips Hue sign-in and consent over HTTPS only: `*.meethue.com` (api, account) and
    `*.account.philips.com`, so Connect Hue works in the app. Not the Philips shop or marketing sites
    (`philips.com`, `philips-hue.com`, `signify.com`): the window has no address bar or back button, so
    those open in the default browser, even when a link on a sign-in page leads there.
  - Exact extra hosts from build-time `LUMEN_EXTRA_HOSTS` (comma separated), for a Cognito hosted
    sign-in domain if Lumen ever uses one, or a captcha host if Hue sign-in ever needs one. Lumen
    signs in without one today.
  - Every other link, from any page, plus `window.open` and `target="_blank"`, opens in the default browser;
    `mailto:` and `tel:` go to the computer's mail and phone apps. Anything else is blocked.
- **Telling the page it's the app:** the user agent ends with ` LumenDesktop/<version>`, and before the
  page's own scripts run, `window.__LUMEN_DESKTOP__ = { version, os, origin }` is set (on Lumen and the
  "No internet" page only). `os` is `"mac"`, `"windows"` or `"linux"`. `web/src/lib/install.ts` reads
  either one and hides the Get the app offers. Web views can't add to their user agent, so the shell
  rebuilds each engine's own string (WebView2's uses its real version).
- **Location** (Sun and weather): `Info.plist` adds the plain-words reason macOS shows, and
  `Entitlements.plist` allows location under the hardened runtime. On Windows and Linux the app allows
  location for Lumen's own pages; the computer may still ask once. Typed coordinates always work.
- **No bridge to the computer.** The remote site gets no Tauri commands (no IPC, no capabilities), so
  a web page can't reach files or the system through the app.
- **Linux:** sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` unless you set it, because some graphics drivers
  show a blank window without it.

## Files

```
desktop/
  package.json            the Tauri command line (@tauri-apps/cli), pinned
  src/                    the "No internet" page (the only page in the app)
  scripts/icons.sh        regenerates every icon from web/public/icons/icon.svg
  src-tauri/
    tauri.conf.json       name, version, bundles, icons, Mac signing
    Cargo.toml, build.rs  the Rust app
    src/main.rs           the window
    src/nav.rs            what stays in the window, the user agent, the page marker (+ tests)
    Info.plist            macOS location reason
    Entitlements.plist    macOS location under the hardened runtime
    icons/                generated, committed
```

## Version

Change `version` in both `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`. The app reports the
one in `tauri.conf.json`; the release title shows it too.

## Icons

`npm run icons` (on a Mac, after `npm ci` here and in `web/`) renders `web/public/icons/icon.svg` with
Playwright's Chromium, makes the PNG and Windows `.ico` files with `tauri icon`, and builds the macOS
`.icns` with `sips` and `iconutil` from a copy on Apple's icon grid (an 824 px tile on 1024 px). No Rust
needed. Commit the results.

## Building

Rust is not needed on your computer: GitHub Actions builds everything.

- **Every pull request** that changes `desktop/` builds all three and uploads one artifact,
  **`lumen-desktop`**, with the four files and `SHA256SUMS.txt`. Open the run's Summary page and download
  it to try the app before merging.
- **Every push to `main`** that changes `desktop/` (or Run workflow on `main`) also swaps the new files
  onto the `desktop-latest` release (`.github/workflows/desktop.yml`).
- **`ci.yml`** runs `cargo check` and `cargo test` for `src-tauri` on Linux on every pull request.
- `src-tauri/Cargo.lock` is committed, and both workflows build with `--locked`, so the installers use the
  exact crate versions CI checked. To move to newer crates, run `cargo update` in `src-tauri` and commit
  the lock file in its own pull request.

To build on your own computer, install Rust (https://rustup.rs) and, on Linux, the WebKitGTK libraries
listed in `desktop.yml`. Then, in `desktop/`:

```sh
npm ci
npx tauri dev                                      # a window, rebuilt as you edit
npx tauri build --bundles dmg                      # Mac, this computer's chip
npx tauri build --target universal-apple-darwin --bundles dmg   # Mac, both chips (rustup target add aarch64-apple-darwin x86_64-apple-darwin)
npx tauri build --bundles nsis                     # Windows
npx tauri build --bundles appimage,deb             # Linux
LUMEN_ORIGIN=http://localhost:4173 npx tauri dev   # point it at a local `vite preview`
cd src-tauri && cargo test                         # the navigation and user agent tests
```

The files land in `src-tauri/target/<target>/release/bundle/`.

## Signing (none, on purpose)

Everything is free. The Mac app is ad-hoc signed (`signingIdentity: "-"`), which Apple silicon needs
before it runs at all; Gatekeeper still asks once (System Settings → Privacy & Security → Open Anyway).
Windows shows SmartScreen once (More info → Run anyway). The install steps are in docs/DESKTOP-APP.md.
