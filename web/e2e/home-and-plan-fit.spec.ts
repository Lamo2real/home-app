import { expect, test, type Page } from './test';
import { homeUp, isPhone, openPanel, openPlan, SHOTS, stopsMoving, storeReady, watchErrors } from './helpers';

/**
 * Things that must fit on every screen: the lamp buttons on the 3D home, the room names on the Plan,
 * the live-sky chip, and the help when there is nothing to show yet. Demo home, no network.
 */

/**
 * Waits until the lamp buttons show and stop moving (the camera has framed the home). On a slow machine the
 * first frames can hold still before the framing starts, with every button still hidden: those don't count. Nor does
 * a moment between two slow frames of the way in, when only some of the names have come: nothing may be left to draw.
 */
async function hotspotsSettled(page: Page) {
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  let last = '';
  await expect.poll(async () => {
    const now = await page.locator('.hotspot, .room-tag:not(.building-home)').evaluateAll((els) => els
      .filter((e) => (e as HTMLElement).style.visibility !== 'hidden')
      .map((e) => (e as HTMLElement).style.transform).join('|'));
    const drawing = await page.evaluate(() => !!window.__lumen!.house?.drawing);
    const same = !drawing && now === last && now !== '';
    last = drawing ? '' : now;
    return same;
  }, { intervals: [300, 300, 500, 500, 1000], timeout: 30_000 }).toBe(true);
}

async function hotspotCentres(page: Page) {
  return page.locator('.hotspot').evaluateAll((els) => els
    .filter((e) => (e as HTMLElement).style.visibility !== 'hidden')
    .map((e) => { const r = e.getBoundingClientRect(); return { name: e.getAttribute('aria-label') ?? '', x: r.x + r.width / 2, y: r.y + r.height / 2 }; }));
}

test('every lamp button on the 3D home is on screen and none sits on another', async ({ page }, info) => {
  test.setTimeout(150_000);
  const sizes = isPhone(info) ? [{ width: 360, height: 780 }, { width: 375, height: 812 }, { width: 402, height: 874 }] : [page.viewportSize()!];
  for (const size of sizes) {
    await page.setViewportSize(size);
    await page.goto('/?demo=1');
    await hotspotsSettled(page);
    if (isPhone(info)) {
      // From far away a room's name stands for its lamps, with its light key lit when some are on. Gone to a room, each lamp is there.
      expect(await hotspotCentres(page)).toEqual([]);
      for (const [name, on] of [['Living room', 'true'], ['Kitchen', 'false']] as const) {
        const key = page.getByRole('switch', { name: `${name} lights`, exact: true });
        await expect(key).toBeVisible();
        await expect(key).toHaveAttribute('aria-checked', on);
        await expect(key.locator('.opal')).toHaveAttribute('data-on', on);
      }
      await page.locator('.room-tag', { hasText: 'Living room' }).click();
      await stopsMoving(page.getByRole('region', { name: 'Living room lights' }));
      await hotspotsSettled(page);
    }
    // (The camera is on this room then: the lamps of the others may lie past the edge.)
    const spots = (await hotspotCentres(page)).filter((s) => !isPhone(info) || s.name.includes(', Living room, '));
    expect(spots.length).toBeGreaterThan(isPhone(info) ? 2 : 5);
    for (const s of spots) {
      expect(s.x, `${s.name} at ${size.width}`).toBeGreaterThanOrEqual(0);
      expect(s.x, `${s.name} at ${size.width}`).toBeLessThanOrEqual(size.width);
      expect(s.y, `${s.name} at ${size.width}`).toBeGreaterThanOrEqual(0);
      expect(s.y, `${s.name} at ${size.width}`).toBeLessThanOrEqual(size.height);
    }
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) {
        const d = Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.y - spots[j]!.y);
        expect(d, `${spots[i]!.name} / ${spots[j]!.name} at ${size.width}`).toBeGreaterThanOrEqual(47.5);
      }
    }
    if (size.width === 402 || !isPhone(info)) await page.screenshot({ path: `${SHOTS}/fit-${info.project.name}-${size.width}.png` });
  }
});

