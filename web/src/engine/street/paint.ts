/**
 * What makes a car a car (docs/STREET.md "Trees, cars and small things"): lines for the street's one material of small
 * things (crowd.ts `things`), so no car has a material, a picture or a draw of its own. All of it is worked out from
 * where a point lies on the car (`vCar`, metres, the model's own axes, front to +z): the joints of its doors, chrome,
 * lamps, plates and wheels, the seats behind its glass, and what paint and glass mirror: sky, roofs, the houses' windows, road.
 */

/** `body.w` of a car: how its tail is cut (below), under nought when it drives. Nothing else has a number in this range. */
export const carMark = (tail: number, drives: boolean): number => (drives ? -1 : 1) * (0.28 + 0.4 * tail);

/** In the vertex shader: is it a car, and its other shapes. A tail above nought makes a boot behind a shorter roof, below it a steep back. */
export const CAR_SHAPE = /* glsl */ `
  else if (abs(body.w) > 0.05 && abs(body.w) < 0.5 && abs(look.z - 8.0) > 0.5) {
    float tail = (abs(body.w) - 0.28) / 0.4, up = transformed.y, rear = smoothstep(-0.55, -1.6, transformed.z);
    transformed.z += tail * rear * (tail > 0.0 ? smoothstep(0.985, 1.05, up) : clamp((up - 0.95) / 0.4, 0.0, 1.0));
    transformed.y += max(0.0, tail) * -0.1 * rear * smoothstep(1.2, 1.4, up);
    transformed.z *= body.x; transformed.y += body.z + max(0.0, up - 0.93) * body.y;
  }`;
export const CAR_VERTEX_HEAD = 'varying vec4 vCar; varying vec3 vCarEye;';
export const CAR_VERTEX = /* glsl */ `
  vCar = vec4(position, abs(body.w) > 0.05 && abs(body.w) < 0.5 ? body.w : 0.0);
  #ifdef USE_INSTANCING
  { mat4 m = modelMatrix * instanceMatrix; vCarEye = (cameraPosition - (m * vec4(transformed, 1.0)).xyz) * mat3(m); }
  #else
  vCarEye = vec3(0.0, 1.0, 0.0);
  #endif`;

