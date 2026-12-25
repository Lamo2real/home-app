/**
 * The person you walk with (docs/WALK.md "The figure"): a character from a file, moved by the same walking maths as the
 * figure built from code (lib/gait.ts), on his own legs. So his feet stay where they land at every speed, and at rest
 * nothing moves. He is a CC0 model; public/assets/person/CREDITS.txt says who made what of him.
 *
 * lib/gait.ts gives angles from standing straight with everything hanging down. He is measured once in that pose: each
 * bone's turn in it is what those angles are put on.
 */
import * as THREE from 'three';
import { AT_REST, hipsAtEase, moveOn, tipOf, type BodyPose, type Legs } from '../lib/gait';
import { STANDING, type Avatar, type AvatarPose, type Sole } from './avatar';
import { readPerson, type PersonFile } from './person-file';
import { reachTo, type Arm } from './person-reach';
import { smallScreen } from './light/pace';
import { lt } from './light/shared';
import { coarse } from './lod';

type V = THREE.Vector3;
type Turn = THREE.Quaternion;

/** His legs, measured on his skin, m. */
export const PERSON_LEGS: Legs = { thigh: 0.383, shin: 0.411, ankle: 0.099, heel: -0.066, ball: 0.141, toe: 0.219, hip: 0.085, joint: 0.0145, loose: 0 };
/** From his wrist to where his fingers touch, m. */
const HAND = 0.15;
/** His head and neck are held a little further back than the file has them, radians. */
const NECK_BACK = (7 * Math.PI) / 180;
/**
 * The light of his own: this share of each colour. His back is to the lamps you walk towards, and at night they may all
 * be off: you never lose yourself. Dark cloth and hair need more of it to be seen at all.
 */
const OWN_LIGHT: Record<string, number> = { jeans: 0.12, hair: 0.24, fade: 0.24 };
const OWN = 0.07;
/** In the home's light everything keeps the same small share of its colour (light/home-light.ts `own`); these this many times that. */
const OWN_MORE: Record<string, number> = { jeans: 1.6, hair: 8, fade: 8 };
/**
 * The room's light on him (docs/WALK.md "The figure"): all the light that falls on a point is weighed by where it is on his body.
 * A room's light comes from a side (`ltRoomFrom`: its windows by day, its lamps in the evening), and he stands in his own way: what
 * faces it gets more of it, the far side and the folds that lean from it much less. `pit`: what his own arms, hem and legs keep off
 * (`pits`). Cloth has no sheen: looked along it is as dark as it is, no pale line runs round him.
 */
const SIDES = { far: 0.36, near: 1.62 } as const;
/**
 * And from above more than from below: ceiling and sky are light, the floor is not. So his shoulders and the top of each fold are light, and
 * what hangs over is dark, also on the side of him that faces away from the windows.
 */
const ABOVE = { under: 0.5, over: 1.42 } as const;
/** But his forearms and hands never get less of it than this: with a hand at his hip they lean over in his own shade, and were black. */
const ARM_LEAST = 0.46;
/** The nap of wool and cotton stands off the cloth and catches a little light where you look along it: this much of its own colour, never a line. */
const NAP: Record<string, number> = { sweater: 0.34, rib: 0.3, jeans: 0.2 };
/**
 * Light goes into skin and comes out beside where it fell: it runs this much further round him than round cloth, and what comes out in the half-shade is redder.
 * `shade`: how much less than the other colours red is lost in his own shade. All of it small: light comes from every side in a room, and with twice as much he was sunburnt.
 */
const SKIN = { round: 0.18, out: [1, 0.76, 0.66], shade: 0.05 } as const;
/** How much deeper than in the file: the folds' slopes, and the contrast of the knit about its own middle grey. */
const DEEPER = { folds: 1.7, jeans: 0.95, knit: 2.05, knitSmall: 2 } as const;
/** How much of a mirror each thing is, looked along. (His hair hardly: it is dull and dark.) */
const SHEEN: Record<string, number> = { sweater: 0.15, rib: 0.15, jeans: 0.2, hair: 0.1, fade: 0.2, skin: 0.6 };
/** The knit is this much larger than in the file, and the sweater this much darker: you see its stitches from where the camera is. */
const KNIT = { larger: 1.5, largerSmall: 2.1, darker: 0.9 } as const;
/**
 * The folds of his sweater are a relief in the file's occlusion picture: red is how deep a point lies, green
 * and blue how the cloth leans there, height by width, right and down the picture. So light draws the folds, from whichever side it comes.
 */
const FOLDS = `#include <normal_fragment_maps>
  #ifdef USE_AOMAP
    vec2 leans = folds * ( texture2D( aoMap, vAoMapUv ).gb * 255.0 - 128.0 ) / 127.0;
    leans /= sqrt( 1.0 + 4.0 * dot( leans, leans ) ); // no fold so steep that it is a bright line
    mat3 cloth = getTangentFrame( - vViewPosition, nonPerturbedNormal, vAoMapUv );
    normal = normalize( normal - cloth[ 0 ] * leans.x - cloth[ 1 ] * leans.y );
  #endif`;
