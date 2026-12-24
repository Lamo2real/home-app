/**
 * The home tour's engine shots in a real browser (docs/TOUR.md "Engine API (CONTRACT v1.18)", "Performance"), in demo
 * mode: the plan, the walls rising, one room filling in and the whole home on its ring, driven straight through
 * `house.tour` (the tour screen comes on top of these). Each shot ends still and then draws 0 frames; Reduce motion
 * cuts each shot in one frame; end() gives Home back. Screenshots of the 3D view alone go to web/review.
 */
import { expect, test, type Page } from './test';
import { SHOTS } from './helpers';
import type { TourEvent, TourShot } from '../src/engine';

declare global { interface Window { __tourEvents?: TourEvent[] } }

async function openDemo(page: Page) {
  await page.goto('/?demo=1');
  await expect(page.getByRole('button', { name: /^Time of day:/ })).toBeVisible();
  // The tour fills the window: the sidebar and the tab bar step aside (docs/TOUR.md "What the owner sees").
  await page.addStyleTag({ content: '.sidebar, .tabbar { display: none !important } .stage { position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100dvh !important; margin: 0 !important; z-index: 5 }' });
  await page.waitForTimeout(100);
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0 && !window.__lumen!.house!.drawing);
  await page.evaluate(() => {
    window.__tourEvents = [];
    window.__lumen!.house!.on('tour', (e) => window.__tourEvents!.push(e));
  });
}

/** Insets like the tour screen's: the HUD left and the card right on a computer, the HUD on top and the card below on a phone. */
async function start(page: Page) {
  await page.evaluate(() => {
    const w = innerWidth, phone = w < 768;
    const insets = phone ? { top: 190, right: 0, bottom: 300, left: 0 } : { top: 90, right: 56 + 360, bottom: 120, left: 56 + 360 };
    window.__lumen!.house!.tour.start(insets);
  });
}

/** Shows a shot and waits until it is still and nothing is being drawn. */
async function show(page: Page, shot: TourShot, instant = false) {
  await page.evaluate(([s, i]) => { window.__tourEvents = []; window.__lumen!.house!.tour.show(s, { instant: i }); }, [shot, instant] as const);
  await page.waitForFunction(() => window.__tourEvents!.at(-1)?.phase === 'still' && !window.__lumen!.house!.drawing, undefined, { timeout: 60_000 });
}

/** The 3D view alone: the Home bars and buttons hidden for the picture. */
async function shoot(page: Page, name: string) {
  await page.addStyleTag({ content: 'body * { visibility: hidden !important } .stage canvas { visibility: visible !important }' });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test('the tour shots: plan, rise, a room, the whole home; still between them and Home back after', async ({ page }, info) => {
  await openDemo(page);
  await start(page);
  expect(await page.evaluate(() => window.__lumen!.house!.tour.running)).toBe(true);
  expect(await page.evaluate(() => window.__lumen!.house!.walk('living'))).toBe(false);

  const shots: [TourShot, string][] = [
    [{ kind: 'plan' }, 'plan'], [{ kind: 'rise' }, 'rise'], [{ kind: 'room', roomId: 'living' }, 'room-living'],
    [{ kind: 'room', roomId: 'kitchen' }, 'room-kitchen'], [{ kind: 'whole' }, 'whole'],
  ];
  for (const [shot, name] of shots) {
    await show(page, shot);
    const events = await page.evaluate(() => window.__tourEvents!);
    expect(events[0]!.phase).toBe('moving');
    expect(events.at(-1)).toEqual({ shot, phase: 'still', progress: 1 });
    if (shot.kind === 'room') expect(events.some((e) => e.phase === 'filling')).toBe(true);
    // Reading a step costs nothing: no frames while it is still.
    const f0 = await page.evaluate(() => window.__lumen!.frames());
    await page.waitForTimeout(700);
    expect(await page.evaluate(() => window.__lumen!.frames())).toBe(f0);
    await shoot(page, `tour-engine-${name}-${info.project.name}`);
  }

  await page.evaluate(() => window.__lumen!.house!.tour.end());
  await page.waitForFunction(() => !window.__lumen!.house!.drawing);
  expect(await page.evaluate(() => window.__lumen!.house!.tour.running)).toBe(false);
  // Home draws nothing by itself, but for Live's sun: a step every 30 s, one frame each (docs/LIVE-SUN.md). When a
  // step falls in the half second, look again: the next is 30 s away.
  const idle = () => page.evaluate(() => ({ frames: window.__lumen!.frames(), sun: window.__lumenStore!.get().now }));
  let from = await idle();
  await page.waitForTimeout(500);
  let to = await idle();
  if (to.sun !== from.sun) { from = await idle(); await page.waitForTimeout(500); to = await idle(); }
  expect(to.frames).toBe(from.frames);
});

test('Reduce motion: each shot is one frame', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openDemo(page);
  await start(page);
  await page.waitForFunction(() => !window.__lumen!.house!.drawing);
  for (const shot of [{ kind: 'plan' }, { kind: 'rise' }, { kind: 'room', roomId: 'bedroom' }, { kind: 'whole' }] as TourShot[]) {
    const f0 = await page.evaluate(() => window.__lumen!.frames());
    await show(page, shot);
    expect(await page.evaluate(() => window.__lumen!.frames())).toBe(f0 + 1);
    expect(await page.evaluate(() => window.__tourEvents!.map((e) => e.phase))).toEqual(['still']);
  }
  await page.evaluate(() => window.__lumen!.house!.tour.end());
});

