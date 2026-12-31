/**
 * The look of the app (docs/LOOK.md), in demo mode, on every screen by day, at sunset and after dark: words that stand
 * out 4.5 to 1 from what is behind them, keys of 48 x 48, nothing see-through, nothing left of the navy blueprint
 * (that is /tour's, tour.spec.ts), and one light for the whole page. Screenshots go to web/review.
 */
import { expect, test, type Page } from './test';
import { closeSheet, isPhone, litLamp, openHome, openPanel, openPlan, scenes, settled, SHOTS, storeReady, TILE, watchErrors } from './helpers';

const SKIES = ['afternoon', 'sunset', 'night'] as const;
const WALL = { afternoon: [220, 217, 211], night: [33, 33, 34] };
/** The wall's colour, from the frame that paints it, as three numbers, however the browser writes a mixed colour. */
const wall = (page: Page) => page.evaluate(() => {
  const pen = document.createElement('canvas').getContext('2d')!;
  pen.fillStyle = getComputedStyle(document.querySelector('.shell')!).backgroundColor;
  pen.fillRect(0, 0, 1, 1);
  return [...pen.getImageData(0, 0, 1, 1).data.slice(0, 3)];
});
const tag = (info: { project: { name: string } }) => info.project.name;

/**
 * What is wrong with what is on the screen now. Contrast is worked out from what is really painted under each word: the
 * darkest and the lightest colour of a gradient both count, and see-through layers are laid over each other first.
 */
