/** The line round the lamp you can switch (docs/WALK.md "Lamps"; src/engine/walk-outline.ts). What it looks like was checked by eye. */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { partsOf, WalkOutline } from '../src/engine/walk-outline';

function lamp() {
  const g = new THREE.Group(), shade = new THREE.Mesh(new THREE.SphereGeometry(), new THREE.MeshStandardMaterial({ transparent: true })), foot = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({ blending: THREE.AdditiveBlending, transparent: true }));
  pool.userData.decor = true;
  g.add(shade, foot, pool, new THREE.PointLight());
  g.position.set(2, 0, 1);
  g.updateMatrixWorld(true);
  return { g, shade, foot, pool };
}
function setup() {
  const drawn: { meshes: number; clears: boolean; colours: number[] }[] = [];
  let cleared = 0;
  const r = {
    autoClear: true, getSize: (v: THREE.Vector2) => v.set(1000, 500), clearStencil: () => { cleared++; },
    render(o: THREE.Object3D) { drawn.push({ meshes: o.children.length, clears: r.autoClear, colours: [...new Set(o.children.map((c) => ((c as THREE.Mesh).material as THREE.ShaderMaterial)))].map((m) => m.uniforms.colour!.value.w as number) }); },
  };
  const line = new WalkOutline(r as unknown as THREE.WebGLRenderer), camera = new THREE.PerspectiveCamera();
  return { line, drawn, r, draw: (now: number, instant = false) => line.draw(camera, now, instant), cleared: () => cleared, root: (line as unknown as { root: THREE.Group }).root };
}

describe('the line round a lamp', () => {
  it('goes round its solid parts, not its glow on the floor', () => {
    const { g, shade, foot } = lamp();
    expect(partsOf(g)).toEqual([shade, foot]);
    foot.visible = false;
    expect(partsOf(g)).toEqual([shade]);
  });
  it('comes in about a tenth of a second and then costs no frames; goes as fast; with no lamp nothing is drawn', () => {
    const { line, draw, drawn } = setup(), { g } = lamp();
    expect([draw(0), drawn.length, line.shows]).toEqual([false, 0, false]);
    expect(line.show(g)).toBe(true);
    let n = 0;
    while (draw(1000 + 16 * n) && n < 50) n++;
    expect(n).toBeGreaterThan(5); expect(n).toBeLessThan(10);
    expect(line.shown).toBe(1);
    expect(line.show(g)).toBe(false); // the same lamp: nothing new
    expect(draw(5000)).toBe(false);
    expect(line.show(null)).toBe(true);
    n = 0;
    while (draw(6000 + 16 * n) && n < 50) n++;
    expect(n).toBeLessThan(10);
    expect([line.shown, line.shows]).toEqual([0, false]);
    const before = drawn.length;
    draw(9000);
    expect(drawn).toHaveLength(before);
  });
  it('is there at once with Reduce Motion', () => {
    const { line, draw } = setup();
    line.show(lamp().g);
    expect([draw(0, true), line.shown]).toEqual([false, 1]);
    line.show(null);
    expect([draw(16, true), line.shown]).toEqual([false, 0]);
  });
  it('is drawn over the picture, which stays; the line stands where the lamp stands, as wide on every screen', () => {
    const { line, draw, drawn, r, cleared, root } = setup(), { g, shade } = lamp();
    line.show(g);
    draw(0, true);
    expect(drawn.at(-1)).toMatchObject({ meshes: 2 * 3, clears: false });
    expect([r.autoClear, cleared()]).toEqual([true, 1]);
    for (const o of root.children.slice(0, 3)) expect(o.matrixWorld.equals(shade.matrixWorld)).toBe(true);
    const wide = ((root.children[1] as THREE.Mesh).material as THREE.ShaderMaterial).uniforms.aside!.value as THREE.Vector2;
    expect([wide.x * 500, wide.y * 250]).toEqual([2, 2]); // px
  });
  it('stops where you or a chair stand in front of the lamp: it is not printed on your back', () => {
    const { line, root } = setup();
    line.show(lamp().g);
    expect(root.children.every((o) => ((o as THREE.Mesh).material as THREE.Material).depthTest)).toBe(true);
  });
  it('is made ready once, unseen; not while a line shows', () => {
    const { line, draw, drawn } = setup(), a = lamp(), camera = new THREE.PerspectiveCamera();
    line.warm(a.g, camera);
    expect([drawn.length, line.shows, line.shown]).toEqual([1, false, 0]);
    line.warm(a.g, camera);
    expect(drawn).toHaveLength(1);
    const other = setup();
    other.line.show(a.g);
    other.draw(0, true);
    other.line.warm(lamp().g, camera);
    expect([other.drawn.length, other.line.shown]).toEqual([1, 1]);
    expect(draw(0)).toBe(false);
  });
  it('a lamp Hue can’t reach has a dull one; another lamp gets its own from the start', () => {
    const { line, draw, root } = setup(), a = lamp(), b = lamp();
    const colour = () => ((root.children[1] as THREE.Mesh).material as THREE.ShaderMaterial).uniforms.colour!.value as THREE.Vector4;
    line.show(a.g);
    draw(0, true);
    const bright = colour().x;
    expect(line.show(a.g, false)).toBe(true);
    draw(16, true);
    expect(colour().x).toBeLessThan(bright);
    line.show(b.g);
    expect(line.shown).toBe(0);
    line.drop();
    expect([line.shows, root.children.length]).toEqual([false, 0]);
  });
});
