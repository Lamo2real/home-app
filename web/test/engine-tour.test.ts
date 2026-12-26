/**
 * The home tour in the engine (docs/TOUR.md "Engine API (CONTRACT v1.18)", "Performance"): the wall rise, which parts
 * are real or blueprint at each shot, where the camera lands, end() putting everything back, and no frames while a
 * shot is still. jsdom has no WebGL: a renderer that records what it is asked to draw stands in.
 */
import * as THREE from 'three';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import {
  blueprintMaterials, BP, BUILDING_GRID, EDGE_OPACITY, FILL_OPACITY, FLOOR_OPACITY, FOCUS_EDGE, FOCUS_FILL, FOCUS_FLOOR, gridFade,
  gridSegments, GRID_REACH, isBlueprint, maskAt, PLAN_FURNITURE, PLATE_COLOR, plateAlpha, ringProfile, setBlueprintMask,
  setBlueprintMaskStrength, setBlueprintStrength, setFurnitureStrength, SOFT_EDGE_OPACITY,
} from '../src/engine/blueprint';
import { resetModelsForTests, setModelForTests, type PieceId } from '../src/engine/furniture/models';
import { PIECE_FILES } from '../src/engine/materials/files';
import { queue, resetRoomsForTests, roomsLoading } from '../src/engine/materials/library';
import { roomWalls, tourRooms } from '../src/lib/tour';
import { PLAN_WALL, TOUR_MS, type TourEvent, type TourShot } from '../src/lib/tour-shots';
import { DEMO_BUILDING } from '../src/providers/demo';
import { unzipped } from './files';

type Render = { scene: THREE.Scene; camera: THREE.PerspectiveCamera; points: number };
const renders: Render[] = [];
const compiles: THREE.Object3D[] = [];

vi.mock('three', async (importOriginal) => {
  const real = await importOriginal<typeof import('three')>();
  class FakeRenderer {
    domElement = document.createElement('canvas');
    shadowMap = { enabled: false, type: real.PCFShadowMap as number, autoUpdate: true, needsUpdate: false };
    outputColorSpace = '';
    toneMapping = 0;
    toneMappingExposure = 1;
    private pr = 1;
    setPixelRatio(p: number) { this.pr = p; }
    getPixelRatio() { return this.pr; }
    setClearColor() {}
    setSize() {}
    dispose() {}
    compile() { return new Set<THREE.Material>(); }
    private scissorTest = false;
    getScissorTest() { return this.scissorTest; }
    setScissorTest(on: boolean) { this.scissorTest = on; }
    getScissor(v: THREE.Vector4) { return v; }
    setScissor() {}
    render(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
      // compileTour draws each tour look into one pixel: counted apart from real frames.
      if (this.scissorTest) { compiles.push(scene); return; }
      renders.push({ scene, camera, points: this.pr });
      this.shadowMap.needsUpdate = false;
    }
  }
  return { ...real, WebGLRenderer: FakeRenderer };
});

const { createHouse, PLAN_SMALL_M2 } = await import('../src/engine');
type House = Awaited<ReturnType<typeof createHouse>>;

// ---------- time and frames under the test's control ----------

let now = 1000;
let rafQueue: FrameRequestCallback[] = [];
/** One frame, `ms` after the last one. */
function frame(ms = 16) {
  now += ms;
  const q = rafQueue;
  rafQueue = [];
  for (const cb of q) cb(now);
}
/** `ms` of ordinary 16 ms frames (one long frame would count as a stall, which the tour's clock leaves out). */
function advance(ms: number) {
  for (let t = 0; t < ms; t += 16) frame(Math.min(16, ms - t));
}
/** Frames every 16 ms until nothing more is booked (or a limit). */
function settle(limit = 1000) {
  for (let i = 0; i < limit && rafQueue.length; i++) frame();
}

const W = 1512, H = 982;
const INSETS = { top: 120, right: 440, bottom: 120, left: 440 };

beforeAll(() => {
  const ctx = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' };
  HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
});

let reduce = false;
beforeEach(() => {
  renders.length = 0;
  compiles.length = 0;
  rafQueue = [];
  reduce = false;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { rafQueue.push(cb); return rafQueue.length; });
  vi.stubGlobal('cancelAnimationFrame', () => { rafQueue = []; });
  // The canvas has a size at once, as in a browser.
  vi.stubGlobal('ResizeObserver', class { constructor(private cb: () => void) {} observe() { this.cb(); } disconnect() {} });
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: reduce && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {},
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const layout = demo as unknown as HomeLayout;

async function house(l: HomeLayout = layout, startView?: 'home' | 'building', grid?: boolean) {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { value: W });
  Object.defineProperty(el, 'clientHeight', { value: H });
  const h = await createHouse(el, { layout: l, timeOfDay: 'night', startView, grid });
  settle();
  const events: TourEvent[] = [];
  h.on('tour', (e) => events.push(e));
  return { h, events };
}

const scene = () => renders.at(-1)!.scene;
const camera = () => renders.at(-1)!.camera;
const target = (cam: THREE.PerspectiveCamera) => cam.getWorldDirection(new THREE.Vector3());

/** Every mesh the look changes in a part (not the shadow stand-ins, not the overlays). */
function meshes(o: THREE.Object3D) {
  const out: THREE.Mesh[] = [];
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (m.isMesh && !c.userData.shadowOnly && !c.userData.bpOwn && !c.userData.decor && c.userData.kind !== 'window') out.push(m);
  });
  return out;
}
const allBlueprint = (o: THREE.Object3D) => meshes(o).every((m) => isBlueprint(m.material));
const allReal = (o: THREE.Object3D) => meshes(o).every((m) => !isBlueprint(m.material));
const floor = (id: string) => scene().getObjectByName(`floor:${id}`)!;
const walls = () => scene().getObjectByName('walls')!.children.filter((w) => w.userData.wall);
const wallAt = (i: number) => walls().find((w) => w.userData.index === i)!;
const furnitureOf = (roomId: string) => layout.furniture.filter((f) => f.roomId === roomId).map((f) => scene().getObjectByName(`furniture:${f.id}`)!);

