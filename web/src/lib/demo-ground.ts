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

/** How far the made-up ground reaches past the building's box, metres. */
export const DEMO_GROUND_MARGIN_M = 75;
/** Its picture's side in pixels: about 0.2 m a pixel for the demo block. */
const PX = 1024;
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

/** The made-up ground round the demo building, or null where there is no 2D canvas (tests). */
export function demoGround(building: Building, northDeg: number): GroundPhoto | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = PX;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof ctx.setTransform !== 'function' || typeof ctx.beginPath !== 'function') return null;
  const ext = demoGroundExtent(building, northDeg);
  const s = PX / (ext.east - ext.west);
  // Metres east and north to pixels: north is up in the picture.
  ctx.setTransform(s, 0, 0, -s, -ext.west * s, ext.north * s);
  const rect = (x0: number, y0: number, x1: number, y1: number, fill: string) => { ctx.fillStyle = fill; ctx.fillRect(x0, y0, x1 - x0, y1 - y0); };
  const ring = (pts: P2[]) => { ctx.moveTo(pts[0]![0], pts[0]![1]); for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1]); ctx.closePath(); };

  // Lawns everywhere, mottled in big soft patches.
  rect(ext.west, ext.south, ext.east, ext.north, COLOURS.grass);
  for (let i = 0; i < 70; i++) {
    const x = ext.west + rand(i, 1) * (ext.east - ext.west), y = ext.south + rand(i, 2) * (ext.north - ext.south);
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = COLOURS.grassDark;
    ctx.beginPath(); ctx.arc(x, y, 6 + rand(i, 3) * 14, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;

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

  // Trees along the far pavement, every 11 m or so, each with a soft shadow to the north (the sun at midday).
  const treeAt = (x: number, y: number, k: number) => {
    const r = 2.2 + rand(k, 7) * 1.4;
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = '#20261c';
    ctx.beginPath(); ctx.arc(x, y + r * 0.7, r * 1.05, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = COLOURS.tree;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = COLOURS.treeLight;
    ctx.beginPath(); ctx.arc(x - r * 0.25, y - r * 0.25, r * 0.55, 0, Math.PI * 2); ctx.fill();
  };
  const out = roadOut + 3.5;
  let k = 0;
  for (let x = b.x0 - out; x <= b.x1 + out; x += 11) { treeAt(x, b.y0 - out, k++); treeAt(x, b.y1 + out, k++); }
  for (let y = b.y0 - out + 11; y < b.y1 + out; y += 11) { treeAt(b.x0 - out, y, k++); treeAt(b.x1 + out, y, k++); }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return { image: canvas, west: ext.west, east: ext.east, south: ext.south, north: ext.north, roof: false };
}
