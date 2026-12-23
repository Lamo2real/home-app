/**
 * Walls with real windows (docs/LIVE-SUN.md "Windows with depth"), all worked out in the shader from the building's window
 * table: the glass sits 16 cm back in the wall, the sun throws the opening's edge onto it, every window has a room behind it (walls,
 * floor, ceiling, curtains or a blind, and a lamp in the evening), and the glass mirrors what is really opposite: the houses
 * across from above, the sky from below. The sun itself is never mirrored, so nothing glints.
 */
import * as THREE from 'three';

const vec3 = () => ({ value: new THREE.Color() });
/** What every window mirrors and what lights its room: changed in one place per mood. */
export const town = {
  /** Toward the sun; w: its light on a surface that faces it. */
  twSun: { value: new THREE.Vector4(0, 1, 0, 0) },
  /** Toward the light whose shadow the openings throw: the sun, or the still view's own light of the moment. */
  twBeam: { value: new THREE.Vector3(0, 1, 0) },
  /** The sky's light on flat ground; the light of the houses across; the street's own, seen in the glass from above. */
  twSky: vec3(), twAcross: vec3(), twRoad: vec3(),
  /** Metres to the houses across, and how high they stand. */
  twStreet: { value: new THREE.Vector2(19, 19) },
  /** 0 by day .. 1 at night: how many rooms are lit; and how bright a lit one is. */
  twLit: { value: 0 }, twRoom: { value: 0.23 },
};

/** The wall's own numbers (building.ts FacadeUniforms): shared with the plain wall it stands in for. */
type WallUniforms = Record<string, THREE.IUniform>;

