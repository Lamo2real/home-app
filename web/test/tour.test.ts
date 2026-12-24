/**
 * lib/tour.ts (docs/TOUR.md): room accents, the rooms the tour shows, the marks the Rooms page uses, the steps,
 * every number the tour shows (areas, boxes, walls, windows, facing, light, sun) and which card each room gets.
 */
import { describe, expect, it } from 'vitest';
import type { HomeLayout, HomeState, LayoutRoom, Light, LightTarget, Room, Site, Wall } from '../../shared/contract';
import demoLayout from '../src/engine/demo-layout.json';
import { DEMO_SITE, DemoProvider } from '../src/providers/demo';
import {
  cardFor, cardKindFor, roomCards, sunSamples, sunWindowHours, type RoomWall, ceilingHeight, floorArea, fmtArea, fmtBox, fmtMetres, fmtOnOf, fmtWarmth, hasCardData, homeBox, homeCard,
  homeRows, labelPoint, labelsThatFit, boxInside, placeLabel, perimeter, sunDay, lampShown, layoutRoomAccents, lightStats, planBearing, planBox, planLegend, planRows, ROOM_ACCENTS, roomAccent, roomFacing, roomLights,
  roomMarks, roomRows, roomWalls, spokenStep, stepCount, stepCounter, stepLabel, SUN_CURVE_SAMPLES, sunCurve, sunNow, tourFacts,
  tourRooms, tourSteps, usableSite, WALL_MIN_RUN, insetPolygon, type RoomFacts,
} from '../src/lib/tour';
import { viewLight } from '../src/ui/context';
import { hueHome, light } from './fake-provider';

const layout = demoLayout as unknown as HomeLayout;

/** WCAG relative luminance and contrast, for the colour checks below. */
function lum(hex: string): number {
  const c = hex.replace('#', '');
  const ch = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };

// Vitest stubs CSS imports (even ?raw) to an empty string, so read the file itself. The module name is built at
// run time because the web types have no Node typings.
// Vitest runs from web/.
const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as { readFileSync(path: string, enc: 'utf8'): string };
const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
const CSS = fs.readFileSync(`${cwd}/src/styles/tour.css`, 'utf8');