export const CAR_FRAGMENT_HEAD = /* glsl */ `varying vec4 vCar; varying vec3 vCarEye; float stCoat; float stGlassy; float stThrough;
// A thin line: as dark as it is wide where a point of the picture covers more than the line.
float stSeam(float d, float w, float px) { return clamp((w + px * 0.5 - abs(d)) / px, 0.0, 1.0) * min(1.0, 2.2 * w / px); }
// Does the way from p along d meet a box? How far off, or a big number.
float stBox(vec3 p, vec3 d, vec3 c, vec3 h) { vec3 k = 1.0 / d, a = (c - p) * k, b = abs(k) * h, n = a - b, f = a + b; float i = max(n.x, max(n.y, n.z)), o = min(f.x, min(f.y, f.z)); return i < o && o > 0.0 ? max(i, 0.0) : 1e3; }
// Through a window: seats and the wheel in the half dark, and what comes in by the windows on the other side.
vec3 stCabin(vec3 p, vec3 d) {
  d += vec3(1e-4); float t = 1e3, s;
  vec3 q = vec3(abs(p.x), p.yz);
  for (int i = 0; i < 2; i++) { float x = i == 0 ? 0.37 : -0.37;
    t = min(t, min(stBox(p, d, vec3(x, 0.86, 0.0), vec3(0.24, 0.24, 0.07)), stBox(p, d, vec3(x, 1.19, -0.05), vec3(0.13, 0.085, 0.05))));
    t = min(t, stBox(p, d, vec3(x, 1.12, -1.08), vec3(0.12, 0.07, 0.05))); }
  t = min(t, stBox(p, d, vec3(0.0, 0.84, -1.03), vec3(0.62, 0.22, 0.08)));
  s = stBox(p, d, vec3(0.0, 0.88, 0.78), vec3(0.7, 0.09, 0.2));
  vec3 at = p + d * min(t, s), seat = vec3(0.1, 0.097, 0.092) * (0.45 + 0.75 * smoothstep(0.75, 1.2, at.y)); 
  // Where the way leaves the cabin: by the far window it is light, by the roof, a door or the floor dark.
  float side = ((d.x > 0.0 ? 0.68 : -0.68) - p.x) / d.x, end = ((d.z > 0.0 ? 0.75 : -1.75) - p.z) / d.z, o = min(max(side, 0.0), max(end, 0.0)); float y = p.y + d.y * o;
  // A pane leans out over the door: what goes straight down behind it meets the sill, not the street.
  stThrough = smoothstep(0.12, 0.4, o) * (min(t, s) < o ? 0.0 : smoothstep(0.98, 1.04, y) * smoothstep(1.4, 1.34, y));
  return min(t, s) < o ? (t < s ? seat : vec3(0.03)) : vec3(0.014);
}
// What a coat of lacquer or a pane sees that way: road, the row of houses with its windows and the edge of its roofs, sky.
vec3 stRound(vec3 d, float open, float panes, float soft) {
  float flat_ = max(length(d.xz), 1e-3), up = d.y / flat_, way = atan(d.z, d.x) + (vStP.x + vStP.z) * 0.021, edge = sqrt(max(0.0, 1.0 / clamp(open, 0.12, 0.9) - 1.0));
  float house = floor(way * 1.9), roof = edge * (0.72 + 0.2 * stHash(vec2(house, 3.0))) + 0.06, px = 0.07 + 0.12 * up + 0.16 * soft;
  vec3 sky = mix(stHaze * 1.05, stZenith, pow(clamp(d.y, 0.0, 1.0), 0.55));
  vec2 g = vec2(fract(way * 9.6), fract(up * 5.5 / max(edge, 0.3)));
  float pane = smoothstep(0.12, 0.45, g.x) * smoothstep(0.88, 0.55, g.x) * smoothstep(0.1, 0.42, g.y) * smoothstep(0.94, 0.62, g.y) * smoothstep(0.24, 0.1, px) * panes;
  vec3 wall = stAcross * (0.8 + 0.6 * stHash(vec2(house, 9.0))) * (1.0 - 0.6 * pane);
  wall += pane * step(0.52, stHash(floor(vec2(way * 9.6, up * 5.5 / max(edge, 0.3))))) * stNight * stGlowK * (0.3 + 0.7 * stGlassy) * vec3(0.42, 0.26, 0.12);
  vec3 road = stAcross * (0.42 + 0.25 * smoothstep(-0.6, -0.1, up));
  return mix(road, mix(wall, sky, smoothstep(roof - px, roof + px, up)), smoothstep(-0.05 - px, 0.02, up));
}`;

