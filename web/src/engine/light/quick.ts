/**
 * The first picture on a machine that has never drawn the home (docs/LIVE-SUN.md "A first visit"). The full look's shaders take
 * the graphics card seconds to build, and nothing can be drawn with them before. So the same home, from the same camera,
 * is drawn with small stand-ins meanwhile: every wall, roof, floor and chair in its own colour, with the sun and its shadows, the
 * sky's soft light, the lamps that are on and the street's, but no reflections and no fine grain. Half a dozen little shaders do it.
 *
 * Nothing in the scene changes for it: the materials are swapped just before a picture and are back right after. Once the full look is
 * ready it comes in over this one (`keep`, `fade`), once.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { CELLS } from './plan-map';
import { lt, maps, MAX_POINTS, MAX_ROOMS, MAX_STREET_LAMPS, PAST } from './shared';
import type { SkyView } from './sky';

/** What lights a stand-in, on top of the light's own numbers (shared.ts). */
const own = {
  quSky: { value: new THREE.Color() }, quGround: { value: new THREE.Color() }, quFar: { value: new THREE.Color() }, quTop: { value: new THREE.Color() },
};
const uniforms = { ...own, ltHaze: lt.ltHaze, ltHome: lt.ltHome, ltSkyIn: lt.ltSkyIn, ltMapBox: lt.ltMapBox, ltRoomAmb: lt.ltRoomAmb, ltLampRoom: lt.ltLampRoom, ltStreet: lt.ltStreet, ltStreetTint: lt.ltStreetTint, ltPlanMap: maps.ltPlanMap };

const HEAD = /* glsl */ `
uniform vec3 quSky; uniform vec3 quGround; uniform vec3 quFar;
#ifdef LT_OUTSIDE
uniform vec4 ltHaze; uniform vec4 ltStreet[${MAX_STREET_LAMPS}]; uniform vec4 ltStreetTint;
#else
uniform vec4 ltHome; uniform vec4 ltSkyIn; uniform vec4 ltRoomAmb[${MAX_ROOMS}]; uniform vec4 ltLampRoom[${MAX_POINTS}]; uniform vec4 ltMapBox; uniform sampler2D ltPlanMap;
#endif
void main() {`;
const LIGHT = /* glsl */ `
{
  vec3 quN = normal * mat3( viewMatrix ), quW = cameraPosition - vViewPosition * mat3( viewMatrix );
  vec3 quE = mix( quGround, quSky, 0.5 + 0.5 * quN.y );
  #ifdef LT_OUTSIDE
  // At night the town's own glow is on every wall and roof, and hardly blue.
  if ( ltStreetTint.w > 0.5 ) quE = 3.0 * mix( quE, vec3( 1.1, 1.0, 0.92 ) * dot( quE, vec3( 0.2126, 0.7152, 0.0722 ) ), 0.65 );
  for ( int i = 0; i < ${MAX_STREET_LAMPS}; i ++ ) {
    vec3 v = ltStreet[ i ].xyz - quW; float d2 = dot( v, v ) + 0.6; vec3 d = v * inversesqrt( d2 );
    quE += ltStreetTint.rgb * ltStreet[ i ].w * max( 0.0, dot( quN, d ) ) * smoothstep( -0.15, 0.55, d.y ) / d2;
  }
  #else
  vec2 quAt = ( quW.xz + quN.xz * 0.06 - ltMapBox.xy ) * ltMapBox.zw;
  float quRoom = floor( texelFetch( ltPlanMap, ivec2( clamp( quAt, 0.001, 0.999 ) * ${CELLS}.0 ), 0 ).r * 255.0 + 0.5 );
  if ( quRoom < 250.0 ) {
    quE = quE * ltSkyIn.rgb * 0.6 * ( 1.0 - ltHome.w ) + max( ltRoomAmb[ int( quRoom ) ].rgb, vec3( 0.0 ) ) * ( 0.85 - 0.18 * quN.y );
    #if NUM_POINT_LIGHTS > 0
    for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {
      if ( ltLampRoom[ i ].x > 0.0 && ltLampRoom[ i ].x != quRoom + 1.0 ) continue;
      vec3 v = pointLights[ i ].position + vViewPosition; float d = length( v );
      quE += pointLights[ i ].color * getDistanceAttenuation( d, pointLights[ i ].distance, pointLights[ i ].decay ) * max( 0.0, dot( normal, v / d ) );
    }
    #endif
  } else quE *= ltSkyIn.rgb;
  #endif
  reflectedLight.indirectDiffuse += quE * BRDF_Lambert( diffuseColor.rgb );
  #if NUM_DIR_LIGHTS > 0
  DirectionalLight quSun = directionalLights[ 0 ];
  float quLit = max( 0.0, dot( normal, quSun.direction ) );
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  DirectionalLightShadow quS = directionalLightShadows[ 0 ];
  if ( receiveShadow && quLit > 0.0 ) quLit *= getShadow( directionalShadowMap[ 0 ], quS.shadowMapSize, quS.shadowIntensity, quS.shadowBias, quS.shadowRadius, vDirectionalShadowCoord[ 0 ] );
  #endif
  reflectedLight.directDiffuse += quLit * quSun.color * BRDF_Lambert( diffuseColor.rgb );
  #endif
}`;
/** What is far off fades into the sky, as in the full look. */
const AIR = /* glsl */ `
#ifdef LT_OUTSIDE
gl_FragColor.rgb = mix( quFar, gl_FragColor.rgb, exp( - pow( max( 0.0, length( vViewPosition ) - ${PAST} ) * ltHaze.x, 2.0 ) ) );
#endif`;
/** The top of a cut wall says so by its colour (materials/palette.ts). */
const COLOUR = '#include <color_fragment>\n#ifdef USE_COLOR\nif ( vColor.r > 1.5 ) diffuseColor.rgb = vColor.rgb - 2.0;\n#endif';

