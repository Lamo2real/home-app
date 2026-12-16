import { describe, expect, it } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import { FURNITURE_CATALOG } from '../src/lib/catalog';
import {
  daylightPools, DRAWN_KINDS, floorAngle, frontDoors, furnitureSymbol, gridShown, hasDrawing, outsideSide, pickBackdrop,
  PLANK, plankAngle, plankLayout, seeded, SYMBOL_DETAIL_PX, TEXTURE_MAX_PX, textureKey, texturePpm, TILE_M, zoomBucket,
  type SymbolShape,
} from '../src/lib/plan-look';
import { allCachedRoomPhotos, rememberRoomPhotos, resetRoomPhotosForTests } from '../src/lib/room-photos';

describe('plankAngle', () => {
  it('runs planks along the longest side', () => {
    expect(plankAngle([[0, 0], [5, 0], [5, 3], [0, 3]])).toBe(0);
    expect(plankAngle([[0, 0], [3, 0], [3, 6], [0, 6]])).toBe(90);
  });
  it('follows a turned wall at its real angle, folded into (-90, 90]', () => {
    const a = 30 * Math.PI / 180;
    const poly: [number, number][] = [[0, 0], [6 * Math.cos(a), 6 * Math.sin(a)], [6 * Math.cos(a) - 2 * Math.sin(a), 6 * Math.sin(a) + 2 * Math.cos(a)], [-2 * Math.sin(a), 2 * Math.cos(a)]];
    expect(plankAngle(poly)).toBeCloseTo(30, 2);
    expect(plankAngle([...poly].reverse())).toBeCloseTo(30, 2);
  });
  it('turns only wood', () => {
    const tall: [number, number][] = [[0, 0], [2, 0], [2, 5], [0, 5]];
    expect(floorAngle('wood', tall)).toBe(90);
    expect(floorAngle('tile', tall)).toBe(0);
    expect(floorAngle('stone', tall)).toBe(0);
  });
});

