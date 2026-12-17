/**
 * lib/tour.ts (docs/TOUR.md): room accents, the rooms the tour shows, and the marks the Rooms page uses.
 */
import { describe, expect, it } from 'vitest';
import type { HomeLayout, HomeState, Room } from '../../shared/contract';
import demoLayout from '../src/engine/demo-layout.json';
import { ROOM_ACCENTS, roomAccent, roomMarks, stepLabel, tourRooms } from '../src/lib/tour';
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
const CSS = fs.readFileSync(`${cwd}/src/styles/app.css`, 'utf8');

/** The colour tokens as app.css declares them in :root. */
function rootTokens(): Record<string, string> {
  const css = CSS;
  const root = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')));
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