async function faults(page: Page, root = 'body'): Promise<string[]> {
  return page.evaluate((root) => {
    type C = [number, number, number, number];
    const out = new Set<string>();
    // Any colour the browser can write (rgb, color(srgb …), color-mix, lab …), read by painting it.
    const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!;
    const read = new Map<string, C | null>();
    const parse = (c: string): C | null => {
      if (!read.has(c)) {
        if (!CSS.supports('color', c)) read.set(c, null);
        else {
          pen.clearRect(0, 0, 1, 1);
          pen.fillStyle = '#000';
          pen.fillStyle = c;
          pen.fillRect(0, 0, 1, 1);
          const d = pen.getImageData(0, 0, 1, 1).data;
          read.set(c, [d[0]!, d[1]!, d[2]!, d[3]! / 255]);
        }
      }
      return read.get(c)!;
    };
    const over = (a: C, b: C): C => [0, 1, 2].map((i) => a[i]! * a[3] + b[i]! * (1 - a[3])).concat(1) as C;
    const lum = (c: C) => { const [r, g, b] = c.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
    const ratio = (a: C, b: C) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
    /** The colours of the gradients behind an element: each part between commas that is a colour, its place left off. */
    const stops = (s: CSSStyleDeclaration) => {
      const text = s.backgroundImage, found: C[] = [];
      let depth = 0, from = 0;
      const take = (part: string) => { const c = part.trim(), k = c.startsWith('#') ? c.split(' ')[0]! : c.slice(0, c.lastIndexOf(')') + 1); const v = k && parse(k); if (v) found.push(v); };
      for (let i = 0; i < text.length; i++) {
        if (text[i] === '(') { if (depth === 0) from = i + 1; depth++; }
        else if (text[i] === ')') { depth--; if (depth === 0) take(text.slice(from, i)); }
        else if (text[i] === ',' && depth === 1) { take(text.slice(from, i)); from = i + 1; }
      }
      if (!found.length && text.includes('gradient(')) out.add(`gradient not read: ${text.slice(0, 80)}`);
      return found;
    };
    const say = (e: Element) => `${(e as HTMLElement).className || e.tagName} "${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 28)}"`;
    // Everything counts as being there, also what a finger goes through (the blue plate under the chosen tab).
    const all = document.createElement('style');
    all.textContent = '*, *::before, *::after { pointer-events: auto !important; }';
    document.head.append(all);
    const top = document.querySelector(root)!;

    const ground = (stack: Element[]): C[] => {
      const layers: C[][] = [];
      let base: C[] = [[255, 255, 255, 1]];
      for (const e of stack) {
        // A switch that is on is lit by its ::before, which lies on its dark slot and under its word (styles/parts.css).
        if (e.classList.contains('switch')) {
          const lit = getComputedStyle(e, '::before'), glow = lit.content === 'none' || Number(lit.opacity) < 0.99 ? [] : stops(lit);
          if (glow.length && glow.every((c) => c[3] >= 0.99)) { base = glow; break; }
        }
        const s = getComputedStyle(e), bg = parse(s.backgroundColor), g = stops(s);
        if (bg && bg[3] >= 0.99) { base = [bg, ...g.map((c) => over(c, bg))]; break; }
        if (g.length && g.every((c) => c[3] >= 0.99)) { base = g; break; }
        const thin = [...g, ...(bg && bg[3] > 0.01 ? [bg] : [])].filter((c) => c[3] > 0.01);
        if (thin.length) layers.push(thin);
      }
      for (const l of layers.reverse()) base = base.flatMap((b) => [b, ...l.map((c) => over(c, b))]);
      return base;
    };
    const words = document.createTreeWalker(top, NodeFilter.SHOW_TEXT);
    while (words.nextNode()) {
      const t = words.currentNode, el = t.parentElement!;
      if (!t.textContent!.trim() || el.closest('svg, .sr-only, style, script, [hidden], option, :disabled, [aria-disabled="true"], .leaflet-container')) continue;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none') continue;
      const range = document.createRange();
      range.selectNodeContents(t);
      const r = [...range.getClientRects()].find((b) => b.width > 3 && b.height > 6);
      if (!r) continue;
      const x = r.left + Math.min(r.width / 2, 30), y = r.top + r.height / 2;
      if (x < 1 || y < 1 || x > innerWidth - 1 || y > innerHeight - 1) continue;
      const stack = document.elementsFromPoint(x, y), i = stack.indexOf(el);
      if (i < 0 || stack.slice(0, i).some((e) => !el.contains(e) && !e.contains(el))) continue; // something lies over it
      let fade = 1;
      for (let e: Element | null = el; e; e = e.parentElement) fade *= Number(getComputedStyle(e).opacity);
      const ink = parse(s.color);
      if (!ink) { out.add(`colour not read, ${s.color}: ${say(el)}`); continue; } // never a silent pass
      const worst = Math.min(...ground(stack.slice(i)).map((g) => ratio(over([ink[0], ink[1], ink[2], ink[3] * fade], g), g)));
      if (worst < 4.5) out.add(`contrast ${worst.toFixed(2)}: ${say(el)}`);
      if (parseFloat(s.fontSize) < 11.9) out.add(`tiny ${s.fontSize}: ${say(el)}`);
    }
    for (const el of top.querySelectorAll<HTMLElement>('button, [role="switch"], a[href], input:not([type="color"]), select, summary')) {
      const r = el.getBoundingClientRect(), s = getComputedStyle(el);
      if (r.width < 2 || r.height < 2 || s.visibility === 'hidden' || Number(s.opacity) === 0 || el.closest('svg, .sr-only, .leaflet-control-attribution, [hidden]')) continue;
      if (el.tagName === 'A' && getComputedStyle(el).display === 'inline') continue; // a link inside a sentence
      let w = r.width, h = r.height;
      if (el.classList.contains('switch')) { const b = getComputedStyle(el, '::before'); w -= 2 * Math.min(0, parseFloat(b.left) || 0); h -= 2 * Math.min(0, parseFloat(b.top) || 0); }
      if (Math.round(w) < 48 || Math.round(h) < 48) out.add(`small ${Math.round(w)}x${Math.round(h)}: ${say(el)}`);
    }
    const old = /rgba?\((5, 8, 15|77, 155, 255|8, 14, 28|242, 179, 92|11, 18, 34)\b/;
    for (const el of top.querySelectorAll<HTMLElement>('*')) {
      const s = getComputedStyle(el);
      if ((s.backdropFilter ?? 'none') !== 'none') out.add(`see-through: ${say(el)}`);
      if (old.test(`${s.color} ${s.backgroundColor} ${s.borderTopColor} ${s.backgroundImage} ${s.boxShadow}`)) out.add(`old colour: ${say(el)}`);
      if (el instanceof HTMLButtonElement && s.cursor !== 'default') out.add(`cursor ${s.cursor}: ${say(el)}`);
    }
    all.remove();
    return [...out];
  }, root);
}

/** The light of the page changes at once here, so every sky can be looked at in turn. */
async function inEveryLight(page: Page, what: string, name: string, root = 'body') {
  for (const sky of SKIES) {
    await page.evaluate((t) => window.__lumenStore!.setTimeOfDay(t), sky);
    await expect(page.locator('html')).toHaveAttribute('data-light', sky === 'night' ? 'night' : 'day');
    await expect.poll(() => faults(page, root), { message: `${what}, ${sky}`, timeout: 6000 }).toEqual([]);
    await page.screenshot({ path: `${SHOTS}/look-${what}-${sky}-${name}.png` });
  }
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // The map in Sun and weather: a plain tile, never the real map server.
  await page.route('https://tile.openstreetmap.org/**', (r) => r.fulfill({ body: TILE, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } }));
});

