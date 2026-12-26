/** A machine without a graphics card: the materials are plain colours that look no picture up (docs/MATERIALS.md "Two sizes"). */
import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomHost } from '../src/engine/materials/library';

// What machine this is, is kept for the life of the page: each test takes the materials of a fresh one.
let dressFor: typeof import('../src/engine/materials/library').dressFor;
let startRooms: typeof import('../src/engine/materials/library').startRooms;
let use: typeof import('../src/engine/materials/library').use;
let whole: typeof import('../src/engine/materials/library').whole;
let M: typeof import('../src/engine/materials/palette').M;
beforeEach(async () => {
  vi.resetModules();
  ({ dressFor, startRooms, use, whole } = await import('../src/engine/materials/library'));
  ({ M } = await import('../src/engine/materials/palette'));
});

const solid = () => (Object.entries(M) as [string, THREE.Material][]).filter((e): e is [string, THREE.MeshStandardMaterial] => (e[1] as THREE.MeshStandardMaterial).vertexColors);
const looksUp = (m: THREE.MeshStandardMaterial) => [m.normalMap, m.aoMap, m.roughnessMap, m.metalnessMap].filter(Boolean).length;
/** The colour that shows: the material's own, times the one dot its picture is until the file comes. */
const shows = (m: THREE.MeshStandardMaterial) => {
  const px = (m.map?.image as { width: number; data: Uint8ClampedArray } | undefined);
  return px?.width === 1 ? m.color.clone().multiply(new THREE.Color().setRGB(px.data[0]! / 255, px.data[1]! / 255, px.data[2]! / 255, THREE.SRGBColorSpace)) : m.color.clone();
};

describe('without a graphics card', () => {
  it('every surface keeps the colour and gloss it shows before its pictures come, and looks nothing up', () => {
    const before = new Map(solid().map(([name, m]) => [name, { colour: shows(m), map: m.map }]));
    expect(before.size).toBeGreaterThan(20);
    expect(solid().every(([, m]) => looksUp(m) === 4)).toBe(true);
    dressFor({ plain: true });
    for (const [name, m] of solid()) {
      expect(looksUp(m), name).toBe(0);
      const was = before.get(name)!.colour;
      for (const k of ['r', 'g', 'b'] as const) expect(Math.abs(m.color[k] - was[k]), `${name} ${k}`).toBeLessThan(0.012);
    }
    // Only what is a pattern of its own keeps it: tiles (and what a mirror shows, which is made with it).
    expect(solid().filter(([, m]) => m.map).map(([name]) => name).sort()).toEqual(['stone', 'tile', 'tileBath', 'tileWall']);
    expect(M.tile.map).toBe(before.get('tile')!.map);
    expect([M.herringbone.roughness, M.metal.roughness, M.metal.metalness, M.trim.roughness]).toEqual([0.62, 0.42, 0.7, 0.42]);
  });

  it('what is made later is plain from the start, and nothing is fetched', () => {
    dressFor({ plain: true }); // (the engine has said what machine this is)
    const lamp = whole(new THREE.MeshStandardMaterial({ color: '#c0ffee', roughness: 0.3 }));
    expect([lamp.map, lamp.vertexColors, looksUp(lamp), lamp.color.getHexString(), lamp.roughness]).toEqual([null, true, 0, 'c0ffee', 0.3]);
    let asked = 0;
    const real = globalThis.fetch;
    globalThis.fetch = (async () => { asked++; throw new Error('nothing is fetched'); }) as typeof fetch;
    startRooms({ plain: true, small: true, anisotropy: 1, lit: () => false, upload: () => {}, changed: () => {} } satisfies RoomHost);
    use(M.herringbone);
    expect(asked).toBe(0);
    expect(M.chrome.envMap).toBeNull();
    // A second engine on the same machine changes nothing.
    dressFor({ plain: true });
    expect(looksUp(M.herringbone)).toBe(0);
    globalThis.fetch = real;
  });
});
