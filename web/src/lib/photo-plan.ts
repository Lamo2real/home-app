/**
 * What each photograph shows, and the key it is kept under (docs/LOOK.md "Photographs"). A room card shows the room as its
 * lamps and the sky are now, from what Hue has confirmed. A scene always shows after dark, so scenes can be compared:
 * in the room you picked, or else each in the room it is made for (ROOM_OF). The key holds everything the picture depends on, so a photograph is made
 * once and only again when it would look different. Pure.
 */
import { bulbsOf } from './bulbs';
import type { AppScene, HomeLayout, HomeState, Light, LightTarget } from '../../../shared/contract';
import { lightRgb } from './color';
import { movingRgb } from './moving-light';
import { suggestionScene, SUGGESTIONS } from './modes';
import { cast, lampPoint, photoWorld, sees, type P3, type PhotoWorld, type RGB3 } from './photo-rays';
import { skyStep, type SkyIn } from './photo-sky';
import { inPicture, photoSpotSteps, pictureRay, subjectPieces, type PhotoSpot, type Subject } from './photo-spot';
import { matchRooms } from './placement';
import { planScene } from './scenes';

/** Change this when the pictures come out differently: old ones are then made again. */
export const PHOTO_VERSION = 28;

export type LampShown = { rgb: RGB3; level: number };
export type PhotoSpec = {
  name: string; key: string; roomId: string; sky: SkyIn & { key: string };
  /** What the picture is of: the whole room, or what tells this scene best. */
  of: Subject;
  /** The lamps that are on and reach the picture, by Hue light id. */
  lamps: Map<string, LampShown>;
  /** 1: a lamp of the room itself is on; 0.5: only a light from the next room; 0: none. */
  lit: number;
};
/** A room seen by the camera: where it stands and which lamps reach what it sees. */
export type RoomView = { spot: PhotoSpot; world: PhotoWorld; reach: ReadonlySet<string>; /** Toward a fixed mood's sun, once asked for (`sunFor`). */ sun?: P3 };

const decode = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
/** Short and steady: the same text gives the same few letters. */
export function hash(text: string): string {
  let a = 0x811c9dc5, b = 0x1b873593;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b); b ^= b >>> 13; }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
/** Only what can be seen: a new name or a lock changes no photograph. */
export function layoutKey(l: HomeLayout): string {
  return hash(JSON.stringify([
    l.rooms.map((r) => [r.id, r.archetype, r.polygon, r.floor]), l.walls.map((w) => [w.a, w.b, w.height, w.thickness, w.openings]),
    l.fixtures.map((f) => [f.kind, f.roomId, f.position, f.hueLightId, f.bulbs, f.rotation, f.tilt, f.length, f.arms, f.heads, f.shade]),
    l.furniture.map((f) => [f.kind, f.position, f.rotation, f.size]),
  ]));
}

const area = (p: readonly (readonly [number, number])[]) => Math.abs(p.reduce((a, [x, z], i) => { const q = p[(i + 1) % p.length]!; return a + x * q[1] - q[0] * z; }, 0)) / 2;
/** The room scenes are shown in when none is picked: the living room, or the largest one with a lamp. */
export function mainRoom(l: HomeLayout): string | null {
  const lit = l.rooms.filter((r) => r.polygon.length > 2 && l.fixtures.some((f) => f.roomId === r.id));
  return [...lit].sort((a, b) => Number(b.archetype === 'living_room') - Number(a.archetype === 'living_room') || area(b.polygon) - area(a.polygon))[0]?.id ?? null;
}

/** The room each scene of the whole home is shown in: the one it is made for. Any other scene: the living room. */
const ROOM_OF: Record<string, readonly string[]> = {
  'idea:reading': ['bedroom'], 'idea:deep-work': ['office'], 'idea:evening-work': ['dining'], 'idea:late-night-work': ['office'], 'idea:night': ['bedroom'], 'idea:daylight': ['kitchen'],
  'scene:work': ['office'], 'scene:off': ['bedroom'], 'scene:dinner': ['dining', 'kitchen'], 'scene:night': ['bathroom', 'hallway', 'bedroom'],
};
export function sceneRoom(l: HomeLayout, scene: string): string | null {
  for (const kind of ROOM_OF[scene] ?? []) { const r = l.rooms.find((x) => x.archetype === kind && x.polygon.length > 2 && l.fixtures.some((f) => f.roomId === x.id)); if (r) return r.id; }
  return mainRoom(l);
}

