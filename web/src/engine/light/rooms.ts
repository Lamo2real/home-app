/**
 * The light that comes round in a room (docs/LIVE-SUN.md "The rooms"), worked out with arithmetic, not drawn: the lamps'
 * and windows' light in the room, times what its walls send back, over its surface. One soft colour a space, changed only
 * when a lamp or the sky changes: it is why a lit room's walls are never black, and why a red lamp warms a whole room. An
 * open doorway lets each room's light into the next. Lamps also keep to their own space while the view moves (no light
 * through walls); the still view then traces the real shadows. Which space a spot is in: plan-map.ts.
 */
import * as THREE from 'three';
import type { HomeLayout } from '../../../../shared/contract';
import { lum, type Rgb } from './moods';
import { NO_HOME, planHome, type Home, type Space } from './plan-map';
import { clearRooms, MAX_DOORS, MAX_POINTS, put, roomLamps, setPlanMap } from './shared';

export type RoomWindow = { at: THREE.Vector3; normal: THREE.Vector3; w: number; h: number; deep: number };
export type RoomShape = Space & {
  /** The surface of its walls, floor and ceiling, m². */
  area: number;
  /** Openings to other spaces: which one, how large (m²), and where. */
  doors: { to: number; area: number; at: [number, number] }[];
  /** Windows in outside walls; `normal` points into the room, `deep` is half the wall. */
  windows: RoomWindow[];
  /** A bathroom: white tiles send most of the light back, again and again. */
  tiled: boolean;
};
/** The home's spaces with all this needs of them, and what is where. */
export type Rooms = { list: RoomShape[]; at: Home['at']; home: Home };
export const NO_ROOMS: Rooms = { list: [], at: () => -1, home: NO_HOME };
/** A lamp as this needs it: where it is, and what light it has. */
export type RoomLamp = { source: THREE.Vector3; light: THREE.PointLight | THREE.SpotLight | null };

/** How high rooms are taken to be, metres. */
const HIGH = 2.6;

/** Standing in a room its windows are what lights it: how much of what a wall outside gets they give, most by day. */
const WINDOW_KEY = { night: 1.7, day: 6 } as const;
export const windowKey = (day: number) => WINDOW_KEY.night + (WINDOW_KEY.day - WINDOW_KEY.night) * day;

/** The colour of that light. At night the eye is set for warm lamps (`wb`): most of that is taken out again, or moonlight on a desk is a bright blue spot. */
export const windowLight = (sky: Readonly<Rgb>, wb: ArrayLike<number>, day: number): Rgb =>
  sky.map((v, i) => v * Math.pow(Math.max(0.05, wb[i] || 1), -0.8 * (1 - day))) as Rgb;

/** The spaces with their windows and doorways, from the layout. */
export function roomShapes(layout: HomeLayout): Rooms {
  const home = planHome(layout), at = home.at;
  const list: RoomShape[] = home.spaces.map((s) => ({ ...s, area: Math.max(4, 2 * s.floor + s.round * HIGH), windows: [], doors: [], tiled: s.ids.every((id) => layout.rooms.some((r) => r.id === id && r.archetype === 'bathroom')) }));
  for (const wall of layout.walls) {
    const [ax, az] = wall.a, [bx, bz] = wall.b;
    const len = Math.hypot(bx - ax, bz - az);
    if (!(len > 1e-3)) continue;
    const ux = (bx - ax) / len, uz = (bz - az) / len;
    for (const o of wall.openings ?? []) {
      if (!Number.isFinite(o.at) || !(o.width > 0)) continue;
      const cx = ax + ux * o.at, cz = az + uz * o.at;
      const roomAt = (side: number, off: number) => at(cx - uz * side * off, cz + ux * side * off);
      if (o.kind !== 'window') {
        const i = roomAt(1, 0.4), j = roomAt(-1, 0.4);
        if (i < 0 || j < 0 || i === j) continue;
        const area = o.width * ((o.head ?? 2.05) - (o.sill ?? 0));
        list[i]!.doors.push({ to: j, area, at: [cx, cz] });
        list[j]!.doors.push({ to: i, area, at: [cx, cz] });
        continue;
      }
      const sill = o.sill ?? 0.45, head = o.head ?? 2.15;
      for (const side of [1, -1]) {
        const i = roomAt(side, 0.4);
        if (i < 0 || roomAt(-side, 0.6) >= 0) continue;
        list[i]!.windows.push({
          at: new THREE.Vector3(cx, (sill + head) / 2, cz), normal: new THREE.Vector3(-uz * side, 0, ux * side),
          w: o.width, h: head - sill, deep: (wall.thickness ?? 0.2) / 2 + 0.02,
        });
      }
    }
  }
  setPlanMap(home.map.box, home.map.data);
  for (let i = 0; i < MAX_DOORS; i++) {
    const d = home.doors[i];
    put('ltDoor', d?.at[0] ?? 0, d?.at[1] ?? 0, d ? Math.atan2(d.u[1], d.u[0]) : 0, d ? Math.round(d.half * 100) + d.head / 10 : 0, i);
  }
  return { list, at, home };
}