/** Shows a shot and runs it to its end; returns the frames it took. */
function run(h: House, shot: TourShot, opts?: { instant?: boolean }) {
  const before = h.frames;
  h.tour.show(shot, opts);
  settle();
  return h.frames - before;
}

describe('the ground grid and the ring (docs/TOUR.md "The grid backdrop", "Whole home")', () => {
  const home = { minX: 0, maxX: 10, minZ: 0, maxZ: 8 };
  it('1 m cells, a stronger line every 5 m, fading to nothing 12 m from the home', () => {
    expect(gridFade(0)).toBe(1);
    expect(gridFade(GRID_REACH)).toBe(0);
    expect(gridFade(6)).toBeCloseTo(0.5);
    const { positions, colors } = gridSegments(home, -0.3);
    expect(colors.length).toBe((positions.length / 3) * 4);
    // Every point on whole metres, at the grid's height.
    for (let i = 0; i < positions.length; i += 3) {
      expect(Number.isInteger(positions[i]!)).toBe(true);
      expect(positions[i + 1]).toBeCloseTo(-0.3);
      expect(Number.isInteger(positions[i + 2]!)).toBe(true);
    }
    // Under the home: a major line (x = 5) is brighter than a minor one (x = 3); far away: nothing.
    const at = (x: number, z: number) => {
      for (let i = 0; i < positions.length; i += 3) if (positions[i] === x && positions[i + 2] === z) return colors[(i / 3) * 4 + 3]!;
      return 0;
    };
    expect(at(5, 4)).toBeGreaterThan(at(3, 4) * 1.5);
    expect(at(10 + GRID_REACH, 4)).toBe(0);
    expect(at(10 + 6, 4)).toBeLessThan(at(10, 4));
  });

  it('the building grid: 5 m cells and a major line every 25 m, fainter, out to 45 m', () => {
    const g = BUILDING_GRID;
    const { positions, colors } = gridSegments(home, 0, g.reach, g.cell, g.major, g.strength);
    for (let i = 0; i < positions.length; i += 3) {
      expect(positions[i]! % 5).toBeCloseTo(0);
      expect(positions[i + 2]! % 5).toBeCloseTo(0);
    }
    const at = (x: number, z: number) => {
      for (let i = 0; i < positions.length; i += 3) if (positions[i] === x && positions[i + 2] === z) return colors[(i / 3) * 4 + 3]!;
      return 0;
    };
    const fine = gridSegments(home, 0);
    const fineAt = (x: number, z: number) => {
      for (let i = 0; i < fine.positions.length; i += 3) if (fine.positions[i] === x && fine.positions[i + 2] === z) return fine.colors[(i / 3) * 4 + 3]!;
      return 0;
    };
    expect(at(0, 5)).toBeGreaterThan(at(5, 5) * 1.5); // x = 0 is a 25 m line, x = 5 is not
    expect(at(5, 5)).toBeCloseTo(fineAt(3, 4) * g.strength); // under the home, the minor line at 70 %
    expect(at(10 + g.reach, 5)).toBe(0);
    // Far fewer pieces than 1 m cells would need over that reach.
    expect(positions.length / 6).toBeLessThan(2000);
  });

  it('the building stands on a navy plate whose rim fades away', () => {
    expect(PLATE_COLOR).toBe('#0a1120');
    expect(plateAlpha(0, 80)).toBe(1);
    expect(plateAlpha(0.55 * 80, 80)).toBe(1);
    expect(plateAlpha(0.775 * 80, 80)).toBeCloseTo(0.5);
    expect(plateAlpha(80, 80)).toBe(0);
    for (let r = 0; r < 80; r += 4) expect(plateAlpha(r + 4, 80)).toBeLessThanOrEqual(plateAlpha(r, 80));
  });

  it('the ring is a soft band at its radius, no hard edge', () => {
    expect(ringProfile(5, 5)).toBeGreaterThan(ringProfile(5.3, 5) * 2);
    expect(ringProfile(3, 5)).toBeLessThan(0.01);
    expect(ringProfile(7, 5)).toBeLessThan(0.01);
    // A plinth, not a halo: low at its peak, and nearly gone 10 % of its radius out.
    expect(ringProfile(5, 5)).toBeLessThanOrEqual(0.7);
    expect(ringProfile(5.5, 5)).toBeLessThan(0.03);
    expect(BP.fill).toBe('#1e6bff');
  });
});

describe('the screen mask and the plan\'s furniture (docs/TOUR.md "Framing", "00 Floor plan")', () => {
  it('fades the blueprint to nothing on the HUD, card and controls, and only round them: elsewhere it runs to the edges', () => {
    // A 1000 × 600 canvas at pixel ratio 2: the HUD's words at the left middle, the card at the right middle, the buttons
    // at the bottom middle; a 40 px feather. y in drawing-buffer pixels runs from the bottom.
    const at = (x: number, y: number) => maskAt(2 * x, 2 * (600 - y));
    setBlueprintMask({
      w: 1000, h: 600, pr: 2, feather: 40,
      rects: [{ x: 40, y: 200, w: 260, h: 200 }, { x: 740, y: 150, w: 220, h: 300 }, { x: 420, y: 520, w: 160, h: 48 }],
    });
    setBlueprintMaskStrength(1);
    expect(at(150, 300)).toBe(0); // on the HUD's words
    expect(at(850, 300)).toBe(0); // on the card
    expect(at(500, 540)).toBe(0); // on the buttons
    expect(at(500, 300)).toBe(1); // the free space
    // Part way just past an edge, full a feather away: no straight cut.
    const near = at(320, 300);
    expect(near).toBeGreaterThan(0);
    expect(near).toBeLessThan(1);
    expect(at(345, 300)).toBe(1);
    // Above the HUD's words and at the screen's corners the blueprint stays: no blob, no vignette.
    expect(at(150, 60)).toBe(1);
    expect(at(10, 10)).toBe(1);
    expect(at(990, 590)).toBe(1);
    // Round corners: a point off the HUD's corner diagonally is less faded than one as far off its side.
    expect(at(300 + 14, 200 - 14)).toBeGreaterThan(at(300 + 14, 300));
    // Eased in with a room shot: at 0 it does nothing.
    setBlueprintMaskStrength(0);
    expect(at(150, 300)).toBe(1);
    setBlueprintMask(null);
    expect(maskAt(0, 0)).toBe(1);
  });
  it('draws furniture softer on the flat plan, at full strength with the walls up', () => {
    const b = blueprintMaterials();
    setBlueprintStrength(1, 1);
    setFurnitureStrength(PLAN_FURNITURE);
    expect(b.furniture.opacity).toBeCloseTo(FILL_OPACITY * 0.25);
    expect(b.fill.opacity).toBeCloseTo(FILL_OPACITY);
    setFurnitureStrength(1);
    expect(b.furniture.opacity).toBeCloseTo(FILL_OPACITY);
  });
  it('draws every two-sided see-through blueprint part in one pass, so no frame looks its program up twice a part', () => {
    const b = blueprintMaterials();
    for (const m of [b.fill, b.floor, b.furniture]) {
      expect(m.side).toBe(THREE.DoubleSide);
      expect(m.transparent && m.forceSinglePass).toBe(true);
    }
  });
});