/** A scene that is only a small light somewhere: its picture is of that lamp. A book is read in a chair, a film is on the television, the evening is spent on the sofa. So no two next to each other look alike. */
const OF: Readonly<Record<string, Subject>> = { 'scene:night': 'lamps', 'scene:reading': 'seat', 'scene:movie': 'screen', 'scene:evening': 'sofa', 'idea:cinema': 'screen' };
/**
 * Small, in one room (the shelf while you walk, the keys of a room's card), each scene is a picture of that very room, of the thing it is about there, or
 * else of another part of it: what it would like, the best first. No two of the built-in ones share a view while the room has another left.
 */
const NEAR: readonly (readonly [scene: string, wants: readonly Subject[]])[] = [
  ['scene:reading', ['seat', 'other', 'lamps', 'across']], ['scene:evening', ['sofa', 'other', 'across', 'lamps', 'room']], ['scene:work', ['desk', 'across', 'other', 'room']],
  ['scene:dinner', ['table', 'lamps', 'room']], ['scene:movie', ['screen', 'across', 'room']], ['scene:night', ['lamps']],
];
/** The view of each of them in one room. */
function nearShots(l: HomeLayout, roomId: string): ReadonlyMap<string, Subject> {
  let rooms = near.get(l);
  if (!rooms) near.set(l, (rooms = new Map()));
  let all = rooms.get(roomId);
  if (all) return all;
  rooms.set(roomId, (all = new Map()));
  const kind = l.rooms.find((r) => r.id === roomId)?.archetype ?? '';
  // (Across a hallway there is only its bare wall.)
  const has = (of: Subject) => (of === 'room' ? true : of === 'across' ? kind !== 'hallway' : of === 'lamps' ? l.fixtures.some((f) => f.roomId === roomId) : subjectPieces(l, roomId, of).size > 0);
  // Where Night light keeps a lamp on, the picture of the lamps is its own.
  const taken = new Set<Subject>(kind === 'bathroom' || kind === 'hallway' ? ['lamps'] : []);
  for (const [scene, wants] of NEAR) {
    const can = wants.filter(has), of = can.find((x) => !taken.has(x)) ?? can[0] ?? 'room';
    taken.add(of); all.set(scene, of);
  }
  return all;
}
const near = new WeakMap<HomeLayout, Map<string, Map<string, Subject>>>();
const mark = (of: Subject) => (of === 'room' ? '' : `|${of}`);

const views = new WeakMap<HomeLayout, Map<string, RoomView | null>>();
const worlds = new WeakMap<HomeLayout, PhotoWorld>();
/** Worked out once for each room of a layout. */
export function roomView(l: HomeLayout, roomId: string, of: Subject = 'room'): RoomView | null {
  let all = views.get(l);
  if (!all) views.set(l, (all = new Map()));
  const id = `${roomId}${mark(of)}`;
  const v = all.get(id);
  if (v !== undefined) return v;
  const steps = roomViewSteps(l, roomId, of);
  while (!steps.next().done) { /* to the end, at once */ }
  return all.get(id) ?? null;
}
/** The same a little at a time: afterwards `roomView` has it. */
export function* roomViewSteps(l: HomeLayout, roomId: string, of: Subject): Generator<void, void> {
  if (viewKnown(l, { roomId, of })) return;
  let world = worlds.get(l);
  if (!world) worlds.set(l, (world = photoWorld(l)));
  const apart = of === 'across' || of === 'other';
  if (apart) yield* roomViewSteps(l, roomId, 'room');
  const spot = yield* photoSpotSteps(l, roomId, world, of, apart ? roomView(l, roomId)?.spot : null);
  yield;
  let all = views.get(l);
  if (!all) views.set(l, (all = new Map()));
  all.set(`${roomId}${mark(of)}`, spot ? { spot, world, reach: lampsInReach(l, world, roomId, spot) } : null);
}

/** A sun that comes in at a window: this far to the side of the window's own way, and this high, radians. */
const SUN_IN = { aside: [0.45, 0.8], up: 0.7 } as const;
/**
 * Toward the sun in the picture of a room under a fixed mood (Live's never moves: it is the real one). As when you walk there
 * (engine/light/rooms.ts `sunInto`) it is turned so that it comes in at the room's own windows, here where the camera sees it lie.
 */
