/**
 * What each photograph shows, and the key it is kept under (docs/LOOK.md "Photographs"). A room card shows the room as its
 * lamps and the sky are now, from what Hue has confirmed. A scene always shows after dark, so scenes can be compared:
 * in the room you picked, or else each in the room it is made for (ROOM_OF). The key holds everything the picture depends on, so a photograph is made
 * once and only again when it would look different. Pure.
 */
import type { AppScene, HomeLayout, HomeState, Light, LightTarget } from '../../../shared/contract';
import { lightRgb } from './color';
import { suggestionScene, SUGGESTIONS } from './modes';
import { cast, lampPoint, photoWorld, type P3, type PhotoWorld, type RGB3 } from './photo-rays';
import { skyStep, type SkyIn } from './photo-sky';
import { inPicture, photoSpot, pictureRay, subjectPieces, type PhotoSpot, type Subject } from './photo-spot';
import { matchRooms } from './placement';
import { planScene } from './scenes';

/** Change this when the pictures come out differently: old ones are then made again. */
export const PHOTO_VERSION = 22;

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
export type RoomView = { spot: PhotoSpot; world: PhotoWorld; reach: ReadonlySet<string> };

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
    l.fixtures.map((f) => [f.kind, f.roomId, f.position, f.hueLightId, f.rotation, f.tilt, f.length, f.arms, f.heads, f.shade]),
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
const mark = (of: Subject) => (of === 'room' ? '' : `|${of}`);

const views = new WeakMap<HomeLayout, Map<string, RoomView | null>>();
const worlds = new WeakMap<HomeLayout, PhotoWorld>();
/** Worked out once for each room of a layout. */
export function roomView(l: HomeLayout, roomId: string, of: Subject = 'room'): RoomView | null {
  let all = views.get(l);
  if (!all) views.set(l, (all = new Map()));
  const id = `${roomId}${mark(of)}`;
  let v = all.get(id);
  if (v !== undefined) return v;
  let world = worlds.get(l);
  if (!world) worlds.set(l, (world = photoWorld(l)));
  const spot = photoSpot(l, roomId, world, of);
  v = spot ? { spot, world, reach: lampsInReach(l, world, roomId, spot) } : null;
  all.set(id, v);
  return v;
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
    if (f.roomId === roomId || (q && Math.abs(q.u) < 1 && Math.abs(q.v) < 1 && open(spot.pos)) || seen.filter(open).length >= 3) out.add(f.hueLightId);
  }
  return out;
}

const shown = (l: Pick<Light, 'colorMode' | 'mirek' | 'xy'>, brightness: number): LampShown => ({ rgb: lightRgb(l).map(decode) as unknown as RGB3, level: Math.round(brightness) / 100 });
const asLight = (t: LightTarget, l: Light): LampShown => shown({ colorMode: t.xy ? 'xy' : 'ct', xy: t.xy ?? null, mirek: t.mirek ?? (t.xy ? null : l.mirek) }, t.brightness ?? (l.on ? l.brightness : 100));

export type PlanInput = {
  layout: HomeLayout; home: HomeState; scenes: readonly AppScene[]; sky: SkyIn;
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
/** The room a scene (`scene:movie`, `idea:night`) is shown in, and what of it. `picked`: the room chosen, null for the whole home. */
export function sceneShot(l: HomeLayout, scene: string, picked: string | null): PhotoRoom | null {
  const roomId = picked ?? sceneRoom(l, scene);
  if (!roomId) return null;
  // In one room all its scenes are seen from the same spot, so they can be compared; for the whole home each from the one that tells it best.
  const of = OF[scene] ?? 'room';
  return { roomId, of: of === 'room' || of === 'lamps' || (!picked && subjectPieces(l, roomId, of).size) ? of : 'room' };
}
/** Which room the photograph called `name` is taken in; null when there is none. */
export function photoRoom(name: string, s: PlanInput): PhotoRoom | null {
  const { kind, id, into } = parts(name, s);
  if (kind === 'room') return s.layout.rooms.some((r) => r.id === id) ? { roomId: id, of: 'room' } : null;
  return sceneShot(s.layout, `${kind}:${id}`, into?.roomId ?? null);
}

/** What the photograph called `name` (photoName in photo-store.ts) shows now, or null when there is nothing to show. */
export function photoSpec(name: string, s: PlanInput): PhotoSpec | null {
  const { kind, id, into } = parts(name, s), at = photoRoom(name, s), roomId = at?.roomId ?? null;
  const lamps = new Map<string, LampShown>();
  let sky: ReturnType<typeof skyStep>;
  if (kind === 'room') {
    sky = skyStep(s.sky);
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
  const own = new Set(s.layout.fixtures.filter((f) => f.roomId === roomId).map((f) => f.hueLightId));
  return { name, roomId, of, sky, lamps, lit: [...lamps.keys()].some((id) => own.has(id)) ? 1 : lamps.size ? 0.5 : 0, key: `${PHOTO_VERSION}.${s.size}.${layoutKey(s.layout)}.${hash(`${roomId}${mark(of)}|${sky.key}|${lit}`)}` };
}
