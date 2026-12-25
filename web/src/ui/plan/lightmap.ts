/**
 * The Plan's still light, painted once (docs/LAYOUT-EDITOR.md "The picture look", UI-PLAN-002): a
 * canvas over the floors with soft shade in the corners and along the walls, one broad soft sunlit
 * patch per sunny window, and soft light by the other windows; and a second one, the soft shadow the
 * whole home throws on what is behind it, so it lifts like a board. Both are made again only when the
 * walls, windows or rooms change (not while panning or zooming), and each lies on the plan as one image.
 * Also the small textures furniture drawings use (wood grain, stone, weave). Nothing is fetched.
 */
import { useEffect, useMemo, useState } from 'react';
import type { HomeLayout } from '../../../../shared/contract';
import { homeLight, lightKey, roomBounds, SUN, type Quad } from '../../lib/plan-light';
import { rugPixels } from '../../lib/plan-floors';
import { seeded } from '../../lib/plan-look';

export type Bounds = { x0: number; y0: number; x1: number; y1: number };
/** The light over the floors, and the home's own shadow under it (`under`, larger than the home). */
export type LightMap = Bounds & { url: string; under: (Bounds & { url: string }) | null };

/** How far round the home its shadow reaches, in metres (sheet SIZES, UB). */
const UNDER_PAD = 1.4;

const MAX_PX = 1600;

function toUrl(c: HTMLCanvasElement): Promise<string | null> {
  return new Promise((resolve) => {
    if (typeof c.toBlob === 'function' && typeof URL.createObjectURL === 'function') {
      c.toBlob((b) => resolve(b ? URL.createObjectURL(b) : null), 'image/png');
    } else {
      try { resolve(c.toDataURL('image/png')); } catch { resolve(null); }
    }
  });
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  let g: CanvasRenderingContext2D | null = null;
  try { g = c.getContext('2d'); } catch { g = null; }
  return g ? [c, g] : null;
}

const quadPath = (g: CanvasRenderingContext2D, q: Quad) => { g.moveTo(q[0][0], q[0][1]); for (let i = 1; i < 4; i++) g.lineTo(q[i]![0], q[i]![1]); g.closePath(); };

/**
 * Draws `src` onto `g` blurred, using the canvas shadow (it blurs the same in every browser): the image
 * itself lands off the canvas and only its soft shadow, in `colour`, falls in place.
 */
function blurInto(g: CanvasRenderingContext2D, src: HTMLCanvasElement, blurPx: number, colour: string) {
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.shadowColor = colour;
  g.shadowBlur = blurPx;
  g.shadowOffsetX = src.width + 64;
  g.drawImage(src, -(src.width + 64), 0);
  g.restore();
}

