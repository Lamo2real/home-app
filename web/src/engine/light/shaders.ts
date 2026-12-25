/**
 * What every surface's shader does with the light (docs/LIVE-SUN.md "One light for everything"): three.js's own shader
 * text with a few lines put in, once, before any shader is built. Each of them is switched by numbers (shared.ts), never
 * by another shader, so day, night, the still view and the tour's old look share one set of shaders and no change of
 * light ever waits for the graphics card. All zeros draws exactly what three.js draws.
 *
 * `LT_OUTSIDE` (a define, `registerMaterial`): a surface of the building or the street. It leaves the home's lamps out,
 * and always has the outside's own exposure. `LT_FINISHED`: a finished picture, that no curve may change.
 */
import * as THREE from 'three';
import { smallScreen } from './pace';
import { CELLS } from './plan-map';
import { BOUNCE, lt, maps, MAX_DOORS, MAX_PATCHES, MAX_POINTS, MAX_ROOMS, MAX_STREET_LAMPS, MAX_WINDOWS } from './shared';

/** How far the lens blurs what is far away outside, as a share of its distance; the houses across the yard are sharp. */
const LENS_WIDE = '0.0011';

/** How strong the light that bounced is beside the one soft colour it takes the place of, and how much of the drawn shade in the corners stays (bounce.ts). */
const BAKED_K = { night: '0.9501', day: '0.8501' }, BAKED_CORNER = '0.4001', BAKED_PATCH = '0.0001', BAKED_HUE = '0.5001';

const BAKED = /* glsl */ `#ifndef LT_OUTSIDE
// What bounced off everything in space number i, here and on a surface that faces this way, as a share of the middle of that space (bounce-rays.ts); below zero: not worked out.
vec3 ltBaked(int i) {
  vec4 a = texelFetch(ltBakeMap, ivec2(2 * i, 0), 0), b = texelFetch(ltBakeMap, ivec2(2 * i + 1, 0), 0);
  if (b.x < 1.0) return vec3(-1.0);
  vec2 size = vec2(textureSize(ltBakeMap, 0)), g = clamp((ltW.xz - a.xy) * a.zw, vec2(0.0), b.xy - 1.0) + 0.5;
  float y = clamp((ltW.y - ltBake.x) * ltBake.y, 0.0, ltBake.z - 1.0), low = min(floor(y), ltBake.z - 2.0);
  vec3 c;
  for (int q = 0; q < 3; q++) {
    vec2 at = b.zw + vec2(low * b.x, float(q) * b.y) + g;
    vec4 s = mix(textureLod(ltBakeMap, at / size, 0.0), textureLod(ltBakeMap, (at + vec2(b.x, 0.0)) / size, 0.0), y - low);
    vec3 v = s.yzw / max(s.x, 1e-4);
    float t = 1.0 + dot(v, ltWn);
    c[q] = s.x * t * t / (1.0 + dot(v, v) / 3.0);
  }
  // The eye takes a white ceiling for white: half of the floor's own colour is left on it.
  return mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, ${BAKED_HUE});
}
#endif
`;

