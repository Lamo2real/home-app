# Lumen — repo map (read this first)

Lumen is a 3D smart-home PWA for Philips Hue. It is an npm workspace with one member, `web/`. The Python API, Terraform, the Tauri desktop app and the scripts each have their own tooling. Node 22 or newer, Python 3.13 (uv), Terraform ~1.15, Rust stable.

## Top level
- `CONTRACT.md` — **the contract** (v1 to v1.21). §2 HomeState, §3 Commands, §4 Scenes, §5 HomeLayout, §6 Engine API, §7 HTTP API and error shape, §8 runtime config, then dated version addenda. Change it first.
- `shared/contract.ts` — TS types for the contract, imported by web (`../../../shared/contract`). The Python mirror is `api/src/home_api/models.py` (pydantic).
- `PRODUCT.md` — product purpose, users, principles, accessibility. `README.md` — overview and dev quickstart.
- `docs/` — one spec per feature: HUE, MOTION (how the app moves), LAYOUT-EDITOR, LAYOUT-IMPORT (607 lines; API, cost guards, phone camera), LIVE-SUN, LIGHT-TYPES, TIME-AND-LOCATION, DAYLIGHT (lights follow the daylight), MODES (the owner's light modes), WALK (walk inside a room like in a game: seen from behind, or through your own eyes), WINDOW-VIEWS (photos out of the windows, seen while walking), BUILDING (the building around the home and the fly-in), PEOPLE (the owner adds people; one home each), GETTING-STARTED (the first-run checklist, help and the new-person demo), SIGNUP (anyone can sign up; the emails tick, the gate, the list), TOUR (the home tour at `/tour` and the app-wide blueprint look: tokens, type, grid), INSTALL-AND-SETTINGS, UPDATES, SOUNDS-AND-CURSOR, DESKTOP-APP, DEPLOY. `docs/drawings/` holds the UI spec sheets and motion HTML (`tour.html` is UI-TOUR-001). Code comments cite these as `docs/X.md "Section"`.
- `.github/workflows/` — `ci.yml` (checks: e2e matrix, static, desktop), `deploy.yml` (calls ci, then deploys), `desktop.yml` (builds the installers).
- `.claude/launch.json` — dev server preview config `web` (port 5173).
- `review/`, `web/review/`, `web/test-results/`, `*/dist`, `api/build` — gitignored output (e2e screenshots, traces, builds). Ignore them.

## web/ (Vite + React 19 + three.js, no router lib, no state lib)
- `src/main.tsx` — boot, install-prompt capture, mounting.
- `src/state/store.ts` (1280) — the single app store (`useSyncExternalStore`): status, home, layout, scenes, sky pref, polling and Hue-busy retry, undo history. Open it for any app-state or data-flow change.
- `src/state/live.ts` — Live sky state derived from site, weather and sun.
- `src/providers/` — `types.ts` (the `Provider` interface and `ProviderError(code, message, status)`), `hue-api.ts` (the real backend client), `demo.ts` (demo home and site).
- `src/auth/auth.ts` — in-app Cognito sign-in (direct user-pool API).
- `src/engine/` — three.js renderer.
  - `index.ts` (2070) — Engine class: public API (CONTRACT §6), sky modes, quality, the ground grid (`grid` option) and `house.tour` (CONTRACT v1.17).
  - `build.ts` (1158) — meshes for walls, floors, furniture, fixtures and shadow stand-ins.
  - `layout-view.ts` (402) — diffs the layout so only changed parts are rebuilt.
  - `sun.ts` — engine-side Live sun lighting. `window-views.ts` — the photo backdrops outside the windows.
  - `building.ts` — the building around the home: floors, windows, roof, the navy ground plate, the photo from above (docs/BUILDING.md).
  - `blueprint.ts` — the tour's blueprint look: shared unlit materials, edge lines, the ground grid, the building's plate and grid, the ring (docs/TOUR.md).
  - `walk-rig.ts` — you and the camera behind you while walking, frame by frame; `avatar.ts` — the figure, behind a small interface so a character from a file can take its place (docs/WALK.md).
  - `demo-layout.json` — the demo home.
- `src/lib/` — pure logic, mostly tested in `web/test`.
  - `layout-edit.ts` (1762) — every pure HomeLayout edit op, validation, geometry, History. Open it for any wall, room, furniture or lamp CRUD.
  - `catalog.ts` — light types and furniture catalog, and each piece as it is drawn (`furnitureParts`: what you walk into).
  - `scenes.ts` — built-in scenes. `modes.ts` — the owner's light modes (editor draft, ideas). `placement.ts` — match Hue lights to lamps. `color.ts` — kelvin, mirek, xy to RGB.
  - `sun.ts` (475) — solar position and light colour.
  - `geocode.ts`, `places.ts` — address search, place names.
  - Layout import: `layoutImport.ts` (API client), `import-image.ts` (re-encode, PDF, HEIC), `import-merge.ts`, `import-scale.ts`, `import-store.ts`, `import-flow.ts`.
  - Photo tour: `shot-planner.ts`, `phone-pairing.ts`, `photo-attempt.ts`, `timeout.ts`.
  - Install and updates: `install.ts` (411), `nudge.ts`, `downloads.ts`, `update.ts`, `version.ts`.
  - Home tour (docs/TOUR.md): `tour.ts` (steps, room accents, room numbers, light and sun, card choice), `tour-shots.ts` (shot times and curves), `tour-play.ts` (autoplay clock, keys, swipe, layout sizes).
  - `snap.ts` — smart snapping on the Plan (corners, ends, wall faces, guides) and stretching a strip by one end (docs/LAYOUT-EDITOR.md "Smart snapping").
  - `multi.ts` — many at once on the Plan: box picking, move, copy and paste, line up, space evenly (docs/LAYOUT-EDITOR.md "Many at once").
  - `arrange.ts` — layers (show, hide, lock a kind), lock one thing, groups, to the front and back (docs/LAYOUT-EDITOR.md "Layers, lock and groups").
  - `first-hints.ts` — the Plan's first-use tips, once per device (docs/LAYOUT-EDITOR.md "First-use tips").
  - `plan-actions.ts` — the Plan's bar next to the selection, its menu and the keys sheet: lists and placement (docs/LAYOUT-EDITOR.md "The bar, the menu and the keys").
  - `motion.ts` — motion rules (lamp bloom, sliding highlights; docs/MOTION.md). `walk.ts` — walking inside a room: start spot, steps, walls, doors, furniture (docs/WALK.md). `third-person.ts` — walking seen from behind: speeding up, turning, strides, where the camera may be, what is in between; `gait.ts` — how the figure moves its body (docs/WALK.md "Seen from behind", "The figure"). `window-views.ts` — views out of the windows: guide, blend, cache (docs/WINDOW-VIEWS.md). `building.ts` — the building from OpenStreetMap (Overpass), metres ↔ plan, placing the home in it. `aerial.ts` — the Esri photo from above (tiles, credits). `people.ts` — People checks and words. `invite.ts` — the invite link. `account.ts` — forget the last account's things. `sound.ts` — click sounds. `activity.ts` — "busy" gate for pop-ups. `hotspots.ts` — lamp button layout.
- `src/ui/` — React components.
  - `Shell.tsx` — tabs and routing by path. `Stage.tsx` (650) — engine lifecycle, the 3D view and its room tags. `Tour.tsx` and `tour-charts.tsx` — the home tour's HUD, card, charts, legend and controls (docs/TOUR.md). `Pages.tsx` — Rooms and Scenes pages.
  - `Plan.tsx` (504) — the Plan tab container. `Inspector.tsx` — light panel. `GetApp.tsx` (557) — download page.
  - `settings/People.tsx` — Settings → People (docs/PEOPLE.md). `setup/Checklist.tsx` — Settings → Getting started and the Home chip (docs/GETTING-STARTED.md; the pure logic is `lib/setup.ts`). `ModeEditor.tsx` — the light mode editor (docs/MODES.md). `Walk.tsx` — the walk view's dot, hint, camera button and phone stick (docs/WALK.md). `BuildingMap.tsx` — the Leaflet map in Settings → Your building.
  - Also: `SignIn`, `Welcome`, `UpdatePrompt`, `TimeOfDayMenu`, `SkyReadout`, `LocationSettings`, `HomeMap` (leaflet), `context.tsx`.
  - `ui/plan/PlanCanvas.tsx` (1618) — 2D editor canvas: pointer gestures, drawing, dragging, snapping. `ui/plan/PlanPanel.tsx` (848) — side panel and phone sheet for editing the selected element. `ui/plan/fields.tsx` — length and degree inputs. `ui/plan/SelectionBar.tsx` — the bar next to the selection, the menu, the keys sheet. Smaller files: labels, lamps, viewport, input, NorthCompass, types.
  - `ui/import/ImportPage.tsx` (683) — the "Use my own floor plan" flow. Steps: TourStep, PhoneTour, ReviewStep, PlanImage, MiniPlan, QrCode, OwnPlanControls. Also RoomPhotosPage and WindowViewsPage (`/plan/window`).
  - `ui/settings/` — `routes.ts` (the screen list), `SettingsPage.tsx`, `Screens.tsx` (435, every settings screen and the plain-words error text), `BuildingScreen.tsx` (Your building), `People.tsx` (owner only), `ConfirmDialog.tsx`, `Sounds.tsx`, `headings.tsx`.
  - `ui/snap/SnapPage.tsx` — the phone page at `/snap#code`, with no sign-in.
- `src/styles/app.css` (2600) — all CSS in one file (the tokens, and the sections "blueprint look" and "tour").
- `public/sw.js` — service worker, stamped by `sw-stamp.ts`. Also manifest, icons, store screenshots. `scripts/icons.mjs` renders the PNG icons.
- `test/*.test.ts` — vitest with jsdom, one file per module, named after it (`layout-edit.test.ts`, `store-*.test.ts`, `engine-*.test.ts`). `test/fake-provider.ts` holds the shared fakes (`light`, `hueHome`, `FakeHue`, `deferred`); `test/helpers.ts` shared setup (`hueStore`).
- `e2e/*.spec.ts` — Playwright against `vite build && vite preview` on :4173. Projects: iphone-17 (webkit), macbook-14, macbook-16, monitor-32. **Always import `test` from `e2e/test.ts`**, which refuses any unstubbed call to meethue.com, CloudFront or API Gateway. Shared spec helpers (`homeFor`, `openHome`, `goTo`, `settled`, `jpegSize`, `sounds`, `isPhone`) live in `e2e/helpers.ts` — reuse them instead of copying. Specs save screenshots to `review/`.

## api/ (Python 3.13 Lambda, aws-lambda-powertools, pydantic, httpx, uv)
- `src/home_api/app.py` — Lambda `handler`. Mounts the routers and maps errors to `{"error":{"code","message"}}`.
- `errors.py` — `ApiError(status, code, message)`. Raise it from routes for every non-2xx response.
- `routes/` — one router per area: `hue.py`, `layout.py`, `sky.py`, `importer.py`, `pairing.py`, `snap.py`, `system.py`, `rooms.py`, `windows.py`, `users.py` (owner only). `common.py` has `json_response` and the auth user.
- `services.py` — DI container built once per warm container. Tests swap it via `set_services`.
- `config.py` (Settings from env), `store.py` (DynamoDB single table, pk/sk, ttl), `secrets.py` (Secrets Manager plus cache), `sky.py` (Open-Meteo), `users.py`, `clock.py`, `log.py`.
- `homes.py` — whose home a request is about (docs/PEOPLE.md); routes get their services from `routes/common.home(router)`, never `get_services()`. `people.py`, `directory_admin.py` (Cognito admin calls), `accounts.py` (turned-off accounts), `consent.py` (who ticked the emails; the gate; unsubscribe tokens; docs/SIGNUP.md), `mail.py` (the email Lambda).
- `models.py` (344) — pydantic contract models, mirroring `shared/contract.ts`.
- `hue/` — Hue cloud CLIP v2: `client.py`, `cache.py` (shared cache and 429 back-off), `commands.py`, `normalise.py` (CLIP to HomeState), `oauth.py`, `tokens.py`.
- `importer/` — AI layout import on Bedrock Claude.
  - `ai.py` — the model calls.
  - `proposals.py` (557) — tool schemas and validation for what the model returns.
  - `scale.py`, `jobs.py`, `worker.py` (the second Lambda entry point), `store.py`, `photos.py` (S3), `pairing.py`, `limits.py`, `jpeg.py`.
- `daylight/` — lights follow the daylight (docs/DAYLIGHT.md): `model.py` (sun, outdoor lux, weather factor), `plan.py` (per-lamp steps, hands-off), `store.py`, `worker.py` (the scheduled Lambda entry point), `hue_port.py` (its only Hue access, untested on purpose), `status.py`.
- `tests/` — pytest with moto (AWS) and respx (Hue, Open-Meteo). Files are `test_<area>.py`. `conftest.py` blocks every non-local socket and provides `svc`, `aws`, `clock` (FakeClock), `hue`, `meteo`, `event(...)`, `call(ev)` and `USER`.
- `build.sh` — packages the Lambda zip.

## infra/ (Terraform, AWS eu-north-1)
- `api.tf` (Lambda, API Gateway), `daylight.tf` (the 5-minute daylight worker), `auth.tf` (Cognito), `mail.tf` (the email Lambda), `data.tf` (DynamoDB), `site.tf` (S3 and CloudFront), `import.tf` (import bucket, worker, Bedrock IAM), `locals.tf` (route list, CONTRACT §7), `variables.tf`, `outputs.tf`, `versions.tf`.
- `functions/spa-rewrite.js` — CloudFront Function for SPA rewrites.
- `bootstrap/main.tf` (748) — one-time owner setup (state bucket, OIDC deploy role).
- `tests/*.tftest.hcl` and `bootstrap/tests/` — offline plan tests with a mocked provider.

## desktop/ (Tauri 2)
- `src-tauri/src/main.rs` — a window around the live site. `nav.rs` (350) — pure navigation rules, covered by `cargo test`.
- `src/` — offline fallback page. `scripts/` — icon generation.

## scripts/
- `bootstrap-aws.sh`, `create-user.sh`, `enable-people.sh`, `set-hue-client.sh` — owner scripts. `lib/aws-session.sh` is shared.
- `tests/run.sh` — offline tests with a fake `aws` and `terraform` on PATH.

## Commands
| What | Command |
|---|---|
| Web dev | `npm run dev` (root) |
| Web typecheck | `npm run typecheck` (`tsc -p web`) |
| Web unit tests | `npm test` (vitest run), or one file: `cd web && npx vitest run test/layout-edit.test.ts` |
| Web e2e | `cd web && npx playwright test --project=macbook-14 [e2e/plan.spec.ts]` |
| Web build | `npm run build` (tsc, then vite build) |
| Web lint | none configured (no ESLint or Prettier); tsc is the gate |
| API install | `cd api && uv sync --frozen` |
| API lint | `uv run ruff check && uv run ruff format --check` (line length 120) |
| API types | `uv run mypy src` (strict) |
| API tests | `uv run pytest [tests/test_sky.py]` |
| API package | `api/build.sh` |
| Scripts | `scripts/tests/run.sh` |
| Terraform | `terraform fmt -check -recursive infra`; for `infra` and `infra/bootstrap`: `init -backend=false`, `validate`, `test` |
| Desktop | `cd desktop/src-tauri && cargo check --all-targets && cargo test`; app: `cd desktop && npm run dev` |

CI (`ci.yml`) runs all of the above on every PR. Deploy runs it again without the browser tests.

## Conventions
- **Error shape:** the HTTP API always returns `{"error":{"code":"snake_case","message":"Plain sentence."}}` (CONTRACT §7). On the web side this becomes `ProviderError(code, message, status)`, and user-facing text comes from `ui/settings/Screens.tsx` (`hueErrorText`, module-local).
- **Units:** the layout is in metres, brightness 0..100, mirek 153..500 (CONTRACT §1). Import proposals are in centimetres and are converted in `import-merge.ts`.
- **Naming:** web lib files are kebab-case (`layout-edit.ts`), with one camelCase outlier (`layoutImport.ts`). React components are PascalCase `.tsx`. Python modules are snake_case. Tests mirror module names.
- **Test placement:** web unit tests go in `web/test/`, e2e in `web/e2e/`, API tests in `api/tests/`, Terraform tests in `infra/**/tests/`. Logic is kept pure in `src/lib` so vitest can cover it, and components stay thin.
- **Test-only hooks** are exported as `reset*ForTests()`.
- **Comments:** every file starts with a doc comment pointing to its `docs/*.md` section.
- **Hue safety:** no test may reach real Hue or AWS. The socket guard is in `api/tests/conftest.py` and the route guard in `web/e2e/test.ts`. All Hue tests were removed on purpose on 2026-12-12; do not re-add them.
- **AI** runs only through Amazon Bedrock (`anthropic.AnthropicBedrock`), with the IAM role as the only credential.

## Working rules
- Start here, then open only the file the map points to; big files (`layout-edit.ts`, `PlanCanvas.tsx`, `store.ts`, `build.ts`, `app.css`) — grep for the symbol and read that range, not the whole file.
- Try UI changes in demo mode: `npm run dev`, then `http://localhost:5173/?demo=1`. Never sign in to the live site with the owner's Hue linked.
- The repo is public: no secrets, tfstate, `infra/backend.hcl`, home address/coordinates or real photos in commits.
- Branch → PR to `main` → merge when green (no rebase or force-push; merge `main` in). Feature branches are deleted after merge.
