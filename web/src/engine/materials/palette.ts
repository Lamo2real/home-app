/**
 * What the home is made of: one set of materials for every room, shared by every piece (docs/MATERIALS.md "Which
 * surface goes where"). The colours are the ones the home has always had; the pictures give them wood, plaster, tile
 * and cloth in real size (library.ts).
 */
import * as THREE from 'three';
import type { LayoutRoom } from '../../../../shared/contract';
import { BACKLIGHT, BACKLIGHT_PARS, backlight } from '../light/backlight';
import { plain, shine, skin, tilesStand, together, whole } from './library';

const std = (color: string, roughness = 0.8, extra: THREE.MeshStandardMaterialParameters = {}) =>
  whole(new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, ...extra }));

const PAINT = plain(together(), '#ffffff', 0.42), GLOSS = shine(together());
/** A rug's own colour. */
export const RUG = '#8a7867';
/** A material a little duller (`by` over 1) than its picture says: a lamp shows in it as a soft light, never as a glint. Under 1: smoother. */
const duller = <T extends THREE.MeshStandardMaterial>(m: T, by: number): T => { m.roughness *= by; return m; };

export const M = {
  /** Every wall. Its colour is on its corners (`WALL_COLOR`): one material, one draw for a wall's two sides. */
  wall: skin(std('#ffffff', 0.92), 'wall_paint', { relief: 0.55 }),
  ceiling: skin(std('#f1ece5', 0.95), 'wall_paint', { relief: 0.9 }),
  /** Painted woodwork: skirting, door and window frames, doors, radiators, switches. Coloured on its corners. `Kit` also
   *  draws every other plain thing of a piece with it (`plain`), or with `gloss` when one of them shines. */
  trim: PAINT,
  gloss: GLOSS,
  slab: std('#2a2420', 0.95),
  // Floors.
  herringbone: skin(std('#9a7b5e', 0.62), 'oak_herringbone', { relief: 0.8 }),
  plank: skin(std('#a5876a', 0.62), 'oak_plank', { relief: 0.8 }),
  tile: skin(std('#d6d0c6', 0.4), 'tile_floor', { stand: tilesStand('#c9c0b2', 4) }),
  /** Grey stone tiles of 20 cm on a bathroom's floor, white glazed ones of 15 cm up its walls and behind a worktop. */
  tileBath: duller(skin(std('#9fa09c', 0.45), 'tile_floor', { tint: '#a9aaa5', metres: 1.2, stand: tilesStand('#c9c0b2', 4) }), 0.66),
  tileWall: duller(skin(std('#f0eeea', 0.3), 'tile_wall', { metres: 1.2, gain: 0.92, relief: 0.35, stand: tilesStand('#ecebe8', 8) }), 1.6),
  carpet: skin(std('#b7a993', 1), 'rug_wool', { tint: '#b7a993' }),
  stone: skin(std('#a89d8f', 0.75), 'tile_floor', { tint: '#a39a8e', metres: 3.2, stand: tilesStand('#c9c0b2', 4) }),
  // Wood.
  woodLight: skin(std('#c9a27e', 0.6), 'oak_veneer', { tint: '#bd9a76' }),
  woodDark: skin(std('#5e4030', 0.6), 'walnut_veneer', { tint: '#6a4a37' }),
  // Cloth.
  fabric: skin(std('#8e8578', 1), 'fabric_linen', { tint: '#8e8578' }),
  fabricLight: skin(std('#e6dfd3', 1), 'fabric_linen', { tint: '#e6dfd3' }),
  linen: skin(std('#f1ece3', 1), 'fabric_linen', { tint: '#f1ece3' }),
  curtain: skin(std('#eee9df', 1), 'fabric_linen', { tint: '#eee9df', relief: 0.7 }),
  fabricWarm: skin(std('#b27e5c', 1), 'fabric_weave', { tint: '#b27e5c' }),
  rug: skin(std('#7d6b5a', 1), 'rug_wool', { tint: RUG }),
  // Metal.
  metal: plain(shine(skin(std('#2b2b2b', 0.42, { metalness: 0.7 }), 'metal_brushed', { tint: '#4a4b4d' })), '#4a4b4d', 0.42, 0.7, true),
  brass: plain(shine(skin(std('#b08a52', 0.38, { metalness: 0.9 }), 'metal_brushed', { tint: '#c39a5e' }), 1.6), '#c39a5e', 0.38, 0.9, true),
  /** Brushed steel: a sink, a fridge's handles. */
  steel: plain(shine(std('#c3c6c8', 0.36, { metalness: 1 })), '#c3c6c8', 0.36, 1, true),
  chrome: plain(shine(std('#d5d8da', 0.2, { metalness: 1 }), 2), '#d5d8da', 0.2, 1, true),
  // Kitchen and bath.
  ceramic: plain(shine(std('#f4f2ee', 0.2)), '#f4f2ee', 0.2, 0, true),
  /** A bath's enamel (its own shader, below): the window is a clear shape in it. Its white is on its corners. */
  enamel: shine(std('#ffffff', 0.08)),
  counterTop: shine(skin(std('#e8e4dc', 0.3), 'marble', { metres: 1.5 })),
  cabinet: std('#cfc3b1', 0.55),
  appliance: plain(shine(std('#f2f1ee', 0.35)), '#f2f1ee', 0.35, 0, true),
  /** A hob, an oven's door, a kettle: black glass that only the made room shows in, softly. */
  blackGlass: plain(shine(std('#101114', 0.24)), '#101114', 0.24, 0, true),
  // Matte: a glossy screen caught each lamp as a hot spot (the owner wants no glints).
  screen: std('#1a1b1e', 0.9),
  leaf: plain(std('#4f6b3a', 0.85), '#4f6b3a', 0.85),
  leafDark: plain(std('#3c5530', 0.85), '#3c5530', 0.85),
  pot: plain(std('#a46e4f', 0.9), '#a46e4f', 0.9),
  /** Small coloured things drawn together: book spines, picture frames, bottles. Coloured on their corners. */
  small: plain(std('#ffffff', 0.78), '#ffffff', 0.78),
  // Window glass marks the stencil with its window's number where it is seen: that window's view draws only there
  // (window-views.ts). Each pane sets the number just before it is drawn (buildWalls).
  glass: new THREE.MeshStandardMaterial({
    color: '#a8c3cf', roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false,
    stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp,
  }),
  water: std('#dfe9ec', 0.1),
  /** Shower screens: clear, seen from both sides, and never in the way of light. */
  showerGlass: new THREE.MeshStandardMaterial({
    color: '#c4d8e0', roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide,
    // One pass: three draws a see-through two-sided material twice and looks its program up again both times.
    forceSinglePass: true,
  }),
  /** A washer's round door: dark grey and rough, so with no reflections to show it reads as a surface, never as a
   *  black hole in the model, and catches no glint (docs/TOUR.md "The real room"). */
  basin: plain(std('#59616c', 0.85), '#59616c', 0.85),
  neutral: std('#c4b9aa', 0.85),
  neutralBase: std('#5a4d42', 0.9),
  /** Shadow-only stand-ins (SHADOW_LAYER): never drawn, only their depth matters. */
  shadowOnly: new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }),
  /** The same, by the side that faces the sun: for what lies right on a surface seen from inside (a lid on a room). Its
   *  far side would be so close to that surface that light crept in along the edge. */
  shadowFront: new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, shadowSide: THREE.FrontSide }),
};

