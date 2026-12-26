/** The light of the 3D scene, its pure parts (docs/LIVE-SUN.md): moods, lamp colours, the cut, the rooms, the pace, the first visit. */
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { Fixture, HomeLayout } from '../../shared/contract';
import CREDITS from '../public/assets/sky/CREDITS.md?raw';
import { buildFixture } from '../src/engine/build';
import { onSky, registerMaterial, requestRender, setStreetLamps, skyState } from '../src/engine/light';
import { isFinished } from '../src/engine/light/materials';
import { CUT_FLOOR, cutEase, cutHeight, flyEase } from '../src/engine/light/cut';
import { HomeLight } from '../src/engine/light/home-light';
import {
  adaptTo, balance, clearMood, lampLight, litFrom, liveMood, lum, mixMood, MOODS, moodStep, PRESET_SUN, whiteOf, type Rgb, type SkyName,
} from '../src/engine/light/moods';
import { drawsWithoutCard, noCard, SLOW_MS, softwareDrawn } from '../src/engine/light/no-card';
import { PACE, Pace, smallScreen, SOFT_MOVING, SOFT_POINTS, softRatio } from '../src/engine/light/pace';
import { CELLS, NOWHERE, planHome } from '../src/engine/light/plan-map';
import { lightRooms, windowKey, windowLight, roomShapes, sunInto, sunPatches, sunShare } from '../src/engine/light/rooms';
import { installLight } from '../src/engine/light/shaders';
import { cutPlane, joinEngine, lt, put, skyChanged } from '../src/engine/light/shared';
import { SKY_PICTURES, SKY_ROWS, SKY_TURNS } from '../src/engine/light/skies';
import { paintedSky, SkyView } from '../src/engine/light/sky';
import { jitter, nudged } from '../src/engine/light/still';
import { Warmer } from '../src/engine/light/warm';
import type { ResolvedSky } from '../src/engine/sun';
import { kelvinToRgb, xyToRgb } from '../src/lib/color';
import demo from '../src/engine/demo-layout.json';

const layout = demo as unknown as HomeLayout;
const linear = ([r, g, b]: [number, number, number]): Rgb => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace).toArray() as Rgb;
const kelvin = (k: number) => linear(kelvinToRgb(k));
const hue = (c: Rgb) => { const h = { h: 0, s: 0, l: 0 }; new THREE.Color(...c).getHSL(h); return h.h * 360; };
const apart = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

describe('lamp colours stay true (docs/LIVE-SUN.md "One light for everything")', () => {
  /** Hue's own colours, as the app's swatches show them. */
  const HUES = { red: [0.68, 0.31], green: [0.2, 0.68], blue: [0.155, 0.06], pink: [0.4, 0.2], purple: [0.25, 0.1], teal: [0.17, 0.35] } as const;

  it('a balance moves the colour, never the brightness of the light it is for', () => {
    const c = kelvin(2700), g = balance(c, 0.7);
    expect(lum([c[0] * g[0], c[1] * g[1], c[2] * g[2]])).toBeCloseTo(lum(c), 5);
    expect(g[2]).toBeGreaterThan(g[0]);
  });

  it('gets used to white lamps, less to candlelight, and not to coloured ones', () => {
    const left = (k: number) => { const c = kelvin(k), g = adaptTo(c, 0.72); return (c[0] * g[0]) / (c[2] * g[2]); };
    expect(left(6500)).toBeLessThan(left(4000));
    expect(left(4000)).toBeLessThan(left(2700));
    expect(left(2700)).toBeLessThan(left(2200) / 1.5);
    for (const [x, y] of Object.values(HUES)) {
      for (const v of adaptTo(linear(xyToRgb({ x, y })), 0.72)) expect(v).toBeCloseTo(1, 1);
    }
  });

  it.each(Object.entries(HUES))('%s looks its own colour beside warm white lamps', (_name, [x, y]) => {
    const own = linear(xyToRgb({ x, y })), eye = adaptTo(kelvin(2700), 0.72), lit = lampLight(own, eye);
    expect(whiteOf(own).share).toBeLessThan(0.1);
    // What the picture shows of it: its light, seen with the balance the warm lamps ask for.
    const seen = lit.map((v, i) => v * eye[i]!) as Rgb;
    expect(apart(hue(seen), hue(own))).toBeLessThan(6);
  });

  it('a white lamp keeps its own light: the balance is made for it', () => {
    for (const k of [2700, 4000, 6500]) {
      const c = kelvin(k), l = lampLight(c, [0.8, 1, 1.6]);
      l.forEach((v, i) => expect(v).toBeCloseTo(c[i]!, 3));
    }
  });
});

