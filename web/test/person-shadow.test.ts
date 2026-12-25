/** Your own shadow while you walk in the sun (docs/WALK.md "Cheap"; src/engine/person-shadow.ts): what is drawn again and when. That the picture is the same to the pixel was checked in Chromium and WebKit. */
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { slimShadow } from '../src/engine/light/still';
import { FigureShadow } from '../src/engine/person-shadow';

/** A renderer that writes down what is drawn: the whole scene with the shadows (when due), or something into a map. */
function setup({ able = true, type = THREE.PCFShadowMap as THREE.ShadowMapType } = {}) {
  const log: string[] = [], scene = new THREE.Scene(), sun = new THREE.DirectionalLight(), figure = new THREE.Group();
  const cloth = new THREE.MeshStandardMaterial(), sheet = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, alphaTest: 0.3, map: new THREE.Texture() });
  const body = new THREE.Mesh(new THREE.BoxGeometry(), cloth), hair = new THREE.Mesh(new THREE.BoxGeometry(), sheet), shade = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial());
  body.castShadow = hair.castShadow = sun.castShadow = true;
  figure.add(body, hair, shade);
  scene.add(sun, figure);
  let target: THREE.WebGLRenderTarget | null = null;
  const gl = { READ_FRAMEBUFFER: 1, DRAW_FRAMEBUFFER: 2, COLOR_BUFFER_BIT: 4, DEPTH_BUFFER_BIT: 8, NEAREST: 9, blitFramebuffer: () => log.push('copy') }, bound: Record<number, unknown> = {};
  const kept: THREE.WebGLRenderTarget[] = [];
  const worn: { side: THREE.Side; cutOut: boolean }[] = [];
  const r = {
    shadowMap: { needsUpdate: false, type }, autoClear: true,
    getRenderTarget: () => target, setRenderTarget: (t: THREE.WebGLRenderTarget | null) => { target = t; },
    render(o: THREE.Object3D) {
      if (target) {
        log.push('figure alone');
        worn.length = 0;
        for (const m of [body, hair]) worn.push({ side: (m.material as THREE.Material).side, cutOut: !!(m.material as THREE.Material).alphaTest });
        expect([o, r.autoClear, shade.visible, (body.material as THREE.Material).type]).toEqual([figure, false, false, 'MeshDepthMaterial']);
        return;
      }
      if (r.shadowMap.needsUpdate) { log.push(figure.visible ? 'all of it' : 'home alone'); sun.shadow.map ??= new THREE.WebGLRenderTarget(64, 64); r.shadowMap.needsUpdate = false; }
    },
    ...(able ? { properties: { get: () => ({ __webglFramebuffer: {} }) }, getContext: () => gl, initRenderTarget: (t: THREE.WebGLRenderTarget) => { kept.push(t); }, state: { bindFramebuffer: (at: number, f: unknown) => { bound[at] = f; } } } : {}),
  };
  const own = new FigureShadow(r as unknown as THREE.WebGLRenderer, scene, sun, figure), camera = new THREE.PerspectiveCamera();
  /** One drawn frame. */
  const frame = (moved: boolean, there: boolean) => { log.length = 0; own.update(moved, there, camera); r.render(scene); return [...log]; };
  return { r, sun, figure, body, hair, cloth, sheet, shade, own, frame, bound, worn, kept };
}

