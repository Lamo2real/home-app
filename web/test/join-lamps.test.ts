/** Lamps joined as one (docs/HUE.md "One lamp, several bulbs"): the plan with them, their name, one command, and the page that joins them. */
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Fixture, HomeLayout, HomeState, Light, LightCommand } from '../../shared/contract';
import { bulbsOf, joinedName, lampName, lampOf } from '../src/lib/bulbs';
import { canBeRail, joinInPlan, offeredName, partInPlan, whyNotJoin } from '../src/lib/join-lamps';
import { addBulb, cleanFixture, joinLamps, nameFixture, pointInPolygon, removeBulb } from '../src/lib/layout-edit';
import { StoreContext, viewLight } from '../src/ui/context';
import { Inspector } from '../src/ui/Inspector';
import { lampRows } from '../src/ui/parts/room';
import { RoomSheet } from '../src/ui/room/RoomSheet';
import { resetUndoNoteForTests, undoNote } from '../src/ui/undo-note';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore, twoRooms } from './helpers';
import { draw, named, press, undraw } from './react';

const SPOTS = ['s1', 's2', 's3', 's4', 's5', 's6'];
const spot = (id: string, extra: Partial<Light> = {}) => light(id, { archetype: 'single_spot', name: `Spot ${id[1]}`, on: true, brightness: 50, ...extra });
/** Room A is Hue's "A" and holds six spots and a floor lamp. */
const home = (extra: Partial<Light> = {}): HomeState => {
  const h = hueHome([...SPOTS.map((id) => spot(id, extra)), light('floor', { archetype: 'floor_shade', name: 'Reading lamp' })]);
  h.rooms[0]!.name = 'A';
  return h;
};
/** The two rooms with these spots in a line in room A, and nothing else. */
const plan = (placed: readonly string[] = SPOTS): HomeLayout => ({
  ...twoRooms(), placeholder: false,
  fixtures: placed.map((id, i): Fixture => ({ id: `f${id}`, kind: 'spot', roomId: 'a', position: [0.8 + i * 0.4, 2.45, 1], hueLightId: id })),
});
const only = (l: HomeLayout) => { expect(l.fixtures).toHaveLength(1); return l.fixtures[0]!; };

