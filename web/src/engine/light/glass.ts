/**
 * Window glass (docs/WINDOW-VIEWS.md "The glass itself"). Clean glass has no colour of its own: the outside comes through
 * it as it is, and over it lies what it mirrors of the lit room you stand in: a little straight on, more at a slant, and
 * by day only faintly: the outside outshines it.
 *
 * What it mirrors is worked out for each of its points and drawn nowhere else: one look into the room's own box, with its
 * furniture as soft dark shapes, its doorways and other windows, its lamps where they really hang, and you. All of that
 * is numbers written here (`reflect`), never three's own lights: the still view puts those away and brings its own, and the
 * lamps would go out in the glass the moment you stand still.
 *
 * It lies over the picture by "one, and what is left" (the blending below): the same for the moving view, whose picture is
 * finished already, and the still view, which adds up light. Switched by a number: the tour keeps its own panes.
 */
import * as THREE from 'three';
import type { Fixture, Furniture, HomeLayout } from '../../../../shared/contract';
import { furnitureParts, resolveFixture } from '../../lib/catalog';
import { smallScreen } from './pace';
import { CELLS } from './plan-map';
import type { RoomLamp, Rooms } from './rooms';

export const MAX_THINGS = 26, MAX_SHINES = 10;
/** A box in a space: x0 y0 z0, x1 y1 z1, its colour (linear), how much light it has of its own (a doorway), and the space it is in. */
export type Thing = { lo: [number, number, number]; hi: [number, number, number]; colour: [number, number, number]; space: number; to?: number; pane?: true; cloth?: true };

/** The windows of so many walls show the real room in the still view (engine/mirrors.ts `panes`). */
export const REAL = 2;
const vecs = (n: number) => ({ value: new Float32Array(4 * n) });
/** Only the glass reads these. */
export const mirrored = {
  /** The furniture: its low corner and its space, counted from 1 (0: none); its high corner, w: 1 for a window, 2 for a curtain; its colour, w: 1 when that is light already. */
  lgLow: vecs(MAX_THINGS), lgHigh: vecs(MAX_THINGS), lgInk: vecs(MAX_THINGS),
  /** The lamps: where, and the space; their light, and their shape in one number (`shapeOf`). */
  lgLamp: vecs(MAX_SHINES), lgLight: vecs(MAX_SHINES),
  /** You: x, z, how tall, 1 when you are there. */
  lgYou: vecs(1),
};
/** The room as it really stands in the panes of a wall, for the still view; and the eye that looks at it. */
export const realRoom = {
  /** The way the wall faces (x, z), how far off it is that way, 1 when there is a picture; the picture; where on it a spot of the world lies. */
  lgReal: vecs(REAL),
  lgReal0: { value: null as THREE.Texture | null }, lgReal1: { value: null as THREE.Texture | null },
  lgRealAt0: { value: new THREE.Matrix4() }, lgRealAt1: { value: new THREE.Matrix4() },
  /** How wide the eye is open: what looks brighter than a white wall in a lit room is a lamp. */
  lgEye: { value: 1 },
};

const INK: Record<string, string> = {
  sofa: '#b5a88f', armchair: '#4a3828', chair: '#c9bda8', tv: '#0c0b0a', tv_console: '#5b3c26', bench: '#8d6240', nightstand: '#7d4a2c', island: '#d5cfc4', bed: '#cdc3b3', wardrobe: '#ddd8ce', shelf: '#5a4130', bookshelf: '#5a4130',
  plant: '#3f5430', dining_table: '#a06f43', table: '#8d6240', coffee_table: '#8d6240', desk: '#7d5536', counter: '#d5cfc4', fridge: '#dcdad5', cabinet: '#d0c7b9',
  bathtub: '#f1efea', toilet: '#f1efea', shower: '#c9d6da', washing_machine: '#eeede9',
};
const ink = (css: string) => new THREE.Color(css).toArray() as [number, number, number];
/** A piece of furniture's own colour, seen from afar (linear). */
export const inkOf = (kind: string) => ink(INK[kind] ?? '#9a7f63');
/** Flat on the floor, or on a wall without standing out: nothing to see of it in the dark. */
const FLAT = new Set(['rug', 'mirror', 'sink']);
/** Nothing is thinner than this in the glass, metres: a thin thing would come and go between two points of the picture. */
const THIN = 0.04;