describe('moods (docs/LIVE-SUN.md "The moods")', () => {
  const sky = (el: number, softness = 0): ResolvedSky => ({
    direction: new THREE.Vector3(Math.cos((el * Math.PI) / 180), Math.sin((el * Math.PI) / 180), 0), sunColor: '#ffe9c8', sunIntensity: 1,
    shadowSoftness: softness, castShadow: el > 0, hemiSky: '#ffffff', hemiGround: '#888888', hemiIntensity: 1, exposure: 1, lampGain: 1,
  });

  it('goes from night to day with the sun, in no jumps', () => {
    expect(clearMood(-9, true)).toBe(MOODS.night);
    expect(clearMood(60, true)).toBe(MOODS.afternoon);
    let was = liveMood(sky(-9), true);
    for (let el = -9; el <= 60; el += 0.1) {
      const m = liveMood(sky(el), true);
      // The picture of the sky may change; the light slides: under a third of a camera stop for a tenth of a degree, which takes the
      // sun half a minute or more.
      expect(moodStep({ ...was, sky: m.sky }, m), `at ${el.toFixed(1)} degrees`).toBeLessThan(0.2);
      was = m;
    }
  });

  it('under a grey sky there is no sun to speak of, and the light is even', () => {
    const clear = liveMood(sky(40), false), grey = liveMood(sky(40, 1), false);
    expect(clear.sky).toBe('day');
    expect(grey.sky).toBe('overcast');
    expect(grey.sunE).toBeLessThan(clear.sunE / 5);
    expect(liveMood(sky(-9, 1), false).sky).toBe('night');
  });

  it('street lamps and windows are lit at night, not by day', () => {
    expect(MOODS.night.lit).toBe(1);
    expect(MOODS.night.street).toBe(1);
    expect(MOODS.afternoon.street).toBe(0);
    expect(MOODS.afternoon.lit).toBeLessThan(0.2);
  });

  it('half of the way lies between the two, and the ends are the moods themselves', () => {
    const { night, afternoon } = MOODS;
    expect(mixMood(night, afternoon, 0)).toBe(night);
    expect(mixMood(night, afternoon, 1)).toBe(afternoon);
    const m = mixMood(night, afternoon, 0.5);
    expect(m.skyE).toBeGreaterThan(night.skyE);
    expect(m.skyE).toBeLessThan(afternoon.skyE);
    expect(moodStep(night, night)).toBe(0);
    expect(moodStep(night, afternoon)).toBe(1);
  });
});

describe("a house seen from a side of its own (docs/LIVE-SUN.md \"The moods\")", () => {
  const rad = Math.PI / 180, turn = PRESET_SUN.afternoon[0];
  /** How far round from the view the afternoon's sun stands, -180 .. 180 degrees. */
  const flank = (home: number, seen: number) => { const a = (litFrom(home * rad, seen * rad) / rad + turn - seen) * rad; return Math.atan2(Math.sin(a), Math.cos(a)) / rad; };

  it('leaves the sun as it was where it already stands to the side', () => {
    for (const [home, seen] of [[175, 10], [-175, 10], [52, -110], [180, 0]] as const) expect(litFrom(home * rad, seen * rad)).toBe(home * rad);
  });

  it('turns a sun from behind the viewer, or from behind the house, round to a flank, on its own side', () => {
    for (let seen = -180; seen < 180; seen += 25) for (let home = -180; home < 180; home += 5) {
      const before = Math.atan2(Math.sin((home + turn - seen) * rad), Math.cos((home + turn - seen) * rad)) / rad, after = flank(home, seen);
      expect(Math.abs(after), `${home} ${seen}`).toBeGreaterThanOrEqual(50 - 1e-6);
      expect(Math.abs(after), `${home} ${seen}`).toBeLessThanOrEqual(125 + 1e-6);
      if (Math.abs(before) > 1 && Math.abs(before) < 179) expect(Math.sign(after)).toBe(Math.sign(before));
    }
  });

  it('is for Afternoon alone: the low suns and the moon stay where the home has them', () => {
    const asked: boolean[] = [];
    for (const time of ['sunrise', 'afternoon', 'sunset', 'blue_hour', 'night'] as const) {
      const at = { aside: true, software: false, mode: { kind: 'preset', time }, azimuth: (day: boolean) => (asked.push(day), 0), toSun: new THREE.Vector3(), sunIn: new THREE.Vector3(), h: {} };
      HomeLight.prototype.resky.call(at as unknown as HomeLight);
    }
    expect(asked).toEqual([false, true, false, false, false]);
  });
});

