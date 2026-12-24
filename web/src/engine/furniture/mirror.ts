/**
 * What a mirror shows (docs/MATERIALS.md "Mirrors"). While you walk and stand before one, engine/mirrors.ts draws the real room
 * and you in it. Everywhere else, and without a graphics card, it is the room in front of it as plain boxes (its walls, tiles,
 * doorways, windows and furniture), looked at the way a real reflection goes: a small picture the processor works out when
 * your eye has moved.
 */
import * as THREE from 'three';
import { whole } from '../materials/library';
import { TRIM, WALL_COLOR } from '../materials/palette';
import { dressing } from '../materials/shapes';
import { drawsPlain } from '../light/no-card';

/** A box in front of the mirror, m: x to the right as the glass faces (+z), y up from its middle, z away from it. */
export type Seen = { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number; colour: string };
export type Scene = {
  /** The room round the mirror's middle: its side walls, floor, ceiling and the wall across. */
  x0: number; x1: number; floor: number; top: number; deep: number;
  wall: string; ground: string; tiled: boolean;
  things: Seen[];
};

/** A room of ordinary size, for a mirror whose room is not known. */
export const SOME_ROOM: Scene = {
  x0: -1.7, x1: 1.6, floor: -1.4, top: 1.1, deep: 2.6, wall: WALL_COLOR.inside, ground: '#8f7257', tiled: false,
  things: [{ x0: 0.2, x1: 1.1, y0: -1.4, y1: 0.7, z0: 2.58, z1: 2.6, colour: TRIM.white }, { x0: -1.1, x1: -0.5, y0: -0.2, y1: 0.6, z0: 2.57, z1: 2.6, colour: '#8a9a94' }],
};

/** Dots of the picture. It is worked out anew when your eye has moved, so it is small: a thousandth of a second or two. */
const W = 112, H = 128;
/** From further away than this nobody can tell: the home seen from outside keeps the last picture. */
const NEAR = 5;

/** Bytes of a colour as eyes see it, shaded by the sums below. */
const bytes = (c: string): [number, number, number] => { const n = parseInt(c.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };

/** Draws what an eye at (ex, ey, ez) in front of a `w` by `h` m glass sees in it: one look into the room for every dot. */
function painter(s: Scene, w: number, h: number, px: Uint8Array) {
  const wall = bytes(s.wall), ground = bytes(s.ground), above = bytes('#eeebe5'), n = s.things.length;
  const box = new Float64Array(n * 6), ink = s.things.map((t, i) => { box.set([t.x0, t.x1, t.y0, t.y1, t.z0, t.z1], i * 6); return bytes(t.colour); });
  const FACE = [0.88, 1.04, 0.96] as const;
  /** Corners are a little darker, as in any room. */
  const dim = (v: number) => (v > 0.5 ? 1 : 1 - 0.18 * Math.exp(-Math.max(0, v) / 0.14));
  /** How much of a joint between tiles a dot `dot` m wide covers. */
  const joint = (v: number, dot: number) => { const off = Math.abs(v / 0.15 - Math.round(v / 0.15)) * 0.15, half = Math.max(dot, 0.003); return off < half ? (1 - off / half) * Math.min(1, 0.006 / half) : 0; };
  return (ex: number, ey: number, ez: number) => {
    for (let j = 0, k = 0; j < H; j++) for (let i = 0; i < W; i++, k += 4) {
      // From where the eye's own reflection stands, behind the glass, through this dot and on into the room.
      const gx = ((i + 0.5) / W - 0.5) * w, gy = ((j + 0.5) / H - 0.5) * h, dx = gx - ex, dy = gy - ey, dz = ez;
      let t = s.deep / dz, face = 0;
      const tx = dx > 0 ? (s.x1 - gx) / dx : dx < 0 ? (s.x0 - gx) / dx : Infinity, ty = dy > 0 ? (s.top - gy) / dy : dy < 0 ? (s.floor - gy) / dy : Infinity;
      if (tx < t) { t = tx; face = 1; }
      if (ty < t) { t = ty; face = dy > 0 ? 3 : 2; }
      let hit = -1, side = 0;
      for (let b = 0; b < n; b++) {
        let from = 0, to = t + 1e-3, at = 0;
        for (let q = 0; q < 3 && from <= to; q++) {
          const d = q === 0 ? dx : q === 1 ? dy : dz, o = q === 0 ? gx : q === 1 ? gy : 0, lo = box[b * 6 + q * 2]!, hi = box[b * 6 + q * 2 + 1]!;
          if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) to = -1; continue; }
          const u = (lo - o) / d, v = (hi - o) / d;
          if (Math.min(u, v) > from) { from = Math.min(u, v); at = q; }
          to = Math.min(to, Math.max(u, v));
        }
        if (from > 0 && from <= to) { t = from; hit = b; side = at; }
      }
      let c = wall, l = 1;
      if (hit >= 0) { c = ink[hit]!; l = FACE[side]!; }
      else {
        const x = gx + dx * t, y = gy + dy * t, z = dz * t;
        if (face > 1) { c = face === 2 ? ground : above; l = dim(s.deep - z) * dim(x - s.x0) * dim(s.x1 - x); }
        else {
          l = (face ? 0.94 * dim(s.deep - z) : dim(x - s.x0) * dim(s.x1 - x)) * dim(y - s.floor) * dim(s.top - y);
          if (s.tiled) { const dot = (w / W) * (1 + t) * 0.6; l *= 1 - 0.22 * Math.max(joint(face ? z : x, dot), joint(y - s.floor, dot)); }
        }
      }
      px[k] = Math.min(255, c[0] * l); px[k + 1] = Math.min(255, c[1] * l); px[k + 2] = Math.min(255, c[2] * l); px[k + 3] = 255;
    }
  };
}

