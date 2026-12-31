/**
 * Lamps joined as one (docs/HUE.md "One lamp, several bulbs"): a rail of six spots in the hall, joined from the room's
 * plate, then one lamp everywhere, and apart again. A made-up home behind stubs: nothing leaves the browser.
 */
import { homeFor, homeUp, isPhone, layout, settled, SHOTS, signedIn, storeReady } from './helpers';
import { expect, test, type Page } from './test';
import demoLayout from '../src/engine/demo-layout.json' with { type: 'json' };
import type { Fixture, HomeLayout, LightCommand } from '../../shared/contract';

const SPOTS = Array.from({ length: 6 }, (_, i) => `rail-${i + 1}`);

/** `placed`: how many of the six spots stand on the plan already, in a line in the hall. */
async function open(page: Page, placed: number) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const plan = { ...(structuredClone(demoLayout) as HomeLayout), version: 1, placeholder: false };
  const all: HomeLayout = { ...plan, fixtures: [...plan.fixtures, ...SPOTS.map((id, i): Fixture => ({ id: `f-${id}`, kind: 'spot', roomId: 'hall', position: [0.6 + i * 0.35, 2.45, 0.1], hueLightId: id }))] };
  const home = homeFor(all), requests: LightCommand[][] = [];
  home.lights.forEach((l) => {
    const n = SPOTS.indexOf(l.id) + 1;
    if (n) Object.assign(l, { name: `Hall spot ${n}`, archetype: 'single_spot', on: true, brightness: 40 + n });
  });
  let saved: HomeLayout = { ...all, fixtures: all.fixtures.filter((f) => !SPOTS.slice(placed).includes(f.hueLightId!)) };
  await signedIn(page);
  await page.route('**/api/scenes', (r) => r.fulfill({ json: { scenes: [] } }));
  await page.route('**/api/home', (r) => r.fulfill({ json: home }));
  await page.route('**/api/layout', (r) => {
    if (r.request().method() === 'PUT') saved = { ...(r.request().postDataJSON() as HomeLayout), version: saved.version + 1 };
    return r.fulfill({ json: saved });
  });
  await page.route('**/api/lights/commands', (r) => {
    const { commands } = r.request().postDataJSON() as { commands: LightCommand[] };
    requests.push(commands);
    for (const c of commands) for (const l of home.lights) if (l.id === c.target.id) { l.on = c.on ?? l.on; l.brightness = c.brightness ?? l.brightness; }
    return r.fulfill({ json: { results: commands.map((c) => ({ target: c.target, ok: true })) } });
  });
  await page.goto('/');
  await storeReady(page);
  await homeUp(page);
  await page.evaluate(() => window.__lumenStore!.setFocusRoom('hall'));
  await expect(page.getByRole('region', { name: 'Hallway lights' })).toBeVisible();
  await settled(page);
  return { requests, saved: () => saved };
}
const plate = (page: Page) => page.getByRole('region', { name: 'Hallway lights' });
const joined = async (page: Page) => (await layout(page)).fixtures.filter((f) => f.bulbs);

for (const placed of [6, 0]) {
  test(`six spots become one lamp, ${placed ? 'all' : 'none'} of them on the plan before`, async ({ page }, info) => {
    const { requests, saved } = await open(page, placed);
    const shot = (name: string) => page.screenshot({ path: `${SHOTS}/join-${name}-${placed}-${info.project.name}.png` });
    const p = plate(page);
    await p.getByRole('button', { name: 'Join lamps' }).click();
    const go = p.getByRole('button', { name: 'Join them' });
    await expect(go).toBeDisabled();
    for (let n = 1; n <= 6; n++) await p.getByRole('checkbox', { name: `Hall spot ${n}` }).click();
    // Every key is as big as a finger.
    for (const b of await p.locator('.join-row button').all()) {
      const box = (await b.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(47.9);
    }
    await shot('pick');
    await go.click();
    await expect(p.getByLabel('What is it called?')).toHaveValue('Ceiling spots');
    await expect(p.getByRole('button', { name: 'Spots on a rail' })).toHaveAttribute('aria-pressed', 'true');
    await shot('name');
    await p.getByRole('button', { name: 'Done' }).click();

    // One row, one switch, and one rail on the plan with a spot for each.
    const row = p.locator('.light-row', { hasText: 'Ceiling spots' });
    await expect(row).toContainText('6 lamps in one');
    await expect(p.locator('.light-row', { hasText: 'Hall spot' })).toHaveCount(0);
    expect(await joined(page)).toMatchObject([{ kind: 'track', heads: 6, name: 'Ceiling spots', roomId: 'hall' }]);
    await expect.poll(() => saved().fixtures.find((f) => f.bulbs)?.name).toBe('Ceiling spots');
    await row.scrollIntoViewIfNeeded();
    await settled(page);
    await shot('row');
    const before = requests.length;
    await row.getByRole('switch', { name: 'Ceiling spots' }).click();
    await expect.poll(() => requests.length).toBe(before + 1);
    expect(requests.at(-1)!.map((c) => [c.target.id, c.on])).toEqual(SPOTS.map((id) => [id, false]));

    // Its panel: its name, all six in one, and apart again.
    await row.locator('.light-row-btn').click();
    const panel = page.getByRole('dialog', { name: 'Ceiling spots controls' });
    await expect(panel).toContainText('6 lamps in one');
    await shot('panel');
    await panel.getByRole('button', { name: 'Lamps in this one' }).click();
    await shot('inside');
    await panel.getByRole('button', { name: 'Take apart' }).click();
    expect(await joined(page)).toEqual([]);
    expect((await layout(page)).fixtures.filter((f) => SPOTS.includes(f.hueLightId!))).toHaveLength(6);
    await page.getByRole('button', { name: /^Undo/ }).click();
    expect(await joined(page)).toHaveLength(1);
  });
}

test('Pick several lamps ends in Join them, and Undo takes it back', async ({ page }, info) => {
  await open(page, 6);
  const p = plate(page);
  await p.getByRole('button', { name: 'Pick several lamps' }).click();
  await p.getByRole('checkbox', { name: 'Hall spot 1' }).click();
  await expect(p.getByRole('button', { name: 'Join them into one lamp' })).toHaveCount(0);
  await p.getByRole('checkbox', { name: 'Hall spot 2' }).click();
  const join = p.getByRole('button', { name: 'Join them into one lamp' });
  await join.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/join-several-${info.project.name}.png` });
  await join.click();
  await p.getByLabel('What is it called?').fill('Front rail');
  if (isPhone(info)) expect((await p.getByRole('button', { name: 'Done' }).boundingBox())!.height).toBeGreaterThanOrEqual(47.9);
  await p.getByRole('button', { name: 'Done' }).click();
  await expect(p.locator('.light-row', { hasText: 'Front rail' })).toContainText('2 lamps in one');
  await page.getByRole('button', { name: /^Undo/ }).click();
  await expect(p.locator('.light-row', { hasText: 'Hall spot' })).toHaveCount(6);
});
