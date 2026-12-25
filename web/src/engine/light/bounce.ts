/**
 * The light that bounces in the rooms you walk through (docs/LIVE-SUN.md "Light that bounces"): asks bounce.worker.ts for it and hands it
 * to the shaders (shaders.ts `ltBaked`) as one small picture. Until it is there, seen from above and without a graphics card the one
 * soft colour a room has (rooms.ts) does it alone. It comes between two still views, never into one that is being made.
 */
import * as THREE from 'three';
import type { HomeLayout } from '../../../../shared/contract';
import { photoWorld, type P3, type RGB3 } from '../../lib/photo-rays';
import type { BounceAnswer, BounceAsk } from './bounce.worker';
import type { BounceLight } from './bounce-rays';
import { inkOf } from './glass';
import { smallScreen } from './pace';
import { CELLS } from './plan-map';
import type { Rooms } from './rooms';
import { BOUNCE, maps, put } from './shared';

/** How far apart the points are, m, and rays from each. */
const CARE = { big: { step: 0.28, rays: 160 }, small: { step: 0.36, rays: 96 } } as const;
/** Lamps that are being dimmed are waited for, ms. */
const WAIT_MS = 90;
/** Its worker goes after so long with nothing to do, ms: it keeps what every ray met. */
const REST_MS = 60_000;
/** Less of a change than this in any light, as a share of the strongest, and nobody sees it. */
const SAME = 0.02;

const numbers = (l: BounceLight) => [...l.lamps.flatMap((a) => [...a.light]), ...l.panes, ...(l.sun ? [...l.sun.light] : [0, 0, 0])];
/** Whether two lights send about the same round: how strong they all are together does not count, a room's strength is not worked out here. */
export function sameLight(a: BounceLight | null, b: BounceLight): boolean {
  if (!a || a.lamps.length !== b.lamps.length || !a.sun !== !b.sun) return false;
  if (a.lamps.some((l, i) => l.at.some((v, q) => Math.abs(v - b.lamps[i]!.at[q]!) > 0.01))) return false;
  if (a.sun && a.sun.to.some((v, q) => Math.abs(v - b.sun!.to[q]!) > 0.02)) return false;
  const x = numbers(a), y = numbers(b), p = Math.max(1e-9, ...x), r = Math.max(1e-9, ...y);
  return x.every((v, i) => Math.abs(v / p - y[i]! / r) < SAME);
}

export class BouncedLight {
  private worker: Worker | null = null;
  private broken = !BOUNCE || typeof Worker === 'undefined';
  private plan: { layout: HomeLayout; rooms: Rooms } | null = null;
  /** The worker has this plan. */
  private told = false;
  private asked: BounceLight | null = null;
  private id = 0;
  private wait = 0;
  private rest = 0;

  /** `running`: a still view is being made; `news`: new light is in: that picture once more, quietly. */
  constructor(private readonly h: { running(): boolean; news(): void }) {}

  /** New light is on its way: what stands on the screen is not the last picture yet. */
  get busy() { return this.wait > 0; }

  /** Another plan: what was worked out no longer holds. */
  home(layout: HomeLayout, rooms: Rooms) {
    this.plan = { layout, rooms };
    this.told = false; this.asked = null; this.id++;
    this.off();
  }
  private off() { clearTimeout(this.wait); this.wait = 0; put('ltBake', 0, 0, 0, 0); }

  /** The light as it is now. Asked for again only when it is another one. */
  light(l: BounceLight) {
    if (this.broken || !this.plan?.rooms.list.length || sameLight(this.asked, l)) return;
    this.asked = l;
    clearTimeout(this.wait);
    this.wait = window.setTimeout(() => this.ask(l), WAIT_MS);
  }

  private ask(light: BounceLight) {
    const { layout, rooms } = this.plan!, id = ++this.id;
    try {
      this.worker ??= Object.assign(new Worker(new URL('./bounce.worker.ts', import.meta.url), { type: 'module' }), {
        onmessage: ({ data }: MessageEvent<BounceAnswer>) => this.take(data),
        onerror: () => this.stop(true),
      });
      const ask: BounceAsk = { id, light };
      if (!this.told) {
        const world = photoWorld(layout);
        // Each thing sends its own colour round: a pale sofa lights the wall beside it, a dark cupboard does not.
        for (const b of world.blocks) if (b.what === 'thing') b.albedo = inkOf(layout.furniture[b.id]!.kind);
        ask.home = {
          home: { world, boxes: rooms.list.map((r) => r.box), map: { ...rooms.home.map, cells: CELLS } },
          panes: rooms.list.flatMap((r) => r.windows.map((w) => ({ at: [w.at.x + w.normal.x * w.deep, w.at.y, w.at.z + w.normal.z * w.deep] as P3, into: [w.normal.x, w.normal.z] as const, w: w.w, h: w.h }))),
          care: smallScreen() ? CARE.small : CARE.big,
        };
        this.told = true;
      }
      this.worker.postMessage(ask);
    } catch { this.stop(true); }
    clearTimeout(this.rest);
    this.rest = window.setTimeout(() => this.stop(), REST_MS);
  }

  private take(a: BounceAnswer) {
    if (a.id !== this.id) return;
    // A still view that is being made has one light from its first picture to its last.
    if (this.h.running()) { this.wait = window.setTimeout(() => this.take(a), 60); return; }
    this.wait = 0;
    const t = maps.ltBakeMap.value as THREE.DataTexture, { width, height, data } = a.packed;
    if (t.image.width !== width || t.image.height !== height) t.dispose();
    t.image = { width, height, data: data as unknown as Uint8ClampedArray };
    t.needsUpdate = true;
    put('ltBake', a.y[0], a.y[1], a.y[2], 1);
    this.h.news();
  }

  private stop(broken = false) {
    clearTimeout(this.rest);
    this.worker?.terminate();
    this.worker = null; this.told = false;
    clearTimeout(this.wait); this.wait = 0;
    if (broken) { this.broken = true; put('ltBake', 0, 0, 0, 0); }
  }

  dispose() { this.stop(); this.off(); this.id++; }
}

/** The lamps of the home as the rays need them. */
export function bounceLamps(fixtures: Iterable<{ light: THREE.PointLight | THREE.SpotLight | null }>): BounceLight['lamps'] {
  const out: BounceLight['lamps'] = [], at = new THREE.Vector3(), to = new THREE.Vector3();
  for (const { light: l } of fixtures) {
    if (!l) continue;
    l.getWorldPosition(at);
    const s = l as THREE.SpotLight, k = Math.max(0, l.intensity);
    if (s.isSpotLight) s.target.getWorldPosition(to).sub(at).normalize();
    out.push({ at: at.toArray() as unknown as P3, light: [l.color.r * k, l.color.g * k, l.color.b * k] as RGB3, far: l.distance, ...(s.isSpotLight ? { aim: to.toArray() as unknown as P3, cos: Math.cos(s.angle) } : {}) });
  }
  return out;
}