/** After three's own light on a point: for his skin, what of it comes round. */
const ROUND = `#include <lights_physical_pars_fragment>
void personDirect( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  if ( uneven > 0.5 ) {
    float faces = dot( geometryNormal, directLight.direction );
    reflectedLight.directDiffuse += max( 0.0, ( faces + ${SKIN.round} ) / ${1 + SKIN.round} - saturate( faces ) ) * vec3( ${SKIN.out.map((v) => v.toFixed(2)).join()} ) * directLight.color * BRDF_Lambert( material.diffuseColor );
  }
}
#undef RE_Direct
#define RE_Direct personDirect`;
/**
 * Which points of his hair are there. While the view moves: a hard cut. In the still view chance decides, anew for each of its pictures: their
 * average is hair as fine as it is drawn, soft at its edge, and nothing has to be sorted.
 */
const HAIRS = `#ifdef USE_ALPHATEST
    if ( still_.x > 0.5 && ends > 0.5 ) {
      if ( smoothstep( 0.02, 0.66, diffuseColor.a ) <= fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) + 0.61803399 * still_.x + 5.0 * vMapUv.x ) ) discard;
    } else if ( diffuseColor.a < alphaTest ) discard;
  #endif`;
const LIGHT = `#include <aomap_fragment>
  float open_ = mix( vPit.x, 1.0, ends ), kept = open_ * mix( 1.0, open_, 0.55 );
  #ifdef USE_AOMAP
    kept *= mix( 0.5, 1.0, texture2D( aoMap, vAoMapUv ).r );
  #endif
  #ifdef LT_LIT
    if ( ltIn > 0.5 && ltSpace.x >= 0.0 ) {
      vec4 one = ltRoomFrom[ int( ltSpace.x ) ], two = ltSpace.z > 0.004 ? ltRoomFrom[ int( ltSpace.y ) ] : one;
      vec3 to = mix( normalize( one.xyz - ltW + 1e-4 ) * step( 1e-4, one.w ), normalize( two.xyz - ltW + 1e-4 ) * step( 1e-4, two.w ), ltSpace.z );
      kept *= mix( 1.0, mix( ${SIDES.far}, ${SIDES.near}, smoothstep( -0.6, 0.9, dot( ltWn, to ) ) ), min( 1.0, length( to ) ) );
    }
  #endif
  #ifdef LT_LIT
    kept *= mix( ${ABOVE.under}, ${ABOVE.over}, smoothstep( -0.9, 0.9, ltWn.y ) );
  #endif
  kept *= 1.0 + nap * pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 2.5 );
  kept = max( kept, vPit.y * ${ARM_LEAST} );
  kept = min( kept, 1.5 ); // all of it together: no fold is a bright line
  vec3 left_ = vec3( kept );
  if ( uneven > 0.5 && kept < 1.0 ) left_.r = pow( max( kept, 1e-3 ), ${1 - SKIN.shade} );
  reflectedLight.indirectDiffuse *= left_;
  reflectedLight.directDiffuse *= left_;
  // (The skin under his hair is painted as dark as the hair, and shines as little: between the locks on his crown it was white specks.)
  float shines = sheen_ * kept * ( uneven > 0.5 ? smoothstep( 0.02, 0.14, diffuseColor.r ) : 1.0 );
  reflectedLight.indirectSpecular *= shines;
  reflectedLight.directSpecular *= shines;`;