describe('joining on the plan', () => {
  it('makes one rail where the spots stood, with a spot for each', () => {
    const f = only(joinInPlan(plan(), home(), SPOTS, { name: '  Ceiling spots ', kind: 'track' }));
    expect(f).toMatchObject({ id: 'fs1', kind: 'track', roomId: 'a', name: 'Ceiling spots', hueLightId: 's1', bulbs: SPOTS.slice(1), heads: 6, rotation: 0, length: 2.4 });
    expect(f.position[0]).toBeCloseTo(1.8);
    expect(f.position[2]).toBeCloseTo(1);
  });

  it('works with none, some or all of them on the plan, and leaves no empty lamp', () => {
    for (const placed of [[], ['s3'], ['s2', 's5'], SPOTS]) {
      const f = only(joinInPlan(plan(placed), home(), SPOTS, { name: 'Spots', kind: 'track' }));
      expect(new Set(bulbsOf(f))).toEqual(new Set(SPOTS));
      expect(f.roomId).toBe('a');
      const turn = ((f.rotation ?? 0) * Math.PI) / 180, half = f.length! / 2, room = twoRooms().rooms[0]!.polygon;
      for (const s of [-1, 1]) expect(pointInPolygon([f.position[0] + s * half * Math.cos(turn), f.position[2] - s * half * Math.sin(turn)], room)).toBe(true);
    }
  });

  it('keeps the first lamp as it is when no rail is asked for, and never moves a locked one', () => {
    const f = only(joinInPlan(plan(), home(), SPOTS, { name: 'Spots' }));
    expect(f).toMatchObject({ kind: 'spot', position: [0.8, 2.45, 1] });
    const locked = plan();
    locked.fixtures[2]!.locked = true;
    expect(canBeRail(locked, home(), SPOTS)).toBe(false);
    expect(only(joinInPlan(locked, home(), SPOTS, { name: 'Spots', kind: 'track' }))).toMatchObject({ id: 'fs3', kind: 'spot', position: locked.fixtures[2]!.position });
  });

  it('taken apart in a room the plan has under another name, every lamp stays on the plan', () => {
    const h = home();
    h.rooms[0]!.name = 'Attic'; // no room of the plan shows it: the owner put these lamps in room A by hand
    const l = plan(['s1', 's2', 's3']);
    l.rooms[0]!.hueRoomId = undefined;
    const one = joinInPlan(l, h, ['s1', 's2', 's3'], { name: 'Spots' }), f = only(one);
    const apart = partInPlan(one, h, f.id);
    expect(apart.fixtures.map((x) => x.hueLightId).sort()).toEqual(['s1', 's2', 's3']);
    expect(apart.fixtures.every((x) => x.roomId === 'a')).toBe(true);
  });

  it('is shown by a light that is on and answers, not by a dead first one', () => {
    const l = joinInPlan(plan(), home(), SPOTS, { name: 'Ceiling spots' });
    const views = SPOTS.map((id, i) => { const li = spot(id, i ? {} : { reachable: false }); return viewLight({ home: { ...home(), lights: [li] }, pending: {}, failed: {} } as never, id)!; });
    const { rows } = lampRows(views, l.fixtures);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.light).toMatchObject({ id: 's1', reachable: true });
  });

  it('says why not: too few, too many, two rooms, or a room that is not on the plan', () => {
    const l = plan([]), h = home();
    expect(whyNotJoin(l, h, ['s1'])?.why).toBe('Tick at least 2 lamps.');
    const many = hueHome(Array.from({ length: 13 }, (_, i) => light(`x${i}`)));
    expect(whyNotJoin(l, many, many.lights.map((x) => x.id))?.why).toBe('One lamp can hold 12 at most.');
    h.lights[1]!.roomId = 'r2';
    expect(whyNotJoin(l, h, ['s1', 's2'])?.why).toMatch(/different rooms/);
    const away = home();
    away.rooms[0] = { ...away.rooms[0]!, name: 'Attic', archetype: 'other' };
    expect(whyNotJoin(l, away, SPOTS)).toEqual({ why: 'Attic is not on your plan yet. Draw it there first.', plan: true });
    expect(joinInPlan(l, away, SPOTS, { name: 'Spots' })).toBe(l);
    // One that is on the plan already is enough.
    expect(whyNotJoin(plan(['s4']), away, SPOTS)).toBeNull();
  });

  it('comes apart into spots where the rail was; other lamps go back into their room', () => {
    const rail = joinInPlan(plan(), home(), SPOTS, { name: 'Spots', kind: 'track' });
    const apart = partInPlan(rail, home(), 'fs1');
    expect(apart.fixtures.map((f) => f.hueLightId)).toEqual(SPOTS);
    expect(apart.fixtures.every((f) => f.kind === 'spot' && !f.name && !f.bulbs && !f.heads)).toBe(true);
    apart.fixtures.forEach((f, i) => expect(f.position[0]).toBeCloseTo(0.8 + i * 0.4));
    const one = joinInPlan(plan(), home(), SPOTS, { name: 'Spots' });
    const back = partInPlan(one, home(), 'fs1');
    expect(new Set(back.fixtures.flatMap(bulbsOf))).toEqual(new Set(SPOTS));
    expect(back.fixtures).toHaveLength(6);
  });

  it('a rail keeps a spot for each lamp put in or taken out', () => {
    const rail = joinLamps(plan(), SPOTS.slice(0, 4), { name: 'Spots', kind: 'track' });
    expect(addBulb(rail, 'fs1', 's5').fixtures[0]).toMatchObject({ heads: 5, name: 'Spots' });
    expect(removeBulb(rail, 'fs1', 's2').fixtures[0]).toMatchObject({ heads: 3, name: 'Spots' });
  });
});

