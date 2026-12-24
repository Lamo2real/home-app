/**
 * Every browser test imports `test` from here, not from '@playwright/test'.
 *
 * Tests must never reach the owner's real Hue lights: Hue allows only 50 000 calls a day for the
 * whole app, and a test that polls the real home can use them all up and lock the owner out
 * (it happened on 2026-12-11). So any request a test did not stub that would go to Hue or to the
 * live Lumen (CloudFront, API Gateway) is refused. Stubs added by a test still win: their routes
 * are registered later, and Playwright asks the newest route first.
 */
import { test as base } from '@playwright/test';

export * from '@playwright/test';

/** Hosts that lead, directly or through Lumen's live server, to the owner's real lights. */
export const REAL_HUE = /(^|\.)meethue\.com$|\.cloudfront\.net$|\.execute-api\.[a-z0-9-]+\.amazonaws\.com$/;

/** The map's free server (docs/STREET.md "From the map"): a spec that stubs no answer gets an empty map. */
const REAL_MAP = 'https://overpass-api.de/**';

export const test = base.extend<{ noRealHue: void; startInside: void; noPointerLock: void; tipsSeen: void; noPhotos: void }>({
  /**
   * The mouse lock while walking (docs/WALK.md "Moving") is the browser's own: headless Chromium refuses it on macOS
   * and grants it on Linux (GitHub's runners), then lets go or keeps it as it likes. So no spec leans on it: every page
   * starts without `requestPointerLock`, and walking uses the hover look, as in a browser that can't lock. A spec that
   * tests the lock stubs it with `stubPointerLock` (helpers.ts), which sets `__lumenLockStub` so this leaves it be.
   */
  noPointerLock: [
    async ({ context }, use) => {
      await context.addInitScript(() => {
        if ((window as unknown as { __lumenLockStub?: boolean }).__lumenLockStub) return;
        delete (Element.prototype as Partial<Element>).requestPointerLock;
      });
      await use();
    },
    { auto: true },
  ],
  /**
   * Lumen opens on the whole building when the home has one (docs/BUILDING.md), and the demo home does. Specs open
   * inside the home, as they always have; a spec that sets `lumen.startView` itself (building.spec.ts) keeps it.
   * Home's opening (docs/BUILDING.md "Opening Home") is off too, unless a spec sets `lumen.intro` itself
   * (home-show.spec.ts sets 'on').
   * So is the 3D street (docs/STREET.md): a browser without a graphics card, as on GitHub's runners, draws none anyway,
   * and a Mac with one then sees the same. A spec that wants it sets `lumen.street` itself (street.spec.ts sets 'on').
   */
  startInside: [
    async ({ context }, use) => {
      await context.addInitScript(() => {
        if (!localStorage.getItem('lumen.startView')) localStorage.setItem('lumen.startView', 'home');
        if (!localStorage.getItem('lumen.intro')) localStorage.setItem('lumen.intro', 'off');
        if (!localStorage.getItem('lumen.street')) localStorage.setItem('lumen.street', 'off');
      });
      await use();
    },
    { auto: true },
  ],
  /**
   * The Plan's first-use tips (docs/LAYOUT-EDITOR.md "First-use tips") show once per device. Specs start with them
   * seen, so no tip sits over what they click; plan-tips.spec.ts sets `lumen.plan.hints` itself and sees them.
   */
  tipsSeen: [
    async ({ context }, use) => {
      await context.addInitScript(() => { if (localStorage.getItem('lumen.plan.hints') === null) localStorage.setItem('lumen.plan.hints', '["plan","bar","many"]'); });
      await use();
    },
    { auto: true },
  ],
  /**
   * The photographs of the home (docs/LOOK.md "Photographs") are taken while nothing else goes on, which is most of a
   * test. Specs leave them out, so the graphics card is free for what they look at; photos.spec.ts sets
   * `lumen.photos` itself and sees them.
   */
  noPhotos: [
    async ({ context }, use) => {
      await context.addInitScript(() => { if (localStorage.getItem('lumen.photos') === null) localStorage.setItem('lumen.photos', 'off'); });
      await use();
    },
    { auto: true },
  ],
  noRealHue: [
    async ({ context }, use) => {
      await context.route(
        (url) => REAL_HUE.test(url.hostname),
        (route) => route.abort('blockedbyclient'),
      );
      await context.route(REAL_MAP, (route) => route.fulfill({ json: { elements: [] } }));
      await use();
    },
    { auto: true },
  ],
});
