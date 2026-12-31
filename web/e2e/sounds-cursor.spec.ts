import { expect, test, type Locator, type Page } from './test';
import { homeUp, BUZZ, clearSounds, closeSheet, scenes, goTo, isPhone, openPanel, recordSounds, sounds, storeReady, tabs, TAP } from './helpers';

/** docs/SOUNDS-AND-CURSOR.md: one cursor that never changes, and the click sounds' setting. */

const cursorOf = (l: Locator) => l.evaluate((el) => getComputedStyle(el).cursor);
/** The cursor of whatever is under a point (what the owner would see there). */
const cursorAt = (page: Page, x: number, y: number) =>
  page.evaluate(([px, py]) => {
    const el = document.elementFromPoint(px!, py!);
    return el ? `${el.tagName.toLowerCase()}:${getComputedStyle(el).cursor}` : 'none';
  }, [x, y]);

/** Every element on the page that would show anything but the arrow. */
const odd = (page: Page) => page.evaluate(() => [...document.querySelectorAll('*')].flatMap((e) => {
  const c = [null, '::before', '::after'].map((p) => getComputedStyle(e, p).cursor);
  return c.every((x) => x === 'default') ? [] : [`${e.tagName}.${e.getAttribute('class')}: ${c}`];
}));

test.describe('the cursor is always the default arrow', () => {
  test('on every page, text fields too', async ({ page }) => {
    test.slow();
    for (const path of ['/', '/rooms', '/scenes', '/clock', '/plan', '/tour', ...['start', 'lights', 'home', 'sun', 'day', 'building', 'app', 'people', 'me', 'help', 'credits'].map((s) => `/settings/${s}`)]) {
      await page.goto(`${path}?demo=1`);
      await storeReady(page);
      await expect(page.locator('button').first()).toBeAttached();
      expect(await odd(page), path).toEqual([]);
    }
  });

  test('the browser never drags a link or a picture itself, which would bring its own pointer', async ({ page }) => {
    await page.goto('/settings/credits?demo=1');
    const link = page.locator('a[href]').first();
    await expect(link).toBeVisible();
    expect(await link.evaluate((a) => a.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true })))).toBe(false);
  });

  test('what you point at and press shows it instead', async ({ page }, info) => {
    test.skip(isPhone(info), 'a finger does not point');
    await page.goto('/settings/me?demo=1');
    const look = (l: Locator) => l.evaluate((e) => { const s = getComputedStyle(e); return [s.filter, s.backgroundColor, s.outlineStyle, s.outlineColor, s.scale].join(' '); });
    const nav = page.getByRole('navigation', { name: 'Settings' });
    await expect(nav).toBeVisible();
    for (const l of [nav.getByRole('button').first(), tabs(page, false).getByRole('button', { name: 'Rooms' }), page.locator('.side-room-btn').first(), page.locator('.side-rooms .switch, .switch').first(), page.getByRole('switch', { name: /Play sounds/ })]) {
      await page.mouse.move(2, 2);
      const rest = await look(l);
      await l.hover();
      await expect.poll(() => look(l)).not.toBe(rest);
      expect(await odd(page)).toEqual([]);
    }
    const row = nav.getByRole('button').first();
    await row.hover();
    await page.mouse.down();
    await expect.poll(() => row.evaluate((e) => getComputedStyle(e).scale)).not.toBe('none');
    await page.mouse.move(2, 2); // let go elsewhere: nothing is chosen
    await page.mouse.up();
  });

  test('buttons, rows, tabs, scene chips and the 3D view', async ({ page }, info) => {
    await page.goto('/?demo=1');
    await homeUp(page);
    await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
    const nav = tabs(page, isPhone(info));
    const samples: Locator[] = [
      page.locator('.canvas-host canvas'),
      page.locator('.canvas-host'),
      nav.getByRole('button', { name: 'Rooms' }),
      page.locator('body'),
    ];
    const arrow = async (l: Locator) => expect(await cursorOf(l.first()), await l.first().evaluate((e) => e.outerHTML.slice(0, 80))).toBe('default');
    for (const l of samples) await arrow(l);
    // The scene keys: on the shelf, or in the sheet a phone's middle key opens. Its bar and both sheets keep the arrow too.
    await arrow((await scenes(page)).getByRole('button'));
    expect(await odd(page)).toEqual([]);
    await closeSheet(page);
    if (await page.locator('.calm-bar').isVisible()) {
      for (const key of ['.calm-auto', '.calm-scene', '.calm-more']) await arrow(page.locator(key));
      await page.locator('.calm-more').click();
      await arrow(page.locator('.calm-sheet .tod-row'));
      await arrow(page.locator('.calm-tod'));
      expect(await odd(page)).toEqual([]);
      await closeSheet(page);
    }
    // Hovering the 3D view (and while orbiting it) shows the arrow.
    const box = (await page.locator('.canvas-host canvas').boundingBox())!;
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    expect(await cursorAt(page, cx, cy)).toMatch(/:default$/);
    await page.mouse.down();
    await page.mouse.move(cx + 40, cy + 10, { steps: 4 });
    expect(await cursorAt(page, cx + 40, cy + 10)).toMatch(/:default$/);
    await page.mouse.up();

    expect(await odd(page)).toEqual([]);

    await nav.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('navigation', { name: 'Settings' })).toBeVisible();
    const row = page.getByRole('navigation', { name: 'Settings' }).getByRole('button').first();
    expect(await cursorOf(row)).toBe('default');
    expect(await cursorOf(row.locator('.set-row-name'))).toBe('default');
    const disabled = await page.evaluate(() => [...document.querySelectorAll('button:disabled')].map((b) => getComputedStyle(b).cursor));
    expect(disabled.every((c) => c === 'default')).toBe(true);
  });

  test('the Plan: canvas, tools, while dragging a piece and the compass; text fields keep the arrow too', async ({ page }) => {
    await page.goto('/plan?demo=1');
    await expect(page.getByRole('application', { name: /Floor plan/ })).toBeVisible();
    await storeReady(page);
    const svg = page.locator('.plan-svg');
    expect(await cursorOf(svg)).toBe('default');
    expect(await cursorOf(page.locator('[data-hit="wall"]').first())).toBe('default');
    expect(await cursorOf(page.locator('[data-hit="furniture"]').first())).toBe('default');
    // A drawing tool keeps the arrow too (no crosshair).
    await page.getByRole('toolbar', { name: 'Plan tools' }).getByRole('button', { name: 'Wall', exact: true }).click();
    expect(await cursorOf(svg)).toBe('default');
    await page.keyboard.press('Escape');
    await page.getByRole('toolbar', { name: 'Plan tools' }).getByRole('button', { name: 'Select', exact: true }).click();

    // Drag a piece of furniture that nothing covers: the arrow stays the whole way.
    const canvas = (await svg.boundingBox())!;
    const bar = (await page.locator('.plan-toolbar').boundingBox())!;
    const pieces = page.locator('[data-hit="furniture"]');
    let start: { x: number; y: number } | null = null;
    for (let i = 0; i < await pieces.count(); i++) {
      const b = (await pieces.nth(i).boundingBox())!;
      const p = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      const top = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.getAttribute('data-hit'), [p.x, p.y]);
      if (top === 'furniture' && p.y > bar.y + bar.height + 10 && p.y < canvas.y + canvas.height - 60 && p.x < canvas.x + canvas.width - 60) { start = p; break; }
    }
    expect(start).not.toBeNull();
    await page.mouse.move(start!.x, start!.y);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) {
      await page.mouse.move(start!.x + i * 6, start!.y + i * 2);
      expect(await cursorAt(page, start!.x + i * 6, start!.y + i * 2)).toMatch(/:default$/);
    }
    expect(await cursorOf(svg)).toBe('default');
    expect(await cursorOf(page.locator('body'))).toBe('default');
    await page.mouse.up();

    // The compass, while its needle is dragged.
    const compass = page.getByRole('slider', { name: 'North' });
    if (await compass.isVisible()) {
      const c = (await compass.boundingBox())!;
      await page.mouse.move(c.x + c.width / 2, c.y + 10);
      await page.mouse.down();
      await page.mouse.move(c.x + c.width - 4, c.y + c.height / 2, { steps: 3 });
      await expect(compass).toHaveAttribute('data-dragging', 'true');
      expect(await cursorOf(compass)).toBe('default');
      await page.mouse.up();
    }

    // A number field has the arrow as well; the line that blinks in it says where you type.
    // On the phone the bottom sheet can be mid-animation when the wall is tapped, so select and open
    // the inspector until the field shows (slow software WebGL on CI makes this race visible).
    const length = page.getByLabel('Length', { exact: true });
    await expect(async () => {
      // Let go first: the bar next to a picked thing may float over the wall.
      await page.evaluate(() => window.__lumenStore!.setPlanSelection(null));
      await page.locator('[data-hit="wall"]').first().click({ force: true });
      await openPanel(page);
      await expect(length).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 30_000 });
    expect(await cursorOf(length)).toBe('default');
  });
});

