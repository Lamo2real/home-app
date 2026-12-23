/** A made-up answer of the map's server (docs/STREET.md "From the map"): the sample street, told as OpenStreetMap would. */
import { demoStreet } from '../src/engine/street/demo';
import { fromEnu, type P2 } from '../src/lib/building';
import type { StreetSpec } from '../src/lib/street-spec';

type Site = { lat: number; lon: number };
/** Words that must never end up in a street: names and addresses are nobody's business. */
export const PRIVATE_WORDS = ['Made-up name', 'Made-up road', '12B', 'PC-4711'];

export function mapAnswer(site: Site, street: StreetSpec = demoStreet()): { elements: object[] } {
  const at = (p: P2) => fromEnu(p, site), ring = (r: P2[]) => [...r, r[0]!].map(at);
  const who = { name: PRIVATE_WORDS[0], 'addr:street': PRIVATE_WORDS[1], 'addr:housenumber': PRIVATE_WORDS[2], 'addr:postcode': PRIVATE_WORDS[3] };
  let id = 1000;
  const way = (geometry: object[], tags: object, own?: number) => ({ type: 'way', id: own ?? id++, tags, geometry }), node = (p: P2, tags: object) => ({ type: 'node', id: id++, tags, ...at(p) });
  return { elements: [
    ...(street.home ? [way(ring(street.home.outline), { building: 'apartments', 'building:levels': '7', ...who }, 1)] : []),
    ...street.houses.map((h) => {
      const tags = { building: h.windows.floors < 3 ? 'house' : 'apartments', 'building:levels': String(h.windows.floors || 1), 'roof:shape': { flat: 'flat', pitched: 'gabled', hipped: 'hipped', mansard: 'mansard' }[h.roof.kind], ...who };
      return h.holes.length ? { type: 'relation', id: id++, tags: { type: 'multipolygon', ...tags }, members: [{ role: 'outer', geometry: ring(h.outline) }, ...h.holes.map((r) => ({ role: 'inner', geometry: ring(r) }))] } : way(ring(h.outline), tags);
    }),
    ...street.far.filter((f) => Math.hypot(...f.ring[0]!) < 700).map((f) => way(ring(f.ring), { building: 'yes', 'building:levels': String(Math.round((f.top - f.base) / 3.2)) })),
    ...street.streets.map((s) => way(s.line.map(at), { highway: s.width > 8.5 ? 'secondary' : s.width >= 5 ? 'residential' : 'footway', ...(s.paving === 'setts' ? { surface: 'sett' } : {}), name: PRIVATE_WORDS[1] })),
    way(street.streets[0]!.line.map(at), { highway: 'service', tunnel: 'yes', layer: '-1' }),
    ...street.areas.map((a) => way(ring(a.ring), a.kind === 'grass' ? { leisure: 'park', name: PRIVATE_WORDS[0] } : a.kind === 'water' ? { natural: 'water' } : { leisure: 'playground' })),
    ...street.trees.slice(0, 60).map((t) => node(t.at, { natural: 'tree', ...(t.kind === 'pine' ? { leaf_type: 'needleleaved' } : {}) })),
    ...street.crossings.map((c) => node(c.at, { highway: 'crossing', crossing: 'zebra' })),
    ...street.things.filter((t) => t.kind === 'bench' || t.kind === 'bin' || t.kind === 'stand').map((t) => node(t.at, { amenity: { bench: 'bench', bin: 'waste_basket', stand: 'bicycle_parking' }[t.kind as 'bench'] })),
  ] };
}