/** A sun that comes into a room: how far to the side of the window's own way, and how high, radians. Its patch lies long and slanting on the floor. */
const SUN_IN = { aside: 0.66, up: 0.75, enough: 0.6, skims: 0.6, least: 0.105 } as const;
/**
 * Turns a fixed mood's sun so that it shines into this room by its windows (Live's never moves: it is the real one). It keeps
 * its place when enough comes in already, and goes no further round than it must. `to`: toward the sun, changed in place.
 * `corner`: in a room with windows on two sides it comes in by the one and skims the house you see through the other, so that wall
 * stands in the sun with the shadows of its own sills and eaves on it, and not in its own shade.
 */
export function sunInto(room: Pick<RoomShape, 'windows'>, to: THREE.Vector3, corner = false) {
  const comes = (x: number, z: number) => room.windows.reduce((s, w) => s + w.w * w.h * Math.max(0, -(w.normal.x * x + w.normal.z * z)), 0);
  const flat = Math.hypot(to.x, to.z) || 1, x0 = to.x / flat, z0 = to.z / flat;
  let best = comes(x0, z0) / SUN_IN.enough, x = x0, z = z0;
  for (const w of room.windows) for (const side of [1, -1]) {
    const c = Math.cos(SUN_IN.aside), s = side * Math.sin(SUN_IN.aside), a = -w.normal.x * c + w.normal.z * s, b = -w.normal.z * c - w.normal.x * s;
    // Of two that light the room as well, the one nearer to where it stood.
    const in_ = comes(a, b) * (1 + 0.1 * (a * x0 + b * z0));
    if (in_ > best + 1e-6) { best = in_; x = a; z = b; }
  }
  if (corner) {
    let most = 0;
    for (const w of room.windows) for (const v of room.windows) {
      if (Math.abs(w.normal.x * v.normal.x + w.normal.z * v.normal.z) > 0.3) continue;
      const c = Math.cos(SUN_IN.skims), s = Math.sin(SUN_IN.skims), a = -w.normal.x * c + v.normal.x * s, b = -w.normal.z * c + v.normal.z * s, l = Math.hypot(a, b), in_ = comes(a / l, b / l);
      // Seen through the larger windows; and enough of it still comes in.
      const seen = in_ < SUN_IN.least * room.windows.reduce((n, q) => n + q.w * q.h, 0) ? 0 : room.windows.reduce((n, q) => n + q.w * q.h * Math.max(0, q.normal.x * a + q.normal.z * b), 0) / l;
      if (seen > most + 1e-6) { most = seen; x = a / l; z = b / l; }
    }
  }
  if (x === x0 && z === z0) return;
  const up = Math.min(Math.asin(THREE.MathUtils.clamp(to.y, 0, 1)), SUN_IN.up);
  to.set(x * Math.cos(up), Math.sin(up), z * Math.cos(up));
}