/** A mirror's glass, for engine/mirrors.ts: how large, the room it hangs in, and what its shader is told. */
export type Glass = {
  w: number; h: number; room: Scene;
  /** 1 while the real reflection stands in it; that picture; where on it each corner of the glass lies. */
  uniforms: { mrOn: { value: number }; mrMap: { value: THREE.Texture | null }; mrAt: { value: THREE.Matrix4 }; /** That picture is plain light (the still view's), not a finished one. */ mrLight: { value: number } };
  /** A TV that is off: only a faint reflection, so never the street behind the windows, and none on a phone. */
  faint?: boolean;
};
/** Every glass there is, until its shape is thrown away. */
export const glasses = new Map<THREE.Mesh, Glass>();

/** Silver behind glass gives nearly all of the light back, and no colour of its own. */
const SILVER = 0.95;
/** The reflection goes in last of all: it is a finished picture (the moving view) or plain light (the still view), like all round it. */
function reflects(m: THREE.MeshStandardMaterial, u: Glass['uniforms']) {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('void main() {', 'uniform mat4 mrAt;\nvarying vec4 vMr;\nvoid main() {\n\tvMr = mrAt * vec4(position, 1.0);');
    s.fragmentShader = s.fragmentShader.replace('void main() {', 'uniform float mrOn;\nuniform sampler2D mrMap;\nvarying vec4 vMr;\nvoid main() {')
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>\n\tif (mrOn > 0.5) gl_FragColor.rgb = ${SILVER} * texture2DProj(mrMap, vMr).rgb;`);
  };
  m.customProgramCacheKey = () => 'mirror';
}

/** A mirror's glass, `w` by `h` m, facing +z, its middle at (0, 0, 0). Its picture follows your eye as a reflection does. */
export function mirrorMesh(w: number, h: number, scene: Scene = SOME_ROOM): THREE.Mesh {
  const W0 = Math.max(w, 0.004), H0 = Math.max(h, 0.004), px = new Uint8Array(W * H * 4), draw = painter(scene, W0, H0, px);
  const map = new THREE.DataTexture(px, W, H);
  map.colorSpace = THREE.SRGBColorSpace;
  map.magFilter = map.minFilter = THREE.LinearFilter;
  const g = new THREE.PlaneGeometry(W0, H0), o = new THREE.Mesh(g, whole(new THREE.MeshStandardMaterial({ color: '#f4f7f6', roughness: 0.5, metalness: 0, map })));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(12).fill(1), 3));
  const uniforms: Glass['uniforms'] = { mrOn: { value: 0 }, mrMap: { value: null }, mrAt: { value: new THREE.Matrix4() }, mrLight: { value: 0 } };
  if (!drawsPlain()) {
    reflects(o.material as THREE.MeshStandardMaterial, uniforms);
    glasses.set(o, { w: W0, h: H0, room: scene, uniforms });
  }
  g.addEventListener('dispose', () => { map.dispose(); glasses.delete(o); });
  const eye = new THREE.Vector3(), was = new THREE.Vector3(0.2, 0.1, 1.2);
  const look = () => { draw(was.x, was.y, was.z); map.needsUpdate = true; };
  look();
  o.onBeforeRender = (_r, _s, camera) => {
    if (uniforms.mrOn.value) return;
    o.worldToLocal(eye.setFromMatrixPosition(camera.matrixWorld));
    if (eye.z < 0.05 || eye.lengthSq() > NEAR * NEAR || eye.distanceToSquared(was) < 1e-5) return;
    was.copy(eye);
    look();
  };
  o.receiveShadow = true;
  return dressing(o);
}

/** Where a TV hangs is not known: a large room before it. */
const BEFORE_TV: Scene = { ...SOME_ROOM, x0: -4, x1: 4, deep: 7, things: [] };
/** What dark glass gives back of what is straight before it (seen from the side it is more). */
const GLASS_BACK = 0.06;
/**
 * The front of a TV or a computer screen that is off: black glass, `w` by `h` m, facing +z, its middle at (0, 0, 0). `real` (the room before it, if
 * that is known): while you walk engine/mirrors.ts draws the room itself in it, faintly; else it shows the room's walls and windows as any glaze does
 * (light/shaders.ts `ltMirrored`). No lamp is ever a hot dot in it: a lamp is there as large as it is, or not at all.
 */
export function screenGlass(w: number, h: number, real: false | readonly [x0: number, x1: number, deep: number] | null): THREE.Mesh {
  const g = new THREE.PlaneGeometry(w, h), m = whole(new THREE.MeshStandardMaterial({ color: '#07080a', roughness: 0.1, metalness: 0 })), o = new THREE.Mesh(g, m);
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(12).fill(1), 3));
  const u: Glass['uniforms'] = { mrOn: { value: 0 }, mrMap: { value: null }, mrAt: { value: new THREE.Matrix4() }, mrLight: { value: 0 } };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('void main() {', 'uniform mat4 mrAt;\nvarying vec4 vMr;\nvoid main() {\n\tvMr = mrAt * vec4(position, 1.0);');
    s.fragmentShader = s.fragmentShader.replace('void main() {', 'uniform float mrOn;\nuniform float mrLight;\nuniform sampler2D mrMap;\nvarying vec4 vMr;\nvoid main() {')
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n\tmaterial.specularColor = vec3( ${GLASS_BACK} );`)
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n\treflectedLight.directSpecular = vec3( 0.0 );\n\tif ( mrOn > 0.5 ) reflectedLight.indirectSpecular = vec3( 0.0 );')
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
	if ( mrOn > 0.5 ) {
		float mrBack = 0.42 * ${GLASS_BACK} + ${1 - GLASS_BACK} * pow( 1.0 - clamp( dot( normalize( vNormal ), normalize( vViewPosition ) ), 0.0, 1.0 ), 5.0 );
		#ifdef USE_MAP
		// Toward its edges it goes into the black of its frame.
		vec2 mrEdge = smoothstep( vec2( 0.0 ), vec2( 0.2, 0.3 ), min( vMapUv, 1.0 - vMapUv ) );
		mrBack *= 0.12 + 0.88 * mrEdge.x * mrEdge.y;
		#endif
		// Soft, evenly all round: a screen is dull beside a mirror.
		vec2 mrUv = vMr.xy / vMr.w, mrDot = 7.0 / vec2( textureSize( mrMap, 0 ) );
		vec3 mrSeen = vec3( 0.0 );
		for ( int i = 0; i < 16; i ++ ) mrSeen += texture2D( mrMap, mrUv + mrDot * sqrt( ( float( i ) + 0.5 ) / 16.0 ) * vec2( cos( float( i ) * 2.39996323 ), sin( float( i ) * 2.39996323 ) ) ).rgb / 16.0;
		gl_FragColor.rgb = mrLight > 0.5 ? gl_FragColor.rgb + mrBack * mrSeen : pow( pow( gl_FragColor.rgb, vec3( 2.2 ) ) + mrBack * pow( mrSeen, vec3( 2.2 ) ), vec3( 1.0 / 2.2 ) );
	}`);
  };
  m.customProgramCacheKey = () => 'screen-glass';
  if (real !== false) {
    glasses.set(o, { w, h, room: real ? { ...BEFORE_TV, x0: real[0], x1: real[1], deep: real[2] } : BEFORE_TV, uniforms: u, faint: true });
    g.addEventListener('dispose', () => glasses.delete(o));
  }
  o.receiveShadow = true;
  return dressing(o);
}
