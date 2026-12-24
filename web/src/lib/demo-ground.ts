/**
 * The demo's ground (docs/BUILDING.md "Demo"): the demo block is made up, so it never stands on a real place's photo.
 * Instead a made-up street is drawn round it, once, into one picture: paving at the building's foot, a pavement, a
 * road with a faint centre line, lawns with trees, and a lawn in the courtyard. All drawn here from code (no
 * downloaded picture), the same every time. It lies on the ground like a photo from above, but never on the roofs.
 */
import type { Building } from '../../../shared/contract';
import type { GroundPhoto } from './aerial';
import { planToEnu, type P2 } from './building';
import { hash32 } from './facade';

/** How far the made-up ground reaches past the building's box, metres: past what the 300 m view sees sharp, so its
 *  edge lies far off in the haze. */
export const DEMO_GROUND_MARGIN_M = 150;
/** Its picture's side in pixels: about 0.17 m a pixel for the demo block. */
const FULL_PX = 2048;
/** The haze the made-up ground fades into far off (a soft blue grey, the air between you and a distant street). */
export const DEMO_HAZE = '#5b6676';
/** Paving at the building's foot, then the pavement, the road, the pavement across it: widths in metres. */
const APRON_M = 5, WALK_M = 3.5, ROAD_M = 9;

const COLOURS = {
  grass: '#6f7b5c', grassDark: '#5f6b4d', apron: '#c9c4b9', walk: '#b3aea4', kerb: '#d8d4cb', road: '#4b4e54',
  line: '#c9c6bd', tree: '#4e6143', treeLight: '#647a56', court: '#748160',
} as const;

/** A number 0..1 from a few (seeded): where trees stand, how big they are. */
const rand = (...n: number[]) => hash32(0x7d1e, ...n) / 0x100000000;

