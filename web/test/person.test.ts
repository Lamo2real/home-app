/** The person you walk with, from his own file (docs/WALK.md "The figure"; src/engine/person.ts): his size, his feet on the floor, how he turns and reaches. No graphics chip: his skin is worked out here. */
import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AvatarPose } from '../src/engine/avatar';
import { loadPerson, PERSON_HIPS, PERSON_LEGS } from '../src/engine/person';
import { lt } from '../src/engine/light/shared';
import { PERSON_FILE } from '../src/engine/walk-rig';
import { AT_REST, moveOn, wayToStand } from '../src/lib/gait';
import { standAt, moveFigure, type Figure } from '../src/lib/third-person';
import { WALK, type WalkInput, type WalkWorld } from '../src/lib/walk';

// Node's own modules, as tour.test.ts gets them: the web's types know nothing of them.
const node = <T,>(name: string) => import(/* @vite-ignore */ ['node', name].join(':')) as Promise<T>;
const { readFileSync } = await node<{ readFileSync(path: string): Uint8Array }>('fs');
const { gunzipSync } = await node<{ gunzipSync(b: Uint8Array): Uint8Array }>('zlib');
const root = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
const pose = (over: Partial<AvatarPose> = {}): AvatarPose => ({ pos: [0, 0], heading: 0, turn: 0, speed: 0, phase: 0, anim: 'idle', look: { yaw: 0, pitch: 0 }, ...over });

beforeAll(() => {
  // three.js asks with a tiny picture whether the browser knows WebP.
  vi.stubGlobal('Image', class { height = 1; onload?: () => void; set src(_: string) { queueMicrotask(() => this.onload?.()); } });
  vi.stubGlobal('createImageBitmap', async () => ({ width: 4, height: 4, close() {} }));
  vi.stubGlobal('fetch', async (url: string) => {
    const b = gunzipSync(readFileSync(`${root}/public${url}`)), file = new ArrayBuffer(b.length);
    new Uint8Array(file).set(b);
    return { ok: true, status: 200, arrayBuffer: async () => file };
  });
});
afterAll(() => vi.unstubAllGlobals());

const person = async () => (await loadPerson(PERSON_FILE.full)) as Awaited<ReturnType<typeof loadPerson>>;
type Skin = { m: THREE.SkinnedMesh; name: string };
const skins = (o: THREE.Object3D) => { const all: Skin[] = []; o.traverse((x) => { const m = x as THREE.SkinnedMesh; if (m.isSkinnedMesh) all.push({ m, name: (m.material as THREE.Material).name }); }); return all; };
/** Points of his skin as his bones put them now, in the room: every `step`th. */
function points(list: Skin[], step = 1) {
  const out: THREE.Vector3[] = [];
  for (const { m } of list) for (let i = 0; i < m.geometry.getAttribute('position').count; i += step) out.push(m.localToWorld(m.getVertexPosition(i, new THREE.Vector3())));
  return out;
}
const bone = (o: THREE.Object3D, n: string) => o.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());
const open: WalkWorld = { segs: [], boxes: [], rooms: [] } as unknown as WalkWorld;

