/** The house's materials and their pictures (docs/BUILDING.md "Materials"). */
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { groundMaterial, houseUniforms, paneMaterial, shadowMaterial, wallMaterial } from '../src/engine/house/material';
import { SunMap } from '../src/engine/house/sun-map';
import { HousePictures, PICTURED, pictureUrl } from '../src/engine/house/pictures';
import { drawPlain } from '../src/engine/light/no-card';
import { DEMO_HOUSE } from '../src/engine/house/demo-house';
import { HOUSE_KINDS } from '../src/lib/house-spec';

// The tests run in Node; the web code has no Node types on purpose.
const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as { readFileSync(path: string): Uint8Array };
const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();

const materials = Object.values(DEMO_HOUSE.materials), windows = Object.values(DEMO_HOUSE.windows);
const pictures = () => new HousePictures(materials.map((m) => m.kind), false, 1);
/** The shader as three would hand it over, after the material has changed it. */
function patched(m: THREE.Material, lib: keyof typeof THREE.ShaderLib) {
  const from = THREE.ShaderLib[lib]!, s = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: from.vertexShader, fragmentShader: from.fragmentShader };
  m.onBeforeCompile(s as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
  return s;
}

describe('the shaders', () => {
  const u = houseUniforms(materials, windows, pictures(), -9);

  // A line of three's shader that is no longer there would leave a change out without a word.
  it.each<[string, THREE.Material, string[], string[]]>([
    ['walls', wallMaterial(u), ['vHsMat = hsMat.x', 'hsSink(transformed.y)', 'attribute vec4 hsMat', 'if (hsOut > 0.5 && (hsMat.z > 1.5 || hsHidden(hsMat.w))) transformed = vec3(0.0, -1e4, 0.0);', 'uniform uint hsBehind[8];'], ['hsSurface();\ndiffuseColor.rgb = hsColour;', 'float roughnessFactor = hsRough;', 'float metalnessFactor = hsMetal;', 'normal = normalize(mix(hsBumped(normal)', 'reflectedLight.indirectDiffuse *= hsOpen;', '#if 0 && ( NUM_POINT_LIGHTS > 0 )', 'gl_FragColor.a = hsFade;', `uniform vec4 hsMatA[HS_MATS];`]],
    ['openings', paneMaterial(u), ['vHwAt = hsWin; vHwInfo = hsInfo;', 'hsSink(transformed.y)', 'attribute vec4 hsWin', 'if (hsOut > 0.5 && hsInfo.w > 1.5) transformed = vec3(0.0, -1e4, 0.0);'], ['hw = hwLook();\ndiffuseColor.rgb = hw.colour;', 'float roughnessFactor = hw.rough;', 'totalEmissiveRadiance += hw.glow;', 'material.specularColor *= 1.0 - hw.glass;', '#if 0 && ( NUM_POINT_LIGHTS > 0 )', 'gl_FragColor.a = hsFade;']],
    ['ground', groundMaterial(u, { color: '#777777' }, 'ground'), ['vHsP = (modelMatrix'], ['diffuseColor.rgb *= 0.78', 'hsStreet(vHsP, vHsN)', '#if 0 && ( NUM_POINT_LIGHTS > 0 )']],
    ['yard', groundMaterial(u, { vertexColors: true }, 'yard'), ['vHsP = (modelMatrix', 'vHsKind = hsKind'], ['flat varying float vHsKind', 'hsStreet(vHsP, vHsN)', '#if 0 && ( NUM_POINT_LIGHTS > 0 )']],
  ])('has every change of the %s in it', (_, m, vertex, fragment) => {
    const s = patched(m, 'standard');
    for (const t of vertex) expect(s.vertexShader).toContain(t);
    for (const t of fragment) expect(s.fragmentShader).toContain(t);
    expect(s.fragmentShader).not.toMatch(/HS_MAT_COUNT|HS_WIN_COUNT|HS_LAYERS/);
    expect(s.uniforms.hsCut).toBe(u.hsCut); // one set of numbers for all of them
    // One name, one thing: a second one outside a function keeps the whole shader from being made, and only a real graphics card says so.
    for (const code of [s.vertexShader, s.fragmentShader]) {
      const names = code.split('\n').filter((l) => /^(uniform|varying|attribute|(vec[234]|float|int|bool) \w+;)/.test(l)).join('\n').matchAll(/(?:uniform|varying|attribute|^|; ?)\s*(?:(?:highp|mediump|lowp) )?(?:vec[234]|float|u?int|bool|mat[234]|sampler\w+) (hs\w+|vH\w+)/gm);
      const all = [...names].map((x) => x[1]);
      expect(all.length).toBeGreaterThan(1);
      expect(all.filter((n, i) => all.indexOf(n) !== i)).toEqual([]);
    }
  });

  it('without a graphics card keeps the cut, the fade and what is left out, in flat colours', () => {
    drawPlain(true);
    try {
      const walls = patched(wallMaterial(u), 'lambert'), panes = patched(paneMaterial(u), 'lambert'), ground = patched(groundMaterial(u, { color: '#777777' }, 'ground'), 'lambert');
      for (const s of [walls, panes]) {
        expect(s.vertexShader).toContain('hsSink(transformed.y)');
        expect(s.vertexShader).toContain('if (hsOut > 0.5 && ');
        expect(s.fragmentShader).toContain('gl_FragColor.a = hsFade;');
        expect(s.uniforms.hsCut).toBe(u.hsCut);
        expect(s.fragmentShader).not.toMatch(/HS_MAT_COUNT|HS_WIN_COUNT|hsStreet|hwLook|hsSurface/);
      }
      // The cut opens over the home's rooms here too, and what stood out of the walls goes.
      expect(walls.fragmentShader).toContain('texelFetch(ltPlanMap');
      expect(walls.fragmentShader).not.toContain('LT_LIT');
      expect(walls.fragmentShader).toContain('vHsOver > 0.999');
      expect(walls.fragmentShader).toContain('normal = normalize(mix(normal,');
      expect(panes.fragmentShader).toContain('totalEmissiveRadiance += hwOn');
      for (const s of [walls, panes, ground]) expect(s.fragmentShader).toContain('#if 0 && ( NUM_POINT_LIGHTS > 0 )');
      expect(wallMaterial(u).shadowSide).toBe(THREE.DoubleSide);
    } finally { drawPlain(false); }
  });

  it('shows a yard behind a gate: paving, and across it a house with windows, some lit at night', () => {
    const f = patched(paneMaterial(u), 'standard').fragmentShader, gate = f.slice(f.indexOf('vec3 hwPassage('), f.indexOf('Hw hwLook'));
    expect(gate).toContain('vec3 g = ro + d * ((deep + 10.0)'); // the ray goes on past the passage's end
    expect(gate).toMatch(/mix\(vec3\([\d., ]+\), wall, up\)/); // paving below, the house above
    expect(gate).toMatch(/hsGain \* [\d.]+ \* some \* pane/);
  });

  it('cuts the shadow where it is told, apart from the house, and leaves out of it what the house leaves out', () => {
    for (const [of, before] of [['walls', 'hsMat.z > 1.5'], ['panes', 'hsInfo.w > 1.5']] as const) {
      const s = patched(shadowMaterial(u, of), 'depth');
      expect(s.vertexShader).toContain('if (transformed.y > hsCut)');
      expect(s.vertexShader).toContain(`if (hsOut > 0.5 && ${before}) transformed`);
      expect(s.vertexShader).toContain(`attribute vec4 ${before.split('.')[0]};`);
      expect(s.vertexShader).toContain('if (hsToward > 0.0)');
      expect(s.uniforms.hsCut).toBe(u.hsShadowCut);
      expect(s.uniforms.hsOut).toBe(u.hsOut);
    }
    // Two shaders, so three must not take one for the other.
    expect(shadowMaterial(u, 'walls').customProgramCacheKey()).not.toBe(shadowMaterial(u, 'panes').customProgramCacheKey());
    for (const m of [wallMaterial(u), paneMaterial(u)]) expect(m.shadowSide).toBe(THREE.DoubleSide);
  });

  it('keeps within what every phone can take: 224 numbers of four in a picture\'s shader', () => {
    const full = houseUniforms(Array.from({ length: 32 }, () => materials[0]!), Array.from({ length: 32 }, () => windows[0]!), pictures(), 0);
    const four = (...a: { value: unknown[] }[]) => a.reduce((n, x) => n + x.value.length, 0);
    expect(four(full.hsMatA, full.hsMatB, full.hsMatC, full.hsMatD, full.hsLamps)).toBeLessThan(150);
    expect(four(full.hwA, full.hwB, full.hwC, full.hwD, full.hsLamps)).toBeLessThan(150);
  });
});