const PLACE = /* glsl */ `
#if defined( STANDARD ) && defined( USE_ENVMAP )
#define LT_LIT
uniform vec4 ltMode;
uniform vec4 ltHome;
uniform vec4 ltPlan;
uniform vec4 ltInside;
uniform vec4 ltDay;
uniform vec4 ltMoonIn;
uniform vec4 ltPatchIn;
uniform vec4 ltOver;
uniform vec4 ltPatch[${MAX_PATCHES}];
uniform vec4 ltWindow[${MAX_WINDOWS}];
uniform vec4 ltWindowTo[${MAX_WINDOWS}];
uniform vec4 ltSkyIn;
uniform vec4 ltShade;
uniform vec4 ltRoomBox[${MAX_ROOMS}];
uniform vec4 ltRoomAmb[${MAX_ROOMS}];
uniform vec4 ltRoomFrom[${MAX_ROOMS}];
uniform vec4 ltLampRoom[${MAX_POINTS}];
uniform vec4 ltDoor[${MAX_DOORS}];
uniform vec4 ltMapBox;
uniform sampler2D ltPlanMap;
uniform sampler2D ltFloorMap;
uniform vec4 ltStreet[${MAX_STREET_LAMPS}];
uniform vec4 ltStreetTint;
uniform vec4 ltOut;
uniform vec4 ltHaze;
uniform vec4 ltFill;
vec3 ltW; vec3 ltWn;
#ifdef LT_OUTSIDE
// Toward the sun as the camera sees it, for what stands outside: a fixed mood's sun may come in at your windows from another side (rooms.ts sunInto). The still view's pieces of the sky keep their own way.
uniform vec4 ltSunOut;
bool ltOwnSun() { return ltSunOut.w > 0.5 && ltMode.y < 0.5; }
vec3 ltSunWay(vec3 way) { return ltOwnSun() ? mat3(viewMatrix) * ltSunOut.xyz : way; }
// Never in the home, said before anything is built: all that is only for its rooms is left out of these shaders, and there are many of them.
const float ltIn = 0.0; const float ltFar = 1.0; const float ltUnder = 1.0;${BOUNCE ? ' const vec4 ltBake = vec4(0.0);' : ''}
#else
${BOUNCE ? 'uniform vec4 ltBake;\nuniform sampler2D ltBakeMap;' : ''}
float ltIn = 0.0; float ltFar = 0.0;
// What the furniture over it leaves of the light on the floor.
float ltUnder = 1.0;
#endif
// The space this spot is in (below zero: in none), the one through the nearest doorway, and how much of what comes round there
// gets to it through that doorway, 0 .. 0.5.
vec3 ltSpace = vec3(-1.0);
// How any lamp's light arrives here, and whose: 1 every lamp's; else those of the space, and some of the next one's.
vec3 ltLamp = vec3(1.0); vec4 ltWhose = vec4(1.0, -1.0, -1.0, 0.0); float ltAbove = 0.0;
// The nearest doorway: its middle at half its height, the way it runs and the way through it, as the camera sees them; half its size; how near (0: far off).
vec3 ltDoorAt = vec3(0.0); vec3 ltDoorU = vec3(1.0, 0.0, 0.0); vec3 ltDoorN = vec3(0.0, 0.0, 1.0); vec2 ltDoorSize = vec2(0.0); float ltNear = 0.0;
vec3 ltEdge(vec3 a, vec3 b) {
  float x = dot(a, b), y = abs(x), t = (0.8543985 + (0.4965155 + 0.0145206 * y) * y) / (3.4175940 + (4.1616724 + y) * y);
  return cross(a, b) * (x > 0.0 ? t : 0.5 * inversesqrt(max(1.0 - x * x, 1e-7)) - t);
}
// How much of what a spot can see is the doorway: the light that comes round next door gets in by it and by nothing else. The
// wall over the door keeps it off the ceiling beside it, and the wall the door is in gets none.
float ltDoorway(vec3 d, float way) {
  float c = cos(way), s = sin(way);
  vec2 q = vec2(d.x * c + d.z * s, d.z * c - d.x * s);
  // Always a hand in front of it: right in the doorway half of what you see is next door.
  float side = q.y < 0.0 ? -1.0 : 1.0, far = max(abs(q.y), 0.05);
  vec3 n = vec3(ltWn.x * c + ltWn.z * s, ltWn.y, (ltWn.z * c - ltWn.x * s) * side);
  vec2 lo = -ltDoorSize - vec2(q.x, d.y), hi = ltDoorSize - vec2(q.x, d.y);
  vec3 a = normalize(vec3(lo, -far)), b = normalize(vec3(hi.x, lo.y, -far)), e = normalize(vec3(hi, -far)), g = normalize(vec3(lo.x, hi.y, -far));
  vec3 f = ltEdge(a, b) + ltEdge(b, e) + ltEdge(e, g) + ltEdge(g, a);
  if (f.z > 0.0) f = -f;
  float l = length(f);
  return clamp((l * l + dot(f, n)) / (l + 1.0), 0.0, 0.5);
}
// Whether a lamp next door (seen from the camera) shines on this spot through the doorway: soft at its edges, as a lamp is no point.
float ltThrough(vec3 lamp, vec3 at) {
  vec3 to = lamp - at, d = ltDoorAt - at;
  float along = dot(to, ltDoorN), t = clamp(dot(d, ltDoorN) / (abs(along) > 1e-4 ? along : 1e-4), 0.0, 1.0);
  vec3 h = to * t - d;
  vec2 g = abs(vec2(dot(h, ltDoorU), dot(h, viewMatrix[1].xyz))), soft_ = vec2(0.03 + 0.12 * t);
  vec2 k = 1.0 - smoothstep(ltDoorSize - soft_, ltDoorSize + soft_, g);
  return ltNear * k.x * k.y;
}
// Where this spot is in the world, a little in front of its surface; ltIn: in the home; ltFar: outside it.
void ltPlace(vec3 viewPos, vec3 viewNormal) {
  ltWn = viewNormal * mat3(viewMatrix);
  ltW = cameraPosition - viewPos * mat3(viewMatrix) + ltWn * 0.06;
  #ifndef LT_OUTSIDE
    vec2 e = min(ltW.xz - ltPlan.xy, ltPlan.zw - ltW.xz);
    ltFar = 1.0 - step(ltHome.x - 0.05, ltW.y) * step(ltW.y, ltHome.y) * step(-0.4, min(e.x, e.y));
  ltIn = ltHome.z * (1.0 - ltFar);
  if (ltIn > 0.5) {
    vec2 uv = clamp((ltW.xz - ltMapBox.xy) * ltMapBox.zw, 0.001, 0.999);
    vec4 t = floor(texelFetch(ltPlanMap, ivec2(uv * ${CELLS}.0), 0) * 255.0 + 0.5);
    if (t.r < 250.0) ltSpace = vec3(t.r, t.b, 0.0);
    if (t.r < 250.0 && t.g > 0.5) {
      vec4 door = ltDoor[int(t.g) - 1];
      ltDoorSize = vec2(floor(door.w) * 0.01, fract(door.w) * 5.0);
      vec3 d = ltW - vec3(door.x, ltDoorSize.y, door.y);
      ltNear = min(1.0, 5.0 * texture2D(ltPlanMap, uv).a);
      ltSpace.z = ltNear * ltDoorway(d, door.z);
      ltDoorAt = (viewMatrix * vec4(door.x, ltDoorSize.y, door.y, 1.0)).xyz;
      ltDoorU = mat3(viewMatrix) * vec3(cos(door.z), 0.0, sin(door.z));
      ltDoorN = mat3(viewMatrix) * vec3(-sin(door.z), 0.0, cos(door.z));
    }
    // (The floor and a rug on it, 6 cm up as all of this is: not the foot of a pot, which would get a dark band.)
    if (ltWn.y > 0.7 && ltW.y < 0.1) ltUnder = 1.0 - (1.0 - smoothstep(0.078, 0.1, ltW.y)) * texture2D(ltFloorMap, uv).r;
    // You look into your room through a wall that is open: its ceiling runs on over the camera in the same light, as one ceiling does. Else the
    // next room's, dark behind the beam, is a grey wedge across the top of the picture.
    if (ltOver.y > 0.0 && ltSpace.x >= 0.0 && ltSpace.x + 1.0 != ltOver.x && ltW.y > ltHome.y - 0.26) {
      ltAbove = ltOver.y * smoothstep(0.1, 0.35, -ltWn.y);
      if (ltAbove > 0.0) { ltSpace.yz = vec2(ltOver.x - 1.0, ltAbove); ltNear = 0.0; }
    }
    if (ltSpace.x >= 0.0) ltWhose = vec4(0.0, ltSpace.xy + 1.0, ltAbove > 0.0 ? ltAbove : min(1.0, 2.0 * ltSpace.z));
    // Standing inside, what is in no space is the street's side of an outside wall (past a window's glass): the sky lights it.
    else if (ltHome.w > 0.5) { ltIn = 0.0; ltFar = 1.0; }
  }
  #endif
  // A lamp in space number n - 1 keeps to it while the view moves (nothing shades it then), and shines through a doorway as far
  // as it can be seen through it. What it throws out of a window is as bright, and of the same colour, as the lamp itself looks in the picture.
  ltLamp = vec3(mix(1.0, ltUnder, 0.72 + 0.13 * step(0.5, ltShade.x))) / mix(vec3(1.0), max(ltOut.rgb, vec3(0.05)), ltFar * step(0.5, ltOut.w));
}
// What a lamp's shade makes of its light, standing in the room (kind, build.ts: 1 a drum of cloth, open above and below, 2 a hanging one, open below, 3 a dish under the ceiling, which shines down more than along it): a bright
// cone where it is open, so there is a pool with an edge to it on the wall beside it, and only what the cloth lets through to its sides.
float ltShaded(float kind, vec3 to) {
  float down = dot(to, viewMatrix[1].xyz);
  float k = kind > 2.5 ? mix(0.5, 1.3, smoothstep(0.05, 0.75, down)) : kind > 1.5 ? mix(0.34, 1.9, smoothstep(0.26, 0.56, down)) : mix(0.55, 1.8, smoothstep(0.44, 0.68, abs(down)));
  return mix(1.0, k, ltHome.w * step(0.5, kind));
}
// All sums, no choices: this is worked out for every lamp there is.
vec3 ltReach(float room, vec3 lamp, vec3 at) {
  return ltLamp * min(1.0, ltWhose.x + float(room == 0.0) + float(room == ltWhose.y) + (ltNear > 0.0 && room == ltWhose.z ? ltThrough(lamp, at) : 0.0) + ltAbove * float(room == ltWhose.z));
}
${BOUNCE ? BAKED : ''}vec3 ltRound(int i) {
  ${BOUNCE ? `
  #ifndef LT_OUTSIDE
  if (ltBake.w * ltHome.w > 0.5) { vec3 baked = ltBaked(i); if (baked.r >= 0.0) return ltRoomAmb[i].rgb * baked * mix(${BAKED_K.night}, ${BAKED_K.day}, ltHaze.w); }
  #endif` : ''}
  // More of it comes from the side of the room where the light is, so a body has a light and a dark side; far from it there is less.
  vec3 to = ltRoomFrom[i].xyz - ltW;
  float d = length(to);
  return ltRoomAmb[i].rgb * (1.0 + ltRoomFrom[i].w * dot(ltWn, to / (d + 0.4))) * mix(1.2 - 0.75 * smoothstep(0.1, 1.4, d / ltRoomAmb[i].w), 1.3 - 0.75 * smoothstep(0.1, 1.4, d / ltRoomAmb[i].w), ltHaze.w * ltHome.w) * mix(1.0, 1.6 - 1.15 * smoothstep(0.15, 1.2, d / ltRoomAmb[i].w), ltHome.w * (1.0 - ltHaze.w));
}
// The light that comes round in the room this spot is in; below zero in no room.
vec3 ltRoomLight() {
  if (ltIn < 0.5) return vec3(0.0);
  if (ltSpace.x < 0.0) return vec3(-1.0);
  vec3 c = ltRound(int(ltSpace.x));
  #ifdef USE_AOMAP
    // A leaf (LEAF_MARK) gets what comes round on both its faces, and lets half of it through.
    if (aoMapIntensity > 1.005) c *= mix(3.6, 1.0, ltHaze.w);
  #endif
  if (ltSpace.z <= 0.004) return c;
  vec3 next = ltRound(int(ltSpace.y));
  // Seen from above in the evening a lit room next door throws a pool of its light in by the open door, and the far corners stay dark.
  // Weighed as one light, in the next room's own colour: a dark tiled bathroom, only a little bluer than the hall, threw a green patch.
  const vec3 seen_ = vec3(0.2126, 0.7152, 0.0722);
  return mix(c, next, ltSpace.z) + 30.0 * ltSpace.z * (1.0 - ltHome.w) * (1.0 - ltHaze.w) * vec3(1.12, 1.0, 0.72) * next * max(0.0, 1.0 - 1.5 * dot(c, seen_) / max(dot(next, seen_), 1e-6));
}
// (It comes evenly from all sides: made stronger from the lamps' side, each of the still view's hundred ways left its own shadow on a bare wall.)
// What faces up gets a little less of what comes round; a ceiling more, most by day: the light from the windows lands on the floor first.
float ltTurned() { return 0.92 - 0.18 * ltWn.y - 0.32 * ltHaze.w * ltHome.w * max(0.0, -ltWn.y) + 0.2 * ltHaze.w * (1.0 - ltHome.w) * max(0.0, -ltWn.y); }
// How a window shines, by how far to its side a spot is (the cosine) and how far under it (1: straight down): evenly from all of its
// pane, and more of it down to the floor, from the sky, than up to the ceiling, from the ground.
float ltPane(float c, float down) { return c * smoothstep(0.19, 0.34, c) * (0.95 + 0.6 * down); }
// How much of the light a thing that stands right before a wall keeps off it, 0 .. 1: up to its own height and a little over, soft at its sides
// (the floor's picture knows how high what stands there is, contact.ts). For the walls' own paint (materials/palette.ts).
float ltBeside() {
  if (ltIn < 0.5 || ltSpace.x < 0.0 || abs(ltWn.y) > 0.3) return 0.0;
  // Three looks, right at the wall and further out, each a little toward the light: so the shade lies on the far side of the thing.
  vec2 to = ltRoomFrom[int(ltSpace.x)].xz - ltW.xz, n = normalize(ltWn.xz);
  to -= n * dot(to, n);
  to *= 0.55 / (length(to) + 0.5);
  float s = 0.0;
  for (int i = 0; i < 3; i++) {
    float d = 0.08 + 0.2 * float(i), high = 2.4 * texture2D(ltFloorMap, (ltW.xz + d * (n + to) - ltMapBox.xy) * ltMapBox.zw).b;
    s = max(s, (1.0 - 0.9 * d) * smoothstep(0.02, 0.4, high) * smoothstep(-0.5, 0.4, high - ltW.y));
  }
  return s;
}
// Polished wood shows what stands on it: looked along, the sheen at the foot of a thing is the thing and not the bright room behind
// it, further out for what is higher up. (The picture of what stands on the floor, looked up where the mirrored ray passes.)
float ltStood(vec3 viewDir, vec3 viewNormal) {
  if (ltWn.y < 0.7 || ltW.y > 0.1 || ltHome.w < 0.5) return 1.0;
  vec3 d = reflect(-viewDir, viewNormal) * mat3(viewMatrix);
  vec2 way = d.xz / max(d.y, 0.2) * ltMapBox.zw, uv = (ltW.xz - ltMapBox.xy) * ltMapBox.zw;
  float k = max(texture2D(ltFloorMap, uv + 0.12 * way).r, max(0.85 * texture2D(ltFloorMap, uv + 0.3 * way).r, 0.6 * texture2D(ltFloorMap, uv + 0.55 * way).r));
  return 1.0 - 0.95 * smoothstep(0.1, 0.7, k);
}
// How much a floor mirrors of the windows: in lamplight a window is the dark spot of the room and leaves no sheen, and by day the wood must show through it.
float ltFloorSheen() { return ltWn.y > 0.7 && ltW.y < 0.1 ? ltMoonIn.w : 1.0; }
// Whether this is the ceiling of the room you stand in.
float ltCeil() { return ltHome.w * step(ltHome.y - 0.35, ltW.y) * smoothstep(-0.6, -0.9, ltWn.y); }
// What the sun's patches on the floor send back up: warm, on what stands beside them and on the wall under the window.
vec3 ltBounce() {
  float s = 0.0;
  for (int i = 0; i < ${MAX_PATCHES}; i++) {
    vec4 p = ltPatch[i];
    if (p.w <= 0.0) continue;
    vec3 v = vec3(p.x, 0.0, p.z) - ltW; float d2 = dot(v, v);
    s += p.w * max(0.0, dot(ltWn, v) + 0.12 * sqrt(d2)) * max(0.0, -v.y) / (d2 * d2 + 0.25 * p.w * p.w);
  }
  // The ceiling over a patch is where you see that light best.
  return ltPatchIn.rgb * s * (1.0 + 0.9 * ltCeil())${BOUNCE ? ` * (ltBake.w * ltHome.w > 0.5 ? ${BAKED_PATCH} : 1.0)` : ''};
}
// How much of a mirror glaze is (tiles, a bath): 1 smooth, 0 rough or metal.
float ltGlazed(float rough, float metal) { return (1.0 - smoothstep(0.14, 0.34, rough)) * (1.0 - metal); }
// What glaze and polish mirror of the room this spot is in: the ceiling lighter, the floor darker, its corners soft, and while the
// view moves its windows (the still view has them as lamps; in glaze, where each picture's lamp would leave a mark of its own, it takes them from here too). The rougher it is the more it is all one light.
// A smooth surface that is no metal is glazed: it shows more of the room than paint does.
vec3 ltMirrored(vec3 viewDir, vec3 viewNormal, float rough, float metal) {
  vec3 all_ = max(ltRoomLight(), vec3(0.0)) * RECIPROCAL_PI;
  float own = (1.0 - smoothstep(0.3, 0.62, rough)) * ltHome.w;
  if (own <= 0.0 || ltSpace.x < 0.0) return all_;
  vec4 b = ltRoomBox[int(ltSpace.x)];
  float glaze = ltGlazed(rough, metal);
  vec3 face_ = viewNormal;
  #ifdef USE_MAP
  // Tiles on a wall (their picture is eight by eight) were set by hand: each hangs a hair off its neighbour, and a window breaks up in them from one to the next.
  if (glaze > 0.0 && abs(ltWn.y) < 0.4) {
    vec2 edge_ = min(ltW.xz - b.xy, b.zw - ltW.xz);
    if (min(edge_.x, edge_.y) < 0.09) {
      vec2 tile = floor(vMapUv * 8.0 + 1e-3);
      vec3 off_ = fract(sin(vec3(dot(tile, vec2(12.99, 78.23)), dot(tile, vec2(39.35, 11.14)), dot(tile, vec2(73.16, 52.24)))) * 43758.55) - 0.5;
      face_ = normalize(face_ + 0.07 * off_);
    }
  }
  #endif
  vec3 d = normalize(reflect(-viewDir, face_) * mat3(viewMatrix)) + 1e-5;
  vec3 lo = vec3(b.x, 0.0, b.y), hi = vec3(b.z, ltHome.y - 0.1, b.w), p = clamp(ltW, lo + 0.01, hi - 0.01);
  vec3 to = max((lo - p) / d, (hi - p) / d);
  float t = min(to.x, min(to.y, to.z)), blur = 0.1 + 0.9 * rough * t;
  vec3 q = p + d * t, e = min(q - lo, hi - q);
  float up = smoothstep(-blur, blur, q.y - hi.y + blur * 0.5), down = 1.0 - smoothstep(0.0, blur, q.y - lo.y);
  float k = mix(0.72 + 0.34 * clamp(q.y / hi.y, 0.0, 1.0), 0.42, down);
  k = mix(k, 1.2, up) * (1.0 - 0.3 * exp(-(e.x + e.y + e.z - min(e.x, min(e.y, e.z)) - max(e.x, max(e.y, e.z))) / (0.12 + blur)));
  float glass = mix(1.0 - step(0.5, ltMode.z), 1.0, glaze);
  k = max(0.0, 1.0 + (k - 1.0) * (1.0 + 1.5 * glaze)) * (1.0 + 2.8 * glaze);
  vec3 c = all_ * k;
  #ifdef LT_ENAMEL
  // Polished: the tiles of the floor and the walls (20 and 15 cm) are plain in it, a line of shadow where they meet, and the floor's own grey.
  vec2 tile_ = down > 0.5 ? q.xz / 0.2 : vec2(to.x < to.z ? q.z : q.x, q.y) / 0.15, line_ = abs(fract(tile_) - 0.5);
  float fine_ = (0.02 + 0.05 * t);
  c *= (1.0 - 0.3 * smoothstep(0.5 - fine_, 0.5, max(line_.x, line_.y))) * mix(1.0, 0.62 + 0.22 * step(0.5, fract(0.5 * (floor(tile_.x) + floor(tile_.y)))), step(0.5, down)) * (1.0 - 0.5 * exp(-(q.y - lo.y) / 0.05) * (1.0 - step(0.5, down)));
  #endif
  if (glass > 0.0) for (int i = 0; i < ${MAX_WINDOWS}; i++) {
    if (float(i) >= ltDay.w) break;
    vec4 w = ltWindow[i], n = ltWindowTo[i];
    float along = d.x * n.x + d.z * n.y, far = dot(w.xz - p.xz, n.xy) / along;
    if (along > -1e-3 || far < 0.0 || n.z != ltWhose.y) continue;
    vec3 h = p + d * far - w.xyz;
    vec2 size = 0.5 * vec2(n.w, w.w / max(n.w, 0.01)), soft_ = vec2(0.03 + mix(0.8, 0.12, glaze) * rough * far), g = abs(vec2(h.z * n.x - h.x * n.y, h.y));
    vec2 s = 1.0 - smoothstep(size - soft_, size + soft_, g), fill = min(vec2(1.0), size / soft_);
    #ifdef LT_ENAMEL
    soft_ *= 0.4;
    c += 1.6 * ltDay.rgb * (1.0 - smoothstep(size.x - soft_.x, size.x + soft_.x, g.x)) * (1.0 - smoothstep(size.y - soft_.y, size.y + soft_.y, g.y));
    #endif
    // In glaze it is a window and no card of light: its sashes and the bar between them are dark in it, and so are the houses across low in its panes.
    size -= 0.07;
    float bar_ = max(smoothstep(size.x - 0.02, size.x + 0.02, g.x), max(smoothstep(size.y - 0.02, size.y + 0.02, g.y), step(0.9, n.w) * (1.0 - smoothstep(0.035, 0.065, g.x))));
    float pane_ = mix(1.0, (1.0 - 0.8 * bar_) * mix(0.16, 0.75, smoothstep(-0.5 * size.y, 0.8 * size.y, h.y)), glaze);
    c += glass * ltFloorSheen() * pane_ * ltDay.rgb * s.x * s.y * fill.x * fill.y;
  }
  return mix(all_, c, own);
}
// Where two surfaces meet less of the light that comes round gets in: along the skirting, under the ceiling, up a corner. Cloth
// before a window lets the day through, so by day a curtain is brighter than the wall beside it.
float ltCorner() {
  if (ltSpace.x < 0.0) return 1.0;
  vec4 b = ltRoomBox[int(ltSpace.x)];
  vec2 e = max(min(ltW.xz - b.xy, b.zw - ltW.xz), 0.0), n = abs(ltWn.xz);
  float side = 1.0 - abs(ltWn.y), c = 0.3 * exp(-max(ltW.y, 0.0) / 0.16) + 0.26 * exp(-max(ltHome.y - 0.05 - ltW.y, 0.0) / 0.25) + 0.12 * ltHome.w * exp(-max(ltHome.y - ltW.y, 0.0) / 0.9) + 0.3 * exp(-(n.x > n.y ? e.y : e.x) / 0.3);
  // A ceiling goes softly darker toward its walls, and most in its corners.
  c = 1.0 - mix(0.2 * exp(-min(e.x, e.y) / 0.32) + 0.16 * exp(-(e.x + e.y) / 0.5), c, side);
  // By day the windows are the light, and what comes round is what is left of it: the corners are plain to see.
  // In the evening it is what the lamps leave of it.
  c = mix(c, c * c, max(ltHome.w, 1.0 - ltHaze.w));
  c = mix(c, 0.35 + 0.65 * c, (1.0 - ltHome.w) * (1.0 - ltHaze.w));
  #ifdef LT_SHEER
    c *= 1.0 + 1.6 * ltInside.y;
  #endif
  return c;
}
// How much of what comes round is left here: worked out with rays it knows all this, but for the last hand's breadth into a corner.
float ltLeft() {
  ${BOUNCE ? `
  #ifndef LT_OUTSIDE
  if (ltBake.w * ltHome.w > 0.5) return mix(1.0, ltCorner(), ${BAKED_CORNER});
  #endif` : ''}
  return ltTurned() * ltCorner();
}
// The windows' own light while the view moves: bright near the glass, less across the room. The still view does it with real shadows.
// The ceiling is lit by the whole window at once and by the ground outside, never by one point of it: evenly, a little less right over
// the window, so it goes from light to less light with no edge. In the still view too, where a window is a cone that never gets up there.
vec3 ltWindows() {
  float up_ = ltCeil();
  float s = 0.0;
  for (int i = 0; i < ${MAX_WINDOWS}; i++) {
    if (float(i) >= ltDay.w) break;
    vec4 w = ltWindow[i], to = ltWindowTo[i];
    vec3 v = w.xyz - ltW;
    // Seen from above the window is often on a wall that is cut away: right beside it there is no bright spot whose source nobody sees, and most of it lands on the floor.
    float above_ = (1.0 - ltHome.w) * (1.0 - ltHaze.w), d2 = dot(v, v) + mix(0.2, 1.3, above_) * w.w;
    vec3 d = v * inversesqrt(d2);
    float mine = min(1.0, float(to.z == ltWhose.y) + ltWhose.w * float(to.z == ltWhose.z));
    if (up_ > 0.0) { float r2 = dot(v, v) + 1.6, a = -dot(to.xy, v.xz) / sqrt(r2); s += mine * w.w * 0.42 * (0.45 + 0.55 * max(a, 0.0)) * smoothstep(-0.9, 0.1, a) / (r2 * (0.36 + 0.3 * r2)); continue; }
    s += mine * w.w * max(0.0, dot(ltWn, d)) * ltPane(-dot(to.xy, d.xz), d.y) / d2 * mix(1.0, mix(0.6, 1.5, max(ltWn.y, 0.0)), above_);
  }
  return ltDay.rgb * s * mix(1.0, ltCorner(), up_);
}
// How much of the sky an upright wall outside gets by day: more on the sun's side, less down in the street, where the houses
// across are in the way. Else all the walls in the shade would be one flat colour.
// On a sunny day the street and the houses in the sun light the shade as well: more of it everywhere, and low on a wall the
// warm light the pavement throws up.
vec3 ltFront() {
  // The outer side of the home's own cut walls is outside too.
  float out_ = max(ltFar, ltIn * step(ltSpace.x, -0.5));
  float h = clamp((ltW.y - ltSkyIn.w) / 15.0, 0.0, 1.0), up = clamp(1.4 - 1.6 * abs(ltWn.y), 0.0, 1.0);
  float own = mix(1.0, (0.86 + 0.22 * h) * (1.0 + 0.28 * dot(ltWn.xz, ltHaze.yz)), up * out_ * ltHaze.w);
  return own * (1.0 + out_ * (ltFill.rgb + ltFill.w * up * (1.0 - h) * (1.0 - h) * vec3(1.0, 0.74, 0.45)));
}
// How far you look toward the sun out of a room by day: the yard is then in its own shade and the roofs' far sides flare. An eye
// set for the shade holds that light back, so a roof keeps its colour and its seams (home-light.ts SHADE_ACROSS).
float ltAgainst() { return ltFar * ltHome.w * smoothstep(-0.1, 0.5, dot(normalize(ltW.xz - cameraPosition.xz + 1e-4), ltHaze.yz)); }
// A wall in the full sun, seen out of a room that has the sun in it by another window: the eye is open for that room's other view, so it is held back (home-light.ts, ltOut.w).
float ltHeldWall() { return 1.0 - clamp(ltOut.w - 1.0, 0.0, 1.0) * ltFar * ltHome.w * smoothstep(-0.1, -0.5, dot(normalize(ltW.xz - cameraPosition.xz + 1e-4), ltHaze.yz)); }
// Street lamps as light that falls on what is outside: no real lights and no shadows, a handful of additions.
vec3 ltStreetLight() {
  float s = 0.0;
  for (int i = 0; i < ${MAX_STREET_LAMPS}; i++) {
    vec4 l = ltStreet[i];
    if (l.w <= 0.0) continue;
    vec3 v = l.xyz - ltW;
    float d2 = dot(v, v) + 0.6;
    vec3 d = v * inversesqrt(d2);
    // The head throws its light down and out, hardly any upward.
    s += l.w * max(0.0, dot(ltWn, d)) * smoothstep(-0.15, 0.55, d.y) / d2;
  }
  return ltStreetTint.rgb * s;
}
#endif
`;

/** The sky's soft light, the light that comes round in a room, and the street lamps. */
const SOFT = /* glsl */ `
    vec3 ltAmb = ltRoomLight();
    float ltInRoom = ltIn * step(0.0, ltAmb.r);
    // Seen from above the rooms are open: less sky the deeper you look, more on what faces up. Standing inside: none.
    float ltOpen = mix(mix(0.38, 0.95, clamp((ltW.y - ltHome.x) / max(ltHome.y - ltHome.x, 0.1), 0.0, 1.0)), 0.0, ltHome.w);
    // By night that is all a dark room has: what faces up (a bed, a table, the edge of a bath) catches it down there too, and stands out from its own sides; and those are not lost in a black floor.
    ltOpen += (1.0 - ltHome.w) * (1.0 - ltHaze.w) * (0.7 * max(ltWn.y, 0.0) * step(0.1, ltW.y) + 0.5 * (1.0 - clamp((ltW.y - ltHome.x) / max(ltHome.y - ltHome.x, 0.1), 0.0, 1.0)));
    vec3 ltSky = mix(mix(vec3(1.0), ltSkyIn.rgb, ltIn), ltOpen * ltSkyIn.rgb, ltInRoom);
    iblIrradiance += (1.0 - ltMode.x) * ltUnder * ltFront() * ltSky * getIBLIrradiance( geometryNormal );
    ltAmb = ltInRoom * max(ltAmb, vec3(0.0));
    iblIrradiance += (1.0 - ltMode.z) * ltUnder * ltAmb * ltLeft();
    if (ltDay.w > 0.5 && ltInRoom > 0.5) iblIrradiance += max(1.0 - ltMode.z, ltCeil()) * ltUnder * ltWindows();
    if (ltPatchIn.w > 0.5 && ltPatchIn.w == ltWhose.y && ltInRoom > 0.5) iblIrradiance += ltUnder * ltBounce() * mix(ltCorner(), 1.0, ltCeil());
    // The home's walls cut open from above: their outer side gets the street's lamps, their dark tops never go black.
    float ltCut = ltIn * (1.0 - ltInRoom);
    iblIrradiance += ltCut * ltInside.z * smoothstep(0.7, 0.9, ltWn.y) * ltSkyIn.rgb / max(ltSkyIn.g, 0.01) * min(1.0, 0.04 / max(material.diffuseColor.g, 0.001));
    if (ltStreetTint.w > 0.5 && ltFar + ltCut > 0.5) iblIrradiance += ltStreetLight() * (ltFar > 0.5 ? vec3(1.0) : ltOut.rgb);`;

/**
 * A number 0..1 that differs from point to point and moves on by `step` with every picture. Added, never multiplied in: a light
 * that has only every fifth picture must not get the same number each time, or its shadow's grain stays.
 */
const SPUN = /* glsl */ `float ltSpun( float by ) { return fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) + by * ltShade.x ); }`;

/**
 * One look at the sun's shadow, three times over: a turning disc of taps for the still view's sun, rays into a piece of the
 * sky for its soft light, and a tent of 4 x 4 for the moving view.
 */
const SHADOW = (rays: number) => /* glsl */ `
			// (A lamp's own shadow has a wider radius: it is not this light.)
			if ( ltShade.x > 0.0 && ltShade.z > 0.0 && shadowRadius < 2.0 ) {
				// This light stands for a whole piece of the sky. A few rays into that piece, others at every pixel and every
				// picture: how far off is what lies that way, and is it still in the way where the ray passes it? So a shadow is
				// sharp at a thing's foot and soft far from it, and no single direction leaves a mark on a wall.
				float a = 6.2831853 * ltSpun( 0.618034 );
				float gap = shadowCoord.z - unpackRGBAToDepth( texture2D( shadowMap, shadowCoord.xy ) ), s = 0.0;
				for ( int k = 0; k < ${rays}; k ++ ) {
					float r = sqrt( fract( ( float( k ) + 0.5 ) / ${rays}.0 + a * 0.38 ) ), b = a + float( k ) * 2.39996323, d = gap;
					vec2 u = vec2( cos( b ), sin( b ) ) * r * ltShade.z;
					if ( gap > 0.0 ) d = shadowCoord.z - unpackRGBAToDepth( texture2D( shadowMap, shadowCoord.xy + u * gap ) );
					else {
						float g = ltShade.w;
						d = shadowCoord.z - unpackRGBAToDepth( texture2D( shadowMap, shadowCoord.xy + u * g ) );
						if ( d < 0.6 * g ) {
							d = shadowCoord.z - unpackRGBAToDepth( texture2D( shadowMap, shadowCoord.xy + u * g * 0.25 ) );
							if ( d < 0.15 * g ) d = 0.0;
						}
					}
					float lit = step( d, 0.0 );
					#ifdef LT_LIT
					// What stands further off in a room sends light back itself; in a room of white tiles so does all that is near.
					if ( ltMode.z > 0.5 && ltIn > 0.5 ) lit = max( lit, max( 0.6 * smoothstep( 0.3 * ltShade.w, 1.2 * ltShade.w, d ), 0.5 * ltLampRoom[ 0 ].w ) );
					#endif
					s += lit;
				}
				return mix( 1.0, s / ${rays}.0, shadowIntensity );
			}
			if ( ltShade.x > 0.0 ) {
				// The sun itself, and a lamp or a window: a small disc of taps, turned further and moved in or out at every pixel and every
				// picture. A lamp has only one picture in so many, and in glossy wood its few taps count for a lot: it gets more of them.
				vec2 t = shadowRadius / shadowMapSize;
				float a = 6.2831853 * ltSpun( 0.618034 );
				float s = 0.0, n = shadowRadius < 2.0 ? 5.0 : 18.0, out_ = ltSpun( 0.7548777 );
				for ( float k = 0.0; k < n; k ++ ) {
					float r = sqrt( ( k + out_ ) / n ), b = a + k * 2.39996323;
					s += texture2DCompare( shadowMap, shadowCoord.xy + vec2( cos( b ), sin( b ) ) * r * t, shadowCoord.z );
				}
				return mix( 1.0, s / n, shadowIntensity );
			}
			if ( ltShade.y > 0.5 ) {
				// Each tap weighs as much as it lies under the pixel: the edge slides evenly from texel to texel, never in steps.
				// One texel apart, whatever the radius: wider apart, an edge is a row of steps and a slope is striped.
				vec2 cell = 1.0 / shadowMapSize;
				vec2 p = shadowCoord.xy / cell - 0.5, f = fract( p );
				vec2 o = ( floor( p ) - 0.5 ) * cell;
				vec4 wx = vec4( 1.0 - f.x, 1.0, 1.0, f.x ), wy = vec4( 1.0 - f.y, 1.0, 1.0, f.y );
				float s = 0.0;
				for ( int j = 0; j < 4; j ++ ) {
					vec4 row = vec4(
						texture2DCompare( shadowMap, o + vec2( 0.0, float( j ) ) * cell, shadowCoord.z ),
						texture2DCompare( shadowMap, o + vec2( 1.0, float( j ) ) * cell, shadowCoord.z ),
						texture2DCompare( shadowMap, o + vec2( 2.0, float( j ) ) * cell, shadowCoord.z ),
						texture2DCompare( shadowMap, o + vec2( 3.0, float( j ) ) * cell, shadowCoord.z ) );
					s += dot( row, wx ) * wy[ j ];
				}
				return mix( 1.0, s / 9.0, shadowIntensity );
			}`;

/**
 * What is far fades into the sky right behind it: the sky's light map, looked up just over the horizon. The nearer it is
 * (`t`, how much of it still comes through the haze), the more the broad light of that side of the sky counts instead: a
 * cloud at the horizon must not draw a stripe over the fields. The dome asks the same for the ground beyond the ground
 * (sky.ts), so nothing shows where the two meet.
 */
const BEHIND = /* glsl */ `
#ifdef ENVMAP_TYPE_CUBE_UV
#define LT_BEHIND
vec3 ltBehind(sampler2D light, vec3 d, float t) {
  float r = max(length(d.xz), 1e-4);
  return mix(textureCubeUV(light, normalize(vec3(d.x, 0.012 * r, d.z)), 0.01).rgb, textureCubeUV(light, normalize(vec3(d.x, 0.6 * r, d.z)), 0.6).rgb, t);
}
#endif`;