test('no bar covers a room’s name on any phone, upright or held sideways', async ({ page }, info) => {
  test.skip(!isPhone(info), 'phone sizes');
  test.setTimeout(150_000);
  for (const size of [{ width: 402, height: 874 }, { width: 402, height: 714 }, { width: 375, height: 667 }, { width: 320, height: 568 }, { width: 874, height: 402 }, { width: 568, height: 320 }]) {
    await page.setViewportSize(size);
    await page.goto('/?demo=1');
    await hotspotsSettled(page);
    const covered = await page.locator('.room-tag:not(.building-home)').evaluateAll((els, d) => els.filter((e) => {
      const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
      return (e as HTMLElement).style.visibility !== 'hidden' && [[0, 0], [-d, 0], [d, 0], [0, -d], [0, d]].some(([dx, dy]) => !document.elementFromPoint(x + dx!, y + dy!)?.closest('.overlay'));
    }).map((e) => e.textContent), 12);
    const names = await page.locator('.room-tag:not(.building-home)').evaluateAll((els) => els.map((e) => ({
      name: e.textContent, shown: (e as HTMLElement).style.visibility !== 'hidden', settled: e.hasAttribute('data-settle'), offscreen: (e as HTMLElement).dataset.offscreen, wide: (e.querySelector('.room-tag-pill') as HTMLElement | null)?.offsetWidth,
    })));
    const view = await page.evaluate(() => ({ frames: window.__lumen!.frames(), drawing: window.__lumen!.house?.drawing }));
    expect(names.filter((n) => n.shown).length, `names shown at ${size.width} x ${size.height}: ${JSON.stringify({ view, names })}`).toBeGreaterThanOrEqual(5);
    expect(covered, `${size.width} x ${size.height}`).toEqual([]);
    if (size.height !== 320) continue;
    // A very small phone held sideways: every key is a whole 48 px at one side or the other, and none lies over the home between.
    const keys = await page.locator('.topbar button, .sky-row button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => ({ l: r.left, r: r.right, h: r.height })));
    expect(keys.length).toBeGreaterThanOrEqual(5);
    for (const k of keys) {
      expect(k.h).toBeGreaterThanOrEqual(48);
      expect(k.r < size.width * 0.25 || k.l > size.width * 0.75, JSON.stringify(k)).toBe(true);
    }
  }
});

test('the live-sky readout is never cut off', async ({ page }, info) => {
  await page.goto('/?demo=1');
  await homeUp(page);
  if (isPhone(info)) await page.getByRole('button', { name: 'More', exact: true }).click(); // it is in the sheet there
  const chip = page.locator('.sky-summary');
  await expect(chip).toBeVisible();
  const { sw, cw } = await chip.evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth }));
  expect(sw).toBeLessThanOrEqual(cw);
  const box = (await page.locator('.sky-chip').boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(48);
  await page.locator('.sky-chip').click();
  const card = page.locator('.sky-card');
  if (isPhone(info)) {
    // Its card is part of the sheet, which scrolls to its last line.
    await card.evaluate((e) => e.scrollIntoView({ block: 'end' }));
    const [c, sheet] = [(await card.boundingBox())!, (await page.locator('.calm-sheet-body').boundingBox())!];
    expect(c.y + c.height).toBeLessThanOrEqual(sheet.y + sheet.height + 1);
    expect(c.x).toBeGreaterThanOrEqual(sheet.x);
    expect(c.x + c.width).toBeLessThanOrEqual(sheet.x + sheet.width);
    expect(await card.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(0);
    expect(c.height).toBeGreaterThan(200);
    return;
  }
  // Its card ends above the shelf of scenes, and its last line can be read there.
  await card.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  const [c, shelf] = [(await card.boundingBox())!, (await page.locator('.scenebar').boundingBox())!];
  expect(c.y + c.height).toBeLessThanOrEqual(shelf.y);
  expect(c.height).toBeGreaterThan(200);
});

test('a message with no button has as much room after its words as before them', async ({ page, context }) => {
  await page.goto('/?demo=1');
  await storeReady(page);
  // A real home's note: the demo's pretend lamps need no internet, so it says nothing there (access.spec.ts).
  await page.evaluate(() => (window.__lumenStore as unknown as { set(p: object): void }).set({ mode: 'hue' }));
  await context.setOffline(true);
  const toast = page.locator('.toast', { hasText: 'offline' });
  await expect(toast).toBeVisible();
  const pad = await toast.evaluate((e) => { const s = getComputedStyle(e); return [s.paddingLeft, s.paddingRight]; });
  expect(pad[1]).toBe(pad[0]);
  await context.setOffline(false);
});