describe('the person', () => {
  it('is a grown-up whose eyes are where yours are, on legs as long as the gait is told', async () => {
    const a = await person();
    a.setPose(pose()); a.tick(10);
    const y = points(skins(a.object)).map((p) => p.y);
    expect(Math.max(...y)).toBeGreaterThan(1.68); expect(Math.max(...y)).toBeLessThan(1.78);
    expect(Math.abs(Math.min(...y))).toBeLessThan(0.012);
    const eyes = points(skins(a.object).filter((s) => s.name === 'eye')).map((p) => p.y);
    expect(eyes.reduce((n, v) => n + v, 0) / eyes.length).toBeCloseTo(WALK.eye, 1);
    const far = (p: string, q: string) => bone(a.object, p).distanceTo(bone(a.object, q));
    expect([far('thigh_l', 'calf_l'), far('calf_r', 'foot_r'), far('thigh_l', 'thigh_r') / 2].map((v) => +v.toFixed(3))).toEqual([PERSON_LEGS.thigh, PERSON_LEGS.shin, PERSON_LEGS.hip]);
    expect(bone(a.object, 'thigh_l').add(bone(a.object, 'thigh_r')).y / 2).toBeCloseTo(PERSON_HIPS, 2);
  });
  it.each([
    ['strolling', { forward: 0.25, right: 0 }, 0], ['walking slowly', { forward: 0.5, right: 0 }, 0], ['walking', { forward: 1, right: 0 }, 0],
    ['running slowly', { forward: 0.7, right: 0, run: true }, 0], ['running', { forward: 1, right: 0, run: true }, 0],
    ['walking round a bend', { forward: 1, right: 0 }, 1], ['walking round a tight bend', { forward: 1, right: 0 }, 1.8], ['running round a tight bend', { forward: 1, right: 0, run: true }, 1.8],
    ['turning on the spot', { forward: 0, right: 0, turn: 1 }, 1.8],
  ] as [string, WalkInput, number][])('%s, no part of a sole that is on the floor slides a centimetre, nor goes 5 mm into it', async (_, input, turning) => {
    const a = await person(), sole = skins(a.object).filter((s) => /sole|shoe/.test(s.name));
    let f: Figure = standAt([0, 0], 0), yaw = 0, slide = 0, low = 0;
    const step = () => { yaw += turning / 60; f = moveFigure(open, f, input, yaw, 1 / 60); a.setPose({ ...f, look: { yaw: 0, pitch: 0 } }); a.tick(1 / 60); };
    for (let i = 0; i < 90; i++) step(); // on his way
    /** Where each point of a sole came down to the floor (nearer than 4 mm), while it is there. */
    const from: (THREE.Vector3 | null)[] = [];
    for (let i = 0; i < 130; i++) {
      step();
      points(sole, 7).forEach((p, k) => {
        low = Math.min(low, p.y);
        if (p.y > 0.004) { from[k] = null; return; }
        from[k] ??= p;
        slide = Math.max(slide, Math.hypot(p.x - from[k]!.x, p.z - from[k]!.z));
      });
    }
    expect(slide).toBeLessThan(0.01);
    expect(low).toBeGreaterThan(-0.005);
  });

  // The view turned with the mouse or a thumb while you walk: far quicker than the arrow keys turn it.
  it.each([
    ['the view turned for a moment, quickly', (i, o) => (i > o && i < o + 50 ? 3 : 0), 0.01], ['the view swung to and fro', (i, o) => 4 * Math.sin((i + o) / 14), 0.01],
    ['a quarter turn in a flick', (i, o) => (i > o && i < o + 12 ? (Math.PI / 2 / 11) * 60 : 0), 0.01], ['the view turned as fast as a hand goes', (i, o) => (i > o && i < o + 50 ? 5 : 0), 0.04],
  ] as [string, (i: number, o: number) => number, number][])('walking, %s: a foot that is turned too far steps, it is not dragged', async (_, rate, most) => {
    const a = await person(), sole = skins(a.object).filter((s) => /sole|shoe/.test(s.name));
    for (const o of [0, 9, 18, 27]) {
      let f: Figure = standAt([0, 0], 0), yaw = 0, slide = 0, low = 0;
      const from: (THREE.Vector3 | null)[] = [];
      a.setPose({ ...f, look: { yaw: 0, pitch: 0 } }); a.tick(10);
      for (let i = 0; i < 190; i++) {
        if (i < 160) yaw += rate(i - 60, o) / 60;
        f = moveFigure(open, f, { forward: i < 160 ? 1 : 0, right: 0 }, yaw, 1 / 60); a.setPose({ ...f, look: { yaw: 0, pitch: 0 } }); a.tick(1 / 60);
        points(sole, 9).forEach((p, k) => { low = Math.min(low, p.y); if (p.y > 0.004) { from[k] = null; return; } from[k] ??= p; slide = Math.max(slide, Math.hypot(p.x - from[k]!.x, p.z - from[k]!.z)); });
      }
      expect(slide, `${o} frames later`).toBeLessThan(most);
      expect(low, `${o} frames later`).toBeGreaterThan(-0.006);
    }
  });

  // In a home you start and stop all the time: a foot steps to its place then too, it is not pulled over the floor.
  const W: WalkInput = { forward: 1, right: 0 }, NONE: WalkInput = { forward: 0, right: 0 }, BACK: WalkInput = { forward: -1, right: 0 };
  it.each([
    ['setting off and stopping', [[W, 70], [NONE, 60]]], ['a short press', [[W, 9], [NONE, 60]]], ['three short presses', [[W, 10], [NONE, 9], [W, 10], [NONE, 9], [W, 10], [NONE, 60]]],
    ['setting off to the side', [[{ forward: 0, right: 1 }, 60], [NONE, 60]]], ['turning round and walking back', [[W, 50], [BACK, 80], [NONE, 70]]],
    ['running off and stopping', [[{ ...W, run: true }, 70], [NONE, 70]]], ['half a turn on the spot, from rest to rest', [[{ ...NONE, turn: 1 }, 60, Math.PI], [NONE, 100]]],
  ] as [string, [WalkInput, number, number?][]][])('%s: no sole on the floor slides a centimetre, no foot jumps, and then he stands', async (_, parts) => {
    const turns = parts.some(([w]) => w.right || w.forward < 0), a = await person(), sole = skins(a.object).filter((s) => /sole|shoe/.test(s.name)), feet = () => ['foot_l', 'foot_r'].map((n) => bone(a.object, n));
    for (const stop of [0, 7, 14, 21]) { // let go at another moment of the stride
      let f: Figure = standAt([0, 0], 0), yaw = 0, slide = 0, low = 0, high = 0, leap = 0, swing = 0, busy = true;
      const from: (THREE.Vector3 | null)[] = [], toes: (THREE.Vector3 | null)[] = [];
      a.setPose({ ...f, look: { yaw: 0, pitch: 0 } }); a.tick(10);
      let was = feet();
      parts.forEach(([input, frames, by = 0], n) => {
        const many = frames + (n === parts.length - 2 && frames > 30 ? stop : 0);
        for (let i = 0; i < many; i++) {
          yaw += by / many; f = moveFigure(open, f, input, yaw, 1 / 60); a.setPose({ ...f, look: { yaw: 0, pitch: 0 } }); busy = a.tick(1 / 60);
          const all = points(sole, 9), lowest = Math.min(...all.map((p) => p.y)), now = feet();
          low = Math.min(low, lowest);
          if (!input.run && !(parts[n - 1]?.[0].run && i < 9)) high = Math.max(high, lowest); // running, both feet leave the floor for a moment
          leap = Math.max(leap, ...now.map((p, k) => p.distanceTo(was[k]!)));
          was = now;
          // Turning as he goes, a foot goes round on its ball: then that is what stays, and the toes swing a little.
          const stay = turns ? ['ball_l', 'ball_r'].map((n) => bone(a.object, n)) : all;
          stay.forEach((p, k) => { if (p.y > (turns ? 0.02 : 0.004)) { from[k] = null; return; } from[k] ??= p; slide = Math.max(slide, Math.hypot(p.x - from[k]!.x, p.z - from[k]!.z)); });
          if (turns) all.forEach((p, k) => { if (p.y > 0.004) { toes[k] = null; return; } toes[k] ??= p; swing = Math.max(swing, Math.hypot(p.x - toes[k]!.x, p.z - toes[k]!.z)); });
        }
      });
      const say = `let go ${stop} frames later`;
      expect(slide, say).toBeLessThan(turns ? 0.025 : 0.01);
      expect(swing, say).toBeLessThan(0.06);
      expect(low, say).toBeGreaterThan(-0.006);
      expect(high, `${say}: a foot is always on the floor`).toBeLessThan(0.012);
      expect(leap, say).toBeLessThan(0.16);
      expect(busy, `${say}: he stands still`).toBe(false);
    }
  });

  it('says where his shoes are, for the shade under them: under him when he stands, one off the floor when he walks', async () => {
    const a = await person(), sole = skins(a.object).filter((s) => s.name === 'sole');
    a.setPose(pose()); a.tick(10);
    const feet = a.soles!(), all = points(sole);
    feet.forEach((f, i) => {
      const mine = all.filter((p) => (i ? p.x > 0 : p.x < 0)), mid = (k: 'x' | 'z') => (Math.max(...mine.map((p) => p[k])) + Math.min(...mine.map((p) => p[k]))) / 2;
      expect(Math.hypot(f.x - mid('x'), f.z - mid('z'))).toBeLessThan(0.02);
      expect(Math.abs(f.up)).toBeLessThan(0.005);
    });
    let high = 0;
    for (let k = 0; k < 40; k++) { a.setPose(pose({ pos: [0, -k * 0.0233], speed: 1.4, phase: (k / 60) % 1, anim: 'walk' })); a.tick(1 / 60); high = Math.max(high, ...a.soles!().map((f) => f.up)); }
    expect(high).toBeGreaterThan(0.05);
  });
  it('looks where you look with his head, a little with his shoulders, and his feet stay', async () => {
    const a = await person(), way = (n: string) => new THREE.Vector3(0, 0, 1).applyQuaternion(a.object.getObjectByName(n)!.getWorldQuaternion(new THREE.Quaternion()));
    const at = (yaw: number) => { a.setPose(pose({ look: { yaw, pitch: 0 } })); a.tick(10); return { head: way('Head'), chest: way('spine_03'), feet: ['foot_l', 'foot_r'].map((n) => bone(a.object, n)) }; };
    const ahead = at(0), left = at(1);
    expect(ahead.head.angleTo(left.head)).toBeCloseTo(1, 1);
    expect(ahead.chest.angleTo(left.chest)).toBeGreaterThan(0.1); expect(ahead.chest.angleTo(left.chest)).toBeLessThan(0.25);
    left.feet.forEach((f, i) => expect(f.distanceTo(ahead.feet[i]!)).toBeLessThan(0.001));
  });
  it.each([['a lamp on a table', [0.1, 0.8, -0.5]], ['a lamp as high as his chest', [0.05, 1.2, -0.6]], ['a lamp on a wall', [0.15, 1.75, -0.45]], ['one at his left', [-0.4, 1.15, -0.45]]] as [string, [number, number, number]][])(
    'his fingers get to %s, and nothing else goes along but his shoulders', async (_, at) => {
      const a = await person(), tips = () => ['index_03_r', 'middle_03_r'].map((n) => bone(a.object, n).distanceTo(new THREE.Vector3(...at)));
      const rest = () => ['hand_l', 'foot_l', 'foot_r', 'pelvis'].map((n) => bone(a.object, n));
      a.setPose(pose()); a.tick(10);
      const before = rest(), far = Math.min(...tips());
      a.setPose(pose({ reach: { at, k: 0.5 } })); a.tick(1 / 60);
      const half = Math.min(...tips());
      a.setPose(pose({ reach: { at, k: 1 } })); a.tick(1 / 60);
      expect(half).toBeLessThan(far); expect(Math.min(...tips())).toBeLessThan(0.07); // the last joint of a finger: its tip is 3 cm on
      rest().forEach((p, i) => expect(p.distanceTo(before[i]!)).toBeLessThan([0.14, 0.005, 0.005, 0.005][i]!));
    });
  it('stands in one of three easy ways, by where he stops: both soles flat on the floor, his hands clear of his legs, and it is a still pose', async () => {
    const a = await person(), sole = skins(a.object).filter((s) => /sole|shoe/.test(s.name)), ways = new Map<number, THREE.Vector3[]>();
    for (const pos of [[0, 0], [-0.3, -1.7], [2.75, 2.1], [-0.1, 0.75], [-3, 1], [1.2, -2.6]] as [number, number][]) {
      a.setPose(pose({ pos })); a.tick(10);
      const hands = ['hand_l', 'hand_r'].map((n) => a.object.worldToLocal(bone(a.object, n)));
      ways.set(wayToStand(pos), hands);
      expect(Math.abs(Math.min(...points(sole, 3).map((p) => p.y))), `${pos}`).toBeLessThan(0.012);
      expect(a.tick(1 / 60), `${pos}: nothing moves`).toBe(false);
    }
    expect([...ways.keys()].sort()).toEqual([0, 1, 2]);
    const [hip, other, loose] = [0, 1, 2].map((k) => ways.get(k)!) as [THREE.Vector3[], THREE.Vector3[], THREE.Vector3[]];
    expect(hip[1]!.y).toBeGreaterThan(hip[0]!.y + 0.08); // the right hand at the hip
    for (const [l, r] of [other, loose]) { expect(r!.x - l!.x).toBeGreaterThan(0.35); expect(Math.max(l!.y, r!.y)).toBeLessThan(0.95); } // each at its side, hanging
  });
  it('no hand and no sleeve goes into his body, in any of the three ways he stands', async () => {
    for (const pos of [[-0.3, -1.7], [2.75, 2.1], [0, 0]] as [number, number][]) {
      const a = await person(), body: [THREE.Vector3, THREE.Vector3][] = [], arms: THREE.Vector3[] = [];
      a.setPose(pose({ pos })); a.tick(10);
      for (const { m, name } of skins(a.object).filter((s) => /^(sweater|rib|jeans|skin)$/.test(s.name))) {
        const { position: p, normal: n, skinIndex: on, skinWeight: much } = m.geometry.attributes as Record<string, THREE.BufferAttribute>;
        for (let i = 0; i < p!.count; i++) {
          const most = [0, 1, 2, 3].reduce((b, k) => (much!.getComponent(i, k) > much!.getComponent(i, b) ? k : b), 0), of = m.skeleton.bones[on!.getComponent(i, most)]!.name, at = m.localToWorld(m.getVertexPosition(i, new THREE.Vector3()));
          if (/^(hand|index|middle|ring|pinky|thumb|lowerarm)/.test(of)) arms.push(at);
          else if (/^(pelvis|spine|thigh)/.test(of) && name !== 'skin') body.push([at, m.localToWorld(m.applyBoneTransform(i, new THREE.Vector3().fromBufferAttribute(p!, i).addScaledVector(new THREE.Vector3().fromBufferAttribute(n!, i), 0.01))).sub(at).normalize()]);
        }
      }
      expect(arms.length).toBeGreaterThan(3000);
      let inside = 0;
      for (const v of arms.filter((_, i) => i % 4 === 0)) {
        let near = 0.08, deep = 0;
        for (const [b, out] of body) { const far = b.distanceTo(v); if (far < near) { near = far; deep = -v.clone().sub(b).dot(out); } }
        if (deep > 0.004) inside++;
      }
      expect(inside, `way ${wayToStand(pos)}`).toBeLessThan(4); // of 950
    }
  });
  it('keeps the way he stands until he walks on: standing, he never changes over', async () => {
    const stand = { pos: [0, 0], heading: 0, turn: 0, speed: 0, phase: 0, anim: 'idle', look: { yaw: 0, pitch: 0 } } as const;
    let m = moveOn(AT_REST, { ...stand, pos: [0, 0] }, 10, PERSON_LEGS).moving;
    expect(m.stand).toBe(wayToStand([0, 0]));
    m = moveOn(m, { ...stand, pos: [0.95, 0] }, 1 / 60, PERSON_LEGS).moving; // pushed by a change of the plan
    expect(m.stand).toBe(wayToStand([0, 0]));
    for (let i = 0; i < 60; i++) m = moveOn(m, { ...stand, pos: [0.95, -i / 45], speed: 1.33, phase: (i / 60) % 1, anim: 'walk' }, 1 / 60, PERSON_LEGS).moving;
    expect(m.stand).toBe(wayToStand([0.95, -59 / 45]));
  });
  it('wears cloth of one colour: no light or shade is painted on his jeans, and hardly any on his sweater', async () => {
    for (const { m, name } of skins((await person()).object).filter((s) => /^(jeans|sweater|rib)$/.test(s.name))) {
      const c = m.geometry.getAttribute('color'), all = Array.from({ length: c.count }, (_, i) => c.getX(i));
      expect(Math.min(...all), name).toBeGreaterThan(0.75);
    }
  });
  it('is never a black shape: each colour of his gives a little light, dark cloth and hair more, without a glow of another colour', async () => {
    for (const { m, name } of skins((await person()).object)) {
      const x = m.material as THREE.MeshStandardMaterial;
      expect(x.emissive.getHex(), name).toBe(x.color.getHex());
      expect(x.emissiveMap, name).toBe(x.map);
      expect(x.emissiveIntensity, name).toBeGreaterThan(0.04); expect(x.emissiveIntensity, name).toBeLessThan(/hair|fade|jeans/.test(name) ? 0.25 : 0.1);
    }
  });
  it('keeps light off himself: less right under his hem, between his thighs and down at the floor, all of it on his shoulders', async () => {
    const a = await person(), at: Record<string, [THREE.Vector3, number][]> = {};
    a.setPose(pose()); a.tick(10);
    for (const { m, name } of skins(a.object)) {
      const pit = m.geometry.getAttribute('pit');
      expect(pit.count, name).toBe(m.geometry.getAttribute('position').count);
      const all = points([{ m, name }]).map((p, i): [THREE.Vector3, number] => [p, pit.getX(i)]);
      for (const [, k] of all) { expect(k).toBeGreaterThan(0.05); expect(k).toBeLessThanOrEqual(1); }
      (at[name] ??= []).push(...all);
    }
    const mean = (name: string, from: number, to: number, where = (_: THREE.Vector3) => true) => { const some = at[name]!.filter(([p]) => p.y > from && p.y < to && where(p)); expect(some.length).toBeGreaterThan(5); return some.reduce((n, [, k]) => n + k, 0) / some.length; };
    const legs = mean('jeans', 0.5, 0.78, (p) => p.z > 0.03);
    const top = Math.max(...at.jeans!.map(([p]) => p.y));
    expect(mean('jeans', top - 0.05, top + 0.01)).toBeLessThan(0.8 * legs);
    expect(mean('jeans', 0, 0.12)).toBeLessThan(0.95 * legs);
    expect(mean('sweater', 1.38, 1.5)).toBeGreaterThan(0.85);
  });
  it('his hair thins out over his forehead and before his ears, lies along his head, and keeps his lashes', async () => {
    const [{ m }] = skins((await person()).object).filter((s) => s.name === 'hair') as [Skin], p = m.geometry.getAttribute('position'), pit = m.geometry.getAttribute('pit');
    const all = Array.from({ length: p.count }, (_, i) => ({ x: p.getX(i) * 0.9, y: (p.getY(i) + 1) * 0.9, z: p.getZ(i) * 0.9, much: pit.getX(i) }));
    const mean = (some: typeof all) => { expect(some.length).toBeGreaterThan(10); return some.reduce((n, q) => n + q.much, 0) / some.length; }, front = all.filter((q) => q.z > 0.05);
    expect(mean(front.filter((q) => q.y > 1.74 && q.y < 1.757))).toBeLessThan(0.6);
    expect(mean(front.filter((q) => q.y > 1.78))).toBeGreaterThan(0.95);
    expect(mean(front.filter((q) => q.y < 1.69))).toBe(1); // his lashes
    // From one hair to those round it, on top of his head: none stands up by itself.
    const top = all.filter((q) => q.y > 1.76).map((q) => { const d = [q.x, q.y - 1.69, q.z + 0.005], r = Math.hypot(...d); return { d: d.map((v) => v / r), r }; });
    for (const q of top.filter((_, i) => i % 40 === 0)) { const near = top.filter((o) => q.d.reduce((n, v, k) => n + v * o.d[k]!, 0) > 0.99); expect(q.r - near.reduce((n, o) => n + o.r, 0) / near.length).toBeLessThan(0.005); }
  });
  it('his scalp comes up under the hair on his crown, and no painted hair hangs below his hairline', async () => {
    const all = skins((await person()).object), at = (name: string) => { const p = all.find((s) => s.name === name)!.m.geometry.getAttribute('position'); return Array.from({ length: p.count }, (_, i) => [p.getX(i) * 0.9, (p.getY(i) + 1) * 0.9, p.getZ(i) * 0.9] as const); };
    const round = (some: ReturnType<typeof at>) => some.map(([x, y, z]) => { const d = [x, y - 1.69, z + 0.005], r = Math.hypot(...d); return { d: d.map((v) => v / r), r }; });
    // From his scalp up to the middle one of the locks round it: at 9 mm the room showed through between them.
    const locks = round(at('hair').filter((p) => p[1] > 1.7)), crown = round(at('skin').filter((p) => p[1] > 1.75 && p[2] < 0.01));
    expect(crown.length).toBeGreaterThan(20);
    for (const q of crown) { const off = locks.filter((o) => q.d.reduce((n, v, k) => n + v * o.d[k]!, 0) > 0.985).map((o) => o.r - q.r).sort((a, b) => a - b); expect(off[off.length >> 1]!).toBeLessThan(0.0045); }
    const g = all.find((s) => s.name === 'fade')!.m.geometry, p = at('fade'), ids = Array.from(g.index!.array);
    const low = ids.filter((_, i) => { const t = ids.slice(i - (i % 3), i - (i % 3) + 3); return new Set(t).size === 3 && t.some((k) => p[k]![1] < 1.754 && p[k]![2] > 0.051); });
    expect(low).toEqual([]);
  });
  it('one shader for all of him: chance decides each hair in the still view, by its picture number, and light runs round skin only', async () => {
    const made = skins((await person()).object).filter((s) => s.name !== 'eye').map(({ m, name }) => {
      const s = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
      (m.material as THREE.Material).onBeforeCompile(s as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
      return { name, s };
    });
    expect(new Set(made.map(({ s }) => s.fragmentShader)).size).toBe(1);
    for (const { name, s } of made) { expect(s.uniforms.still_, name).toBe(lt.ltShade); expect(s.uniforms.uneven!.value, name).toBe(name === 'skin' ? 1 : 0); expect(s.uniforms.ends!.value, name).toBe(name === 'hair' ? 1 : 0); }
    expect(made[0]!.s.fragmentShader).toContain('#define RE_Direct personDirect');
    expect(made[0]!.s.fragmentShader).not.toContain('#include <alphatest_fragment>');
  });
  it('is light enough for a phone: under 50 000 triangles, under 1.3 MB on the way, and his hair is cut out, not see-through; only the short hairs painted on his skin get thinner softly', async () => {
    const all = skins((await person()).object);
    expect(all.reduce((n, { m }) => n + m.geometry.index!.count / 3, 0)).toBeLessThan(50_000);
    for (const { m, name } of all) {
      const { transparent, alphaTest, alphaToCoverage } = m.material as THREE.Material, hair = /hair|fade/.test(name), fades = name === 'fade';
      expect([transparent, alphaTest > 0, alphaToCoverage], name).toEqual([fades, hair, false]); // soft edges left light specks all over his hair
    }
    expect(readFileSync(`${root}/public${PERSON_FILE.full}`).length).toBeLessThan(1_300_000);
    expect(readFileSync(`${root}/public${PERSON_FILE.small}`).length).toBeLessThan(850_000);
    expect(readFileSync(`${root}/public/assets/person/CREDITS.txt`).length).toBeGreaterThan(300);
  });
  it('a file that is broken, or lacks a picture, is no person at all', async () => {
    const ok = globalThis.fetch;
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 404 }));
    await expect(loadPerson(PERSON_FILE.full)).rejects.toThrow();
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(12) }));
    await expect(loadPerson(PERSON_FILE.full)).rejects.toThrow();
    vi.stubGlobal('fetch', ok);
    const bitmap = globalThis.createImageBitmap;
    vi.stubGlobal('createImageBitmap', async () => { throw new Error('no picture'); });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(loadPerson(PERSON_FILE.full)).rejects.toThrow();
    vi.stubGlobal('createImageBitmap', bitmap);
  });
});