/** Haze goes in before the tone curve, in light, as air does; then the outside's own exposure. */
const AIR = /* glsl */ `
#ifdef LT_LIT
  #ifdef ENVMAP_TYPE_CUBE_UV
  if (ltHaze.x > 0.0 && ltFar > 0.5) {
    vec3 ltD = ltW - cameraPosition;
    float ltT = exp(-dot(ltD, ltD) * ltHaze.x * ltHaze.x);
    if (ltT < 0.998) gl_FragColor.rgb = mix(ltBehind(envMap, ltD, ltT), gl_FragColor.rgb, ltT);
  }
  #endif
  // By day paint, brick and leaves keep the colour that so much light and the tone curve take from them. (Light in, light out: the still view adds up the same.)
  // What is strongly coloured already (red brick) gets hardly more: it would look painted.
  if (ltFar > 0.5) {
    float ltMost = max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b)), ltStrong = 1.0 - min(gl_FragColor.r, min(gl_FragColor.g, gl_FragColor.b)) / max(ltMost, 1e-4);
    gl_FragColor.rgb = max(vec3(0.0), mix(vec3(dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722))), gl_FragColor.rgb, 1.0 + ((0.14 + 0.3 * ltHome.w) - (0.24 + 0.36 * ltHome.w) * smoothstep(0.42, 0.72, ltStrong)) * ltHaze.w));
  }
  if (ltOut.w > 0.5 && ltFar > 0.5) gl_FragColor.rgb *= ltOut.rgb;
#elif defined( LT_OUTSIDE )
  if (ltOut.w > 0.5) gl_FragColor.rgb *= ltOut.rgb;
#endif
`;