const inTheRoom = (m: THREE.MeshStandardMaterial) => {
  const cloth = m.name === 'sweater' || m.name === 'rib';
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { folds: { value: cloth ? DEEPER.folds : DEEPER.jeans }, knit: { value: cloth ? (smallScreen() ? DEEPER.knitSmall : DEEPER.knit) : 1 }, sheen_: { value: SHEEN[m.name] ?? 1 }, ends: { value: m.name === 'hair' ? 1 : 0 }, uneven: { value: m.name === 'skin' ? 1 : 0 }, nap: { value: NAP[m.name] ?? 0 }, still_: lt.ltShade });
    s.vertexShader = `attribute vec2 pit;\nvarying vec2 vPit;\n${s.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vPit = pit;');
    s.fragmentShader = `uniform float folds;\nuniform float knit;\nuniform float sheen_;\nuniform float nap;\nuniform float ends;\nuniform float uneven;\nuniform vec4 still_;\nvarying vec2 vPit;\n${s.fragmentShader}`.replace('#include <normal_fragment_maps>', FOLDS)
      .replace('#include <map_fragment>', `#ifdef USE_MAP
    vec4 sampledDiffuseColor = texture2D( map, vMapUv );
    if ( knit > 1.0 ) { float mid = max( 0.01, dot( textureLod( map, vMapUv, 7.0 ).rgb, vec3( 0.333 ) ) ); sampledDiffuseColor.rgb *= pow( max( 0.01, dot( sampledDiffuseColor.rgb, vec3( 0.333 ) ) ) / mid, knit - 1.0 ); }
    diffuseColor *= sampledDiffuseColor;
    // each hair at the edge of his hair ends at a place of its own
    if ( ends > 0.5 && vPit.x < 0.999 ) {
      float over_ = ( vPit.x - 0.1 ) / 0.9 - fract( sin( floor( vMapUv.x * 70.0 ) * 12.9898 ) * 43758.5453 );
      if ( still_.x > 0.5 ) diffuseColor.a *= smoothstep( -0.16, 0.16, over_ ) * smoothstep( 0.1, 0.2, vPit.x ); else if ( over_ < 0.0 ) discard;
    }
  #endif`)
      .replace('#include <alphatest_fragment>', HAIRS)
      .replace('#include <lights_physical_pars_fragment>', ROUND)
      // Skin shines in patches: where it is redder and darker, on ears, nose and nape, it is a little oily, the rest is dull.
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  #ifdef USE_MAP
    if ( uneven > 0.5 ) roughnessFactor = clamp( roughnessFactor + 0.1 + 2.2 * ( dot( sampledDiffuseColor.rgb, vec3( 0.333 ) ) / max( 0.02, dot( textureLod( map, vMapUv, 5.0 ).rgb, vec3( 0.333 ) ) ) - 1.0 ), 0.5, 0.95 );
  #endif`)
      // his own light too is the colour painted on his corners: a dark belt stays dark
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  #ifdef USE_COLOR\n    totalEmissiveRadiance *= min( vColor.rgb, vec3( 1.0 ) );\n  #endif\n  totalEmissiveRadiance *= mix( vPit.x, 1.0, ends );')
      .replace('#include <aomap_fragment>', LIGHT);
  };
  m.customProgramCacheKey = () => 'lumen-person';
};
/** What of his keeps light off him, as rounds along his bones [from, to, how thick, m, how far to each side]. */
const ROUNDS = [
  ['upperarm_l', 'lowerarm_l', 0.056], ['lowerarm_l', 'hand_l', 0.045], ['upperarm_r', 'lowerarm_r', 0.056], ['lowerarm_r', 'hand_r', 0.045], ['thigh_l', 'calf_l', 0.085], ['calf_l', 'foot_l', 0.06], ['thigh_r', 'calf_r', 0.085], ['calf_r', 'foot_r', 0.06],
  ['pelvis', 'spine_03', 0.125], ['neck_01', 'Head', 0.06],
] as const;
const FOREARM = /^(lowerarm|hand|index|middle|ring|pinky|thumb)_/;
/** His sleeves are thick: his arms hang this much further out than the gait has them, clear of his body, radians. */
const ARMS_OUT = 0.015;
/** How much further than in the file each finger bends at its three joints when his hands hang, radians: less at the knuckles, for loose fingers hang nearly straight down, the outer ones a little more bent, and hardly at the tips, or the hand is a claw; and how far each goes beside the middle one. */
const CURL = [['index', [-0.58, -0.3, -0.12], -0.05], ['middle', [-0.5, -0.24, -0.08], 0], ['ring', [-0.42, -0.17, -0.04], 0.05], ['pinky', [-0.34, -0.12, 0], 0.1]] as const;
/** And his thumb, so that it lies along them. */
const THUMB = 0.72;
/** The thumb lies beside the hand, not spread from it, radians. */
const THUMB_IN = 0.4;
/**
 * His neck and shoulders as the file has them are a shop window dummy's: a long thin neck out of a wide collar, on shoulders like a coat
 * hanger. So, in the file's own measure (1 is about 0.9 m; `y` up from his middle): the neck is this much thicker between the collar and
 * the hair, the cloth beside it rises by `lift` at the neck, down to nothing at the shoulders, and the collar comes in by `collar` at the sides and stands off by `nape` behind.
 */
const NECK = { thick: 0.09, from: 0.62, full: 0.67, thins: 0.74, to: 0.82, lift: 0.042, collar: 0.02, nape: 0.012, under: 0.02, near: 0.075, far: 0.19, axis: [[0.6, -0.055], [0.7, -0.03], [0.8, 0]] } as const;
/** Under the sweater his chest comes in by this much, from `high` down, in the file's own measure: it came through the cloth below the collar. */
const SLIM = { by: 0.22, low: 0.58, high: 0.67 } as const;
/**
 * His hair lies in tufts, `wide` across, in the file's own measure, each a little lighter or darker by `tone`: it was one even brown. Only
 * their colour: tufts that stood off the others opened gaps, and the light of a window made bald grey patches of them.
 */