test.describe('sounds', () => {
  test('Me → Sounds: the slider steps in 5s with the arrow keys and is remembered', async ({ page }) => {
    await page.goto('/settings/me?demo=1');
    const slider = page.getByRole('slider', { name: 'How loud' });
    const value = page.locator('.sound-volume-value');
    await expect(slider).toHaveValue('70');
    await expect(value).toHaveText('70 %');
    const h = await slider.evaluate((e) => (e as HTMLElement).offsetHeight);
    expect(h).toBeGreaterThanOrEqual(44);

    await slider.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(slider).toHaveValue('65');
    await expect(value).toHaveText('65 %');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowUp');
    await expect(slider).toHaveValue('80');
    await expect(value).toHaveText('80 %');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lumen.sound')!))).toEqual({ on: true, volume: 80 });

    await page.reload();
    await expect(page.getByRole('slider', { name: 'How loud' })).toHaveValue('80');
    await expect(page.locator('.sound-volume-value')).toHaveText('80 %');

    // Off: the slider and the samples are greyed out and can't be used; that is remembered too.
    const toggle = page.getByRole('switch', { name: /Play sounds/ });
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByRole('slider', { name: 'How loud' })).toBeDisabled();
    await expect(page.locator('.sound-more')).toHaveAttribute('inert', '');
    await page.reload();
    await expect(page.getByRole('switch', { name: /Play sounds/ })).toHaveAttribute('aria-checked', 'false');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lumen.sound')!))).toEqual({ on: false, volume: 80 });
  });

  test('a lamp switched is one Screen Tap, a value the Plan refuses a Double Buzz, nothing when off', async ({ page }, info) => {
    await recordSounds(page);
    await page.goto('/rooms?demo=1');
    await storeReady(page);
    const sw = page.locator('main').getByRole('switch').first();
    await sw.click();
    await expect.poll(async () => (await sounds(page)).includes(TAP)).toBe(true);
    // One sound an action: the tap is not played again when the store has sent it.
    expect((await sounds(page)).filter((v) => v === TAP || v === BUZZ)).toEqual([TAP]);

    await goTo(page, 'Plan', isPhone(info));
    const length = page.getByLabel('Length', { exact: true });
    // On a phone the tap can land before the Plan has drawn, or the sheet can stay closed: try until the
    // wall's Length field is there.
    await expect(async () => {
      await page.locator('[data-hit="wall"]').first().click({ force: true, timeout: 5000 });
      await openPanel(page);
      await expect(length).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 60_000 });
    // A too-small length is made to fit now; only text that is no number is refused.
    await length.fill('long');
    await length.press('Enter');
    await expect(page.locator('.pf-error')).toBeVisible();
    await expect.poll(async () => (await sounds(page)).includes(BUZZ)).toBe(true);

    // Sounds off: nothing is scheduled at all.
    await page.evaluate(() => localStorage.setItem('lumen.sound', JSON.stringify({ on: false, volume: 70 })));
    await page.goto('/rooms?demo=1');
    await storeReady(page);
    await page.locator('main').getByRole('switch').first().click();
    await page.waitForTimeout(200);
    expect(await sounds(page)).toEqual([]);
  });

  test('every kind of control answers a click from one place; one that is greyed out buzzes', async ({ page }, info) => {
    await recordSounds(page);
    await page.goto('/settings/me?demo=1');
    await storeReady(page);
    const heard = async () => (await sounds(page)).filter((v) => v === TAP || v === BUZZ);
    const after = async (act: () => Promise<unknown>, want: number[]) => {
      await clearSounds(page);
      await act();
      await expect.poll(heard).toEqual(want);
      await page.waitForTimeout(150); // longer than the least time between two of the same
      expect(await heard()).toEqual(want);
    };
    await after(() => page.getByRole('button', { name: 'Hear the tap' }).click(), [TAP]);
    await after(() => goTo(page, 'Rooms', isPhone(info)), [TAP]); // a tab
    await after(() => page.locator('main').getByRole('switch').first().click(), [TAP]);
    await after(async () => { await page.locator('main').getByRole('switch').first().focus(); await page.keyboard.press('Space'); }, [TAP]);
    // No page has a greyed-out button at all times, so this one is put there.
    await page.evaluate(() => { const b = document.body.appendChild(document.createElement('button')); b.disabled = true; b.innerHTML = '<span>Not now</span>'; b.id = 'off'; b.style.cssText = 'position:fixed;left:40px;top:40px;width:120px;height:60px;z-index:9999'; });
    await after(() => page.mouse.click(100, 70), [BUZZ, BUZZ]);
  });
});

test.describe('Settings on a computer', () => {
  test('opens My lights by default instead of an empty panel; deep links still win', async ({ page }, info) => {
    await page.goto('/settings?demo=1');
    const list = page.getByRole('navigation', { name: 'Settings' });
    await expect(list).toBeVisible();
    if (isPhone(info)) {
      // The phone shows the list alone.
      await expect(page.locator('#set-screen-h')).toHaveCount(0);
      return;
    }
    await expect(page.locator('#set-screen-h')).toHaveText('My lights');
    await expect(page.getByText('Pick a row on the left')).toHaveCount(0);
    await expect(list.getByRole('button', { name: /^My lights/ })).toHaveAttribute('aria-current', 'page');
    await expect(page).toHaveURL(/\/settings\?demo=1$/);

    await page.goto('/settings/help?demo=1');
    await expect(page.locator('#set-screen-h')).toHaveText('Help');
    await expect(list.getByRole('button', { name: /^Help/ })).toHaveAttribute('aria-current', 'page');
  });
});