describe('your shadow', () => {
  it('the home once without you, then only you for every step', () => {
    const { frame, r } = setup();
    r.shadowMap.needsUpdate = true;
    expect(frame(true, true)).toEqual(['home alone', 'copy', 'copy', 'figure alone']);
    for (let i = 0; i < 5; i++) expect(frame(true, true)).toEqual(['copy', 'figure alone']);
    expect(frame(false, true)).toEqual([]); // standing still
  });
  it('is gone with the step that takes you out of the sun', () => {
    const { frame } = setup();
    frame(true, true);
    expect(frame(true, false)).toEqual(['copy']);
    expect(frame(false, false)).toEqual([]);
  });
  it('whatever has the home drawn again, a sky or a door, the kept shadows are old', () => {
    const { frame, r } = setup();
    frame(true, true);
    r.shadowMap.needsUpdate = true;
    expect(frame(false, true)).toEqual(['home alone', 'copy', 'copy', 'figure alone']); // you did not move, and still have one
    r.shadowMap.needsUpdate = true;
    expect(frame(false, false)).toEqual(['all of it']); // in the shade: as without you
    expect(frame(true, true)).toEqual(['home alone', 'copy', 'copy', 'figure alone']);
    // Somebody else drew them meanwhile (a warm-up): not to be trusted either.
    r.shadowMap.needsUpdate = true;
    r.render(new THREE.Scene());
    expect(frame(true, true)[0]).toBe('home alone');
  });
  it('leaves everything as it was: clothes, what shows, and where three.js draws and reads', () => {
    const { frame, r, body, hair, cloth, sheet, shade, figure, bound, worn } = setup();
    frame(true, true);
    expect([body.material, hair.material]).toEqual([cloth, sheet]);
    expect([body.visible, hair.visible, shade.visible, figure.visible, r.autoClear, r.getRenderTarget()]).toEqual([true, true, true, true, true, null]);
    expect(bound).toEqual({ 1: null, 2: null });
    // The far side of a closed shape, both sides of a sheet, and hair cut out by its picture: as three.js would.
    expect(worn).toEqual([{ side: THREE.BackSide, cutOut: false }, { side: THREE.DoubleSide, cutOut: true }]);
  });
  it('is kept with the same kind of depth as the sun\'s own map: WebGL copies onto no other kind', () => {
    const { frame, sun, kept } = setup();
    slimShadow(sun);
    frame(true, true);
    expect(kept[0]!.depthTexture?.type).toBe(THREE.UnsignedShortType);
    expect(kept[0]!.depthTexture).not.toBe(sun.shadow.map!.depthTexture);
  });
  it('a map of another size is kept anew', () => {
    const { frame, r, sun } = setup();
    frame(true, true);
    sun.shadow.map = new THREE.WebGLRenderTarget(128, 128);
    r.shadowMap.needsUpdate = true;
    expect(frame(true, true)).toEqual(['home alone', 'copy', 'copy', 'figure alone']);
  });
  it('where it can’t be done so, all of it is drawn again', () => {
    for (const o of [{ able: false }, { type: THREE.VSMShadowMap }]) {
      const { frame } = setup(o);
      expect(frame(true, true)).toEqual(['all of it']);
      expect(frame(false, true)).toEqual([]);
    }
    // And if it ever goes wrong half-way.
    const { frame, r, figure } = setup(), warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    frame(true, true);
    r.properties!.get = () => { throw new Error('gone'); };
    expect(frame(true, true)).toEqual(['all of it']);
    expect([figure.visible, warn.mock.calls.length]).toEqual([true, 1]);
    warn.mockRestore();
  });
  it('gives the renderer back as it was', () => {
    const { r, own } = setup();
    own.dispose();
    r.shadowMap.needsUpdate = true;
    expect(Object.getOwnPropertyDescriptor(r.shadowMap, 'needsUpdate')).toMatchObject({ value: true, writable: true });
  });
  it('is made ready before you come in: each thing drawn once onto a small map, and you are dressed again after', async () => {
    const { r, own, figure, body, hair, shade, cloth, sheet } = setup(), onto: unknown[] = [];
    Object.assign(r, { compile: () => new Set(), render: () => { onto.push([r.getRenderTarget()!.width, ...[body, hair, shade].filter((m) => m.visible).map((m) => (m.material as THREE.Material).type)]); } });
    let n = 0;
    await own.prepare(figure, () => true, async (one) => { do n++; while (one()); });
    expect([n, onto]).toEqual([2, [[4, 'MeshDepthMaterial'], [4, 'MeshDepthMaterial']]]);
    expect([body.material, hair.material, body.visible, hair.visible, r.getRenderTarget()]).toEqual([cloth, sheet, true, true, null]);
  });
});
