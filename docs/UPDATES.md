# New version pop-up

When a new version of Lumen has been deployed, the owner sees a small pop-up:

> **A new version of Lumen is ready.**
> [ Update now ]  [ Later ]

## Behaviour

- **Finding updates.** The app checks for a new version:
  - on launch,
  - when it comes back to the foreground (`visibilitychange` to visible),
  - every 30 minutes while open.

  Each check calls `registration.update()`.
- **When the pop-up appears.** The new service worker installs and caches the new shell, but it waits:
  remove the unconditional `self.skipWaiting()` from `install` in `web/public/sw.js`. The pop-up appears
  when a worker reaches `waiting` (`registration.waiting` on load, or `updatefound` → `statechange` to
  `installed` while a controller exists).
  - The very first install, with no controller yet, still activates at once and shows no pop-up.
- **Update now.**
  - The app posts `{ type: 'SKIP_WAITING' }` to the waiting worker.
  - The worker calls `skipWaiting()`.
  - On `controllerchange` the page reloads once, guarded against reload loops.
  - The current route is kept.
  - Success sound.
- **Later.**
  - The pop-up closes.
  - It comes back the next time the app is opened, or after 6 hours, whichever is first. The snooze is
    stored per version in `localStorage` (`lumen.update.snooze` = `{ version, until }`).
  - The new version also takes over by itself the next time every Lumen window is closed. That is
    normal service-worker behaviour; nothing is forced.
- **Never interrupt an edit.** While a Plan gesture or an unfinished Plan drawing is in progress, the
  owner is typing in a field, an unsaved layout save is pending, or a dialog is open, the pop-up waits
  until it is clear. It also waits while the Plan page is open, so it never covers the Plan's sheet or
  inspector. It appears only once the build's version is known, so Later always snoozes that version.
  It never shows together with the welcome card: the card steps aside while the pop-up is up.
- **More than one Lumen window.** If another window already updated, Update now here simply reloads
  this window onto the new version.
- **Look.**
  - A glass card, bottom-centre above the tab bar on phones and bottom-right on desktop.
  - It doesn't block the 3D view.
  - Text is at a 7-year-old's reading level.
  - Both buttons are at least 48 px. **Update now** is primary, **Later** is secondary.
  - Focus moves to **Update now**, but only when nothing else has focus, so a key meant for the page
    never presses it. Escape means Later while focus is in the pop-up (an Escape the Plan uses never
    counts). It is announced politely (`role="status"`).
  - The cursor stays the default arrow.
- **Settings → Help** gains a **Check for updates** button. It says "You have the newest version"
  (success sound), shows the same pop-up, or, when it could not check (offline, or no service worker in
  this window), "Couldn't check right now. Are you online? Try again later." (error sound). Settings → Me shows the version, using the build stamp from `vite.config.ts`.
- **Demo and dev.** No service worker in dev, so no pop-up. Tests drive it with a fake registration.

## Tests

- **Unit:** the snooze logic, the reload-loop guard, and the gating logic ("wait while editing").
- **e2e:** a production preview with two builds is impractical, so stub `navigator.serviceWorker`. Check
  that:
  - the pop-up shows,
  - Later hides it and stores the snooze,
  - Update now posts `SKIP_WAITING` and reloads on `controllerchange`,
  - Help → Check for updates works.
- **sw.js:** a unit test (or the script test) checks that the worker no longer calls `skipWaiting()` on
  install, and does call it on the `SKIP_WAITING` message.
