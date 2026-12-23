/**
 * What every surface's shader does with the light (docs/LIVE-SUN.md "One light for everything"): three.js's own shader
 * text with a few lines put in, once, before any shader is built. Each of them is switched by numbers (shared.ts), never
 * by another shader, so day, night, the still view and the tour's old look share one set of shaders and no change of
 * light ever waits for the graphics card. All zeros draws exactly what three.js draws.
 *
 * `LT_OUTSIDE` (a define, `registerMaterial`): a surface of the building or the street. It leaves the home's lamps out,
 * and always has the outside's own exposure.
 */
import * as THREE from 'three';
import { lt, MAX_POINTS, MAX_ROOMS, MAX_STREET_LAMPS } from './shared';

const PLACE = /* glsl */ `
#ifdef STANDARD
uniform vec4 ltMode;
uniform vec4 ltHome;
uniform vec4 ltPlan;
uniform vec4 ltSkyIn;
uniform vec4 ltRoomBox[${MAX_ROOMS}];
uniform vec4 ltRoomAmb[${MAX_ROOMS}];
uniform vec4 ltRoomFrom[${MAX_ROOMS}];
uniform vec4 ltLampBox[${MAX_POINTS}];
uniform vec4 ltStreet[${MAX_STREET_LAMPS}];
uniform vec4 ltStreetTint;
vec3 ltW; vec3 ltWn; float ltIn = 0.0; float ltFar = 0.0;
// Where this spot is in the world, a little in front of its surface; ltIn: in the home; ltFar: outside it.
void ltPlace(vec3 viewPos, vec3 viewNormal) {
  ltWn = viewNormal * mat3(viewMatrix);
  ltW = cameraPosition - viewPos * mat3(viewMatrix) + ltWn * 0.06;
  #ifdef LT_OUTSIDE
    ltFar = 1.0;
  #else
    vec2 e = min(ltW.xz - ltPlan.xy, ltPlan.zw - ltW.xz);
    ltFar = 1.0 - step(ltHome.x - 0.05, ltW.y) * step(ltW.y, ltHome.y) * step(-0.4, min(e.x, e.y));
  #endif
  ltIn = ltHome.z * (1.0 - ltFar);
}
// The light that comes round in the room this spot is in; below zero in no room.
vec3 ltRoomLight() {
  if (ltIn < 0.5) return vec3(0.0);
  for (int i = 0; i < ${MAX_ROOMS}; i++) {
    vec4 b = ltRoomBox[i];
    if (ltW.x > b.x && ltW.x < b.z && ltW.z > b.y && ltW.z < b.w) {
      // More of it comes from the side of the room where the light is, so a body has a light and a dark side.
      vec3 to = ltRoomFrom[i].xyz - ltW;
      return ltRoomAmb[i].rgb * (1.0 + ltRoomFrom[i].w * dot(ltWn, to / (length(to) + 0.4)));
    }
  }
  return vec3(-1.0);
}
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
    vec3 ltSky = mix(mix(vec3(1.0), ltSkyIn.rgb, ltIn), ltOpen * ltSkyIn.rgb, ltInRoom);
    iblIrradiance += (1.0 - ltMode.x) * ltSky * getIBLIrradiance( geometryNormal );
    // Corners and what faces up get a little less of what comes round.
    iblIrradiance += ltInRoom * max(ltAmb, vec3(0.0)) * (0.92 - 0.18 * ltWn.y);
    if (ltStreetTint.w > 0.5 && ltFar > 0.5) iblIrradiance += ltStreetLight();`;

/** One look at the sun's shadow, twice over: a turning disc of taps for the still view, a tent of 4 x 4 for the moving one. */
const SHADOW = /* glsl */ `
			if ( ltShade.x > 0.0 ) {
				// The still view turns a small disc of taps a little further at every pixel and every picture: the average is
				// smooth, with no pattern and no streaks from the few directions a sky is made of.
				vec2 t = shadowRadius / shadowMapSize;
				float a = 6.2831853 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy + 5.588238 * mod( ltShade.x, 64.0 ), vec2( 0.06711056, 0.00583715 ) ) ) );
				float s = 0.0;
				for ( int k = 0; k < 5; k ++ ) {
					float r = sqrt( ( float( k ) + 0.5 ) / 5.0 ), b = a + float( k ) * 2.39996323;
					s += texture2DCompare( shadowMap, shadowCoord.xy + vec2( cos( b ), sin( b ) ) * r * t, shadowCoord.z );
				}
				return mix( 1.0, s / 5.0, shadowIntensity );
			}
			if ( ltShade.y > 0.5 ) {
				// Each tap weighs as much as it lies under the pixel: the edge slides evenly from texel to texel, never in steps.
				vec2 cell = max( shadowRadius, 1.0 ) / shadowMapSize;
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

/** Haze goes in before the tone curve, in light, as air does; then the outside's own exposure. */
const AIR = /* glsl */ `
#ifdef STANDARD
  if (ltHaze.w > 0.0 && ltFar > 0.5) {
    float ltD = length(vViewPosition) * ltHaze.w;
    float ltS = pow(saturate(dot(-normalize(vViewPosition), ltSunView.xyz)), 6.0);
    gl_FragColor.rgb = mix(ltHaze.rgb + ltHazeSun.rgb * ltS, gl_FragColor.rgb, exp(-ltD * ltD));
  }
  if (ltOut.w > 0.5 && ltFar > 0.5) gl_FragColor.rgb *= ltOut.rgb;
