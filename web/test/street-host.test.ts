/** The street in the home's own scene (docs/STREET.md "In the app"): when it is made, when it is thrown away, who gets none. */
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Street, StreetOptions, StreetSky } from '../src/engine/street';
import { lt } from '../src/engine/light/shared';
import { drawsStreet, softwareDrawn } from '../src/engine/light/no-card';
import { STREET_KEY, StreetHost } from '../src/engine/street/in-home';
import { readStreet } from '../src/lib/street-spec';
import { memoryStorage } from './fake-provider';

type Made = Street & { o: StreetOptions; gone: boolean; skies: object[]; shown: unknown[]; cleared: unknown[][] };
const made: Made[] = [];
let fails = false, gate: Promise<void> | null = null;
vi.mock('../src/engine/street/index', () => ({
  createStreetSlowly: async (o: StreetOptions, rest: () => Promise<boolean>) => {
    if (gate) await gate;
    if (!(await rest())) return null;
    if (fails) throw new Error('no');
    const s = { o, group: new THREE.Group(), dome: new THREE.Mesh(), gone: false, skies: [o.sky], shown: [], cleared: [], walked: { cars: o.spec.cars, things: o.spec.things }, reach: 1700, triangles: () => 5, load: async () => {}, setQuality() {} } as unknown as Made;
    s.setSky = (k) => { s.skies.push(k); }; s.setPhotos = (p) => { s.shown.push(p); }; s.clearView = (...a: unknown[]) => { s.cleared.push(a.slice(0, 2)); }; s.dispose = () => { s.gone = true; };
    made.push(s);
    return s;
  },
}));

const card = (name: string) => ({ getContext: () => ({ RENDERER: 1, getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 2 }), getParameter: (k: number) => (k === 2 ? name : 'WebKit WebGL') }) }) as never;
const SKY = { direction: new THREE.Vector3(0, 1, 0), sunColor: '#ffffff', sunIntensity: 3, hemiSky: '#ffffff', hemiGround: '#777777', hemiIntensity: 1, lampGain: 0.6, exposure: 1 } as StreetSky;
const town = (credits: string[] = [], more: object = {}) => readStreet({ v: 1, credits, ...more }).spec, SPOT = { origin: [3, 4] as [number, number], northDeg: 90, ground: -6 };
const wake = vi.fn(), changed = vi.fn(), compile = vi.fn(async () => {});
const host = (renderer = card('Apple GPU'), quality: 'high' | 'low' = 'high') => new StreetHost({ quality, renderer, wake, changed, compile });
const ready = (h: StreetHost, spec = town()) => { h.setSky(SKY); h.place(SPOT); h.set(spec); h.show(true); return h; };
const done = (h: StreetHost) => vi.waitFor(() => expect(h.stats.making).toBe(false));