/** The colour: after the kind has chosen its plain one (`c`, `kind`), `stMirror`, `stPane`. */
export const CAR_COLOR = /* glsl */ `
    if (vCar.w != 0.0) {
      vec3 q = vCar.xyz; float ax = abs(q.x), drives = step(vCar.w, 0.0), px = max(length(fwidth(q)) * 0.8, 1e-4), line = 0.0, flank = smoothstep(0.56, 0.64, ax);
      float own = fract(dot(vPaint, vec3(53.7, 17.3, 91.1)));
      // An arm's length away a joint is a fine shadow; from further off it keeps the width that still shows as a line.
      float close_ = 1.0 - smoothstep(0.002, 0.008, px), joint = mix(0.0055, 0.0028, close_);
      if (kind == 1.0) {
        stCoat = 1.0; stMirror = 1.0;
        float low = smoothstep(0.985, 0.32, q.y), rearDoor = mix(-0.93, -1.335, smoothstep(0.5, 0.98, q.y)), doors = step(0.315, q.y) * step(q.y, 0.985) * flank;
        line = doors * max(stSeam(q.z - 0.842, joint, px), max(stSeam(q.z + 0.265, joint, px), stSeam(q.z - rearDoor, joint, px)));
        line = max(line, flank * step(rearDoor, q.z) * step(q.z, 0.842) * stSeam(q.y - 0.32, joint * 1.1, px));
        line = max(line, step(0.72, q.y) * step(0.96, q.z) * step(q.z, 2.03) * stSeam(ax - mix(0.756, 0.6, smoothstep(1.2, 2.0, q.z)), joint, px));
        line = max(line, step(1.9, q.z) * step(ax, 0.6) * stSeam(q.y - 0.75, joint * 1.1, px));
        line = max(line, step(q.z, -1.62) * step(0.52, q.y) * step(q.y, 0.985) * stSeam(ax - mix(0.6, 0.69, (q.y - 0.52) / 0.46), joint, px));
        line = max(line, step(q.z, -1.9) * step(ax, 0.6) * stSeam(q.y - 0.522, joint, px));
        // Handles, and the small door over the tank.
        float grip = flank * smoothstep(0.012 + px, 0.012, abs(q.y - 0.845)) * smoothstep(0.085 + px, 0.085, min(abs(q.z + 0.13), abs(q.z + 1.13)));
        c *= 0.86; c = mix(c, c * 0.35, grip * smoothstep(0.835, 0.85, q.y)); c = mix(c, vec3(0.5), grip * 0.5 * smoothstep(0.85, 0.84, q.y));
        // Less light finds the lower part of a door, and dust from the road does.
        c = mix(c, mix(c, vec3(0.11, 0.1, 0.09), 0.25), smoothstep(0.55, 0.28, q.y)) * mix(1.0, 0.6, smoothstep(0.62, 0.24, q.y));
        c *= 1.0 - mix(0.93, 0.62, close_) * line; stCoat *= 1.0 - mix(0.9, 0.5, close_) * line;
      } else if (kind == 2.0) {
        stCoat = 0.0; stGlassy = 1.0; stMirror = 1.0; vec3 way = -normalize(vCarEye);
        c = stCabin(q, way);
        // The black rim a glued pane has, and the frame between its doors.
      } else if (kind == 3.0) {
        float up = (q.y - 0.868) / 0.05, bar = smoothstep(0.16 + px * 12.0, 0.1, abs(up)); stCoat = 0.7; stMirror = 1.0;
        c = mix(vec3(0.17, 0.006, 0.008), vec3(0.62, 0.03, 0.022), bar); c = mix(c, vec3(0.42, 0.4, 0.38), smoothstep(-0.35, -0.5, up) * smoothstep(0.62, 0.6, ax) * 0.8);
        stGlow = vec3(1.0, 0.035, 0.02) * drives * stGlowK * (0.35 + 2.6 * bar) * (0.12 + 0.88 * stNight);
      } else if (kind == 4.0) {
        float a = min(length(vec2(ax - 0.6, q.y - 0.712)), length(vec2(ax - 0.725, q.y - 0.728))), eye = smoothstep(0.034 + px, 0.034, a), brow = smoothstep(0.7, 0.69, q.y);
        stCoat = 0.9; stMirror = 1.0; c = mix(vec3(0.05), vec3(0.62, 0.64, 0.66), max(eye, brow * 0.9)); c *= 1.0 - 0.7 * smoothstep(0.034, 0.036, a) * smoothstep(0.048 + px, 0.044, a);
        stGlow = vec3(1.0, 0.93, 0.8) * drives * stGlowK * (brow * 0.7 + stNight * (7.0 * eye + 1.2));
      } else if (kind == 8.0) {
        // From some way off a wheel is painted: five pairs of spokes, a bright lip, black tyre; close by the model has its own.
        vec2 w = vec2(abs(q.z) - 1.33, q.y - 0.33); float r = length(w), far_ = smoothstep(0.007, 0.011, px) * smoothstep(0.8, 0.82, ax), turn = atan(w.y, w.x) * 0.7957747, arm = abs(abs(fract(turn) - 0.5) - 0.2) * r * 1.2566;
        float spoke = smoothstep(0.02 + px, 0.014, arm), lip = smoothstep(0.2 - px, 0.206, r), hub = smoothstep(0.055 + px, 0.05, r), rim = max(max(spoke, lip), hub) * smoothstep(0.228 + px, 0.224, r);
        vec3 alloy = own < 0.3 ? vec3(0.09, 0.092, 0.098) : vec3(0.5, 0.51, 0.53);
        c = mix(c, mix(vec3(0.011) * (1.0 + 0.8 * step(0.24, r)), alloy, rim), far_); stCoat = 0.35 * rim * far_; stMirror = 1.0;
      } else {
        float bright = max(c.r, max(c.g, c.b)); stMirror = 1.0; stCoat = 0.25;
        // A plate: a rim, a blue end and grey marks nobody can read.
        if (bright > 0.12 && ax < 0.27) { float y = q.z > 0.0 ? (q.y - 0.415) / 0.055 : (q.y - 0.695) / 0.055, x = q.x / 0.26 * sign(q.z), n = floor(x * 7.0 + 20.0);
          float mark = smoothstep(0.62, 0.5, abs(y)) * smoothstep(0.42, 0.3, abs(fract(x * 7.0) - 0.5)) * step(abs(x - 0.06), 0.78) * step(0.5, abs(n - 20.0));
          c = vec3(0.62, 0.62, 0.59) * (1.0 - 0.62 * mark * smoothstep(0.06, 0.02, px)); c = mix(c, vec3(0.03, 0.08, 0.3), step(0.86, x)); c *= 0.35 + 0.65 * smoothstep(1.0, 0.9, max(abs(y), abs(x))); }
        // A chrome line round the side windows; some cars have it in black.
        else if (own > 0.35 && ax > 0.66 && q.y > 0.975 && q.y < 1.02 && q.z < 0.8) { c = vec3(0.6, 0.62, 0.64); stCoat = 1.0; }
        // Bars across the grille.
        else if (q.z > 1.9 && ax < 0.6 && q.y > 0.3) { float bar = smoothstep(0.3, 0.1, abs(fract(q.y * 26.0) - 0.5)); c = mix(vec3(0.008), vec3(0.09), bar * smoothstep(0.03, 0.012, px)); }
      }
    }`;