test('no shader is built mid-tour, and no frame of a move stalls', async ({ page }, info) => {
  // Every WebGL program link is counted (docs/TOUR.md "Performance": the tour builds its shaders when it opens).
  await page.addInitScript(() => {
    const w = window as unknown as { __links: number };
    w.__links = 0;
    for (const P of [WebGLRenderingContext, WebGL2RenderingContext]) {
      const link = P.prototype.linkProgram;
      P.prototype.linkProgram = function (this: WebGLRenderingContext, p: WebGLProgram) { w.__links++; return link.call(this, p); };
    }
  });
  await openDemo(page);
  await start(page);
  // start() builds and draws every look once; from then on nothing is linked.
  await page.waitForFunction(() => !window.__lumen!.house!.drawing, undefined, { timeout: 60_000 });
  const linksAt = () => page.evaluate(() => (window as unknown as { __links: number }).__links);
  const before = await linksAt();
  await page.evaluate(() => {
    const w = window as unknown as { __moves: number[]; __where: string[]; __costs: number[]; __cost: number; __phase: string; __at: string };
    w.__moves = [];
    w.__costs = [];
    w.__cost = 0;
    w.__where = [];
    w.__phase = '';
    w.__at = '';
    let last = 0;
    let progress = 0;
    window.__lumen!.house!.on('tour', (e) => {
      w.__at = `${e.shot.kind}${e.shot.kind === 'room' ? ` ${e.shot.roomId}` : ''} ${e.phase} ${e.progress.toFixed(2)}`;
      progress = e.progress;
      if (e.phase !== 'moving') { w.__phase = e.phase; } else if (w.__phase !== 'moving') { w.__phase = 'moving'; last = 0; }
    });
    window.__lumen!.house!.on('frame', () => {
      const t = performance.now();
      // Frame to frame inside one move, once the camera moves: a move's first frame draws where it starts (after a
      // still, idle step), and its clock starts after it (docs/TOUR.md "Motion").
      if (w.__phase === 'moving' && last) { w.__moves.push(t - last); w.__where.push(w.__at); w.__costs.push(w.__cost); }
      last = w.__phase === 'moving' && progress > 0 ? t : 0;
    });
  });
  /** What a picture of this view costs with nothing moving: the middle of a few drawn one after the other. */
  const costHere = () => page.evaluate(() => new Promise<void>((done) => {
    const w = window as unknown as { __cost: number }, h = window.__lumen!.house!, at: number[] = [];
    const off = h.on('frame', () => {
      at.push(performance.now());
      if (at.length < 7) { requestAnimationFrame(() => h.setActive(true)); return; }
      off();
      w.__cost = at.slice(3).map((t, i) => t - at[i + 2]!).sort((a, b) => a - b)[2]!;
      done();
    });
    h.setActive(true);
  }));
  const showAll = async (shots: TourShot[]) => { for (const shot of shots) { await show(page, shot); await costHere(); } };
  await showAll([{ kind: 'plan' }, { kind: 'rise' }, { kind: 'room', roomId: 'living' }]);
  expect(await linksAt()).toBe(before);
  await showAll([{ kind: 'room', roomId: 'dining' }, { kind: 'room', roomId: 'kitchen' }, { kind: 'whole' }]);
  expect(await linksAt()).toBe(before);
  const { moves, where, costs } = await page.evaluate(() => {
    const w = window as unknown as { __moves: number[]; __where: string[]; __costs: number[] };
    return { moves: w.__moves, where: w.__where, costs: w.__costs };
  });
  const sorted = [...moves].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  // Three times the median, and never less than 100 ms (in WebKit the median is the 17 ms of the screen, where one late
  // frame is 67 ms). Without a graphics card a lit room close up costs about six times a blueprint frame, every frame
  // until it has faded: so a move may also take twice what a picture of the view it leaves costs at rest. A shader built
  // mid-move costs far more, and the link count above catches it anyway.
  const limits = costs.map((c) => Math.max(3 * median, 100, 2 * c));
  const over = moves.map((m, i) => m / limits[i]!), worst = over.indexOf(Math.max(...over));
  info.annotations.push({ type: 'frames', description: `median ${median.toFixed(0)} ms, worst ${moves[worst]!.toFixed(0)} ms of ${limits[worst]!.toFixed(0)} allowed (${where[worst]}), ${moves.length} frames` });
  // Frame pacing can only be judged on a renderer that draws a move in enough frames: CI's software GL on a big screen
  // takes 0.3 to 1 s a frame (under 20 frames in all), where the link count above is the whole check.
  if (median > 100) {
    info.annotations.push({ type: 'frames', description: 'too slow a renderer to judge frame pacing; links checked only' });
    await page.evaluate(() => window.__lumen!.house!.tour.end());
    return;
  }
  expect(moves.length).toBeGreaterThan(20);
  expect(moves[worst]!, `the worst frame, at ${where[worst]}`).toBeLessThanOrEqual(limits[worst]!);
  await page.evaluate(() => window.__lumen!.house!.tour.end());
});

