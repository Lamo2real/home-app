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

export const test = base.extend<{ noRealHue: void; startInside: void }>({
  /**
   * Lumen opens on the whole building when the home has one (docs/BUILDING.md), and the demo home does. Specs open
   * inside the home, as they always have; a spec that sets `lumen.startView` itself (building.spec.ts) keeps it.
   */
  startInside: [
    async ({ context }, use) => {
      await context.addInitScript(() => { if (!localStorage.getItem('lumen.startView')) localStorage.setItem('lumen.startView', 'home'); });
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
      await use();
    },
    { auto: true },
  ],
});