export function sunFor(v: RoomView, roomId: string, to: P3): P3 {
  if (v.sun) return v.sun;
  const { world, spot } = v, panes = world.portals.filter((p) => p.roomId === roomId);
  /** How much of what comes in falls where it can be seen. */
  const shows = (d: P3) => panes.reduce((sum, p) => {
    if (p.into[0] * d[0] + p.into[1] * d[2] > -0.1) return sum;
    let n = 0;
    for (const s of [-0.7, 0, 0.7]) for (const h of [0.2, 0.5, 0.8]) {
      const at: P3 = [p.x + p.along[0] * p.half * s + p.into[0] * 0.2, p.y0 + (p.y1 - p.y0) * h, p.z + p.along[1] * p.half * s + p.into[1] * 0.2], t = cast(world, at, [-d[0], -d[1], -d[2]]).t - 0.03;
      const q: P3 = [at[0] - d[0] * t, at[1] - d[1] * t, at[2] - d[2] * t], seen = inPicture(spot, q);
      if (seen && Math.abs(seen.u) < 0.95 && Math.abs(seen.v) < 0.95 && sees(world, spot.pos, q)) n++;
    }
    return sum + (n / 9) * p.area;
  }, 0);
  const up = Math.min(Math.atan2(to[1], Math.hypot(to[0], to[2])), SUN_IN.up);
  let best = to, most = shows(to);
  for (const p of panes) for (const a of SUN_IN.aside) for (const side of [a, -a]) {
    const c = Math.cos(side) * Math.cos(up), s = Math.sin(side) * Math.cos(up);
    const d: P3 = [-p.into[0] * c + p.along[0] * s, Math.sin(up), -p.into[1] * c + p.along[1] * s], n = shows(d);
    if (n > most + 1e-6) { most = n; best = d; }
  }
  return (v.sun = best);
}

/** Whether that is worked out already: choosing a spot takes a while, so it is done between two frames, one room at a time. */
export const viewKnown = (l: HomeLayout, v: PhotoRoom) => !!views.get(l)?.has(`${v.roomId}${mark(v.of)}`);

/** The lamps that show in a picture or light something in it: the room's own, and others through an open door. */
export function lampsInReach(l: HomeLayout, w: PhotoWorld, roomId: string, spot: PhotoSpot): Set<string> {
  const seen: P3[] = [];
  for (let i = 0; i < 12; i++) for (let j = 0; j < 8; j++) {
    const d = pictureRay(spot, ((i + 0.5) / 12) * 2 - 1, ((j + 0.5) / 8) * 2 - 1), h = cast(w, spot.pos, d);
    if (h.what !== 'out' && h.what !== 'window' && h.t < 12) { const t = h.t - 0.05; seen.push([spot.pos[0] + d[0] * t, spot.pos[1] + d[1] * t, spot.pos[2] + d[2] * t]); }
  }
  const out = new Set<string>();
  for (const f of l.fixtures) {
    if (!f.hueLightId) continue;
    const at = lampPoint(f, w.top), q = inPicture(spot, at);
    const open = (to: P3) => { const d = [to[0] - at[0], to[1] - at[1], to[2] - at[2]] as const, len = Math.hypot(...d); return len < 0.05 || cast(w, at, [d[0] / len, d[1] / len, d[2] / len], len + 1).t > len - 0.15; };
    if (f.roomId === roomId || (q && Math.abs(q.u) < 1 && Math.abs(q.v) < 1 && open(spot.pos)) || seen.filter(open).length >= 3) for (const id of bulbsOf(f)) out.add(id);
  }
  return out;
}

const shown = (l: Pick<Light, 'colorMode' | 'mirek' | 'xy'>, brightness: number): LampShown => ({ rgb: lightRgb(l).map(decode) as unknown as RGB3, level: Math.round(brightness) / 100 });
/** (What moves is photographed at its highest.) */
const asLight = (t: LightTarget, l: Light): LampShown => {
  const level = t.brightness ?? (l.on ? l.brightness : 100), moving = movingRgb(t.effect);
  return moving ? { rgb: moving.map(decode) as unknown as RGB3, level: Math.round(level) / 100 } : still(t, l, level);
};
const still = (t: LightTarget, l: Light, level: number): LampShown => shown({ colorMode: t.xy ? 'xy' : 'ct', xy: t.xy ?? null, mirek: t.mirek ?? (t.xy ? null : l.mirek) }, level);

export type PlanInput = {
  layout: HomeLayout; home: HomeState; scenes: readonly AppScene[]; sky: SkyIn & { /** A mood you picked, not the real sky. */ fixed?: boolean };
  /** The room picked for scenes: its id in the layout, and in Hue. */
  picked: { roomId: string; hueRoomId: string | null } | null;
  size: string;
};

/** A room of the layout and the Hue room it stands for. */
const inRoom = (l: HomeLayout, h: HomeState, roomId: string) => ({ roomId, hueRoomId: [...matchRooms(l, h)].find(([, r]) => r.id === roomId)?.[0] ?? null });