describe('house.tour (CONTRACT v1.18)', () => {
  it('start: draws each tour look once to build its shaders, turns the controls off, walking and building off; opens in blueprint', async () => {
    const { h } = await house();
    h.tour.start(INSETS);
    settle();
    expect(h.tour.running).toBe(true);
    // The real look with its wash, the split walls, the blueprint: each drawn once, into one pixel.
    expect(compiles).toHaveLength(3);
    // Then the home is all blueprint, before any shot.
    expect(allBlueprint(floor('living'))).toBe(true);
    expect(h.walk('living')).toBe(false);
    h.tour.end();
    h.dispose();
  });

  it('start: draws the lamps\' glow planes too, even before the lamps\' state is in (straight to /tour)', async () => {
    const { h } = await house();
    const glows: THREE.Mesh[] = [];
    scene().traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && o.userData.decor && o.userData.glow !== undefined) glows.push(m); });
    expect(glows.length).toBeGreaterThan(0);
    for (const g of glows) g.visible = false;
    const seen = new Set<THREE.Object3D>();
    const real = THREE.WebGLRenderer.prototype.render;
    compiles.length = 0;
    const spy = vi.spyOn(THREE.WebGLRenderer.prototype, 'render').mockImplementation(function (this: THREE.WebGLRenderer, sc: THREE.Object3D, cam: THREE.Camera) {
      for (const g of glows) if (g.visible) seen.add(g);
      return real.call(this, sc as THREE.Scene, cam);
    });
    h.tour.start(INSETS);
    spy.mockRestore();
    expect(seen.size).toBe(glows.length);
    // And put back as they were.
    expect(glows.every((g) => !g.visible)).toBe(true);
    h.tour.end();
    h.dispose();
  });

  it('room to room: a dolly that pulls back and up at the middle; the screen mask is out while it flies', async () => {
    const { h } = await house();
    h.tour.start(INSETS);
    run(h, { kind: 'plan' }, { instant: true });
    run(h, { kind: 'rise' }, { instant: true });
    run(h, { kind: 'room', roomId: 'dining' });
    expect(maskAt(2, 2)).toBe(0); // still on a room: the mask is in (the corner of the canvas is under it)
    const d0 = camera().position.distanceTo(h.tour.viewOf({ kind: 'room', roomId: 'dining' })!.target);
    const next: TourShot = { kind: 'room', roomId: 'kitchen' };
    h.tour.show(next);
    frame(); // the move's first frame draws where it starts; its clock starts after
    advance(TOUR_MS.room / 2);
    const v = h.tour.viewOf(next)!;
    const d1 = v.pos.distanceTo(v.target);
    // Where the camera looks on the floor now, and how far it is from there.
    const dir = target(camera());
    const look = camera().position.clone().add(dir.multiplyScalar(camera().position.y / -dir.y));
    expect(camera().position.distanceTo(look)).toBeGreaterThan(Math.max(d0, d1) * 1.1);
    expect(maskAt(2, 2)).toBe(1); // mid-flight: no mask, so no cut edge shows on the moving home
    settle();
    expect(maskAt(2, 2)).toBe(0);
    h.tour.end();
    h.dispose();
  });

  it('plan: straight above, walls at 2 cm, everything blueprint and the lamps hidden', async () => {
    const { h, events } = await house();
    h.tour.start(INSETS);
    run(h, { kind: 'plan' });
    expect(events[0]).toEqual({ shot: { kind: 'plan' }, phase: 'moving', progress: 0 });
    expect(events.at(-1)).toEqual({ shot: { kind: 'plan' }, phase: 'still', progress: 1 });
    const cam = camera();
    expect(target(cam).y).toBeLessThan(-0.999); // looking straight down
    for (const w of walls()) {
      const height = layout.walls[w.userData.index as number]!.height ?? 2.5;
      expect(w.scale.y * height).toBeCloseTo(PLAN_WALL, 5);
      expect(allBlueprint(w)).toBe(true);
    }
    for (const r of tourRooms(layout)) expect(allBlueprint(floor(r.id))).toBe(true);
    // Furniture in blueprint; a piece smaller than PLAN_SMALL_M2 is left off the flat plan.
    let small = 0;
    for (const f of furnitureOf('living')) {
      const s = new THREE.Box3().setFromObject(f).getSize(new THREE.Vector3());
      if (s.x * s.z < PLAN_SMALL_M2) { small++; expect(meshes(f).every((m) => !m.visible)).toBe(true); } else expect(allBlueprint(f)).toBe(true);
    }
    expect(small).toBeLessThan(furnitureOf('living').length);
    // Lamps: no mesh drawn on the plan, but their lights stay (a change in lights would rebuild every shader).
    let lights = 0;
    scene().traverse((o) => {
      if ((o as THREE.Light).isLight && o.parent?.userData.kind === 'fixture') lights++;
      if (o.parent?.userData.kind === 'fixture' && (o as THREE.Mesh).isMesh && !o.userData.shadowOnly) expect(o.visible).toBe(false);
    });
    expect(lights).toBeGreaterThan(0);
    // The ground grid is there; the ring is not.
    expect(scene().getObjectByName('ground-grid')!.visible).toBe(true);
    expect(scene().getObjectByName('tour-ring')?.visible ?? false).toBe(false);
    h.dispose();
  });

  it('rise: progress runs from 0 to 1 while the walls grow from 2 cm and the camera tilts', async () => {
    const { h, events } = await house();
    h.tour.start(INSETS);
    run(h, { kind: 'plan' }, { instant: true });
    events.length = 0;
    h.tour.show({ kind: 'rise' });
    const heights: number[] = [];
    const inner = walls().find((w) => !w.userData.exterior)!;
    for (let t = 0; t < TOUR_MS.rise + 200; t += 100) { frame(100); heights.push(inner.scale.y); }
    settle();
    const rise = events.filter((e) => e.shot.kind === 'rise');
    expect(rise[0]).toMatchObject({ phase: 'moving', progress: 0 });
    expect(rise.at(-1)).toMatchObject({ phase: 'still', progress: 1 });
    const p = rise.map((e) => e.progress);
    for (let i = 1; i < p.length; i++) expect(p[i]).toBeGreaterThanOrEqual(p[i - 1]!);
    expect(p.some((x) => x > 0.3 && x < 0.7)).toBe(true);
    // The inner wall grew steadily to full height.
    expect(heights[0]).toBeLessThan(0.05);
    expect(heights.at(-1)).toBeCloseTo(1);
    for (let i = 1; i < heights.length; i++) expect(heights[i]).toBeGreaterThanOrEqual(heights[i - 1]! - 1e-9);
    // Now a 3/4 view: looking down at an angle, the lamps back (still blueprint).
    expect(target(camera()).y).toBeGreaterThan(-0.9);
    const lamp = scene().getObjectByName('walls')!.parent!.children.find((c) => c.userData.kind === 'fixture')!;
    expect(meshes(lamp).some((m) => m.visible && isBlueprint(m.material))).toBe(true);
    h.dispose();
  });

  it('room: flies in, then that room (floor, furniture, lamps, its walls) fills in; the rest stays blueprint', async () => {
    const { h, events } = await house();
    h.tour.start(INSETS);
    run(h, { kind: 'plan' }, { instant: true });
    run(h, { kind: 'rise' }, { instant: true });
    events.length = 0;
    const shot: TourShot = { kind: 'room', roomId: 'living' };
    h.tour.show(shot);
    frame(); // the move's first frame draws where it starts; its clock starts after
    advance(TOUR_MS.room / 2);
    // Mid-flight: still blueprint (it fills in after landing).
    expect(allBlueprint(floor('living'))).toBe(true);
    advance(TOUR_MS.room / 2 + TOUR_MS.fill / 2);
    // Filling: real materials under a fading blue overlay.
    expect(events.at(-1)).toMatchObject({ phase: 'filling' });
    expect(allReal(floor('living'))).toBe(true);
    const overlay = floor('living').children.find((c) => c.name === 'bp-glow')!;
    expect(overlay.visible).toBe(true);
    // One merged overlay per part (one more draw while it fills, not one per piece).
    for (const f of furnitureOf('living')) {
      let n = 0;
      f.traverse((o) => { if (o.name === 'bp-glow') n++; });
      expect(n).toBeLessThanOrEqual(1);
    }
    settle();
    expect(events.at(-1)).toEqual({ shot, phase: 'still', progress: 1 });
    expect(overlay.visible).toBe(false);
    const mine = new Set(roomWalls(layout, 'living').map((w) => w.index));
    expect(mine.size).toBeGreaterThan(1);
    for (const w of walls()) expect(mine.has(w.userData.index as number) ? allReal(w) : allBlueprint(w)).toBe(true);
    for (const f of furnitureOf('living')) expect(allReal(f)).toBe(true);
    for (const f of furnitureOf('bedroom')) expect(allBlueprint(f)).toBe(true);
    expect(allBlueprint(floor('kitchen'))).toBe(true);
    // Lamps of the room are real; another room's lamps are blueprint.
    const lamps = scene().getObjectByName('layout')!.children.filter((c) => c.userData.kind === 'fixture');
    const roomOf = (id: string) => layout.fixtures.find((f) => f.id === id)!.roomId;
    for (const l of lamps) expect(roomOf(l.userData.id as string) === 'living' ? allReal(l) : allBlueprint(l)).toBe(true);

    // The camera landed where viewOf says: the room's middle, framed in the free space.
    const v = h.tour.viewOf(shot)!;
    expect(camera().position.distanceTo(v.pos)).toBeLessThan(1e-6);
    const room = layout.rooms.find((r) => r.id === 'living')!;
    const xs = room.polygon.map((p) => p[0]), zs = room.polygon.map((p) => p[1]);
    expect(Math.hypot(v.target.x - (Math.min(...xs) + Math.max(...xs)) / 2, v.target.z - (Math.min(...zs) + Math.max(...zs)) / 2)).toBeLessThan(0.8);
    expect(target(camera()).angleTo(v.target.clone().sub(v.pos))).toBeLessThan(1e-6);

    // The next room: the living room goes back to blueprint (except a wall the two share).
    run(h, { kind: 'room', roomId: 'kitchen' });
    expect(allBlueprint(floor('living'))).toBe(true);
    expect(allReal(floor('kitchen'))).toBe(true);
    const kitchen = new Set(roomWalls(layout, 'kitchen').map((w) => w.index));
    for (const i of mine) expect(kitchen.has(i) ? allReal(wallAt(i)) : allBlueprint(wallAt(i))).toBe(true);
    h.dispose();
  });

  it('a move\'s first frame draws where it starts and its clock starts after: a slow first frame never jumps the camera', async () => {
    const { h } = await house();
    h.tour.start(INSETS);
    run(h, { kind: 'plan' }, { instant: true });
    run(h, { kind: 'rise' }, { instant: true });
    const p0 = camera().position.clone();
    h.tour.show({ kind: 'room', roomId: 'living' });
    frame(400); // the page was busy for 400 ms after the ask
    const end = h.tour.viewOf({ kind: 'room', roomId: 'living' })!.pos;
    // One ordinary frame's worth of the move, not 400 ms of it.
    expect(camera().position.distanceTo(p0)).toBeLessThan(p0.distanceTo(end) * 0.01);
    settle();
    expect(camera().position.distanceTo(end)).toBeLessThan(1e-6);
    h.dispose();
  });

  it('room: a long outside wall turns real only along that room (kitchen: wall 0 from x = 3.0 to 5.2)', async () => {
    const { h } = await house();
    h.tour.start(INSETS);
    run(h, { kind: 'plan' }, { instant: true });
    run(h, { kind: 'rise' }, { instant: true });
    run(h, { kind: 'room', roomId: 'dining' });
    // Dining to Kitchen: wall 0 goes back to blueprint as the camera leaves, and fills in again along the kitchen.
    h.tour.show({ kind: 'room', roomId: 'kitchen' });
    advance(TOUR_MS.unfill + 50);
    advance(TOUR_MS.room / 4);
    expect(allBlueprint(wallAt(0))).toBe(true);
    settle();
    const wall = wallAt(0);
    expect(allReal(wall)).toBe(true);
    const kept = (planes: THREE.Plane[], union: boolean, x: number) => {
      const pt = new THREE.Vector3(x, 1, -3.8);
      const d = planes.map((q) => q.distanceToPoint(pt));
      return union ? d.some((n) => n >= 0) : d.every((n) => n >= 0);
    };
    for (const m of meshes(wall)) {
      const mat = m.material as THREE.Material;
      expect(mat.clippingPlanes).toHaveLength(2);
      expect(mat.clipIntersection).toBe(false);
      for (const x of [3.05, 4, 5.15]) expect(kept(mat.clippingPlanes!, false, x)).toBe(true);
      for (const x of [-5, 0, 2.95]) expect(kept(mat.clippingPlanes!, false, x)).toBe(false);
    }
    // The rest of the wall is the blueprint copy, clipped the other way.
    const ghost = wall.getObjectByName('bp-ghost')!;
    expect(ghost.visible).toBe(true);
    const g = ghost.children.find((c) => (c as THREE.Mesh).isMesh) as THREE.Mesh;
    const gm = g.material as THREE.MeshBasicMaterial;
    expect(gm.clipIntersection).toBe(true);
    for (const x of [-5, 0, 2.95]) expect(kept(gm.clippingPlanes!, true, x)).toBe(true);
    for (const x of [3.05, 4, 5.15]) expect(kept(gm.clippingPlanes!, true, x)).toBe(false);
    // The blueprint rest follows the blueprint's strength.
    expect(gm.opacity).toBeCloseTo(blueprintMaterials().fill.opacity);
    // The whole home: every wall whole again.
    run(h, { kind: 'whole' });
    for (const m of meshes(wall)) expect((m.material as THREE.Material).clippingPlanes ?? []).toHaveLength(0);
    expect(ghost.visible).toBe(false);
    h.tour.end();
    for (const m of meshes(wall)) expect((m.material as THREE.Material).clippingPlanes ?? []).toHaveLength(0);
    h.dispose();
  });

  it('whole: flies out to the whole home, every part real, the ring on', async () => {
    const { h } = await house();
    h.tour.start(INSETS);
    run(h, { kind: 'plan' }, { instant: true });
    run(h, { kind: 'rise' }, { instant: true });
    run(h, { kind: 'room', roomId: 'bedroom' });
    run(h, { kind: 'whole' });
    const v = h.tour.viewOf({ kind: 'whole' })!;
    expect(camera().position.distanceTo(v.pos)).toBeLessThan(1e-6);
    for (const r of tourRooms(layout)) expect(allReal(floor(r.id))).toBe(true);
    for (const w of walls()) expect(allReal(w)).toBe(true);
    const ring = scene().getObjectByName('tour-ring') as THREE.Mesh;
    expect(ring.visible).toBe(true);
    expect((ring.material as THREE.MeshBasicMaterial).opacity).toBe(1);
    h.dispose();
  });

  it('end: the camera, the walls and the look come back exactly as before; focusRoom meanwhile goes there', async () => {
    const { h } = await house();
    h.focusRoom('office');
    settle();
    const pos = camera().position.clone();
    const dir = target(camera());
    const scales = walls().map((w) => w.scale.y);
    h.tour.start(INSETS);
    run(h, { kind: 'plan' });
    run(h, { kind: 'rise' });
    run(h, { kind: 'room', roomId: 'living' });
    expect(camera().position.distanceTo(pos)).toBeGreaterThan(0.5);
    h.tour.end();
    settle();
    expect(h.tour.running).toBe(false);
    expect(camera().position.distanceTo(pos)).toBeLessThan(1e-6);
    expect(target(camera()).angleTo(dir)).toBeLessThan(1e-4);
    expect(walls().map((w) => w.scale.y)).toEqual(scales);
    expect(camera().view?.enabled ?? false).toBe(false);
    let bp = 0;
    scene().traverseVisible((o) => { if (isBlueprint((o as THREE.Mesh).material)) bp++; });
    expect(bp).toBe(0);
    expect(scene().getObjectByName('tour-ring')!.visible).toBe(false);
    expect(h.walk('living')).toBe(true);
    h.leaveWalk();
    settle();

    // A room focused during the tour is where the camera goes when it ends.
    h.tour.start(INSETS);
    run(h, { kind: 'plan' });
    const during = camera().position.clone();
    h.focusRoom('kitchen');
    settle();
    expect(camera().position.distanceTo(during)).toBeLessThan(1e-9);
    h.tour.end();
    settle();
    expect(camera().position.distanceTo(pos)).toBeGreaterThan(0.5);
    h.dispose();
  });

  it('hides the building while it runs and brings it back after', async () => {
    const { h } = await house({ ...layout, building: DEMO_BUILDING }, 'building');
    expect(h.view).toBe('building');
    const building = () => { let b: THREE.Object3D | undefined; scene().traverse((o) => { if (o.getObjectByName('roof') && o.parent === scene()) b = o; }); return b!; };
    h.tour.start(INSETS);
    run(h, { kind: 'plan' });
    expect(scene().getObjectByName('layout')!.parent!.visible).toBe(true);
    expect(building().visible).toBe(false);
    h.goInside('living');
    expect(h.view).toBe('building');
    h.tour.end();
    settle();
    expect(h.view).toBe('building');
    expect(building().visible).toBe(true);
    h.dispose();
  });

  it('keeps it hidden when the photo from above arrives while the tour runs', async () => {
    const { h } = await house({ ...layout, building: DEMO_BUILDING }, 'home');
    const building = () => { let b: THREE.Object3D | undefined; scene().traverse((o) => { if (o.getObjectByName('roof') && o.parent === scene()) b = o; }); return b!; };
    h.tour.start(INSETS);
    run(h, { kind: 'plan' });
    // It is made after the first picture, on a slow machine after the tour has begun.
    h.setGround({ image: document.createElement('canvas'), west: -80, east: 80, south: -80, north: 80 });
    settle();
    expect(building().visible).toBe(false);
    h.setGround(null);
    settle();
    expect(building().visible).toBe(false);
    h.tour.end();
    settle();
    expect(building().visible).toBe(true);
    h.dispose();
  });

  it('keeps its own reach: which of the rug and the lamps\' pools of light shows hangs on the depth\'s last digit', async () => {
    const { h } = await house({ ...layout, building: DEMO_BUILDING }, 'home');
    const far = () => (renders.at(-1)!.camera as THREE.PerspectiveCamera).far;
    const home = far();
    h.tour.start(INSETS);
    run(h, { kind: 'plan' });
    expect(far()).toBeLessThan(home);
    expect(far()).toBeLessThanOrEqual(700);
    h.tour.end();
    settle();
    h.setTimeOfDay('sunset');
    settle();
    expect(far()).toBe(home);
    h.dispose();
  });

  it('draws nothing once a shot is still', async () => {
    const { h } = await house();
    h.tour.start(INSETS);
    for (const shot of [{ kind: 'plan' }, { kind: 'rise' }, { kind: 'room', roomId: 'dining' }, { kind: 'whole' }] as TourShot[]) {
      const took = run(h, shot);
      expect(took).toBeGreaterThan(10);
      expect(h.drawing).toBe(false);
      const still = h.frames;
      for (let i = 0; i < 20; i++) frame(500);
      expect(h.frames).toBe(still);
      // A lamp changing in a blueprint room still draws only its own fade.
    }
    h.dispose();
  });

  it('Reduce motion: every shot is an instant cut, one frame each', async () => {
    reduce = true;
    const { h, events } = await house();
    h.tour.start(INSETS);
    settle();
    for (const shot of [{ kind: 'plan' }, { kind: 'rise' }, { kind: 'room', roomId: 'living' }, { kind: 'room', roomId: 'bath' }, { kind: 'whole' }] as TourShot[]) {
      events.length = 0;
      expect(run(h, shot)).toBe(1);
      expect(events).toEqual([{ shot, phase: 'still', progress: 1 }]);
      expect(camera().position.distanceTo(h.tour.viewOf(shot)!.pos)).toBeLessThan(1e-6);
    }
    for (const r of tourRooms(layout)) expect(allReal(floor(r.id))).toBe(true);
    // An instant shot without Reduce motion is one frame too.
    reduce = false;
    expect(run(h, { kind: 'plan' }, { instant: true })).toBe(1);
    expect(allBlueprint(floor('living'))).toBe(true);
    h.dispose();
  });

  it('a layout edit during the tour takes the shot look at once', async () => {
    const { h } = await house();
    h.tour.start(INSETS);
    run(h, { kind: 'plan' }, { instant: true });
    run(h, { kind: 'rise' }, { instant: true });
    run(h, { kind: 'room', roomId: 'living' }, { instant: true });
    const next: HomeLayout = { ...layout, rooms: layout.rooms.map((r) => (r.id === 'kitchen' ? { ...r, name: 'Cook' } : r)) };
    h.setLayout(next);
    settle();
    expect(allReal(floor('living'))).toBe(true);
    expect(allBlueprint(floor('kitchen'))).toBe(true);
    h.tour.end();
    h.dispose();
  });
});

