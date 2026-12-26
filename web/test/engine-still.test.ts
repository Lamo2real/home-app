/** The still view always begins and always ends (docs/LIVE-SUN.md "A still view gets better", "A slow device"; src/engine/light/still.ts). */
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerMaterial } from '../src/engine/light';
import { MOODS } from '../src/engine/light/moods';
import { PACE, Pace } from '../src/engine/light/pace';
import { StillView, sunWide, type StillHost } from '../src/engine/light/still';

/** A graphics card that says it is done with a batch `busy` ms after it got it. */
function card(busy: () => number, size: [number, number] = [400, 300]) {
  const sent = new Map<object, number>();
  const gl = {
    SYNC_GPU_COMMANDS_COMPLETE: 1, SYNC_STATUS: 2, SIGNALED: 3, TEXTURE0: 4, flush() {},
    fenceSync() { const f = {}; sent.set(f, performance.now() + busy()); return f; },
    deleteSync(f: object) { sent.delete(f); },
    getSyncParameter: (f: object) => (performance.now() >= sent.get(f)! ? 3 : 0),
  };
  const renderer = {
    getContext: () => gl, getDrawingBufferSize: (v: THREE.Vector2) => v.set(...size), setRenderTarget() {}, render() {}, clear() {}, compile() {},
    copyFramebufferToTexture() {}, getClearAlpha: () => 0, getClearColor: (c: THREE.Color) => c, setClearColor() {},
    state: { activeTexture() {} }, shadowMap: { needsUpdate: false }, autoClear: true, toneMappingExposure: 1,
  };
  const box = () => new THREE.Box3(new THREE.Vector3(-4, 0, -4), new THREE.Vector3(4, 3, 4));
  const host = {
    renderer, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), sun: new THREE.DirectionalLight(),
    sky: { wallSky: new THREE.Color(), groundLight: new THREE.Color(), toward: (_d: THREE.Vector3, c: THREE.Color) => c },
    mood: () => MOODS.afternoon, toSun: () => new THREE.Vector3(0.3, 0.8, 0.5).normalize(), place: () => 'outside', boxes: () => ({ sky: box(), sun: box() }),
    fixtures: () => [], windows: () => [], lid: () => null, things: () => [], restWalls() {}, reducedMotion: () => true, warmer: { step: () => false, took() {} },
  } as unknown as StillHost;
  return host;
}
/** Frames, one every 16 ms, until it says there is no more to do. */
async function run(still: StillView, most = 200_000) {
  for (let t = 0; t < most; t += 16) { await vi.advanceTimersByTimeAsync(16); if (!still.step()) return t; }
  throw new Error('it never ended');
}