const TUFTS = { wide: 0.02, tone: 0.12, middle: [0, 0.86, 0] } as const;
/** How light this tuft is, 0 to 1: the same for all of it, and for the layer under it. */
function tuft(px: number, py: number, pz: number): number {
  const [cx, cy, cz] = TUFTS.middle, far = Math.hypot(px - cx, py - cy, pz - cz) || 1, x = ((px - cx) / far) * 0.12, y = ((py - cy) / far) * 0.12, z = ((pz - cz) / far) * 0.12;
  const k = Math.PI / TUFTS.wide, a = Math.sin(x * k + 1.7 * Math.sin(z * k * 0.7 + y * k * 0.4)), b = Math.sin(z * k * 0.8 + 1.3 * Math.sin(y * k * 0.7)), c = Math.sin(y * k * 0.9 + 1.9 * Math.sin(x * k * 0.5 + 2));
  return smooth((a + b + c) / 3, -0.5, 0.6);
}
/** His chin was as short as a child's and drew back: from `lip` down it comes this much lower and further ahead, in the file's own measure. */
const CHIN = { lip: 0.762, low: 0.738, down: 0.008, ahead: 0.009 } as const;
/** The seam of his collar: how high over the floor it is looked for, m, and how wide its shade is, m, and how much of the light is left in it. */
const COLLAR = { from: 1.3, wide: 0.03, shade: 0.55 } as const;
/**
 * The locks at his nape end in points: dark on skin they were a row of thorns. So toward their ends they, and the short hairs
 * painted on the skin under them, take the colour of the skin, as hair cut short there does. Heights and depths in the file's own measure; `skin`: how many times the hair's own colour that is.
 */
const NAPE = { gone: 0.79, whole: 0.872, behind: -0.02, beside: 0.03, skin: [5.6, 5, 4.7], most: 0.93 } as const;
/**
 * Where his hair begins over his forehead and beside his eyes, down to before his ears: how far round from the middle of his face, radians, and how high
 * over the floor, m. It was a row of thick dark teeth there. From `under` to `over` that line, m, there are more and more hairs, on the short ones painted under them.
 * Lower than `lashes` and in front it is none of that.
 */
const HAIRLINE = { line: [[0, 1.75], [0.42, 1.753], [0.74, 1.744], [0.98, 1.726], [1.16, 1.696], [1.32, 1.664], [1.47, 1.656]], under: -0.004, over: 0.024, ends: [1.5, 1.62], lashes: 1.7 } as const;
/** The file's own measure: 1 is this many metres, and its middle is so high over the floor. */
const MEASURE = 0.9;
/** How much of his hair there is at this point of it, 0 to 1, for that edge of it. */
function hairAt(px: number, py: number, pz: number): number {
  const { line, under, over, ends, lashes } = HAIRLINE, x = px * MEASURE, y = (py + 1) * MEASURE, round = Math.abs(Math.atan2(x, pz * MEASURE - 0.008));
  if (y < lashes && round < 1) return 1; // his lashes are among his hairs
  let k = 0;
  while (k < line.length - 2 && round > line[k + 1]![0]) k++;
  const [a, b] = [line[k]!, line[k + 1]!], t = THREE.MathUtils.clamp((round - a[0]) / (b[0] - a[0]), 0, 1), from = a[1] + (b[1] - a[1]) * t * t * (3 - 2 * t);
  return Math.max(smooth(y - from, under, over), smooth(round, ends[0], ends[1]));
}
/** His shoes are worn leather, not white paint: this much of the file's colour. */
const WORN: Record<string, number> = { shoe: 0.5, lace: 0.62, sole: 0.66 };
/** Indigo that has been washed is a greyer blue than the file's. */
const WASHED = new THREE.Color(1.1, 1.04, 0.95);
const KNITTED = /^(sweater|rib)$/;
const smooth = (v: number, from: number, to: number) => { const k = THREE.MathUtils.clamp((v - from) / (to - from), 0, 1); return k * k * (3 - 2 * k); };

/** Where a point of him goes for that. `cloth`: of his sweater or its ribs, else of his skin and hair. */
function shaped(x: number, y: number, z: number, cloth: boolean): [number, number, number] {
  const [low, mid, top] = NECK.axis, k = THREE.MathUtils.clamp((y - low[0]) / 0.1, 0, 2);
  const mz = k < 1 ? low[1] + (mid[1] - low[1]) * k : mid[1] + (top[1] - mid[1]) * (k - 1), dz = z - mz, r = Math.hypot(x, dz);
  if (!cloth) {
    const s = 1 + NECK.thick * smooth(y, NECK.from, NECK.full) * (1 - smooth(y, NECK.thins, NECK.to)) * (1 - smooth(r, 0.12, 0.17));
    const chin = (1 - smooth(y, CHIN.low, CHIN.lip)) * smooth(y, 0.69, 0.722) * smooth(z, 0.04, 0.11);
    const under = 1 - SLIM.by * (1 - smooth(y, SLIM.low, SLIM.high)) * smooth(r, 0.06, 0.11) * (1 - smooth(r, 0.2, 0.24));
    return [x * s * under, y - CHIN.down * chin, mz + dz * s * under + CHIN.ahead * chin];
  }
  const near = (1 - smooth(r, NECK.near, NECK.far)) * smooth(y, 0.5, 0.62), in_ = r ? near / r : 0;
  // It rises beside and behind the neck, not at the throat.
  return [x - x * in_ * NECK.collar, y + NECK.lift * near * (1 - smooth(dz, 0.01, 0.06)), z + Math.min(dz, 0) * in_ * NECK.nape];
}