/** Puts the simple light into a stand-in's shader. */
export function quickLight(s: THREE.WebGLProgramParametersWithUniforms) {
  Object.assign(s.uniforms, uniforms);
  s.fragmentShader = s.fragmentShader
    .replace('void main() {', HEAD)
    .replace('#include <color_fragment>', COLOUR)
    .replace('#include <lights_fragment_begin>', LIGHT).replace('#include <lights_fragment_maps>', '').replace('#include <lights_fragment_end>', '')
    .replace('#include <tonemapping_fragment>', `${AIR}\n#include <tonemapping_fragment>`);
}

/** A material's own stand-in (house/material.ts): its corners move the same way. */
export type OwnQuick = { quick?: () => THREE.Material };
type Std = THREE.MeshStandardMaterial;

/** The stand-in of a material, or null for what is left out of the first picture. */
function standIn(m: THREE.Material): THREE.Material | null {
  const mine = (m.userData as OwnQuick).quick;
  if (mine) return mine();
  if (!(m as Std).isMeshStandardMaterial) return null;
  const s = m as Std, outside = m.defines?.LT_OUTSIDE !== undefined;
  const q = new THREE.MeshLambertMaterial({ side: s.side, vertexColors: s.vertexColors, map: s.map, alphaMap: s.alphaMap });
  if (outside) q.defines = { LT_OUTSIDE: '' };
  q.onBeforeCompile = quickLight;
  q.customProgramCacheKey = () => 'quick';
  return q;
}

/** What may change from one picture to the next. */
function follow(q: THREE.Material, m: THREE.Material) {
  const a = q as THREE.MeshLambertMaterial, b = m as Std;
  q.transparent = m.transparent; q.opacity = m.opacity; q.visible = m.visible; q.depthWrite = m.depthWrite; q.depthTest = m.depthTest; q.colorWrite = m.colorWrite;
  q.polygonOffset = m.polygonOffset; q.polygonOffsetFactor = m.polygonOffsetFactor; q.polygonOffsetUnits = m.polygonOffsetUnits;
  q.clippingPlanes = m.clippingPlanes; q.shadowSide = m.shadowSide;
  q.blending = m.blending; q.blendSrc = m.blendSrc; q.blendDst = m.blendDst; q.blendSrcAlpha = m.blendSrcAlpha; q.blendDstAlpha = m.blendDstAlpha;
  if (a.color && b.color) a.color.copy(b.color);
  if (a.emissive && b.emissive) { a.emissive.copy(b.emissive); a.emissiveIntensity = b.emissiveIntensity; }
  if (a.map !== undefined && b.map) a.map = b.map;
}

