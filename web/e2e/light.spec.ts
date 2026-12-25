/**
 * The light of the 3D home in a real browser, demo home only (docs/LIVE-SUN.md): the still view gets better and then stops,
 * the skies load under the live site's own security header, a sky that does not load is not missed, a lamp's colour on the
 * wall is its swatch's, a graphics card that loses everything comes back with the same picture, and Home opens without a wash
 * over the rooms.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './test';
import { isPhone, settled, SHOTS, watchErrors } from './helpers';
import { xyToRgb } from '../src/lib/color';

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

/** The 3D view, without what lies over it, as 64 × 64 colours, 0..255. */
async function pixels(page: Page): Promise<number[][]> {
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
    const d = g.getImageData(0, 0, 64, 64).data;
    return Array.from({ length: 4096 }, (_, i) => [d[i * 4]!, d[i * 4 + 1]!, d[i * 4 + 2]!]);
  }, png.toString('base64'));
}

/** Their mean colour. */
const meanColour = async (page: Page) => (await pixels(page)).reduce((sum, c) => sum.map((v, i) => v + c[i]! / 4096), [0, 0, 0]);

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
  // Without a graphics card everything is drawn plainly: no sky is fetched, not for a room either, and nothing is refused.
  if ((await light(page)).still === 'none') {
    await page.evaluate(() => { window.__lumen!.house!.goInside(); window.__lumen!.house!.walk('living'); });
    await settled(page, 1200, 60_000);
    expect([...skies]).toEqual([]);
    expect(errors).toEqual([]);
    return;
  }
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

test('a lamp lights the wall beside it in its own Hue colour', async ({ page }, info) => {
  const hue = ([r, g, b]: readonly number[]) => {
    const hi = Math.max(r!, g!, b!), d = hi - Math.min(r!, g!, b!) || 1;
    return 60 * (hi === r ? ((g! - b!) / d + 6) % 6 : hi === g ? (b! - r!) / d + 2 : (r! - g!) / d + 4);
  };
  await openDemo(page);
  await page.evaluate(() => { window.__lumenStore!.setTimeOfDay('night'); window.__lumen!.house!.walk('living'); });
  await settled(page, 1200, 60_000);
  // The corner with the floor lamp, over his shoulder.
  await page.evaluate(() => {
    const p = window.__lumenStore!.get().layout.rooms.find((r) => r.id === 'living')!.polygon;
    window.__lumen!.house!.placeForTests!([Math.min(...p.map((q) => q[0])) + 2.1, Math.min(...p.map((q) => q[1])) + 2.1], Math.PI / 4, -0.05);
  });
  for (const [name, x, y] of [['red', 0.68, 0.31], ['green', 0.2, 0.68], ['blue', 0.155, 0.06], ['purple', 0.25, 0.1]] as const) {
    // Only the lamps that can show it are lit.
    await page.evaluate((xy) => {
      const lights = Object.fromEntries(window.__lumenStore!.get().home!.lights.map((l) => [l.id, l.supports.color ? { on: true, brightness: 60, xy } : { on: false }]));
      window.__lumenStore!.applySceneObject({ id: 'one', name: 'One colour', builtIn: false, swatch: '#ffffff', default: { on: false }, lights });
    }, { x, y });
    await page.waitForTimeout(1500);
    await settled(page, 1200, 60_000);
    // The middle one of all the lit places' hues: the walls and the ceiling, not the dark television or the floor.
    // A phone's tall picture has the floor and the rug in its lower half (docs/WALK.md "Seen from behind"): there the upper part counts, with as many places for its size.
    const part = isPhone(info) ? 36 / 64 : 1, lit = (await pixels(page)).slice(0, 4096 * part).filter((c) => Math.max(...c) > 80 && Math.min(...c) < 0.6 * Math.max(...c)).map(hue).sort((a, b) => a - b);
    expect(lit.length, `${name}: lit places`).toBeGreaterThan(400 * part);
    const wall = lit[lit.length >> 1]!, swatch = hue(xyToRgb({ x, y }));
    expect(Math.abs(((wall - swatch + 540) % 360) - 180), `${name}: the wall's hue ${wall.toFixed(0)}, its swatch's ${swatch.toFixed(0)}`).toBeLessThan(12);
    if (name === 'blue') await page.screenshot({ path: `${SHOTS}/light-blue-${info.project.name}.png`, animations: 'disabled' });
  }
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