#elif defined( LT_OUTSIDE )
  if (ltOut.w > 0.5) gl_FragColor.rgb *= ltOut.rgb;
#endif
`;

/**
 * The tone curve: AgX with a little more contrast and colour, so a white wall is never burnt out and a lamp keeps its true
 * Hue colour however bright it is. An exposure below zero asks for the curve of the tour's look (ACES) instead: no other
 * shader is needed for it.
 */
const CURVE = /* glsl */ `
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
  return clamp( color, 0.0, 1.0 );
}`;

/** Puts `to` in for `from`, or says which three.js text it no longer finds (a newer three.js). */
function swap(chunks: Record<string, string>, name: string, from: string, to: string) {
  const text = chunks[name];
  if (!text?.includes(from)) throw new Error(`Lumen: three.js changed its shader text "${name}"`);
  chunks[name] = text.replace(from, () => to);
}

let done = false;
/** Changes three.js's shader text and gives every kind of material the light's numbers. Once; safe to call again. */
export function installLight() {
  if (done) return;
  done = true;
  const C = THREE.ShaderChunk as unknown as Record<string, string>;
  C.envmap_physical_pars_fragment = PLACE + C.envmap_physical_pars_fragment;
  swap(C, 'lights_fragment_maps', 'iblIrradiance += getIBLIrradiance( geometryNormal );', SOFT);
  // In a room the glass and the metal mirror the room, not the sky.
  swap(C, 'lights_fragment_maps', 'radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );',
    'radiance += mix(1.0, mix(0.3, 0.04, ltHome.w), ltIn) * getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );');
  C.shadowmap_pars_fragment = C.shadowmap_pars_fragment!.replace('#ifdef USE_SHADOWMAP', '#ifdef USE_SHADOWMAP\nuniform vec4 ltShade;');
  swap(C, 'shadowmap_pars_fragment', '#if defined( SHADOWMAP_TYPE_PCF )', `#if defined( SHADOWMAP_TYPE_PCF )${SHADOW}`);
  // The street, the roofs and the walls outside do not work out the home's lamps for every pixel; the still view's one lamp
  // at a time still reaches them.
  for (const kind of ['POINT', 'SPOT']) {
    swap(C, 'lights_fragment_begin', `#if ( NUM_${kind}_LIGHTS > 0 ) && defined( RE_Direct )`,
      `#if ( NUM_${kind}_LIGHTS > 0 ) && defined( RE_Direct ) && ( ! defined( LT_OUTSIDE ) || NUM_${kind}_LIGHTS < 3 )`);
  }
  swap(C, 'lights_fragment_begin', 'IncidentLight directLight;', '#ifdef STANDARD\nltPlace( vViewPosition, geometryNormal );\n#endif\nIncidentLight directLight;');
  // A lamp keeps to its own room while the view moves (nothing shades it then).
  swap(C, 'lights_fragment_begin', 'getPointLightInfo( pointLight, geometryPosition, directLight );', `getPointLightInfo( pointLight, geometryPosition, directLight );
		#ifdef STANDARD
		{ vec4 b = ltLampBox[ i ]; vec2 e = min( ltW.xz - b.xy, b.zw - ltW.xz ); directLight.color *= mix( 1.0, smoothstep( - 0.12, 0.02, min( e.x, e.y ) ), ltIn ); }
		#endif`);
  // In the still view the sun stands in for a piece of the sky: in the home that is as strong as the open top lets it in.
  swap(C, 'lights_fragment_begin', 'getDirectionalLightInfo( directionalLight, directLight );', `getDirectionalLightInfo( directionalLight, directLight );
		#ifdef STANDARD
		if ( ltMode.y > 0.5 ) directLight.color *= mix( vec3( 1.0 ), ltSkyIn.rgb * ( 1.0 - ltHome.w ), ltIn );
		#endif`);
  C.fog_pars_fragment = `uniform vec4 ltOut;\n#ifdef STANDARD\nuniform vec4 ltHaze;\nuniform vec4 ltHazeSun;\nuniform vec4 ltSunView;\n#endif\n${C.fog_pars_fragment}`;
  swap(C, 'tonemapping_fragment', 'toneMapping( gl_FragColor.rgb )', 'toneMapping( gl_FragColor.rgb * ( ltWb.x > 0.0 ? ltWb.rgb : vec3( 1.0 ) ) )');
  C.tonemapping_fragment = AIR + C.tonemapping_fragment;
  swap(C, 'tonemapping_pars_fragment', 'vec3 CustomToneMapping( vec3 color ) { return color; }', CURVE);
  C.tonemapping_pars_fragment = `uniform vec4 ltWb;\n${C.tonemapping_pars_fragment}`;
  for (const lib of ['physical', 'standard', 'lambert', 'phong', 'toon', 'basic', 'matcap', 'points', 'dashed', 'sprite', 'shadow', 'normal']) {
    const l = (THREE.ShaderLib as unknown as Record<string, { uniforms: Record<string, THREE.IUniform> } | undefined>)[lib];
    if (l) Object.assign(l.uniforms, lt);
  }
}
