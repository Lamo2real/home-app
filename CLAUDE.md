# Lumen — repo map (read this first)

Lumen is a 3D smart-home PWA for Philips Hue. It is an npm workspace with one member, `web/`. The Python API, Terraform, the Tauri desktop app and the scripts each have their own tooling. Node 22 or newer, Python 3.13 (uv), Terraform ~1.15, Rust stable.

## Top level
- `CONTRACT.md` — **the contract** (v1 to v1.36). §2 HomeState, §3 Commands, §4 Scenes, §5 HomeLayout, §6 Engine API, §7 HTTP API and error shape, §8 runtime config, then dated version addenda. Change it first.
- `shared/contract.ts` — TS types for the contract, imported by web (`../../../shared/contract`). The Python mirror is `api/src/home_api/models.py` (pydantic).
- `PRODUCT.md` — product purpose, users, principles, accessibility. `README.md` — overview and dev quickstart.
- `docs/` — one spec per feature: HUE, MOTION (how the app moves), LAYOUT-EDITOR, LAYOUT-IMPORT (763 lines; API, cost guards, phone camera), LIVE-SUN (the sun, the skies and all the light in 3D), LIGHT-TYPES, TIME-AND-LOCATION, DAYLIGHT (lights follow the daylight), MODES (the owner's light modes), WALK (walk inside a room like in a game: seen from behind, or through your own eyes; and outside on the street), WINDOW-VIEWS (photos out of the windows, seen while walking), BUILDING (the building around the home and the fly-in), PLACE (the owner's private file about the real house and street), STREET (the street around the home), MATERIALS (what the rooms, furniture and lamps are made of), LOOK (how the whole app looks: plaster, keys, photographs, one light), ROOM-PHOTOS (every room keeps its photos), PEOPLE (the owner adds people; one home each), GETTING-STARTED (the first-run checklist, help and the new-person demo), SIGNUP (anyone can sign up; the emails tick, the gate, the list), TOUR (the home tour at `/tour` and its blueprint look, only there), INSTALL-AND-SETTINGS, UPDATES, SOUNDS-AND-CURSOR, DESKTOP-APP, DEPLOY. `docs/drawings/` holds the UI spec sheets and motion HTML (`tour.html` is UI-TOUR-001; `plan-bar.html` and `.png` the Plan's bar, `phone-guide.html` the phone guide). Code comments cite these as `docs/X.md "Section"`.
- `.github/workflows/` — `ci.yml` (checks: e2e matrix, static, desktop), `deploy.yml` (calls ci, then deploys), `desktop.yml` (builds the installers).
- `.claude/launch.json` — dev server preview config `web` (port 5173).
- `review/`, `web/review/`, `web/test-results/`, `*/dist`, `api/build` — gitignored output (e2e screenshots, traces, builds). Ignore them.

## web/ (Vite + React 19 + three.js, no router lib, no state lib)
- `src/main.tsx` — boot, install-prompt capture, mounting.
- `src/state/store.ts` (1408) — the single app store (`useSyncExternalStore`): status, home, layout, scenes, sky pref, polling and Hue-busy retry, undo history. Open it for any app-state or data-flow change.
- `src/state/live.ts` — Live sky state derived from site, weather and sun.
- `src/providers/` — `types.ts` (the `Provider` interface and `ProviderError(code, message, status)`), `hue-api.ts` (the real backend client), `demo.ts` (demo home and site).
- `src/auth/auth.ts` — in-app Cognito sign-in and sign-up (direct user-pool API).
- `src/engine/` — three.js renderer. `home.ts` is what Home loads of it, apart from the rest of the app; `home-cut.ts` cuts the open home's walls down like a model's.
  - `index.ts` (3653) — Engine class: public API (CONTRACT §6), camera, sky modes, quality, walking, the ground grid (`grid` option) and `house.tour`. It hands the work to the files below.
  - `build.ts` (736) — meshes for floors, walls, ceilings, furniture, fixtures and shadow stand-ins.
  - `layout-view.ts` (455) — diffs the layout so only changed parts are rebuilt.
  - `camera-fit.ts` — how far back the camera stands. `steady-orbit.ts` — the controls, at rest at the ends of their zoom. `compile-wait.ts` — shaders ready before the fly-in.
  - `sun.ts` — the Live sky applied and the sun's shadow box. `window-views.ts` — the photo backdrops outside the windows. `mirrors.ts` — the real reflection in a mirror while you walk.
  - `lod.ts` (fewer triangles for what is far away), `sectors.ts` (draws only the side of the street and building the camera looks at), `thresholds.ts` (the oak strip where two floors meet), `unpack-known.ts` (keeps how pictures are read, so a first visit does not stall).
  - `light/` — all the light (docs/LIVE-SUN.md). `home-light.ts` (599) runs it; `moods.ts`, `skies.ts` and `sky.ts` the moods and prepared skies; `rooms.ts` and `plan-map.ts` the light in each room; `shaders.ts` (517) and `shared.ts` what every surface's shader does and its numbers; `still.ts` (624) the still view; `contact.ts` and `caster.ts` shadows; `surfaces.ts` the house and the ground; `glass.ts` window glass; `cut.ts` the fly-in's cut; `flame.ts` a candle or a fire in the picture; `pace.ts` slow devices; `warm.ts` the first visit; `no-card.ts` no graphics card; `index.ts` what the rest of the 3D scene uses of the light, `materials.ts` how a material joins it; `bounce.ts`, `bounce-rays.ts` and `bounce.worker.ts` the light that bounces; `quick.ts` and `shadow-ready.ts` a first visit's picture and shadow shaders; `backlight.ts` a TV's strip on the wall, `pools.ts` the yard walls at night, `street-glow.ts` what a lit street sends back up, `ease.ts` easing helpers.
  - `materials/` — `palette.ts` (every material), `library.ts` (their pictures and the loading queue), `shapes.ts` (`Kit`, which puts a piece together), `uv.ts` (pictures in real size), `files.ts` (written by a script: do not edit).
  - `furniture/` — `pieces.ts` (716, every kind of furniture), `models.ts` and `pack.ts` (real models), `lamps.ts`, `mirror.ts`, `context.ts` (what stands round a piece), `wall-plan.ts` and `wall-dressing.ts` (tiles, towels, frames, curtains and pictures on the walls: where, and drawn).
  - `pictures/` — pictures in the graphics card's own small formats, made in a worker: `squeeze.ts` asks, `squeeze.worker.ts` runs, `encode.ts` writes the formats.
  - `building.ts` — the building around the home, its place and the photo from above (docs/BUILDING.md).
  - `house/` — the house itself, from a HouseSpec: `build.ts` (723, its shapes), `material.ts` (733), `auto.ts` (a house without a spec), `demo-house.ts`, `front.ts` (the home's own front), `section.ts` (the cut floor), `mesh.ts`, `pictures.ts`, `index.ts` (one house ready to draw), `low-roof.ts` (the open house's roof), `rings.ts` (its outline moved in and out), `shops.ts` (ground-floor shops), `sun-map.ts` (sun on the yard walls seen from a window).
  - `street/` — the street (docs/STREET.md): `in-home.ts` (joins it to the home), `index.ts` (`createStreet`), `houses.ts` (702), `ground.ts`, `trees.ts`, `crowd.ts` (trees, cars, lamps in numbers), `far.ts`, `light.ts` and `maps.ts` (its light), `fronts.ts` (shop fronts, doors, garages and signs on ground floors), `shop-glass.ts` (what is seen behind a shop's panes), `sign-sheet.ts` (the one sheet of letters for every sign), `clear.ts` (houses in the way), `keep.ts` (nothing of it in your home), `levels.ts` (how finely), `demo.ts` (the sample street), `assets.ts`, `pack.ts`, `shapes.ts`, `solid.ts`, `sky-dome.ts`, `paint.ts` (what makes a car a car), `traffic.ts` (the few cars on their way).
  - `photo/` — photographs of the home for the cards (docs/LOOK.md "Photographs"): `studio.ts`, `set.ts`, `prints.ts`. `ui-hooks.ts` — `house.ui`, what the interface asks of the engine.
  - `walk-rig.ts` — you and the camera behind you, frame to frame. `walk-open.ts` — walls and furniture that open for the camera. `walk-hide.ts` — leaves out what walls hide. `walk-outline.ts` — the line round the lamp you can switch.
  - `avatar.ts` — the figure built from code. `person.ts` — the person from a file (`person-file.ts` reads it, `person-reach.ts` his arm, `person-shadow.ts` his shadow).
  - `blueprint.ts` — the tour's blueprint look: shared unlit materials, edge lines, the ground grid, the building's plate and grid, the ring (docs/TOUR.md).
  - `demo-layout.json` — the demo home.
- `src/lib/` — pure logic, mostly tested in `web/test`.
  - `layout-edit.ts` (2002) — every pure HomeLayout edit op, validation, geometry, History. Open it for any wall, room, furniture or lamp CRUD.
  - `catalog.ts` — light types and furniture catalog, and each piece as it is drawn (`furnitureParts`: what you walk into), and the tops a table lamp stands on (`TOPS`).
  - `bulbs.ts` — one lamp with several Hue bulbs: which lights a lamp on the plan holds (docs/HUE.md "One lamp, several bulbs").
  - `scenes.ts` — built-in scenes. `ready-scenes.ts` — the other ready-made ones and every scene there is to pick; `scene-colours.ts` — the colours a lamp can take from scenes. `modes.ts` — the owner's light modes (editor draft, ideas). `placement.ts` — match Hue lights to lamps. `color.ts` — kelvin, mirek, xy to RGB.
  - `sun.ts` (475) — solar position and light colour.
  - `power-up.ts` — the power-cut setting for many lamps: each sent what it can do, a part at a time (CONTRACT.md "v1.29").
  - `geocode.ts`, `places.ts` — address search, place names.
  - Layout import: `layoutImport.ts` (API client), `import-image.ts` (re-encode, PDF, HEIC), `import-merge.ts`, `import-scale.ts`, `import-store.ts`, `import-flow.ts`.
  - Photo tour: `shot-planner.ts`, `phone-pairing.ts`, `photo-attempt.ts`, `timeout.ts`.
  - Install and updates: `install.ts` (404), `phone-guide.ts` (the taps for each phone and browser), `nudge.ts`, `downloads.ts`, `update.ts`, `version.ts`.
  - Home tour (docs/TOUR.md): `tour.ts` (steps, room accents, room numbers, light and sun, card choice), `tour-shots.ts` (shot times and curves), `tour-play.ts` (autoplay clock, keys, swipe, layout sizes).
  - `snap.ts` — smart snapping on the Plan (corners, ends, wall faces, guides) and stretching a strip by one end (docs/LAYOUT-EDITOR.md "Smart snapping").
  - `clash.ts` — every wall, piece and lamp as solid boxes and which of them meet; `fit.ts` — what a change that would put one inside another becomes: moved clear, or refused (docs/LAYOUT-EDITOR.md "Nothing overlaps"). `counter.ts` — a kitchen counter's run, cupboards and hood, for the drawing and the clash boxes.
  - `multi.ts` — many at once on the Plan: box picking, move, copy and paste, line up, space evenly (docs/LAYOUT-EDITOR.md "Many at once").
  - `arrange.ts` — layers (show, hide, lock a kind), lock one thing, groups, to the front and back (docs/LAYOUT-EDITOR.md "Layers, lock and groups").
  - `neat.ts` — makes a plan neat: wall ends, corners and pieces put straight and flush (docs/LAYOUT-EDITOR.md).
  - `first-hints.ts` — the Plan's first-use tips, once per device (docs/LAYOUT-EDITOR.md "First-use tips").
  - `plan-actions.ts` — the Plan's bar next to the selection, its menu and the keys sheet: lists and placement (docs/LAYOUT-EDITOR.md "The bar, the menu and the keys").
  - Walking (docs/WALK.md): `third-person.ts` (808, how you speed up and turn, and where the camera behind you is), `walk-walls.ts` (what opens for it), `walk-seen.ts` (what walls hide), `walk-aim.ts` (which lamp you mean), `walk-map.ts` (the small map), `walk-pad.ts` (a game controller), `gait.ts` (how the body moves), `footsteps.ts`. Outside (docs/WALK.md "Outside"): `street-walk.ts` (what is solid on the street, the ground, the start), `street-sizes.ts` (sizes of the street's things, shared with `engine/street`), `street-ground.ts` (the height of the ground as drawn and walked), `keypad.ts` (what is on a code pad's keys).
  - The house and the street: `house-spec.ts` (what a house looks like, as data), `facade.ts` (window bays, the entrance), `flight.ts` (the fly-in's path), `home-show.ts` (Home's opening), `demo-ground.ts`, `street-spec.ts` (a street as data), `street-osm.ts` (one from the map), `street-source.ts` (which street stands), `sign-text.ts` (what a sign says, its check and the sheet's maths), `stroke-letters.ts` (letters as lines, for names on the home's own house), `street-yes.ts` (the owner's yes to asking the map), `place.ts` and `place-file.ts` (the place pack, docs/PLACE.md), `place-auto.ts` (saving your place finds your building; docs/BUILDING.md), `seat-home.ts` (the home drawn against its building's outside wall).
  - Photographs (docs/LOOK.md "Photographs"): `photo-plan.ts` (what each shows), `photo-spot.ts` and `photo-rays.ts` (where the camera stands), `photo-sky.ts`, `photo-store.ts`, `photo-cache.ts`, `photo-small.ts` (a smaller copy for small cards), `scene-aim.ts` (which part of a scene's photograph a low key shows). `make-room.ts` — the picture steps out from under a panel. `room-sight.ts` — which room each spot of the picture shows. `keep-last.ts` — the last answer again while nothing changed. `moving-light.ts` — candle, fire and the other effects: how each looks and moves (docs/LIVE-SUN.md "Moving light").
  - The Plan's look: `plan-look.ts` (566), `plan-floors.ts`, `plan-light.ts`, `plan-tops.ts` (furniture from above; its list `plan-tops.json` is written by a script).
  - Room photos (docs/ROOM-PHOTOS.md): `room-photos.ts`, `room-check.ts` (wall and corner checks), `save-photos.ts` (save to the phone).
  - `motion.ts` — motion rules (lamp bloom, sliding highlights; docs/MOTION.md). `walk.ts` — walking inside a room: start spot, steps, walls, doors, furniture (docs/WALK.md). `window-views.ts` — views out of the windows: guide, blend, cache (docs/WINDOW-VIEWS.md). `building.ts` — the building from OpenStreetMap (Overpass), metres ↔ plan, placing the home in it. `aerial.ts` — the Esri photo from above (tiles, credits). `people.ts` — People checks and words. `invite.ts` — the invite link. `account.ts` — forget the last account's things. `rooms-from-hue.ts` — a home drawn from the Hue rooms, and whether the plan is still the example one. `find-lamps.ts` — the rules of looking for new lamps. Scan a lamp (docs/HUE.md "Scan a lamp"): `hue-qr.ts` (what the code on a lamp says), `qr-read.ts` (reads it from a picture: the browser's own reader, else `qr-library.ts` with its worker and `qr-text.ts`). `unsent.ts` — a floor plan change not saved yet, kept on the device. `boot-config.ts` — reads `/config.json`, or the last one that worked. `consent.ts` — the emails tick (docs/SIGNUP.md). `home-history.ts` — the browser's Back on Home. `sound.ts` — click sounds. `pointer.ts` — keeps the arrow where CSS can't. `activity.ts` — "busy" gate for pop-ups. `hotspots.ts` — lamp button layout. `credits.ts` — reads the root CREDITS.md. `storage.ts` — browser storage that never throws.
- `src/ui/` — React components.
  - `Shell.tsx` — tabs and routing by path. `Stage.tsx` (916) — engine lifecycle, the 3D view and its room tags. `Tour.tsx` and `tour-charts.tsx` — the home tour's HUD, card, charts, legend and controls (docs/TOUR.md). `Pages.tsx` — Rooms and Scenes pages. `HomeShow.tsx` — Home's opening. `RoomView.tsx` — a room on Home.
  - `Plan.tsx` (778) — the Plan tab container. `Inspector.tsx` — light panel. `GetApp.tsx` (563) — download page.
  - `settings/People.tsx` — Settings → People (docs/PEOPLE.md). `setup/Checklist.tsx` — Settings → Getting started and the Home chip (docs/GETTING-STARTED.md; the pure logic is `lib/setup.ts`). `ModeEditor.tsx` — the light mode editor (docs/MODES.md). `Walk.tsx` — the walk view's dot, lamp name, hint, buttons and phone stick (docs/WALK.md); `WalkMap.tsx` its small map, `WallSheet.tsx` fix a wall from inside, `walk-pad.ts` the controller. `useStreet.ts` — hands the engine the street and the weather. `BuildingMap.tsx` — the Leaflet map in Settings → Your building.
  - `ConsentGate.tsx` — the screen that asks for the emails tick. `TermsPage.tsx` (`/terms`) and `UnsubscribePage.tsx` (`/unsubscribe#t=…`) — the two pages with no sign-in, chosen in `main.tsx` like `/snap`; `TermsLink.tsx` the link under the box (docs/SIGNUP.md). `home-keys.ts` — Back and the keyboard on Home. `home/CalmBar.tsx` — an upright phone's Home: one bar, and the sheets it opens (docs/LOOK.md "A calm Home"). `PhoneGuide.tsx` — put Lumen on the Home Screen, tap by tap.
  - Also: `SignIn`, `Welcome`, `UpdatePrompt`, `TimeOfDayMenu`, `SkyReadout`, `LocationSettings`, `HomeMap` (leaflet), `context.tsx`.
  - `ui/look/` — the light on the interface and the photographs (docs/LOOK.md): `light.ts` and `ui-light.ts` (one light), `glow.ts` (a lamp's true light), `photos.ts` (when photographs are made), `make-room.ts`, `places.ts` (room names never cover a lamp), `words.ts`. `ui/parts/` — `Photo`, `lamp`, `room`, `LampSign` (the sign for each kind of lamp): parts the pages share.
  - `LampsNote.tsx` — the example-home card and the note about lamps that are not on the plan. `settings/FindLamps.tsx` — Find new lamps (docs/HUE.md "Finding new lamps"). `ScanFlow.tsx` — Scan a lamp, from the code to its place on the plan; `ScanLamp.tsx` its camera sheet.
  - `lamp/Bulbs.tsx` — the lamps in this one, in a lamp's panel; `lamp/JoinLamps.tsx` — join several lamps into one (docs/HUE.md "One lamp, several bulbs"; the rules are `lib/join-lamps.ts`; `TickRow.tsx` and `use-blink.ts` are its rows). `automations/WhichLamps.tsx` — which lamps a schedule lights, turns off or leaves (docs/AUTOMATIONS.md).
  - `AutoKey.tsx` — the Automatic key on Home and its sentence; `useDaylight.ts` its settings and status; `lamp/HeldNote.tsx` a lamp set by you, and giving it back (docs/DAYLIGHT.md "Automatic").
  - `use-card-step.ts` — Back closes a form that took a page's place (a Clock form, Change room). `room/ButtonDoes.tsx` — change what a button does; `room/PhoneSteps.tsx` — Put a button on my phone (docs/SHORTCUTS.md). `lamp/SceneColours.tsx` — the colours of the scene that is on, in a lamp's panel.
  - `ui/plan/PlanCanvas.tsx` (2153) — 2D editor canvas: pointer gestures, drawing, dragging, snapping. `ui/plan/PlanPanel.tsx` (1030) — side panel and phone sheet for editing the selected element. `ui/plan/fields.tsx` — length and degree inputs. `ui/plan/SelectionBar.tsx` — the bar next to the selection, the menu, the keys sheet. `look.tsx`, `lightmap.ts`, `textures.ts` — the picture look. Smaller files: labels, lamps, viewport, input, NorthCompass, types.
  - `ui/plan/NeatPlan.tsx` — make the plan neat: the key and what it would change (`lib/neat.ts`).
  - `ui/import/ImportPage.tsx` (909) — the "Use my own floor plan" flow. Steps: TourStep, PhoneTour, ReviewStep, PlanImage, MiniPlan, QrCode, OwnPlanControls. Also RoomPhotosPage and WindowViewsPage (`/plan/window`).
  - `ui/settings/` — `routes.ts` (the screen list), `SettingsPage.tsx`, `Screens.tsx` (562, every settings screen and the plain-words error text), `BuildingScreen.tsx` (Your building), `PlaceFile.tsx` and `StreetAround.tsx` (its cards for the place file and the street), `Credits.tsx`, `PlaceFinding.tsx` with `HouseQuestions.tsx` (saving your place finds the building; the rules are `lib/place-auto.ts`), `Daylight.tsx`, `People.tsx` (owner only), `ConfirmDialog.tsx`, `Sounds.tsx`, `headings.tsx`, `DemoAgain.tsx` (begin the demo anew).
  - `ui/settings/MyDay.tsx` and `DayCircle.tsx` — My day: the owner's light through the day on a 24-hour circle (docs/DAYLIGHT.md "My day"; the sums `lib/cycle.ts`, the circle's geometry `lib/day-circle.ts`).
  - `ui/settings/LampPick.tsx` — pick which lamps Automatic may use (docs/DAYLIGHT.md).
  - `ui/snap/SnapPage.tsx` — the phone page at `/snap#code`, with no sign-in.
- `src/styles/` — one file per part, brought in by `app.css`: `light.css` (the tokens and the one light), `base.css`, `parts.css` (keys, plates, switches), `shell.css`, `home.css`, `my-lights.css`, `pages.css`, `modes.css`, `settings.css`, `maps.css`, `plan.css` (554), `import.css`, `account.css`, `motion.css`, `tour.css` (the blueprint look). `walk-play.css` comes with `ui/Walk.tsx`; the rest of walking is in `app.css`. `respond.css` — what answers hover and press, since the arrow never changes.
- `public/sw.js` — service worker, stamped by `sw-stamp.ts`. Also manifest, icons, store screenshots. `public/assets/` — pictures, models and skies, each folder with its credits. `scripts/` — `icons.mjs` renders the PNG icons, `pack-room-assets.mjs` the rooms' files, `person.mjs` the person's, `plan-tops.mjs` the furniture seen from above (with its page `plan-tops-page.ts`), `person-folds.mjs` and `person-face.mjs` the person's clothes, face and hair.
- `test/*.test.ts` — vitest with jsdom, one file per module, named after it (`layout-edit.test.ts`, `store-*.test.ts`, `engine-*.test.ts`). `test/fake-provider.ts` holds the shared fakes (`light`, `hueHome`, `FakeHue`, `deferred`); `test/helpers.ts` shared setup (`hueStore`); `files.ts`, `street-files.ts` and `stylesheet.ts` read shipped files, `fake-idb.ts` and `street-map.ts` fake IndexedDB and the map's answer.
- `e2e/*.spec.ts` — Playwright against `vite build && vite preview` on :4173. Projects: iphone-17 (webkit), macbook-14, macbook-16, monitor-32. **Always import `test` from `e2e/test.ts`**, which refuses any unstubbed call to meethue.com, CloudFront or API Gateway. Shared spec helpers (`homeFor`, `openHome`, `goTo`, `settled`, `jpegSize`, `sounds`, `isPhone`) live in `e2e/helpers.ts` — reuse them instead of copying. Specs save screenshots to `review/`.

## api/ (Python 3.13 Lambda, aws-lambda-powertools, pydantic, httpx, uv)
- `src/home_api/app.py` — Lambda `handler`. Mounts the routers and maps errors to `{"error":{"code","message"}}`.
- `errors.py` — `ApiError(status, code, message)`. Raise it from routes for every non-2xx response.
- `routes/` — one router per area: `hue.py`, `layout.py`, `sky.py`, `importer.py`, `pairing.py`, `snap.py`, `system.py`, `rooms.py`, `windows.py`, `place.py` (the place pack), `daylight.py`, `consent.py`, `users.py` (owner only). `common.py` has `json_response` and the auth user.
- `services.py` — DI container built once per warm container. Tests swap it via `set_services`.
- `config.py` (Settings from env), `store.py` (DynamoDB single table, pk/sk, ttl), `secrets.py` (Secrets Manager plus cache), `sky.py` (Open-Meteo), `users.py`, `clock.py`, `log.py`.
- `homes.py` — whose home a request is about (docs/PEOPLE.md); routes get their services from `routes/common.home(router)`, never `get_services()`. `people.py`, `directory_admin.py` (Cognito admin calls), `accounts.py` (turned-off accounts), `consent.py` (who ticked the emails; the gate; unsubscribe tokens; docs/SIGNUP.md), `mail.py` (the email Lambda).
- `models.py` (540) — pydantic contract models, mirroring `shared/contract.ts`.
- `hue/` — Hue cloud CLIP v2: `client.py`, `cache.py` (shared cache and 429 back-off), `commands.py`, `normalise.py` (CLIP to HomeState), `oauth.py`, `tokens.py`, `lamps.py` (looking for new lamps, a lamp's room, which lamp a scanned code means).
- `importer/` — AI layout import on Bedrock Claude.
  - `ai.py` — the model calls.
  - `proposals.py` (1056) — tool schemas and validation for what the model returns.
  - `scale.py`, `jobs.py`, `worker.py` (the second Lambda entry point), `store.py`, `photos.py` (S3), `pairing.py`, `limits.py`, `jpeg.py`, `webp.py` (picture sizes), `place.py` (keeps the place pack; docs/PLACE.md).
- `daylight/` — lights follow the daylight (docs/DAYLIGHT.md): `curve.py` (what a lamp gets through the day), `rooms.py` (how much daylight a room gets), `follow.py` (which lamps follow, which are the owner's), `cycle.py` (My day), `switch.py` (a switch pressed in the app while Automatic is on), `model.py` (sun, outdoor lux, weather factor), `plan.py` (per-lamp steps, hands-off), `store.py`, `worker.py` (the scheduled Lambda entry point), `hue_port.py` (its only Hue access, untested on purpose), `status.py`.
- `tests/` — pytest with moto (AWS) and respx (Hue, Open-Meteo). Files are `test_<area>.py`. `conftest.py` blocks every non-local socket and provides `svc`, `aws`, `clock` (FakeClock), `hue`, `meteo`, `event(...)`, `call(ev)` and `USER`.
- `build.sh` — packages the Lambda zip.

## infra/ (Terraform, AWS eu-north-1)
- `api.tf` (Lambda, API Gateway), `daylight.tf` (the 5-minute daylight worker), `auth.tf` (Cognito), `mail.tf` (the email Lambda), `data.tf` (DynamoDB), `site.tf` (S3 and CloudFront), `import.tf` (import bucket, worker, Bedrock IAM), `locals.tf` (route list, CONTRACT §7), `variables.tf`, `outputs.tf`, `versions.tf`.
- `functions/spa-rewrite.js` — CloudFront Function for SPA rewrites.
- `bootstrap/main.tf` (769) — one-time owner setup (state bucket, OIDC deploy role).
- `tests/*.tftest.hcl` and `bootstrap/tests/` — offline plan tests with a mocked provider.

## desktop/ (Tauri 2)
- `src-tauri/src/main.rs` — a window around the live site. `nav.rs` (378) — pure navigation rules, covered by `cargo test`.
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
- Start here, then open only the file the map points to; big files (`layout-edit.ts`, `PlanCanvas.tsx`, `store.ts`, `engine/index.ts`, `third-person.ts`) — grep for the symbol and read that range, not the whole file.
- Try UI changes in demo mode: `npm run dev`, then `http://localhost:5173/?demo=1`. Never sign in to the live site with the owner's Hue linked.
- The repo is public: no secrets, tfstate, `infra/backend.hcl`, home address/coordinates or real photos in commits.
- Branch → PR to `main` → merge when green (no rebase or force-push; merge `main` in). Feature branches are deleted after merge.