/**
 * The tone curve: AgX with a little more contrast and colour, so a white wall is never burnt out. By itself it turns bright
 * blue toward sky blue and bright green toward yellow, so the light's own hue is put back (`ltHue`: the middle one of the
 * three lies between the others as it does in the light): a lamp keeps its true Hue colour however bright it is. An
 * exposure below zero asks for the curve of the tour's look (ACES) instead: no other shader is needed for it.
 */
const CURVE = /* glsl */ `
// How much of the light's own hue stays: all of it, but for what is a finished picture already (still.ts sets it apart).
float ltKeep = 1.0;
vec3 ltHue( vec3 light, vec3 seen ) {
  light = pow( max( light, 0.0 ), vec3( 1.0 / 2.2 ) );
  seen = pow( seen, vec3( 1.0 / 2.2 ) );
  float lo = min( light.r, min( light.g, light.b ) ), hi = max( light.r, max( light.g, light.b ) );
  float l = min( seen.r, min( seen.g, seen.b ) ), h = max( seen.r, max( seen.g, seen.b ) );
  return pow( mix( seen, l + ( light - lo ) / max( hi - lo, 1e-4 ) * ( h - l ), ltKeep ), vec3( 2.2 ) );
}
vec3 CustomToneMapping( vec3 color ) {
  if ( toneMappingExposure < 0.0 ) return ACESFilmicToneMapping( - color );
  const mat3 AgXInsetMatrix = mat3(
    vec3( 0.856627153315983, 0.137318972929847, 0.11189821299995 ),
    vec3( 0.0951212405381588, 0.761241990602591, 0.0767994186031903 ),
    vec3( 0.0482516061458583, 0.101439036467562, 0.811302368396859 ) );
  const mat3 AgXOutsetMatrix = mat3(
    vec3( 1.1271005818144368, - 0.1413297634984383, - 0.14132976349843826 ),
    vec3( - 0.11060664309660323, 1.157823702216272, - 0.11060664309660294 ),
    vec3( - 0.016493938717834573, - 0.016493938717834257, 1.2519364065950405 ) );
  const float AgxMinEv = - 12.47393;
  const float AgxMaxEv = 4.026069;
  color *= toneMappingExposure;
  vec3 light = color;
  color = LINEAR_SRGB_TO_LINEAR_REC2020 * color;
  color = AgXInsetMatrix * color;
  color = max( color, 1e-10 );
  color = clamp( ( log2( color ) - AgxMinEv ) / ( AgxMaxEv - AgxMinEv ), 0.0, 1.0 );
  color = agxDefaultContrastApprox( color );
  color = pow( max( color, 0.0 ), vec3( 1.35 ) );
  float ltL = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
  color = ltL + 1.3 * ( color - ltL );
  color = AgXOutsetMatrix * color;
  color = pow( max( vec3( 0.0 ), color ), vec3( 2.2 ) );
  color = LINEAR_REC2020_TO_LINEAR_SRGB * color;
  return ltHue( light, clamp( color, 0.0, 1.0 ) );
}`;