describe('the still view', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('waits for a graphics card that is busy with something else, and is finished all the same', async () => {
    let n = 0;
    const tooSlow = vi.fn(), still = new StillView(card(() => (n++ < 3 ? 3000 : 5)), 48, tooSlow);
    still.begin();
    await run(still);
    expect(tooSlow).not.toHaveBeenCalled();
    expect(still.done).toBe(true);
    expect(still.n).toBe(48);
  });

  it('on a machine that is busy all the time every picture is made, one at a time with a moment between them', async () => {
    let last = 0, least = Infinity;
    const tooSlow = vi.fn(), host = card(() => 300), gl = host.renderer.getContext() as unknown as { fenceSync: () => object }, send = gl.fenceSync.bind(gl);
    const still = new StillView(host, 128, tooSlow);
    gl.fenceSync = () => { if (still.n > 8) least = Math.min(least, performance.now() - last); last = performance.now(); return send(); };
    still.begin();
    expect(await run(still)).toBeLessThan(90_000);
    expect(tooSlow).not.toHaveBeenCalled();
    expect(still.n).toBe(128);
    expect(least).toBeGreaterThanOrEqual(400);
  });

  it('a device that takes most of a second for each picture is given up after a few of them, not at the end', async () => {
    const tooSlow = vi.fn(), still = new StillView(card(() => 800), 128, tooSlow);
    still.begin();
    expect(await run(still)).toBeLessThan(10_000);
    expect(tooSlow).toHaveBeenCalledTimes(1);
  });

  // What is a finished picture (a photo out of the window) keeps its own colours only if the curve can tell it by the alpha.
  it('has a finished picture take its share out of the alpha while the light is added up, and gives it back as it was', async () => {
    const host = card(() => 5), seen = new Set<string>();
    const shape = (finished: boolean) => new THREE.Mesh(new THREE.PlaneGeometry(), registerMaterial(new THREE.MeshBasicMaterial({ toneMapped: false }), { outside: false, finished }));
    const photo = shape(true), wall = shape(false);
    host.scene.add(photo, wall);
    const how = () => [photo, wall].map((m) => (m.material.blending === THREE.CustomBlending && m.material.blendDstAlpha === THREE.OneMinusSrcAlphaFactor ? 'out' : 'as ever')).join(', ');
    Object.assign(host.renderer, { render: (scene: unknown) => { if (scene === host.scene) seen.add(how()); } });
    const still = new StillView(host, 48, vi.fn());
    still.begin();
    await run(still);
    expect([...seen]).toContain('out, as ever');
    expect(how()).toBe('as ever, as ever');
  });

  it('by day the sun keeps its own size in a room, so its patch has the window’s shape; the moon stays soft', () => {
    expect(sunWide(0.3, true, 1)).toBeCloseTo(0.3);
    expect(sunWide(0.3, true, 0)).toBeGreaterThan(3);
    expect(sunWide(4, false, 0)).toBe(4);
  });

  // With Reduce motion no picture is shown on the way, and showing one is what aimed the renderer at the canvas again. It was left
  // aimed at the sum: a tour opened meanwhile drew its rooms where nobody saw them (docs/LIVE-SUN.md "A still view gets better").
  it.each([true, false])('between two frames the renderer draws onto the screen, also when something else comes then (Reduce motion %s)', async (reduced) => {
    const host = card(() => 5);
    let target: unknown = null;
    Object.assign(host.renderer, { setRenderTarget: (t: unknown) => { target = t; } });
    host.reducedMotion = () => reduced;
    const still = new StillView(host, 48, vi.fn());
    still.begin();
    for (let more = true, steps = 0; more && steps < 1000; steps++) {
      await vi.advanceTimersByTimeAsync(16);
      more = still.step();
      expect(target).toBeNull();
    }
    expect(still.done).toBe(true);
    still.dispose();
  });

  it('once it is done only the picture on the screen is kept, and that one can be put back or begun again from', async () => {
    const drop = vi.spyOn(THREE.WebGLRenderTarget.prototype, 'dispose'), copy = vi.fn(), host = card(() => 5);
    (host.renderer as unknown as { copyFramebufferToTexture: () => void }).copyFramebufferToTexture = copy;
    const still = new StillView(host, 48, vi.fn());
    still.begin();
    await run(still);
    expect(copy).toHaveBeenCalledTimes(2); // the plain picture, and the finished one
    drop.mockClear();
    await vi.advanceTimersByTimeAsync(1000);
    expect(drop.mock.instances.some((t) => (t as unknown as THREE.WebGLRenderTarget).texture.type === THREE.HalfFloatType && !(t as unknown as THREE.WebGLRenderTarget).depthBuffer)).toBe(true); // the sum
    expect(still.redraw()).toBe(true);
    still.begin(true);
    expect(copy).toHaveBeenCalledTimes(2); // it stays on the screen: nothing to copy
    await run(still);
    expect(still.done).toBe(true);
    drop.mockRestore();
  });

  it('on a device that is far too slow the plain view is asked for again each time, and after two tries it is left alone for a while', async () => {
    const tooSlow = vi.fn(), still = new StillView(card(() => 60_000), 48, tooSlow);
    for (let i = 1; i <= 2; i++) {
      expect(still.resigned).toBe(false);
      still.begin();
      expect(still.running).toBe(true);
      await run(still);
      expect(tooSlow).toHaveBeenCalledTimes(i);
      expect(still.done || still.running).toBe(false);
    }
    expect(still.resigned).toBe(true);
    still.begin();
    expect(still.running).toBe(false); // the plain view stays: nothing is drawn
    await vi.advanceTimersByTimeAsync(31_000);
    still.begin();
    expect(still.running).toBe(true);
    still.dispose();
  });
});

describe('a slow device’s picture that stands still', () => {
  it('has every point the screen has, and only what moves has fewer', () => {
    const pace = new Pace(() => {}, 2);
    expect(pace.points).toBe(PACE[2]!.points);
    expect(pace.still(true)).toBe(true); // drawn once more, in its full size
    expect(pace.points).toBe(1);
    expect(pace.still(true)).toBe(false); // and then nothing more
    pace.worst();
    expect(pace.points).toBe(1);
    expect(pace.still(false)).toBe(true);
    expect(pace.points).toBe(PACE.at(-1)!.points);
  });

  it('a machine that was only busy is back at its full pace from the next picture on; a slow one stays where it is', () => {
    const to = vi.fn(), pace = new Pace(to);
    pace.worst();
    expect(pace.level).toBe(PACE.length - 1);
    expect(pace.still(true)).toBe(true);
    expect(pace.level).toBe(PACE.length - 1); // the shorter still view is not there yet
    pace.finished(false);
    pace.still(true);
    expect(pace.level).toBe(PACE.length - 1); // it came, and slowly
    pace.finished(true);
    expect(pace.level).toBe(PACE.length - 1); // never while the picture stands still
    expect(pace.still(true)).toBe(true); // another picture, a cut or a move
    expect(pace.level).toBe(0);
    expect(pace.still(true)).toBe(false);
    expect(to).toHaveBeenCalledTimes(2);
    // Given up again and again: the device is slow.
    for (let i = 0; i < 5; i++) { pace.worst(); pace.finished(true); pace.still(false); }
    expect(pace.level).toBe(PACE.length - 1);
  });

  it('says whether its pictures came easily', async () => {
    vi.useFakeTimers({ toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout'] });
    try {
      for (const [ms, easily] of [[5, true], [400, false]] as const) {
        const host = card(() => ms), finished = vi.fn(), still = new StillView(Object.assign(host, { finished }), 48, vi.fn());
        still.begin();
        await run(still);
        expect(finished).toHaveBeenCalledWith(easily);
        still.dispose();
      }
    } finally { vi.useRealTimers(); }
  });

  it('a quick device never changes the size of its picture', () => {
    const pace = new Pace(() => {});
    expect([true, false, true].map((on) => pace.still(on))).toEqual([false, false, false]);
  });
});