describe('the name', () => {
  it('is trimmed, held to 60 characters, and only for lamps joined as one', () => {
    const l = joinLamps(plan(), SPOTS, { name: 'Spots' });
    expect(nameFixture(l, 'fs1', '  Hall  ').fixtures[0]!.name).toBe('Hall');
    expect(nameFixture(l, 'fs1', 'x'.repeat(80)).fixtures[0]!.name).toHaveLength(60);
    expect(nameFixture(l, 'fs1', ' ').fixtures[0]!.name).toBeUndefined();
    expect(nameFixture(plan(), 'fs1', 'Hall')).toEqual(plan());
    expect(cleanFixture({ ...plan().fixtures[0]!, name: 'Hall' }).name).toBeUndefined();
    expect(cleanFixture({ ...l.fixtures[0]!, name: ' Hall ' }).name).toBe('Hall');
    let left = l;
    for (const id of SPOTS.slice(1)) left = removeBulb(left, 'fs1', id);
    expect(left.fixtures[0]).toMatchObject({ hueLightId: 's1' });
    expect(left.fixtures[0]!.name).toBeUndefined();
  });

  it('is offered: what they are, and with the room when that is taken', () => {
    const h = home();
    expect(offeredName(plan(), h, SPOTS)).toBe('Ceiling spots');
    const l = joinLamps(plan(), ['s1', 's2'], { name: 'Ceiling spots' });
    expect(offeredName(l, h, ['s3', 's4'])).toBe('A ceiling spots');
    expect(offeredName(l, h, ['s1', 's2', 's3'])).toBe('Ceiling spots');
    expect(offeredName(plan(), h, ['s1', 'floor'])).toBe('A lamps');
  });

  it('is what every list shows, in one row', async () => {
    const { s } = await joined();
    const { layout } = s.get();
    expect(lampName(layout.fixtures, { id: 's4', name: 'Spot 4' })).toBe('Ceiling spots');
    expect(viewLight(s.get(), 's4')).toMatchObject({ name: 'Ceiling spots', light: { name: 'Spot 4' } });
    const { rows } = lampRows(s.get().home!.lights.map((l) => viewLight(s.get(), l.id)!), layout.fixtures);
    expect(rows.map((r) => r.light.name)).toEqual(['Ceiling spots', 'Reading lamp']);
  });
});

// ---------- the store and the pages ----------

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  resetUndoNoteForTests();
});
afterEach(async () => { await undraw(); vi.unstubAllGlobals(); });

async function booted(h = home(), l = plan()) {
  const p = new FakeHue();
  p.home = h;
  p.stored = l;
  const s = await bootStore(p);
  const sent: LightCommand[][] = [];
  p.onSend = async (c) => { sent.push(c); p.applyNow(c); return c.map((x) => ({ target: x.target, ok: true })); };
  return { s, p, sent };
}
async function joined(h = home()) {
  const all = await booted(h);
  expect(all.s.joinLamps(SPOTS, { name: 'Ceiling spots', kind: 'track' })).toBeNull();
  return all;
}

describe('one press is one lamp', () => {
  it('joins and parts in one undo step each', async () => {
    const { s } = await joined();
    expect(s.get().layout.fixtures).toHaveLength(1);
    s.undoLayout();
    expect(s.get().layout.fixtures).toHaveLength(6);
    s.joinLamps(SPOTS, { name: 'Ceiling spots' });
    expect(s.nameLamp('fs1', ' Hall ')).toBe(true);
    expect(joinedName(lampOf(s.get().layout.fixtures, 's6'))).toBe('Hall');
    expect(s.partLamps('fs1')).toBe(true);
    expect(s.get().layout.fixtures).toHaveLength(6);
    s.undoLayout();
    expect(s.get().layout.fixtures).toHaveLength(1);
  });

  it('is one command to a Hue zone with exactly these lamps, else one request with all of them', async () => {
    const h = home();
    const { s, sent } = await joined(h);
    s.toggleLamp('s3');
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.map((c) => c.target.id).sort()).toEqual(SPOTS);
    const z = home();
    z.hueZones = [{ id: 'z1', name: 'Rail', archetype: 'other', lightIds: [...SPOTS], groupedLightId: 'gz' }];
    const zoned = await joined(z);
    zoned.s.toggleLamp('s3');
    await vi.waitFor(() => expect(zoned.sent).toHaveLength(1));
    expect(zoned.sent[0]).toMatchObject([{ target: { type: 'grouped_light', id: 'gz' }, on: false }]);
    zoned.s.adjustLamp('s3', { brightness: 30 });
    await vi.waitFor(() => expect(zoned.sent).toHaveLength(2), { timeout: 3000 });
    expect(zoned.sent[1]).toMatchObject([{ target: { type: 'grouped_light', id: 'gz' }, brightness: 30 }]);
    expect(zoned.s.intended('s6')).toMatchObject({ on: true, brightness: 30 });
  });
});

