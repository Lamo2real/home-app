import type { HomeLayout, Site } from '../../shared/contract';
import demoLayout from '../src/engine/demo-layout.json';
import { Store } from '../src/state/store';
import { FakeHue } from './fake-provider';

/** A booted, hidden store on a fake linked bridge holding the demo layout (with `site` if given). */
export async function hueStore(site: Site | null) {
  const p = new FakeHue();
  p.stored = { ...(structuredClone(demoLayout) as HomeLayout), version: 1, placeholder: false, ...(site ? { site } : {}) };
  const s = new Store(p);
  s.setVisible(false);
  await s.boot();
  return { s, p };
}