/** The walls' paint: towards the rooms, and towards the street. */
export const WALL_COLOR = { inside: '#ebe4da', outside: '#c2b8a9' };
/** A cut wall's top (build.ts `capOf`): its plaster, its bricks and the mortar between them. On the corners these are 2 more, which says it is a cut. */
export const CUT = { plaster: '#e2d8ca', brick: '#b58f78', mortar: '#cfc1af', sill: '#dccbb0', frame: '#f8f6f1', line: '#8f897f', pane: '#a9c3c8' };
/** What a cut wall's top gives of itself at night (light/surfaces.ts): in step with the eye, 0 by day. */
export const capNight = { value: 0 };
/** What makes that a warm grey for the eye as it is now (light/home-light.ts). */
export const capTint = { value: new THREE.Vector3(1, 1, 1) };
/**
 * The walls' tops are a cut, not a surface in a room: drawn in the sky's even light alone, without the shadow of the wall's own
 * full height or the dark of the room beside it, which made one half of them a black slit. Known by their colour (`CUT`).
 */
/** Paint put on with a roller: a fine stipple, and here and there a little more or less of it. So faint that you see a wall and not a colour; gone where a dot is smaller than a point of the picture. In metres. */
const ROLLED = /* glsl */ `
#ifdef USE_MAP
float rollHash( vec2 p ) { p = fract( p * vec2( 0.1031, 0.1030 ) ); p += dot( p, p.yx + 33.33 ); return fract( ( p.x + p.y ) * p.x * 7.13 ); }
float rollNoise( vec2 p ) {
  vec2 i = floor( p ), f = p - i; f *= f * ( 3.0 - 2.0 * f );
  return mix( mix( rollHash( i ), rollHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( rollHash( i + vec2( 0.0, 1.0 ) ), rollHash( i + 1.0 ), f.x ), f.y ) - 0.5;
}
float rolled( vec2 m ) {
  float wide = max( length( dFdx( m ) ), length( dFdy( m ) ) );
  return 1.0 + 0.055 * rollNoise( m * 260.0 ) * ( 1.0 - smoothstep( 0.0015, 0.005, wide ) ) + 0.03 * rollNoise( m * vec2( 7.0, 2.2 ) ) + 0.035 * rollNoise( m * 1.7 + 9.0 );
}
#endif
`;
M.wall.onBeforeCompile = (s) => {
  s.uniforms.capNight = capNight;
  s.uniforms.capTint = capTint;
  Object.assign(s.uniforms, backlight);
  s.fragmentShader = s.fragmentShader.replace('void main() {', `uniform float capNight;\nuniform vec3 capTint;\n${BACKLIGHT_PARS}${ROLLED}void main() {`).replace('#include <color_fragment>', `#ifdef USE_COLOR
if ( vColor.r > 1.5 ) diffuseColor.rgb = vColor - 2.0; else diffuseColor.rgb *= vColor;
#ifdef USE_MAP
if ( vColor.r <= 1.5 ) diffuseColor.rgb *= rolled( vMapUv * 3.0 );
#endif
#endif`).replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
#if defined( LT_LIT ) && defined( USE_ENVMAP ) && ! defined( LT_OUTSIDE )
float beside = 1.0 - 0.36 * ltBeside();
reflectedLight.indirectDiffuse *= beside;
reflectedLight.directDiffuse *= 0.4 + 0.6 * beside;
#endif
${BACKLIGHT}
#if defined( LT_LIT ) && defined( USE_COLOR ) && defined( USE_ENVMAP )
if ( vColor.r > 1.5 ) {
  reflectedLight.directDiffuse = reflectedLight.directSpecular = reflectedLight.indirectSpecular = vec3( 0.0 );
  vec3 capSky = getIBLIrradiance( geometryNormal );
  // At night it is a quiet warm grey whatever light the eye is used to (capTint): in the lamps' white it would shine blue.
  vec3 capOwn = mix( diffuseColor.rgb, dot( diffuseColor.rgb, vec3( 0.3, 0.59, 0.11 ) ) * capTint, step( 0.001, capNight ) );
  reflectedLight.indirectDiffuse = capOwn * ( vec3( dot( capSky, vec3( 0.3333 ) ) ) * RECIPROCAL_PI * 0.9 + 0.26 * capNight * mix( 1.0, ltOut.g, step( 0.5, ltOut.w ) ) );
}
#endif`);
};
M.wall.customProgramCacheKey = () => 'room-walls';
/**
 * Enamel is glass on iron, thick and wet to look at: it gives back several times what a glazed tile does, and has that much less white of its own, and shows the floor's tiles
 * and the walls' as they are (light/shaders.ts `LT_ENAMEL`).
 */
