/** engine/light/quick.ts: the simple first picture of a first visit (docs/LIVE-SUN.md "A first visit"). */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { seeThrough } from '../src/engine/house/material';
import { quickLight, QuickLook } from '../src/engine/light/quick';
import { installLight } from '../src/engine/light/shaders';
import type { SkyView } from '../src/engine/light/sky';

function sky(): SkyView {
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1), new THREE.ShaderMaterial({ vertexShader: 'void main() {}' }));
  return { dome, resting: false, flatSky: new THREE.Color(1, 1, 1), groundLight: new THREE.Color(0.1, 0.1, 0.1), horizon: new THREE.Color(0.5, 0.5, 0.5), toward: (_: THREE.Vector3, to: THREE.Color) => to.set(0.2, 0.3, 0.4) } as unknown as SkyView;
}

describe('the simple first picture', () => {
  it('shows every thing in its own colour with a small stand-in, and puts everything back', () => {
    const scene = new THREE.Scene(), s = sky(), chair = new THREE.MeshStandardMaterial({ color: '#c04020', roughness: 0.4 }), glow = new THREE.ShaderMaterial(), veil = new THREE.MeshBasicMaterial({ colorWrite: false });
    chair.normalMap = new THREE.Texture();
    const one = new THREE.Mesh(new THREE.BoxGeometry(), chair), two = new THREE.Mesh(new THREE.BoxGeometry(), glow), three = new THREE.Mesh(new THREE.BoxGeometry(), veil);
    scene.add(s.dome, one, two, three);
    const quick = new QuickLook({} as THREE.WebGLRenderer, scene, s);
    quick.with(() => {
      const m = one.material as unknown as THREE.MeshLambertMaterial;
      expect(m).toBeInstanceOf(THREE.MeshLambertMaterial);
      expect(m.color.getHexString()).toBe('c04020');
      expect(m.normalMap).toBeNull();
      expect(two.layers.mask).toBe(0); // what shines by a shader of its own waits for the full look
      expect(three.material).toBe(veil); // what only hides things still does
      expect(s.resting).toBe(true); // no map of the sky's light is made for it
    });
    expect([one.material, two.material, three.material]).toEqual([chair, glow, veil]);
    expect(two.layers.mask).toBe(1);
    expect(s.resting).toBe(false);
  });

  it('puts everything back when drawing fails, and follows what changes between two pictures', () => {
    const scene = new THREE.Scene(), s = sky(), wall = new THREE.MeshStandardMaterial({ color: '#ffffff' }), mesh = new THREE.Mesh(new THREE.BoxGeometry(), wall);
    scene.add(mesh);
    const quick = new QuickLook({} as THREE.WebGLRenderer, scene, s);
    expect(() => quick.with(() => { throw new Error('lost'); })).toThrow('lost');
    expect(mesh.material).toBe(wall);
    wall.transparent = true; wall.opacity = 0.3; wall.color.set('#102030');
    quick.with(() => {
      const m = mesh.material as unknown as THREE.MeshLambertMaterial;
      expect([m.transparent, m.opacity, m.color.getHexString()]).toEqual([true, 0.3, '102030']);
    });
  });

  it('finds its places in three.js\'s own shader text', () => {
    const { fragmentShader } = THREE.ShaderLib.lambert, s = { uniforms: {}, fragmentShader, vertexShader: '' } as unknown as THREE.WebGLProgramParametersWithUniforms;
    for (const part of ['#include <color_fragment>', '#include <lights_fragment_begin>', '#include <tonemapping_fragment>']) expect(fragmentShader).toContain(part);
    quickLight(s);
    expect(s.fragmentShader).not.toContain('#include <lights_fragment_begin>');
    expect(s.fragmentShader).toContain('ltPlanMap');
    expect(s.fragmentShader).toContain('quFar, gl_FragColor.rgb');
    // Colours at the corners may have a fourth number: without `.rgb` that shader could not be built, and what has them was missing.
    expect(s.fragmentShader).toContain('diffuseColor.rgb = vColor.rgb - 2.0');
  });
});

describe('fewer and shorter shaders for the full look', () => {
  it('goes round the lamps in one short loop where none throws a shadow, and passes over those that are off', () => {
    installLight();
    const text = THREE.ShaderChunk.lights_fragment_begin, short = text.slice(text.indexOf('#else', text.indexOf('NUM_POINT_LIGHT_SHADOWS > 0')));
    expect(text).toContain('#if NUM_POINT_LIGHT_SHADOWS > 0');
    expect(short).toContain('if ( pointLight.color == vec3( 0.0 ) ) continue;');
  });

  it('keeps one shader for a wall that turns see-through: never what three.js calls opaque', () => {
    const m = new THREE.MeshStandardMaterial();
    for (const on of [false, true, false]) {
      seeThrough(m, on);
      expect(m.transparent).toBe(on);
      expect(m.transparent === false && m.blending === THREE.NormalBlending).toBe(false);
    }
  });
});
