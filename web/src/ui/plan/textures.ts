/**
 * Floor textures for the Plan's picture look (docs/LAYOUT-EDITOR.md "The picture look"). Each one
 * is painted in code on a canvas once per floor and pixel density, turned into an image URL and
 * kept, so panning and zooming only move a pattern. Nothing is fetched. Sizes and keys are in
 * lib/plan-look.ts; colours follow the --plan-* tokens of UI-PLAN-002.
 */
import { useEffect, useState } from 'react';
import { plankLayout, seeded, textureKey, texturePpm, TILE_M, zoomBucket, type FloorKind } from '../../lib/plan-look';

export type FloorTexture = { url: string; ppm: number };

const ready = new Map<string, FloorTexture>();
const making = new Map<string, Promise<FloorTexture | null>>();

// Light, base and dark oak, kept close so the floor reads as one calm surface.
const OAK = ['#d3a772', '#c99a64', '#bd8e5a'] as const;

function mix(hex: string, k: number): string {
  // Lighter (k > 0) or darker (k < 0) by a fraction.
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.round(Math.max(0, Math.min(255, k > 0 ? v + (255 - v) * k : v * (1 + k))));
  return `rgb(${ch(n >> 16)}, ${ch((n >> 8) & 255)}, ${ch(n & 255)})`;
}

function paintWood(g: CanvasRenderingContext2D, ppm: number) {
  const rnd = seeded(11);
  const px = (m: number) => m * ppm;
  for (const p of plankLayout()) {
    const x = px(p.x), y = px(p.y), w = px(p.w), h = px(p.h);
    const base = OAK[p.tone]!;
    const grad = g.createLinearGradient(x, 0, x + w, 0);
    const j = (rnd() - 0.5) * 0.05;
    grad.addColorStop(0, mix(base, j));
    grad.addColorStop(0.5, mix(base, j + (rnd() - 0.5) * 0.04));
    grad.addColorStop(1, mix(base, j - 0.02));
    g.fillStyle = grad;
    g.fillRect(x, y, w, h);
    // Grain: long, gently wavy lines along the plank.
    g.save();
    g.beginPath(); g.rect(x, y, w, h); g.clip();
    const lines = 5 + Math.floor(rnd() * 4);
    for (let i = 0; i < lines; i++) {
      const gy = y + h * (0.1 + 0.8 * rnd());
      const amp = h * 0.06 * rnd(), wave = w / (1.5 + rnd() * 2), ph = rnd() * 6.28;
      g.beginPath();
      for (let t = 0; t <= 24; t++) {
        const gx = x + (w * t) / 24;
        const yy = gy + Math.sin((gx - x) / wave * 6.28 + ph) * amp;
        if (t) g.lineTo(gx, yy); else g.moveTo(gx, yy);
      }
      g.strokeStyle = `rgba(110, 70, 35, ${0.08 + rnd() * 0.08})`;
      g.lineWidth = Math.max(0.6, ppm * 0.0025);
      g.stroke();
    }
    if (rnd() < 0.18) {
      const kx = x + w * (0.15 + 0.7 * rnd()), ky = y + h * (0.3 + 0.4 * rnd());
      g.beginPath(); g.ellipse(kx, ky, h * 0.22, h * 0.1, 0, 0, 6.29);
      g.fillStyle = 'rgba(110, 70, 35, 0.16)'; g.fill();
    }
    g.restore();
  }
  // Seams between rows and at the plank ends.
  g.strokeStyle = 'rgba(143, 100, 56, 0.35)';
  g.lineWidth = Math.max(1, ppm * 0.003);
  g.beginPath();
  for (const p of plankLayout()) {
    const x = px(p.x), y = px(p.y);
    g.moveTo(x, y); g.lineTo(x + px(p.w), y);
    g.moveTo(x, y); g.lineTo(x, y + px(p.h));
  }
  g.stroke();
}

function paintTile(g: CanvasRenderingContext2D, ppm: number, size: number, base: string, grout: string, seed: number, veins: boolean) {
  const rnd = seeded(seed);
  const n = Math.round((veins ? TILE_M.stone.w : TILE_M.tile.w) / size);
  const s = size * ppm;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    g.fillStyle = mix(base, (rnd() - 0.5) * (veins ? 0.07 : 0.04));
    g.fillRect(i * s, j * s, s, s);
  }
  if (veins) {
    const W = n * s;
    for (let v = 0; v < 7; v++) {
      g.beginPath();
      let x = rnd() * W, y = rnd() * W;
      g.moveTo(x, y);
      for (let k = 0; k < 5; k++) {
        const nx = x + (rnd() - 0.3) * s * 0.8, ny = y + (rnd() - 0.5) * s * 0.5;
        g.quadraticCurveTo(x + (rnd() - 0.5) * s * 0.3, y + (rnd() - 0.5) * s * 0.3, nx, ny);
        x = nx; y = ny;
      }
      g.strokeStyle = `rgba(120, 110, 96, ${0.1 + rnd() * 0.1})`;
      g.lineWidth = Math.max(0.6, ppm * 0.003);
      g.stroke();
    }
  }
  speckle(g, n * s, n * s, rnd, veins ? 0.025 : 0.02, 0.5);
  g.strokeStyle = grout;
  g.lineWidth = Math.max(1, ppm * (veins ? 0.004 : 0.006));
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

function paintCarpet(g: CanvasRenderingContext2D, w: number, h: number) {
  const rnd = seeded(5);
  g.fillStyle = '#b9a89a';
  g.fillRect(0, 0, w, h);
  speckle(g, w, h, rnd, 0.05, 6);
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
  else if (floor === 'tile') paintTile(g, k, 0.3, '#e7e3dc', '#c9c2b8', 3, false);
  else if (floor === 'stone') paintTile(g, k, 0.6, '#d6d0c5', 'rgba(150, 140, 126, 0.55)', 9, true);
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