describe('the tour look (docs/TOUR.md "The real room", "01 … R, one room")', () => {
  const lights = () => {
    let n = 0;
    scene().traverse((o) => { if ((o as THREE.Light).isLight) n++; });
    return n;
  };
  const hemi = () => {
    let out!: THREE.HemisphereLight;
    scene().traverse((o) => { if ((o as THREE.HemisphereLight).isHemisphereLight) out = o as THREE.HemisphereLight; });
    return out;
  };
  const key = () => scene().getObjectByName('tour-key') as THREE.DirectionalLight;

  it('gives the real parts a soft neutral fill at night, with no light added or taken away; end puts the sky back', async () => {
    const { h } = await house();
    const before = lights();
    const night = hemi().intensity;
    expect(key().intensity).toBe(0);
    h.tour.start(INSETS);
    run(h, { kind: 'room', roomId: 'kitchen' }, { instant: true });
    expect(lights()).toBe(before);
    expect(hemi().intensity).toBeGreaterThanOrEqual(0.5);
    expect(hemi().intensity).toBeGreaterThan(night);
    expect(key().intensity).toBeGreaterThan(0);
    expect(key().castShadow).toBe(false);
    // A sky change during the tour keeps the fill.
    h.setTimeOfDay('night');
    settle();
    expect(hemi().intensity).toBeGreaterThanOrEqual(0.5);
    h.tour.end();
    settle();
    expect(hemi().intensity).toBeCloseTo(night);
    expect(key().intensity).toBe(0);
    expect(lights()).toBe(before);
    h.dispose();
  });

  it('a sky change while a step is read draws nothing; the newest one lands when the tour ends', async () => {
    const { h } = await house();
    const sun = () => scene().children.find((o): o is THREE.DirectionalLight => (o as THREE.DirectionalLight).isDirectionalLight && o.castShadow)!;
    const night = sun().intensity;
    h.setTimeOfDay('afternoon');
    settle();
    const day = sun().intensity;
    expect(day).toBeGreaterThan(night + 1);
    h.setTimeOfDay('night');
    settle();
    expect(sun().intensity).toBeCloseTo(night);
    h.tour.start(INSETS);
    run(h, { kind: 'room', roomId: 'kitchen' }, { instant: true });
    settle();
    const f0 = h.frames;
    // Live's sun clock steps every 30 s: no frame for it during the tour (docs/TOUR.md "Performance").
    h.setTimeOfDay('sunset');
    h.setTimeOfDay('afternoon');
    settle();
    expect(h.frames).toBe(f0);
    expect(h.skyMode).toBe('preset');
    h.tour.end();
    settle();
    expect(sun().intensity).toBeCloseTo(day);
    expect(h.light.aside).toBe(false);
    h.dispose();
  });

  it('has every point and the full shadow map on a slow device too, as it always had; Home takes its step back after it', async () => {
    vi.stubGlobal('devicePixelRatio', 2);
    const { h } = await house();
    const sun = scene().children.find((o): o is THREE.DirectionalLight => (o as THREE.DirectionalLight).isDirectionalLight && o.castShadow)!;
    const now = () => [renders.at(-1)!.points, sun.shadow.mapSize.x];
    const full = now();
    h.paceForTests(3);
    settle();
    const slow = now();
    expect(slow[0]).toBeLessThan(full[0]!);
    expect(slow[1]).toBeLessThan(full[1]!);
    h.tour.start(INSETS);
    run(h, { kind: 'rise' }, { instant: true });
    settle();
    expect(now()).toEqual(full);
    h.tour.end();
    settle();
    expect(now()).toEqual(slow);
    h.dispose();
  });

  it('fades the rest of the home on a room shot, eased with the move; full again on the whole home and after', async () => {
    const { h } = await house();
    const b = blueprintMaterials();
    h.tour.start(INSETS);
    run(h, { kind: 'rise' }, { instant: true });
    expect(b.fill.opacity).toBeCloseTo(FILL_OPACITY);
    h.tour.show({ kind: 'room', roomId: 'living' });
    advance(TOUR_MS.room / 2);
    // Halfway (eased): between full and the focus strength.
    expect(b.fill.opacity).toBeLessThan(FILL_OPACITY);
    expect(b.fill.opacity).toBeGreaterThan(FILL_OPACITY * FOCUS_FILL);
    settle();
    expect(b.fill.opacity).toBeCloseTo(FILL_OPACITY * FOCUS_FILL);
    expect(b.floor.opacity).toBeCloseTo(FLOOR_OPACITY * FOCUS_FLOOR);
    expect(b.edge.opacity).toBeCloseTo(EDGE_OPACITY * FOCUS_EDGE);
    expect(b.softEdge.opacity).toBeCloseTo(SOFT_EDGE_OPACITY * FOCUS_EDGE);
    run(h, { kind: 'whole' });
    expect(b.fill.opacity).toBeCloseTo(FILL_OPACITY);
    run(h, { kind: 'room', roomId: 'office' }, { instant: true });
    expect(b.fill.opacity).toBeCloseTo(FILL_OPACITY * FOCUS_FILL);
    h.tour.end();
    expect(b.fill.opacity).toBeCloseTo(FILL_OPACITY);
    expect(b.edge.opacity).toBeCloseTo(EDGE_OPACITY);
    h.dispose();
  });

  it('outlines furniture softly, draws no legs or stems, and shows a plant as one box', async () => {
    const { h } = await house();
    const b = blueprintMaterials();
    h.tour.start(INSETS);
    run(h, { kind: 'rise' }, { instant: true });
    const edgesOf = (o: THREE.Object3D) => o.children.find((c) => c.name === 'bp-edges') as THREE.LineSegments | undefined;
    for (const w of walls()) { const e = edgesOf(w); if (e) expect(e.material).toBe(b.edge); }
    for (const f of furnitureOf('living')) { const e = edgesOf(f); if (e) expect(e.material).toBe(b.softEdge); }
    // A dining chair: its legs (thin on two sides) draw nothing; its seat does.
    const chair = scene().getObjectByName(`furniture:${layout.furniture.find((f) => f.kind === 'chair')!.id}`)!;
    const parts = meshes(chair);
    const size = (m: THREE.Mesh) => {
      m.geometry.computeBoundingBox();
      return m.geometry.boundingBox!.getSize(new THREE.Vector3()).multiply(m.getWorldScale(new THREE.Vector3()));
    };
    const legs = parts.filter((m) => { const s = size(m); return [s.x, s.y, s.z].filter((n) => n < 0.06).length >= 2; });
    expect(legs.length).toBeGreaterThan(0);
    for (const m of legs) expect(m.visible).toBe(false);
    expect(parts.some((m) => m.visible)).toBe(true);
    // A plant: every leaf hidden, one box shown in blueprint, with 12 edges.
    const plant = scene().getObjectByName(`furniture:${layout.furniture.find((f) => f.kind === 'plant')!.id}`)!;
    for (const m of meshes(plant)) expect(m.visible).toBe(false);
    const box = plant.children.find((c) => c.name === 'bp-box') as THREE.Mesh;
    expect(box.visible).toBe(true);
    expect(isBlueprint(box.material)).toBe(true);
    expect(edgesOf(plant)!.geometry.getAttribute('position').count).toBe(24);
    // Real again: the leaves show, the box hides.
    run(h, { kind: 'whole' }, { instant: true });
    expect(box.visible).toBe(false);
    expect(meshes(plant).every((m) => m.visible)).toBe(true);
    h.tour.end();
    h.dispose();
  });

  it('frames a room in the middle of the free space with the home round it, turning 60° at most from room to room', async () => {
    const { h } = await house();
    h.tour.start(INSETS);
    run(h, { kind: 'plan' }, { instant: true });
    run(h, { kind: 'rise' }, { instant: true });
    const azimuthOf = (c: THREE.PerspectiveCamera, t: THREE.Vector3) => Math.atan2(c.position.x - t.x, c.position.z - t.z);
    const lookAt = () => camera().position.clone().add(target(camera()).multiplyScalar(camera().position.y / -target(camera()).y));
    let before = azimuthOf(camera(), lookAt());
    for (const r of tourRooms(layout)) {
      const shot: TourShot = { kind: 'room', roomId: r.id };
      run(h, shot);
      const v = h.tour.viewOf(shot)!;
      expect(camera().position.distanceTo(v.pos)).toBeLessThan(1e-6);
      const xs = r.polygon.map((p) => p[0]), zs = r.polygon.map((p) => p[1]);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
      // Near the room's middle: slid a little on the ground so what is seen (floor and wall tops) sits centred.
      expect(Math.hypot(v.target.x - cx, v.target.z - cz)).toBeLessThan(0.8);
      expect(v.target.y).toBe(0);
      // A short turn from the room before, never a swing round the home.
      const az = azimuthOf(camera(), v.target);
      expect(Math.abs(Math.atan2(Math.sin(az - before), Math.cos(az - before)))).toBeLessThanOrEqual(Math.PI / 3 + 1e-6);
      before = az;
      // The room's middle sits within 10 % of the free space's middle.
      const cam = camera();
      cam.updateMatrixWorld();
      const p = new THREE.Vector3(cx, 0, cz).project(cam);
      const x = (p.x * 0.5 + 0.5) * W, y = (-p.y * 0.5 + 0.5) * H;
      const fx = (INSETS.left + W - INSETS.right) / 2, fy = (INSETS.top + H - INSETS.bottom) / 2;
      expect(Math.abs(x - fx)).toBeLessThan(0.1 * (W - INSETS.left - INSETS.right));
      expect(Math.abs(y - fy)).toBeLessThan(0.1 * (H - INSETS.top - INSETS.bottom));
      // Flown in: the room's floor takes most of the free space, and all of it stays inside.
      const sx = r.polygon.map(([px, pz]) => { const q = new THREE.Vector3(px, 0, pz).project(cam); return [(q.x * 0.5 + 0.5) * W, (-q.y * 0.5 + 0.5) * H] as const; });
      const fw = W - INSETS.left - INSETS.right, fh = H - INSETS.top - INSETS.bottom;
      const share = Math.max((Math.max(...sx.map((q) => q[0])) - Math.min(...sx.map((q) => q[0]))) / fw, (Math.max(...sx.map((q) => q[1])) - Math.min(...sx.map((q) => q[1]))) / fh);
      expect(share).toBeGreaterThan(0.45);
      expect(share).toBeLessThan(1);
    }
    h.tour.end();
    h.dispose();
  });

  it('furniture whose model comes in during a flight is built at its end, not on the way (docs/MATERIALS.md "Loading")', async () => {
    const { h } = await house();
    const piece = (kind: string) => scene().getObjectByName(`furniture:${layout.furniture.find((f) => f.kind === kind)!.id}`)!;
    /** A model is here, and the engine is told as it is when its files have come. */
    const comes = async (id: PieceId) => {
      await vi.waitFor(() => expect(roomsLoading()).toBe(false)); // the files it asked for after its first frame (there are none here)
      setModelForTests(id, unzipped(`furniture/${PIECE_FILES[id].file}`));
      queue(async () => true);
      await vi.waitFor(() => expect(roomsLoading()).toBe(false));
      await new Promise((r) => setTimeout(r, 0));
    };
    await new Promise((r) => setTimeout(r, 20)); // it asks for its files after its first frame
    h.tour.start(INSETS);
    run(h, { kind: 'plan' }, { instant: true });
    const sofa = piece('sofa'), bed = piece('bed'), fridge = piece('fridge');
    h.tour.show({ kind: 'rise' });
    advance(TOUR_MS.rise / 2);
    await comes('sofa');
    frame();
    expect(piece('sofa')).toBe(sofa);
    settle();
    expect(piece('sofa')).not.toBe(sofa);
    expect(allBlueprint(piece('sofa'))).toBe(true); // it takes the look of the view at once
    expect(piece('bed')).toBe(bed);
    // The tour is left in the middle of a flight: what waited is built then.
    h.tour.show({ kind: 'room', roomId: 'living' });
    advance(200);
    await comes('bed');
    expect(piece('bed')).toBe(bed);
    h.tour.end();
    settle();
    expect(piece('bed')).not.toBe(bed);
    // With no tour on there is nothing to wait for.
    await comes('fridge');
    settle();
    expect(piece('fridge')).not.toBe(fridge);
    h.dispose();
    resetModelsForTests();
    resetRoomsForTests();
  });
});