const boxOf = (f: Furniture, p: ReturnType<typeof furnitureParts>[number]) => {
  const a = ((f.rotation ?? 0) * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)), [x, y, z] = f.position;
  const cx = x + p.x * Math.cos(a) + p.z * Math.sin(a), cz = z - p.x * Math.sin(a) + p.z * Math.cos(a);
  const hx = Math.max(THIN / 2, p.hw * c + p.hd * s), hz = Math.max(THIN / 2, p.hw * s + p.hd * c);
  return { lo: [cx - hx, y + p.y0, cz - hz], hi: [cx + hx, y + p.y1, cz + hz] } as Pick<Thing, 'lo' | 'hi'>;
};

const CLOTHED = new Set(['living_room', 'dining', 'bedroom', 'kids_bedroom', 'office']);
/** Whether the room at this spot has curtains. */
function hung(layout: HomeLayout, x: number, z: number): boolean {
  const room = layout.rooms.find(({ polygon: p }) => p?.length > 2 && p.reduce((in_, a, i) => { const b = p[(i + 1) % p.length]!; return (a[1] > z) !== (b[1] > z) && x < a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0]) ? !in_ : in_; }, false));
  return !!room && CLOTHED.has(room.archetype);
}

/** What the glass can show of a plan: the furniture, the doorways and the windows of every space, the largest first. */
export function glassThings(layout: HomeLayout, rooms: Rooms): Thing[] {
  const out: Thing[] = [];
  for (const f of layout.furniture) {
    if (FLAT.has(f.kind) || !f.position?.every(Number.isFinite)) continue;
    const space = rooms.at(f.position[0], f.position[2]);
    if (space < 0) continue;
    for (const p of furnitureParts(f)) {
      const b = boxOf(f, p);
      if ([...b.lo, ...b.hi].every(Number.isFinite)) out.push({ ...b, colour: inkOf(f.kind), space });
    }
  }
  rooms.list.forEach((r, space) => {
    // Another window of the room is a dark hole in its wall at night and the brightest thing in it by day, a doorway as light as the room behind it.
    for (const w of r.windows) {
      const x = Math.abs(w.normal.x) > 0.5 ? 0.08 : w.w / 2, z = Math.abs(w.normal.x) > 0.5 ? w.w / 2 : 0.08;
      const at = w.at.clone().addScaledVector(w.normal, w.deep);
      out.push({ lo: [at.x - x, at.y - w.h / 2, at.z - z], hi: [at.x + x, at.y + w.h / 2, at.z + z], colour: [0.012, 0.013, 0.018], space, pane: true });
      // Its curtains, one at each side of it (furniture/wall-plan.ts has the same measures).
      if (w.at.y + w.h / 2 < 1.6 || !hung(layout, w.at.x + w.normal.x * 0.5, w.at.z + w.normal.z * 0.5)) continue;
      const wide = Math.min(0.36, Math.max(0.2, w.w * 0.2)), top = w.at.y + w.h / 2 + 0.11, off = w.deep + 0.08;
      for (const side of [-1, 1]) {
        const mid = side * (w.w / 2 - 0.05 + wide / 2), cx = w.at.x + w.normal.x * off - w.normal.z * mid, cz = w.at.z + w.normal.z * off + w.normal.x * mid, across = Math.abs(w.normal.x) > 0.5;
        out.push({ lo: [cx - (across ? 0.05 : wide / 2), 0.02, cz - (across ? wide / 2 : 0.05)], hi: [cx + (across ? 0.05 : wide / 2), top, cz + (across ? wide / 2 : 0.05)], colour: ink('#e9e3d7'), space, cloth: true });
      }
    }
    for (const d of r.doors) {
      const [x0, z0, x1, z1] = r.box, wide = d.area / 4.1, side = Math.min(Math.abs(d.at[0] - x0), Math.abs(d.at[0] - x1)) < Math.min(Math.abs(d.at[1] - z0), Math.abs(d.at[1] - z1));
      const hx = side ? 0.14 : wide, hz = side ? wide : 0.14;
      out.push({ lo: [d.at[0] - hx, 0, d.at[1] - hz], hi: [d.at[0] + hx, 2.05, d.at[1] + hz], colour: [0.6, 0.57, 0.52], space, to: d.to });
    }
  });
  const size = ({ lo, hi }: Thing) => (hi[1] - lo[1]) * Math.max(hi[0] - lo[0], hi[2] - lo[2]);
  return out.filter((t) => t.hi[1] > 0.3).sort((a, b) => size(b) - size(a));
}