/**
 * The way back through that curve, for what is a finished picture already (`LT_FINISHED`: a photo out of the window). While
 * the view moves it is drawn as it is; the still view puts the curve over everything, and then this gives the light that
 * comes out of the curve as the picture was: exact to a step or two of 255. A thin colour over something (the mark under a
 * chosen piece) counts for much more as light than as paint: its opacity squared looks the same.
 */
const BACK = /* glsl */ `
#ifdef LT_FINISHED
uniform vec4 ltBack;
vec3 ltBend( vec3 x ) {
  vec3 x2 = x * x, x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
vec3 ltToLight( vec3 c ) {
  const mat3 toWide = mat3( 0.627409, 0.069125, 0.016423, 0.329260, 0.919549, 0.088048, 0.043272, 0.011321, 0.895617 );
  const mat3 outset = mat3( 0.899797, 0.111421, 0.111421, 0.087200, 0.875576, 0.087200, 0.013003, 0.013003, 0.801379 );
  const mat3 inset = mat3( 2.114514, - 0.370541, - 0.165953, - 1.027466, 1.552986, - 0.254686, - 0.087107, - 0.182332, 1.420629 );
  c = outset * pow( max( toWide * clamp( c, 0.0, 1.0 ), 0.0 ), vec3( 1.0 / 2.2 ) );
  float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  c = pow( max( l + ( c - l ) / 1.3, 0.0 ), vec3( 1.0 / 1.35 ) );
  // The curve's own bend has no way back on paper: found by halving, twelve times.
  vec3 a = vec3( 0.0 ), b = vec3( 1.0 );
  for ( int i = 0; i < 12; i ++ ) {
    vec3 m = 0.5 * ( a + b ), s = step( ltBend( m ), c );
    a = mix( a, m, s ); b = mix( m, b, s );
  }
  return inset * exp2( 0.5 * ( a + b ) * 16.499999 - 12.47393 ) / ltBack.rgb;
}
#endif
`;

