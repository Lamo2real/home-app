/**
 * Nothing of the street shows in your home (docs/STREET.md "Nothing of it in your home"): what would stand in your
 * rooms is not put there, and every material leaves out what would be drawn there. Made-up streets and maps only.
 */
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStreet, type StreetSky } from '../src/engine/street';
import { demoStreet } from '../src/engine/street/demo';
import { driving } from '../src/engine/street/traffic';
import { streetGlow } from '../src/engine/light/street-glow';
import { KeepOut, type HomeSpace } from '../src/engine/street/keep';
import { buildingHeights, fromEnu, planToEnu, pointInRing, SLAB_M, type P2 } from '../src/lib/building';
import { streetFromMap } from '../src/lib/street-osm';
import { readStreet, type StreetSpec } from '../src/lib/street-spec';
import { DEMO_BUILDING, demoHomeLayout } from '../src/providers/demo';
import { serveShipped } from './street-files';

const SKY: StreetSky = { direction: { x: 0.3, y: 0.8, z: 0.5 }, sunColor: '#fff3e2', sunIntensity: 2.8, hemiSky: '#dde6ec', hemiGround: '#5c4b3c', hemiIntensity: 1.1, lampGain: 0.55, exposure: 0.95 };
beforeEach(() => { serveShipped(); vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const ROOMS = demoHomeLayout().rooms.map((r) => r.polygon as P2[]);
const FOOT: P2[] = [[-5.3, -3.9], [5.3, -3.9], [5.3, 3.9], [-5.3, 3.9]];
/** Plan metres as east and north of the pin, with the plan turned right round. */
const en = (x: number, y: number): P2 => planToEnu([x, y], 180, [0, 0]);
/** The home on the ground floor. */
const BUILDING = { footprint: FOOT, origin: [0, 0] as P2, levels: 4, floor: 0, levelHeight: 3, roof: 'flat' as const };
const HOME: HomeSpace = { rooms: ROOMS, footprint: FOOT, holes: [], top: buildingHeights(BUILDING).top };
const inRooms = (x: number, z: number) => ROOMS.some((r) => pointInRing([x, z], r));

/** A street as wrong as can be: something of every kind stands in the rooms. */
function worst(): StreetSpec {
  const s = readStreet(demoStreet()).spec;
  return {
    ...s, ground: [], home: { outline: FOOT.map((p) => en(...p)), holes: [], top: 14, yard: [] },
    cars: [{ at: en(1.8, -2.2), angle: 90, kind: 'suv', color: '#e6e7e8' }, ...s.cars],
    trees: [{ at: en(-3, -1.5), height: 14, crown: 4, kind: 'lime' }, { at: en(3, 2), height: 1.5, crown: 1, kind: 'bush' }, { at: en(-4, 2), height: 9, crown: 2, kind: 'pine' }, ...s.trees],
    lamps: [{ at: en(2.5, 1), height: 5.6, kind: 'post', angle: 0 }, { at: en(-1, -2), height: 8, kind: 'wire', angle: 0 }, { at: en(0, 2), height: 4, kind: 'park', angle: 0 }, ...s.lamps],
    things: [...(['walker', 'person', 'cafe', 'sign', 'signal', 'bench', 'bike', 'hedge', 'shelter', 'table', 'bin'] as const).map((kind, i) => ({ at: en(-4.5 + i * 0.85, i % 2 ? -0.5 : 0.3), angle: i * 40, kind })),
      ...(['litter', 'container', 'wheelie', 'reader', 'planter', 'flowers', 'sandpit', 'swing', 'pergola'] as const).map((kind, i) => ({ at: en(-4.2 + i, i % 2 ? 1.6 : -1.8), angle: i * 40, kind })), ...s.things],
  };
}

/** The same from the public map: a street drawn along your wall, a tree, a bench, a bin and a lamp in your rooms. */
function mapped(): StreetSpec {
  const site = { lat: 46.5, lon: 8.25 }, at = (x: number, y: number) => fromEnu(en(x, y), site);
  let id = 100;
  const way = (points: P2[], tags: object) => ({ type: 'way', id: id++, tags, geometry: points.map((p) => at(...p)) });
  const node = (x: number, y: number, tags: object) => ({ type: 'node', id: id++, tags, ...at(x, y) });
  const body = { elements: [
    way([[5, -3], [13, -3], [13, 4], [5, 4], [5, -3]], { building: 'apartments', 'building:levels': '4' }),
    way([[-60, -5.2], [60, -5.2]], { highway: 'residential' }),
    node(1.8, -2.2, { natural: 'tree', height: '12' }), node(-3, 0, { amenity: 'bench' }), node(-1, 2, { amenity: 'waste_basket' }), node(2, 1, { highway: 'street_lamp' }),
  ] };
  return readStreet(streetFromMap(body, site, { outline: FOOT.map((p) => en(...p)), holes: [], top: 13 })).spec;
}

/** The street as engine/street/in-home.ts places it, looked at from over the home. */
function stand(spec: StreetSpec, keep: KeepOut) {
  const s = createStreet({ spec, sky: SKY, quality: 'high', keep });
  s.group.position.set(0, -SLAB_M, 0);
  s.group.rotation.y = -Math.PI;
  return s;
}
function look(s: ReturnType<typeof stand>) {
  const cam = new THREE.PerspectiveCamera(60, 1.6, 0.1, 2600);
  cam.position.set(0, 14, 9); cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
  s.group.updateMatrixWorld(true);
  s.group.traverse((o) => { if (o instanceof THREE.LOD) o.update(cam); });
}
/** What is drawn whole and stands in a room. */
function inside(s: ReturnType<typeof stand>): string[] {
  const out: string[] = [], m = new THREE.Matrix4(), p = new THREE.Vector3();
  s.group.traverse((o) => {
    const mesh = o as THREE.InstancedMesh;
    if (mesh.isInstancedMesh) for (let i = 0; i < mesh.count; i++) { mesh.getMatrixAt(i, m); p.setFromMatrixPosition(m).applyMatrix4(mesh.matrixWorld); if (inRooms(p.x, p.z)) out.push(mesh.name); }
  });
  return out;
}

describe('your home', () => {
  it('is your rooms with their walls and your building, without its yards, from the floor up', () => {
    const k = new KeepOut();
    expect(k.hits(0, 0, 1, 2)).toBe(false);
    k.set({ rooms: ROOMS, footprint: DEMO_BUILDING.footprint as P2[], holes: DEMO_BUILDING.holes as P2[][], top: 18 });
    expect(k.hits(1.8, -2.2, 0.1, 1.5)).toBe(true); // the dining room
    expect(k.hits(1.8, -2.2, 0.1, -0.3)).toBe(false); // under the floor
    expect(k.hits(0, -8, 0.5, 1.5)).toBe(false); // the yard
    expect(k.hits(0, 8, 0.5, 1.5)).toBe(false); // the street
    k.set({ rooms: ROOMS, footprint: [], holes: [], top: 18 });
    expect(k.hits(5.33, 0, 0.05, 1)).toBe(true); // the wall round a room
    expect(k.hits(6, 0, 0.3, 1)).toBe(false);
    expect(k.hits(6, 0, 1, 1)).toBe(true); // wide enough to reach in
    // With the home open nothing is over your rooms; looked at whole, a crown may hang over the roof.
    expect(k.uniforms.stKeepY.value.y).toBeGreaterThan(1000);
    k.open(true); expect(k.uniforms.stKeepY.value.y).toBe(18);
    k.open(false); expect(k.uniforms.stKeepY.value.y).toBeGreaterThan(1000);
    k.set(null); expect(k.hits(0, 0, 1, 2)).toBe(false);
    k.dispose();
  });

  for (const [name, spec] of [['a made-up street with something of every kind in your rooms', worst], ['a street from the public map', mapped]] as const) {
    it(`has no car, person, tree or lamp of ${name}`, () => {
      const made = spec(), keep = new KeepOut(), s = stand(made, keep);
      look(s);
      expect(inside(s).length, 'the street alone does stand in them').toBeGreaterThan(0);
      keep.set(HOME); look(s);
      expect(inside(s)).toEqual([]);
      // Higher up the same things stand under your floor, where they belong.
      s.group.position.y = buildingHeights({ ...BUILDING, floor: 3 }).ground - 6; keep.set(HOME); look(s);
      expect(inside(s).some((n) => n.startsWith('street-car'))).toBe(true);
      s.dispose(); keep.dispose();
    }, 60_000);
  }

  it('takes with it what goes with a thing: its shadow and its glow', () => {
    const made: StreetSpec = {
      ...readStreet(demoStreet()).spec, ground: [], streets: [], houses: [], cars: [], things: [],
      // A lime with its trunk in a room, and a post outside the wall on a pole that stands inside it.
      trees: [{ at: en(2, 2), height: 14, crown: 4, kind: 'lime' }],
      lamps: [{ at: en(0, 4.6), height: 5.6, kind: 'post', angle: 0 }, { at: en(-2, 1), height: 4, kind: 'park', angle: 0 }],
    };
    const keep = new KeepOut(), s = stand(made, keep);
    /** How many of each are drawn: the thing itself, or what goes with it. */
    const drawn = (name: string) => {
      let n = 0;
      s.group.traverse((o) => {
        const m = o as THREE.InstancedMesh;
        if (!o.name.startsWith(name)) return;
        const on = m.geometry.getAttribute('on');
        n += on ? Array.from(on.array).filter((v) => v > 0.5).length : m.isInstancedMesh ? m.count : 1;
      });
      return n;
    };
    const all = ['street-lime', 'street-post', 'street-park', 'street-tree-shade', 'street-lamp-glow', 'street-under', 'street-cast'];
    look(s);
    for (const n of all) expect(drawn(n), n).toBeGreaterThan(0);
    keep.set(HOME); look(s);
    for (const n of all) expect(drawn(n), n).toBe(0);
    // Higher up they stand under your floor, all of them again.
    s.group.position.y = buildingHeights({ ...BUILDING, floor: 5 }).ground; keep.set(HOME); look(s);
    for (const n of ['street-tree-shade', 'street-lamp-glow']) expect(drawn(n), n).toBeGreaterThan(0);
    s.dispose(); keep.dispose();
  }, 60_000);

  it('takes the light of what is left out too: a lamp’s pool and a driving car’s headlights', () => {
    const demo = readStreet(demoStreet()).spec, road = demo.streets.find((o) => o.paving === 'asphalt' && o.width >= 8)!;
    const bare: StreetSpec = { ...demo, ground: [], houses: [], home: null, cars: [], trees: [], things: [], crossings: [], streets: [], lamps: [] };
    // A road past the home, a lamp in a room, and another far from everything.
    const lamps: StreetSpec['lamps'] = [{ at: en(0, 0), height: 5.6, kind: 'post', angle: 0 }, { at: en(60, 40), height: 8, kind: 'post', angle: 0 }];
    const made: StreetSpec = { ...bare, streets: [{ ...road, line: [[-120, 20], [120, 20]] }], lamps };
    const cars = driving(made);
    expect(cars.length).toBeGreaterThan(1);
    // Your home: a room round the lamp, and one round the first car on its way.
    const room = ([x, y]: P2): P2[] => [[x - 3, y - 3], [x + 3, y - 3], [x + 3, y + 3], [x - 3, y + 3]];
    const home: HomeSpace = { rooms: [room(en(...lamps[0]!.at)), room(en(...cars[0]!.at))], footprint: [], holes: [], top: 12 };
    /** The street's light on the ground: the map every surface reads, and what the lit road sends up the walls. */
    const maps = (t: ReturnType<typeof stand>) => {
      let still: THREE.DataTexture | undefined;
      t.group.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | undefined;
        if (still || !(m instanceof THREE.MeshStandardMaterial)) return;
        const shader = { uniforms: {} as Record<string, { value: THREE.DataTexture }>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
        m.onBeforeCompile(shader as never, null as never);
        still = shader.uniforms.stStill!.value;
      });
      const glow = streetGlow.stGlowMap.value!;
      return () => ({ still: Uint8Array.from(still!.image.data as Uint8Array), glow: Uint8Array.from(glow.image.data as Uint8Array) });
    };
    const lit = (l: { still: Uint8Array }) => l.still.filter((v, i) => i % 4 === 1 && v > 0).length;
    const keep = new KeepOut(), s = stand(made, keep), light = maps(s);
    look(s);
    const whole = light();
    keep.set(home); look(s);
    const kept = light();
    expect(lit(kept)).toBeLessThan(lit(whole));
    // Exactly the light of what still stands: the far lamp, and the other cars' headlights.
    const rest: StreetSpec = { ...made, lamps: [lamps[1]!] };
    driving(rest).shift(); // the street remembers its cars by its data, so this one has one car fewer
    const none = new KeepOut(), t = stand(rest, none), other = maps(t)();
    const differ = (a: Uint8Array, b: Uint8Array) => a.reduce((n, v, i) => n + (Math.abs(v - b[i]!) > 1 ? 1 : 0), 0);
    expect(differ(kept.still, other.still)).toBe(0);
    expect(differ(kept.glow, other.glow)).toBe(0);
    // Another home, or none: the light is there again.
    keep.set(null); look(s);
    expect(differ(light().still, whole.still)).toBe(0);
    expect(differ(light().glow, whole.glow)).toBe(0);
    s.dispose(); t.dispose(); keep.dispose(); none.dispose();
  }, 60_000);

  it('knows how long a bench or a hedge is: none runs into your wall', () => {
    // Its middle stands 0.8 m out from the room, and it reaches 1.15 m or 1.2 m towards it.
    const made: StreetSpec = {
      ...readStreet(demoStreet()).spec, ground: [], streets: [], houses: [], cars: [], trees: [], lamps: [],
      things: [{ at: en(0, 4.7), angle: 90, kind: 'bench' }, { at: en(2, -4.7), angle: 90, kind: 'hedge' }, { at: en(0, 8), angle: 90, kind: 'bench' }],
    };
    const keep = new KeepOut(), s = stand(made, keep), m = new THREE.Matrix4(), p = new THREE.Vector3();
    const places = () => {
      const out: string[] = [];
      s.group.traverse((o) => {
        const mesh = o as THREE.InstancedMesh;
        if (mesh.isInstancedMesh && /bench|hedge/.test(mesh.name)) for (let i = 0; i < mesh.count; i++) { mesh.getMatrixAt(i, m); p.setFromMatrixPosition(m).applyMatrix4(mesh.matrixWorld); out.push(`${mesh.name.split('-')[1]} ${p.z.toFixed(1)}`); }
      });
      return out.sort();
    };
    look(s);
    expect(places()).toEqual(['bench 4.7', 'bench 8.0', 'hedge -4.7']);
    keep.set(HOME); look(s);
    expect(places()).toEqual(['bench 8.0']);
    s.dispose(); keep.dispose();
  }, 60_000);

  it('asks for every piece of a row: one that runs into your home stops at the wall', () => {
    // Recycling containers from the yard toward your rooms, one every 1.26 m along the plan's y.
    const [x0, y0] = en(0, 9), [x1, y1] = en(0, 8);
    const made: StreetSpec = {
      ...readStreet(demoStreet()).spec, ground: [], streets: [], houses: [], cars: [], trees: [], lamps: [],
      things: [{ at: [x0, y0], angle: ((Math.atan2(-(y1 - y0), x1 - x0) * 180) / Math.PI + 360) % 360, kind: 'container', row: 8 }],
    };
    const keep = new KeepOut(), s = stand(made, keep), m = new THREE.Matrix4(), p = new THREE.Vector3();
    const places = () => {
      const out: number[] = [];
      s.group.traverse((o) => {
        const mesh = o as THREE.InstancedMesh;
        if (mesh.isInstancedMesh && mesh.name.startsWith('street-container')) for (let i = 0; i < mesh.count; i++) { mesh.getMatrixAt(i, m); p.setFromMatrixPosition(m).applyMatrix4(mesh.matrixWorld); out.push(Number(p.z.toFixed(2))); }
      });
      return out.sort((a, b) => b - a);
    };
    look(s);
    expect(places()).toEqual([9, 7.74, 6.48, 5.22, 3.96, 2.7, 1.44, 0.18]);
    keep.set(HOME); look(s);
    // Your wall is at 3.9 m and the container reaches 0.6 m round its middle.
    expect(places()).toEqual([9, 7.74, 6.48, 5.22]);
    s.dispose(); keep.dispose();
  }, 60_000);

  it('is left out by everything the street draws: ground, houses, crowns, shadows, wires and glows', () => {
    const keep = new KeepOut(), s = stand(worst(), keep), seen: string[] = [];
    s.group.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (!m || o === s.dome) return;
      seen.push(o.name);
      if (m instanceof THREE.ShaderMaterial) {
        expect(m.fragmentShader, o.name).toContain('if (stInHome(vKeep)) discard;');
        expect(m.vertexShader, o.name).toContain('vKeep = (modelMatrix');
        expect(m.uniforms.stKeep, o.name).toBe(keep.uniforms.stKeep);
      } else {
        const shader = { uniforms: {} as Record<string, unknown>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
        m.onBeforeCompile(shader as never, null as never);
        expect(shader.fragmentShader, o.name).toContain('if (stInHome(vStW)) discard;');
        expect(shader.uniforms.stKeep, o.name).toBe(keep.uniforms.stKeep);
      }
    });
    for (const n of ['street-under', 'street-wires']) expect(seen).toContain(n);
    expect(seen.length).toBeGreaterThan(30);
    s.dispose(); keep.dispose();
  }, 60_000);
});