/** Puts a mesh of him in that shape, once, as it comes from the file. */
function shape(m: THREE.SkinnedMesh) {
  const { name } = m.material as THREE.Material, cloth = KNITTED.test(name);
  if (!cloth && !/^(skin|hair|fade)$/.test(name)) return;
  const g = m.geometry, from = g.getAttribute('position'), n = g.getAttribute('normal'), to = new Float32Array(from.count * 3), turned = new Float32Array(from.count * 3), e = 1e-3;
  const j = new THREE.Matrix3(), v = new THREE.Vector3();
  for (let i = 0; i < from.count; i++) {
    const x = from.getX(i), y = from.getY(i), z = from.getZ(i), p = shaped(x, y, z, cloth);
    // The sweater goes in under the ribs of its collar, all round: where it came through them their edge was ragged.
    if (name === 'sweater' && y > 0.5) p[1] -= NECK.under * (1 - smooth(Math.hypot(x, z + 0.05), 0.09, 0.14));
    to.set(p, i * 3);
    v.fromBufferAttribute(n, i);
    if (y > 0.45 && Math.hypot(x, z) < 0.35) {
      const [a, b, c] = [shaped(x + e, y, z, cloth), shaped(x, y + e, z, cloth), shaped(x, y, z + e, cloth)].map((q) => q.map((w, k) => (w - p[k]!) / e)) as [number[], number[], number[]];
      v.applyMatrix3(j.set(a[0]!, b[0]!, c[0]!, a[1]!, b[1]!, c[1]!, a[2]!, b[2]!, c[2]!).invert().transpose()).normalize();
    }
    v.toArray(turned, i * 3);
  }
  g.setAttribute('position', new THREE.BufferAttribute(to, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(turned, 3));
  const paint = g.getAttribute('color');
  if (!/^(hair|fade)$/.test(name) || !paint) return;
  const tint = new Float32Array(from.count * 3);
  for (let i = 0; i < from.count; i++) {
    const k = (1 - smooth(from.getY(i), NAPE.gone, NAPE.whole)) * (1 - smooth(from.getZ(i), NAPE.behind, NAPE.beside)) * NAPE.most;
    const [x, y, z] = [from.getX(i), from.getY(i), from.getZ(i)], tone = name === 'hair' ? 1 + TUFTS.tone * (2 * tuft(x, y, z) - 1) : 1;
    tint.set([paint.getX(i), paint.getY(i), paint.getZ(i)].map((c, n) => c * tone + (NAPE.skin[n]! - c * tone) * k), i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(tint, 3));
}

/** On a phone his shadow, and he in a mirror as wide as a thumb, are of a simpler shape: a corner may be so far off, m. */
const FEWER = 0.012;
function fewer(m: THREE.SkinnedMesh) {
  const g = m.geometry, all = g.index;
  if (!all || !smallScreen()) return;
  // (The file keeps some of its corners packed.)
  const loose = (name: string) => { const a = g.getAttribute(name), out = new Float32Array(a.count * 3); for (let i = 0; i < a.count; i++) out.set([a.getX(i), a.getY(i), a.getZ(i)], i * 3); return new THREE.BufferAttribute(out, 3); };
  const own = new THREE.BufferGeometry().setAttribute('position', loose('position')).setAttribute('normal', loose('normal')).setIndex(all), c = coarse(own, FEWER);
  if (c === own || !c.index) return;
  // Both lists of triangles in one: which one is drawn is only a matter of where it begins.
  const n = all.count, some = c.index.count, ids = new Uint32Array(n + some), whole = () => g.setDrawRange(0, n), simple = () => g.setDrawRange(n, some);
  ids.set(all.array); ids.set(c.index.array, n);
  g.setIndex(new THREE.BufferAttribute(ids, 1));
  whole();
  m.onBeforeShadow = simple;
  m.onAfterShadow = whole;
  // (The sun's camera: his shadow drawn by itself, person-shadow.ts.)
  m.onBeforeRender = (_r, _s, camera) => { if (camera.userData.mirror || (camera as THREE.OrthographicCamera).isOrthographicCamera) simple(); };
  m.onAfterRender = whole;
}

/** Too small to see in his shadow. */
const NO_SHADOW = /^(eye|lace|fade)$/;

const DOWN = new THREE.Vector3(0, -1, 0), AHEAD = new THREE.Vector3(1, 0, 0), UP = new THREE.Vector3(0, 1, 0), ACROSS = new THREE.Vector3(0, 0, 1);
const euler = (x: number, y: number, z: number, order: THREE.EulerOrder = 'XYZ'): Turn => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, order));
const about = (axis: V, a: number): Turn => new THREE.Quaternion().setFromAxisAngle(axis, a);

export class Person implements Avatar {
  readonly object = new THREE.Group();
  readonly person = true;
  private readonly bones: Record<string, THREE.Object3D> = {};
  /** How each bone is turned when he stands straight, arms and legs hanging. */
  private readonly rest: Record<string, Turn> = {};
  private readonly skeleton: THREE.Skeleton;
  private readonly meshes: THREE.SkinnedMesh[] = [];
  /** From his pelvis to between his hip joints, and from his own frame to that of what the pelvis hangs on. */
  private readonly toHips: V;
  private readonly toPelvis: THREE.Matrix4;
  private readonly arm: Arm;
  /** His right hand, bone by bone: relaxed, and reaching. */
  private readonly hand: [bone: THREE.Object3D, relaxed: Turn, reaching: Turn][];
  /** Left, right: how his hands hang from his arms. */
  private readonly wrists: Turn[] = [];
  private pose: AvatarPose = STANDING;
  private moving = AT_REST;