/** The box of a ring of points. */
function boxOf(ring: P2[]) {
  const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

/**
 * Where the made-up ground lies, in metres east and north of the site: a square round the building's box (east and
 * north), `DEMO_GROUND_MARGIN_M` wider on each side. Pure, for tests.
 */
export function demoGroundExtent(building: Building, northDeg: number) {
  const enu = building.footprint.map((p) => planToEnu(p, northDeg, building.origin));
  const b = boxOf(enu);
  const half = Math.max(b.x1 - b.x0, b.y1 - b.y0) / 2 + DEMO_GROUND_MARGIN_M;
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  return { west: cx - half, east: cx + half, south: cy - half, north: cy + half, box: b, enu };
}

/**
 * The made-up ground round the demo building, or null where there is no 2D canvas (tests). `onProcessor`: there is no graphics
 * card, and a browser that pretends to have one takes half a minute over the soft shadows: it is a quarter the size, and painted straight into memory.
 */
export function demoGround(building: Building, northDeg: number, PX = FULL_PX, onProcessor = false): GroundPhoto | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas'), side = onProcessor ? PX / 4 : PX;
  canvas.width = canvas.height = side;
  const ctx = canvas.getContext('2d', onProcessor ? { willReadFrequently: true } : undefined);
  if (!ctx || typeof ctx.setTransform !== 'function' || typeof ctx.beginPath !== 'function') return null;
  const ext = demoGroundExtent(building, northDeg);
  const s = side / (ext.east - ext.west);
  // Metres east and north to pixels: north is up in the picture.
  ctx.setTransform(s, 0, 0, -s, -ext.west * s, ext.north * s);
  const rect = (x0: number, y0: number, x1: number, y1: number, fill: string) => { ctx.fillStyle = fill; ctx.fillRect(x0, y0, x1 - x0, y1 - y0); };
  const ring = (pts: P2[]) => { ctx.moveTo(pts[0]![0], pts[0]![1]); for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1]); ctx.closePath(); };

  // Lawns everywhere, mottled in big soft patches.
  rect(ext.west, ext.south, ext.east, ext.north, COLOURS.grass);
  // Each patch fades out from its middle (a radial gradient, which every browser draws), so they read as uneven
  // grass, never as circles. More and bigger patches as the ground is wider.
  const patches = Math.round(70 * ((ext.east - ext.west) / 200) ** 2);
  for (let i = 0; i < patches; i++) {
    const x = ext.west + rand(i, 1) * (ext.east - ext.west), y = ext.south + rand(i, 2) * (ext.north - ext.south);
    const r = 6 + rand(i, 3) * 14;
    const g = ctx.createRadialGradient?.(x, y, 0, x, y, r);
    if (!g) break;
    g.addColorStop(0, 'rgba(95,107,77,0.3)');
    g.addColorStop(1, 'rgba(95,107,77,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }

  // The block's street: paving at its foot, a pavement, the road, and the pavement across it, all round the box.
  const b = ext.box;
  const band = (d: number, fill: string) => rect(b.x0 - d, b.y0 - d, b.x1 + d, b.y1 + d, fill);
  const roadOut = APRON_M + WALK_M + ROAD_M + WALK_M;
  band(roadOut, COLOURS.walk);
  band(roadOut - 0.25, COLOURS.kerb);
  band(roadOut - 0.4, COLOURS.walk);
  band(APRON_M + WALK_M + ROAD_M, COLOURS.road);
  band(APRON_M + WALK_M, COLOURS.kerb);
  band(APRON_M + WALK_M - 0.15, COLOURS.walk);
  band(APRON_M, COLOURS.apron);
  // Paving joints every 1.2 m at the foot, very faint.
  ctx.strokeStyle = 'rgba(80,74,66,0.10)';
  ctx.lineWidth = 0.05;
  ctx.beginPath();
  for (let x = b.x0 - APRON_M; x <= b.x1 + APRON_M; x += 1.2) { ctx.moveTo(x, b.y0 - APRON_M); ctx.lineTo(x, b.y1 + APRON_M); }
  for (let y = b.y0 - APRON_M; y <= b.y1 + APRON_M; y += 1.2) { ctx.moveTo(b.x0 - APRON_M, y); ctx.lineTo(b.x1 + APRON_M, y); }
  ctx.stroke();
  // The road's centre line, dashed.
  const mid = APRON_M + WALK_M + ROAD_M / 2;
  ctx.strokeStyle = COLOURS.line;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 0.14;
  ctx.setLineDash?.([3, 4]);
  ctx.beginPath();
  ctx.rect(b.x0 - mid, b.y0 - mid, b.x1 - b.x0 + 2 * mid, b.y1 - b.y0 + 2 * mid);
  ctx.stroke();
  ctx.setLineDash?.([]);
  ctx.globalAlpha = 1;

  // The courtyards: a lawn with a paved edge.
  for (const h of building.holes ?? []) {
    const enu = h.map((p) => planToEnu(p, northDeg, building.origin));
    ctx.fillStyle = COLOURS.apron;
    ctx.beginPath(); ring(enu); ctx.fill();
    const c = boxOf(enu), inset = Math.min(1.6, (c.x1 - c.x0) / 6, (c.y1 - c.y0) / 6);
    rect(c.x0 + inset, c.y0 + inset, c.x1 - inset, c.y1 - inset, COLOURS.court);
  }

  // Trees along the far pavement, every 11 m or so. Each crown is a cluster of leafy lobes, lit from the south (the
  // sun at midday) and darker on its north side, over a soft shadow cast to the north, as a tree looks from above.
  const blob = (x: number, y: number, r: number) => { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); };
  const treeAt = (x: number, y: number, k: number) => {
    const r = 2.2 + rand(k, 7) * 1.4;
    const lobes = 6 + Math.floor(rand(k, 8) * 3);
    const lobe = (i: number): [number, number, number] => {
      const a = (i / lobes) * Math.PI * 2 + rand(k, 9) * 6.3;
      return [x + Math.cos(a) * r * 0.48, y + Math.sin(a) * r * 0.48, r * (0.5 + rand(k, 10 + i) * 0.16)];
    };
    // The shadow: the crown's shape moved north and softened. (One soft spot each: a blur over every tree kept the graphics card
    // busy for a second, right when the home's first picture was due.)
    const sx = x + r * 0.15, sy = y + r * 0.85, dark = ctx.createRadialGradient?.(sx, sy, r * 0.55, sx, sy, r * 1.45);
    if (dark) {
      dark.addColorStop(0, 'rgba(26,32,22,0.3)');
      dark.addColorStop(0.5, 'rgba(26,32,22,0.15)');
      dark.addColorStop(1, 'rgba(26,32,22,0)');
      ctx.fillStyle = dark;
      blob(sx, sy, r * 1.45);
    }
    // The crown: dark underneath, then each lobe lit on its south side.
    ctx.fillStyle = '#3b4c33';
    blob(x, y, r * 0.9);
    for (let i = 0; i < lobes; i++) { const [lx, ly, lr] = lobe(i); blob(lx, ly, lr); }
    for (let i = 0; i < lobes; i++) {
      const [lx, ly, lr] = lobe(i);
      const g = ctx.createRadialGradient?.(lx - lr * 0.3, ly - lr * 0.35, lr * 0.1, lx, ly, lr);
      if (!g) continue;
      g.addColorStop(0, COLOURS.treeLight);
      g.addColorStop(0.6, COLOURS.tree);
      g.addColorStop(1, 'rgba(59,76,51,0)');
      ctx.fillStyle = g;
      blob(lx, ly, lr);
    }
  };
  const out = roadOut + 3.5;
  let k = 0;
  for (let x = b.x0 - out; x <= b.x1 + out; x += 11) { treeAt(x, b.y0 - out, k++); treeAt(x, b.y1 + out, k++); }
  for (let y = b.y0 - out + 11; y < b.y1 + out; y += 11) { treeAt(b.x0 - out, y, k++); treeAt(b.x1 + out, y, k++); }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // Far off, the street goes into the haze: from about 40 % out to the edge, so it never ends as a lit square.
  const haze = ctx.createRadialGradient?.(side / 2, side / 2, side * 0.2, side / 2, side / 2, side * 0.5);
  if (haze) {
    haze.addColorStop(0, 'rgba(91,102,118,0)');
    haze.addColorStop(0.55, 'rgba(91,102,118,0.35)');
    haze.addColorStop(1, DEMO_HAZE);
    ctx.fillStyle = haze;
    ctx.fillRect(0, 0, side, side);
  }
  // (Its small copy is painted by itself, straight into memory; a picture that is there already is its own.)
  const little = onProcessor ? canvas : demoGround(building, northDeg, 512, true)?.image;
  return { image: canvas, ...(little && { little }), west: ext.west, east: ext.east, south: ext.south, north: ext.north, roof: false };
}