describe('the skies (docs/LIVE-SUN.md "The skies")', () => {
  const names = Object.keys(SKY_PICTURES) as SkyName[];
  const files = Object.keys(import.meta.glob('../public/assets/sky/**/*.{jpg,webp}')).map((f) => f.replace('../public/assets/sky/', ''));

  it.each(names)('%s has its pictures in both sizes, its credit, and its painted stand-in', (name) => {
    expect(files).toEqual(expect.arrayContaining([`${name}_env.jpg`, `${name}_sky.webp`, `s/${name}_env.jpg`, `s/${name}_sky.webp`]));
    expect(CREDITS).toContain(`\`${name}\``);
    expect(SKY_PICTURES[name].colours).toHaveLength(SKY_ROWS * SKY_TURNS * 3);
    const t = paintedSky(name);
    expect((t.image as { width: number }).width).toBeGreaterThan(0);
    t.dispose();
  });

  it('a picture that does not load is not missed: the painted sky stays, and nothing is asked twice', async () => {
    const load = vi.fn(() => Promise.reject(new Error('offline'))), came = vi.fn();
    const view = new SkyView({} as THREE.WebGLRenderer, new THREE.Scene(), true, came, load);
    const sun = new THREE.Vector3(0.5, 0.6, 0.6).normalize();
    view.set(MOODS.afternoon, sun);
    const stand = view.dome.material.uniforms.tSky!.value as THREE.Texture;
    await new Promise((r) => setTimeout(r, 0));
    view.set(MOODS.afternoon, sun);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith('day', true);
    expect(came).not.toHaveBeenCalled();
    expect(view.dome.material.uniforms.tSky!.value).toBe(stand);
    expect(lum(view.flatSky.toArray())).toBeCloseTo(MOODS.afternoon.skyE, 1);
    view.dispose();
  });

  it('a picture that comes takes the painted one’s place', async () => {
    const real = paintedSky('night'), came = vi.fn();
    const view = new SkyView({} as THREE.WebGLRenderer, new THREE.Scene(), false, came, () => Promise.resolve(real));
    view.set(MOODS.night, new THREE.Vector3(0, 1, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(came).toHaveBeenCalledTimes(1);
    view.set(MOODS.night, new THREE.Vector3(0, 1, 0));
    expect(view.dome.material.uniforms.tSky!.value).toBe(real);
    view.dispose();
  });

  it('with a graphics card, a photograph is asked for only once a picture is on the screen', async () => {
    let corner = true;
    const card = { setRenderTarget: () => {}, getContext: () => null, getScissorTest: () => corner } as unknown as THREE.WebGLRenderer;
    const load = vi.fn(() => Promise.resolve(paintedSky('night'))), scene = new THREE.Scene(), view = new SkyView(card, scene, false, () => {}, load);
    const drawn = async () => { (view.dome.onAfterRender as () => void)(); await new Promise((r) => setTimeout(r, 5)); };
    view.set(MOODS.night, new THREE.Vector3(0, 1, 0));
    // The shaders are built for a map of the light that is still to be made.
    expect(scene.environment?.mapping).toBe(THREE.CubeUVReflectionMapping);
    await drawn();
    expect(load, 'drawn into a corner only').not.toHaveBeenCalled();
    corner = false;
    await drawn(); await drawn();
    expect(load).toHaveBeenCalledTimes(1);
    view.dispose();
  });
});

describe('the night sky (docs/LIVE-SUN.md "The skies")', () => {
  it('has no white glow where the moon of the photograph stands, and is as light as before', () => {
    const view = new SkyView({} as THREE.WebGLRenderer, new THREE.Scene(), true, vi.fn(), () => Promise.reject(new Error('offline')));
    view.set(MOODS.night, new THREE.Vector3(0, 0.7, 0.7));
    const at: number[] = [], c = new THREE.Color();
    // Over the town's own glow, all the way round.
    for (let a = 0; a < 64; a++) at.push(lum(view.toward(new THREE.Vector3(Math.cos(a / 10) * 0.92, 0.4, Math.sin(a / 10) * 0.92), c).toArray()));
    expect(Math.max(...at) / Math.min(...at)).toBeLessThan(2.6);
    let sum = 0;
    for (let y = 0.5; y < 16; y++) for (let a = 0; a < 64; a++) sum += (lum(view.toward(new THREE.Vector3(Math.cos(a / 10.2), 0, Math.sin(a / 10.2)).multiplyScalar(Math.sqrt(1 - (y / 16) ** 2)).setY(y / 16), c).toArray()) * (y / 16) * 2 * Math.PI) / 1024;
    expect(sum / MOODS.night.skyE).toBeGreaterThan(0.8);
    expect(sum / MOODS.night.skyE).toBeLessThan(1.35);
    view.dispose();
  });
});

describe('the cut (docs/LIVE-SUN.md "The fly-in")', () => {
  it('the camera moves at once, never back, and arrives', () => {
    expect(flyEase(0)).toBe(0);
    expect(flyEase(1)).toBe(1);
    expect(flyEase(0.05)).toBeGreaterThan(0.005);
    for (let t = 0; t < 1; t += 0.01) expect(flyEase(t + 0.01)).toBeGreaterThanOrEqual(flyEase(t));
  });

  it('the building comes off from the top down to the home’s floor before the camera is there, and back on the way out', () => {
    expect(cutEase(0, true)).toBe(1);
    expect(cutEase(0.7, true)).toBe(0);
    expect(cutEase(0, false)).toBe(0);
    expect(cutEase(1, false)).toBe(1);
    expect(cutHeight(0, 12)).toBe(CUT_FLOOR);
    expect(cutHeight(1, 12)).toBeGreaterThan(12);
    for (let t = 0; t < 1; t += 0.01) expect(cutEase(t + 0.01, true)).toBeLessThanOrEqual(cutEase(t, true));
  });
});

describe('the rooms (docs/LIVE-SUN.md "The rooms")', () => {
  const home = planHome(layout);
  const cell = (x: number, z: number) => {
    const [ax, az, bx, bz] = home.map.box, i = Math.floor(((x - ax) / (bx - ax)) * CELLS), j = Math.floor(((z - az) / (bz - az)) * CELLS);
    return home.map.data[(j * CELLS + i) * 4]!;
  };

  it('rooms with no wall between them are one space, walls part the others', () => {
    const living = home.at(-2, -1.5), dining = home.at(1.8, -2.2), bedroom = home.at(-3, 2.3), office = home.at(0.3, 2.3);
    expect(living).toBeGreaterThanOrEqual(0);
    expect(dining).toBe(living);
    expect(new Set([living, bedroom, office]).size).toBe(3);
    expect(home.at(40, 40)).toBe(-1);
    expect(home.spaces.reduce((a, s) => a + s.floor, 0)).toBeCloseTo(79, -1);
  });

  it('the shaders’ picture of the plan says the same as the plan', () => {
    for (const [x, z] of [[-2, -1.5], [1.8, -2.2], [-3, 2.3], [0.3, 2.3], [2.8, 2.3]] as const) expect(cell(x, z)).toBe(home.at(x, z));
    expect(cell(home.map.box[0] + 0.05, home.map.box[1] + 0.05)).toBe(NOWHERE);
  });

  it('an empty or broken layout is no home, not an error', () => {
    expect(planHome({ ...layout, rooms: [] }).spaces).toEqual([]);
    expect(planHome({ ...layout, rooms: [{ ...layout.rooms[0]!, polygon: [[NaN, 0], [1, NaN]] }] }).spaces).toEqual([]);
  });

  it('a lamp lights its own room most and the next one through the door a little; the eye goes by the lamp’s own colour', () => {
    const rooms = roomShapes(layout), light = new THREE.PointLight('#ffffff', 5);
    // A blue lamp that throws less blue than its own, as beside warm lamps.
    light.color.setRGB(0, 0, 0.5);
    light.userData.own = new THREE.Color(0, 0, 1);
    const dark = new THREE.Color(0, 0, 0), at = home.at(-3, 2.3);
    const { own, round } = lightRooms(rooms, [{ source: new THREE.Vector3(-3, 2.2, 2.3), light }], [light], dark, dark);
    expect(own[at]![2]).toBeCloseTo(2 * (5 * 0.5 * 4 * Math.PI * 0.8), 1);
    const others = round.filter((_, i) => i !== at).map((c) => c[2]);
    expect(Math.max(...others)).toBeGreaterThan(0);
    expect(round[at]![2]).toBeGreaterThan(8 * Math.max(...others));
    expect(lt.ltLampRoom.value[0]).toBe(home.at(0, 0) + 1);
  });

  it('the shaders know what each lamp’s shade makes of its light: a drum, a hanging one, a dish, or none', () => {
    const shade = (kind: string) => buildFixture({ ...layout.fixtures[0]!, kind } as Fixture, true).light!, rooms = roomShapes(layout), dark = new THREE.Color(0, 0, 0);
    const lamps = ['floor_lamp', 'pendant', 'ceiling', 'bulb'].map((k) => shade(k) as THREE.PointLight);
    lightRooms(rooms, [], lamps, dark, dark);
    expect(lamps.map((_, i) => lt.ltLampRoom.value[i * 4 + 2])).toEqual([1, 2, 3, 0]);
  });

  it('the sun’s patch lights the room it falls in, only through a window that faces the sun, and a room of white tiles most', () => {
    const rooms = roomShapes(layout), dark = new THREE.Color(0, 0, 0), light = new THREE.Color(1, 1, 1), bath = rooms.list.findIndex((r) => r.ids.includes('bath'));
    expect(rooms.list.filter((r) => r.tiled).map((r) => r.ids)).toEqual([['bath']]);
    const inward = rooms.list[bath]!.windows[0]!.normal, sun = (side: number) => ({ to: inward.clone().multiplyScalar(-side).setY(1).normalize(), light });
    const lit = (side: number) => lum(lightRooms(rooms, [], [], dark, dark, sun(side)).own[bath]!);
    expect(lit(1)).toBeGreaterThan(0.1);
    expect(lit(-1)).toBeLessThan(lit(1) / 4);
    const { own, round } = lightRooms(rooms, [], [], light, dark), back = (i: number) => (lum(round[i]!) * rooms.list[i]!.area) / lum(own[i]!);
    expect(back(bath)).toBeGreaterThan(2 * back(bath ? 0 : 1));
    // By day the windows are what lights a room; at night they only let the street's glow in.
    expect(windowKey(1)).toBeGreaterThan(3 * windowKey(0));
    // An eye set for warm lamps does not turn moonlight blue; by day the light is what it is.
    const wb = [0.8, 1, 2.2], night = windowLight([0.9, 1, 1.1], wb, 0).map((v, i) => v * wb[i]!);
    expect(night[2]! / night[0]!).toBeLessThan(1.6); expect(windowLight([0.9, 1, 1.1], wb, 1)).toEqual([0.9, 1, 1.1]);
  });

  it('a fixed mood’s sun comes in at the windows of the room you walk into, no higher than it stood; where it shines in already it stays', () => {
    const rooms = roomShapes(layout).list.filter((r) => r.windows.length), into = (r: (typeof rooms)[number], to: THREE.Vector3) => Math.max(...r.windows.map((w) => -w.normal.dot(to)));
    expect(rooms.length).toBeGreaterThan(2);
    for (const r of rooms) for (let turn = 0; turn < 6; turn++) {
      const to = new THREE.Vector3(Math.sin(turn) * 0.75, 0.66, Math.cos(turn) * 0.75).normalize(), y = to.y;
      sunInto(r, to);
      expect(to.length()).toBeCloseTo(1, 6);
      expect(to.y).toBeLessThanOrEqual(y + 1e-9);
      expect(into(r, to)).toBeGreaterThan(0.3);
      // The view out of the window is held back only while the sun is behind the house (home-light.ts SUN_ACROSS).
      expect(sunShare(r, to)).toBeGreaterThan(0.1);
      const again = to.clone();
      sunInto(r, again);
      expect(again.distanceTo(to)).toBeLessThan(1e-9);
    }
    // No window: it stays where it was.
    const still = new THREE.Vector3(0, 0.6, 0.8);
    sunInto({ windows: [] }, still);
    expect(still.toArray()).toEqual([0, 0.6, 0.8]);
    expect(sunShare({ windows: [] }, still)).toBe(0);
  });

  it('in a room with windows on two sides a high sun comes in by the one and skims the wall you see through the other', () => {
    const r = roomShapes(layout).list.find((q) => q.ids.includes('living'))!, to = new THREE.Vector3(0.1, 0.66, -0.75).normalize();
    sunInto(r, to, true);
    expect(sunShare(r, to)).toBeGreaterThan(0.1);
    // The most glass looks one way: what is seen through it faces back at it, and has the sun on it at a slant.
    const most = r.windows.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a)).normal, slant = most.dot(to);
    expect(slant).toBeGreaterThan(0.3); expect(slant).toBeLessThan(0.6);
    const again = to.clone();
    sunInto(r, again, true);
    expect(again.distanceTo(to)).toBeLessThan(1e-9);
  });

  it('between two doorways that lead to different rooms the light changes with no edge', () => {
    const { data } = home.map, share = (c: number) => data[c * 4 + 3]!;
    const steps: number[] = [];
    for (let j = 1; j < CELLS; j++) for (let i = 1; i < CELLS; i++) {
      const c = j * CELLS + i;
      for (const o of [c - 1, c - CELLS]) {
        if (data[c * 4] === data[o * 4] && data[c * 4] !== NOWHERE && share(c) && share(o) && data[c * 4 + 2] !== data[o * 4 + 2]) steps.push(share(c) + share(o));
      }
    }
    // Of 254: only right at two door posts that stand side by side is there a step at all.
    steps.sort((a, b) => b - a);
    expect(steps.length).toBeGreaterThan(20);
    expect(steps[4]).toBeLessThan(60);
  });

  it('every spot near a doorway knows which one lights it, and the shaders know where that is', () => {
    const { data } = home.map, [ax, az, bx, bz] = home.map.box;
    expect(home.doors).toHaveLength(5);
    const at = (x: number, z: number) => data[(Math.floor(((z - az) / (bz - az)) * CELLS) * CELLS + Math.floor(((x - ax) / (bx - ax)) * CELLS)) * 4 + 1]!;
    // The doorway between the living room and the office, from both sides; the far end of the living room has none.
    const nth = home.doors.findIndex((d) => Math.hypot(d.at[0] + 0.1, d.at[1] - 0.8) < 0.01) + 1;
    expect(nth).toBeGreaterThan(0);
    expect([at(-0.1, 0.5), at(-0.1, 1.2), at(-4.8, -3)]).toEqual([nth, nth, 0]);
    roomShapes(layout);
    const [x, z, way, size] = [0, 1, 2, 3].map((i) => lt.ltDoor.value[(nth - 1) * 4 + i]!);
    expect([x, z]).toEqual([expect.closeTo(-0.1, 4), expect.closeTo(0.8, 4)]);
    expect(Math.abs(Math.sin(way!))).toBeLessThan(1e-4);
    expect([Math.floor(size!) / 100, (size! % 1) * 10]).toEqual([0.45, expect.closeTo(2.1, 3)]);
  });

  it('no room is seen darker than the least there is, a lit one stays as it is, and at night what is added is cool', () => {
    const lift = (HomeLight.prototype as unknown as { lift(least: number, day: number): void }).lift;
    put('ltRoomFrom', 1, 1, 1, 0.6, 0); put('ltRoomFrom', 1, 1, 1, 0.6, 1);
    lift.call({ light: { own: [], round: [[0, 0, 0], [2, 2, 2]] }, eye: [1, 1, 1], shut: 0 }, 0.2, 0);
    const [r, g, b, , r2] = lt.ltRoomAmb.value;
    expect(lum([r!, g!, b!])).toBeCloseTo(0.2, 1);
    expect(b).toBeGreaterThan(r!);
    expect(r2).toBeLessThan(2.02);
    // The light that is added has no side it comes from.
    expect(lt.ltRoomFrom.value[3]).toBeCloseTo(0, 5);
    expect(lt.ltRoomFrom.value[7]).toBeGreaterThan(0.59);
  });

  it('another sky ends a still view that is half made, so it cannot put the old sun back', () => {
    const stop = vi.fn(), requestRender = vi.fn(), at = { still: { running: true, stop }, aside: true, mode: { kind: 'preset', time: 'night' }, azimuth: () => 0, toSun: new THREE.Vector3(), sunIn: new THREE.Vector3(), h: { requestRender } };
    HomeLight.prototype.resky.call(at as unknown as HomeLight);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(requestRender).toHaveBeenCalled();
    at.still.running = false;
    HomeLight.prototype.resky.call(at as unknown as HomeLight);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('in a corner room Afternoon’s sun lies on the floor while the house across has its own; everywhere else, and in Live, there is one', () => {
    const rooms = roomShapes(demo as unknown as HomeLayout), living = rooms.list.find((r) => r.ids.includes('living'))!, real = new THREE.Vector3(0.2, 0.5, 0.8).normalize();
    const liveSky = (direction: THREE.Vector3) => ({ sunColor: '#fff3e0', sunIntensity: 3, hemiSky: '#cfe2ff', hemiGround: '#a89a88', hemiIntensity: 1, direction, castShadow: true, shadowSoftness: 0 });
    const sky = (mode: object, sunFor: string | null) => {
      const at = { aside: true, software: false, mode, sunFor, rooms, azimuth: () => 0, toSun: new THREE.Vector3(), sunIn: new THREE.Vector3(), h: {} };
      HomeLight.prototype.resky.call(at as unknown as HomeLight);
      return { ...at, own: lt.ltSunOut.value[3] };
    };
    const day = { kind: 'preset', time: 'afternoon' }, walk = sky(day, 'living');
    expect(walk.own).toBe(1);
    expect(sunShare(living, walk.sunIn)).toBeGreaterThan(1.5 * sunShare(living, walk.toSun));
    expect([...lt.ltSunOut.value].slice(0, 3).map((v, i) => Math.abs(v - walk.toSun.getComponent(i)) < 1e-6)).toEqual([true, true, true]);
    for (const one of [sky(day, null), sky({ kind: 'preset', time: 'night' }, 'living'), sky({ kind: 'live', sky: liveSky(real), morning: false }, 'living')]) {
      expect(one.own).toBe(0);
      expect(one.sunIn.distanceTo(one.toSun)).toBe(0);
    }
    expect(lt.ltSunOut.value[1]).toBeCloseTo(real.y, 6); // Live's is the real sun
  });
});

describe('the sun on the floor (docs/LIVE-SUN.md "The rooms")', () => {
  const window = { at: new THREE.Vector3(0, 1.3, -3), normal: new THREE.Vector3(0, 0, 1), w: 1.5, h: 1.7, deep: 0.12 }, box = [-2, -3, 2, 1] as [number, number, number, number];
  it('falls into the room by the windows it shines at, away from the sun, and stays in the room', () => {
    const [p] = sunPatches({ windows: [window], box }, new THREE.Vector3(0.3, 0.6, -0.74).normalize());
    expect(p!.at[1]).toBeGreaterThan(-3); expect(p!.at[0]).toBeLessThan(0); expect(p!.size).toBeLessThan(1.5 * 1.7);
    expect(sunPatches({ windows: [window], box }, new THREE.Vector3(0, 0.1, -1).normalize())[0]!.at[1]).toBe(1);
  });
  it('is not there from behind the house or under the horizon', () => {
    expect(sunPatches({ windows: [window], box }, new THREE.Vector3(0, 0.6, 0.8))).toEqual([]);
    expect(sunPatches({ windows: [window], box }, new THREE.Vector3(0, -0.2, -0.98))).toEqual([]);
  });
});

describe('a slow device (docs/LIVE-SUN.md "A slow device")', () => {
  it('draws fewest points on the move without a graphics card, and all it may once it rests', () => {
    const area = 1512 * 982, points = (moving: boolean) => softRatio(1, area, moving) ** 2 * area;
    expect(points(true)).toBeCloseTo(SOFT_MOVING, 0);
    expect(points(false)).toBeCloseTo(SOFT_POINTS, 0);
    // A small window has no more points than it asks for.
    expect(softRatio(1, 400 * 300, true)).toBe(1);
  });

  const run = (pace: Pace, ms: () => number, frames: number, from = 1000) => { let t = from; for (let i = 0; i < frames; i++) { pace.frame(t); t += ms(); } return t; };

  it('stays as it is while the picture keeps up', () => {
    const to = vi.fn(), pace = new Pace(to);
    run(pace, () => 16.7, 400);
    expect(to).not.toHaveBeenCalled();
  });

  it('steps down while that helps, and stops at the last step', () => {
    const pace: Pace = new Pace(() => {});
    run(pace, () => 60 * PACE[pace.level]!.points ** 2, 400);
    expect(pace.level).toBeGreaterThan(0);
    expect(60 * PACE[pace.level]!.points ** 2).toBeLessThan(45);
  });

  it('takes a step back that did not help, and then leaves it', () => {
    const to = vi.fn(), pace = new Pace(to);
    run(pace, () => 50, 400);
    expect(to.mock.calls.map(([l]) => l)).toEqual([PACE[1], PACE[0]]);
    expect(pace.level).toBe(0);
  });

  it('stays where it is put, however slowly the pictures come', () => {
    const to = vi.fn(), pace = new Pace(to, PACE.length - 1);
    pace.fix(0);
    run(pace, () => 90, 400);
    expect(to.mock.calls).toEqual([[PACE[0]]]);
    expect(pace.level).toBe(0);
  });

  it('standing still counts for nothing', () => {
    const to = vi.fn(), pace = new Pace(to);
    for (let i = 0; i < 30; i++) { pace.frame(1000 + i * 5000); pace.rest(); }
    expect(to).not.toHaveBeenCalled();
  });

  it('knows a phone by its shorter side, whichever way it is held', () => {
    const on = (width: number, height: number) => { vi.stubGlobal('screen', { width, height }); return smallScreen(); };
    expect(on(402, 874)).toBe(true);
    expect(on(874, 402)).toBe(true);
    expect(on(820, 1180)).toBe(false);
    expect(on(1512, 982)).toBe(false);
    expect(on(0, 0)).toBe(false);
    vi.unstubAllGlobals();
  });

  it('knows a browser without a graphics card', () => {
    expect(softwareDrawn('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)')).toBe(true);
    expect(softwareDrawn('ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)')).toBe(false);
  });

  it('times a drawing only when the name says nothing and the machine is not Apple\'s own', () => {
    let asked = 0;
    const time = (...ms: number[]) => () => { asked++; return ms; };
    expect(drawsWithoutCard('llvmpipe (LLVM 15.0.7, 256 bits)', false, time(1, 1, 1))).toBe(true);
    expect(drawsWithoutCard('NVIDIA GeForce', false, time(900, 900, 900))).toBe(false);
    expect(drawsWithoutCard('Apple GPU', true, time(900, 900, 900))).toBe(false);
    expect(asked).toBe(0);
    for (const name of ['Apple GPU', 'WebKit WebGL', 'Mozilla', '']) expect(drawsWithoutCard(name, false, time(150, 160, 155)), name).toBe(true);
    expect(asked).toBe(4);
  });

  it('counts the best of the runs: a busy moment never makes a graphics card a slow one', () => {
    const slow = (...ms: number[]) => drawsWithoutCard('Apple GPU', false, () => ms);
    expect(slow(400, 6, 380)).toBe(false);
    expect(slow(SLOW_MS, 90, 90)).toBe(false);
    expect(slow(SLOW_MS + 1, 90, 90)).toBe(true);
    expect(slow()).toBe(false); // it could not be drawn: nothing is known
  });
});

describe('a first visit (docs/LIVE-SUN.md "A first visit")', () => {
  const thing = (id: number, name: string) => {
    const m = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    m.name = name;
    (m.material as THREE.Material).userData.id = id;
    return m;
  };
  const set = () => {
    const scene = new THREE.Scene(), a = thing(1, 'a'), b = thing(2, 'b'), a2 = thing(1, 'a2'), hidden = thing(3, 'hidden');
    hidden.visible = false;
    scene.add(a, b, a2, hidden);
    const drawn: string[][] = [];
    const renderer = {
      properties: { get: (m: THREE.Material) => ({ currentProgram: { id: m.userData.id as number } }) },
      render: () => { drawn.push(scene.children.filter((o) => o.visible && o.layers.mask).map((o) => o.name)); },
    } as unknown as THREE.WebGLRenderer;
    return { scene, drawn, warmer: new Warmer(renderer), camera: new THREE.PerspectiveCamera() };
  };

  it('draws one thing for each shader, one at a time, and puts everything back', () => {
    const { scene, drawn, warmer, camera } = set();
    expect(warmer.step(scene, camera, 'screen')).toBe(true);
    expect(warmer.step(scene, camera, 'screen')).toBe(false);
    expect(drawn).toEqual([['a'], ['b']]);
    expect(scene.children.every((o) => o.layers.mask === 1 && o.frustumCulled)).toBe(true);
    warmer.step(scene, camera, 'screen');
    expect(drawn).toHaveLength(2);
  });

  it('another kind of picture, and a graphics card that lost everything, start anew; a quick card takes more at a time', () => {
    const { scene, drawn, warmer, camera } = set();
    warmer.took(5);
    expect(warmer.step(scene, camera, 'screen')).toBe(false);
    expect(drawn).toEqual([['a', 'b']]);
    warmer.step(scene, camera, 'still');
    expect(drawn).toHaveLength(2);
    warmer.lost();
    warmer.step(scene, camera, 'screen');
    expect(drawn).toHaveLength(3);
  });

  it('asks the graphics card for its name once: each question waits until the card is done with all it was sent', () => {
    const card = (name: string) => { let asked = 0; return { gl: { RENDERER: 0x1f01, getParameter: () => { asked++; return name; } } as unknown as WebGL2RenderingContext, asked: () => asked }; };
    const real = card('ANGLE (A graphics card)'), none = card('Google SwiftShader');
    for (let i = 0; i < 5; i++) { expect(noCard(real.gl)).toBe(false); expect(noCard(none.gl)).toBe(true); }
    expect([real.asked(), none.asked()]).toEqual([1, 1]);
  });
});

describe('joining the light (docs/LIVE-SUN.md "Joining the light")', () => {
  it('a material outside leaves the home’s lamps out, and is cut only when it says so', () => {
    const wall = registerMaterial(new THREE.MeshStandardMaterial(), { cut: true }), street = registerMaterial(new THREE.MeshStandardMaterial());
    const inside = registerMaterial(new THREE.MeshStandardMaterial(), { outside: false });
    expect(wall.defines).toHaveProperty('LT_OUTSIDE');
    expect(wall.clippingPlanes).toEqual([cutPlane]);
    expect(street.defines).toHaveProperty('LT_OUTSIDE');
    expect(street.clippingPlanes ?? []).toEqual([]);
    expect(inside.defines).not.toHaveProperty('LT_OUTSIDE');
  });

  it('a shader of one’s own gets the outside’s exposure', () => {
    const m = registerMaterial(new THREE.ShaderMaterial({ fragmentShader: 'void main() {\n#include <tonemapping_fragment>\n}' }));
    expect(m.uniforms.ltOut).toBe(lt.ltOut);
    expect(m.fragmentShader).toContain('uniform vec4 ltOut;');
  });

  it('joining an outside material a second time adds nothing: the define is an empty string, which counts as false', () => {
    const m = registerMaterial(new THREE.ShaderMaterial({ fragmentShader: 'void main() {\n#include <tonemapping_fragment>\n}' }));
    const once = m.fragmentShader;
    registerMaterial(m);
    expect(m.fragmentShader).toBe(once);
    expect(m.fragmentShader.match(/uniform vec4 ltOut;/g)).toHaveLength(1);
  });

  it('a finished picture says so, and gets the numbers for its way back through the still view’s curve', () => {
    const photo = registerMaterial(new THREE.ShaderMaterial({ toneMapped: false }), { outside: false, finished: true });
    const line = registerMaterial(new THREE.LineBasicMaterial({ toneMapped: false }), { outside: false, finished: true });
    expect(photo.defines).toHaveProperty('LT_FINISHED');
    expect(photo.uniforms.ltBack).toBe(lt.ltBack);
    expect(line.defines).toHaveProperty('LT_FINISHED');
    // The still view asks this, and leaves such a picture's hue alone. The define is '', so it must not be asked as true or false.
    expect([photo, line].map(isFinished)).toEqual([true, true]);
    expect(isFinished(registerMaterial(new THREE.MeshStandardMaterial()))).toBe(false);
    expect(isFinished(undefined)).toBe(false);
    // While the view moves it is drawn as it is.
    expect(lt.ltBack.value.every((v) => v === 0)).toBe(true);
  });

  it('that way back is the curve’s own, the other way round', () => {
    installLight();
    const chunks = THREE.ShaderChunk as unknown as Record<string, string>, on = chunks.tonemapping_pars_fragment!, back = chunks.colorspace_pars_fragment!;
    const matrix = (text: string, name: string) => {
      const body = new RegExp(`mat3 ${name} = mat3\\(([\\s\\S]*?)\\);`).exec(text)![1]!;
      return new THREE.Matrix3().fromArray(body.replace(/vec3/g, '').replace(/- /g, '-').match(/-?\d+\.\d+/g)!.map(Number));
    };
    const nothing = new THREE.Matrix3().toArray();
    const undoes = (a: THREE.Matrix3, b: THREE.Matrix3) => a.clone().multiply(b).toArray().forEach((v, i) => expect(v).toBeCloseTo(nothing[i]!, 3));
    undoes(matrix(back, 'toWide'), matrix(on, 'LINEAR_REC2020_TO_LINEAR_SRGB'));
    undoes(matrix(back, 'outset'), matrix(on, 'AgXOutsetMatrix'));
    undoes(matrix(back, 'inset'), matrix(on, 'AgXInsetMatrix').multiply(matrix(on, 'LINEAR_SRGB_TO_LINEAR_REC2020')));
    // The same bend, the same range of light, and the same two last touches.
    const bend = (text: string) => /15\.5 \* x4 \* x2[^;]*/.exec(text.replace(/\s+/g, ' '))![0].match(/\d+\.\d+/g);
    expect(bend(back)).toEqual(bend(on));
    const range = Number(/AgxMaxEv = ([\d.]+)/.exec(on)![1]) + Number(/AgxMinEv = - ([\d.]+)/.exec(on)![1]);
    expect(Number(/\* ([\d.]+) - 12\.47393/.exec(back)![1])).toBeCloseTo(range, 4);
    expect(on).toContain('AgxMinEv = - 12.47393');
    expect(on).toContain('vec3( 1.35 )');
    expect(back).toContain('vec3( 1.0 / 1.35 )');
    expect(on).toContain('ltL + 1.3 * ( color - ltL )');
    expect(back).toContain('l + ( c - l ) / 1.3');
  });

  it('tells of the sky at once and when it changes, until it is stopped', () => {
    const seen = vi.fn(), stop = onSky(seen);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(seen).toHaveBeenLastCalledWith(skyState());
    skyChanged();
    expect(seen).toHaveBeenCalledTimes(2);
    stop();
    skyChanged();
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it('street lamps said before there is an engine wait for it; a frame is asked of the newest engine', () => {
    const lamps = [[1, 7, 2]] as const, a = { requestRender: vi.fn(), streetLamps: vi.fn() }, b = { requestRender: vi.fn(), streetLamps: vi.fn() };
    setStreetLamps(lamps);
    requestRender();
    const leaveA = joinEngine(a), leaveB = joinEngine(b);
    expect(a.streetLamps).toHaveBeenLastCalledWith(lamps);
    requestRender();
    expect(b.requestRender).toHaveBeenCalledTimes(1);
    expect(a.requestRender).not.toHaveBeenCalled();
    setStreetLamps(null);
    expect(a.streetLamps).toHaveBeenLastCalledWith(null);
    expect(b.streetLamps).toHaveBeenLastCalledWith(null);
    leaveB();
    requestRender();
    expect(a.requestRender).toHaveBeenCalledTimes(1);
    leaveA();
  });
});

describe('the still view beside an open panel', () => {
  it('keeps the home moved aside and as small as it was, however many points its picture has', () => {
    expect(nudged(null, 200, 100, 0.25, -0.25)).toEqual([200, 100, 0.25, -0.25, 200, 100]);
    const c = new THREE.PerspectiveCamera(40, 2, 0.1, 100), p = new THREE.Vector3(1, 0.5, -10), at = () => p.clone().project(c).toArray();
    c.setViewOffset(1000, 500, 120, -30, 1250, 625); // aside, at 0.8 of its size
    const was = at();
    c.setViewOffset(...nudged(c.view!, 2000, 1000, 0, 0));
    at().forEach((v, i) => expect(v).toBeCloseTo(was[i]!, 5));
  });
});

describe('smooth edges in the still view', () => {
  it('its pictures lie evenly over a point across and down, also when only every second to eighth has the sun or a lamp in it', () => {
    for (let every = 1; every <= 8; every++) for (const k of [0, 1] as const) {
      const at = Array.from({ length: Math.floor(128 / every) }, (_, i) => jitter(i * every)[k]).sort((a, b) => a - b), n = at.length;
      const gaps = at.map((v, i) => (i ? v - at[i - 1]! : v + 1 - at[n - 1]!));
      expect(Math.max(...gaps) * n, `every ${every}, ${k ? 'down' : 'across'}`).toBeLessThan(3.5);
    }
  });
});
