/**
 * A plain sky for a street that stands in a scene without one (docs/STREET.md "The sky"): the haze's own colour over
 * the roofs, deeper overhead, a pale glow of the town at night. A real sky in the scene takes its place.
 */
import * as THREE from 'three';

export function skyDome(): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false,
    uniforms: { stHaze: { value: new THREE.Color() }, stZenith: { value: new THREE.Color() }, stNight: { value: 0 } },
    vertexShader: 'varying vec3 vD; void main() { vD = position; vec4 p = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0); gl_Position = p.xyww; }',
    fragmentShader: /* glsl */ `
varying vec3 vD; uniform vec3 stHaze; uniform vec3 stZenith; uniform float stNight;
float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec3 d = normalize(vD); float up = max(d.y, 0.0);
  vec3 c = mix(stHaze, stZenith, pow(up, 0.55));
  // Eight-bit screens show a smooth sky in steps: a grain finer than one step hides them.
  c *= 1.0 + (h(gl_FragCoord.xy) - 0.5) * 0.018;
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), m);
  mesh.name = 'street-sky'; mesh.frustumCulled = false; mesh.renderOrder = -900; mesh.raycast = () => {};
  return mesh;
}