test('a new home with no lamps and no plan offers the floor plan first', async ({ page }) => {
  await page.goto('/?demo=1');
  await storeReady(page);
  // The demo bridge keeps refreshing its own lamps back in (the new-home state can't last there), so set
  // the state, wait for the card and press its button in one step inside the page.
  const seen = await page.evaluate(async () => {
    const st = window.__lumenStore! as unknown as { get(): { home: { lights: unknown[] } }; set(p: object): void; setVisible(v: boolean): void; editLayout(op: (l: object) => object): boolean };
    for (let tries = 0; tries < 20; tries++) {
      st.setVisible(false);
      st.editLayout((l) => ({ ...l, walls: [], rooms: [], furniture: [], fixtures: [] }));
      st.set({ mode: 'hue', home: { ...st.get().home, lights: [] } });
      for (let f = 0; f < 10; f++) {
        await new Promise(requestAnimationFrame);
        const card = document.querySelector<HTMLElement>('[data-testid="home-add-plan"]');
        const own = card && [...card.querySelectorAll('button')].find((b) => b.textContent === 'Use my own floor plan');
        if (card && own) {
          const r = { text: card.textContent ?? '', height: own.getBoundingClientRect().height };
          own.click();
          return r;
        }
      }
    }
    return null;
  });
  expect(seen).not.toBeNull();
  expect(seen!.text).toContain('Add your floor plan');
  expect(seen!.height).toBeGreaterThanOrEqual(48);
  await expect(page.getByRole('heading', { level: 1, name: 'Use my own floor plan' })).toBeVisible();
});

test('an empty plan says what to do on Home, and lamps not on the plan too', async ({ page }, info) => {
  const errors = watchErrors(page);
  await page.goto('/?demo=1');
  await storeReady(page);
  await expect(page.getByTestId('home-empty')).toHaveCount(0);

  // Lamps not put on the plan: the note, the Plan, and the lamp list.
  await page.evaluate(() => window.__lumenStore!.editLayout((l) => ({ ...l, fixtures: l.fixtures.map(({ hueLightId: _h, ...f }) => f) })));
  const note = page.getByTestId('home-empty');
  await expect(note).toContainText(/\d+ lamps are not on your plan/);
  await expect(note.getByRole('button', { name: 'Put them in their rooms' })).toBeVisible();
  await expect(note.getByRole('button', { name: 'Use the lamp list' })).toBeVisible();

  // No walls at all.
  await page.evaluate(() => window.__lumenStore!.editLayout((l) => ({ ...l, walls: [], rooms: [], furniture: [], fixtures: [] })));
  await expect(note).toContainText('Your home isn’t drawn yet');
  for (const name of ['Use my own floor plan', 'Draw my floor plan', 'Use the lamp list']) {
    const b = (await note.getByRole('button', { name }).boundingBox())!;
    expect(b.height, name).toBeGreaterThanOrEqual(48);
  }
  await homeUp(page); // the lamps still work
  await page.screenshot({ path: `${SHOTS}/home-empty-${info.project.name}.png` });

  // The sidebar's room buttons say why they can't show a room.
  if (!isPhone(info)) {
    const room = page.locator('.side-room-btn').first();
    await expect(room).toBeDisabled();
    await expect(room).toHaveAttribute('title', /isn’t on your floor plan yet/);
    const why = await room.getAttribute('aria-describedby');
    await expect(page.locator(`#${why}`)).toContainText('isn’t on your floor plan yet');
  }

  await note.getByRole('button', { name: 'Use the lamp list' }).click();
  await expect(page).toHaveURL(/\/rooms/);
  expect(errors).toEqual([]);
});

