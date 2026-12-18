import { describe, expect, it } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { groupThese, setLocked } from '../src/lib/arrange';
import { arrangeRows, barActions, canTurn, menuRows, placeBar, quarterTurn, SHORTCUTS, type MenuRow, type PlanAction } from '../src/lib/plan-actions';

const L = demo as unknown as HomeLayout;
const ids = (rows: (MenuRow | PlanAction)[]) => rows.map((r) => ('id' in r ? r.id : 'sep' in r ? '—' : `#${r.heading}`));
const chair = { type: 'furniture', id: 'dining-chair-1' } as const;
const strip = { type: 'fixture', id: 'f-kitchen-strip' } as const;
const ceiling = { type: 'fixture', id: 'f-living-ceiling' } as const;
const door = { type: 'opening', wall: 0, index: 0 } as const;

describe('the bar next to the selection', () => {
  it('has at most four actions and More, in plain words', () => {
    for (const sel of [chair, strip, ceiling, door, { type: 'wall', index: 0 } as const, { type: 'room', id: L.rooms[0]!.id } as const]) {
      const bar = barActions(L, sel, []);
      expect(bar.length).toBeLessThanOrEqual(5);
      expect(bar.at(-1)!.id).toBe('more');
      expect(bar.some((a) => a.id === 'delete')).toBe(true);
      for (const a of bar) expect(a.label).toMatch(/^[A-Z][a-z ]+$/);
    }
  });
  it('turns furniture and line lamps, not a ceiling lamp; a door has no copy', () => {
    expect(ids(barActions(L, chair, []))).toEqual(['turn', 'duplicate', 'delete', 'more']);
    expect(ids(barActions(L, strip, []))).toContain('turn');
    expect(ids(barActions(L, ceiling, []))).toEqual(['duplicate', 'delete', 'more']);
    expect(ids(barActions(L, door, []))).toEqual(['delete', 'more']);
    expect(canTurn(L, null)).toBe(false);
    expect(ids(barActions(L, { type: 'room', id: L.rooms[0]!.id }, []))).toEqual(['rename', 'duplicate', 'delete', 'more']);
  });
  it('many picked: line up, copy, delete, more', () => {
    expect(ids(barActions(L, null, [chair, strip]))).toEqual(['line-up', 'duplicate', 'delete', 'more']);
    expect(barActions(L, null, [])).toEqual([]);
  });
});

describe('the menu', () => {
  it('on open floor: paste (off with nothing copied), pick everything, show all, keys', () => {
    const rows = menuRows(L, null, [], false);
    expect(ids(rows)).toEqual(['paste', 'select-all', 'fit', '—', 'keys']);
    expect((rows[0] as PlanAction).disabled).toBe(true);
    expect((menuRows(L, null, [], true)[0] as PlanAction).disabled).toBe(false);
  });
  it('on one thing: everything the bar has, and more', () => {
    const got = ids(menuRows(L, chair, [], true));
    for (const id of ['turn', 'duplicate', 'copy', 'cut', 'paste', 'similar', 'pick-more', 'delete', 'keys']) expect(got).toContain(id);
    expect(ids(menuRows(L, door, [], true))).not.toContain('copy');
  });
  it('on many: line up and space evenly first, delete says how many', () => {
    const rows = menuRows(L, null, [chair, strip, ceiling], false);
    expect(ids(rows).slice(0, 10)).toEqual(['#Line these up', 'align-left', 'align-centre', 'align-right', 'align-top', 'align-middle', 'align-bottom', '#Space these evenly', 'spread-x', 'spread-y']);
    expect(rows.find((r): r is PlanAction => 'id' in r && r.id === 'delete')!.label).toBe('Delete these 3');
  });
  it('space evenly needs three', () => {
    const two = arrangeRows(2).filter((r): r is PlanAction => 'id' in r);
    expect(two.find((r) => r.id === 'spread-x')!.disabled).toBe(true);
    expect(two.find((r) => r.id === 'align-left')!.disabled).toBe(false);
  });
});