describe('the materials\' pictures', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  const stub = (decode: (src: string) => Promise<void>) => vi.spyOn(globalThis, 'Image').mockImplementation(() => { const i = { src: '', decoding: '', decode() { return decode(this.src); } }; return i as unknown as HTMLImageElement; });
  /** A renderer that counts its frames. */
  const renderer = (o: object) => ({ properties: { has: () => true }, info: { render: { frame: 0 } }, ...o }) as unknown as THREE.WebGLRenderer;

  it('are there for every kind but the plain one, in two sizes, each small enough for a phone\'s line', () => {
    expect([...PICTURED, 'plain'].sort()).toEqual([...HOUSE_KINDS].sort());
    for (const k of PICTURED) for (const w of ['c', 'd'] as const) for (const small of [false, true]) {
      const file = fs.readFileSync(`${cwd}/public${pictureUrl(k, w, small)}`);
      expect(String.fromCharCode(...file.subarray(8, 12))).toBe('WEBP');
      expect(file.length).toBeLessThan(small ? 130_000 : 350_000);
    }
  });

  it('asks only for the kinds the house has, and puts them in once the renderer is at hand', async () => {
    const asked: string[] = [], order: string[] = [];
    stub(async (src) => { asked.push(src); });
    // A phone's reliefs go in at half their size: a canvas makes them so.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => {} } as never);
    const p = new HousePictures(['brick', 'plain', 'brick', 'seam'], true, 1), changed = vi.fn(), copy = vi.fn();
    p.onReady = changed;
    p.load();
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(2));
    expect(asked.sort()).toEqual(['brick', 'seam'].flatMap((k) => ['c', 'd'].map((w) => `/assets/facade/v1/s/${k}-${w}.webp`)).sort());
    expect(p.layer('plain')).toBe(-1);
    expect(p.ready).toEqual([0, 0]);
    expect(p.coming).toBe(true); // a picture taken now is not finished
    copy.mockImplementation((_: THREE.Texture, to: THREE.Texture) => { order.push(`copy ${to.generateMipmaps}`); });
    const card = renderer({ copyTextureToTexture: copy, initTexture: (t: THREE.Texture) => { order.push(`room ${t.generateMipmaps}`); } });
    // One picture a frame, however many meshes are drawn in it, and another frame is asked for while more wait.
    card.info.render.frame = 1;
    p.upload(card);
    p.upload(card);
    // Made after the first picture was put in, a texture has no smaller copies, and brick shimmers far off.
    expect(order).toEqual(['room true', 'room true', 'copy true']);
    expect(p.ready).toEqual([0, 0]);
    expect(changed).toHaveBeenCalledTimes(3);
    const shown: number[][] = [];
    for (let f = 2; f < 7; f++) { card.info.render.frame = f; p.upload(card); shown.push([...p.ready]); }
    // A material shows once both its pictures are in. After the last one the house is drawn once more, for what that very frame drew before it; then nothing is left to do.
    expect(shown.map((r) => r[0]! + r[1]!)).toEqual([1, 1, 2, 2, 2]);
    expect(copy).toHaveBeenCalledTimes(4);
    expect(changed).toHaveBeenCalledTimes(6);
    expect(p.coming).toBe(false);
    p.dispose();
  });

  it('puts them in again when the graphics card has thrown everything out', async () => {
    stub(async () => {});
    const p = new HousePictures(['brick'], false, 1), copy = vi.fn(), changed = vi.fn(), kept = { has: () => true };
    const card = renderer({ copyTextureToTexture: copy, initTexture: vi.fn(), properties: kept });
    const draw = () => { card.info.render.frame++; p.upload(card); };
    p.onReady = changed;
    p.load();
    await vi.waitFor(() => expect(changed).toHaveBeenCalled());
    draw(); draw(); draw();
    expect(copy).toHaveBeenCalledTimes(2);
    expect(p.ready).toEqual([1]);
    kept.has = () => false;
    draw();
    // Until they are back the material is its plain colour, not black.
    expect(p.ready).toEqual([0]);
    kept.has = () => true;
    draw(); draw();
    expect(copy).toHaveBeenCalledTimes(4);
    expect(p.ready).toEqual([1]);
    p.dispose();
  });

  it('leaves a material its plain colour when its picture does not come', async () => {
    stub((src) => (src.includes('brick') ? Promise.reject(new Error('gone')) : Promise.resolve()));
    const p = new HousePictures(['brick', 'seam'], false, 1), changed = vi.fn();
    p.onReady = changed;
    p.load();
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    const card = renderer({ copyTextureToTexture: vi.fn(), initTexture: vi.fn() });
    for (let f = 1; f < 4; f++) { card.info.render.frame = f; p.upload(card); }
    expect(p.ready[p.layer('seam')]).toBe(1);
    expect(p.ready[p.layer('brick')]).toBe(0);
    expect(p.coming).toBe(false);
    p.dispose();
  });

  it('hands them on to the same house built anew, without fetching them again', async () => {
    const asked: string[] = [];
    stub(async (src) => { asked.push(src); });
    const p = new HousePictures(['brick', 'seam'], false, 1), changed = vi.fn(), gone = vi.fn();
    p.tone.addEventListener('dispose', gone);
    p.load();
    // The same kinds in any order; not other kinds, and not the phone's size.
    const q = p.share(['seam', 'plain', 'brick', 'brick'], false);
    expect(q).toBe(p);
    expect(p.share(['brick'], false)).toBeNull();
    expect(p.share(['brick', 'seam'], true)).toBeNull();
    q!.onReady = changed;
    q!.load();
    p.dispose(); // the house before
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(2));
    expect(asked).toHaveLength(4);
    expect(gone).not.toHaveBeenCalled();
    q!.dispose();
    expect(gone).toHaveBeenCalledTimes(1);
    expect(p.share(['brick', 'seam'], false)).toBeNull();
  });

  it('does nothing any more once the house is gone', async () => {
    const come: (() => void)[] = [];
    stub(() => new Promise((ok) => { come.push(ok); }));
    const p = new HousePictures(['brick'], false, 1), changed = vi.fn();
    p.onReady = changed;
    p.load();
    p.dispose();
    come.forEach((ok) => ok());
    await new Promise((ok) => setTimeout(ok, 5));
    expect(changed).not.toHaveBeenCalled();
  });
});

describe('the sun map of the house', () => {
  it('is a real depth picture from the start and again after it is given back: else Safari draws no house at all', () => {
    const u = houseUniforms(materials, windows, pictures(), -9);
    const real = () => { const t = u.hsSunMap.value; expect(t.isDepthTexture).toBe(true); expect(t.version).toBeGreaterThan(0); expect(t.compareFunction).toBe(THREE.LessEqualCompare); };
    real();
    new SunMap(u, [], 16).dispose();
    real();
  });
});