test('room names on the Plan are not covered by lamps or wall lengths', async ({ page }, info) => {
  await openPlan(page);
  await stopsMoving(page.locator('.pl-room-label').first());
  const clashes = await page.evaluate(() => {
    const out: string[] = [];
    const labels = [...document.querySelectorAll<SVGTextElement>('.pl-room-label')].map((e) => ({ name: e.textContent ?? '', r: e.getBoundingClientRect() }));
    const dims = [...document.querySelectorAll<SVGTextElement>('.pl-dim')].map((e) => ({ name: e.textContent ?? '', r: e.getBoundingClientRect() }));
    const lamps = [...document.querySelectorAll<SVGCircleElement>('.pl-fixture .pl-hit-area')].map((e) => {
      const r = e.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, rad: r.width / 2 - 4 }; // the hit area is the symbol + 4
    });
    const hit = (a: DOMRect, b: DOMRect) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    for (const l of labels) {
      for (const d of dims) if (hit(l.r, d.r)) out.push(`${l.name} / wall ${d.name}`);
      for (const c of lamps) {
        const x = Math.max(l.r.left, Math.min(c.x, l.r.right)), y = Math.max(l.r.top, Math.min(c.y, l.r.bottom));
        if (Math.hypot(c.x - x, c.y - y) < c.rad - 1) out.push(`${l.name} / lamp`);
      }
    }
    for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) if (hit(labels[i]!.r, labels[j]!.r)) out.push(`${labels[i]!.name} / ${labels[j]!.name}`);
    return { out, count: labels.length };
  });
  await page.screenshot({ path: `${SHOTS}/plan-labels-${info.project.name}.png` });
  expect(clashes.count).toBeGreaterThan(3);
  expect(clashes.out).toEqual([]);
});

test('on the narrowest phone the words under the Plan’s tools stand clear of them, however many rows the tools take', async ({ page }, info) => {
  test.skip(!isPhone(info), 'the tools take rows on a phone');
  await page.setViewportSize({ width: 320, height: 568 });
  await openPlan(page);
  await page.getByRole('toolbar', { name: 'Plan tools' }).getByRole('button', { name: 'Wall', exact: true }).click();
  const bar = page.locator('.plan-toolbar'), words = page.locator('.plan-drawing');
  await expect(words).toBeVisible();
  const [b, w] = [(await bar.boundingBox())!, (await words.boundingBox())!];
  expect(w.y).toBeGreaterThanOrEqual(b.y + b.height);
  await words.getByRole('button', { name: 'Cancel' }).click();
  await expect(words).toHaveCount(0);
});

test('Settings, My home: its buttons all fit their words', async ({ page }) => {
  await page.goto('/settings/home?demo=1');
  const own = page.getByRole('button', { name: 'Use my own floor plan' });
  const draw = page.getByRole('button', { name: 'Draw my floor plan' });
  await expect(own).toBeVisible();
  const a = (await own.boundingBox())!, b = (await draw.boundingBox())!;
  const parent = (await own.locator('..').boundingBox())!;
  expect(a.width).toBeLessThan(parent.width - 20);
  expect(Math.abs(a.height - b.height)).toBeLessThan(1);
  expect(a.height).toBeGreaterThanOrEqual(48);
});

test('a plan picture to trace starts centred on the home and moves by exact cm', async ({ page }, info) => {
  await page.goto('/plan/import?demo=1');
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 1200; c.height = 800;
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, 1200, 800);
    g.strokeStyle = '#111'; g.lineWidth = 12; g.strokeRect(100, 100, 1000, 600);
    return c.toDataURL('image/png').split(',')[1]!;
  });
  await page.locator('label.imp-file input[type=file]').setInputFiles({ name: 'plan.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await page.getByLabel('How long is the line?').fill('1040');
  await page.getByRole('button', { name: 'Trace it by hand' }).click();
  await expect(page).toHaveURL(/\/plan/);
  const image = page.locator('image.pl-underlay');
  await expect(image).toHaveCount(1);
  await stopsMoving(image);

  // Centred on the walls already drawn (the sample home), not with its corner in the middle.
  const centre = async () => page.evaluate(() => {
    const img = document.querySelector('image.pl-underlay')!.getBoundingClientRect();
    const walls = [...document.querySelectorAll('.pl-wall')].map((w) => w.getBoundingClientRect());
    const l = Math.min(...walls.map((w) => w.left)), r = Math.max(...walls.map((w) => w.right));
    const t = Math.min(...walls.map((w) => w.top)), b = Math.max(...walls.map((w) => w.bottom));
    return { img: [img.x + img.width / 2, img.y + img.height / 2], walls: [(l + r) / 2, (t + b) / 2], scale: img.width };
  });
  const c0 = await centre();
  expect(Math.abs(c0.img[0]! - c0.walls[0]!)).toBeLessThan(3);
  expect(Math.abs(c0.img[1]! - c0.walls[1]!)).toBeLessThan(3);

  // Move it with the exact fields under "Your own floor plan".
  if (isPhone(info)) {
    await openPanel(page);
  }
  const move = page.getByRole('group', { name: 'Move the picture' });
  await move.scrollIntoViewIfNeeded();
  const x = move.getByLabel('X', { exact: true });
  const before = Number(await x.inputValue());
  await x.fill(String(before + 100));
  await x.press('Enter');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('lumen.underlay') ?? '{}').offset);
  expect(Math.round(saved[0] * 100)).toBe(before + 100);
  await expect.poll(async () => (await centre()).img[0]! - c0.img[0]!).toBeGreaterThan(3); // 1 m to the right
});