describe('lock, groups and order', () => {
  it('a locked thing offers Unlock and More only; its menu has Unlock and no Delete', () => {
    const l = setLocked(L, [chair], true);
    expect(ids(barActions(l, chair, []))).toEqual(['unlock', 'more']);
    const rows = menuRows(l, chair, [], false);
    expect(ids(rows)).toContain('unlock');
    expect((rows.find((r): r is PlanAction => 'id' in r && r.id === 'delete'))!.disabled).toBe(true);
  });
  it('many: lock them, group these, to the front and back; ungroup once grouped', () => {
    const two = [chair, strip];
    const got = ids(menuRows(L, null, two, false));
    for (const id of ['lock', 'group', 'front', 'back']) expect(got).toContain(id);
    expect(got).not.toContain('ungroup');
    expect(ids(menuRows(groupThese(L, two, 'g'), null, two, false))).toContain('ungroup');
    expect(ids(menuRows(L, null, [{ type: 'wall', index: 0 }, { type: 'wall', index: 1 }], false))).not.toContain('group');
  });
});

describe('quarter turns', () => {
  it('go clockwise on the plan and stay in (-180, 180]', () => {
    expect(quarterTurn(undefined)).toBe(-90);
    expect(quarterTurn(-90)).toBe(180);
    expect(quarterTurn(180)).toBe(90);
    expect(quarterTurn(90)).toBe(0);
    expect(quarterTurn(14.036243)).toBe(-75.963757);
  });
});

describe('where the bar goes', () => {
  const canvas = { w: 800, h: 600 };
  const bar = { w: 200, h: 56 };
  it('centred above the selection with a gap', () => {
    expect(placeBar({ l: 300, t: 300, r: 400, b: 360 }, canvas, bar)).toEqual({ x: 250, y: 234, below: false, clear: true });
  });
  it('under it when there is no room above, or the tool bar is there', () => {
    expect(placeBar({ l: 300, t: 40, r: 400, b: 100 }, canvas, bar)).toEqual({ x: 250, y: 110, below: true, clear: true });
    const cover = [{ l: 0, t: 0, r: 800, b: 260 }];
    expect(placeBar({ l: 300, t: 300, r: 400, b: 360 }, canvas, bar, cover).below).toBe(true);
  });
  it('kept inside the canvas at the edges', () => {
    expect(placeBar({ l: -50, t: 300, r: 10, b: 360 }, canvas, bar).x).toBe(8);
    expect(placeBar({ l: 790, t: 300, r: 900, b: 360 }, canvas, bar).x).toBe(592);
    const tall = placeBar({ l: 300, t: 4, r: 400, b: 596 }, canvas, bar);
    expect(tall.y).toBeGreaterThanOrEqual(8);
    expect(tall.y + bar.h).toBeLessThanOrEqual(592);
    expect(tall.clear).toBe(true);
  });
  it('inside what is picked when it fills the plan (everything picked on a big screen)', () => {
    expect(placeBar({ l: 20, t: 4, r: 780, b: 596 }, canvas, bar, [{ l: 0, t: 0, r: 800, b: 60 }])).toEqual({ x: 300, y: 66, below: true, clear: true });
  });
  it('not clear when the tool bar and the sheet leave no room near it', () => {
    const cover = [{ l: 0, t: 0, r: 800, b: 280 }, { l: 0, t: 380, r: 800, b: 600 }];
    expect(placeBar({ l: 300, t: 290, r: 400, b: 330 }, canvas, bar, cover).clear).toBe(false);
  });
});

describe('the keys sheet', () => {
  it('names every key the Plan answers in plain sentences', () => {
    const all = SHORTCUTS.flatMap((g) => g.rows);
    expect(all.length).toBeGreaterThan(12);
    for (const r of all) expect(r.does).toMatch(/^[A-Z].*\.$/);
    const words = all.map((r) => r.does).join(' ');
    for (const w of ['Undo', 'Paste', 'Pick everything', 'Turn it']) expect(words).toContain(w);
  });
});