describe('the ground grid on Home (docs/TOUR.md "The grid backdrop", CONTRACT v1.18)', () => {
  const grid = () => scene().getObjectByName('ground-grid')!;

  it('belongs to the blueprint look: never on Home or while walking, always on the tour, and gone again after it', async () => {
    const { h } = await house(layout, 'home');
    expect(grid().visible).toBe(false);
    expect(h.groundGrid.shown).toBe(false);
    expect(h.walk('living')).toBe(true);
    settle();
    expect(grid().visible).toBe(false);
    h.leaveWalk();
    settle();
    expect(grid().visible).toBe(false);
    h.tour.start(INSETS);
    run(h, { kind: 'plan' }, { instant: true });
    expect(grid().visible).toBe(true);
    expect(h.groundGrid).toMatchObject({ shown: true, opacity: 1 });
    h.tour.end();
    settle();
    expect(grid().visible).toBe(false);
    h.dispose();
  });

  it('grid: false leaves it off on Home, but the tour still has it', async () => {
    const { h } = await house(layout, 'home', false);
    expect(grid().visible).toBe(false);
    h.tour.start(INSETS);
    run(h, { kind: 'plan' }, { instant: true });
    expect(grid().visible).toBe(true);
    h.tour.end();
    settle();
    expect(grid().visible).toBe(false);
    h.dispose();
  });

  it('the building view: the home grid fades out, and the building stands on plain lit ground, not on a grid', async () => {
    const { h } = await house({ ...layout, building: DEMO_BUILDING }, 'building');
    expect(grid().visible).toBe(false);
    const b = scene().getObjectByName('building')!;
    const plate = b.getObjectByName('ground') as THREE.Mesh;
    const mat = plate.material as THREE.MeshStandardMaterial;
    expect(mat.isMeshStandardMaterial).toBe(true);
    expect(plate.receiveShadow).toBe(true);
    expect(mat.depthWrite).toBe(false);
    expect(plate.renderOrder).toBeLessThan(0);
    // The blueprint look is the tour's alone (docs/TOUR.md).
    expect(b.getObjectByName('building-grid')).toBeUndefined();
    h.dispose();
  });
});