beforeEach(() => { made.length = 0; fails = false; gate = null; vi.stubGlobal('localStorage', memoryStorage()); vi.clearAllMocks(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the street in the home’s scene', () => {
  it('is not made before it would be seen, and then once', async () => {
    const h = host(); h.setSky(SKY); h.place(SPOT); h.set(town());
    h.show(false); await new Promise((r) => setTimeout(r, 40));
    expect(made).toHaveLength(0); expect(h.stats.making).toBe(false);
    h.show(true); h.show(true); expect(h.stats.making).toBe(true); await done(h);
    expect(made).toHaveLength(1); expect(h.stats).toMatchObject({ on: true, shown: true, triangles: 5 }); expect(compile).toHaveBeenCalledTimes(1); expect(changed).toHaveBeenCalledTimes(1);
    h.show(false); expect(h.stats.shown).toBe(false); h.show(true); expect(made).toHaveLength(1);
  });
  it('stands on the building’s ground and is turned to the plan’s north', async () => {
    const h = ready(host()); await done(h);
    const g = made[0]!.group; expect(g.position.toArray()).toEqual([3, -6, 4]);
    // North lies at the plan's right when it is 90 degrees round from up.
    const north = new THREE.Vector3(0, 0, -1).applyEuler(g.rotation); expect(north.x).toBeCloseTo(1); expect(north.z).toBeCloseTo(0);
  });
  it('is thrown away when another comes, also while it is still being made', async () => {
    let open = () => {}; gate = new Promise((r) => { open = r; });
    const h = ready(host(), town(['one'])); await new Promise((r) => setTimeout(r, 30));
    gate = null; h.set(town(['two'])); await done(h); open(); await new Promise((r) => setTimeout(r, 40));
    expect(made.map((m) => m.o.spec.credits[0])).toEqual(['two']); expect(h.root.children).toEqual([made[0]!.group]);
    h.set(null); expect(made[0]!.gone).toBe(true); expect(h.on).toBe(false);
  });
  it('that cannot be made is told once and not tried again on every picture; the next one is', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); fails = true;
    const h = ready(host()); await done(h);
    for (let i = 0; i < 5; i++) h.show(true);
    await new Promise((r) => setTimeout(r, 40));
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual(['Lumen: the street around the home could not be made']); expect(h.on).toBe(false);
    fails = false; h.set(town(['two'])); await done(h); expect(h.on).toBe(true);
  });
  it('goes with the home: nothing comes after it has closed', async () => {
    const h = ready(host()); h.dispose(); await new Promise((r) => setTimeout(r, 60)); expect(made).toHaveLength(0);
  });
  it('takes the sun only while it shines, and the weather with it', async () => {
    const h = ready(host()); await done(h);
    h.setWeather({ ground: 'snow', season: 'winter' }); expect(made[0]!.skies.at(-1)).toMatchObject({ ground: 'snow', season: 'winter', sunIntensity: 3 });
    const n = wake.mock.calls.length; h.setWeather({ ground: 'snow', season: 'winter' }); expect(wake.mock.calls.length).toBe(n);
    h.setSky({ ...SKY, sunIntensity: 0 }); expect(made[0]!.skies.at(-1)).toMatchObject({ sunIntensity: 0, ground: 'snow' });
    expect(made[0]!.dome.visible).toBe(false); // the home's own sky stands behind it
  });
  it('says what there is to walk among only while it stands and is shown', async () => {
    const h = host(); expect(h.walkable()).toBeNull();
    ready(h, town([], { cars: [{ at: [9, 9], angle: 0, kind: 'van' }], things: [{ at: [8, 8], kind: 'bin' }] }));
    expect(h.walkable()).toBeNull(); // still being made
    await done(h);
    const w = h.walkable()!;
    expect(w.cars).toBe(made[0]!.o.spec.cars); expect(w.things).toBe(made[0]!.o.spec.things); expect(w.spec).toBe(made[0]!.o.spec);
    expect(w.spot).toBe(SPOT); expect(w.small).toBe(false); expect(w.hidden(0, 0, 1, 1)).toBe(false);
    // What stands in your room is left out, so it is not solid either.
    h.place(SPOT, [[[-3, -3], [3, -3], [3, 3], [-3, 3]]], { footprint: [], holes: [], top: 12 });
    expect(h.walkable()!.hidden(0, 0, 0.3, 1)).toBe(true);
    h.show(false); expect(h.walkable()).toBeNull();
    h.show(true); h.place(null); expect(h.walkable()).toBeNull();
    const low = ready(host(card('Apple GPU'), 'low')); await done(low); expect(low.walkable()!.small).toBe(true);
  });
  it('brings the houses back at once when asked to, and over time when not', async () => {
    const h = ready(host()); await done(h);
    h.clearView(true); h.clearView(false); h.clearView(true); h.clearView(false, true);
    expect(made[0]!.cleared.slice(-4)).toEqual([[true, false], [false, false], [true, false], [false, true]]);
  });
  it('names no lamp head that is left out of your home', () => {
    const h = host(), lamp = (e: number, n: number, kind: 'park' | 'post') => ({ at: [e, n], height: 4, kind, angle: 0 });
    // The plan's north is its own; the home's zero is the street's. One lamp in the room, one post whose pole alone is in it, one outside.
    h.place({ origin: [0, 0], northDeg: 0, ground: -0.2 }, [[[-3, -3], [3, -3], [3, 3], [-3, 3]]], { footprint: [], holes: [], top: 12 });
    h.set(town([], { lamps: [lamp(1, 1, 'park'), lamp(0, 3.8, 'post'), lamp(20, 0, 'park')] }));
    expect(h.lampHeads()!.map((p) => p[0])).toEqual([20]);
    // Three floors up the same lamps stand under your floor.
    h.place({ origin: [0, 0], northDeg: 0, ground: -9 }, [[[-3, -3], [3, -3], [3, 3], [-3, 3]]], { footprint: [], holes: [], top: 12 });
    expect(h.lampHeads()).toHaveLength(3);
    h.dispose();
  });
  it('is lent to a photograph with the building before it and the sky of the home, and all are back right after', async () => {
    const h = ready(host()), home = new THREE.Scene(), house = new THREE.Group(), sky = new THREE.Mesh(), kept = [...lt.ltHome.value];
    home.add(h.root, house, sky); await done(h); h.show(false);
    const see = (night: boolean, alone = false) => { let got: unknown; const there = h.lend(night, (scene, lift) => { got = { street: h.root.parent === scene, house: house.parent === scene, sky: sky.parent === scene, dome: made[0]!.dome.visible, inside: lt.ltHome.value[3], lift: lift > 0 }; }, { house, sky, alone }); return { there, ...(got as object) }; };
    expect(see(false)).toEqual({ there: true, street: true, house: true, sky: true, dome: false, inside: 1, lift: true });
    // At night the sky on screen may be another hour's: the street brings its own. A phone's picture has the building alone.
    expect(see(true)).toMatchObject({ street: true, sky: false, dome: true });
    expect(see(true, true)).toMatchObject({ there: true, street: false, house: true, sky: false });
    expect(new Set([h.root.parent, house.parent, sky.parent])).toEqual(new Set([home]));
    expect(h.root.visible).toBe(false); expect(made[0]!.dome.visible).toBe(false); expect([...lt.ltHome.value]).toEqual(kept);
    h.set(null); expect(h.lend(false, () => {})).toBe(false);
  });
  it('shows the photo from above only when it brings none of its own, and never the drawn ground as one', async () => {
    const photo = { image: {} } as never, drawn = { image: {}, roof: false } as never;
    const h = host(); h.setPhotos([photo, drawn]); ready(h); await done(h); expect(made[0]!.shown).toEqual([[photo]]);
    h.set(town([], { photos: [{ url: '/a.jpg', west: 0, east: 50, south: 0, north: 50 }] })); await done(h); expect(made[1]!.shown).toEqual([]);
    h.setPhotos([photo]); expect(made[1]!.shown).toEqual([]);
  });
});