M.enamel.defines = { ...M.enamel.defines, LT_ENAMEL: '' };
M.enamel.onBeforeCompile = (s) => {
  s.fragmentShader = s.fragmentShader.replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n\tmaterial.specularColor = vec3( 0.2 );\n\tmaterial.diffuseColor *= 0.86;');
};
M.enamel.customProgramCacheKey = () => 'enamel';
/** The woodwork's white, its shadow lines, the steel and the black of small parts. */
export const TRIM = { white: '#f3f0ea', line: '#8f887d', steel: '#a7a9aa', black: '#1d1c1b', radiator: '#f5f4f0' };

const WET = new Set<LayoutRoom['archetype']>(['bathroom', 'toilet']);
const PLANKS = new Set<LayoutRoom['archetype']>(['bedroom', 'kids_bedroom', 'closet', 'balcony']);

/**
 * A room's floor: the kind the owner chose, laid as such a room has it. Wood is planks where you sleep and herringbone
 * elsewhere, so rooms that run into each other share one floor; tiles are small and white in a bathroom, large and warm
 * in a kitchen or a hall.
 */
export function floorMaterial(room: Pick<LayoutRoom, 'floor' | 'archetype'>): THREE.MeshStandardMaterial {
  switch (room.floor ?? 'wood') {
    case 'tile': return WET.has(room.archetype) ? M.tileBath : M.tile;
    case 'carpet': return M.carpet;
    case 'stone': return M.stone;
    default: return PLANKS.has(room.archetype) ? M.plank : M.herringbone;
  }
}

/** Materials that live for the whole app and are reused by every build: never disposed per edit. */
const SHARED = new Set<THREE.Material>(Object.values(M));

export function isSharedMaterial(m: THREE.Material) {
  return SHARED.has(m);
}

/** Marks a material that lives for the whole app (the tour's blueprint look, engine/blueprint.ts): never freed per edit. */
export function shareMaterial<T extends THREE.Material>(m: T): T {
  SHARED.add(m);
  return m;
}

/**
 * Frees what a built object owns on the GPU: every geometry and every material made for it alone.
 * The shared palette and the furniture models stay (the next build uses them again); textures are shared and stay too.
 */
export function disposeObject(o: THREE.Object3D) {
  // Shadow stand-ins share their geometry with the drawn piece: free each thing once.
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (m.geometry && !m.geometry.userData.shared) geos.add(m.geometry);
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (!mat) return;
    for (const x of Array.isArray(mat) ? mat : [mat]) if (!SHARED.has(x)) mats.add(x);
  });
  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();
}
