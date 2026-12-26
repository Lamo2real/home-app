/**
 * Houses that stand between the eye and the home (docs/STREET.md "Seen from outside"). In the building view a whole house
 * goes when it hides a good part of the home's own house, or stands so near before the eye that only a cropped piece of
 * its wall or roof would be in the picture; it comes back when it no longer does. Never while you walk. On the way there
 * is some play in both, so nothing flickers; once the eye rests only where it is counts, not the way it came.
 * With the home open (the home view) only a house that stands before its rooms goes: it may be the other part of the
 * same house, built against it, and it would cover them whole.
 */
import * as THREE from 'three';
import { ownHouses, type P2, type StreetSpec } from '../../lib/street-spec';

/** Hides more than this part of the home's near walls: it goes. Less than that: it comes back. */
const GOES = 0.1, BACK = 0.05, FADE_MS = 260;
/** Or more than this part of the pavement and the street at the foot of those walls: a building seen without its street stands on nothing. */
const FOOT_GOES = 0.16, FOOT_BACK = 0.1;
/** How far before the walls that is looked for, metres. */
const FOOT_M = [2.5, 8] as const;
/** Nearer to the eye than this, metres, and between it and the home: a house is never whole in the picture. */
const LOOMS = 52, LOOMS_BACK = 58;
/** From further off, where the whole building fits a wide picture, a house right before the home still fills a corner with its roof: nearer than this part of the way home, up to so many metres, and no further to the side than so many. */
const WIDE = 0.72, WIDE_BACK = 0.76, WIDE_MOST = 76, WIDE_SIDE = 18;
/** A tall picture (a phone) stands further off and shows far more of what lies before the home: there every house nearer to the eye than this part of the way home would fill its lower half with a roof. */
const TALL = 0.86, TALL_BACK = 0.9;
/** Further to the side of that way than this, metres, a tall picture does not show it. */
const TALL_SIDE = 45;
/** With the home open: a house that hides more than this part of the points in its rooms goes. */
const ROOM_GOES = 0.05, ROOM_BACK = 0.02;
/** A point in the home's rooms: east, north and height in the street's own axes. */
export type RoomPoint = readonly [number, number, number];
type Block = { ring: readonly P2[]; box: [number, number, number, number]; top: number };
type Point = { e: number; n: number; y: number; nx: number; ny: number };

/** How far along the way from `a` to `b` a line leaves a ring for the last time, 0..1; -1 when it never enters. */
export function lastInside(ring: readonly P2[], a: P2, b: P2): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  let last = -1;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const p = ring[j]!, q = ring[i]!, ex = q[0] - p[0], ey = q[1] - p[1], den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((p[0] - a[0]) * ey - (p[1] - a[1]) * ex) / den, s = ((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / den;
    if (t >= 0 && t <= 1 && s >= 0 && s <= 1) last = Math.max(last, t);
  }
  return last;
}

export class Clearing {
  /** One number a house: 0 stands, 255 is gone. */
  readonly texture: THREE.DataTexture;
  private readonly data: Uint8Array; private readonly now: Float32Array; private readonly goal: Uint8Array;
  private readonly blocks: Block[]; private readonly points: Point[] = []; private readonly foot: Point[] = [];
  private readonly eye = new THREE.Vector3(Infinity, 0, 0);
  private readonly rests = new THREE.Vector3(Infinity, 0, 0);
  /** Goes up whenever a house has gone or come back: what grows on its plot (crowd.ts) follows. */
  turns = 0;
  private rooms: readonly RoomPoint[] | null = null;
  private home: P2 = [0, 0]; private on = false; private instant = false; private at = 0; private moving = false; private tall = false;