/** What a lamp looks like in the glass: 1 a shade on a post from the floor, 2 a bowl under the ceiling, 3 a shade on its cord, 4 a shade by itself. */
const LOOK: Partial<Record<Fixture['kind'], number>> = { floor_lamp: 1, ceiling: 2, pendant: 3 };
/** How narrow a shade is at its top, in tenths of its foot. */
const TOP: Record<string, number> = { cylinder: 9, drum: 9, cone: 3, empire: 5, dome: 5, bell: 4, globe: 7 };

/**
 * A lamp's shape in one number, for the shader to take apart: its top (tenths) in thousands, its look in hundreds, half its width in whole
 * centimetres, half its height (metres, under 1) after the point. 0: a strip, whose light is all there is to see.
 */
export function shapeOf(f: Fixture | undefined): number {
  if (f?.kind === 'strip') return 0;
  if (f?.kind === 'ceiling') return 9220.04;
  const at = f && resolveFixture(f).shade, w = Math.min(0.4, Math.max(0.04, (at?.diameter ?? 0.12) / 2)), h = Math.min(0.3, Math.max(0.04, (at?.height ?? 0.12) / 2));
  return 1000 * (TOP[at?.style ?? ''] ?? 9) + 100 * ((f && LOOK[f.kind]) ?? 4) + Math.round(w * 100) + Math.round(h * 100) / 100;
}

const p = new THREE.Vector3();
const set = (k: keyof typeof mirrored, i: number, x: number, y: number, z: number, w: number) => { mirrored[k].value.set([x, y, z, w], i * 4); };

/** Writes what the glass mirrors, when a lamp, the room or the plan has changed. `here`: the space you stand in, whose things come first. */
export function reflect(things: readonly Thing[], rooms: Rooms, lamps: Iterable<RoomLamp & { fixture?: Fixture }>, here: number, round: readonly (readonly [number, number, number])[]) {
  const near = here < 0 ? null : new Set([here, ...rooms.list[here]!.doors.map((d) => d.to)]);
  const mine = (s: number) => !near || near.has(s), first = (a: { space: number }, b: { space: number }) => Number(b.space === here) - Number(a.space === here);
  const seen = things.filter((t) => mine(t.space)).sort(first);
  for (let i = 0; i < MAX_THINGS; i++) {
    const t = seen[i];
    if (!t) { set('lgLow', i, 0, 0, 0, 0); continue; }
    set('lgLow', i, ...t.lo, t.space + 1);
    set('lgHigh', i, ...t.hi, t.pane ? 1 : t.cloth ? 2 : 0);
    // The room behind it has its own light, and some of this one's falls in.
    const light = t.to === undefined ? null : round[t.to];
    set('lgInk', i, ...(light ? t.colour.map((c, q) => (c * (light[q]! + 0.4 * round[t.space]![q]!)) / Math.PI) as [number, number, number] : t.colour), light ? 1 : 0);
  }
  const lit = [...lamps].flatMap(({ source, light: l, fixture }) => (l && l.intensity > 0 ? [{ source, l, shade: shapeOf(fixture), space: rooms.at(source.x, source.z) }] : []))
    .filter((e) => e.space >= 0 && mine(e.space)).sort((a, b) => first(a, b) || b.l.intensity - a.l.intensity);
  for (let i = 0; i < MAX_SHINES; i++) {
    const e = lit[i];
    if (!e) { set('lgLamp', i, 0, 0, 0, 0); continue; }
    p.copy(e.source);
    set('lgLamp', i, p.x, p.y, p.z, e.space + 1);
    set('lgLight', i, e.l.color.r * e.l.intensity, e.l.color.g * e.l.intensity, e.l.color.b * e.l.intensity, e.shade);
  }
}
/** Where you stand (null: nobody is seen). */
export function reflectYou(at: readonly [number, number] | null) { set('lgYou', 0, at?.[0] ?? 0, at?.[1] ?? 0, 1.8, at ? 1 : 0); }