describe('who gets a street', () => {
  it('knows a browser that draws without a graphics card', () => {
    for (const n of ['Google SwiftShader', 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0)))', 'llvmpipe (LLVM 15)', 'Microsoft Basic Render Driver']) expect(softwareDrawn(n), n).toBe(true);
    for (const n of ['Apple GPU', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M4)', 'Mali-G78', 'NVIDIA GeForce', '']) expect(softwareDrawn(n), n).toBe(false);
  });
  it('without a graphics card there is none, unless this device asks for it; "off" turns it off anywhere', async () => {
    const slow = ready(host(card('Google SwiftShader'))); await new Promise((r) => setTimeout(r, 40)); expect(slow.stats).toMatchObject({ able: false, on: false }); expect(made).toHaveLength(0);
    localStorage.setItem(STREET_KEY, 'on'); const asked = ready(host(card('Google SwiftShader'))); await done(asked); expect(asked.stats).toMatchObject({ able: true, on: true });
    localStorage.setItem(STREET_KEY, 'off'); expect(host().stats.able).toBe(false);
  });
  it('Settings knows it too, without the 3D home: no button for a street nobody would see', () => {
    // jsdom draws nothing: a device like that has no street.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); expect(drawsStreet()).toBe(false);
    localStorage.setItem(STREET_KEY, 'on'); expect(drawsStreet()).toBe(true);
    localStorage.setItem(STREET_KEY, 'off'); expect(drawsStreet()).toBe(false);
  });
  it('phones get the small set', async () => {
    const wide = ready(host()); await done(wide); expect(made[0]!.o.quality).toBe('high');
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('767') })); const phone = ready(host()); await done(phone); expect(made[1]!.o.quality).toBe('low');
  });
  it('stands in with a renderer that knows nothing about itself', () => { expect(host({} as never).stats.able).toBe(true); });
});
