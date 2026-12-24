/**
 * Window glass (docs/WINDOW-VIEWS.md "The glass itself"). Clean glass has no colour of its own: the outside comes through
 * it as it is, and over it lies what it mirrors of the lit room you stand in: a little straight on, more at a slant, and
 * by day only faintly: the outside outshines it.
 *
 * What it mirrors is worked out for each of its points and drawn nowhere else: one look into the room's own box, with its
 * furniture as plain soft boxes, its doorways and other windows, its lamps where they really hang, and you. All of that
 * is numbers written here (`reflect`), never three's own lights: the still view puts those away and brings its own, and the
 * lamps would go out in the glass the moment you stand still.
 *
 * It lies over the picture by "one, and what is left" (the blending below): the same for the moving view, whose picture is
 * finished already, and the still view, which adds up light. Switched by a number: the tour keeps its own panes.
 */
import * as THREE from 'three';
import type { Fixture, Furniture, HomeLayout } from '../../../../shared/contract';
import { furnitureParts, resolveFixture } from '../../lib/catalog';
import { CELLS } from './plan-map';
import type { RoomLamp, Rooms } from './rooms';

export const MAX_THINGS = 18, MAX_SHINES = 10;
/** A box in a space: x0 y0 z0, x1 y1 z1, its colour (linear), how much light it has of its own (a doorway), and the space it is in. */
export type Thing = { lo: [number, number, number]; hi: [number, number, number]; colour: [number, number, number]; space: number; to?: number };

const vecs = (n: number) => ({ value: new Float32Array(4 * n) });
/** Only the glass reads these. */
export const mirrored = {
  /** The furniture: its low corner and its space, counted from 1 (0: none); its high corner; its colour, w: 1 when that is light already. */
  lgLow: vecs(MAX_THINGS), lgHigh: vecs(MAX_THINGS), lgInk: vecs(MAX_THINGS),
  /** The lamps: where, and the space; their light, and the shade's half width (whole centimetres) and half height (metres, under 1) in one number. */
  lgLamp: vecs(MAX_SHINES), lgLight: vecs(MAX_SHINES),
  /** You: x, z, how tall, 1 when you are there. */
  lgYou: vecs(1),
};

const INK: Record<string, string> = {
  sofa: '#b5a88f', armchair: '#4a3828', chair: '#c9bda8', tv: '#0c0b0a', tv_console: '#5b3c26', bench: '#8d6240', nightstand: '#7d4a2c', island: '#d5cfc4', bed: '#cdc3b3', wardrobe: '#ddd8ce', shelf: '#5a4130', bookshelf: '#5a4130',
  plant: '#3f5430', dining_table: '#a06f43', table: '#8d6240', coffee_table: '#8d6240', desk: '#7d5536', counter: '#d5cfc4', fridge: '#dcdad5', cabinet: '#d0c7b9',
  bathtub: '#f1efea', toilet: '#f1efea', shower: '#c9d6da', washing_machine: '#eeede9',
};
const ink = (css: string) => new THREE.Color(css).toArray() as [number, number, number];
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

