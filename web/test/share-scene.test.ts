import { describe, expect, it } from 'vitest';
import type { AppScene, SharedScene } from '../../shared/contract';
import { fromShared, readShare, sharedScene, shareLink } from '../src/lib/share-scene';

const scene: AppScene = { id: 'mode-secret', name: 'Påske 🌼', builtIn: false, swatch: '#ffcc00' };
const lit = { on: true, brightness: 80, xy: { x: 0.17, y: 0.32 } };
const hashOf = (link: string) => link.slice(link.indexOf('#'));
const code = (v: unknown) => `#share=${btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(v)))).replace(/\+/g, '-').replace(/\//g, '_')}`;

describe('a scene in a link (docs/MODES.md "Share")', () => {
  it('carries the name and the colours, and no id of anything', () => {
    const shared = sharedScene(scene, [{ on: false }, lit, lit, { on: true, brightness: 10, mirek: 400 }]);
    expect(shared.targets).toEqual([lit, { on: true, brightness: 10, mirek: 400 }]);
    const link = shareLink(shared, 'https://example.test');
    expect(link).toMatch(/^https:\/\/example\.test\/scenes#share=[A-Za-z0-9_-]+$/);
    expect(atob(link.split('=')[1]!.replace(/-/g, '+').replace(/_/g, '/'))).not.toContain('mode-secret');
    expect(readShare(hashOf(link))).toEqual(shared);
  });

  it('a scene that is dark stays dark', () => {
    expect(sharedScene(scene, [{ on: false }, { on: false }]).targets).toEqual([{ on: false }]);
  });

  it('hands the colours round the lamps here', () => {
    const got = fromShared({ v: 1, name: 'Two', swatch: '#ffffff', targets: [lit, { on: true, brightness: 10, mirek: 400 }] }, ['x', 'y', 'z'], 'mode-new');
    expect(got).toMatchObject({ id: 'mode-new', name: 'Two', builtIn: false });
    expect(Object.values(got.lights!).map((t) => t.brightness)).toEqual([80, 10, 80]);
  });

  it('refuses anything that is not a good one', () => {
    const good: SharedScene = { v: 1, name: 'A', swatch: '#ffffff', targets: [lit] };
    expect(readShare(code(good))).toEqual(good);
    for (const bad of [
      '', '#share=', '#share=!!!', '#other=abc', code(null), code({ ...good, v: 2 }), code({ ...good, name: '  ' }),
      code({ ...good, targets: [] }), code({ ...good, targets: Array(21).fill(lit) }), code({ ...good, targets: [{ on: 'yes' }] }),
      code({ ...good, targets: [{ on: true, brightness: 101 }] }), code({ ...good, targets: [{ on: true, mirek: 100 }] }),
      code({ ...good, targets: [{ on: true, xy: { x: 2, y: 0 } }] }), code({ ...good, targets: [{ on: true, gradient: { points: [lit.xy] } }] }),
      `#share=${'a'.repeat(9000)}`,
    ]) expect(readShare(bad), bad.slice(0, 40)).toBeNull();
  });

  it('keeps only what Lumen knows, and a bad swatch becomes a warm one', () => {
    const got = readShare(code({ v: 1, name: 'A', swatch: 'url(http://x)', extra: 1, targets: [{ on: true, brightness: 5, id: 'lamp', effect: { name: 'candle', speed: 9 } }] }));
    expect(got).toEqual({ v: 1, name: 'A', swatch: '#ffc98a', targets: [{ on: true, brightness: 5, effect: { name: 'candle' } }] });
  });
});
