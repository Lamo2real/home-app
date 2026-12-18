import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import {
  ALL_SHOWN, canGroup, canReorder, changeable, groupOf, groupThese, inAnyGroup, isLocked, layerOf, LAYERS_KEY, loadLayers,
  pickable, reorder, saveLayers, setLocked, toggleLayer, ungroup, withGroups,
} from '../src/lib/arrange';
import type { ElementRef } from '../src/lib/layout-edit';
import { memoryStorage } from './fake-provider';

const L = demo as unknown as HomeLayout;
const f = (id: string): ElementRef => ({ type: 'furniture', id });
const fx = (id: string): ElementRef => ({ type: 'fixture', id });
const table = f('dining-table'), c1 = f('dining-chair-1'), c2 = f('dining-chair-2'), pendant = fx('f-dining-pendant');

describe('layers', () => {
  beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });
  it('every kind of thing is on one layer', () => {
    expect([{ type: 'wall', index: 0 }, { type: 'opening', wall: 0, index: 0 }, { type: 'room', id: 'x' }, table, pendant].map((r) => layerOf(r as ElementRef)))
      .toEqual(['walls', 'openings', 'rooms', 'furniture', 'lamps']);
  });
  it('hidden or locked layers cannot be picked; toggling twice is no change', () => {
    const v = toggleLayer(ALL_SHOWN, 'lamps', 'hidden');
    expect(pickable(v, pendant)).toBe(false);
    expect(pickable(v, table)).toBe(true);
    expect(pickable(toggleLayer(ALL_SHOWN, 'furniture', 'locked'), table)).toBe(false);
    expect(toggleLayer(v, 'lamps', 'hidden')).toEqual(ALL_SHOWN);
  });
  it('are kept on this device; a bad value shows everything', () => {
    saveLayers({ hidden: ['lamps'], locked: ['walls'] });
    expect(loadLayers()).toEqual({ hidden: ['lamps'], locked: ['walls'] });
    localStorage.setItem(LAYERS_KEY, '{"hidden":["junk","rooms"],"locked":7}');
    expect(loadLayers()).toEqual({ hidden: ['rooms'], locked: [] });
    localStorage.setItem(LAYERS_KEY, 'nope');
    expect(loadLayers()).toEqual(ALL_SHOWN);
  });
});

describe('lock', () => {
  it('locks and unlocks; a door goes with its wall; unlocking leaves no field behind', () => {
    const a = setLocked(L, [table, { type: 'opening', wall: 0, index: 0 }, { type: 'room', id: 'living' }], true);
    expect(isLocked(a, table)).toBe(true);
    expect(isLocked(a, { type: 'wall', index: 0 })).toBe(true);
    expect(isLocked(a, { type: 'opening', wall: 0, index: 1 })).toBe(true);
    expect(isLocked(a, { type: 'room', id: 'living' })).toBe(true);
    expect(isLocked(a, c1)).toBe(false);
    const b = setLocked(a, [table, { type: 'wall', index: 0 }, { type: 'room', id: 'living' }], false);
    expect(b.furniture.find((x) => x.id === 'dining-table')).toEqual(L.furniture.find((x) => x.id === 'dining-table'));
    expect('locked' in b.walls[0]!).toBe(false);
  });
  it('changeable leaves out what is locked, itself or by its layer', () => {
    const a = setLocked(L, [table], true);
    expect(changeable(a, [table, c1, pendant])).toEqual([c1, pendant]);
    expect(changeable(a, [table, c1, pendant], { hidden: [], locked: ['lamps'] })).toEqual([c1]);
  });
});

describe('groups', () => {
  const g = groupThese(L, [table, c1, c2, pendant, { type: 'room', id: 'dining' }], 'g-dining');
  it('groups furniture and lamps (not rooms); picking one picks all', () => {
    expect(groupOf(g, c1)).toEqual([table, c1, c2, pendant]);
    expect(groupOf(g, f('dining-chair-3'))).toEqual([f('dining-chair-3')]);
    expect(withGroups(g, [c2, f('living-sofa'), table])).toEqual([table, c1, c2, pendant, f('living-sofa')]);
    expect(inAnyGroup(g, [f('living-sofa')])).toBe(false);
    expect(inAnyGroup(g, [pendant])).toBe(true);
  });
  it('needs two; ungroup takes the whole group apart and leaves no field', () => {
    expect(canGroup([table])).toBe(false);
    expect(canGroup([table, { type: 'room', id: 'dining' }])).toBe(false);
    expect(groupThese(L, [table], 'x')).toBe(L);
    const u = ungroup(g, [c2]);
    expect(groupOf(u, c1)).toEqual([c1]);
    expect(u.furniture.find((x) => x.id === 'dining-table')).toEqual(L.furniture.find((x) => x.id === 'dining-table'));
    expect(ungroup(L, [c1])).toBe(L);
  });
  it('a group of one is no group', () => {
    const one = { ...L, furniture: L.furniture.map((x) => (x.id === 'living-sofa' ? { ...x, group: 'solo' } : x)) };
    expect(groupOf(one, f('living-sofa'))).toEqual([f('living-sofa')]);
  });
});

describe('to the front and back', () => {
  it('moves the picked ones to the end or start of their list, keeping their own order', () => {
    const front = reorder(L, [c2, c1], 'front');
    expect(front.furniture.slice(-2).map((x) => x.id)).toEqual(['dining-chair-1', 'dining-chair-2']);
    const back = reorder(L, [pendant], 'back');
    expect(back.fixtures[0]!.id).toBe('f-dining-pendant');
    expect(back.furniture).toBe(L.furniture);
  });
  it('is no change when already there, and only for furniture and lamps', () => {
    const last = L.furniture.at(-1)!.id;
    expect(reorder(L, [f(last)], 'front')).toBe(L);
    expect(reorder(L, [{ type: 'room', id: 'living' }], 'front')).toBe(L);
    expect(canReorder([{ type: 'wall', index: 0 }])).toBe(false);
    expect(canReorder([table])).toBe(true);
  });
});