/** The blueprint's colour tokens as tour.css declares them, for /tour only. */
function rootTokens(): Record<string, string> {
  const css = CSS;
  const root = css.slice(css.indexOf('.shell[data-tour], .tour {'), css.indexOf('}', css.indexOf('.shell[data-tour], .tour {')));
  return Object.fromEntries([...root.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map((m) => [m[1]!, m[2]!.toLowerCase()]));
}

describe('room accents', () => {
  it('has the eight accents of the spec, in order', () => {
    expect(ROOM_ACCENTS).toEqual(['#38d6ff', '#5b8cff', '#a98bff', '#2fe0c0', '#7be07a', '#e8c27a', '#ff8a7a', '#ff7ac8']);
  });
  it('repeats after eight and never fails on a bad index', () => {
    expect(roomAccent(0)).toBe('#38d6ff');
    expect(roomAccent(7)).toBe('#ff7ac8');
    expect(roomAccent(8)).toBe('#38d6ff');
    expect(roomAccent(9)).toBe('#5b8cff');
    expect(roomAccent(-1)).toBe('#ff7ac8');
    expect(roomAccent(Number.NaN)).toBe('#38d6ff');
    expect(roomAccent(2.7)).toBe('#a98bff');
  });
  it('every accent is readable (4.5 : 1) on the page and card backgrounds', () => {
    const t = rootTokens();
    for (const a of ROOM_ACCENTS) {
      expect(contrast(a, t['--bg']!)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(a, t['--bg-raised']!)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('layoutRoomAccents (the room tags on Home)', () => {
  it('a tour room takes its step colour; a room with no shape follows after them', () => {
    const layout = {
      ...(demoLayout as unknown as HomeLayout),
      rooms: [
        { id: 'a', name: 'A', archetype: 'living_room', polygon: [[0, 0], [2, 0], [2, 2]] },
        { id: 'flat', name: 'Flat', archetype: 'other', polygon: [] },
        { id: 'b', name: 'B', archetype: 'bedroom', polygon: [[0, 0], [2, 0], [2, 2], [0, 2]] },
      ],
    } as unknown as HomeLayout;
    const m = layoutRoomAccents(layout);
    expect(m.get('a')).toBe(ROOM_ACCENTS[0]);
    expect(m.get('b')).toBe(ROOM_ACCENTS[1]);
    expect(m.get('flat')).toBe(ROOM_ACCENTS[2]);
    expect(layoutRoomAccents(null).size).toBe(0);
  });

  it('the demo home: the same colours as the tour legend', () => {
    const layout = demoLayout as unknown as HomeLayout;
    const m = layoutRoomAccents(layout);
    tourRooms(layout).forEach((r, i) => expect(m.get(r.id)).toBe(roomAccent(i)));
  });
});

describe('the blueprint tokens (docs/TOUR.md "Colour tokens")', () => {
  const t = rootTokens();
  it('has the navy, blue and lamp values', () => {
    expect(t).toMatchObject({
      '--bg': '#05080f', '--bg-raised': '#0a1120', '--bg-sunken': '#03050a',
      '--text': '#eef3fb', '--text-2': '#a3b3cb', '--text-3': '#71839d',
      '--bp': '#1e6bff', '--bp-edge': '#6fb6ff', '--accent': '#4d9bff', '--accent-ink': '#03101f', '--lamp': '#f2b35c',
    });
  });
  it('text stays AA on every background', () => {
    for (const bg of ['--bg', '--bg-raised', '--bg-sunken']) {
      for (const fg of ['--text', '--text-2', '--text-3']) expect(contrast(t[fg]!, t[bg]!), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(t['--accent-ink']!, t['--accent']!)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t['--accent']!, t['--bg']!)).toBeGreaterThanOrEqual(4.5); // links, focus ring
    expect(contrast(t['--danger']!, t['--bg-raised']!)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t['--ok']!, t['--bg-raised']!)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t['--lamp']!, t['--bg-raised']!)).toBeGreaterThanOrEqual(3); // a switch that is on
  });
});

describe('stepLabel', () => {
  it('pads to two digits', () => {
    expect(stepLabel(0)).toBe('00');
    expect(stepLabel(1)).toBe('01');
    expect(stepLabel(12)).toBe('12');
    expect(stepLabel(-3)).toBe('00');
  });
});

describe('tourRooms', () => {
  it('keeps the rooms with a shape, in layout order', () => {
    expect(tourRooms(layout).map((r) => r.name)).toEqual(['Living room', 'Dining', 'Kitchen', 'Hallway', 'Bedroom', 'Office', 'Bathroom']);
  });
  it('leaves out a room with fewer than three points', () => {
    const l = { ...layout, rooms: [{ ...layout.rooms[0]!, polygon: [[0, 0], [1, 0]] }, layout.rooms[1]!] } as HomeLayout;
    expect(tourRooms(l).map((r) => r.name)).toEqual(['Dining']);
    expect(tourRooms(null)).toEqual([]);
  });
});

describe('roomMarks', () => {
  const room = (id: string, name: string, archetype: Room['archetype'] = 'other'): Room => ({ id, name, archetype, lightIds: [] });
  const home = (rooms: Room[]): HomeState => ({ ...hueHome([light('l1')]), rooms });

  it('gives a Hue room the accent and number of its room on the plan', () => {
    const m = roomMarks(layout, home([room('h-bed', 'Bedroom', 'bedroom'), room('h-liv', 'Living room', 'living_room')]));
    expect(m.get('h-liv')).toEqual({ accent: '#38d6ff', index: 1 });
    expect(m.get('h-bed')).toEqual({ accent: roomAccent(4), index: 5 }); // Bedroom is the fifth room on the plan
  });
  it('numbers rooms that are not on the plan after the tour rooms', () => {
    const m = roomMarks(layout, home([room('h-x', 'Garage'), room('h-y', 'Attic'), room('h-k', 'Kitchen', 'kitchen')]));
    expect(m.get('h-k')).toEqual({ accent: roomAccent(2), index: 3 });
    expect(m.get('h-x')).toEqual({ accent: roomAccent(7), index: 8 });
    expect(m.get('h-y')).toEqual({ accent: roomAccent(8), index: 9 });
  });
  it('works without a layout or a home', () => {
    expect(roomMarks(layout, null).size).toBe(0);
    expect(roomMarks(null, home([room('a', 'A'), room('b', 'B')]))).toEqual(new Map([
      ['a', { accent: '#38d6ff', index: 1 }], ['b', { accent: '#5b8cff', index: 2 }],
    ]));
  });
});

// ---------- slice 2: the tour's steps and numbers ----------

/** The demo home as `?demo=1` starts: the sample layout with its site (north 180°), and the pretend bridge. */
async function demo(): Promise<{ layout: HomeLayout; home: HomeState }> {
  const p = new DemoProvider([0, 0]);
  return { layout: await p.getLayout(), home: await p.fetchHome() };
}

/** Midday and evening in Stockholm on the 18th of December 2026 (sunrise about 07:44 UTC, sunset about 13:48 UTC). */
const NOON = new Date('2026-12-18T11:00:00Z');
const EVENING = new Date('2026-12-18T20:00:00Z');
const MORNING = new Date('2026-12-18T05:00:00Z');
const utcClock = (d: Date) => d.toISOString().slice(11, 16);

/** A small layout: one square room `size` m wide from (0, 0), and the given walls. */
function square(size: number, walls: Wall[], site?: Site): HomeLayout {
  const room: LayoutRoom = { id: 'r', name: 'Room', archetype: 'other', polygon: [[0, 0], [size, 0], [size, size], [0, size]] };
  return { version: 1, name: 'T', placeholder: false, rooms: [room], walls, fixtures: [], furniture: [], ...(site ? { site } : {}) };
}

describe('tourSteps', () => {
  it('is the plan, one step per room with a shape in layout order, then the whole home', () => {
    const steps = tourSteps(layout);
    expect(steps.map((s) => s.kind)).toEqual(['plan', 'room', 'room', 'room', 'room', 'room', 'room', 'room', 'whole']);
    expect(steps.map((s) => s.n)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    const rooms = steps.filter((s) => s.kind === 'room');
    expect(rooms.map((s) => s.room.id)).toEqual(['living', 'dining', 'kitchen', 'hall', 'bedroom', 'office', 'bath']);
    expect(rooms.map((s) => s.accent)).toEqual(ROOM_ACCENTS.slice(0, 7));
    expect(rooms.map((s) => s.index)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(stepCount(steps)).toBe(8);
  });
  it('skips rooms with no shape, and has no steps without a room', () => {
    const l = { ...layout, rooms: [{ ...layout.rooms[0]!, polygon: [] }, layout.rooms[1]!] } as HomeLayout;
    expect(tourSteps(l).map((s) => s.kind)).toEqual(['plan', 'room', 'whole']);
    expect(tourSteps({ ...layout, rooms: [] })).toEqual([]);
    expect(tourSteps(null)).toEqual([]);
    expect(stepCount([])).toBe(0);
  });
  it('writes the counter as Plan, then Step n / N', () => {
    expect(stepCounter(0, 8)).toBe('Plan');
    expect(stepCounter(3, 8)).toBe('Step 03 / 08');
    expect(stepCounter(12, 12)).toBe('Step 12 / 12');
  });
});

describe('areas, boxes and the ceiling', () => {
  it('measures the floor with the shoelace rule, either winding', () => {
    expect(floorArea([[0, 0], [4, 0], [4, 3], [0, 3]])).toBeCloseTo(12, 9);
    expect(floorArea([[0, 0], [0, 3], [4, 3], [4, 0]])).toBeCloseTo(12, 9);
    expect(floorArea([[0, 0], [2, 0], [0, 2]])).toBeCloseTo(2, 9);
    expect(floorArea([[0, 0], [1, 0]])).toBe(0);
    // The demo hallway is an L.
    expect(floorArea(layout.rooms.find((r) => r.id === 'hall')!.polygon)).toBeCloseTo(4.6 * 1.4 + 1.4 * 3, 9);
  });
  it('boxes a room on the plan axes', () => {
    expect(planBox(layout.rooms.find((r) => r.id === 'hall')!.polygon)).toMatchObject({ minX: 0.6, maxX: 5.2, minZ: -0.6, maxZ: 3.8 });
    const b = planBox([[1, 2], [6.2, 2], [6.2, 6.1], [1, 6.1]]);
    expect(b.width).toBeCloseTo(5.2, 9);
    expect(b.depth).toBeCloseTo(4.1, 9);
    expect(planBox([])).toEqual({ minX: 0, minZ: 0, maxX: 0, maxZ: 0, width: 0, depth: 0 });
    expect(planBox([[Number.NaN, 1], [2, 3]])).toMatchObject({ width: 0, depth: 0, minX: 2 });
  });
  it('boxes the whole home from the rooms and the wall ends', () => {
    const b = homeBox(layout);
    expect(fmtMetres(b.width)).toBe('10.40 m');
    expect(fmtMetres(b.depth)).toBe('7.60 m');
    const l = { ...layout, walls: [...layout.walls, { a: [5.2, 3.8], b: [7, 3.8] } as Wall] };
    expect(homeBox(l).width).toBeCloseTo(12.2, 9);
  });
  it('takes the tallest wall as the ceiling, 2.5 m for walls with no height', () => {
    expect(ceilingHeight(layout)).toBe(2.5);
    expect(ceilingHeight({ ...layout, walls: [{ a: [0, 0], b: [1, 0], height: 2.72 }, { a: [0, 0], b: [0, 1], height: 2.4 }] })).toBe(2.72);
    expect(ceilingHeight({ ...layout, walls: [{ a: [0, 0], b: [1, 0], height: 2.2 }, { a: [0, 0], b: [0, 1] }] })).toBe(2.5);
    expect(ceilingHeight({ ...layout, walls: [] })).toBe(2.5);
  });
});

describe('roomWalls', () => {
  const ids = (roomId: string) => roomWalls(layout, roomId).map((w) => w.index);

  it('finds the walls along each demo room, a wall between two rooms in both', () => {
    expect(ids('living')).toEqual([0, 3, 4, 9]);
    expect(ids('dining')).toEqual([0, 10]);
    expect(ids('kitchen')).toEqual([0, 1, 10]);
    expect(ids('hall')).toEqual([1, 2, 5, 8, 9, 10]);
    expect(ids('bedroom')).toEqual([2, 3, 4, 6]);
    expect(ids('office')).toEqual([2, 4, 5, 6, 7]);
    expect(ids('bath')).toEqual([2, 5, 7, 8]);
  });
  it('knows which walls face outdoors and which way is out', () => {
    const living = roomWalls(layout, 'living');
    expect(living.map((w) => w.outside)).toEqual([true, true, false, false]);
    expect(living[0]!.outward).toEqual([0, -1]); // the top wall: out is plan up
    expect(living[1]!.outward).toEqual([-1, 0]); // the left wall
    expect(living[2]!.outward).toEqual([0, 1]); // towards the bedroom
    expect(roomWalls(layout, 'bedroom').find((w) => w.index === 4)!.outward).toEqual([0, -1]); // the same wall, seen from below
  });
  it('keeps only the part of a long wall that runs along the room', () => {
    const dining = roomWalls(layout, 'dining').find((w) => w.index === 0)!;
    // Wall 0 runs from x = -5.2; the dining room is x 0.6..3 and the wall's reach is 0.1 + 0.05 m.
    expect(dining.spans).toHaveLength(1);
    expect(dining.spans[0]![0]).toBeCloseTo(5.8 - 0.15, 6);
    expect(dining.spans[0]![1]).toBeCloseTo(8.2 + 0.15, 6);
    expect(dining.run).toBeCloseTo(2.4 + 0.3, 6);
  });
  it('needs 0.3 m along the edge, within half the thickness plus 5 cm', () => {
    const run = (w: Wall) => roomWalls(square(4, [w]), 'r').length;
    expect(run({ a: [1, 0], b: [1 + WALL_MIN_RUN - 0.05, 0] })).toBe(0); // 0.25 m along the edge
    expect(run({ a: [1, 0], b: [1 + WALL_MIN_RUN + 0.05, 0] })).toBe(1); // 0.35 m
    expect(run({ a: [0, -0.1], b: [4, -0.1] })).toBe(1); // 10 cm off, reach 0.06 + 0.05
    expect(run({ a: [0, -0.12], b: [4, -0.12] })).toBe(0); // 12 cm off
    expect(run({ a: [0, -0.12], b: [4, -0.12], thickness: 0.2 })).toBe(1); // a thicker wall reaches 0.15
    expect(run({ a: [2, -3], b: [2, 0] })).toBe(0); // meets the room at a point only
    expect(run({ a: [4, 0], b: [4, 0] })).toBe(0); // no length
    expect(roomWalls(layout, 'nope')).toEqual([]);
  });
  it('counts the windows along the room only', () => {
    const windows = Object.fromEntries(tourRooms(layout).map((r) => [r.id, roomWalls(layout, r.id).reduce((s, w) => s + w.windows, 0)]));
    expect(windows).toEqual({ living: 3, dining: 1, kitchen: 2, hall: 0, bedroom: 2, office: 1, bath: 1 });
  });
});

describe('facing', () => {
  const facing = (l: HomeLayout, id: string) => roomFacing(roomWalls(l, id), l.site);

  it('turns the plan by the site north: north 180 means plan up is south', () => {
    expect(planBearing([0, -1], 180)).toBe(180);
    expect(planBearing([0, 1], 180)).toBe(0);
    expect(planBearing([1, 0], 180)).toBe(270);
    expect(planBearing([0, -1], 0)).toBe(0);
    expect(planBearing([1, 0], 0)).toBe(90);
    expect(planBearing([0, -1], 90)).toBe(270); // plan right is north, so plan up is west
    expect(planBearing([-1, -1], 0)).toBeCloseTo(315, 9);
    expect(planBearing([0, -1], Number.NaN)).toBe(0);
  });
  it('faces the demo rooms the way their windows look out', async () => {
    const { layout: l } = await demo();
    expect(l.site?.northDeg).toBe(180);
    const names = Object.fromEntries(tourRooms(l).map((r) => [r.id, facing(l, r.id)?.name]));
    expect(names).toEqual({
      living: 'South', dining: 'South', kitchen: 'West', hall: 'West', bedroom: 'North', office: 'North', bath: 'North',
    });
    expect(facing(l, 'living')).toEqual({ bearingDeg: 180, name: 'South', wallIndex: 0, window: true });
    expect(facing(l, 'hall')).toMatchObject({ wallIndex: 1, window: false }); // no window: the longest outside wall
  });
  it('prefers a wall with a window over a longer one without', () => {
    const site = { lat: 59.33, lon: 18.07, northDeg: 0 };
    const l = square(4, [
      { a: [0, 0], b: [4, 0] },
      { a: [4, 0], b: [4, 2], openings: [{ at: 1, width: 0.8, kind: 'window' }] },
      { a: [4, 2], b: [4, 4] },
    ], site);
    expect(facing(l, 'r')).toMatchObject({ name: 'East', wallIndex: 1, window: true });
  });
  it('has no facing without a site or without an outside wall', () => {
    expect(roomFacing(roomWalls(layout, 'living'), undefined)).toBeNull();
    const l: HomeLayout = {
      ...square(4, [{ a: [0, 0], b: [4, 0] }], { lat: 0, lon: 0, northDeg: 0 }),
      rooms: [
        { id: 'r', name: 'In', archetype: 'other', polygon: [[0, 0], [4, 0], [4, 4], [0, 4]] },
        { id: 'o', name: 'Out', archetype: 'other', polygon: [[0, -3], [4, -3], [4, 0], [0, 0]] },
      ],
    };
    expect(roomWalls(l, 'r')[0]!.outside).toBe(false);
    expect(facing(l, 'r')).toBeNull();
  });
});

describe('lampShown', () => {
  it('shows the change on its way, as viewLight does', () => {
    const l = light('a', { on: false, brightness: 10, mirek: 300, colorMode: 'ct' });
    const home = hueHome([l]);
    const cases: (LightTarget | undefined)[] = [
      undefined,
      { on: true, brightness: 80 },
      { on: true, xy: { x: 0.2, y: 0.3 } },
      { on: true, mirek: 400 },
    ];
    for (const target of cases) {
      const pending: Record<string, { target: LightTarget; since: number }> = target ? { a: { target, since: 0 } } : {};
      expect(lampShown(l, target)).toEqual(viewLight({ home, pending, failed: {} }, 'a')!.shown);
    }
  });
});

describe('room light', () => {
  const ct = (id: string, on: boolean, brightness: number, mirek: number, extra: Partial<Light> = {}) => light(id, { on, brightness, mirek, colorMode: 'ct', ...extra });
  const xy = (id: string, on: boolean, brightness: number, x: number, y: number) => light(id, { on, brightness, mirek: null, xy: { x, y }, colorMode: 'xy' });

  it('counts the lamps that are on and reachable, and means the ones that are on', () => {
    const s = lightStats([ct('a', true, 40, 370), ct('b', true, 80, 250), ct('c', false, 0, 370), ct('d', true, 90, 370, { reachable: false })]);
    expect(s).toMatchObject({ on: 2, total: 4, brightness: 60, warmth: { kind: 'kelvin', kelvin: 3350 } }); // the mean of 2700 K and 4000 K
    expect(s.colorName).toBe('White');
    expect(s.bars.map((b) => [b.id, b.on, b.brightness])).toEqual([['a', true, 40], ['b', true, 80], ['c', false, 0], ['d', false, 0]]);
    expect(s.bars.every((b) => /^#[0-9a-f]{6}$/.test(b.color))).toBe(true);
  });
  it('says Colour when every lamp on is in colour mode, and names the colour', () => {
    const s = lightStats([xy('a', true, 50, 0.15, 0.06), xy('b', true, 70, 0.16, 0.07)]);
    expect(s.warmth).toEqual({ kind: 'colour' });
    expect(s.colorName).toBe('Blue');
    expect(lightStats([xy('r', true, 50, 0.68, 0.31)]).colorName).toBe('Red');
    expect(lightStats([xy('g', true, 50, 0.2, 0.7)]).colorName).toBe('Green');
    expect(fmtWarmth(s.warmth)).toBe('Colour');
  });
  it('takes the warmth from the colour-temperature lamps when the two are mixed', () => {
    const s = lightStats([ct('a', true, 50, 200), xy('b', true, 50, 0.15, 0.06)]);
    expect(s.warmth).toEqual({ kind: 'kelvin', kelvin: 5000 });
  });
  it('has nothing to say when every lamp is off, or with no lamp', () => {
    expect(lightStats([ct('a', false, 0, 370)])).toMatchObject({ on: 0, total: 1, brightness: null, warmth: null, color: null, colorName: null });
    expect(lightStats([])).toMatchObject({ on: 0, total: 0, bars: [] });
    expect(fmtWarmth(null)).toBe('Off');
  });
  it('names a plain white bulb warm white and gives it no warmth number', () => {
    const plain = light('p', { on: true, brightness: 60, mirek: null, xy: null, colorMode: 'none' });
    expect(lightStats([plain])).toMatchObject({ on: 1, warmth: null, colorName: 'Warm white' });
    expect(lightStats([ct('c', true, 60, 160)]).colorName).toBe('Cool white');
  });
  it('shows changes on their way', () => {
    const s = lightStats([ct('a', false, 0, 370)], { a: { target: { on: true, brightness: 30, mirek: 153 } } });
    expect(s).toMatchObject({ on: 1, brightness: 30, warmth: { kind: 'kelvin', kelvin: 6500 } });
  });
  it('finds the lights a room shows: its lamps, then lamp-less lights of its Hue room', async () => {
    const { layout: l, home } = await demo();
    expect(roomLights(l, home, 'living').map((x) => x.id)).toEqual(['demo-living-ceiling', 'demo-living-arc', 'demo-living-reading', 'demo-living-tv']);
    const extra = light('loose', { roomId: 'kitchen' });
    const h: HomeState = {
      ...home,
      lights: [...home.lights, extra],
      rooms: home.rooms.map((r) => (r.id === 'kitchen' ? { ...r, lightIds: [...r.lightIds, 'loose', 'demo-living-tv'] } : r)),
    };
    // The TV light has a lamp in the living room, so the kitchen does not take it.
    expect(roomLights(l, h, 'kitchen').map((x) => x.id)).toEqual(['demo-kitchen-ceiling', 'demo-kitchen-strip', 'loose']);
    expect(roomLights(l, null, 'kitchen')).toEqual([]);
  });
});

describe('the sun', () => {
  const site = DEMO_SITE;
  it('is up at midday with the sunset next', () => {
    const s = sunNow(site, NOON);
    expect(s.up).toBe(true);
    expect(s.altitudeDeg).toBeGreaterThan(5);
    expect(s.altitudeDeg).toBeLessThan(9);
    expect(s.next?.kind).toBe('sunset');
    expect(utcClock(s.next!.at)).toBe(utcClock(s.sunset!));
    expect(s.sunrise!.getTime()).toBeLessThan(NOON.getTime());
  });
  it('is down in the evening with tomorrow\'s sunrise next', () => {
    const s = sunNow(site, EVENING);
    expect(s.up).toBe(false);
    expect(s.next?.kind).toBe('sunrise');
    expect(s.next!.at.getTime()).toBeGreaterThan(EVENING.getTime());
    expect(s.next!.at.getTime() - EVENING.getTime()).toBeLessThan(14 * 3600_000);
  });
  it('is down before sunrise with today\'s sunrise next', () => {
    const s = sunNow(site, MORNING);
    expect(s.up).toBe(false);
    expect(s.next?.at.getTime()).toBe(s.sunrise!.getTime());
  });
  it('has no sunrise in a polar night', () => {
    const s = sunNow({ lat: 78.2, lon: 15.6, northDeg: 0 }, NOON);
    expect(s).toMatchObject({ up: false, sunrise: null, sunset: null, next: null });
  });
  it('draws today\'s sun height from midnight to midnight', () => {
    const c = sunCurve(site, NOON);
    expect(c.points).toHaveLength(SUN_CURVE_SAMPLES);
    expect(c.points[0]!.t).toBe(0);
    expect(c.points.at(-1)!.t).toBe(1);
    expect(c.points.every((p, i) => i === 0 || p.t > c.points[i - 1]!.t)).toBe(true);
    expect(c.maxAlt).toBeGreaterThan(5);
    expect(c.maxAlt).toBeLessThan(9);
    expect(c.minAlt).toBeLessThan(-40);
    expect(c.nowT).toBeGreaterThanOrEqual(0);
    expect(c.nowT).toBeLessThanOrEqual(1);
    expect(c.nowAlt).toBeCloseTo(sunNow(site, NOON).altitudeDeg, 9);
    expect(sunCurve(site, NOON, 1).points).toHaveLength(2);
  });
  it('only works out the sun for a real place', () => {
    expect(usableSite(site)).toBe(true);
    expect(usableSite(null)).toBe(false);
    expect(usableSite({ lat: 91, lon: 0, northDeg: 0 })).toBe(false);
    expect(usableSite({ lat: Number.NaN, lon: 0, northDeg: 0 })).toBe(false);
  });
});

describe('tourFacts on the demo home', () => {
  it('has 7 rooms, north 180, and the real areas', async () => {
    const { layout: l, home } = await demo();
    const f = tourFacts(l, home, { now: NOON });
    expect(f.rooms).toHaveLength(7);
    expect(f.total).toBe(8);
    expect(f.site?.northDeg).toBe(180);
    expect(f.area).toBeCloseTo(26.68 + 7.68 + 7.04 + 10.64 + 12 + 9 + 6, 6);
    expect(f.ceiling).toBe(2.5);
    expect(f.rooms.map((r) => r.windows)).toEqual([3, 1, 2, 0, 2, 1, 1]);
    expect(f.rooms.map((r) => r.lamps)).toEqual([4, 1, 2, 2, 3, 2, 1]);
    expect(f.rooms.map((r) => r.light.on)).toEqual([4, 1, 0, 0, 0, 0, 0]);
    expect(f.light).toMatchObject({ on: 5, total: 15, brightness: 55, warmth: { kind: 'kelvin', kelvin: 2500 } });
    expect(f.ring.map((r) => [r.roomId, r.on, r.total])).toEqual([
      ['living', 4, 4], ['dining', 1, 1], ['kitchen', 0, 2], ['hall', 0, 2], ['bedroom', 0, 3], ['office', 0, 2], ['bath', 0, 1],
    ]);
    expect(f.ring.map((r) => r.accent)).toEqual(ROOM_ACCENTS.slice(0, 7));
  });
  it('gives the demo rooms every data card in turn', async () => {
    const { layout: l, home } = await demo();
    const f = tourFacts(l, home, { now: NOON });
    // The Hallway and the Bathroom have every lamp off: no Light card (nothing to chart), the next kind with data.
    // The Office and the Bathroom get no sun on their windows today (0 h): no Daylight card either. Those rooms take
    // turns between their doors and windows and their lamps, all off (never a Size card that repeats the HUD).
    expect(f.rooms.map((r) => cardKindFor(r))).toEqual(['light', 'warmth', 'daylight', 'openings', 'daylight', 'openings', 'lamps']);
    // Night changes the numbers, not the cards: the sun still has a day to show.
    const night = tourFacts(l, home, { now: EVENING });
    expect(night.rooms.map((r) => cardKindFor(r))).toEqual(['light', 'warmth', 'daylight', 'openings', 'daylight', 'openings', 'lamps']);
    expect(f.rooms.map((r) => r.doors)).toEqual([3, 1, 0, 4, 1, 1, 1]);
  });
  it('puts lights that are in no room on the plan in a ring part of their own', async () => {
    const { layout: l, home } = await demo();
    const h = { ...home, lights: [...home.lights, light('garage', { on: true, brightness: 20, roomId: null })] };
    const f = tourFacts(l, h, { now: NOON });
    expect(f.ring.at(-1)).toEqual({ roomId: null, accent: null, on: 1, total: 1 });
    expect(f.light).toMatchObject({ on: 6, total: 16 });
  });
  it('works without a site: no sun, no facing, no Daylight card', async () => {
    const { layout: l, home } = await demo();
    const f = tourFacts({ ...l, site: undefined }, home, { now: NOON });
    expect(f.sun).toBeNull();
    expect(f.rooms.every((r) => r.facing === null && r.curve === null)).toBe(true);
    expect(f.rooms.map((r) => cardKindFor(r))).toEqual(['light', 'warmth', 'lamps', 'openings', 'lamps', 'openings', 'lamps']);
    expect(roomRows(f.rooms[0]!).map((r) => r.label)).toEqual(['Floor area', 'Width × depth']);
  });
  it('works without lamps: the Windows card, and Daylight where the sun has windows', async () => {
    const { layout: l } = await demo();
    const lampless = tourFacts(l, null, { now: NOON });
    expect(lampless.rooms.map((r) => cardKindFor(r))).toEqual(['daylight', 'daylight', 'daylight', 'openings', 'daylight', 'openings', 'openings']);
    // In a row, a kind is never shown twice while the room has another (Size, the walls all the way round, is last).
    expect(roomCards(lampless.rooms).map((c) => c.kind)).toEqual(['daylight', 'openings', 'daylight', 'openings', 'daylight', 'openings', 'size']);
    expect(lampless.light).toMatchObject({ on: 0, total: 0 });
    expect(lampless.ring).toEqual([]);
    const bare = tourFacts({ ...l, site: undefined }, null, { now: NOON });
    expect(bare.rooms.every((r) => cardKindFor(r) === 'openings')).toBe(true);
    expect(roomCards(bare.rooms).map((c) => c.kind)).toEqual(['openings', 'size', 'openings', 'size', 'openings', 'size', 'openings']);
  });
});

describe('cardFor', () => {
  /** A room with every kind of data, so only the turn decides. */
  async function full(): Promise<RoomFacts> {
    const { layout: l, home } = await demo();
    return tourFacts(l, home, { now: NOON }).rooms[0]!; // the living room: lamps on in warm white, three windows
  }

  it('turns the start by (i − 1) mod 3 and skips kinds with no data', async () => {
    const r = await full();
    expect([1, 2, 3, 4, 5, 6].map((i) => cardKindFor(r, i))).toEqual(['light', 'warmth', 'daylight', 'light', 'warmth', 'daylight']);
    const off = { ...r, light: lightStats(r.light.bars.map((b) => light(b.id))) }; // lamps, none on
    expect(hasCardData(off, 'warmth')).toBe(false);
    expect(hasCardData(off, 'light')).toBe(false);
    expect([1, 2, 3].map((i) => cardKindFor(off, i))).toEqual(['daylight', 'daylight', 'daylight']);
    expect(hasCardData(off, 'lamps')).toBe(true);
    expect(hasCardData(r, 'lamps')).toBe(false); // with a lamp on, the Light card shows them
    const dark = { ...r, sun: null, curve: null };
    expect([1, 2, 3].map((i) => cardKindFor(dark, i))).toEqual(['light', 'warmth', 'light']);
    const none = { ...dark, light: lightStats([]) };
    expect([1, 2, 3].map((i) => cardKindFor(none, i))).toEqual(['openings', 'openings', 'openings']);
    const blank = { ...none, openings: [], windows: 0, doors: 0 };
    expect([1, 2, 3].map((i) => cardKindFor(blank, i))).toEqual(['size', 'size', 'size']);
    // Lamps all off and doors or windows too: odd rooms show the lamps first, even rooms the doors and windows.
    const both = { ...dark, light: lightStats(r.light.bars.map((b) => light(b.id))) };
    expect([1, 2, 3, 4].map((i) => cardKindFor(both, i))).toEqual(['lamps', 'openings', 'lamps', 'openings']);
    expect(cardKindFor(r, 0)).toBe('daylight'); // (0 − 1) mod 3 = 2
  });
  it('fills the Light card from the lamps', async () => {
    const c = cardFor(await full(), 1);
    expect(c).toMatchObject({ kind: 'light', title: 'Light', tag: 'Room 01', topic: 'Light · Lamps', caption: 'How bright the lamps are now' });
    expect(c.big).toEqual({ value: 55, decimals: 0, unit: '%', text: '55' });
    expect(c.chart.kind === 'bars' && c.chart.bars.map((b) => b.brightness)).toEqual([55, 55, 55, 55]);
    expect(c.stats).toEqual([
      { label: 'Lamps on', value: '4 of 4' },
      { label: 'Warmth', value: '2500 K' },
      { label: 'Colour', value: 'Warm white', swatch: expect.stringMatching(/^#[0-9a-f]{6}$/) },
    ]);
  });
  it('gives a room with every lamp off no Light card: the Hallway (no windows) gets its doors, the Bathroom its lamps', async () => {
    const { layout: l, home } = await demo();
    const f = tourFacts(l, home, { now: NOON });
    const hall = f.rooms[3]!;
    expect(hall.light).toMatchObject({ on: 0, total: 2 });
    const c = cardFor(hall);
    // No window: a Doors card, so its title, big number and stats agree. Never a number the HUD shows.
    expect(c).toMatchObject({ kind: 'openings', title: 'Doors', topic: 'Doors · Walls', caption: 'Its doors' });
    expect(c.big).toEqual({ value: 4, decimals: 0, unit: 'doors', text: '4' });
    expect(c.stats.map((s) => [s.label, s.value])).toEqual([['Walls', String(hall.walls.length)], ['Outside walls', '2'], ['Lamps', '2']]);
    expect(JSON.stringify(c)).not.toMatch(/Window/);
    expect(c.chart.kind === 'outline' && c.chart.openings.map((o) => o.kind)).toEqual(['door', 'door', 'door', 'door']);
    const bath = cardFor(f.rooms[6]!, 7, {}, { kind: 'openings', big: c.big });
    expect(bath).toMatchObject({ kind: 'lamps', title: 'Lamps', topic: 'Lamps · Off', caption: 'Its lamp is off now' });
    // It leads with how many lamps there are, never with a 0, and marks where they stand on its outline.
    expect(bath.big).toEqual({ value: 1, decimals: 0, unit: 'lamp', text: '1' });
    expect(bath.chart.kind).toBe('outline');
    const spots = bath.chart.kind === 'outline' ? bath.chart.lamps ?? [] : [];
    expect(spots).toHaveLength(1);
    const bx = f.rooms[6]!.box;
    for (const [x, z] of spots) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(bx.width); expect(z).toBeGreaterThanOrEqual(0); expect(z).toBeLessThanOrEqual(bx.depth); }
    expect(bath.stats.map((s) => [s.label, s.value])).toEqual([['On now', 'None'], ['Windows', '1'], ['Doors', '1']]);
    for (const card of roomCards(f.rooms)) {
      const r = f.rooms.find((x) => card.tag.endsWith(String(x.index).padStart(2, '0')))!;
      expect(card.big.text).not.toBe(r.area.toFixed(1));
    }
  });
  it('fills the Warmth card with a gauge from 2000 to 6500 K', async () => {
    const c = cardFor(await full(), 2);
    expect(c).toMatchObject({ kind: 'warmth', title: 'Warmth', topic: 'Light · Warmth', caption: 'Lower is warmer, like a candle' });
    // It counts up from the gauge's 2000 K, not from 0 K.
    expect(c.big).toEqual({ value: 2500, decimals: 0, unit: 'K', text: '2500', from: 2000 });
    expect(c.chart).toEqual({ kind: 'gauge', min: 2000, max: 6500, value: 2500, t: 500 / 4500 });
    expect(c.stats.map((s) => [s.label, s.value])).toEqual([['Lamps on', '4 of 4'], ['Brightness', '55 %'], ['Colour', 'Warm white']]);
  });
  it('fills the Daylight card with the hours of sun on the room\'s windows, by day and by night', async () => {
    const { layout: l, home } = await demo();
    const kitchen = tourFacts(l, home, { now: NOON }).rooms[2]!;
    const day = cardFor(kitchen, 3, { clock: utcClock });
    expect(day).toMatchObject({ kind: 'daylight', title: 'Daylight', tag: 'Room 03', topic: 'Daylight · Windows' });
    expect(day.big).toMatchObject({ unit: 'h', decimals: 1, value: kitchen.sunHours });
    expect(day.caption).toBe('Sun on its windows today');
    // The chart is the day as a band: the sun on its windows adds up to the big number.
    expect(day.chart.kind).toBe('sun');
    if (day.chart.kind === 'sun') {
      const lit = day.chart.day.windows.reduce((s, [a, b]) => s + (b - a) * 24, 0);
      expect(lit).toBeCloseTo(kitchen.sunHours!, 1);
      expect(day.chart.day.up.length).toBeGreaterThan(0);
      expect(day.chart.nowT).toBeGreaterThan(0);
      // Today's real sunrise and sunset are marked on the band, at their times (the Sunset stat's time too).
      expect(day.chart.sunriseText).toBe(utcClock(kitchen.sun!.sunrise!));
      expect(day.chart.sunsetText).toBe(utcClock(kitchen.sun!.sunset!));
      expect(day.chart.sunrise!).toBeLessThan(day.chart.sunset!);
      expect(day.chart.sunrise!).toBeCloseTo(day.chart.day.up[0]![0], 1);
    }
    expect(day.stats).toEqual([
      { label: 'Windows', value: '2' },
      { label: 'Sun now', value: `${Math.round(kitchen.sun!.altitudeDeg)}° up` },
      { label: 'Sunset', value: utcClock(kitchen.sun!.sunset!) },
    ]);
    // The same day's hours by night: the number belongs to the room, not to the moment.
    const nightKitchen = tourFacts(l, home, { now: EVENING }).rooms[2]!;
    const night = cardFor(nightKitchen, 3, { clock: utcClock });
    expect(night.big.value).toBe(kitchen.sunHours);
    expect(night.stats[1]).toEqual({ label: 'Sun now', value: 'Down' });
    expect(night.stats[2]!.label).toBe('Sunrise');
    const polar = cardFor({ ...kitchen, sun: sunNow({ lat: 78.2, lon: 15.6, northDeg: 0 }, NOON) }, 3);
    expect(polar.stats[2]).toEqual({ label: 'Sun', value: 'Down all day' });
  });
  it('counts the sun on a window wall only while it is up and on that side', () => {
    const site = { lat: 0, lon: 0, northDeg: 0 };
    const wall = (outward: [number, number], windows = 1) => ({ outside: true, windows, outward }) as unknown as RoomWall;
    // Up all day long at the equator: about 12 h in all, split between east (morning) and west (afternoon).
    const samples = sunSamples(site, new Date('2026-03-20T12:00:00Z'));
    const east = sunWindowHours([wall([1, 0])], site, samples)!;
    const west = sunWindowHours([wall([-1, 0])], site, samples)!;
    expect(east + west).toBeGreaterThan(11.5);
    expect(east + west).toBeLessThan(12.7);
    expect(sunWindowHours([wall([1, 0]), wall([-1, 0])], site, samples)).toBeCloseTo(east + west, 0);
    expect(sunWindowHours([wall([1, 0], 0)], site, samples)).toBeNull();
  });
  it('with the sun down, no more than 2 rooms get the same card, and no two in a row share kind and number', async () => {
    const { layout: l, home } = await demo();
    for (const now of [EVENING, NOON]) {
      const f = tourFacts(l, home, { now });
      const cards = roomCards(f.rooms, { clock: utcClock });
      const text = cards.map((c) => `${c.title} ${c.big.text}${c.big.unit}`);
      const counts = new Map<string, number>();
      for (const t of text) counts.set(t, (counts.get(t) ?? 0) + 1);
      expect(Math.max(...counts.values())).toBeLessThanOrEqual(2);
      for (let i = 1; i < text.length; i++) expect(text[i]).not.toBe(text[i - 1]);
    }
  });
  it('never shows the same kind twice in a row while a room has another, whatever its number', async () => {
    const { layout: l, home } = await demo();
    const f = tourFacts(l, home, { now: NOON });
    const cards = roomCards(f.rooms, { clock: utcClock });
    for (let i = 1; i < cards.length; i++) {
      const others = (['light', 'warmth', 'daylight'] as const).filter((k) => k !== cards[i - 1]!.kind && hasCardData(f.rooms[i]!, k));
      if (others.length || cards[i - 1]!.kind !== 'size') expect(cards[i]!.kind).not.toBe(cards[i - 1]!.kind);
    }
    // Two rooms with sun on their windows, one after the other: the second takes its next kind (here its windows).
    const a = { ...f.rooms[2]!, light: lightStats([]) }, b = { ...f.rooms[2]!, light: lightStats([]), sunHours: 4.5, index: 4 };
    expect(roomCards([a, b]).map((c) => c.kind)).toEqual(['daylight', 'openings']);
  });
  it('names every arc of the whole-home ring in its key, and the room with the most lamps on', async () => {
    const { layout: l, home } = await demo();
    const c = homeCard(tourFacts(l, home, { now: NOON }), { clock: utcClock });
    expect(c.key.length).toBeGreaterThan(0);
    expect(c.key.every((k) => k.total > 0 && k.text === `${k.on} of ${k.total} on`)).toBe(true);
    expect(c.key[0]).toMatchObject({ name: 'Living room', accent: ROOM_ACCENTS[0] });
    expect(c.most).toBe('Most lamps on: Living room');
    const off = homeCard(tourFacts(l, { ...home, lights: home.lights.map((x) => ({ ...x, on: false })) }, { now: NOON }));
    expect(off.most).toBeNull();
  });
  it('treats no sun on the windows today (0 h) as no Daylight data', async () => {
    const r = await full();
    expect(hasCardData({ ...r, sunHours: 0 }, 'daylight')).toBe(false);
    expect(hasCardData({ ...r, sunHours: 0.04 }, 'daylight')).toBe(false);
    expect(hasCardData({ ...r, sunHours: 0.5 }, 'daylight')).toBe(true);
    const dim = { ...r, sunHours: 0, light: lightStats([]) };
    expect(cardKindFor(dim, 3)).toBe('openings');
  });
  it('falls back to the Windows card with the room\'s outline and its openings marked, then the walls all round', async () => {
    const { layout: l } = await demo();
    const living = tourFacts({ ...l, site: undefined }, null, { now: NOON }).rooms[0]!;
    const c = cardFor(living);
    expect(c).toMatchObject({ kind: 'openings', title: 'Windows', caption: 'Its doors and windows' });
    expect(c.big).toEqual({ value: 3, decimals: 0, unit: 'windows', text: '3' });
    expect(c.chart.kind === 'outline' && c.chart.points).toEqual([[0, 0], [5.8, 0], [5.8, 4.6], [0, 4.6]].map(([x, z]) => [expect.closeTo(x!, 9), expect.closeTo(z!, 9)]));
    expect(c.chart.kind === 'outline' && c.chart.openings.filter((o) => o.kind === 'window')).toHaveLength(3);
    expect(c.stats).toEqual([{ label: 'Doors', value: '3' }, { label: 'Outside walls', value: '2' }, { label: 'Lamps', value: '4' }]);
    const walls = cardFor({ ...living, openings: [], windows: 0, doors: 0 });
    expect(walls).toMatchObject({ kind: 'size', title: 'Walls', caption: 'All the way round its walls' });
    // 2 × (5.8 + 4.6) m round: not a number the HUD shows.
    expect(walls.big).toEqual({ value: 20.8, decimals: 1, unit: 'm', text: '20.8' });
    expect(walls.stats.map((s) => s.label)).toEqual(['Corners', 'Walls', 'Lamps']);
  });
  it('shows a swatch for Colour warmth', async () => {
    const r = await full();
    const coloured = { ...r, light: lightStats([light('a', { on: true, brightness: 50, mirek: null, xy: { x: 0.15, y: 0.06 }, colorMode: 'xy' })]) };
    const c = cardFor(coloured, 1);
    expect(c.stats[1]).toMatchObject({ label: 'Warmth', value: 'Colour', swatch: expect.stringMatching(/^#/) });
    expect(c.stats[2]).toMatchObject({ label: 'Colour', value: 'Blue' });
  });
});

describe('the HUD, the legend and the whole-home card', () => {
  it('fills the plan HUD and the Rooms legend', async () => {
    const { layout: l, home } = await demo();
    const f = tourFacts(l, home, { now: NOON });
    expect(planRows(f)).toEqual([{ label: 'Floor area', value: '79.0 m²' }, { label: 'Rooms', value: '7' }, { label: 'Ceiling', value: '2.50 m' }]);
    expect(homeRows(f)).toEqual(planRows(f).slice(0, 2));
    expect(planLegend(f)[2]).toEqual({ roomId: 'kitchen', step: 3, label: '03', accent: ROOM_ACCENTS[2], name: 'Kitchen', area: '7.0 m²' });
    expect(planLegend(f).map((r) => r.area)).toEqual(['26.7 m²', '7.7 m²', '7.0 m²', '10.6 m²', '12.0 m²', '9.0 m²', '6.0 m²']);
  });
  it('fills a room HUD with area, box and facing', async () => {
    const { layout: l, home } = await demo();
    const f = tourFacts(l, home, { now: NOON });
    expect(roomRows(f.rooms[2]!)).toEqual([
      { label: 'Floor area', value: '7.0 m²' }, { label: 'Width × depth', value: '2.20 × 3.20 m' }, { label: 'Facing', value: 'West' },
    ]);
  });
  it('sums up the whole home', async () => {
    const { layout: l, home } = await demo();
    const c = homeCard(tourFacts(l, home, { now: NOON }), { clock: utcClock });
    expect(c).toMatchObject({ title: 'Your whole home', topic: 'Plan · Rooms · Light', caption: 'Lamps on right now', of: 15 });
    expect(c.big).toEqual({ value: 5, decimals: 0, unit: '', text: '5' });
    expect(c.ring.reduce((s, r) => s + r.total, 0)).toBe(15);
    expect(c.stats.map((s) => [s.label, s.value])).toEqual([['Brightness', '55 %'], ['Warmth', '2500 K'], ['Daylight', 'Sun up']]);
    expect(c.stats[2]!.note).toMatch(/^Sets \d\d:\d\d$/);
    const night = homeCard(tourFacts(l, home, { now: EVENING }), { clock: utcClock });
    expect(night.stats[2]).toMatchObject({ value: 'Sun down', note: expect.stringMatching(/^Rises /) });
    const noSite = homeCard(tourFacts({ ...l, site: undefined }, home, { now: NOON }));
    expect(noSite.stats.map((s) => s.label)).toEqual(['Brightness', 'Warmth']);
    const dark = homeCard(tourFacts(l, null, { now: NOON }));
    expect(dark.big.text).toBe('0');
    expect(dark.stats.slice(0, 2).map((s) => s.value)).toEqual(['Off', 'Off']);
  });
  it('reads one plain line per step', async () => {
    const { layout: l, home } = await demo();
    const f = tourFacts(l, home, { now: NOON });
    expect(spokenStep(f, 0)).toBe('Floor plan, 7 rooms, 79.0 square metres');
    expect(spokenStep(f, 3)).toBe('Step 3 of 8, Kitchen, 7.0 square metres, lamps on 0 of 2, facing west');
    expect(spokenStep(f, 8)).toBe('Step 8 of 8, your whole home, lamps on 5 of 15');
    expect(spokenStep(f, 9)).toBe('');
    const lampless = tourFacts({ ...l, site: undefined }, null, { now: NOON });
    expect(spokenStep(lampless, 1)).toBe('Step 1 of 8, Living room, 26.7 square metres');
  });
  it('writes numbers the way the spec shows them', () => {
    expect(fmtArea(12)).toBe('12.0 m²');
    expect(fmtMetres(10.4)).toBe('10.40 m');
    expect(fmtBox({ width: 5.2, depth: 4.1 })).toBe('5.20 × 4.10 m');
    expect(fmtOnOf(2, 4)).toBe('2 of 4');
    expect(fmtWarmth({ kind: 'kelvin', kelvin: 2700 })).toBe('2700 K');
  });
});

describe('plan labels (docs/TOUR.md "00 Floor plan")', () => {
  const rooms = (demoLayout as unknown as HomeLayout).rooms;
  const poly = (id: string) => rooms.find((r) => r.id === id)!.polygon;
  const inside = (p: [number, number], pg: readonly (readonly [number, number])[]) => {
    let hit = false;
    for (let i = 0, j = pg.length - 1; i < pg.length; j = i++) {
      const [xi, zi] = pg[i]!, [xj, zj] = pg[j]!;
      if ((zi > p[1]) !== (zj > p[1]) && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) hit = !hit;
    }
    return hit;
  };
  it('puts a box room\'s label at its middle', () => {
    const [x, z] = labelPoint(poly('living'));
    expect(x).toBeCloseTo(-2.3, 1);
    expect(z).toBeCloseTo(-1.5, 1);
  });
  it('puts the L-shaped hallway\'s label inside the hallway, not in the bathroom its box covers', () => {
    const p = labelPoint(poly('hall'));
    expect(inside(p, poly('hall'))).toBe(true);
    expect(inside(p, poly('bath'))).toBe(false);
    // Its box middle lies in the bathroom: the reason for this.
    expect(inside([2.9, 1.6], poly('bath'))).toBe(true);
  });
  it('copes with fewer than three points and a flat polygon', () => {
    expect(labelPoint([[0, 0], [2, 2]])).toEqual([1, 1]);
    expect(labelPoint([[0, 0], [2, 0], [4, 0]])).toEqual([2, 0]);
  });
  it('shows each label unless it overlaps one already shown', () => {
    expect(labelsThatFit([
      { x: 100, y: 100, w: 60, h: 30 },
      { x: 130, y: 110, w: 60, h: 30 }, // overlaps the first
      { x: 200, y: 100, w: 60, h: 30 }, // clear of the first
      { x: 165, y: 100, w: 10, h: 10 }, // between: overlaps the third
    ])).toEqual([true, false, true, false]);
    expect(labelsThatFit([])).toEqual([]);
  });
  it('keeps a label 8 px inside its room\'s walls: nudged along, or the area alone, or a tighter gap, or none', () => {
    const room: [number, number][] = [[0, 0], [200, 0], [200, 100], [0, 100]];
    expect(boxInside({ x: 100, y: 50, w: 60, h: 28 }, room, 8)).toBe(true);
    expect(boxInside({ x: 180, y: 50, w: 60, h: 28 }, room, 8)).toBe(false); // across the right wall
    // An L's inner corner poking into the box.
    const l: [number, number][] = [[0, 0], [200, 0], [200, 200], [100, 200], [100, 100], [0, 100]];
    expect(boxInside({ x: 100, y: 100, w: 40, h: 20 }, l, 0)).toBe(false);
    // On the wall: slid back inside.
    const p = placeLabel({ x: 185, y: 50, w: 60, h: 28 }, room, { w: 30, h: 14 })!;
    expect(p.name).toBe(true);
    expect(p.x + 30 + 8).toBeLessThanOrEqual(200);
    // Too narrow for the name: the area alone.
    const narrow: [number, number][] = [[0, 0], [50, 0], [50, 100], [0, 100]];
    expect(placeLabel({ x: 25, y: 50, w: 60, h: 28 }, narrow, { w: 30, h: 14 })).toEqual({ x: 25, y: 50, name: false });
    // Narrower still: the area 4 px in.
    const tight: [number, number][] = [[0, 0], [40, 0], [40, 100], [0, 100]];
    expect(placeLabel({ x: 20, y: 50, w: 60, h: 28 }, tight, { w: 30, h: 14 }, 8, 48, 4)).toEqual({ x: 20, y: 50, name: false });
    expect(placeLabel({ x: 10, y: 50, w: 60, h: 28 }, [[0, 0], [20, 0], [20, 100], [0, 100]], { w: 30, h: 14 })).toBeNull();
  });
  it('tries the smaller boxes in turn (the plan: the name alone, then the index with the area), and says which fits', () => {
    const narrow: [number, number][] = [[0, 0], [50, 0], [50, 100], [0, 100]];
    const alts = [{ w: 50, h: 14 }, { w: 30, h: 14 }];
    // The name alone is too wide for 50 px less 8 px each side: the index with the area.
    expect(placeLabel({ x: 25, y: 50, w: 60, h: 28 }, narrow, alts)).toEqual({ x: 25, y: 50, name: false, alt: 1 });
    expect(placeLabel({ x: 25, y: 50, w: 60, h: 28 }, narrow, [{ w: 20, h: 14 }, { w: 30, h: 14 }])).toEqual({ x: 25, y: 50, name: false, alt: 0 });
    const wide: [number, number][] = [[0, 0], [200, 0], [200, 100], [0, 100]];
    expect(placeLabel({ x: 100, y: 50, w: 60, h: 28 }, wide, alts)).toEqual({ x: 100, y: 50, name: true });
  });
});

describe('a room\'s doors and windows, its walls all round, and its sun today', () => {
  it('places each door and window on the room\'s outline, from its box\'s corner', async () => {
    const { layout: l, home } = await demo();
    const f = tourFacts(l, home, { now: NOON });
    const living = f.rooms[0]!;
    expect(living.openings.filter((o) => o.kind === 'window')).toHaveLength(living.windows);
    expect(living.openings.filter((o) => o.kind === 'door')).toHaveLength(living.doors);
    for (const o of living.openings) {
      for (const [x, z] of [o.a, o.b]) {
        expect(x).toBeGreaterThanOrEqual(-1e-9);
        expect(x).toBeLessThanOrEqual(living.box.width + 1e-9);
        expect(z).toBeGreaterThanOrEqual(-1e-9);
        expect(z).toBeLessThanOrEqual(living.box.depth + 1e-9);
      }
    }
    expect(perimeter([[0, 0], [3, 0], [3, 2], [0, 2]])).toBe(10);
  });
  it('marks when the sun is up and when it is on the windows: the same hours as the big number', () => {
    const site = { lat: 0, lon: 0, northDeg: 0 };
    const wall = (outward: [number, number]) => ({ outside: true, windows: 1, outward }) as unknown as RoomWall;
    const samples = sunSamples(site, new Date('2026-03-20T12:00:00Z'));
    const d = sunDay([wall([1, 0])], site, samples);
    const hours = (runs: [number, number][]) => runs.reduce((s, [a, b]) => s + (b - a) * 24, 0);
    expect(hours(d.windows)).toBeCloseTo(sunWindowHours([wall([1, 0])], site, samples)!, 1);
    expect(hours(d.up)).toBeGreaterThan(hours(d.windows));
    expect(hours(d.up)).toBeLessThan(12.7);
    expect(sunDay([], site, samples).windows).toEqual([]);
  });
});

describe('insetPolygon (the plan\'s room tints)', () => {
  it('moves a square in on every side, either winding', () => {
    const sq: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    expect(insetPolygon(sq, 1).map(([x, y]) => [Number(x.toFixed(6)), Number(y.toFixed(6))])).toEqual([[1, 1], [9, 1], [9, 9], [1, 9]]);
    const back = [...sq].reverse();
    expect(insetPolygon(back, 1).map(([x, y]) => [Number(x.toFixed(6)), Number(y.toFixed(6))])).toEqual([[1, 9], [9, 9], [9, 1], [1, 1]]);
  });
  it('keeps an L-shaped room\'s inner corner a wall\'s half in from both legs', () => {
    const l: [number, number][] = [[0, 0], [6, 0], [6, 2], [2, 2], [2, 6], [0, 6]];
    const p = insetPolygon(l, 0.5);
    expect(p[3]![0]).toBeCloseTo(1.5);
    expect(p[3]![1]).toBeCloseTo(1.5);
    expect(p[0]![0]).toBeCloseTo(0.5);
    expect(p[0]![1]).toBeCloseTo(0.5);
  });
  it('leaves a shape with nothing to move as it is', () => {
    expect(insetPolygon([[0, 0], [1, 1]], 1)).toEqual([[0, 0], [1, 1]]);
    expect(insetPolygon([[0, 0], [1, 0], [1, 1]], 0)).toEqual([[0, 0], [1, 0], [1, 1]]);
  });
});