/**
 * A leaf lets light through: what falls on its far side comes out on this one, yellower. Its own shadow is not asked: that is what it lets
 * through. A little less for the leaves before it. It says it is a leaf by `aoMapIntensity` (LEAF_MARK, a change of one in a hundred that
 * nobody sees) and not by a `#define`: all furniture runs on one shader (materials/library.ts `whole`), so a plant that comes in later builds none.
 */
export const LEAF_MARK = 1.01;
const LEAF = /* glsl */ `#ifdef USE_AOMAP
		if ( aoMapIntensity > 1.005 ) reflectedLight.directDiffuse += 0.5 * BRDF_Lambert( material.diffuseColor * vec3( 1.35, 1.15, 0.7 ) ) * directLight.color * saturate( - dot( geometryNormal, directLight.direction ) );
		#endif`;

/**
 * Out of a room the far houses are a touch softer than the wall across the yard, which is as sharp as the window's frame. In the still view
 * each picture sees the outside from another point of the lens, so it costs nothing; while the view moves it is not there.
 */
const LENS = /* glsl */ `
#if defined( LT_OUTSIDE ) && defined( STANDARD ) && defined( USE_ENVMAP )
if ( ltShade.x > 0.5 && ltHome.w > 0.5 ) {
	float ltTurn = ltShade.x * 2.39996323;
	gl_Position.xy += vec2( cos( ltTurn ), sin( ltTurn ) ) * sqrt( fract( ltShade.x * 0.618034 ) ) * vec2( projectionMatrix[ 0 ][ 0 ], projectionMatrix[ 1 ][ 1 ] ) * gl_Position.w * ${LENS_WIDE} * smoothstep( 35.0, 120.0, gl_Position.w );
}
#endif`;