/** How squarely the sun stands before a room's windows, 0 (behind the house, or no window) .. 1. */
export function sunShare(room: Pick<RoomShape, 'windows'>, to: THREE.Vector3): number {
  const flat = Math.hypot(to.x, to.z) || 1;
  let sum = 0, all = 0;
  for (const w of room.windows) { sum += w.w * w.h * Math.max(0, -(w.normal.x * to.x + w.normal.z * to.z) / flat); all += w.w * w.h; }
  return all ? sum / all : 0;
}

/** How squarely the sun shines on what stands across from a room's windows, 0 .. 1: on the walls that face them. */
export function sunny(room: Pick<RoomShape, 'windows'>, to: THREE.Vector3): number {
  let sum = 0, all = 0;
  for (const w of room.windows) { sum += w.w * w.h * Math.max(0, w.normal.x * to.x + w.normal.z * to.z); all += w.w * w.h; }
  return all ? sum / all : 0;
}

/** Where the sun that comes in by a room's windows falls on its floor (plan), the largest first; `size`: how much of it comes in, as m² square to it. */
export function sunPatches(room: Pick<RoomShape, 'windows' | 'box'>, to: THREE.Vector3): { at: [number, number]; size: number }[] {
  if (to.y < 0.05) return [];
  const [x0, z0, x1, z1] = room.box;
  return room.windows.map((w) => {
    const far = w.at.y / to.y;
    return {
      at: [THREE.MathUtils.clamp(w.at.x - to.x * far, x0, x1), THREE.MathUtils.clamp(w.at.z - to.z * far, z0, z1)] as [number, number],
      size: w.w * w.h * Math.max(0, -(w.normal.x * to.x + w.normal.z * to.z)),
    };
  }).filter((p) => p.size > 0.05).sort((a, b) => b.size - a.size);
}

/** How much of the light the room's surfaces send back, over what they keep: grey walls 1, white ones 1.5. */
const ROUND = 1.35;
/** That much more in a room of white tiles. */
const TILED = 2.2;
/** How much of the sun's patch on a floor comes back up. */
const PATCH = 0.45;
/** How one-sided the light that comes round is: it leans to where the lamp or the window is. */
export const LEAN = 0.6;

export type RoomsLight = {
  /** Each room's light from its own lamps, windows and doorways (not from its open top: that follows the white balance). */
  own: Rgb[];
  /** What comes round in each room, as its walls show it. */
  round: Rgb[];
};

/**
 * Works the rooms' light out and writes it for the shaders. `sky`: the light on a wall outside, which comes in by the
 * windows, `seen` the same as this picture shows it; `open`: what falls in from above while the home is seen without its ceilings (black when it is shut); `doors`: how much more than it is a lit room sends through its doorways.
 */