  constructor(spec: StreetSpec, baseOf: (i: number) => number) {
    const n = Math.max(1, spec.houses.length);
    this.data = new Uint8Array(n); this.now = new Float32Array(n); this.goal = new Uint8Array(n);
    this.texture = new THREE.DataTexture(this.data, 1, n, THREE.RedFormat, THREE.UnsignedByteType);
    this.texture.unpackAlignment = 1; this.texture.needsUpdate = true;
    this.blocks = spec.houses.map((h, i) => ({ ring: h.outline, box: [Math.min(...h.outline.map((p) => p[0])), Math.min(...h.outline.map((p) => p[1])), Math.max(...h.outline.map((p) => p[0])), Math.max(...h.outline.map((p) => p[1]))], top: baseOf(i) + h.eaves + Math.max(0, h.roof.top - h.eaves) * 0.5 }));
    const own = ownHouses(spec)[0], ring = own?.rings[0] ?? [], mean = (k: 0 | 1) => ring.reduce((s, p) => s + p[k] / ring.length, 0);
    this.home = [mean(0), mean(1)];
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l < 2) return;
      for (const t of [0.12, 0.5, 0.88]) for (const h of [0.05, 0.35, 0.7, 1]) this.points.push({ e: a[0] + (b[0] - a[0]) * t, n: a[1] + (b[1] - a[1]) * t, y: own!.top * h, nx: (b[1] - a[1]) / l, ny: -(b[0] - a[0]) / l });
      if (l > 8) for (const t of [0.08, 0.29, 0.5, 0.71, 0.92]) for (const o of FOOT_M) this.foot.push({ e: a[0] + (b[0] - a[0]) * t + ((b[1] - a[1]) / l) * o, n: a[1] + (b[1] - a[1]) * t - ((b[0] - a[0]) / l) * o, y: 0, nx: (b[1] - a[1]) / l, ny: -(b[0] - a[0]) / l });
    });
  }

  /** A photograph out of a window has every house standing for a moment (street/in-home.ts). Back at the same place the same ones are gone, for the choice of a resting eye keeps nothing from before. */
  set(on: boolean, instant: boolean, rooms: readonly RoomPoint[] | null = null): void { this.on = on; this.rooms = rooms; this.instant = instant; this.eye.x = this.rests.x = Infinity; this.moving = false; }

  /** The house has gone, or is going: its plot is to be seen. */
  away(i: number): boolean { return this.now[i]! > 0; }

  /** The eye in the street's own axes. True while a house is still going or coming. */
  look(eye: THREE.Vector3, time: number, tall = false): boolean {
    if (tall !== this.tall) { this.tall = tall; this.eye.x = this.rests.x = Infinity; }
    const judged = this.on || !!this.rooms;
    if (!judged) this.goal.fill(0);
    else {
      const still = eye.distanceToSquared(this.rests) < 1e-6;
      if (!still && !this.instant) { this.moving = true; if (eye.distanceToSquared(this.eye) > 0.25) { this.eye.copy(eye); this.choose(eye, true); } }
      else if (!still || this.moving) { this.moving = false; this.choose(eye, false); }
      this.rests.copy(eye);
    }
    const step = this.instant ? 1 : Math.min(1, Math.min(50, time - this.at) / FADE_MS);
    this.at = time;
    let more = judged && this.moving, changed = false; // one more picture after the last step: then it rests
    for (let i = 0; i < this.goal.length; i++) {
      const to = this.goal[i]!, d = to - this.now[i]!;
      if (!d) continue;
      const stood = !this.now[i];
      this.now[i] = Math.abs(d) <= step ? to : this.now[i]! + Math.sign(d) * step;
      this.data[i] = Math.round(this.now[i]! * 255); changed = true; more ||= this.now[i] !== to;
      if (stood !== !this.now[i]) this.turns++;
    }
    if (changed) this.texture.needsUpdate = true;
    return more;
  }

  /** `play`: what stands goes a little later, and what is gone comes back a little later. */
  private choose(eye: THREE.Vector3, play: boolean): void {
    if (!this.on) return this.chooseRooms(eye, play);
    const a: P2 = [eye.x, -eye.z], near = (p: Point) => (a[0] - p.e) * p.nx + (a[1] - p.n) * p.ny > 0, seen = this.points.filter(near), foot = this.foot.filter(near);
    if (!seen.length) return;
    const all = [...seen, ...foot], lo = [Math.min(a[0], ...all.map((p) => p.e)), Math.min(a[1], ...all.map((p) => p.n))], hi = [Math.max(a[0], ...all.map((p) => p.e)), Math.max(a[1], ...all.map((p) => p.n))];
    this.blocks.forEach((b, i) => {
      const away = !(b.box[0] < hi[0]! && b.box[2] > lo[0]! && b.box[1] < hi[1]! && b.box[3] > lo[1]!);
      const hides = (of: Point[]) => { let hid = 0; if (!away) for (const p of of) { const t = lastInside(b.ring, a, [p.e, p.n]); if (t >= 0 && eye.y + (p.y - eye.y) * t < b.top) hid++; } return hid / Math.max(1, of.length); };
      const was = play && this.goal[i] === 1, dx = Math.max(b.box[0] - a[0], 0, a[0] - b.box[2]), dy = Math.max(b.box[1] - a[1], 0, a[1] - b.box[3]);
      const hx = this.home[0] - a[0], hy = this.home[1] - a[1], on = (((b.box[0] + b.box[2]) / 2 - a[0]) * hx + ((b.box[1] + b.box[3]) / 2 - a[1]) * hy) / Math.max(1, hx * hx + hy * hy), before = on > 0 && on < 0.8;
      const aside = Math.abs(((b.box[0] + b.box[2]) / 2 - a[0]) * hy - ((b.box[1] + b.box[3]) / 2 - a[1]) * hx) / Math.max(1, Math.hypot(hx, hy)) - Math.hypot(b.box[2] - b.box[0], b.box[3] - b.box[1]) / 2;
      const way = Math.hypot(hx, hy, eye.y), far = this.tall ? (aside < TALL_SIDE ? way * (was ? TALL_BACK : TALL) : 0) : aside < WIDE_SIDE ? Math.min(WIDE_MOST, way * (was ? WIDE_BACK : WIDE)) : 0, looms = before && Math.hypot(dx, dy, Math.max(0, eye.y - b.top)) < Math.max(far, was ? LOOMS_BACK : LOOMS);
      this.goal[i] = looms || hides(seen) > (was ? BACK : GOES) || hides(foot) > (was ? FOOT_BACK : FOOT_GOES) ? 1 : 0;
    });
  }

  /** The home open: only what stands between the eye and its rooms. From inside them nothing does. */
  private chooseRooms(eye: THREE.Vector3, play: boolean): void {
    const a: P2 = [eye.x, -eye.z], rooms = this.rooms!;
    this.blocks.forEach((b, i) => {
      let hid = 0;
      for (const [e, n, y] of rooms) { const t = lastInside(b.ring, a, [e, n]); if (t >= 0 && eye.y + (y - eye.y) * t < b.top) hid++; }
      this.goal[i] = hid / Math.max(1, rooms.length) > (play && this.goal[i] === 1 ? ROOM_BACK : ROOM_GOES) ? 1 : 0;
    });
  }

  dispose(): void { this.texture.dispose(); }
}

/** The lines a house's materials need. `who`: GLSL for the number of the house. */
export const CLEAR = {
  vertexHead: 'uniform sampler2D stGone; flat varying float vGone;',
  vertex: (who: string) => `vGone = texelFetch(stGone, ivec2(0, int(${who} + 0.5)), 0).r; if (vGone > 0.996) transformed = vec3(0.0);`,
  fragmentHead: 'flat varying float vGone;',
  color: 'if (vGone > 0.004 && fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) < vGone) discard;\n',
};