/** After the light is added up: lacquer and glass mirror the street in place of three's own light from all round. */
export const CAR_LAST = /* glsl */ `
  if (vCar.w != 0.0) {
    // Close by, the houses' windows in a curved pane or panel are squares and blotches: there only their roofs and the sky are mirrored.
    float near_ = 1.0 - smoothstep(0.003, 0.014, length(fwidth(vCar.xyz)));
    vec3 to = inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix), up_ = inverseTransformDirection(geometryNormal, viewMatrix), in_ = stRound(to, stOpen, (1.0 - stCoat * smoothstep(0.35, 0.7, up_.y)) * (1.0 - near_), near_); // on a roof or a bonnet the windows of a house would be blotches
    float graze = pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 5.0), k = stGlassy * (0.085 + 0.9 * graze) + stCoat * (0.095 + 0.62 * graze);
    k *= 1.0 - 0.85 * stSnow * smoothstep(0.55, 0.85, vStN.y);
    // A pane is cool: it takes the houses' brown out of what it mirrors.
    vec3 cool = mix(vec3(dot(in_, vec3(0.2126, 0.7152, 0.0722))) * vec3(0.93, 1.0, 1.09), in_, 0.45);
    reflectedLight.indirectSpecular = mix(in_, cool, max(stGlassy, 0.7 * stCoat)) * k;
    // Little light gets into the cabin; by the far windows one sees the street again.
    reflectedLight.directDiffuse *= 1.0 - 0.72 * stGlassy; reflectedLight.indirectDiffuse = reflectedLight.indirectDiffuse * (1.0 - 0.45 * stGlassy) + stGlassy * stThrough * dot(stAcross, vec3(0.2126, 0.7152, 0.0722)) * vec3(0.17, 0.19, 0.205);
    // The sun is one hard spot in glass, not a tan veil over the whole pane.
    reflectedLight.directSpecular *= 1.0 - 0.94 * stGlassy - 0.4 * stCoat;
    // The street lamps stand in the lacquer as small soft lights.
    vec3 lamp = normalize(vec3(stTo.x, 0.3 + 0.8 * stFlat, -stTo.y) + 1e-4); float sees = max(dot(to, lamp), 0.0);
    reflectedLight.indirectSpecular += stLamp * min(1.0, stFlat + length(stTo)) * (0.3 * (stCoat + stGlassy) * pow(sees, 90.0) + 0.015 * stCoat * pow(sees, 12.0));
    // And the town's pale night sky lies on every roof and bonnet: a black car has a shape too.
    reflectedLight.indirectSpecular += stNight * stGlowK * stCoat * vec3(0.03, 0.033, 0.039) * (0.25 + 0.75 * smoothstep(-0.1, 0.9, to.y));
  }`;