export function lightRooms({ list: rooms, at: roomOf }: Rooms, lamps: Iterable<RoomLamp>, points: readonly THREE.PointLight[], sky: THREE.Color, open: THREE.Color, sun?: { to: THREE.Vector3; light: THREE.Color }, seen = sky, doors = 1): RoomsLight {
  const light: Rgb[] = rooms.map(() => [0, 0, 0]);
  /** The same with every lamp in its own colour: what the eye gets used to. */
  const own: Rgb[] = rooms.map(() => [0, 0, 0]);
  /** The middle of each room's light, weighed: x y z and how much. */
  const from = rooms.map(() => [0, 0, 0, 0]);
  const add = (i: number, c: Rgb, x: number, y: number, z: number, as = c) => {
    const f = light[i]!, o = own[i]!, m = from[i]!, w = lum(c);
    f[0] += c[0]; f[1] += c[1]; f[2] += c[2];
    o[0] += as[0]; o[1] += as[1]; o[2] += as[2];
    m[0]! += x * w; m[1]! += y * w; m[2]! += z * w; m[3]! += w;
  };
  roomLamps.value.fill(0);
  for (const { source, light: l } of lamps) {
    if (!l || !(l.intensity > 0)) continue;
    const i = roomOf(source.x, source.z);
    if (i < 0) continue;
    const spot = (l as THREE.SpotLight).isSpotLight ? 2 * Math.PI * (1 - Math.cos((l as THREE.SpotLight).angle)) : 4 * Math.PI;
    const k = l.intensity * spot * 0.8, each = (k * ROUND) / rooms[i]!.area;
    ([l.color.r, l.color.g, l.color.b] as const).forEach((v, c) => { roomLamps.value[i * 3 + c]! += v * each; });
    const t = (l.userData.own as THREE.Color | undefined) ?? l.color;
    add(i, [l.color.r * k, l.color.g * k, l.color.b * k], source.x, source.y, source.z, [t.r * k, t.g * k, t.b * k]);
  }
  rooms.forEach((r, i) => {
    for (const w of r.windows) { const a = w.w * w.h * 1.15; add(i, [seen.r * a, seen.g * a, seen.b * a], w.at.x, w.at.y, w.at.z, [sky.r * a, sky.g * a, sky.b * a]);
      // The sun's patch lights the room from where it falls: on the floor, or on the wall across.
      const q = sun ? -w.normal.dot(sun.to) * w.w * w.h * PATCH : 0;
      if (!sun || !(q > 0)) continue;
      const far = Math.min(w.at.y / Math.max(0.05, sun.to.y), 3), x = Math.min(r.box[2], Math.max(r.box[0], w.at.x - sun.to.x * far)), z = Math.min(r.box[3], Math.max(r.box[1], w.at.z - sun.to.z * far));
      add(i, [sun.light.r * q, sun.light.g * q, sun.light.b * q], x, Math.max(0.1, w.at.y - sun.to.y * far), z);
    }
  });
  // What goes round in one room comes through its doorways into the next, twice over (a hall between two rooms).
  for (let turn = 0; turn < 2; turn++) {
    const was = light.map((f) => [...f] as Rgb), wasOwn = own.map((f) => [...f] as Rgb);
    rooms.forEach((r, i) => {
      for (const d of r.doors) {
        const share = (doors * d.area * ROUND) / rooms[d.to]!.area / (turn + 1), f = was[d.to]!, o = wasOwn[d.to]!;
        add(i, [f[0] * share, f[1] * share, f[2] * share], d.at[0], 1.1, d.at[1], [o[0] * share, o[1] * share, o[2] * share]);
      }
    });
  }
  const round: Rgb[] = [], shut = lum(open.toArray()) <= 0;
  rooms.forEach((r, i) => {
    const f = light[i]!, m = from[i]!;
    const top = r.floor * 0.55;
    // Without its ceiling less of a lamp's light comes back. The walls are a little warm: what comes round is too.
    const k = ((shut ? 1 : 0.72) * ROUND * (r.tiled ? TILED : 1)) / r.area;
    const c: Rgb = [(f[0] + open.r * top) * k * 1.04, (f[1] + open.g * top) * k, (f[2] + open.b * top) * k * 0.93];
    round.push(c);
    put('ltRoomBox', r.box[0], r.box[1], r.box[2], r.box[3], i);
    // The last number: how far it is to the far end, so a large space gets darker away from its light.
    put('ltRoomAmb', c[0], c[1], c[2], Math.max(1.5, Math.hypot(r.box[2] - r.box[0], r.box[3] - r.box[1]) / 2), i);
    if (m[3]! > 1e-6) put('ltRoomFrom', m[0]! / m[3]!, m[1]! / m[3]!, m[2]! / m[3]!, LEAN, i);
    else put('ltRoomFrom', 0, 0, 0, 0, i);
  });
  clearRooms(rooms.length);
  const p = new THREE.Vector3();
  for (let i = 0; i < MAX_POINTS; i++) {
    const l = points[i], k = l ? roomOf(l.getWorldPosition(p).x, p.z) : -1;
    put('ltLampRoom', k + 1, 0, (l?.userData.shade as number | undefined) ?? 0, 0, i);
  }
  return { own, round };
}