export class QuickLook {
  private readonly made = new Map<THREE.Material, THREE.Material | null>();
  private readonly dome: THREE.ShaderMaterial;
  private readonly over: THREE.ShaderMaterial;
  private readonly quad = new FullScreenQuad();
  private last: THREE.FramebufferTexture | null = null;
  private readonly size = new THREE.Vector2();

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene, private readonly sky: SkyView) {
    this.dome = new THREE.ShaderMaterial({
      uniforms: { quFar: own.quFar, quTop: own.quTop, ltOut: lt.ltOut, ltWb: lt.ltWb }, vertexShader: sky.dome.material.vertexShader,
      fragmentShader: `uniform vec3 quFar; uniform vec3 quTop; uniform vec4 ltOut; varying vec3 vDir;
void main() {
  gl_FragColor = vec4( mix( quFar, quTop, sqrt( clamp( normalize( vDir ).y, 0.0, 1.0 ) ) ) * ( ltOut.w > 0.5 ? ltOut.rgb : vec3( 1.0 ) ), 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`, side: THREE.BackSide, depthWrite: false, depthTest: false,
    });
    this.over = new THREE.ShaderMaterial({
      uniforms: { t: { value: null }, k: { value: 1 } }, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'uniform sampler2D t; uniform float k; varying vec2 vUv; void main() { gl_FragColor = vec4(texture2D(t, vUv).rgb, k); }',
    });
  }

  private of(m: THREE.Material): THREE.Material | null {
    let q = this.made.get(m);
    if (q === undefined) { q = m === this.sky.dome.material ? this.dome : standIn(m); this.made.set(m, q); }
    return q;
  }

  /** Does `go` with every material's stand-in in its place; what has none is left out. */
  with<T>(go: () => T): T {
    const back: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [], hidden: [THREE.Object3D, number][] = [];
    const { sky } = this;
    own.quSky.value.copy(sky.flatSky); own.quGround.value.copy(sky.groundLight).multiplyScalar(Math.PI); own.quFar.value.copy(sky.horizon);
    sky.toward(UP, own.quTop.value);
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh, { material } = mesh;
      if (!material) return;
      const list = Array.isArray(material) ? material : [material];
      // Only its depth counts: it stays as it is.
      if (list.every((m) => !m.colorWrite)) return;
      const next = list.map((m) => this.of(m));
      // (Left out, and with a shader that is wanted anyway, so none is built for it.)
      if (next.some((q) => !q)) { hidden.push([o, o.layers.mask]); o.layers.mask = 0; back.push([mesh, material]); mesh.material = this.over; return; }
      next.forEach((q, i) => { if (q !== this.dome) follow(q!, list[i]!); });
      back.push([mesh, material]);
      mesh.material = Array.isArray(material) ? next as THREE.Material[] : next[0]!;
    });
    sky.resting = true;
    try { return go(); } finally {
      sky.resting = false;
      for (const [mesh, material] of back) mesh.material = material;
      for (const [o, mask] of hidden) o.layers.mask = mask;
    }
  }

  draw(camera: THREE.Camera) { this.with(() => this.renderer.render(this.scene, camera)); }

  /** What stands on the canvas now is kept, to fade away over what is drawn next. */
  keep() {
    const { renderer } = this;
    renderer.getDrawingBufferSize(this.size);
    if (this.last && (this.last.image.width !== this.size.x || this.last.image.height !== this.size.y)) { this.last.dispose(); this.last = null; }
    if (!this.last) { this.last = new THREE.FramebufferTexture(this.size.x, this.size.y); this.last.colorSpace = THREE.NoColorSpace; }
    const gl = renderer.getContext();
    renderer.setRenderTarget(null);
    renderer.state.activeTexture(gl.TEXTURE0); // (as in still.ts `keep`)
    renderer.copyFramebufferToTexture(this.last);
  }

  /** The kept picture over the one just drawn, `k` of it. */
  fade(k: number) {
    this.over.uniforms.t!.value = this.last; this.over.uniforms.k!.value = k;
    this.quad.material = this.over;
    const { autoClear } = this.renderer;
    this.renderer.autoClear = false;
    this.quad.render(this.renderer);
    this.renderer.autoClear = autoClear;
  }

  dispose() {
    for (const q of this.made.values()) q?.dispose();
    this.made.clear();
    this.dome.dispose(); this.over.dispose(); this.quad.dispose(); this.last?.dispose();
    this.last = null;
  }
}
const UP = new THREE.Vector3(0.2, 0.96, 0.2).normalize();