const HEAD = /* glsl */ `
uniform highp sampler2D fcCells;
uniform float fcHome; uniform vec3 fcWall; uniform vec3 fcFrame; uniform float fcBase;
uniform vec4 twSun; uniform vec3 twBeam; uniform vec3 twSky; uniform vec3 twAcross; uniform vec3 twRoad; uniform vec2 twStreet; uniform float twLit; uniform float twRoom;
varying vec4 vFacade; varying vec3 vFcP; varying vec3 vFcN;
float fcH(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float fcH2(vec2 v) { return fract(sin(dot(v, vec2(127.1, 311.7))) * 43758.5453); }
float fcSpan(float p, float a, float b, float w) { return smoothstep(a - w, a + w, p) * (1.0 - smoothstep(b - w, b + w, p)); }
vec2 fcSize; vec2 fcM; vec2 fcPx; vec2 fcFar;
float fcBox(vec2 p, vec4 r, vec2 w) { return fcSpan(p.x, r.x, r.z, w.x) * fcSpan(p.y, r.y, r.w, w.y); }
// A box's share of this pixel; too far off to draw, its share of the whole bay.
float fcArea(vec4 r) {
  float x = mix(fcSpan(fcM.x, r.x, r.z, fcPx.x), clamp((r.z - r.x) / fcSize.x, 0.0, 1.0), fcFar.x);
  float y = mix(fcSpan(fcM.y, r.y, r.w, fcPx.y), clamp((r.w - r.y) / fcSize.y, 0.0, 1.0), fcFar.y);
  return x * y;
}
// What this spot is: its colour, how much sun and sky reach it, the light it sends out by itself, its glass share.
struct Fc { vec3 color; float sun; float sky; vec3 glow; float glass; float rough; };

// The room behind a window: the ray (o on the glass, d into the room, metres in the bay) against the room's box.
vec3 fcRoom(vec2 o, vec3 d, vec2 size, float s1, float s2, float s3, float lit, vec3 warm, float dayIn) {
  float deep = mix(3.4, 5.6, s1);
  vec3 lo = vec3(-0.45 * size.x * step(0.45, s2), 0.1, 0.0), hi = vec3(size.x * (1.0 + 0.45 * step(0.45, 1.0 - s2)), size.y - 0.3, deep);
  vec3 ro = vec3(o, 0.0);
  vec3 inv = 1.0 / (abs(d) + 1e-4) * sign(d + 1e-6);
  vec3 t3 = max((lo - ro) * inv, (hi - ro) * inv);
  float t = min(t3.x, min(t3.y, t3.z));
  vec3 q = ro + d * t;
  float back = step(t3.z, min(t3.x, t3.y));
  float side = step(t3.x, min(t3.y, t3.z));
  float level = 1.0 - max(back, side);
  float isFloor = level * step(d.y, 0.0);
  vec3 paint = mix(vec3(0.74, 0.71, 0.65), mix(vec3(0.5, 0.56, 0.55), vec3(0.66, 0.5, 0.42), s3), 0.55 * step(0.55, s2));
  vec3 alb = mix(paint, vec3(0.82, 0.81, 0.79), level * (1.0 - isFloor));
  alb = mix(alb, vec3(0.33, 0.2, 0.115), isFloor);
  // A picture on the back wall, a cupboard: a room is never empty.
  vec2 b = vec2(q.x / size.x, q.y / size.y);
  float pic = back * fcSpan(b.x, 0.18 + 0.4 * s1, 0.42 + 0.4 * s1, 0.012) * fcSpan(b.y, 0.42, 0.66, 0.012);
  alb = mix(alb, mix(vec3(0.12, 0.16, 0.2), vec3(0.5, 0.3, 0.14), s3), 0.8 * pic);
  float cup = back * fcSpan(b.x, 0.62 - 0.5 * s2, 0.95 - 0.5 * s2, 0.012) * step(b.y, 0.13 + 0.34 * s3);
  alb = mix(alb, vec3(0.2, 0.13, 0.085), 0.85 * cup);
  // Corners are darker: less light comes round there.
  vec3 e = min(q - lo, hi - q);
  float corner = min(min(e.x + 1e3 * side, e.y + 1e3 * level), e.z + 1e3 * back);
  float ao = 0.45 + 0.55 * smoothstep(0.0, 0.55, corner);
  // By day the window is the lamp; its light falls off into the room.
  vec3 day = twSky * dayIn * (0.02 + 0.5 / (1.6 + q.z * q.z * 1.4)) * ao;
  // In the evening a lamp hangs in the room.
  vec3 lamp = vec3(size.x * (0.35 + 0.3 * s2), size.y - 0.95, deep * (0.35 + 0.2 * s3));
  vec3 lv = lamp - q; float l2 = dot(lv, lv);
  vec3 night = warm * lit * (0.16 + 1.5 / (0.7 + l2)) * ao;
  vec3 c = alb * (day + night);
  // The lamp itself, where the ray passes it.
  float along = clamp(dot(lamp - ro, d) / dot(d, d), 0.0, t);
  float off = length(ro + d * along - lamp);
  return c + warm * lit * 2.6 * smoothstep(0.17, 0.11, off) * step(0.35, s1);
}

Fc fcLook() {
  vec2 cell = floor(vFacade.xy);
  fcSize = vFacade.zw;
  fcM = (vFacade.xy - cell) * fcSize;
  fcPx = max(fwidth(vFacade.xy) * fcSize * 0.7, vec2(1e-4));
  fcFar = smoothstep(vec2(0.35), vec2(0.9), fcPx);
  ivec2 at = clamp(ivec2(cell), ivec2(0), textureSize(fcCells, 0) - 1);
  vec4 c = texelFetch(fcCells, at, 0);
  float kind = floor(c.b * 255.0 + 0.5);
  float hm = fcHome * step(0.5, c.a);
  float W = fcSize.x, H = fcSize.y;
  float ground = at.y == 0 ? 1.0 : 0.0;
  float s1 = fcH2(cell + 0.5), s2 = fcH2(cell + 17.3), s3 = fcH2(cell + 41.9), s4 = fcH2(cell + 71.1);

  // ---- the wall
  vec2 lf = vFacade.xy * vec2(0.23, 0.31);
  float drift = sin(lf.x * 2.1 + 1.3) * sin(lf.y * 1.7 + lf.x * 0.6) * 0.5 + sin(lf.x * 0.7 - lf.y * 1.1 + 2.0) * 0.5;
  vec3 wall = fcWall * (1.0 + 0.05 * drift);
  float nearY = 1.0 - fcFar.y;
  float plinth = ground * (1.0 - smoothstep(0.62 - fcPx.y, 0.62 + fcPx.y, fcM.y));
  wall = mix(wall, vec3(0.2, 0.195, 0.19), plinth * nearY);
  // Joints in the ground floor's stone.
  float jy = abs(fract((fcM.y - 0.62) / 0.42) - 0.5) * 0.42;
  wall *= 1.0 - 0.22 * ground * (1.0 - plinth) * (1.0 - smoothstep(0.012, 0.012 + fcPx.y, jy)) * (1.0 - smoothstep(0.05, 0.12, fcPx.y));
  // Under the coping less of the sky reaches the wall.
  float top = at.y == textureSize(fcCells, 0).y - 1 ? 1.0 : 0.0;
  float sky = 1.0 - (0.35 * top) * smoothstep(H - 0.9, H, fcM.y) * nearY;

  // ---- the opening
  vec4 r;
  if (kind > 2.5) { float w = min(W * 0.74, 2.4); r = vec4((W - w) * 0.5, H * 0.14, (W + w) * 0.5, H * 0.84); }
  else if (kind > 1.5) { float w = min(W * 0.5, 1.6); r = vec4((W - w) * 0.5, 0.0, (W + w) * 0.5, H * 0.78); }
  else { float w = min(W * 0.52, 1.5); r = vec4((W - w) * 0.5, H * 0.28, (W + w) * 0.5, H * 0.82); }
  float has = (kind > 0.5 && kind < 1.5) ? 0.0 : 1.0;
  float open = fcArea(r) * has;
  // A plaster surround, slightly lighter, and a sill; rain has washed the wall under it a little darker.
  float around = kind < 0.5 ? (fcArea(r + vec4(-0.13, -0.02, 0.13, 0.15)) - fcArea(r)) * has : 0.0;
  wall = mix(wall, min(fcWall * 1.14, vec3(0.92)), clamp(around, 0.0, 1.0));
  float sill = kind < 0.5 ? fcArea(vec4(r.x - 0.1, r.y - 0.08, r.z + 0.1, r.y)) * has : 0.0;
  wall = mix(wall, min(fcWall * 1.18, vec3(0.94)), clamp(sill, 0.0, 1.0));
  float under = kind < 0.5 ? fcArea(vec4(r.x - 0.1, r.y - 0.26, r.z + 0.1, r.y - 0.08)) * has : 0.0;
  sky *= 1.0 - 0.28 * clamp(under, 0.0, 1.0);
  float stain = kind < 0.5 ? fcArea(vec4(r.x - 0.05, r.y - 0.9, r.x + 0.1, r.y - 0.08)) + fcArea(vec4(r.z - 0.1, r.y - 0.9, r.z + 0.05, r.y - 0.08)) : 0.0;
  wall *= 1.0 - 0.07 * clamp(stain, 0.0, 1.0) * has;

  // ---- the line of sight in the wall's own axes: x along it, y up, z out of it
  vec3 N = normalize(vFcN), T = vec3(N.z, 0.0, -N.x);
  vec3 V = normalize(vFcP - cameraPosition);
  vec3 vt = vec3(dot(V, T), V.y, dot(V, N));
  float vz = max(-vt.z, 0.06);
  float deepIn = kind > 1.5 ? 0.3 : 0.16;
  vec2 par = vt.xy / vz;
  float near = 1.0 - max(fcFar.x, fcFar.y);
  vec2 g = fcM + par * deepIn * near; // where it meets the glass
  float onGlass = mix(1.0, fcBox(g, r, fcPx), near);
  // Which side of the opening it meets otherwise: the head, the sill or a jamb.
  float hitX = max(r.x - g.x, g.x - r.z), hitY = max(r.y - g.y, g.y - r.w);
  float jamb = step(hitY, hitX);
  float isHead = (1.0 - jamb) * step(r.w, g.y);
  // The sun in the same axes, and the shadow the opening's edge throws on the glass.
  vec3 sl = vec3(dot(twBeam, T), twBeam.y, dot(twBeam, N));
  float lz = max(sl.z, 0.02);
  vec2 gs = g + sl.xy / lz * deepIn;
  float sunOnGlass = mix(0.7, fcBox(gs, r, max(fcPx, vec2(0.012))), near) * step(0.0, sl.z);
  float sideSun = jamb > 0.5 ? max(0.0, g.x < r.x ? sl.x : -sl.x) / lz : (isHead > 0.5 ? 0.0 : max(0.0, sl.y) / lz);

  // ---- frame, glass, room
  const float ft = 0.075;
  vec4 ri = r + vec4(ft, ft, -ft, -ft);
  float pane = mix(fcBox(g, ri, fcPx), clamp((ri.z - ri.x) * (ri.w - ri.y) / ((r.z - r.x) * (r.w - r.y)), 0.0, 1.0), 1.0 - near);
  float mid = (r.x + r.z) * 0.5;
  float bars = (r.z - r.x) > 1.0 ? fcSpan(g.x, mid - 0.04, mid + 0.04, fcPx.x) : 0.0;
  float tY = r.y + (r.w - r.y) * 0.68;
  bars = max(bars, kind < 0.5 ? fcSpan(g.y, tY - 0.03, tY + 0.03, fcPx.y) : fcSpan(g.y, r.w - 0.54, r.w - 0.48, fcPx.y));
  pane *= 1.0 - bars * near;
  float glass = open * onGlass * pane;

  vec3 dir = vec3(vt.xy, vz);
  float dayIn = 0.55 + 0.9 * twSun.w * max(0.0, dot(twSun.xyz, N)) / (twSun.w + 1.0);
  // Lit rooms: about a third in the evening, none by day; the home's own always, from dusk.
  float lit = max(step(0.001, c.r) * (0.45 + 0.75 * s4) * twLit, hm * twLit * 1.15);
  vec3 warm = mix(vec3(1.0, 0.6, 0.3), vec3(1.0, 0.83, 0.62), s3) * twRoom;
  vec3 room = fcRoom(g, dir, fcSize, s1, s2, s3, lit, warm, dayIn);

  // Curtains 14 cm behind the glass: drawn back at both sides, or half closed, or a net over it all; or a blind.
  vec2 cp = g + par * 0.14 * near;
  float drawn = s2 < 0.55 ? mix(0.14, 0.24, s3) : (s2 < 0.72 ? mix(0.3, 0.46, s3) : 0.0);
  float cw = drawn * (r.z - r.x);
  float fold = 0.8 + 0.2 * sin(cp.x * 46.0 + s1 * 9.0) * (1.0 - smoothstep(0.02, 0.07, fcPx.x));
  float cur = max(1.0 - smoothstep(r.x + cw - fcPx.x, r.x + cw + fcPx.x, cp.x), smoothstep(r.z - cw - fcPx.x, r.z - cw + fcPx.x, cp.x)) * step(0.001, drawn);
  float blindY = s2 > 0.72 && s2 < 0.86 ? mix(r.y + 0.25 * (r.w - r.y), r.w - 0.2, s3) : 1e3;
  float blind = smoothstep(blindY - fcPx.y, blindY + fcPx.y, cp.y);
  float cloth = kind > 1.5 ? 0.0 : clamp(max(max(cur * 0.94, blind * 0.97), step(0.86, s2) * 0.62), 0.0, 1.0);
  vec3 dye = mix(vec3(0.8, 0.78, 0.73), mix(vec3(0.62, 0.55, 0.46), vec3(0.46, 0.5, 0.52), s1), step(0.5, s4)) * fold;
  vec3 inside = mix(room, warm * lit * dye * 0.62, cloth);

  // ---- what the glass mirrors
  float f1 = 0.04 + 0.96 * pow(1.0 - clamp(vz, 0.0, 1.0), 5.0);
  float F = clamp(1.6 * f1 / (1.0 + f1), 0.0, 0.95);
  // No two panes hang quite true: each leans a little its own way.
  vec3 R = reflect(V, normalize(N + (T * (s3 - 0.5) + vec3(0.0, s4 - 0.5, 0.0)) * 0.02));
  float run = twStreet.x / max(length(R.xz), 0.05);
  float hitH = vFcP.y - fcBase + R.y * run; // where it lands on the houses across
  float along = dot(vFcP.xz, T.xz) + dot(R.xz, T.xz) * run;
  float roofs = twStreet.y * (0.86 + 0.3 * fcH(floor(along / 21.0) + 3.0));
  vec3 skyIn = vec3(0.0);
  #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
    skyIn = textureCubeUV(envMap, envMapRotation * vec3(R.x, max(R.y, 0.02), R.z), 0.08).rgb;
  #endif
  vec2 oc = vec2(along / 3.3, hitH / 3.4), of = fract(oc);
  float owin = fcSpan(of.x, 0.28, 0.72, 0.09) * fcSpan(of.y, 0.3, 0.82, 0.09);
  float olit = step(0.68, fcH2(floor(oc) + 9.0)) * twLit;
  vec3 across = twAcross * (0.8 + 0.4 * fcH(floor(along / 21.0))) * (1.0 - 0.72 * owin) + warm * owin * olit * 0.55;
  vec3 mirror = mix(across, skyIn, smoothstep(roofs - 0.7, roofs + 0.7, hitH));
  mirror = mix(twRoad, mirror, smoothstep(-0.4, 0.4, hitH));

  // ---- put together
  Fc o;
  vec3 frame = kind > 1.5 ? fcFrame * 0.6 : fcFrame;
  vec3 inOpen = mix(fcWall * 0.95, mix(frame, dye * cloth * 0.72 * (1.0 - F), pane), onGlass);
  o.color = mix(wall, inOpen, open);
  o.sun = mix(1.0, mix(min(sideSun, 2.0), sunOnGlass, onGlass), open);
  o.sky = mix(sky, mix(jamb > 0.5 ? 0.5 : (isHead > 0.5 ? 0.3 : 0.8), 0.72, onGlass), open);
  o.glow = glass * ((1.0 - F) * inside + F * mirror);
  o.glass = glass;
  o.rough = mix(0.94, 0.6, open * onGlass * (1.0 - pane));
  return o;
}
Fc fc;
`;