test('straight to /tour: no shader is built from the first still view to the whole home, still', async ({ page }) => {
  // Opened directly, the tour starts before Home has drawn a lamp: the lamps' glow planes must be built by start() too
  // (docs/TOUR.md "Performance"). As a first visit opens: on the whole building (docs/BUILDING.md), not inside.
  await page.addInitScript(() => {
    localStorage.setItem('lumen.startView', 'building');
    const w = window as unknown as { __links: number };
    w.__links = 0;
    for (const P of [WebGLRenderingContext, WebGL2RenderingContext]) {
      const link = P.prototype.linkProgram;
      P.prototype.linkProgram = function (this: WebGLRenderingContext, p: WebGLProgram) { w.__links++; return link.call(this, p); };
    }
  });
  await page.goto('/tour?demo=1');
  const pause = page.getByRole('button', { name: 'Pause', exact: true });
  await pause.or(page.getByRole('button', { name: 'Play', exact: true })).waitFor({ timeout: 30_000 });
  if (await pause.isVisible()) await pause.click();
  await page.waitForFunction(() => document.querySelector('.tour-hud')?.getAttribute('data-vis') === 'in', undefined, { timeout: 60_000 });
  await page.waitForFunction(() => !!window.__lumen?.house && !window.__lumen.house.drawing, undefined, { timeout: 60_000 });
  const linksAt = () => page.evaluate(() => (window as unknown as { __links: number }).__links);
  const before = await linksAt();
  await page.evaluate(() => {
    window.__tourEvents = [];
    window.__lumen!.house!.on('tour', (e) => window.__tourEvents!.push(e));
  });
  // Raise the walls, then on to the first room, and wait until it has filled in and is still.
  await page.locator('body').focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => window.__tourEvents!.some((e) => e.shot.kind === 'rise' && e.phase === 'still'), undefined, { timeout: 60_000 });
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => window.__tourEvents!.some((e) => e.shot.kind === 'room' && e.phase === 'still') && !window.__lumen!.house!.drawing,
    undefined, { timeout: 60_000 });
  expect(await linksAt()).toBe(before);
  // On to the next room, then the fly-out to the whole home on its ring and the ground, until it is still.
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => window.__tourEvents!.filter((e) => e.shot.kind === 'room' && e.phase === 'still').length >= 2 && !window.__lumen!.house!.drawing,
    undefined, { timeout: 60_000 });
  await page.keyboard.press('End');
  await page.waitForFunction(() => window.__tourEvents!.some((e) => e.shot.kind === 'whole' && e.phase === 'still') && !window.__lumen!.house!.drawing,
    undefined, { timeout: 60_000 });
  expect(await linksAt()).toBe(before);
});
