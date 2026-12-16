/**
 * Floor textures for the Plan's picture look (docs/LAYOUT-EDITOR.md "The picture look"). Each one
 * is painted in code on a canvas once per floor and pixel density, turned into an image URL and
 * kept, so panning and zooming only move a pattern. Nothing is fetched. Sizes and keys are in
 * lib/plan-look.ts; colours follow the --plan-* tokens of UI-PLAN-002.
 */
import { useEffect, useState } from 'react';
import { PLANK, plankLayout, seeded, textureKey, texturePpm, TILE_M, zoomBucket, type FloorKind } from '../../lib/plan-look';

export type FloorTexture = { url: string; ppm: number };

const ready = new Map<string, FloorTexture>();
const making = new Map<string, Promise<FloorTexture | null>>();

// Light, base and dark oak, about 5 % apart in all, so the floor reads as one calm surface.
const OAK = ['#d1a873', '#cda26d', '#c79d68'] as const;

function mix(hex: string, k: number): string {
  // Lighter (k > 0) or darker (k < 0) by a fraction.
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.round(Math.max(0, Math.min(255, k > 0 ? v + (255 - v) * k : v * (1 + k))));
  return `rgb(${ch(n >> 16)}, ${ch((n >> 8) & 255)}, ${ch(n & 255)})`;
}

/**
 * Wood: planks of mixed lengths, each with its own tone and grain. A plank that runs over the right
 * edge of the repeat is painted again, the same, from the left edge, so repeats meet without a seam.
 */
function paintWood(g: CanvasRenderingContext2D, ppm: number) {
  const T = TILE_M.wood, Wpx = T.w * ppm;
  const px = (m: number) => m * ppm;
  const planks = plankLayout();
  planks.forEach((p, idx) => {
    const rnd = seeded(1000 + idx * 7);
    const base = OAK[p.tone]!;
    const j = p.jitter * 0.02;
    const stops = [j + (rnd() - 0.5) * 0.02, j + (rnd() - 0.5) * 0.025, j - 0.01 + (rnd() - 0.5) * 0.02];
    const lines = Array.from({ length: 8 + Math.floor(rnd() * 6) }, () => ({ gy: 0.06 + 0.88 * rnd(), amp: 0.06 * rnd(), wave: 1.2 + rnd() * 2.4, ph: rnd() * 6.28, a: 0.07 + rnd() * 0.09 }));
    // Now and then a small knot, with the grain bending round it.
    const knot = rnd() < 0.18 ? { kx: 0.15 + rnd() * 0.7, ky: 0.3 + rnd() * 0.4 } : null;
    const flecks = Array.from({ length: 10 }, () => ({ fx: rnd(), fy: rnd(), fl: 0.05 + rnd() * 0.15, a: 0.04 + rnd() * 0.05 }));
    for (const shift of [0, -Wpx]) {
      const x = px(p.x) + shift, y = px(p.y), w = px(p.w), h = px(p.h);
      if (x >= Wpx || x + w <= 0) continue;
      const grad = g.createLinearGradient(x, 0, x + w, 0);
      grad.addColorStop(0, mix(base, stops[0]!));
      grad.addColorStop(0.5, mix(base, stops[1]!));
      grad.addColorStop(1, mix(base, stops[2]!));
      g.fillStyle = grad;
      g.fillRect(x, y, w, h);
      g.save();
      g.beginPath(); g.rect(x, y, w, h); g.clip();
      // Grain: long, gently wavy lines along the plank, and short darker flecks.
      for (const L of lines) {
        const gy = y + h * L.gy, amp = h * L.amp, wave = w / L.wave;
        g.beginPath();
        for (let t = 0; t <= 32; t++) {
          const gx = x + (w * t) / 32;
          const yy = gy + Math.sin(((gx - x) / wave) * 6.28 + L.ph) * amp;
          if (t) g.lineTo(gx, yy); else g.moveTo(gx, yy);
        }
        g.strokeStyle = `rgba(112, 72, 36, ${L.a})`;
        g.lineWidth = Math.max(0.5, ppm * 0.0028);
        g.stroke();
      }
      if (knot) {
        const kx = x + w * knot.kx, ky = y + h * knot.ky, r = h * 0.16;
        g.fillStyle = 'rgba(110, 68, 32, 0.22)';
        g.beginPath(); g.ellipse(kx, ky, r * 1.8, r, 0, 0, Math.PI * 2); g.fill();
        g.strokeStyle = 'rgba(110, 68, 32, 0.12)';
        g.lineWidth = Math.max(0.5, ppm * 0.002);
        g.beginPath(); g.ellipse(kx, ky, r * 3.2, r * 1.7, 0, 0, Math.PI * 2); g.stroke();
      }
      for (const F of flecks) {
        g.fillStyle = `rgba(100, 62, 30, ${F.a})`;
        g.fillRect(x + w * F.fx, y + h * F.fy, w * F.fl * 0.25, Math.max(0.5, ppm * 0.002));
      }
      g.restore();
    }
  });
  // Seams: a soft bevel, a fine darker line between rows and at each plank end with a faint light edge beside it.
  const seam = (x0: number, y0: number, x1: number, y1: number) => { g.moveTo(x0, y0); g.lineTo(x1, y1); };
  g.lineWidth = Math.max(0.8, ppm * 0.0025);
  g.strokeStyle = 'rgba(120, 80, 42, 0.24)';
  g.beginPath();
  const rows = Math.round(T.h / PLANK.w);
  for (let r = 0; r < rows; r++) seam(0, px(r * PLANK.w), Wpx, px(r * PLANK.w));
  for (const p of planks) {
    const xe = ((px(p.x) % Wpx) + Wpx) % Wpx;
    seam(xe, px(p.y), xe, px(p.y + p.h));
  }
  g.stroke();
  g.strokeStyle = 'rgba(255, 236, 205, 0.12)';
  g.beginPath();
  for (let r = 0; r < rows; r++) seam(0, px(r * PLANK.w) + g.lineWidth, Wpx, px(r * PLANK.w) + g.lineWidth);
  g.stroke();
}

