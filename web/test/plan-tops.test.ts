import { describe, expect, it } from 'vitest';
import demo from '../src/engine/demo-layout.json';
import { FURNITURE_CATALOG } from '../src/lib/catalog';
import tops from '../src/lib/plan-tops.json';
import { planTops } from '../src/lib/plan-tops';
import { fmtLen } from '../src/ui/plan/viewport';
import { asset, assetsIn, sha256 } from './files';

const files = new Set(assetsIn('plan').map((f) => `/assets/plan/${f}`));

describe('the Plan shows the same pieces as the 3D home', () => {
  it('has a picture for every kind in the list and every piece of the demo home', () => {
    for (const f of [...FURNITURE_CATALOG, ...demo.furniture]) {
      const [w, , d] = f.size as [number, number, number], tops = planTops(f.kind, w, d);
      expect(tops, f.kind).not.toBeNull();
      for (const t of tops!) expect(files.has(t.url), t.url).toBe(true);
    }
  });

  it('ships every picture it lists and no other, each named by its content', () => {
    expect(assetsIn('plan').sort()).toEqual(tops.map((t) => t.file).sort());
    for (const t of tops) expect(t.file).toBe(`${t.key}.${sha256(asset(`plan/${t.file}`)).slice(0, 8)}.webp`);
  });

  it('never squeezes a piece into a shape it does not have: the drawing stays then', () => {
    expect(planTops('sofa', 5, 0.6)).toBeNull();
    expect(planTops('spaceship', 1, 1)).toBeNull();
    expect(planTops('chair', 0, 0.5)).toBeNull();
  });

  it('puts the sink and the hob where the 3D home has them, and a desk gets its own chair', () => {
    const [top, sink, hob] = planTops('counter', 2.4, 0.62, { sink: -0.5, hob: 0.6 })!;
    expect(top!.w).toBe(2.4);
    expect([sink!.x, hob!.x]).toEqual([-0.5, 0.6]);
    expect(planTops('chair', 0.55, 0.55, { atDesk: true })![0]!.url).not.toBe(planTops('chair', 0.55, 0.55)![0]!.url);
  });
});

describe('lengths on the Plan', () => {
  it('say their unit and stay exact to the centimetre', () => {
    expect([10.4, 7.6, 3.47, 1, 0.81, 0.996, 0].map(fmtLen)).toEqual(['10.4 m', '7.6 m', '3.47 m', '1 m', '81 cm', '1 m', '0 cm']);
  });
});