export async function paintLightMap(l: HomeLayout, low: boolean): Promise<LightMap | null> {
  const b = roomBounds(l.rooms);
  if (!b) return null;
  const want = low ? 24 : 56;
  const ppm = Math.min(want, MAX_PX / Math.max(b.x1 - b.x0, b.y1 - b.y0));
  const W = (b.x1 - b.x0) * ppm, H = (b.y1 - b.y0) * ppm;
  const main = canvas(W, H), off = canvas(W, H);
  if (!main || !off) return null;
  const [c, g] = main, [oc, og] = off;
  const toMap = (gg: CanvasRenderingContext2D) => gg.setTransform(ppm, 0, 0, ppm, -b.x0 * ppm, -b.y0 * ppm);
  const roomPath = (gg: CanvasRenderingContext2D, i?: number) => {
    gg.beginPath();
    l.rooms.forEach((r, k) => {
      if ((i !== undefined && k !== i) || r.polygon.length < 3) return;
      gg.moveTo(r.polygon[0]![0], r.polygon[0]![1]);
      for (const p of r.polygon.slice(1)) gg.lineTo(p[0], p[1]);
      gg.closePath();
    });
  };
  const { patches, glows } = homeLight(l);

  toMap(g);
  roomPath(g);
  g.save();
  g.clip();
  // 1. A soft, even, nearly neutral shade over every floor: the light adds to it.
  g.fillStyle = 'rgba(58, 46, 36, 0.12)';
  g.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);

  // 2. Shade along the walls and into the corners, where less light reaches.
  og.clearRect(0, 0, oc.width, oc.height);
  toMap(og);
  og.lineCap = 'square';
  og.strokeStyle = '#000';
  for (const w of l.walls) {
    og.lineWidth = (w.thickness ?? 0.12) + 0.1;
    og.beginPath(); og.moveTo(w.a[0], w.a[1]); og.lineTo(w.b[0], w.b[1]); og.stroke();
  }
  blurInto(g, oc, 0.32 * ppm, 'rgba(50, 28, 10, 0.26)');
  // The walls stand up from the floor: a close dark edge at their foot, and the shadow the sun throws from them.
  blurInto(g, oc, 0.09 * ppm, 'rgba(40, 24, 10, 0.34)');
  og.setTransform(1, 0, 0, 1, 0, 0);
  og.clearRect(0, 0, oc.width, oc.height);
  toMap(og);
  for (const w of l.walls) {
    og.lineWidth = w.thickness ?? 0.12;
    og.beginPath(); og.moveTo(w.a[0] + SUN[0] * 0.14, w.a[1] + SUN[1] * 0.14); og.lineTo(w.b[0] + SUN[0] * 0.14, w.b[1] + SUN[1] * 0.14); og.stroke();
  }
  blurInto(g, oc, 0.12 * ppm, 'rgba(40, 24, 10, 0.4)');

  // 3. Soft light inside the windows the sun does not reach.
  for (const gl of glows) {
    g.save();
    roomPath(g, gl.room);
    g.clip();
    g.translate(gl.c[0], gl.c[1]);
    g.rotate((gl.deg * Math.PI) / 180);
    g.scale(gl.along, gl.across);
    const rg = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    rg.addColorStop(0, 'rgba(255, 246, 228, 0.24)');
    rg.addColorStop(0.6, 'rgba(255, 246, 228, 0.1)');
    rg.addColorStop(1, 'rgba(255, 246, 228, 0)');
    g.fillStyle = rg;
    g.beginPath(); g.arc(0, 0, 1, 0, Math.PI * 2); g.fill();
    g.restore();
  }

  // 4. The sunlit patches: each one broad shape, fading with distance, its edges blurred wide so they
  // are soft. No bars or stripes in it.
  for (const p of patches) {
    og.setTransform(1, 0, 0, 1, 0, 0);
    og.clearRect(0, 0, oc.width, oc.height);
    toMap(og);
    og.save();
    roomPath(og, p.room);
    og.clip();
    const lg = og.createLinearGradient(p.from[0], p.from[1], p.to[0], p.to[1]);
    lg.addColorStop(0, `rgba(0, 0, 0, ${p.strength})`);
    lg.addColorStop(0.35, `rgba(0, 0, 0, ${p.strength * 0.72})`);
    lg.addColorStop(1, 'rgba(0, 0, 0, 0)');
    og.fillStyle = lg;
    og.beginPath(); quadPath(og, p.quad); og.fill();
    og.restore();
    blurInto(g, oc, Math.max(3, 0.2 * ppm), 'rgba(255, 242, 214, 0.85)');
  }
  g.restore();

  const url = await toUrl(c);
  return url ? { url, ...b, under: await paintUnder(l, low) } : null;
}

/**
 * The home's own shadow on the backdrop: every room and wall, filled, blurred wide and pushed a little
 * down, as a board lifted off a table. Painted once, at a low resolution (it is all soft).
 */
async function paintUnder(l: HomeLayout, low: boolean): Promise<(Bounds & { url: string }) | null> {
  const r = roomBounds(l.rooms, UNDER_PAD);
  if (!r) return null;
  const ppm = Math.min(low ? 10 : 18, 900 / Math.max(r.x1 - r.x0, r.y1 - r.y0));
  const W = (r.x1 - r.x0) * ppm, H = (r.y1 - r.y0) * ppm;
  const main = canvas(W, H), off = canvas(W, H);
  if (!main || !off) return null;
  const [c, g] = main, [oc, og] = off;
  og.setTransform(ppm, 0, 0, ppm, -r.x0 * ppm, -(r.y0 - 0.22) * ppm);
  og.fillStyle = '#000';
  og.beginPath();
  for (const room of l.rooms) {
    if (room.polygon.length < 3) continue;
    og.moveTo(room.polygon[0]![0], room.polygon[0]![1]);
    for (const p of room.polygon.slice(1)) og.lineTo(p[0], p[1]);
    og.closePath();
  }
  og.fill();
  og.lineCap = 'square';
  og.strokeStyle = '#000';
  for (const w of l.walls) { og.lineWidth = w.thickness ?? 0.12; og.beginPath(); og.moveTo(w.a[0], w.a[1]); og.lineTo(w.b[0], w.b[1]); og.stroke(); }
  // A wide soft shadow, and a closer, darker one just under the edge.
  blurInto(g, oc, 0.6 * ppm, 'rgba(28, 18, 10, 0.75)');
  blurInto(g, oc, 0.16 * ppm, 'rgba(28, 18, 10, 0.5)');
  const url = await toUrl(c);
  return url ? { url, ...r } : null;
}

const maps = new Map<string, Promise<LightMap | null>>();

/**
 * The light map for this home, made after the walls stop changing (a dragged wall does not repaint
 * it every frame). Until then the last one stays. Null where there is no canvas.
 */