  constructor(file: PersonFile) {
    const { object, bones, rest } = this, { body } = file;
    object.name = 'you';
    body.rotation.y = Math.PI; // the file faces +z, a figure -z
    object.add(body);
    body.traverse((o) => {
      if (o.name) bones[o.name] = o;
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh) return;
      const material = m.material as THREE.MeshStandardMaterial;
      this.meshes.push(m);
      shape(m);
      fewer(m);
      m.castShadow = !NO_SHADOW.test(material.name);
      m.receiveShadow = true;
      m.frustumCulled = false; // its box is that of the file's pose
      if (KNITTED.test(material.name)) {
        material.color.multiplyScalar(KNIT.darker);
        for (const t of [material.map, material.normalMap]) t?.repeat.divideScalar(smallScreen() ? KNIT.largerSmall : KNIT.larger);
      }
      material.color.multiplyScalar(WORN[material.name] ?? 1);
      if (material.name === 'jeans') material.color.multiply(WASHED);
      material.emissive.copy(material.color);
      material.emissiveMap = material.map;
      material.emissiveIntensity = OWN_LIGHT[material.name] ?? OWN;
      material.userData.own = OWN_MORE[material.name];
      if (/^(skin|sweater|jeans)$/.test(material.name)) material.side = THREE.DoubleSide; // beside his ears and over his hem there are gaps as thin as a hair: the room behind him showed as white specks and a white line
      if (material.name !== 'eye') inTheRoom(material);
      // The short hairs painted on his skin, down the nape and at the temples, get thinner and thinner: cut out they were specks and spikes.
      if (material.name === 'fade') Object.assign(material, { transparent: true, alphaTest: 0.03, depthWrite: false });
      material.alphaToCoverage = false; // his hair is cut out: with soft edges light specks showed all over it from a few steps away
    });
    this.skeleton = this.meshes[0]!.skeleton;
    object.updateMatrixWorld(true);
    const at = (n: string) => bones[n]!.getWorldPosition(new THREE.Vector3()), turned = (n: string) => bones[n]!.getWorldQuaternion(new THREE.Quaternion());
    for (const n of ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head']) rest[n] = turned(n);
    /** Turns a bone, as it is, until the next one hangs under it: straight down, or an arm as far from the body as he holds it. */
    const hang = (n: string, next: string, arm: boolean) => {
      const d = at(next).sub(at(n)).normalize(), to = arm ? new THREE.Vector3(d.x, -Math.sqrt(1 - d.x * d.x), 0) : DOWN;
      rest[n] = new THREE.Quaternion().setFromUnitVectors(d, to).multiply(turned(n));
      if (arm) rest[`${n} straight`] = new THREE.Quaternion().setFromUnitVectors(d, DOWN).multiply(turned(n));
    };
    for (const s of ['l', 'r']) {
      // His feet point straight ahead: how far out they go comes with the gait.
      const toes = at(`ball_${s}`).sub(at(`foot_${s}`)), straight = about(UP, Math.atan2(toes.x, -toes.z));
      for (const n of [`foot_${s}`, `ball_${s}`]) rest[n] = straight.clone().multiply(turned(n));
      hang(`thigh_${s}`, `calf_${s}`, false); hang(`calf_${s}`, `foot_${s}`, false);
      hang(`upperarm_${s}`, `lowerarm_${s}`, true); hang(`lowerarm_${s}`, `hand_${s}`, true);
    }
    this.toHips = at('thigh_l').add(at('thigh_r')).multiplyScalar(0.5).sub(at('pelvis'));
    this.toPelvis = bones.pelvis!.parent!.matrixWorld.clone().invert();
    this.arm = { upper: at('upperarm_r').distanceTo(at('lowerarm_r')), lower: at('lowerarm_r').distanceTo(at('hand_r')), hand: HAND };
    // Hanging, his fingers are loose, and his thumb lies near to them.
    for (const s of ['l', 'r']) for (const [finger, bent, beside] of CURL) bent.forEach((k, n) => { const q = bones[`${finger}_0${n + 1}_${s}`]!.quaternion; if (!n) q.multiply(about(ACROSS, s === 'l' ? beside : -beside)); q.multiply(about(AHEAD, k)); });
    for (const s of ['l', 'r']) { bones[`thumb_01_${s}`]!.quaternion.multiply(about(AHEAD, THUMB)).multiply(about(ACROSS, (s === 'l' ? -1 : 1) * THUMB_IN)); this.wrists.push(bones[`hand_${s}`]!.quaternion.clone()); }
    this.hand = Object.entries(file.hand).map(([n, q]) => [bones[n]!, bones[n]!.quaternion.clone(), new THREE.Quaternion(...q)]);
    this.tick(0);
    this.pits();
  }

