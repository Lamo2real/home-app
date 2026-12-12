/** Helpers shared by several browser specs. Imports go through './test' (the real-Hue guard). */
import { expect, type Page, type TestInfo } from './test';
import type { HomeLayout, HomeState, Light } from '../../shared/contract';

/** True on the phone projects. */
export const isPhone = (info: TestInfo) => info.project.name.startsWith('iphone');

/** What the API's `/api/home` returns for a layout: one off bulb per fixture tied to a Hue light. */
export function homeFor(layout: HomeLayout): HomeState {
  const lights: Light[] = layout.fixtures.filter((f) => f.hueLightId).map((f) => ({
    id: f.hueLightId!, name: f.hueLightId!.replace(/^demo-/, ''), archetype: 'classic_bulb', roomId: f.roomId,
    on: false, brightness: 0, mirek: 366, xy: null, colorMode: 'ct',
    supports: { dimming: true, ct: true, color: false }, mirekRange: [153, 500], reachable: true,
  }));
  return {
    source: 'hue', bridge: { id: 'b', name: 'Hue Bridge' },
    rooms: layout.rooms.map((r) => ({ id: r.id, name: r.name, archetype: r.archetype, lightIds: lights.filter((l) => l.roomId === r.id).map((l) => l.id), groupedLightId: `g-${r.id}` })),
    lights, hueScenes: [], fetchedAt: new Date().toISOString(),
  };
}

/** Opens Home and waits for the time-of-day pill and the first 3D frame. */
export async function openHome(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('button', { name: /^Time of day:/ })).toBeVisible();
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
}

export async function goTo(page: Page, name: 'Home' | 'Plan' | 'Settings', phone: boolean) {
  await (phone ? page.locator('nav.tabbar') : page.locator('aside.sidebar nav')).getByRole('button', { name }).click();
}

/** Settings → Sun and weather, where the home's location is set. */
export async function goToSun(page: Page, phone: boolean) {
  await goTo(page, 'Settings', phone);
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: /Sun and weather/ }).click();
  await expect(page.getByRole('heading', { name: 'Sun and weather' })).toBeVisible();
}

/**
 * Waits until the engine draws nothing more for `quietMs`: rendering is on demand, so a frame count
 * that stops rising means the camera has landed (the phone's fly-in runs longest) and the sky is in.
 */
export async function settled(page: Page, quietMs = 600) {
  let last = -1;
  let since = Date.now();
  await expect.poll(async () => {
    const f = await page.evaluate(() => window.__lumen!.frames());
    if (f !== last) { last = f; since = Date.now(); }
    return Date.now() - since;
  }, { timeout: 20_000, intervals: [100] }).toBeGreaterThanOrEqual(quietMs);
}

/** Width and height from a JPEG's SOF segment. */
export function jpegSize(b: Buffer): { w: number; h: number } {
  let i = 2;
  while (i < b.length) {
    const m = b[i + 1]!;
    const len = b.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xc3) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return { w: 0, h: 0 };
}

/** Frequencies the app's sounds have set so far (recorded by an init script patching AudioParam). */
export const sounds = (page: Page) => page.evaluate(() => (window as unknown as { __sounds: number[] }).__sounds);