test('choosing furniture or a lamp on a phone leaves the whole plan in sight, and puts it back after', async ({ page }, info) => {
  test.skip(!isPhone(info), 'the sheet is the phone\'s');
  await page.goto('/plan?demo=1');
  await storeReady(page);
  const names = page.locator('.pl-room-label'), sheet = page.locator('.plan-panel');
  await expect(names.first()).toBeVisible();
  const tops = () => names.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().y)));
  const before = await tops();
  for (const tool of ['Furniture', 'Lamp']) {
    await page.getByRole('button', { name: tool, exact: true }).click();
    await expect(sheet).toHaveAttribute('data-open', 'true');
    await stopsMoving(sheet);
    await expect.poll(async () => {
      const top = (await sheet.boundingBox())!.y, bar = (await page.locator('.plan-toolbar').boundingBox())!;
      const [y0, y1] = await names.evaluateAll((els) => { const r = els.map((e) => e.getBoundingClientRect()); return [Math.min(...r.map((b) => b.top)), Math.max(...r.map((b) => b.bottom))]; });
      return y0! >= bar.y + bar.height && y1! <= top;
    }, { message: tool }).toBe(true);
  }
  // The last piece of a row is reached by flicking it, and is whole then.
  await page.getByRole('button', { name: 'Furniture', exact: true }).click();
  const last = page.locator('.plan-cat-item').last();
  await last.scrollIntoViewIfNeeded();
  const box = (await last.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await last.click();
  await expect(sheet).toHaveAttribute('data-open', 'false');
  // If the names do not come back, say what floats over the plan, so a build machine's log tells why.
  await expect.poll(tops).toEqual(before).catch(async (e: Error) => {
    const state = await page.evaluate(() => ({
      over: [...document.querySelectorAll('.plan-toolbar, .plan-drawing, .plan-hint, .plan-scale, .plan-compass, .plan-panel, .plan-canvas')]
        .map((n) => { const r = n.getBoundingClientRect(); return `${n.getAttribute('class')} y${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)} ${(n.textContent ?? '').slice(0, 60)}`; }),
      names: [...document.querySelectorAll('.pl-room-label')].map((n) => { const r = n.getBoundingClientRect(); return `${n.textContent} ${Math.round(r.x)},${Math.round(r.y)}`; }),
      furniture: document.querySelectorAll('.pl-furniture > *').length,
    }));
    throw new Error(`${e.message}\nOn the plan: ${JSON.stringify(state)}`);
  });
});

/** Where every room's name is on the Plan. */
const namesAt = (page: Page) => page.locator('.pl-room-label').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return `${e.textContent} ${Math.round(r.x)},${Math.round(r.y)}`; }));

test('the room names come back when the sheet\'s height is told late, as on a slow device', async ({ page }, info) => {
  test.skip(!isPhone(info), 'the sheet is the phone\'s');
  // Every size report comes 0.6 s late, so what floats over the plan moves well after the last tap.
  await page.addInitScript(() => {
    const Sizes = window.ResizeObserver;
    window.ResizeObserver = class extends Sizes {
      constructor(told: ResizeObserverCallback) { super((entries, watcher) => { setTimeout(() => told(entries, watcher), 600); }); }
    };
  });
  await page.goto('/plan?demo=1');
  await storeReady(page);
  await expect(page.locator('.pl-room-label').first()).toBeVisible();
  await stopsMoving(page.locator('.plan-compass'));
  await page.waitForTimeout(1_000); // (the late reports are all in)
  const before = await namesAt(page);
  await page.getByRole('button', { name: 'Furniture', exact: true }).click();
  await stopsMoving(page.locator('.plan-panel'));
  const last = page.locator('.plan-cat-item').last();
  await last.scrollIntoViewIfNeeded();
  await last.click();
  await expect(page.locator('.plan-panel')).toHaveAttribute('data-open', 'false');
  await page.waitForTimeout(1_000);
  await expect.poll(() => namesAt(page)).toEqual(before);
});