/** How bright a lamp's own cloth is in the glass, for its light. */
const LAMP_SEEN = '4.8';
/** At night: how much of the lamps the made-up room shows in the glass: they hang in the room, they do not float before it. */
const LAMP_LEFT = '0.42';
/** At night: so much of a wall, a shelf or a door of the room is left in the glass beside what shines. The yard is what you look at. */
const DULL_LEFT = { big: '0.16', small: '0.12' };
/** How soft the still room is in the glass, metres on the pane: the eye is set on the yard, not on the pane. */
const SOFT = '0.02';

/**
 * `small`: a phone. The furniture, the doorways and the other windows as boxes are bands and slabs in its narrow panes: they are left out, the walls are only a breath,
 * and what shines is seen, with its post and its glow. Standing still the real room is there (engine/mirrors.ts `panes`).
 */
const MIRROR = (small: boolean) => /* glsl */ `
varying vec2 vLgAt; varying vec2 vLgHalf; varying vec3 vLgAlong;
uniform vec4 lgLow[${MAX_THINGS}]; uniform vec4 lgHigh[${MAX_THINGS}]; uniform vec4 lgInk[${MAX_THINGS}];
uniform vec4 lgLamp[${MAX_SHINES}]; uniform vec4 lgLight[${MAX_SHINES}]; uniform vec4 lgYou[1]; uniform float lgEye;
uniform vec4 lgReal[${REAL}]; uniform sampler2D lgReal0; uniform sampler2D lgReal1; uniform mat4 lgRealAt0; uniform mat4 lgRealAt1;
vec3 lgRoom(int i, vec3 p) { return (i == 0 ? texture2DProj(lgReal0, lgRealAt0 * vec4(p, 1.0)) : texture2DProj(lgReal1, lgRealAt1 * vec4(p, 1.0))).rgb; }
vec3 ltGlass(vec3 toEye, vec3 n, out float share) {
  vec3 V = normalize(toEye), N = n * mat3(viewMatrix), D = -V * mat3(viewMatrix), R = reflect(D, N);
  float slant = 1.0 - clamp(dot(V, n), 0.0, 1.0), f = 0.04 + 0.96 * slant * slant * slant * slant * slant;
  // Two panes, four faces: by day the room is so much darker than the outside that only a slant shows it. At night a coated pane: a
  // twentieth of the light straight on, a tenth at a slant of 60 degrees, a third along the glass.
  share = mix(0.05 + 0.5 * slant * slant * slant * slant, 0.64 * 4.0 * f / (1.0 + 3.0 * f), ltHaze.w);
  vec3 P = cameraPosition - toEye * mat3(viewMatrix), at = P + N * 0.45;
  vec4 m = floor(texelFetch(ltPlanMap, ivec2(clamp((at.xz - ltMapBox.xy) * ltMapBox.zw, 0.001, 0.999) * ${CELLS}.0), 0) * 255.0 + 0.5);
  if (m.r > 249.0 || ltHome.w < 0.02) { share *= 0.15; return vec3(0.0); }
  int room = int(m.r); vec4 b = ltRoomBox[room]; float mine = float(room + 1);
  vec3 lo = vec3(b.x, 0.0, b.y), hi = vec3(b.z, 2.55, b.w), inv = 1.0 / (abs(R) + 1e-4) * sign(R + 1e-6), far = max((lo - P) * inv, (hi - P) * inv);
  float run = max(0.0, min(far.x, min(far.y, far.z)));
  // The room behind you, as a dark window shows it: its walls, its lighter ceiling and its floor, darker where they meet, and what
  // stands in it, each a box where the look really meets it: the nearest hides the rest. Its edges are a little soft: the eye looks through the pane.
  vec3 q = P + R * run, side = far.y <= min(far.x, far.z) ? vec3(0.0, -sign(R.y), 0.0) : far.x < far.z ? vec3(-sign(R.x), 0.0, 0.0) : vec3(0.0, 0.0, -sign(R.z));
  vec3 e_ = min(q - lo, hi - q); float day = ltHaze.w, crease = e_.x + e_.y + e_.z - min(e_.x, min(e_.y, e_.z)) - max(e_.x, max(e_.y, e_.z)), near = run;
  vec3 own = mix(mix(vec3(0.7, 0.65, 0.58), vec3(0.84, 0.82, 0.78), smoothstep(hi.y - 0.05, hi.y, q.y)), vec3(0.3, 0.17, 0.09), 1.0 - smoothstep(0.0, 0.07, q.y)) * (1.0 - 0.4 * exp(-max(crease, 0.0) / 0.22));
  vec3 glow = vec3(0.0), at_ = q;
  ${small ? 'own *= 0.3;' : ''}
  for (int i = 0; i < ${small ? 0 : MAX_THINGS}; i++) {
    if (lgLow[i].w != mine) continue;
    vec3 a = (lgLow[i].xyz - P) * inv, z = (lgHigh[i].xyz - P) * inv, in3 = min(a, z), out3 = max(a, z);
    float t = max(in3.x, max(in3.y, in3.z)), deep = min(out3.x, min(out3.y, out3.z)) - t;
    if (t < 0.15 || t > near + 0.05) continue;
    float in_ = mix(1.0, 0.7, day) * smoothstep(0.0, mix(0.1, 0.9, day), deep); if (in_ <= 0.0) continue;
    vec3 face3 = t == in3.y ? vec3(0.0, -sign(R.y), 0.0) : t == in3.x ? vec3(-sign(R.x), 0.0, 0.0) : vec3(0.0, 0.0, -sign(R.z)), h = P + R * t;
    vec3 ink = lgInk[i].rgb;
    // A curtain hangs in folds.
    if (lgHigh[i].w > 1.5) ink *= 0.78 + 0.22 * sin((abs(face3.x) > 0.5 ? h.z : h.x) * 62.0);
    own = mix(own, ink * (1.0 - lgInk[i].w), in_); glow = mix(glow, lgInk[i].rgb * lgInk[i].w + step(0.5, lgHigh[i].w) * step(lgHigh[i].w, 1.5) * day * 1.3 * max(ltRoomAmb[room].rgb, vec3(0.0)), in_);
    if (in_ > 0.5) { near = t; side = face3; at_ = h; }
  }
  // By day only what is light in the room comes through at all: its floor and its furniture leave the outside as it is, no veil.
  own = mix(own, own * own * 0.9, day);
  // You, facing the glass: legs, body with its shoulders, arms, neck and head, round where they are round and lit from where the lamps are.
  float rim = 0.0; vec3 face = vec3(0.0); float me = 0.0;
  if (lgYou[0].w > 0.5) {
    vec2 to = lgYou[0].xy - P.xz; float flat_ = max(dot(R.xz, R.xz), 1e-4), t = dot(to, R.xz) / flat_, y = P.y + R.y * t; vec2 o = R.xz * t - to;
    float x = abs(dot(o, vec2(-R.z, R.x)) / sqrt(flat_));
    float body = max(x - mix(0.16, 0.22, smoothstep(0.95, 1.36, y)) * sqrt(max(0.06, 1.0 - 38.0 * max(0.0, y - 1.38) * max(0.0, y - 1.38))), max(y - 1.55, 0.86 - y));
    float arm = length(vec2(x - 0.255 - 0.03 * (1.4 - y), y - clamp(y, 0.8, 1.36))) - 0.05, leg = max(length(vec2(x - 0.095, 0.0)) - 0.078, y - 0.95);
    float neck = max(x - 0.056, abs(y - 1.54) - 0.08), head = (length(vec2(x / 0.078, (y - 1.68) / 0.12)) - 1.0) * 0.085, d = min(min(body, arm), min(leg, min(neck, head)));
    float away = 0.022 + 0.012 * t; me = smoothstep(away, -away, d) * step(0.25, t) * step(t, near + 0.1);
    float hair = max(smoothstep(1.715, 1.745, y), smoothstep(0.055, 0.075, x) * step(1.64, y));
    vec3 cloth = y > 1.5 ? mix(vec3(0.42, 0.29, 0.22) * (1.0 - 0.3 * smoothstep(0.03, 0.0, abs(y - 1.685)) * smoothstep(0.05, 0.02, abs(x - 0.03))), vec3(0.035, 0.022, 0.014), hair) : y > 0.93 ? vec3(0.27, 0.25, 0.23) * (0.7 + 0.3 * smoothstep(0.0, 0.05, abs(body - arm))) : vec3(0.035, 0.045, 0.075);
    rim = me * smoothstep(-0.035, 0.0, d);
    own = mix(own, cloth * (1.0 - 0.45 * rim), me); face = vec3(P.x + R.x * t, y, P.z + R.z * t); at_ = mix(at_, face, me); side = mix(side, -N, me);
    // What is light behind you runs round your edge.
    glow = mix(glow, glow * (1.3 * cloth + 0.8 * rim * rim), me);
  }
  // How wide a point of the picture is on the pane, and by how much more it is further on.
  float px_ = max(fwidth(vLgAt.x), fwidth(vLgAt.y)), eye_ = max(length(toEye), 0.1);
  vec3 light = max(ltRoomAmb[room].rgb, vec3(0.0)) * mix(0.8, 2.0, ltHaze.w), lamps = vec3(0.0);
  for (int i = 0; i < ${MAX_SHINES}; i++) {
    if (lgLamp[i].w != mine) continue;
    vec3 v = lgLamp[i].xyz - at_, c = lgLight[i].rgb; float d2 = dot(v, v) + 0.25;
    // Each lamp's own pool on the wall and the ceiling behind it: that is the hint of the room.
    light += c * mix(1.1, 0.5, day) * (0.3 + 0.7 * max(0.0, dot(side, v) / sqrt(d2))) / (d2 + 0.45);
    // The lamp itself, as the pane shows it: its own shade, bright cloth between two darker hems, on its post or its cord. Each of the
    // two sheets of glass gives a picture of it, a hair beside the other. Where it stands follows from where you stand.
    float code = lgLight[i].w; if (code < 1.0) { lamps += c * 0.06 * exp(-2.2 * length(P + R * clamp(dot(v, R), 0.0, run) - lgLamp[i].xyz)) * RECIPROCAL_PI; continue; }
    float tall = fract(code), wide = mod(floor(code), 100.0) * 0.01, look_ = mod(floor(code * 0.01), 10.0), top_ = floor(code * 0.001 + 1e-3) * 0.1;
    float mid = look_ < 1.5 ? 0.2 * tall : look_ < 2.5 ? 0.055 : look_ < 3.5 ? -0.2 * tall : 0.0, flat2 = max(dot(R.xz, R.xz), 1e-4);
    for (int side_ = 0; side_ < 2; side_++) {
      vec3 o = P - N * 0.034 * float(side_) - lgLamp[i].xyz; o.y -= mid;
      float t = -dot(o.xz, R.xz) / flat2; if (t < 0.1) break;
      float off = abs(o.x * R.z - o.z * R.x) / sqrt(flat2), y = o.y + R.y * t, soft_ = 0.004 + px_ * (1.0 + t / eye_), up = clamp(0.5 + 0.5 * y / tall, 0.0, 1.0);
      float r = wide * mix(1.0, top_, up), deep = sqrt(max(r * r - off * off, 0.0)) / sqrt(flat2);
      // Its near side, and through the opening the inside of its far side.
      float near_ = abs(o.y + R.y * (t - deep)) - tall, back_ = abs(o.y + R.y * (t + deep)) - tall, across = smoothstep(soft_, -soft_, off - r);
      float front = across * smoothstep(soft_, -soft_, near_), in_ = max(front, across * smoothstep(soft_, -soft_, back_));
      float hem = front * smoothstep(-0.014 - soft_, -0.012 + soft_, near_);
      float cloth_ = (0.62 + 0.38 * exp(-3.0 * off * off / (wide * wide) - 1.2 * (y / tall + 0.2) * (y / tall + 0.2))) * (1.0 - 0.35 * smoothstep(0.55, 1.0, off / max(r, 0.01)) * front) * (1.0 - 0.55 * hem);
      if (look_ > 1.5 && look_ < 2.5) {
        // A bowl of opal glass: the lower half of a flat ball, all of it as bright.
        vec3 size = vec3(wide, 2.0 * tall, wide), a = (o - vec3(0.0, tall, 0.0)) / size, b_ = R / size; float bb = dot(b_, b_), ab = dot(a, b_), miss = length(cross(a, b_)) / sqrt(bb);
        in_ = smoothstep(1.0 + soft_ / wide, 1.0 - soft_ / wide, miss) * smoothstep(0.1, -0.1, a.y + b_.y * (-ab / bb - sqrt(max(1.0 - miss * miss, 0.0) / bb))); cloth_ = 1.0 - 0.25 * miss * miss;
      }
      float seen_ = mix(0.42, 0.58, float(1 - side_)) * (1.0 - me * step(length(face.xz - P.xz), t));
      lamps += seen_ * c * vec3(1.1, 0.94, 0.79) * (${LAMP_SEEN} * in_ * cloth_ + 0.05 * exp(-3.0 * max(max(off - r, abs(y) - tall), 0.0)) / (0.3 + off * off + y * y)) * RECIPROCAL_PI;
      // Its post, down to the foot on the floor, or its cord up to the ceiling: as much of a point of the picture as it fills.
      float at_y = P.y + R.y * t, post = look_ < 1.5 ? step(y, -0.9 * tall) * step(0.0, at_y) : look_ > 2.5 && look_ < 3.5 ? step(0.9 * tall, y) * step(at_y, 2.55) : 0.0;
      post *= smoothstep(soft_ + 0.009, 0.0, off) * min(1.0, 0.012 / soft_);
      if (look_ < 1.5) post = max(post, smoothstep(soft_, -soft_, max(off - 0.14, abs(at_y - 0.012) - 0.014)));
      own = mix(own, look_ < 1.5 && at_y > 0.05 ? vec3(0.75, 0.5, 0.22) : vec3(0.05), seen_ * post);
    }
  }
  // Where the pane sits in its sash (furniture/wall-dressing.ts windowFrame has the same measures).
  vec2 half_ = vLgHalf; float n_ = max(1.0, floor((2.0 * half_.x - 0.1) / 0.75 + 0.5)), each_ = (2.0 * half_.x - 0.09) / n_, x_ = vLgAt.x + half_.x - 0.045, i_ = clamp(floor(x_ / each_), 0.0, n_ - 1.0);
  x_ -= i_ * each_;
  vec2 lo_ = vec2(0.04 + 0.022 * step(0.5, i_), 0.085 - half_.y), hi_ = vec2(each_ - 0.04 - 0.022 * step(i_, n_ - 1.5), half_.y - 0.085), p_ = vec2(x_, vLgAt.y);
  // Looked at from the side it mirrors its own white sash, and past that the reveal of the wall: close by, so with an edge.
  vec2 go_ = vec2(dot(R, vLgAlong), R.y) / max(abs(dot(R, N)), 0.12), s_ = p_ + 0.034 * go_, w_ = abs(vLgAt + 0.17 * go_) - half_;
  float sash = 1.0 - smoothstep(-px_, 0.004 + px_, min(min(s_.x - lo_.x, hi_.x - s_.x), min(s_.y - lo_.y, hi_.y - s_.y))), wall = smoothstep(-0.012, 0.012, max(w_.x, w_.y));
  own = mix(own, vec3(0.62, 0.6, 0.56) * mix(1.0, 1.7, ltHaze.w), wall); own = mix(own, vec3(0.74, 0.73, 0.7) * mix(1.0, 1.5, ltHaze.w), sash);
  glow *= (1.0 - wall) * (1.0 - sash); lamps *= (1.0 - wall) * (1.0 - sash) * mix(${LAMP_LEFT}, 1.0, ltHaze.w);
  vec3 seen = light * own * RECIPROCAL_PI + glow * mix(1.6, 1.0, ltHaze.w) + lamps;
  // Standing still, the room itself: drawn from behind the pane, with all that hangs and stands in it. Its walls and shelves are soft, what shines keeps its edge.
  vec3 lum_ = vec3(0.2126, 0.7152, 0.0722);
  for (int i = 0; i < ${REAL}; i++) {
    if (lgReal[i].w < 0.5 || dot(N.xz, lgReal[i].xy) < 0.95 || abs(dot(P.xz, lgReal[i].xy) - lgReal[i].z) > 0.12) continue;
    seen = vec3(0.0); vec3 soft_ = seen;
    // (Turned a little further with each of the still view's pictures: they add up to one even softness.)
    for (int j = 0; j < 8; j++) {
      float turn_ = (float(j) + 8.0 * fract(ltShade.x * 0.618034)) * 2.39996, r_ = ${SOFT} * sqrt((float(j) + fract(ltShade.x * 0.7548777)) / 8.0);
      vec3 to_ = vLgAlong * cos(turn_) + vec3(0.0, sin(turn_), 0.0);
      soft_ += min(lgRoom(i, P + r_ * to_), vec3(3.0 / lgEye)); seen += lgRoom(i, P + 0.6 * r_ * to_);
    }
    seen *= 0.125; seen = mix(0.125 * soft_, seen, smoothstep(0.8, 1.8, dot(seen, lum_) * lgEye));
  }
  // At night the yard is what you look at: a wall or a shelf of the room is a hint over it, and only what shines (a lamp, the light round the TV) is seen as clearly as glass gives it.
  // Out of a dark room there is next to nothing in the glass: you, before a lit door, are a breath on it and no stranger outside.
  float dim_ = mix(0.4, 1.0, smoothstep(0.5, 1.3, dot(light, lum_) * lgEye));
  share *= mix(mix(dim_ * ${small ? DULL_LEFT.small : DULL_LEFT.big}, 0.6, smoothstep(1.5, 3.4, dot(seen, lum_) * lgEye)), 1.0, ltHaze.w);
  // Along the sash a hairline of shadow, where the sheet goes into its groove; the green of glass is only seen looking along it.
  float in_ = min(min(p_.x - lo_.x, hi_.x - p_.x), min(p_.y - lo_.y, hi_.y - p_.y));
  float strip = 0.7 * (1.0 - smoothstep(0.003 - px_, 0.003 + px_, in_)), green = 0.12 * smoothstep(0.45, 0.8, slant) * exp(-max(in_ - 0.003, 0.0) / 0.004);
  ltRim = max(strip, green);
  return (seen * share * (1.0 - ltRim) + light * RECIPROCAL_PI * mix(vec3(0.05, 0.16, 0.105) * green, vec3(0.12), strip));
}`;

