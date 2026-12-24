/** What the window glass mirrors of the room (docs/WINDOW-VIEWS.md "The glass itself"): the numbers its shader reads. */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Fixture, HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { clearGlass, glassThings, MAX_SHINES, MAX_THINGS, mirrored, reflect, reflectYou, shapeOf } from '../src/engine/light/glass';
import { roomShapes } from '../src/engine/light/rooms';

const layout = demo as unknown as HomeLayout, rooms = roomShapes(layout), things = glassThings(layout, rooms);
const living = rooms.list.findIndex((r) => r.ids.includes('living')), none = rooms.list.map(() => [0, 0, 0] as [number, number, number]);
const row = (k: keyof typeof mirrored, i: number) => [...mirrored[k].value.slice(i * 4, i * 4 + 4)];
const rows = (k: keyof typeof mirrored, n: number) => Array.from({ length: n }, (_, i) => row(k, i));
const lamp = (x: number, z: number, intensity: number) => ({ source: new THREE.Vector3(x, 1.5, z), light: new THREE.PointLight('#ff0000', intensity) });
const middle = (i: number) => { const f = layout.furniture.find((q) => rooms.at(q.position[0], q.position[2]) === i)!; return [f.position[0], f.position[2]] as const; };

describe('the window glass', () => {
  it('knows the furniture, doorways and other windows of every room, each a box the right way round', () => {
    expect(things.length).toBeGreaterThan(20);
    for (const { lo, hi } of things) lo.forEach((v, q) => expect(hi[q]!).toBeGreaterThan(v));
    expect(things.some((t) => t.space === living && t.to !== undefined)).toBe(true);
  });

  it('a piece turned a quarter round lies the other way', () => {
    const sofa = layout.furniture.find((f) => f.kind === 'sofa')!, wide = (rotation: number) => {
      const [t] = glassThings({ ...layout, walls: [], furniture: [{ ...sofa, rotation }] }, rooms).filter((q) => q.to === undefined && q.colour[0] > 0.1);
      return [t!.hi[0] - t!.lo[0], t!.hi[2] - t!.lo[2]] as const;
    };
    expect(wide(90)[0]).toBeCloseTo(wide(0)[1], 5);
    expect(wide(90)[1]).toBeCloseTo(wide(0)[0], 5);
  });

  it('shows the room you stand in first, and nothing of rooms you cannot see into', () => {
    reflect(things, rooms, [], living, none);
    const spaces = rows('lgLow', MAX_THINGS).map((r) => r[3]!).filter(Boolean), near = new Set([living, ...rooms.list[living]!.doors.map((d) => d.to)]);
    expect(spaces[0]).toBe(living + 1);
    expect(spaces.lastIndexOf(living + 1)).toBe(spaces.filter((s) => s === living + 1).length - 1);
    expect(spaces.every((s) => near.has(s - 1))).toBe(true);
  });

  it('has the lamps that are on in it, whatever three.js draws with, and forgets those switched off', () => {
    const [x, z] = middle(living);
    reflect(things, rooms, [lamp(x, z, 2), lamp(x, z, 0), { source: new THREE.Vector3(x, 1, z), light: null }], living, none);
    expect(rows('lgLamp', MAX_SHINES).filter((r) => r[3]! > 0)).toEqual([[expect.closeTo(x, 4), 1.5, expect.closeTo(z, 4), living + 1]]);
    expect(row('lgLight', 0).slice(0, 3)).toEqual([2, 0, 0]);
    reflect(things, rooms, [], living, none);
    expect(rows('lgLamp', MAX_SHINES).every((r) => r[3] === 0)).toBe(true);
  });

  it('knows each lamp by its own shape: a shade on its post, a bowl under the ceiling, only light for a strip', () => {
    const parts = (kind: Fixture['kind']) => { const v = shapeOf({ id: 'x', kind, position: [0, 0, 0] } as Fixture); return { look: Math.floor(v / 100) % 10, wide: Math.floor(v % 100), tall: v % 1 }; };
    expect(parts('floor_lamp')).toEqual({ look: 1, wide: 23, tall: expect.closeTo(0.15, 5) });
    expect(parts('ceiling')).toEqual({ look: 2, wide: 20, tall: expect.closeTo(0.04, 5) });
    expect(parts('pendant').look).toBe(3);
    expect(parts('table_lamp').look).toBe(4);
    expect(shapeOf({ id: 'x', kind: 'strip', position: [0, 0, 0] } as Fixture)).toBe(0);
    // The shader reads it from a 32-bit number.
    for (const kind of ['floor_lamp', 'ceiling', 'pendant'] as const) { const v = shapeOf({ id: 'x', kind, position: [0, 0, 0] } as Fixture); expect(Math.fround(v)).toBeCloseTo(v, 2); }
  });

  it('knows the room’s other windows from its furniture: by day they are bright in it', () => {
    reflect(things, rooms, [], living, none);
    const panes = rows('lgHigh', MAX_THINGS).filter((r) => r[3] === 1).length;
    expect(panes).toBeGreaterThan(0);
    expect(panes).toBeLessThan(rows('lgLow', MAX_THINGS).filter((r) => r[3]! > 0).length);
  });

  it('has curtains beside the windows of the rooms that have them, and none in a bathroom', () => {
    const cloth = things.filter((t) => t.cloth), bath = rooms.list.findIndex((r) => r.ids.includes('bath'));
    expect(cloth.some((t) => t.space === living)).toBe(true);
    expect(cloth.some((t) => t.space === bath)).toBe(false);
  });

  it('a doorway is as light as the room behind it', () => {
    const lit = none.map((_, i) => (i === living ? [0, 0, 0] : [4, 4, 4]) as [number, number, number]), glow = () => rows('lgInk', MAX_THINGS).filter((r) => r[3] === 1).map((r) => r[0]!);
    reflect(things, rooms, [], living, none);
    expect(Math.max(...glow())).toBe(0);
    reflect(things, rooms, [], living, lit);
    expect(Math.max(...glow())).toBeGreaterThan(0.5);
  });

  it('shows you where you stand, or nobody', () => {
    reflectYou([1, -2]);
    expect(row('lgYou', 0)).toEqual([1, -2, expect.closeTo(1.8, 5), 1]);
    reflectYou(null);
    expect(row('lgYou', 0)[3]).toBe(0);
  });

  it('never asks three.js for its lights: the still view puts those away', () => {
    const m = new THREE.MeshStandardMaterial(), shader = { uniforms: {} as Record<string, unknown>, vertexShader: '', fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    clearGlass(m);
    m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
    expect(shader.fragmentShader).toContain('ltGlass(vViewPosition');
    expect(shader.fragmentShader).not.toMatch(/pointLights|NUM_POINT_LIGHTS/);
    expect(shader.uniforms.lgLamp).toBe(mirrored.lgLamp);
  });
});
