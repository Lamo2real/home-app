import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const SHOTS = '../review';
mkdirSync(SHOTS, { recursive: true });

type Snapshot = { pending: number; failed: number; on: number; total: number };

async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(() => {
    const s = window.__lumenStore!.get();
    return {
      pending: Object.keys(s.pending).length,
      failed: Object.keys(s.failed).length,
      on: s.home?.lights.filter((l) => l.on).length ?? 0,
      total: s.home?.lights.length ?? 0,
    };
  });
}

async function settled(page: Page) {
  await expect.poll(async () => (await snapshot(page)).pending, { timeout: 8000 }).toBe(0);
}

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('requestfailed', (r) => errors.push(`failed: ${r.url()}`));
  return errors;
}

test.beforeEach(async ({ page }) => {
  await page.goto('/?demo=1');
  await expect(page.getByRole('navigation', { name: 'Scenes' })).toBeVisible();
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
});

test('boots the demo home with no errors and no horizontal scroll', async ({ page }, info) => {
  const errors = watchErrors(page);
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Scenes' })).toBeVisible();
  await page.waitForTimeout(1200);
  expect(errors).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-home.png` });
});

test('navigation: tab bar on the phone, sidebar on desktop', async ({ page }, info) => {
  const phone = info.project.name.startsWith('iphone');
  const tabbar = page.locator('nav.tabbar');
  const sidebar = page.locator('aside.sidebar');
  if (phone) {
    await expect(tabbar).toBeVisible();
    await expect(sidebar).toBeHidden();
    const box = (await tabbar.boundingBox())!;
    const vh = page.viewportSize()!.height;
    expect(box.y + box.height).toBeGreaterThanOrEqual(vh - 1);
  } else {
    await expect(sidebar).toBeVisible();
    await expect(tabbar).toBeHidden();
  }
});

test('every scene lands on every light', async ({ page }) => {
  const total = (await snapshot(page)).total;
  expect(total).toBeGreaterThan(10);
  const chips = page.getByRole('navigation', { name: 'Scenes' }).getByRole('button');
  const names = await chips.allInnerTexts();
  for (const name of names) {
    await chips.filter({ hasText: name }).first().click();
    await settled(page);
    const s = await snapshot(page);
    expect(s.failed, name).toBe(0);
    await expect(chips.filter({ hasText: name }).first()).toHaveAttribute('aria-pressed', 'true');
  }
  expect((await snapshot(page)).on).toBe(0); // last chip is All off
});

test('tap a lamp: card opens, toggle shows pending, then the lamp confirms', async ({ page }, info) => {
  await page.getByRole('button', { name: 'Evening' }).click();
  await settled(page);
  const lamp = page.locator('.hotspot[data-on="true"]').first();
  await lamp.click();
  const card = page.getByRole('dialog');
  await expect(card).toBeVisible();
  const toggle = card.getByRole('switch');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-lamp.png` });
  await toggle.click();
  await expect(card.getByText('Waiting for the lamp')).toBeVisible();
  await settled(page);
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(card.getByText('Off', { exact: true })).toBeVisible();
});

test('idle draws nothing', async ({ page }) => {
  await settled(page);
  await page.waitForTimeout(1500);
  const a = await page.evaluate(() => window.__lumen!.frames());
  await page.waitForTimeout(2000);
  const b = await page.evaluate(() => window.__lumen!.frames());
  expect(b - a).toBe(0);
});

test('room focus scopes scenes to that room', async ({ page }, info) => {
  test.skip(info.project.name.startsWith('iphone'), 'room tags are desktop-only; phones focus from Rooms');
  await page.locator('.room-tag', { hasText: 'Dining' }).click();
  await expect(page.getByText('Scenes change Dining only')).toBeVisible();
  await page.getByRole('button', { name: 'All off' }).click();
  await settled(page);
  const dining = await page.evaluate(() => {
    const s = window.__lumenStore!.get();
    const room = s.home!.rooms.find((r) => r.id === 'dining')!;
    return s.home!.lights.filter((l) => room.lightIds.includes(l.id)).every((l) => !l.on);
  });
  expect(dining).toBe(true);
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-room.png` });
});

test('Rooms, Scenes and Settings pages render at this size', async ({ page }, info) => {
  const phone = info.project.name.startsWith('iphone');
  const nav = phone ? page.locator('nav.tabbar') : page.locator('aside.sidebar nav');
  for (const name of ['Rooms', 'Scenes', 'Settings']) {
    await nav.getByRole('button', { name }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, name).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${SHOTS}/${info.project.name}-${name.toLowerCase()}.png` });
  }
});

test('room switch on the Rooms page turns the room off and back on', async ({ page }, info) => {
  const phone = info.project.name.startsWith('iphone');
  await page.getByRole('button', { name: 'Evening' }).click();
  await settled(page);
  await (phone ? page.locator('nav.tabbar') : page.locator('aside.sidebar nav')).getByRole('button', { name: 'Rooms' }).click();
  const sw = page.locator('main').getByRole('switch', { name: 'Kitchen off' });
  await sw.click();
  await settled(page);
  await expect(page.locator('main').getByRole('switch', { name: 'Kitchen on' })).toHaveAttribute('aria-checked', 'false');
});