/** A name's parts, and the room picked for it: the one the card names, the whole home (''), or else the one picked on Home. */
function parts(name: string, s: PlanInput) {
  const cut = name.indexOf(':'), id = name.slice(cut + 1), [kind, room] = name.slice(name[0] === '~' ? 1 : 0, cut).split('@');
  return { kind, id, into: room === undefined ? s.picked : room ? inRoom(s.layout, s.home, decodeURIComponent(room)) : null };
}
export type PhotoRoom = { roomId: string; of: Subject };
/**
 * The room a scene (`scene:movie`, `idea:night`) is shown in, and what of it. `picked`: the room chosen, null for the whole home.
 * For the whole home each is seen from the spot that tells it best, in the room it is made for. With a room picked every picture is of that room,
 * never of another: a small one of what the scene is about there or of a part of its own (`NEAR`). `compare`: the large ones of one room on
 * Scenes, all from one spot, so their light can be compared.
 */
export function sceneShot(l: HomeLayout, scene: string, picked: string | null, compare = false): PhotoRoom | null {
  if (picked) return { roomId: picked, of: compare ? (OF[scene] === 'lamps' ? 'lamps' : 'room') : nearShots(l, picked).get(scene) ?? 'room' };
  const roomId = sceneRoom(l, scene), of = OF[scene] ?? 'room';
  return roomId ? { roomId, of: of === 'room' || of === 'lamps' || subjectPieces(l, roomId, of).size ? of : 'room' } : null;
}
/** Every view the small pictures of a room are taken from, for a room that has lamps: worked out before anyone walks in (ui/look/photos.ts). */
export const nearViews = (l: HomeLayout): PhotoRoom[] => l.rooms.filter((r) => l.fixtures.some((f) => f.roomId === r.id && f.hueLightId))
  .flatMap((r) => [...new Set<Subject>(['room', ...nearShots(l, r.id).values()])].map((of) => ({ roomId: r.id, of })));
/** Which room the photograph called `name` is taken in; null when there is none. */
export function photoRoom(name: string, s: PlanInput): PhotoRoom | null {
  const { kind, id, into } = parts(name, s);
  if (kind === 'room') return s.layout.rooms.some((r) => r.id === id) ? { roomId: id, of: 'room' } : null;
  return sceneShot(s.layout, `${kind}:${id}`, into?.roomId ?? null, name.includes('@') && name[0] !== '~');
}

/** What the photograph called `name` (photoName in photo-store.ts) shows now, or null when there is nothing to show. */
export function photoSpec(name: string, s: PlanInput): PhotoSpec | null {
  const { kind, id, into } = parts(name, s), at = photoRoom(name, s), roomId = at?.roomId ?? null;
  const lamps = new Map<string, LampShown>();
  let sky: ReturnType<typeof skyStep>;
  if (kind === 'room') {
    const v = s.sky.fixed && s.sky.direct && roomId ? roomView(s.layout, roomId) : null;
    sky = skyStep(v ? { ...s.sky, dir: sunFor(v, roomId!, s.sky.dir) } : s.sky);
    for (const l of s.home.lights) if (l.on && l.reachable) lamps.set(l.id, shown(l, l.brightness));
  } else {
    const idea = kind === 'idea' ? SUGGESTIONS.find((x) => x.key === id) : undefined;
    const scene = idea ? suggestionScene(idea, s.home, s.layout, 'idea') : kind === 'scene' ? s.scenes.find((x) => x.id === id) : undefined;
    if (!scene) return null;
    sky = skyStep({ altitude: -20, dir: [0, 1, 0], direct: 0 });
    const by = new Map(s.home.lights.map((l) => [l.id, l]));
    for (const [lid, t] of planScene(scene, s.home, into?.hueRoomId ?? null).expected) { const l = by.get(lid); if (l && t.on) lamps.set(lid, asLight(t, l)); }
  }
  const of = at?.of ?? 'room', view = roomId ? roomView(s.layout, roomId, of) : null;
  if (!roomId || !view) return null;
  for (const lid of [...lamps.keys()]) if (!view.reach.has(lid)) lamps.delete(lid);
  const lit = [...lamps].map(([lid, l]) => `${lid}=${l.level.toFixed(2)},${l.rgb.map((v) => v.toFixed(2)).join()}`).sort().join(';');
  const own = new Set(s.layout.fixtures.filter((f) => f.roomId === roomId).flatMap(bulbsOf));
  return { name, roomId, of, sky, lamps, lit: [...lamps.keys()].some((id) => own.has(id)) ? 1 : lamps.size ? 0.5 : 0, key: `${PHOTO_VERSION}.${s.size}.${layoutKey(s.layout)}.${hash(`${roomId}${mark(of)}|${sky.key}|${lit}`)}` };
}