  /** How much of the light each point of him gets past the rest of him, as he stands: less under the arms, between the legs, under the hem and down at the floor. */
  private pits() {
    const at = (n: string) => this.bones[n]!.getWorldPosition(new THREE.Vector3()), p = new THREE.Vector3(), n = new THREE.Vector3(), d = new THREE.Vector3();
    const rounds = ROUNDS.map(([a, b, r]) => ({ line: new THREE.Line3(at(a), at(b)), r }));
    const placed = (m: THREE.SkinnedMesh, i: number) => {
      const g = m.geometry;
      m.applyBoneTransform(i, p.fromBufferAttribute(g.getAttribute('position'), i));
      m.applyBoneTransform(i, n.fromBufferAttribute(g.getAttribute('normal'), i).multiplyScalar(0.01).add(d.fromBufferAttribute(g.getAttribute('position'), i)));
      m.localToWorld(p); m.localToWorld(n).sub(p).normalize();
    };
    // His hem hangs lower on one side than on the other: in front, behind.
    const hem = [Infinity, Infinity];
    for (const m of this.meshes) if ((m.material as THREE.Material).name === 'rib') for (let i = 0; i < m.geometry.getAttribute('position').count; i++) { placed(m, i); if (Math.abs(p.x) < 0.1 && p.y > 0.8) hem[+(p.z > 0)] = Math.min(hem[+(p.z > 0)]!, p.y); }
    // Where the ribs of his collar begin they are sewn on: a line of shade in the seam.
    const sewn: V[] = [];
    for (const m of this.meshes) if ((m.material as THREE.Material).name === 'rib') for (let i = 0; i < m.geometry.getAttribute('position').count; i++) { placed(m, i); if (p.y > COLLAR.from) sewn.push(p.clone()); }
    for (const m of this.meshes) {
      const { name } = m.material as THREE.Material, many = m.geometry.getAttribute('position').count, out = new Float32Array(many).fill(1);
      if (!/^(hair|fade|eye)$/.test(name)) for (let i = 0; i < many; i++) {
        placed(m, i);
        let k = 1;
        for (const { line, r } of rounds) {
          line.closestPointToPoint(p, true, d).sub(p);
          const far = d.length();
          if (far > r) k *= 1 - 0.85 * Math.max(0, d.dot(n) / far * 0.8 + 0.2) * (r / far) ** 2;
        }
        if (name === 'jeans') k *= 0.42 + 0.58 * smooth(hem[+(p.z > 0)]! - p.y, 0, 0.09);
        // The fold that lies over his hem faces the ceiling: lit as his shoulders are, it was a white line across his back.
        if (name === 'sweater' && p.y < 1.15) k *= 1 - 0.5 * smooth(n.y, 0, 0.9);
        if (name === 'sweater' && p.y > COLLAR.from) k *= COLLAR.shade + (1 - COLLAR.shade) * Math.min(1, Math.min(...sewn.map((q) => q.distanceTo(p))) / COLLAR.wide);
        out[i] = k * (0.7 + 0.3 * smooth(p.y, 0, 0.42));
      }
      // His hair keeps in it how many of the hairs are still there, from 0.1 (none).
      if (name === 'hair') { const from = m.geometry.getAttribute('position'); for (let i = 0; i < many; i++) out[i] = 0.1 + 0.9 * (1 - (1 - smooth(from.getY(i), NAPE.gone - 0.025, NAPE.whole - 0.02)) * (1 - smooth(from.getZ(i), NAPE.behind, NAPE.beside))) * hairAt(from.getX(i), from.getY(i), from.getZ(i)); }
      // And beside it, how much of each point goes along with a forearm or a hand (ARM_LEAST).
      const { skinIndex: on, skinWeight: much } = m.geometry.attributes as Record<string, THREE.BufferAttribute>, both = new Float32Array(many * 2);
      for (let i = 0; i < many; i++) {
        let arm = 0;
        for (let k = 0; k < 4; k++) if (FOREARM.test(m.skeleton.bones[on!.getComponent(i, k)]?.name ?? '')) arm += much!.getComponent(i, k);
        both.set([out[i]!, Math.min(arm, 1)], i * 2);
      }
      m.geometry.setAttribute('pit', new THREE.BufferAttribute(both, 2));
    }
  }

  async load() { /* his file is here */ }

  setPose(pose: AvatarPose) { this.pose = pose; }

  tick(dt: number): boolean {
    const { moving, body, busy } = moveOn(this.moving, this.pose, dt, PERSON_LEGS);
    this.moving = moving;
    this.apply(body);
    return busy;
  }