describe('textures', () => {
  it('buckets the zoom to powers of two', () => {
    expect(zoomBucket(64)).toBe(64);
    expect(zoomBucket(90)).toBe(64);
    expect(zoomBucket(91)).toBe(128);
    expect(zoomBucket(0)).toBe(1);
    expect(zoomBucket(NaN)).toBe(1);
  });
  it('keeps canvases small, smaller still on slow phones', () => {
    for (const f of ['wood', 'tile', 'carpet', 'stone'] as const) {
      const big = Math.max(TILE_M[f].w, TILE_M[f].h);
      expect(texturePpm(f, 1024, 2, false) * big).toBeLessThanOrEqual(TEXTURE_MAX_PX.high + 1e-6);
      expect(texturePpm(f, 1024, 2, true) * big).toBeLessThanOrEqual(TEXTURE_MAX_PX.low + 1e-6);
    }
    expect(texturePpm('wood', 64, 2, false)).toBe(128);
  });
  it('keys a texture by floor, density and quality', () => {
    expect(textureKey('wood', 128, false)).toBe('wood@128');
    expect(textureKey('wood', 128, true)).not.toBe(textureKey('wood', 128, false));
    expect(textureKey('tile', 128, false)).not.toBe(textureKey('wood', 128, false));
  });
  it('fills one wood repeat with whole planks whose end joints never meet the next row', () => {
    const planks = plankLayout();
    const rows = Math.round(TILE_M.wood.h / PLANK.w);
    expect(new Set(planks.map((p) => p.y)).size).toBe(rows);
    const joint = (r: number) => ((planks.find((p) => Math.abs(p.y - r * PLANK.w) < 1e-6)!.x % PLANK.l) + PLANK.l) % PLANK.l;
    for (let r = 1; r < rows; r++) {
      const d = Math.abs(joint(r) - joint(r - 1));
      expect(Math.min(d, PLANK.l - d)).toBeGreaterThanOrEqual(0.1 - 1e-6);
    }
    expect(plankLayout()).toEqual(planks); // the same floor every time
  });
  it('seeded noise repeats', () => {
    const a = seeded(3), b = seeded(3);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});

const inBox = (s: SymbolShape, w: number, d: number) => {
  const e = 1e-6;
  if (s.t === 'rect') return s.x >= -w / 2 - e && s.y >= -d / 2 - e && s.x + s.w <= w / 2 + e && s.y + s.h <= d / 2 + 0.07;
  if (s.t === 'ellipse') return Math.abs(s.cx) <= w / 2 + e && Math.abs(s.cy) <= d / 2 + e;
  if (s.t === 'line') return [s.x1, s.x2].every((x) => Math.abs(x) <= w / 2 + e) && [s.y1, s.y2].every((y) => Math.abs(y) <= d / 2 + e);
  return true;
};

describe('furnitureSymbol', () => {
  it('draws every catalogue kind', () => {
    for (const c of FURNITURE_CATALOG) expect(hasDrawing(c.kind), c.kind).toBe(true);
    expect(DRAWN_KINDS.length).toBe(FURNITURE_CATALOG.length);
  });
  it('keeps every drawing inside its real size', () => {
    for (const c of FURNITURE_CATALOG) {
      const [w, , d] = c.size;
      const shapes = furnitureSymbol(c.kind, w, d);
      expect(shapes.length, c.kind).toBeGreaterThan(0);
      for (const s of shapes) expect(inBox(s, w, Math.max(d, 0.02)), `${c.kind} ${JSON.stringify(s)}`).toBe(true);
    }
  });
  it('gives a sofa its arms, back and seat cushions', () => {
    const s = furnitureSymbol('sofa', 2.3, 0.95);
    expect(s.filter((x) => x.c === 'cushion').length).toBeGreaterThanOrEqual(4);
    expect(s.some((x) => x.c === 'accent')).toBe(true);
  });
  it('gives a wide bed two pillows and a narrow one one', () => {
    const pillows = (w: number) => furnitureSymbol('bed', w, 2.1).filter((x) => x.c === 'cushion').length;
    expect(pillows(1.8)).toBe(2);
    expect(pillows(0.9)).toBe(1);
  });
  it('draws a round dining table round, a long one square-cornered', () => {
    expect(furnitureSymbol('dining_table', 1.1, 1.1)[0]!.t).toBe('ellipse');
    expect(furnitureSymbol('dining_table', 1.7, 0.9)[0]!.t).toBe('rect');
  });
  it('gives a plant leaves', () => {
    expect(furnitureSymbol('plant', 0.45, 0.45).filter((x) => x.c === 'leaf-1' || x.c === 'leaf-2').length).toBeGreaterThan(5);
  });
  it('draws a kind it does not know as a tidy block', () => {
    const s = furnitureSymbol('grand_piano', 1.5, 1.4);
    expect(hasDrawing('grand_piano')).toBe(false);
    expect(s[0]).toMatchObject({ t: 'rect', w: 1.5, h: 1.4 });
  });
  it('draws a small piece as one plain block', () => {
    expect(furnitureSymbol('sofa', 2.3, 0.95, SYMBOL_DETAIL_PX - 1)).toHaveLength(1);
  });
  it('caps the rug pattern on huge rugs', () => {
    expect(furnitureSymbol('rug', 40, 40).length).toBeLessThan(5);
  });
});

/** Two rooms side by side, sharing the wall at x = 4; outside walls all round. */
const twoRooms = (): HomeLayout => ({
  version: 1, placeholder: false,
  rooms: [
    { id: 'a', name: 'A', archetype: 'living_room', polygon: [[0, 0], [4, 0], [4, 3], [0, 3]] },
    { id: 'b', name: 'B', archetype: 'hallway', polygon: [[4, 0], [7, 0], [7, 3], [4, 3]] },
  ],
  walls: [
    { a: [0, 0], b: [7, 0], thickness: 0.2, openings: [{ id: 'w1', at: 2, width: 1.2, kind: 'window' }] },
    { a: [4, 0], b: [4, 3], thickness: 0.1, openings: [{ at: 1.5, width: 0.8, kind: 'door' }] },
    { a: [7, 3], b: [0, 3], thickness: 0.2, openings: [{ at: 1.5, width: 0.9, kind: 'door' }] },
  ],
  furniture: [], fixtures: [],
} as unknown as HomeLayout);

describe('doors and daylight', () => {
  it('finds which side is outside', () => {
    const l = twoRooms();
    // Wall 0 runs +x along y = 0: its left (normal [0, 1]) is inside, so outside is its right.
    expect(outsideSide(l, l.walls[0]!, { at: 2 })).toBe(-1);
    expect(outsideSide(l, l.walls[1]!, { at: 1.5 })).toBe(0);
  });
  it('marks only doors in outside walls as front doors', () => {
    expect(frontDoors(twoRooms())).toEqual([{ wall: 2, index: 0, out: -1 }]);
  });
  it('puts a daylight pool inside each outside window', () => {
    const [p, ...rest] = daylightPools(twoRooms());
    expect(rest).toHaveLength(0);
    expect(p!.c[0]).toBeCloseTo(2);
    expect(p!.c[1]).toBeGreaterThan(0.1);
    expect(p!.c[1]).toBeLessThan(3);
  });
});

describe('pickBackdrop', () => {
  const rooms = [{ id: 'a', archetype: 'bedroom' as const }, { id: 'b', archetype: 'living_room' as const }];
  const photo = (thumbUrl: string, kind: string | null) => ({ thumbUrl, shot: kind ? { kind } : null });
  it('prefers a wide living-room photo', () => {
    expect(pickBackdrop(rooms, [
      { roomId: 'a', photos: [photo('bed', 'corner')] },
      { roomId: 'b', photos: [photo('close', 'closeup'), photo('wide', 'doorway')] },
    ], [])).toBe('wide');
  });
  it('falls back to any room, then a day window view, then nothing', () => {
    expect(pickBackdrop(rooms, [{ roomId: 'a', photos: [photo('bed', null)] }], [])).toBe('bed');
    expect(pickBackdrop(rooms, [{ roomId: 'gone', photos: [photo('x', 'corner')] }], [{ views: [{ time: 'night', thumbUrl: 'n' }, { time: 'day', thumbUrl: 'd' }] }])).toBe('d');
    expect(pickBackdrop(rooms, [], [])).toBeNull();
  });
  it('reads room photos from the cache as one steady list', () => {
    resetRoomPhotosForTests();
    const first = allCachedRoomPhotos();
    expect(allCachedRoomPhotos()).toBe(first);
    rememberRoomPhotos({ roomId: 'b', photos: [], expiresAt: '', lastRead: null, reading: null, readsToday: 0, limits: { photosPerRoom: 1, photosPerRead: 1, readsPerRoomPerDay: 1 } });
    expect(allCachedRoomPhotos()).not.toBe(first);
    expect(allCachedRoomPhotos()).toHaveLength(1);
    resetRoomPhotosForTests();
  });
});

describe('gridShown', () => {
  it('hides the grid while selecting and shows it while drawing or on an empty plan', () => {
    expect(gridShown('select', false)).toBe(false);
    expect(gridShown('furniture', false)).toBe(false);
    expect(gridShown('wall', false)).toBe(true);
    expect(gridShown('room', false)).toBe(true);
    expect(gridShown('select', true)).toBe(true);
  });
});