export function useLightMap(l: HomeLayout, low: boolean, off = false): LightMap | null {
  // Worked out once per layout, not on every pan or zoom frame.
  const key = useMemo(() => (off ? '' : `${low ? 'low:' : ''}${lightKey(l)}`), [l, low, off]);
  const [map, setMap] = useState<{ key: string; map: LightMap | null }>({ key: '', map: null });
  useEffect(() => {
    if (!key || key === map.key) return;
    let live = true;
    const run = () => {
      let job = maps.get(key);
      if (!job) {
        job = paintLightMap(l, low);
        maps.set(key, job);
        // Keep only a few: old ones go (their images are freed).
        while (maps.size > 4) {
          const first = maps.keys().next().value as string;
          const old = maps.get(first);
          maps.delete(first);
          old?.then((m) => { for (const u of [m?.url, m?.under?.url]) if (u?.startsWith('blob:')) URL.revokeObjectURL(u); });
        }
      }
      job.then((m) => { if (live) setMap({ key, map: m }); });
    };
    const t = setTimeout(run, map.key ? 160 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [key]);
  return off ? null : map.map;
}

// ---------- small textures for the furniture drawings ----------

export type LookPatterns = { grain: string; speck: string; weave: string; rug: string };
/** Their size in metres (the drawings are in metres). */
export const PATTERN_M = { grain: [0.9, 0.3], speck: [0.5, 0.5], weave: [0.06, 0.06], rug: [0.8, 0.8] } as const;

let patterns: Promise<LookPatterns | null> | null = null;

async function paintPatterns(): Promise<LookPatterns | null> {
  const grain = canvas(540, 180), speck = canvas(200, 200), weave = canvas(48, 48), rug = canvas(320, 320);
  if (!grain || !speck || !weave || !rug) return null;
  {
    // Wood grain: long wavy lines and a few darker streaks, transparent between.
    const [, g] = grain, rnd = seeded(21);
    for (let i = 0; i < 26; i++) {
      const y = rnd() * 180, amp = 1 + rnd() * 3, wave = 120 + rnd() * 260, ph = rnd() * 6.28;
      g.beginPath();
      for (let x = -10; x <= 550; x += 10) { const yy = y + Math.sin((x / wave) * 6.28 + ph) * amp; if (x < 0) g.moveTo(x, yy); else g.lineTo(x, yy); }
      g.strokeStyle = `rgba(70, 40, 18, ${0.06 + rnd() * 0.1})`;
      g.lineWidth = 0.6 + rnd() * 1.2;
      g.stroke();
    }
  }
  {
    // Stone: many fine grey flecks, a few warm and a few white ones, as in a quartz worktop.
    const [, g] = speck, rnd = seeded(33);
    for (let i = 0; i < 4200; i++) {
      const r = rnd() < 0.85 ? 0.6 + rnd() * 0.4 : 1.1 + rnd() * 0.8, k = rnd();
      g.fillStyle = k < 0.55 ? `rgba(105, 98, 90, ${0.16 + rnd() * 0.24})` : k < 0.7 ? `rgba(150, 120, 92, ${0.14 + rnd() * 0.18})` : `rgba(255, 255, 255, ${0.35 + rnd() * 0.35})`;
      g.beginPath(); g.arc(rnd() * 200, rnd() * 200, r, 0, 6.29); g.fill();
    }
  }
  {
    // A fine over-and-under weave.
    const [, g] = weave;
    for (let y = 0; y < 48; y += 6) for (let x = 0; x < 48; x += 6) {
      g.fillStyle = ((x + y) / 6) % 2 ? 'rgba(255, 255, 255, 0.1)' : 'rgba(60, 40, 20, 0.08)';
      g.fillRect(x, y, 6, 3);
      g.fillStyle = ((x + y) / 6) % 2 ? 'rgba(60, 40, 20, 0.08)' : 'rgba(255, 255, 255, 0.1)';
      g.fillRect(x, y + 3, 6, 3);
    }
  }
  {
    // The rug's woven field (lib/plan-floors.ts), worked out pixel by pixel.
    const [, g] = rug, px = rugPixels(320);
    if (typeof g.createImageData !== 'function') return null;
    const img = g.createImageData(px.w, px.h);
    img.data.set(px.data);
    g.putImageData(img, 0, 0);
  }
  const [a, s, w, r] = await Promise.all([toUrl(grain[0]), toUrl(speck[0]), toUrl(weave[0]), toUrl(rug[0])]);
  return a && s && w && r ? { grain: a, speck: s, weave: w, rug: r } : null;
}

/** The furniture textures, made once for the whole app. */
export function useLookPatterns(): LookPatterns | null {
  const [p, setP] = useState<LookPatterns | null>(null);
  useEffect(() => {
    let live = true;
    patterns ??= paintPatterns();
    patterns.then((v) => { if (live) setP(v); });
    return () => { live = false; };
  }, []);
  return p;
}

export function resetLightMapsForTests() { maps.clear(); patterns = null; }