const page = (s: Awaited<ReturnType<typeof booted>>['s'], node: ReturnType<typeof createElement>) => draw(createElement(StoreContext.Provider, { value: s }, node));
const tick = (el: Element, name: string) => press([...el.querySelectorAll('[role="checkbox"]')].find((b) => b.textContent!.startsWith(name))!);

describe('the pages', () => {
  it('joins from a room’s plate: tick, blink, name, done, Undo', async () => {
    const { s } = await booted();
    const blink = vi.spyOn(s, 'identify');
    const el = await page(s, createElement(RoomSheet, { groupId: 'r1', variant: 'home' }));
    await press(named(el, 'Join lamps'));
    expect(named(el, 'Join them').disabled).toBe(true);
    await press(named(el, 'Blink Spot 2'));
    expect(blink).toHaveBeenCalledWith('s2');
    expect(named(el, 'Blink Spot 3').disabled).toBe(true);
    for (const id of SPOTS) await tick(el, `Spot ${id[1]}`);
    await press(named(el, 'Join them'));
    expect(el.querySelector<HTMLInputElement>('.join-name')!.value).toBe('Ceiling spots');
    expect(named(el, 'Spots on a rail').getAttribute('aria-pressed')).toBe('true');
    await press(named(el, 'Done'));
    expect(undoNote()!.text).toBe('Ceiling spots is one lamp now.');
    expect([...el.querySelectorAll('.light-row-name')].map((x) => x.textContent)).toEqual(['Ceiling spots', 'Reading lamp']);
    expect(el.querySelector('.light-row-meta')!.textContent).toContain('6 lamps in one');
    expect(el.querySelector('.insp-sub')!.textContent).toContain('1 of 2 on');
    await act(async () => undoNote()!.undo!());
    expect(el.querySelectorAll('.light-row')).toHaveLength(7);
  });

  it('joins from Pick several lamps, and lists the joined lamp once there', async () => {
    const { s } = await booted();
    const el = await page(s, createElement(RoomSheet, { groupId: 'r1', variant: 'home' }));
    await press(named(el, 'Pick several lamps'));
    await tick(el, 'Spot 1');
    expect(el.textContent).not.toContain('Join them');
    await tick(el, 'Spot 2');
    await press(named(el, 'Join them into one lamp'));
    await press(named(el, 'Done'));
    await press(named(el, 'Pick several lamps'));
    expect([...el.querySelectorAll('[role="checkbox"]')].map((b) => b.textContent)).toContain('Ceiling spots 2 lamps in one');
    await tick(el, 'Ceiling spots');
    expect(named(el, 'Next: set 1 lamp').disabled).toBe(false);
  });

  it('its panel has its name, takes one out and takes it apart', async () => {
    const { s } = await joined();
    const el = await page(s, createElement(Inspector, { lightId: 's1', onClose: () => {} }));
    expect(el.querySelector('.insp-name')!.textContent).toBe('Ceiling spots');
    expect(el.textContent).toContain('6 lamps in one');
    await press(named(el, 'Lamps in this one'));
    await press(named(el, 'Take Spot 6 out'));
    expect(bulbsOf(lampOf(s.get().layout.fixtures, 's1')!)).toEqual(SPOTS.slice(0, 5));
    await press(named(el, 'Take apart'));
    expect(s.get().layout.fixtures.every((f) => !f.bulbs)).toBe(true);
    expect(el.querySelector('.insp-name')!.textContent).toBe('Spot 1');
  });
});