test('Rooms: solid plates on a plaster wall, lamps in their own light, a blue plate under the chosen tab', async ({ page }, info) => {
  const errors = watchErrors(page);
  await page.goto('/rooms?demo=1');
  await storeReady(page);
  await page.evaluate(() => window.__lumenStore!.setTimeOfDay('afternoon'));
  const living = page.getByRole('region', { name: 'Living room' });
  await expect(living).toBeVisible();

  // The wall, by day and after dark.
  await expect.poll(() => wall(page)).toEqual(WALL.afternoon);
  await expect(living.locator('.room-panel-meta')).toHaveText('4 of 4 on, 55 % bright');
  await expect(page.getByRole('region', { name: 'Kitchen' }).locator('.room-panel-meta')).toHaveText('All off');

  // A lamp that is on shines in its own colour: the same warm light in its glass and in the slot of its switch.
  const row = living.locator('.light-row').first();
  const light = await row.evaluate((e) => [getComputedStyle(e).getPropertyValue('--g-body'), getComputedStyle(e.querySelector('.switch')!).getPropertyValue('--g-body')]);
  expect(light[0] || light[1]).toMatch(/^#[0-9a-f]{6}$/);
  await expect(row.locator('.opal')).toHaveAttribute('data-on', 'true');
  await expect(row.getByRole('switch')).toHaveAttribute('aria-checked', 'true');

  // The chosen tab lies on the blue plate.
  const [ind, tab] = isPhone(info) ? ['.tab-ind', '.tab[aria-current="page"]'] : ['.nav-ind', '.nav-item[aria-current="page"]'];
  await expect(page.locator(tab)).toHaveText('Rooms');
  await expect(page.locator(tab)).toHaveCSS('color', 'rgb(255, 255, 255)');
  const [a, b] = [(await page.locator(ind).boundingBox())!, (await page.locator(tab).boundingBox())!];
  expect(Math.abs(a.x - b.x) + Math.abs(a.y - b.y)).toBeLessThan(12);

  await inEveryLight(page, 'rooms', tag(info));
  expect(await wall(page)).toEqual(WALL.night);
  expect(errors).toEqual([]);
});

test('Scenes: one scene shows as the one that is on; the mode editor and the question before deleting look the same', async ({ page }, info) => {
  await page.goto('/scenes?demo=1');
  await storeReady(page);
  const card = (name: string) => page.locator('.scene-card').filter({ has: page.locator('.scene-card-name', { hasText: new RegExp(`^${name}$`) }) }).first();
  await card('Evening').click();
  await expect(card('Evening')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.scene-card[aria-pressed="true"]')).toHaveCount(1);
  // Its photograph keeps its place while there is none: the same mount, 3 wide to 2 high.
  const box = await card('Evening').locator('.photo').evaluate((e) => e.getBoundingClientRect().toJSON() as DOMRect);
  expect(box.width / box.height).toBeCloseTo(1.5, 1);
  // Until then it shows a room out of focus in the scene's own light, each its own.
  const mount = (name: string) => card(name).locator('.photo').evaluate((e) => getComputedStyle(e).backgroundImage);
  expect(await mount('Evening')).toContain('room-soft');
  expect(await mount('Evening')).not.toBe(await mount('Work'));
  await inEveryLight(page, 'scenes', tag(info));
  await page.getByRole('button', { name: 'New scene' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await inEveryLight(page, 'mode', tag(info), '[role="dialog"]');
});

test('Reduce Motion: when the light changes every word has its new colour at once, not one part of the page after another', async ({ page }) => {
  await page.goto('/scenes?demo=1');
  await storeReady(page);
  await page.getByRole('button', { name: 'New scene' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  for (const sky of ['night', 'afternoon', 'night'] as const) {
    const late = await page.evaluate(async (sky) => {
      const words = [...document.querySelectorAll('[role="dialog"] *')];
      const colours = () => words.map((e) => getComputedStyle(e).color);
      const frames = async (n: number) => { for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r)); };
      const before = colours();
      window.__lumenStore!.setTimeOfDay(sky);
      const want = sky === 'night' ? 'night' : 'day';
      for (let i = 0; i < 300 && document.documentElement.dataset.light !== want; i++) await frames(1);
      await frames(2); // a part that fades by itself may take one more
      const soon = colours();
      await frames(40);
      const end = colours();
      return { late: soon.filter((c, i) => c !== end[i]).length, changed: before.filter((c, i) => c !== end[i]).length };
    }, sky);
    expect(late.late, sky).toBe(0);
    if (sky === 'afternoon') expect(late.changed).toBeGreaterThan(20);
  }
});

test('Settings: every page of it', async ({ page }, info) => {
  test.setTimeout(process.env.CI ? 300_000 : 120_000);
  for (const at of ['', '/me', '/lights', '/sun', '/home', '/building', '/app', '/people', '/help', '/credits', '/start&new=1']) {
    const [path, more] = at.split('&');
    await page.goto(`/settings${path}?demo=1${more ? `&${more}` : ''}`);
    await storeReady(page);
    await expect(page.locator('.page h1, .page h2').first()).toBeVisible();
    await inEveryLight(page, `settings${path!.replace('/', '-')}`, tag(info));
  }
});

test('Settings: the question before something goes', async ({ page }, info) => {
  await page.goto('/settings/sun?demo=1');
  await storeReady(page);
  await page.getByRole('button', { name: /Forget where/ }).click();
  await expect(page.getByRole('dialog').or(page.getByRole('alertdialog'))).toBeVisible();
  await inEveryLight(page, 'question', tag(info), '.confirm-backdrop');
});

test('The Plan, a piece picked on it, and the floor plan and photo pages', async ({ page }, info) => {
  await openPlan(page);
  await inEveryLight(page, 'plan', tag(info));
  await openPanel(page);
  await page.locator('.plan-list-btn').first().click();
  await expect(page.locator('.plan-panel')).toContainText(/Delete|Size/);
  // A room can only be locked, not grouped or put in front: that one key keeps the size of a key.
  const lock = page.locator('.plan-panel').getByRole('button', { name: 'Lock it' });
  expect((await lock.boundingBox())!.width).toBeLessThan(150);
  await inEveryLight(page, 'plan-picked', tag(info));
  for (const path of ['/plan/import?demo=1', '/plan/photos?demo=1&room=living', '/plan/window?demo=1&window=0']) {
    await page.goto(path);
    await storeReady(page);
    await expect(page.locator('.page h1').first()).toBeVisible();
    await inEveryLight(page, path.slice(6, path.indexOf('?')), tag(info));
  }
});

test('Home: the keys, the lamp panel, the room plate and the sky menu', async ({ page }, info) => {
  await openHome(page);
  await settled(page);
  await inEveryLight(page, 'home', tag(info), '#root');
  // A phone's two sheets (docs/LOOK.md "A calm Home"), and the sky's card inside More.
  if (isPhone(info)) {
    await scenes(page);
    await inEveryLight(page, 'sheet-scenes', tag(info), '.calm-sheet');
    await closeSheet(page);
    await page.locator('.calm-more').click();
    await inEveryLight(page, 'sheet-more', tag(info), '.calm-sheet');
    await closeSheet(page);
  }
  await (await litLamp(page, isPhone(info))).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await settled(page);
  await inEveryLight(page, 'lamp', tag(info), '#root');
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.__lumenStore!.setFocusRoom('living'));
  await expect(page.getByRole('region', { name: 'Living room lights' })).toBeVisible();
  await settled(page);
  await inEveryLight(page, 'room', tag(info), '#root');
});

test('Home, from room to room: the plate has the new room’s lamps at once, and the room stands beside it', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openHome(page);
  await settled(page);
  const at = async (id: string, name: string) => {
    await page.evaluate((r) => window.__lumenStore!.setFocusRoom(r), id);
    const plate = page.getByRole('region', { name: `${name} lights` });
    await expect(plate).toBeVisible();
    await settled(page);
    return plate.evaluate((e, r) => {
      const s = window.__lumenStore!.get(), room = s.layout.rooms.find((x) => x.id === r)!, h = window.__lumen!.house!, b = h.ui.roomBox(r)!, m = h.ui.moved ?? { k: 1, x: 0, y: 0 };
      const w = e.parentElement!.clientWidth, hh = e.parentElement!.clientHeight;
      return {
        lamps: e.querySelectorAll('.light-rows > *').length, own: s.layout.fixtures.filter((f) => f.roomId === room.id && f.hueLightId).length,
        x: w / 2 + ((b.l + b.r) / 2 - w / 2) * m.k + m.x, y: hh / 2 + ((b.t + b.b) / 2 - hh / 2) * m.k + m.y, left: (e as HTMLElement).offsetLeft, top: (e as HTMLElement).offsetTop,
      };
    }, id);
  };
  for (const [id, name] of [['living', 'Living room'], ['hall', 'Hallway'], ['living', 'Living room'], ['bath', 'Bathroom'], ['hall', 'Hallway']] as const) {
    const p = await at(id, name);
    expect(p.lamps, `${name}: its own lamps`).toBe(p.own);
    expect(p.x, `${name}: in sight`).toBeGreaterThan(0);
    // The middle of the room is over the phone's sheet, or left of the computer's plate.
    if (isPhone(info)) expect(p.y, name).toBeLessThan(p.top); else expect(p.x, name).toBeLessThan(p.left);
  }
});

test('one light: low sun warms the page and throws the shadows to one side, after dark the plates are dark', async ({ page }) => {
  await page.goto('/rooms?demo=1');
  await storeReady(page);
  const light = async (sky: string) => {
    await page.evaluate((t) => window.__lumenStore!.setTimeOfDay(t as 'night'), sky);
    // The colours are there in the next picture (WebKit on Linux gives the old ones until then).
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    return page.evaluate(() => {
      const s = document.documentElement.style, n = (k: string) => parseFloat(s.getPropertyValue(k));
      return { finish: document.documentElement.dataset.light, side: Math.sign(n('--lx')), reach: n('--reach'), warm: n('--low-sun'), wall: getComputedStyle(document.querySelector('.shell')!).backgroundColor };
    });
  };
  const noon = await light('afternoon'), low = await light('sunset'), dark = await light('night');
  expect(noon).toMatchObject({ finish: 'day', warm: 0 });
  expect(low.finish).toBe('day');
  expect(low.warm).toBeGreaterThan(80);
  expect(low.reach).toBeGreaterThan(noon.reach * 4); // long shadows
  expect(low.side).toBe(-noon.side || low.side);
  expect(new Set([noon.wall, low.wall, dark.wall]).size).toBe(3);
  expect(dark.finish).toBe('night');

  // After dark the lamps light the wall: all of them off, and it is darker.
  const pool = () => page.locator('.shell').evaluate((e) => parseFloat(/rgba\(255, 206, 150, ([\d.]+)\)/.exec(getComputedStyle(e).backgroundImage)![1]!));
  const lit = await pool();
  await page.getByRole('button', { name: 'All off' }).click();
  await expect.poll(pool).toBeLessThan(lit / 2);
});

test('light changes softly, and at once with Reduce motion', async ({ page }) => {
  await page.goto('/rooms?demo=1');
  await storeReady(page);
  await page.evaluate(() => window.__lumenStore!.setTimeOfDay('afternoon'));
  const fades = () => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).transitionDuration));
  expect(await fades()).toBeLessThan(0.01);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(fades).toBe(0.6);
});

test('the plan has its size with its first picture, without waiting for the browser to report one', async ({ page }) => {
  await page.addInitScript(() => { window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }; });
  await page.goto('/plan?demo=1');
  const plan = page.getByRole('application', { name: /Floor plan/ });
  await expect(plan).toBeVisible();
  const box = (await plan.boundingBox())!;
  expect(box.width).toBeGreaterThan(300);
  expect(box.height).toBeGreaterThan(300);
});
