/**
 * The light of the 3D home in a real browser, demo home only (docs/LIVE-SUN.md): the still view gets better and then stops,
 * the skies load under the live site's own security header, a sky that does not load is not missed, a graphics card that
 * loses everything comes back with the same picture, and Home opens without a wash over the rooms.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './test';
import { settled, SHOTS, watchErrors } from './helpers';

/** The live site's header, as infra/site.tf writes it (its own addresses stand for "none here"). */
const CSP = [...readFileSync(new URL('../../infra/site.tf', import.meta.url), 'utf8').split('csp = join("; ", [')[1]!.split('\n  ])')[0]!.matchAll(/^\s*"(.*)",/gm)]
  .map((m) => m[1]!.replace(/\s*\S*\$\{[^}]*\}\S*/g, '')).join('; ');

async function openDemo(page: Page) {
  await page.goto('/?demo=1');
  await expect(page.getByRole('button', { name: /^Time of day:/ })).toBeVisible();
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
}
const frames = (page: Page) => page.evaluate(() => window.__lumen!.frames());
const light = (page: Page) => page.evaluate(() => window.__lumen!.house!.light);

/** The mean colour of the 3D view, without what lies over it, 0..255. */
async function meanColour(page: Page): Promise<number[]> {
  const png = await page.locator('.canvas-host canvas').screenshot({
    animations: 'disabled', style: 'body * { visibility: hidden !important; } .canvas-host canvas { visibility: visible !important; }',
  });
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0, 64, 64);
    const d = g.getImageData(0, 0, 64, 64).data, sum = [0, 0, 0];
    for (let i = 0; i < d.length; i++) if (i % 4 < 3) sum[i % 4]! += d[i]! / 4096;
    return sum;
  }, png.toString('base64'));
}

test('a still view gets better and then stops: nothing is drawn while nothing changes', async ({ page }, info) => {
  const errors = watchErrors(page);
  await openDemo(page);
  await settled(page, 1200, 60_000);
  for (const time of ['night', 'afternoon'] as const) {
    const before = await frames(page);
    await page.evaluate((t) => window.__lumenStore!.setTimeOfDay(t), time);
    await expect.poll(() => frames(page), { timeout: 30_000 }).toBeGreaterThan(before);
    await settled(page, 1200, 60_000);
    // (A browser without a graphics card keeps the plain view.)
    const l = await light(page), at = await frames(page);
    expect(['done', 'none']).toContain(l.still);
    if (l.still === 'done') expect(l.pictures).toBeGreaterThanOrEqual(18);
    await page.waitForTimeout(3000);
    expect(await frames(page), `${time}: frames while nothing changes`).toBe(at);
    await page.screenshot({ path: `${SHOTS}/light-${time}-${info.project.name}.png`, animations: 'disabled' });
  }
  expect(errors).toEqual([]);
});

test('the skies load under the live site’s security header, and nothing is refused', async ({ page }) => {
  expect(CSP).toContain("script-src 'self';");
  const errors = watchErrors(page, { failedRequests: true });
  await page.route(/\/\?demo=1$/, async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': CSP } });
  });
  const skies = new Set<string>();
  page.on('response', (r) => { if (r.url().includes('/assets/sky/') && r.ok()) skies.add(new URL(r.url()).pathname.replace(/^.*\/assets\/sky\/(s\/)?/, '')); });
  await openDemo(page);
  await page.evaluate(() => window.__lumenStore!.setTimeOfDay('afternoon'));
  await expect.poll(() => [...skies], { timeout: 30_000 }).toContain('day_env.jpg');
  await settled(page, 600, 60_000);
  // From above there is no sky to see: its picture is asked for only when you stand in a room.
  expect([...skies]).not.toContain('day_sky.webp');
  await page.evaluate(() => { window.__lumen!.house!.goInside(); window.__lumen!.house!.walk('living'); });
  await expect.poll(() => [...skies], { timeout: 30_000 }).toContain('day_sky.webp');
  await settled(page, 600, 60_000);
  expect(errors).toEqual([]);
});

test('a sky that does not load is not missed: the light is there all the same', async ({ page }) => {
  const errors = watchErrors(page, { ignore: /Failed to load resource|assets\/sky/ });
  const look = async () => {
    await openDemo(page);
    await page.evaluate(() => window.__lumenStore!.setTimeOfDay('afternoon'));
    await settled(page, 1200, 60_000);
    return meanColour(page);
  };
  const whole = await look();
  await page.route('**/assets/sky/**', (r) => r.abort());
  const painted = await look();
  painted.forEach((v, i) => expect(Math.abs(v - whole[i]!), `whole ${whole.map(Math.round).join()} painted ${painted.map(Math.round).join()}`).toBeLessThan(14));
  expect(errors).toEqual([]);
});

test('a graphics card that loses everything comes back with the same picture', async ({ page }) => {
  await openDemo(page);
  await page.evaluate(() => window.__lumenStore!.setTimeOfDay('night'));
  await settled(page, 1200, 60_000);
  const before = await meanColour(page), n = await frames(page);
  await page.evaluate(async () => {
    const gl = document.querySelector<HTMLCanvasElement>('.canvas-host canvas')!.getContext('webgl2')!, ext = gl.getExtension('WEBGL_lose_context')!;
    const lost = new Promise((r) => gl.canvas.addEventListener('webglcontextlost', r, { once: true }));
    ext.loseContext();
    await lost;
    await new Promise((r) => setTimeout(r, 300));
    ext.restoreContext();
  });
  await expect.poll(() => frames(page), { timeout: 30_000 }).toBeGreaterThan(n);
  await settled(page, 1200, 60_000);
  const after = await meanColour(page);
  after.forEach((v, i) => expect(Math.abs(v - before[i]!), `before ${before.map(Math.round).join()} after ${after.map(Math.round).join()}`).toBeLessThan(2));
});

test('Home opens onto the rooms as they are: no wash of colour over them', async ({ page }) => {
  await page.goto('/?demo=1');
  // From the first moment on until the opening is over.
  const seen = await page.evaluate(() => new Promise<string[]>((done) => {
    const out = new Set<string>(), t0 = performance.now();
    const look = () => {
      for (const el of document.querySelectorAll<HTMLElement>('.home-intro .tour-wash, .room-show .tour-wash')) if (el.checkVisibility()) out.add(el.className);
      if (performance.now() - t0 < 5000) requestAnimationFrame(look); else done([...out]);
    };
    look();
  }));
  expect(seen).toEqual([]);
});