/** Makes the home's window material into this glass. Never where there is no graphics card. */
export function clearGlass(m: THREE.MeshStandardMaterial) {
  if (m.userData.clear) return;
  m.userData.clear = true;
  // What the shader gives is laid over what is left of the outside: exactly as see-through things are drawn else.
  m.blending = THREE.CustomBlending;
  m.blendSrc = THREE.OneFactor;
  m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, mirrored, realRoom);
    // A box's or a sheet's corners lie half its size from its middle: that is how each point knows how far the pane goes on.
    shader.vertexShader = shader.vertexShader.replace('void main() {', `varying vec2 vLgAt; varying vec2 vLgHalf; varying vec3 vLgAlong;
      void main() { vec2 lgBy = vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz)); vLgAt = position.xy * lgBy; vLgHalf = abs(vLgAt); vLgAlong = modelMatrix[0].xyz / lgBy.x;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <lights_pars_begin>', '#include <lights_pars_begin>\nuniform vec4 ltBack;\n#ifdef LT_LIT\nfloat ltShare = -1.0, ltRim = 0.0;\n#endif')
      .replace('void main() {', `#ifdef LT_LIT\n${MIRROR(smallScreen())}\n#endif\nvoid main() {`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
      #ifdef LT_LIT
      if (ltHome.z > 0.5) ltFar = 0.0, gl_FragColor.rgb = ltGlass(vViewPosition, normal, ltShare), ltShare = max(ltShare, ltRim);
      #endif`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
      #ifdef LT_LIT
      // Laid over a finished picture a dim light counts for more, and its colour too, than added up as light: evened out, so
      // that nothing changes in the glass when the still view comes in.
      if (ltShare >= 0.0 && ltBack.w < 0.5) gl_FragColor.rgb = mix(vec3(dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722))), gl_FragColor.rgb, 0.85) * mix(1.0, mix(0.4, 0.9, ltRim), ltHaze.w);
      if (ltShare >= 0.0) gl_FragColor.a = ltBack.w > 0.5 ? ltShare : max(max(0.5 * ltShare, ltRim), max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b)) * 0.9);
      else gl_FragColor.rgb *= gl_FragColor.a;
      #else
      gl_FragColor.rgb *= gl_FragColor.a;
      #endif`);
  };
  m.customProgramCacheKey = () => 'lumen-glass';
}
