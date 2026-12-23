/**
 * The page behind scripts/plan-tops.mjs: draws each piece of furniture straight from above with the same models and
 * materials as the 3D home, on nothing, and hands the pictures over (docs/LAYOUT-EDITOR.md "The picture look").
 */
import * as THREE from 'three';
import type { Furniture } from '../../shared/contract';
import { FURNITURE_CATALOG } from '../src/lib/catalog';
import { OVER } from '../src/lib/plan-tops';
import { disposeObject } from '../src/engine/build';
import { drawPiece } from '../src/engine/furniture/pieces';
import type { Around } from '../src/engine/furniture/context';
import { roomsLoading, setRoomSky, startRooms, use } from '../src/engine/materials/library';

type Shot = { key: string; f: Furniture; around: Around; /** Middle and width of the part shown, m along the piece; none: all of it. */ part?: [number, number] };
type Out = { key: string; kind: string; w: number; d: number; url: string };

/** Kinds built by code are drawn at other widths too (times their usual one), so a long table is not a stretched short one. */
const WIDTHS: Record<string, number[]> = {
  dining_table: [0.6, 1.4], desk: [0.7, 1.4], counter: [0.5, 1.6], island: [0.7, 1.5], wardrobe: [0.7, 1.6], bookshelf: [0.6, 1.5],
  cabinet: [0.6, 1.6], bench: [0.75, 1.4], rug: [0.6, 1.5], tv_console: [0.6], shelf: [1.6], shower: [1.4],
};

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.NeutralToneMapping;
const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight('#ffffff', '#b9a48c', 1.7));
const sun = new THREE.DirectionalLight('#fff1dc', 2.6);
sun.position.set(-2.4, 5, -2.8);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -2.5, right: 2.5, top: 2.5, bottom: -2.5, near: 0.1, far: 14 });
sun.shadow.normalBias = 0.01;
sun.shadow.radius = 5;
scene.add(sun);
setRoomSky(0);
startRooms({ small: false, anisotropy: 8, lit: () => false, upload: (t) => renderer.initTexture(t), changed: () => {} });

const shots: Shot[] = [];
const bare = { cupboards: [], panes: [], inset: 0 };
for (const c of FURNITURE_CATALOG) {
  const [w, h, d] = c.size;
  const add = (key: string, size: [number, number, number], around: Around, part?: [number, number]) =>
    shots.push({ key, f: { id: `top-${key}`, kind: c.kind, position: [0, 0, 0], size } as Furniture, around, part });
  const around: Around = c.kind === 'counter' ? { counter: { sink: null, hob: null, ...bare } } : { ownChairs: false };
  [1, ...(WIDTHS[c.kind] ?? [])].forEach((k, i) => add(i ? `${c.kind}-${i + 1}` : c.kind, [w * k, h, d], around));
  if (c.kind === 'chair') add('chair-desk', [w, h, d], { atDesk: true });
  if (c.kind === 'plant') add('plant-2', [0.6, 0.6, 0.6], {});
  if (c.kind === 'coffee_table') add('coffee_table-2', [0.8, h, 0.8], {});
  if (c.kind === 'sofa') add('sofa-2', [1.6, h, d], {});
  if (c.kind === 'counter') {
    add('counter-sink', [w, h, d], { counter: { sink: 0, hob: null, ...bare } }, [0, 0.6]);
    add('counter-hob', [w, h, d], { counter: { sink: null, hob: 0, ...bare } }, [0, 0.6]);
  }
}

const build = (s: Shot) => {
  const { obj } = drawPiece(s.f, s.around);
  obj.traverse((o) => { const m = (o as THREE.Mesh).material; for (const x of Array.isArray(m) ? m : m ? [m] : []) use(x); });
  return obj;
};
const still = async () => { for (let calm = 0; calm < 4;) { await new Promise((r) => setTimeout(r, 40)); calm = roomsLoading() ? 0 : calm + 1; } };

async function run(): Promise<Out[]> {
  // Asking for everything, twice (a model asks for more once it is here), then the pictures.
  for (let i = 0; i < 3; i++) { for (const s of shots) disposeObject(build(s)); await still(); }
  const out: Out[] = [];
  for (const s of shots) {
    const [w, h, d] = s.f.size!, obj = build(s);
    scene.add(obj);
    const cx = s.part?.[0] ?? 0, W = s.part?.[1] ?? w, wide = W * (s.part ? 1 : 1 + OVER * 2), deep = d * (1 + OVER * 2);
    const cam = new THREE.OrthographicCamera(-wide / 2, wide / 2, deep / 2, -deep / 2, 0.01, 12);
    cam.up.set(0, 0, -1);
    // Over a worktop, under what hangs on the wall above it.
    const low = s.f.kind === 'counter';
    sun.castShadow = !low;
    cam.position.set(cx, h + (low ? 0.35 : 3), 0);
    cam.lookAt(cx, 0, 0);
    const ppm = Math.min(230, 420 / Math.max(wide, deep)), px = Math.max(24, Math.round(wide * ppm)), py = Math.max(12, Math.round(deep * ppm));
    renderer.setSize(px * 2, py * 2, false);
    renderer.setClearColor(0, 0);
    renderer.render(scene, cam);
    // Drawn at twice the size and made smaller: smooth edges.
    const c = document.createElement('canvas');
    c.width = px; c.height = py;
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(renderer.domElement, 0, 0, px, py);
    out.push({ key: s.key, kind: s.f.kind, w: +W.toFixed(3), d: +d.toFixed(3), url: c.toDataURL('image/webp', 0.86) });
    scene.remove(obj);
    disposeObject(obj);
  }
  return out;
}
(window as unknown as { tops: Promise<Out[]> }).tops = run();