/** Square tiles or slabs: each one its own tone, fine speckle, grout about 10% darker. */
function paintTile(g: CanvasRenderingContext2D, ppm: number, size: number, base: string, seed: number, veins: boolean) {
  const rnd = seeded(seed);
  const n = Math.round((veins ? TILE_M.stone.w : TILE_M.tile.w) / size);
  const s = size * ppm;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = (rnd() - 0.5) * 0.05;
    const grad = g.createLinearGradient(i * s, j * s, (i + 1) * s, (j + 1) * s);
    grad.addColorStop(0, mix(base, k + 0.015));
    grad.addColorStop(1, mix(base, k - 0.015));
    g.fillStyle = grad;
    g.fillRect(i * s, j * s, s, s);
  }
  if (veins) {
    // Faint, soft veins in one direction, like one stone cut into slabs.
    const W = n * s;
    g.save();
    for (let v = 0; v < 9; v++) {
      let x = rnd() * W, y = rnd() * W;
      g.beginPath();
      g.moveTo(x, y);
      for (let k = 0; k < 6; k++) {
        const nx = x + s * (0.25 + rnd() * 0.25), ny = y + (rnd() - 0.35) * s * 0.18;
        g.quadraticCurveTo((x + nx) / 2, y + (rnd() - 0.5) * s * 0.08, nx, ny);
        x = nx; y = ny;
      }
      g.strokeStyle = `rgba(140, 128, 112, ${0.05 + rnd() * 0.04})`;
      g.lineWidth = Math.max(0.6, ppm * 0.004);
      g.stroke();
    }
    g.restore();
  }
  speckle(g, n * s, n * s, rnd, 0.018, 0.5);
  g.strokeStyle = mix(base, -0.1);
  g.lineWidth = Math.max(1, ppm * (veins ? 0.003 : 0.004));
  g.beginPath();
  for (let i = 0; i <= n; i++) {
    g.moveTo(i * s, 0); g.lineTo(i * s, n * s);
    g.moveTo(0, i * s); g.lineTo(n * s, i * s);
  }
  g.stroke();
}

function speckle(g: CanvasRenderingContext2D, w: number, h: number, rnd: () => number, alpha: number, perPx: number) {
  const count = Math.min(60000, Math.round((w * h) / 40 * perPx));
  for (let i = 0; i < count; i++) {
    g.fillStyle = rnd() < 0.5 ? `rgba(255, 255, 255, ${alpha * (1 + rnd())})` : `rgba(60, 40, 25, ${alpha * (1 + rnd())})`;
    g.fillRect(rnd() * w, rnd() * h, 1, 1);
  }
}