/** What stands right before a wall takes from its light: for the walls' own paint, and for the thin shades drawn on it (`WALL_MARK`). */
export const BESIDE = /* glsl */ `#if defined( LT_LIT ) && defined( STANDARD ) && ! defined( LT_OUTSIDE )
{ float beside = 1.0 - 0.5 * ltBeside(); reflectedLight.indirectDiffuse *= beside; reflectedLight.directDiffuse *= 0.25 + 0.75 * beside; }
#endif`;
/** A shade painted on a wall (furniture/wall-dressing.ts) says that it is wall by this metalness, 2 in 255, that nobody sees: like LEAF_MARK it needs no shader of its own. */
export const WALL_MARK = 2 / 255;

/** Puts `to` in for `from`, or says which three.js text it no longer finds (a newer three.js). */
function swap(chunks: Record<string, string>, name: string, from: string, to: string) {
  const text = chunks[name];
  if (!text?.includes(from)) throw new Error(`Lumen: three.js changed its shader text "${name}"`);
  chunks[name] = text.replace(from, () => to);
}

let plainly = false;
/**
 * Without a graphics card (docs/LIVE-SUN.md): three's own shaders, but for the lamps. three writes each of the sixteen out in
 * full in every shader, which takes seconds to build; here they are one short loop, and one that is off or too far away is passed
 * over. The picture is the same. (No lamp throws a shadow there: that part would need them written out.)
 */
export function installPlain() {
  if (plainly || done) return;
  plainly = true;
  const C = THREE.ShaderChunk as unknown as Record<string, string>, text = C.lights_fragment_begin!;
  const from = text.indexOf('#pragma unroll_loop_start', text.indexOf('#if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )')), end = '#pragma unroll_loop_end';
  const to = text.indexOf(end, from) + end.length;
  if (from < 0 || !text.slice(from, to).includes('getPointLightInfo( pointLight, geometryPosition, directLight );')) throw new Error('Lumen: three.js changed its shader text "lights_fragment_begin"');
  C.lights_fragment_begin = `${text.slice(0, from)}for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {
		if ( pointLights[ i ].color == vec3( 0.0 ) ) continue;
		pointLight = pointLights[ i ];
		getPointLightInfo( pointLight, geometryPosition, directLight );
		if ( ! directLight.visible ) continue;
		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	}${text.slice(to)}`;
}

let done = false;
/**
 * Changes three.js's shader text and gives every kind of material the light's numbers. Once; safe to call again. All that
 * is worked out for a lit surface goes with the sky's map (`LT_LIT`): without one, or marked `LT_ASIDE` (materials.ts
 * `onlyOnTour`), it has three's own shader, as quick to build and to draw as ever.
 */
