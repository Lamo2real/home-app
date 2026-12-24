/** Only the side of a large shape that the camera looks at is drawn (engine/sectors.ts). */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { bySector, run } from '../src/engine/sectors';
import { WalkHide } from '../src/engine/walk-hide';
import { cast, photoWorld } from '../src/lib/photo-rays';

describe('the slices of a shape', () => {
  it('the shortest run holds all that shows, over the end as well', () => {
    const of = (t: string) => run([...t].map((c) => c === 'x'));
    expect(of('..xx.x..')).toEqual([2, 4]);
    expect(of('x......x')).toEqual([7, 2]);
    expect(of('xxxxxxxx')).toEqual([0, 8]);
    expect(of('........')[1]).toBe(0);
  });

  it('draws every triangle in the picture, few others, and all of it for anybody else', () => {
    const parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 400; i++) { const a = i * 2.399, r = 12 + (i % 23); parts.push(new THREE.BoxGeometry(1, 3, 1).translate(Math.cos(a) * r, (i % 7) - 3, Math.sin(a) * r)); }
    const g = mergeGeometries(parts), n = g.index!.count, mesh = new THREE.Mesh(g), camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100), pos = g.getAttribute('position');
    bySector(mesh, 0, 0);
    expect(g.drawRange).toMatchObject({ start: 0, count: n });
    let drawn = 0;
    for (let turn = 0; turn < 12; turn++) {
      camera.position.set(Math.sin(turn) * 2, 0, Math.cos(turn));
      camera.rotation.set(0, turn * 0.55, 0);
      camera.updateMatrixWorld();
      mesh.onBeforeRender(null!, null!, camera, g, null!, null!);
      const { start, count } = g.drawRange, ids = [...g.index!.array].slice(start, start + count), has = new Set<string>();
      for (let t = 0; t < ids.length; t += 3) has.add(ids.slice(t, t + 3).join());
      expect(has.size).toBe(count / 3); // none twice
      drawn += count;
      const p = new THREE.Vector3(), all = g.index!.array;
      for (let t = 0; t < n; t += 3) {
        const shows = [0, 1, 2].some((k) => { p.fromBufferAttribute(pos, all[t + k]!).project(camera); return Math.abs(p.x) < 1 && Math.abs(p.y) < 1 && Math.abs(p.z) < 1; });
        if (shows) expect(has.has([all[t], all[t + 1], all[t + 2]].join())).toBe(true);
      }
      mesh.onAfterRender(null!, null!, camera, g, null!, null!);
      expect(g.drawRange).toMatchObject({ start: 0, count: n });
    }
    expect(drawn / 12 / n).toBeLessThan(0.45);
  });
});

describe('what the outside shows in while you walk', () => {
  it('has every spot of every window you see, and is small in a room with a small one', () => {
    const home = demo as unknown as HomeLayout, world = photoWorld(home), hide = new WalkHide(), camera = new THREE.PerspectiveCamera(60, 0.5, 0.05, 100), ray = new THREE.Vector3();
    let windows = 0, boxes = 0, share = 0;
    for (const room of home.rooms) {
      const xs = room.polygon.map((p) => p[0]), zs = room.polygon.map((p) => p[1]);
      for (let i = 0; i < 24; i++) {
        const x = Math.min(...xs) + (0.15 + 0.7 * ((i * 0.618) % 1)) * (Math.max(...xs) - Math.min(...xs)), z = Math.min(...zs) + (0.15 + 0.7 * ((i * 0.381) % 1)) * (Math.max(...zs) - Math.min(...zs));
        camera.position.set(x, 1.6, z); camera.rotation.set(-0.1, i * 1.1, 0, 'YXZ'); camera.updateMatrixWorld();
        hide.update(home, { objectFor: () => null }, camera.position, []);
        const box = hide.outlook(home, camera, []);
        if (!box) continue;
        boxes++; share += ((box[1] - box[0]) * (box[3] - box[2])) / 4;
        for (let u = -0.98; u < 1; u += 0.07) for (let v = -0.98; v < 1; v += 0.07) {
          ray.set(u, v, 0.5).unproject(camera).sub(camera.position).normalize();
          if (cast(world, [x, 1.6, z], [ray.x, ray.y, ray.z]).what !== 'window') continue;
          windows++;
          expect(u >= box[0] && u <= box[1] && v >= box[2] && v <= box[3], `${room.id} ${i}: ${u},${v} in ${box}`).toBe(true);
        }
      }
    }
    expect(windows).toBeGreaterThan(500);
    expect(boxes).toBeGreaterThan(60);
    expect(share / boxes).toBeLessThan(0.5);
  });
});