/** Carpet: warm greige with a soft pile: fine noise and short tufts in every direction. */
function paintCarpet(g: CanvasRenderingContext2D, w: number, h: number) {
  const rnd = seeded(5);
  g.fillStyle = '#cbbba8';
  g.fillRect(0, 0, w, h);
  speckle(g, w, h, rnd, 0.035, 5);
  const tufts = Math.min(30000, Math.round((w * h) / 18));
  g.lineWidth = 1;
  for (let i = 0; i < tufts; i++) {
    const x = rnd() * w, y = rnd() * h, a = rnd() * 6.28, l = 1.5 + rnd() * 2.5;
    g.strokeStyle = rnd() < 0.5 ? 'rgba(255, 250, 240, 0.07)' : 'rgba(90, 70, 50, 0.07)';
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
}

function paint(floor: FloorKind, ppm: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const t = TILE_M[floor];
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(t.w * ppm));
  c.height = Math.max(1, Math.round(t.h * ppm));
  let g: CanvasRenderingContext2D | null = null;
  try { g = c.getContext('2d'); } catch { g = null; }
  if (!g) return null;
  // The canvas is a whole number of pixels: paint at the exact ppm that fits it.
  const k = c.width / t.w;
  if (floor === 'wood') paintWood(g, k);
  else if (floor === 'tile') paintTile(g, k, 0.3, '#e9e5de', 3, false);
  else if (floor === 'stone') paintTile(g, k, 0.6, '#dcd5c9', 9, true);
  else paintCarpet(g, c.width, c.height);
  return c;
}

/** Makes (or returns the kept) texture for a floor at a pixel density. Null where there is no canvas. */
export function floorTexture(floor: FloorKind, ppm: number, low: boolean): Promise<FloorTexture | null> {
  const key = textureKey(floor, ppm, low);
  const done = ready.get(key);
  if (done) return Promise.resolve(done);
  let job = making.get(key);
  if (!job) {
    job = new Promise<FloorTexture | null>((resolve) => {
      const c = paint(floor, ppm);
      if (!c) return resolve(null);
      const keep = (url: string) => { const t = { url, ppm: c.width / TILE_M[floor].w }; ready.set(key, t); resolve(t); };
      if (typeof c.toBlob === 'function' && typeof URL.createObjectURL === 'function') {
        c.toBlob((b) => (b ? keep(URL.createObjectURL(b)) : resolve(null)), 'image/png');
      } else {
        try { keep(c.toDataURL('image/png')); } catch { resolve(null); }
      }
    }).finally(() => making.delete(key));
    making.set(key, job);
  }
  return job;
}

const ZOOM_SETTLE_MS = 180;

/**
 * The textures for the floors in use at this zoom. While a sharper one is being made (after the
 * zoom settles) the last one stays, scaled, so nothing flashes; panning never makes new ones.
 */
export function useFloorTextures(floors: readonly FloorKind[], scale: number, low: boolean): Partial<Record<FloorKind, FloorTexture>> {
  const bucket = zoomBucket(scale);
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const want = [...new Set(floors)].sort();
  const sig = want.map((f) => textureKey(f, texturePpm(f, bucket, dpr, low), low)).join('|');
  const [have, setHave] = useState<Partial<Record<FloorKind, FloorTexture>>>(() => {
    const now: Partial<Record<FloorKind, FloorTexture>> = {};
    for (const f of want) { const t = ready.get(textureKey(f, texturePpm(f, bucket, dpr, low), low)); if (t) now[f] = t; }
    return now;
  });
  useEffect(() => {
    let live = true;
    const missing = want.filter((f) => !ready.has(textureKey(f, texturePpm(f, bucket, dpr, low), low)));
    const run = () => {
      for (const f of want) {
        floorTexture(f, texturePpm(f, bucket, dpr, low), low).then((t) => {
          if (live && t) setHave((h) => (h[f] === t ? h : { ...h, [f]: t }));
        });
      }
    };
    // The first textures come at once; sharper ones wait until the zoom has settled.
    const first = want.some((f) => !have[f]);
    const timer = setTimeout(run, missing.length && !first ? ZOOM_SETTLE_MS : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [sig]);
  return have;
}

export function resetFloorTexturesForTests() { ready.clear(); making.clear(); }