export function installLight() {
  if (done) return;
  done = true;
  const C = THREE.ShaderChunk as unknown as Record<string, string>;
  C.common = `#ifdef LT_ASIDE\n#undef USE_ENVMAP\n#endif\n${C.common}`;
  C.cube_uv_reflection_fragment += BEHIND;
  C.envmap_physical_pars_fragment = PLACE + C.envmap_physical_pars_fragment;
  swap(C, 'lights_fragment_maps', 'iblIrradiance += getIBLIrradiance( geometryNormal );', SOFT);
  // In a room the glass and the metal mirror the room, not the sky.
  swap(C, 'lights_fragment_maps', 'radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );',
    `vec3 ltMirror = getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
		// Metal has only this to show: all of a sky's blue in it looks like paint.
		ltMirror = mix( ltMirror, vec3( dot( ltMirror, vec3( 0.2126, 0.7152, 0.0722 ) ) ), 0.65 * metalnessFactor );
		radiance += mix(vec3(1.0), 0.3 * (1.0 - ltHome.w) * ltSkyIn.rgb / max(ltSkyIn.g, 0.01), ltIn) * ltMirror;
		if ( ltIn > 0.5 ) radiance += ltMirrored( geometryViewDir, geometryNormal, material.roughness, metalnessFactor ) * ltUnder * ltStood( geometryViewDir, geometryNormal );`);
  C.shadowmap_pars_fragment = C.shadowmap_pars_fragment!.replace('#ifdef USE_SHADOWMAP', `#ifdef USE_SHADOWMAP\n#ifndef LT_LIT\nuniform vec4 ltShade;\n#endif\n${SPUN}`);
  swap(C, 'shadowmap_pars_fragment', '#if defined( SHADOWMAP_TYPE_PCF )', `#if defined( SHADOWMAP_TYPE_PCF )${SHADOW(smallScreen() ? 9 : 5)}`);
  // The street, the roofs and the walls outside do not work out the home's lamps for every pixel; the still view's one lamp
  // at a time still reaches them.
  for (const kind of ['POINT', 'SPOT']) {
    swap(C, 'lights_fragment_begin', `#if ( NUM_${kind}_LIGHTS > 0 ) && defined( RE_Direct )`,
      `#if ( NUM_${kind}_LIGHTS > 0 ) && defined( RE_Direct ) && ( ! defined( LT_OUTSIDE ) || ( defined( STANDARD ) && ! defined( USE_ENVMAP ) ) || NUM_${kind}_LIGHTS < 3 )`);
  }
  swap(C, 'lights_fragment_begin', 'IncidentLight directLight;', '#ifdef LT_LIT\nltPlace( vViewPosition, geometryNormal );\nvec3 ltF0 = material.specularColor; float ltF90 = material.specularF90, ltR0 = material.roughness;\n#endif\nIncidentLight directLight;');
  swap(C, 'lights_fragment_begin', 'getPointLightInfo( pointLight, geometryPosition, directLight );', `getPointLightInfo( pointLight, geometryPosition, directLight );
		#ifdef LT_LIT
		directLight.color *= ltReach( ltLampRoom[ i ].x, pointLight.position, geometryPosition ) * ltShaded( ltLampRoom[ i ].z, directLight.direction );
		${LEAF}
		#endif`);
  swap(C, 'lights_fragment_begin', 'getSpotLightInfo( spotLight, geometryPosition, directLight );', `getSpotLightInfo( spotLight, geometryPosition, directLight );
		#ifdef LT_LIT
		directLight.color *= ltLamp;
		// A window's light comes from all of it: right beside one of the points that stand for it there is no hot spot. It shines
		// as a pane does (ltPane), not as a lamp's beam.
		if ( ltLampRoom[ 0 ].y > 0.0 ) {
			vec3 ltTo = spotLight.position - geometryPosition; float ltD = dot( ltTo, ltTo ), ltC = dot( directLight.direction, spotLight.direction );
			directLight.color *= ltPane( ltC, dot( directLight.direction, viewMatrix[ 1 ].xyz ) ) / max( smoothstep( spotLight.coneCos, spotLight.penumbraCos, ltC ), 1e-3 ) * ltD / ( ltD + ltLampRoom[ 0 ].y ) * ( 1.0 - ltCeil() );
			// Glaze mirrors the whole window at once (ltMirrored), not this one point of it.
			float ltOwn = ( 1.0 - ltGlazed( material.roughness, metalnessFactor ) ) * ltFloorSheen();
			material.specularColor = ltF0 * ltOwn; material.specularF90 = ltF90 * ltOwn;
			// Wide enough for the points that stand for the window to run into one sheen.
			material.roughness = min( 1.0, ltR0 + 0.1 * ltOwn * ( 1.0 - metalnessFactor ) );
			#ifdef LT_SHEER
			// A curtain hangs a hand from the glass: lit by the whole pane, never by the nearest point of it.
			directLight.color *= ltD / ( ltD + 0.8 );
			#endif
		}
		${LEAF}
		#endif`);
  // three writes every lamp out in full in every shader of the home, which takes the graphics card half of the time it needs to build
  // one. Where none of them throws a shadow (all but the still view) they are one short loop, and a lamp that is off is passed over.
  const text = C.lights_fragment_begin!, from = text.indexOf('#pragma unroll_loop_start', text.indexOf('#if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )')), end = '#pragma unroll_loop_end';
  const to = text.indexOf(end, from) + end.length, whole = text.slice(from, to);
  const shade = /#if defined\( USE_SHADOWMAP \) && \( UNROLLED_LOOP_INDEX < NUM_POINT_LIGHT_SHADOWS \)[\s\S]*?#endif/;
  if (from < 0 || !shade.test(whole)) throw new Error('Lumen: three.js changed its shader text "lights_fragment_begin"');
  const short = whole.replace(/#pragma unroll_loop_(start|end)/g, '').replace(shade, '').replace('pointLight = pointLights[ i ];', 'pointLight = pointLights[ i ];\n\t\tif ( pointLight.color == vec3( 0.0 ) ) continue;');
  C.lights_fragment_begin = `${text.slice(0, from)}#if NUM_POINT_LIGHT_SHADOWS > 0\n${whole}\n#else\n${short}\n#endif${text.slice(to)}`;
  // In the still view the sun stands in for a piece of the sky: in the open home that is as strong as the top lets it in;
  // standing in a room it is a piece of the room's own light, which only the furniture and you keep off. Even light has no
  // highlights: a floor would show one dot for every direction.
  swap(C, 'lights_fragment_begin', 'getDirectionalLightInfo( directionalLight, directLight );', `getDirectionalLightInfo( directionalLight, directLight );
		#if defined( LT_LIT ) && UNROLLED_LOOP_INDEX == 0
		#ifdef LT_OUTSIDE
		// (The shadows in three's map are those of the sun in the room; what is outside has its own: house/sun-map.ts, street/light.ts.)
		if ( ltOwnSun() ) { directLight.direction = ltSunWay( directLight.direction ); directLight.visible = false; }
		#endif
		vec3 ltShine = reflectedLight.directSpecular;
		material.specularColor = ltF0; material.specularF90 = ltF90; material.roughness = ltR0;
		// A floor in the sun is wood in the sun, not a mirror of it.
		if ( ltIn > 0.5 && ltMode.y < 0.5 ) { float ltWood = ltFloorSheen() * ( ltWn.y > 0.7 && ltW.y < 0.1 ? 0.2 : 1.0 ); material.specularColor *= ltWood; material.specularF90 *= ltWood; }
		if ( ltMode.y > 0.5 ) directLight.color = mix( directLight.color, ltMode.z > 0.5
			? max( ltRoomLight(), vec3( 0.0 ) ) * ltLeft() * mix( 1.0, ltUnder, mix( 0.6, 0.85, ltHaze.w ) ) * RECIPROCAL_PI * ltMode.w : directLight.color * ltSkyIn.rgb * ( 1.0 - ltHome.w ), ltIn ) * ltFront();
		else if ( ltFar > 0.5 ) directLight.color *= ( 1.0 - 0.5 * ltAgainst() ) * ltHeldWall();
		if ( ltFar > 0.5 ) { float ltFlare = 1.0 - 0.88 * ltAgainst(); material.specularColor *= ltFlare; material.specularF90 *= ltFlare; }
		// The sun's patch in a room: never so bright that the floor or the tiles under it are gone.
		if ( ltMode.y < 0.5 && ltIn > 0.5 ) {
			// Looked down into, a pale wall in the full sun beside open floors would burn out to white: a photographer holds it back, and its corners and the sun's edge show.
			float ltPale = ( 1.0 - ltHome.w ) * ltHaze.w * ( 1.0 - abs( ltWn.y ) ) * smoothstep( 0.4, 0.75, dot( material.diffuseColor, vec3( 0.2126, 0.7152, 0.0722 ) ) );
			directLight.color *= mix( 1.0, ltInside.x, ltHome.w ) * ltMoonIn.rgb * ( 1.0 - 0.55 * ltPale );
			// Wood in the sun is a deeper, warmer wood: the curve alone would leave it pale.
			if ( ltWn.y > 0.7 && ltW.y < 0.1 ) directLight.color *= mix( vec3( 1.0 ), 0.9 * pow( material.diffuseColor / max( dot( material.diffuseColor, vec3( 0.2126, 0.7152, 0.0722 ) ), 0.01 ), vec3( 0.25 ) ), ltHome.w * ltHaze.w );
		}
		#endif`);
  swap(C, 'lights_fragment_begin', '#if ( NUM_RECT_AREA_LIGHTS > 0 ) && defined( RE_Direct_RectArea )', `#if defined( LT_LIT ) && ( NUM_DIR_LIGHTS > 0 )
	if ( ltMode.y > 0.5 && ltIn > 0.5 ) reflectedLight.directSpecular = ltShine;
#endif
#if ( NUM_RECT_AREA_LIGHTS > 0 ) && defined( RE_Direct_RectArea )`);
  C.lights_fragment_end += `\n#if defined( LT_LIT ) && defined( USE_METALNESSMAP )\nif ( metalnessFactor > 0.004 && metalnessFactor < 0.012 ) {\n${BESIDE}\n}\n#endif`;
  C.shadowmap_pars_vertex = `#if defined( LT_OUTSIDE ) && defined( STANDARD ) && defined( USE_ENVMAP )\nuniform vec4 ltShade; uniform vec4 ltHome;\n#endif\n${C.shadowmap_pars_vertex}`;
  C.project_vertex += LENS;
  C.fog_pars_fragment = `#ifndef LT_LIT\nuniform vec4 ltOut;\n#endif\n${C.fog_pars_fragment}`;
  swap(C, 'tonemapping_fragment', 'toneMapping( gl_FragColor.rgb )', 'toneMapping( gl_FragColor.rgb * ( ltWb.x > 0.0 ? ltWb.rgb : vec3( 1.0 ) ) )');
  C.tonemapping_fragment = AIR + C.tonemapping_fragment;
  swap(C, 'tonemapping_pars_fragment', 'vec3 CustomToneMapping( vec3 color ) { return color; }', CURVE);
  C.tonemapping_pars_fragment = `uniform vec4 ltWb;\n${C.tonemapping_pars_fragment}`;
  C.colorspace_pars_fragment += BACK;
  C.colorspace_fragment = `#ifdef LT_FINISHED\nif ( ltBack.w > 0.5 ) gl_FragColor = vec4( ltToLight( gl_FragColor.rgb ), gl_FragColor.a * gl_FragColor.a );\n#endif\n${C.colorspace_fragment}`;
  for (const lib of ['physical', 'standard', 'lambert', 'phong', 'toon', 'basic', 'matcap', 'points', 'dashed', 'sprite', 'shadow', 'normal']) {
    const l = (THREE.ShaderLib as unknown as Record<string, { uniforms: Record<string, THREE.IUniform> } | undefined>)[lib];
    if (l) Object.assign(l.uniforms, lt, maps);
  }
}