function wallShader(this: THREE.Material, shader: THREE.WebGLProgramParametersWithUniforms) {
  Object.assign(shader.uniforms, (this.userData as { fc: WallUniforms }).fc, town);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec4 facade;\nvarying vec4 vFacade;\nvarying vec3 vFcP;\nvarying vec3 vFcN;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFacade = facade;\nvFcP = (modelMatrix * vec4(position, 1.0)).xyz;\nvFcN = mat3(modelMatrix) * normal;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <lights_pars_begin>', `#include <lights_pars_begin>\n${HEAD}`)
    .replace('#include <color_fragment>', '#include <color_fragment>\nfc = fcLook();\ndiffuseColor.rgb = fc.color;')
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = fc.rough;')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += fc.glow;')
    .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor *= 1.0 - fc.glass;\nmaterial.specularF90 *= 1.0 - fc.glass;')
    .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
reflectedLight.directDiffuse *= fc.sun;
reflectedLight.directSpecular *= fc.sun;
reflectedLight.indirectDiffuse *= fc.sky;
reflectedLight.indirectSpecular *= fc.sky * fc.sky;`);
}

/**
 * Gives a wall of the building windows with depth. It keeps its own numbers (engine/building.ts FacadeUniforms), so whatever
 * changes them still does. `base`: the street's height, metres.
 */
export function windowWall(m: THREE.MeshStandardMaterial, base: number) {
  const fc = (m.userData as { fc: WallUniforms }).fc;
  fc.fcBase = { value: base };
  // Lime plaster and painted wood: a town house's own colours, not the old look's render and anthracite.
  (fc.fcWall!.value as THREE.Color).set('#d9c7a4');
  (fc.fcFrame!.value as THREE.Color).set('#e9e6de');
  m.onBeforeCompile = wallShader;
  m.customProgramCacheKey = () => 'lumen-window-wall';
}