test('choosing a tool on a phone raises no error while what floats over the plan moves', async ({ page }, info) => {
  test.skip(!isPhone(info), 'the sheet is the phone\'s');
  const errors = watchErrors(page);
  await openPlan(page);
  await stopsMoving(page.locator('.plan-compass'));
  // The sheet loses its room keys, so its height is told on and the note moves, all while sizes are being told.
  for (const name of ['Wall', 'Select', 'Door', 'Select']) {
    await page.getByRole('button', { name, exact: true }).click();
    await stopsMoving(page.locator('.plan-compass'));
  }
  expect(errors).toEqual([]);
});

test('the room names come back when a first-use tip is put away', async ({ page }, info) => {
  test.skip(!isPhone(info), 'the tip lies on the rooms only on a phone');
  await openPlan(page);
  await expect(page.locator('.pl-room-label').first()).toBeVisible();
  await stopsMoving(page.locator('.plan-compass'));
  const without = await namesAt(page);
  await page.addInitScript(() => localStorage.setItem('lumen.plan.hints', '[]'));
  await page.reload();
  await storeReady(page);
  const tip = page.locator('.plan-tip');
  await expect(tip).toBeVisible();
  await expect.poll(() => namesAt(page), { message: 'the names step out from under the tip' }).not.toEqual(without);
  await page.getByRole('button', { name: 'Got it' }).click();
  await expect(tip).toHaveCount(0);
  await expect.poll(() => namesAt(page)).toEqual(without);
});

test('in a narrow window the keys on Home stay small and the sun line keeps off the home\'s sign', async ({ page }, info) => {
  test.skip(isPhone(info), 'a computer window made narrow');
  test.setTimeout(150_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const width of [500, 646]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/?demo=1');
    await hotspotsSettled(page);
    const keys = async () => {
      for (const key of await page.locator('.views .chip:visible').all()) {
        const r = (await key.boundingBox())!;
        expect(r.height, `a key's height at ${width}`).toBeGreaterThanOrEqual(48);
        expect(r.height, `a key's height at ${width}`).toBeLessThanOrEqual(52);
        expect(r.width, `a key's width at ${width}`).toBeLessThanOrEqual(170);
      }
    };
    await keys();
    await page.getByRole('button', { name: 'Outside: show the whole building' }).click();
    const sign = page.locator('.building-home'), sun = page.locator('.sky-chip');
    await expect(sign).toBeEnabled();
    await expect.poll(async () => {
      const a = await sign.boundingBox(), b = await sun.boundingBox();
      return !!a && !!b && (a.y >= b.y + b.height || a.x >= b.x + b.width || b.x >= a.x + a.width);
    }).toBe(true);
    await keys();
    await page.screenshot({ path: `${SHOTS}/home-narrow-${width}-${info.project.name}.png` });
  }
});

test('opened on the building in the narrowest window, the home\'s sign is clear of the keys', async ({ page }, info) => {
  test.skip(isPhone(info), 'a computer window made narrow');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => localStorage.setItem('lumen.startView', 'building'));
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/?demo=1');
  await expect(page.locator('.building-home')).toBeEnabled();
  // So narrow, Home is the phone's: the sun's line is under More, and the sign keeps off the top row and the bar.
  await expect(page.locator('.calm-bar')).toBeVisible();
  await expect(page.locator('.sky-chip')).toHaveCount(0);
  await page.waitForTimeout(1_000); // (the camera comes to rest)
  const a = (await page.locator('.building-home .room-tag-pill').boundingBox())!;
  const keys = await page.locator('.topbar .chip:visible, .calm-bar').all();
  expect(keys.length).toBeGreaterThanOrEqual(2);
  for (const key of keys) {
    const b = (await key.boundingBox())!;
    expect(a.y >= b.y + b.height || a.y + a.height <= b.y || a.x >= b.x + b.width || b.x >= a.x + a.width, JSON.stringify({ a, b })).toBe(true);
  }
});

test('in a narrow window with wide letters no key on Home runs off the side', async ({ page }, info) => {
  test.skip(isPhone(info), 'a computer window made narrow');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 480, height: 800 });
  await page.goto('/?demo=1');
  await page.addStyleTag({ content: '* { font-family: Verdana, sans-serif !important; letter-spacing: 0.02em !important; }' });
  await hotspotsSettled(page);
  const keys = page.locator('.views .chip:visible');
  await expect(keys).toHaveCount(4);
  for (const key of await keys.all()) {
    const r = (await key.boundingBox())!;
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(480);
  }
});
