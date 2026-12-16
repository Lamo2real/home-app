import type { HomeLayout, Site } from '../../shared/contract';
import demoLayout from '../src/engine/demo-layout.json';
import type { Provider } from '../src/providers/types';
import { Store } from '../src/state/store';
import { FakeHue } from './fake-provider';

/** A booted store on `p`, hidden so no polling loop runs: tests refresh by hand. */
export async function bootStore(p: Provider) {
  const s = new Store(p);
  s.setVisible(false);
  await s.boot();
  return s;
}

/** The demo layout as a saved one (v1, with `site` if given). */
export const storedDemo = (site: Site | null): HomeLayout =>
  ({ ...(structuredClone(demoLayout) as HomeLayout), version: 1, placeholder: false, ...(site ? { site } : {}) });

/** A booted, hidden store on a fake linked bridge holding the demo layout (with `site` if given). */
export async function hueStore(site: Site | null) {
  const p = new FakeHue();
  p.stored = storedDemo(site);
  return { s: await bootStore(p), p };
}