/** What the glass can show of a plan: the furniture, the doorways and the windows of every space, the largest first. */
export function glassThings(layout: HomeLayout, rooms: Rooms): Thing[] {
  const out: Thing[] = [];
  for (const f of layout.furniture) {
    if (FLAT.has(f.kind) || !f.position?.every(Number.isFinite)) continue;
    const space = rooms.at(f.position[0], f.position[2]);
    if (space < 0) continue;
    for (const p of furnitureParts(f)) {
      const b = boxOf(f, p);
      if ([...b.lo, ...b.hi].every(Number.isFinite)) out.push({ ...b, colour: ink(INK[f.kind] ?? '#9a7f63'), space });
    }
  }
  rooms.list.forEach((r, space) => {
    // Another window of the room is a dark hole in its wall, a doorway as light as the room behind it.
    for (const w of r.windows) {
      const x = Math.abs(w.normal.x) > 0.5 ? 0.08 : w.w / 2, z = Math.abs(w.normal.x) > 0.5 ? w.w / 2 : 0.08;
      const at = w.at.clone().addScaledVector(w.normal, w.deep);
      out.push({ lo: [at.x - x, at.y - w.h / 2, at.z - z], hi: [at.x + x, at.y + w.h / 2, at.z + z], colour: [0.012, 0.013, 0.018], space });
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

/** How large a lamp's own light shows: its shade, a bulb in its can; 0: a strip, whose light is all there is to see. */
function shadeOf(f: Fixture | undefined): number {
  if (f?.kind === 'strip') return 0;
  const at = f && resolveFixture(f).shade, w = Math.min(0.3, Math.max(0.04, (at?.diameter ?? 0.12) / 2)), h = Math.min(0.2, Math.max(0.04, (at?.height ?? 0.12) / 2));
  return Math.round(w * 100) + h;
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
    set('lgHigh', i, ...t.hi, 0);
    // The room behind it has its own light, and some of this one's falls in.
    const light = t.to === undefined ? null : round[t.to];
    set('lgInk', i, ...(light ? t.colour.map((c, q) => (c * (light[q]! + 0.4 * round[t.space]![q]!)) / Math.PI) as [number, number, number] : t.colour), light ? 1 : 0);
  }
  const lit = [...lamps].flatMap(({ source, light: l, fixture }) => (l && l.intensity > 0 ? [{ source, l, shade: shadeOf(fixture), space: rooms.at(source.x, source.z) }] : []))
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

const MIRROR = /* glsl */ `
uniform vec4 lgLow[${MAX_THINGS}]; uniform vec4 lgHigh[${MAX_THINGS}]; uniform vec4 lgInk[${MAX_THINGS}];
uniform vec4 lgLamp[${MAX_SHINES}]; uniform vec4 lgLight[${MAX_SHINES}]; uniform vec4 lgYou[1];
vec3 ltGlass(vec3 toEye, vec3 n, out float share) {
  vec3 V = normalize(toEye), N = n * mat3(viewMatrix), D = -V * mat3(viewMatrix), R = reflect(D, N);
  float slant = 1.0 - clamp(dot(V, n), 0.0, 1.0), f = 0.04 + 0.96 * slant * slant * slant * slant * slant;
  // Two panes, four faces: a seventh of the light straight on, and the eye takes some of that away: it looks through. At night the yard stays the clearer of the two; by day the room is so much darker than the outside that only a slant shows it.
  share = 4.0 * f / (1.0 + 3.0 * f) * mix(0.36, 0.4, ltHaze.w);
  vec3 P = cameraPosition - toEye * mat3(viewMatrix), at = P + N * 0.45;
  vec4 m = floor(texelFetch(ltPlanMap, ivec2(clamp((at.xz - ltMapBox.xy) * ltMapBox.zw, 0.001, 0.999) * ${CELLS}.0), 0) * 255.0 + 0.5);
  if (m.r > 249.0 || ltHome.w < 0.02) { share *= 0.15; return vec3(0.0); }
  int room = int(m.r); vec4 b = ltRoomBox[room]; float mine = float(room + 1);
  vec3 lo = vec3(b.x, 0.0, b.y), hi = vec3(b.z, 2.55, b.w), inv = 1.0 / (abs(R) + 1e-4) * sign(R + 1e-6), far = max((lo - P) * inv, (hi - P) * inv);
  float run = max(0.0, min(far.x, min(far.y, far.z)));
  // The room's own walls, ceiling and floor.
  vec3 q = P + R * run, qn = run >= far.y ? vec3(0.0, -sign(R.y), 0.0) : run >= far.x ? vec3(-sign(R.x), 0.0, 0.0) : vec3(0.0, 0.0, -sign(R.z));
  vec3 own = qn.y > 0.5 ? vec3(0.27, 0.15, 0.08) : vec3(0.72, 0.68, 0.61), e = min(q - lo, hi - q) + abs(qn) * 3.0;
  vec3 glow = vec3(0.0); float dim = (0.6 + 0.4 * smoothstep(0.0, 0.5, e.x)) * (0.6 + 0.4 * smoothstep(0.0, 0.5, e.z)) * (0.7 + 0.3 * smoothstep(0.0, 0.4, e.y));
  // What stands in it, soft at its edges.
  for (int i = 0; i < ${MAX_THINGS}; i++) {
    if (lgLow[i].w != mine) continue;
    vec3 u = (lgLow[i].xyz - P) * inv, v = (lgHigh[i].xyz - P) * inv, a = min(u, v), z = max(u, v);
    float from = max(a.x, max(a.y, a.z)), to = min(z.x, min(z.y, z.z)), in_ = smoothstep(0.0, 0.04, to - from) * step(0.12, from) * step(from, run);
    if (in_ <= 0.0) continue;
    // How far this point of it is from its own outline.
    vec3 g = P + R * from, k = min(g - lgLow[i].xyz, lgHigh[i].xyz - g);
    in_ *= smoothstep(0.0, 0.025, from == a.x ? min(k.y, k.z) : from == a.y ? min(k.x, k.z) : min(k.x, k.y));
    own = mix(own, lgInk[i].rgb * (1.0 - lgInk[i].w), in_); glow = mix(glow, lgInk[i].rgb * lgInk[i].w, in_); dim = mix(dim, 1.0, in_);
    if (in_ > 0.5) { run = from; qn = from == a.y ? vec3(0.0, -sign(R.y), 0.0) : from == a.x ? vec3(-sign(R.x), 0.0, 0.0) : vec3(0.0, 0.0, -sign(R.z)); }
  }
  // You: legs, body, shoulders, neck and head round one upright line.
  if (lgYou[0].w > 0.5) {
    vec2 to = lgYou[0].xy - P.xz; float flat_ = max(dot(R.xz, R.xz), 1e-4), t = dot(to, R.xz) / flat_, off = length(to - R.xz * t), y = P.y + R.y * t;
    float body = mix(0.15, 0.2, smoothstep(0.75, 1.0, y)) * smoothstep(1.52, 1.4, y), neck = 0.055 * step(y, 1.6), h = (y - 1.66) / 0.135, head = 0.092 * sqrt(max(0.0, 1.0 - h * h)), w = max(max(body, neck), head);
    float in_ = smoothstep(w + 0.025, w - 0.025, off) * step(0.02, w) * step(0.25, t) * step(t, run + 0.2) * step(-0.02, y);
    vec3 cloth = y > 1.72 ? vec3(0.035, 0.022, 0.014) : y > 1.48 ? vec3(0.42, 0.24, 0.16) : y > 0.95 ? vec3(0.24, 0.22, 0.2) : vec3(0.03, 0.035, 0.05);
    own = mix(own, cloth, in_); glow *= 1.0 - in_; dim = mix(dim, 1.0, in_);
    if (in_ > 0.5) { run = t; qn = -R; }
  }
  q = P + R * run;
  vec3 light = max(ltRoomAmb[room].rgb, vec3(0.0)) * dim, lamps = vec3(0.0);
  for (int i = 0; i < ${MAX_SHINES}; i++) {
    if (lgLamp[i].w != mine) continue;
    vec3 v = lgLamp[i].xyz - q, c = lgLight[i].rgb; float d2 = dot(v, v) + 0.25;
    light += c * max(0.0, dot(qn, v)) * inversesqrt(d2) / d2;
    // The lamp itself: its shade, narrower at the top, brightest in the middle, soft at its edge and never a hard spark; and a breath of light round it.
    float along = dot(lgLamp[i].xyz - P, R); vec3 o = P + R * clamp(along, 0.0, run + 0.3) - lgLamp[i].xyz;
    vec2 size = vec2(floor(lgLight[i].w) * 0.01, fract(lgLight[i].w)), d = vec2(length(o.xz), abs(o.y)) - size * vec2(1.0 - 0.08 * clamp(o.y / max(size.y, 0.01), -1.0, 1.0), 1.0);
    float in_ = smoothstep(0.012, -0.012, length(max(d + 0.012, 0.0)) - 0.012 + min(max(d.x, d.y) + 0.012, 0.0)) * step(0.01, size.x);
    lamps += c * (1.5 * in_ * (1.0 - 0.35 * smoothstep(0.0, 1.0, abs(o.y) / max(size.y, 0.01))) + 0.012 / (0.08 + dot(o, o))) * RECIPROCAL_PI;
  }
  return light * own * RECIPROCAL_PI + glow + lamps;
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
    Object.assign(shader.uniforms, mirrored);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <lights_pars_begin>', '#include <lights_pars_begin>\nuniform vec4 ltBack;\n#ifdef LT_LIT\nfloat ltShare = -1.0;\n#endif')
      .replace('void main() {', `#ifdef LT_LIT\n${MIRROR}\n#endif\nvoid main() {`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
      #ifdef LT_LIT
      if (ltHome.z > 0.5) ltFar = 0.0, gl_FragColor.rgb = ltGlass(vViewPosition, normal, ltShare) * ltShare;
      #endif`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
      #ifdef LT_LIT
      // Laid over a finished picture a dim light counts for more, and its colour too, than added up as light: evened out, so
      // that nothing changes in the glass when the still view comes in.
      if (ltShare >= 0.0 && ltBack.w < 0.5) gl_FragColor.rgb = mix(vec3(dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722))), gl_FragColor.rgb, 0.7) * mix(1.0, 0.25, ltHaze.w);
      if (ltShare >= 0.0) gl_FragColor.a = ltBack.w > 0.5 ? ltShare : max(0.5 * ltShare, max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b)) * 0.9);
      else gl_FragColor.rgb *= gl_FragColor.a;
      #else
      gl_FragColor.rgb *= gl_FragColor.a;
      #endif`);
  };
  m.customProgramCacheKey = () => 'lumen-glass';
}