  /** Puts the body as it is now on his bones, from the pelvis out. */
  private apply(b: BodyPose) {
    const { pos, heading, reach } = this.pose, { yaw: [yaw], pitch: [pitch] } = this.moving, { bones, object } = this;
    object.position.set(pos[0], 0, pos[1]);
    object.rotation.y = heading;
    const hips = euler(0, b.hips.yaw, b.hips.roll), twist = b.twist + yaw * 0.16, chest = euler(-b.lean, twist, b.bank);
    /** How each bone set so far is turned in his own frame. */
    const done = new Map<THREE.Object3D, Turn>();
    const inFrame = (o: THREE.Object3D | null): Turn => {
      if (!o || o === object) return new THREE.Quaternion();
      return done.get(o) ?? inFrame(o.parent).clone().multiply(o.quaternion);
    };
    const set = (n: string, turn: Turn, rest = this.rest[n]!, share = 1) => {
      const o = bones[n]!, w = turn.clone().multiply(rest), local = inFrame(o.parent).clone().invert().multiply(w);
      if (share < 1) { o.quaternion.slerp(local, share); done.set(o, inFrame(o.parent).clone().multiply(o.quaternion)); } else { o.quaternion.copy(local); done.set(o, w); }
    };
    set('pelvis', hips);
    bones.pelvis!.position.set(b.hips.x, b.hips.up, 0).sub(this.toHips.clone().applyQuaternion(hips)).applyMatrix4(this.toPelvis);
    set('spine_01', hips.clone().slerp(chest, 0.35)); set('spine_02', hips.clone().slerp(chest, 0.7)); set('spine_03', chest);
    // The head does most of the looking round, the neck and the shoulders the rest; and it stays level when the body leans.
    const turned = yaw - twist + b.head.turn;
    const neck = chest.clone().multiply(euler(b.lean * 0.4 + pitch * 0.3 + NECK_BACK * 0.6, turned * 0.4, 0));
    set('neck_01', neck);
    set('Head', neck.clone().multiply(euler(b.lean * 0.6 + pitch * 0.7 - NECK_BACK * 0.35, turned * 0.6, -b.bank * 0.6 + b.head.tilt)));
    b.legs.forEach((l, i) => {
      const s = i ? 'r' : 'l', hip = euler(l.swing, 0, l.out, 'ZXY'), knee = hip.clone().multiply(about(AHEAD, -l.knee)), foot = euler(tipOf(l), l.turn, 0, 'YXZ');
      set(`thigh_${s}`, hip); set(`calf_${s}`, knee); set(`foot_${s}`, foot); set(`ball_${s}`, foot.clone().multiply(about(AHEAD, l.toes)));
    });
    b.arms.forEach((a, i) => {
      const s = i ? 'r' : 'l', shoulder = chest.clone().multiply(euler(a.swing, a.inward * 0.5, a.out + (i ? ARMS_OUT : -ARMS_OUT), 'ZXY'));
      set(`upperarm_${s}`, shoulder); set(`lowerarm_${s}`, shoulder.clone().multiply(about(AHEAD, a.elbow)));
    });
    // His hands go along with his arms, loosely.
    b.arms.forEach((a, i) => bones[`hand_${i ? 'r' : 'l'}`]!.quaternion.copy(this.wrists[i]!).multiply(about(AHEAD, 0.05 + a.swing * 0.35)));
    for (const [bone, relaxed, reaching] of this.hand) { if (bone !== bones.hand_r) bone.quaternion.copy(relaxed); bone.quaternion.slerp(reaching, reach?.k ?? 0); }
    object.updateMatrixWorld(true);
    if (reach?.k) {
      const from = object.worldToLocal(bones.upperarm_r!.getWorldPosition(new THREE.Vector3())), at = object.worldToLocal(new THREE.Vector3(...reach.at));
      const [upper, lower] = reachTo(from, at, this.arm);
      set('upperarm_r', upper, this.rest['upperarm_r straight'], reach.k);
      set('lowerarm_r', lower, this.rest['lowerarm_r straight'], reach.k);
      bones.upperarm_r!.updateMatrixWorld(true);
    }
    // The skin follows here and now (avatar.ts says why).
    this.skeleton.update();
  }

  soles(): readonly Sole[] {
    const { ankle, heel, toe, joint = 0 } = PERSON_LEGS, middle = (heel + toe) / 2;
    return ['l', 'r'].map((s) => {
      const [a, b] = ['foot', 'ball'].map((n) => this.object.worldToLocal(this.bones[`${n}_${s}`]!.getWorldPosition(new THREE.Vector3()))) as [V, V];
      const far = Math.hypot(b.x - a.x, b.z - a.z) || 1, x = (b.x - a.x) / far, z = (b.z - a.z) / far;
      return { x: a.x + x * middle, z: a.z + z * middle, up: (a.y - ankle + b.y - joint) / 2, turn: Math.atan2(-x, -z) };
    });
  }

  dispose() {
    for (const m of this.meshes) {
      const material = m.material as THREE.MeshStandardMaterial;
      m.geometry.dispose();
      for (const t of [material.map, material.normalMap, material.aoMap]) { t?.dispose(); (t?.image as ImageBitmap | undefined)?.close?.(); }
      material.dispose();
    }
    this.skeleton.dispose();
  }
}

/** How high his hips are when he stands, m: tests hold his bones to it. */
export const PERSON_HIPS = hipsAtEase(PERSON_LEGS);

/** Fetches him. Rejects when he can't be had, whole. */
export const loadPerson = async (url: string): Promise<Avatar> => new Person(await readPerson(url));
