/** lib/building.ts and the layout's building (docs/BUILDING.md, CONTRACT v1.13): OSM outlines, metres, placing. */
import { describe, expect, it } from 'vitest';
import type { Building, HomeLayout, LayoutRoom, Site } from '../../shared/contract';
import {
  BuildingSearchError, buildingFrom, buildingHeights, buildingStatus, cleanBuilding, enuToPlan, findBuildings, floorWords,
  followSite, fromEnu, homeMiddle, joinRings, levelHeightOf, levelsOf, moveHome, osmNumber, outlineSize, overpassQuery,
  parseOverpass, planToEnu, pointInRing, SLAB_M, toEnu, turn, turnHome, turnStep, windowBays, type BuildingCandidate, type P2,
} from '../src/lib/building';
import { setBuilding, setSite } from '../src/lib/layout-edit';
import { DEMO_BUILDING, demoBuildings, demoHomeLayout, DEMO_SITE } from '../src/providers/demo';
import { rebaseLayout, withCleanBuilding } from '../src/state/store';

const SITE: Site = { lat: 48.1, lon: 11.5, northDeg: 30 };
/** Two plan points within `eps` metres (the layout keeps centimetres). */
const near = (a: P2, b: P2, eps = 1e-6) => {
  expect(Math.abs(a[0] - b[0])).toBeLessThan(eps);
  expect(Math.abs(a[1] - b[1])).toBeLessThan(eps);
};
const square = (x0: number, z0: number, x1: number, z1: number): P2[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
const room = (id: string, polygon: P2[]): LayoutRoom => ({ id, name: id, archetype: 'living_room', polygon });

/** A way's shape as Overpass returns it: closed, the first point repeated last. */
const geometry = (ring: P2[]) => [...ring, ring[0]!].map((p) => fromEnu(p, SITE));

describe('one press of Turn', () => {
  const straight: Building = { footprint: square(-15, -6, 21, 7), levels: 5, levelHeight: 3, floor: 2, roof: 'flat', origin: [4, -9] };
  const press = (b: Building, deg: number) => turnHome(b, 0, turnStep(b, deg), [0, 0]).building;
  it('stops where the home stands straight in its building, and goes on from there by whole steps', () => {
    const askew = turnHome(straight, 0, -8, [0, 0]).building; // the compass was 8 degrees off
    expect(turnStep(askew, 5)).toBe(5);
    const nearer = press(askew, 5);
    expect(turnStep(nearer, 5)).toBeCloseTo(3, 1);
    press(nearer, 5).footprint.forEach((p, i) => near(p, straight.footprint[i]! as P2, 0.04));
    expect(turnStep(press(nearer, 5), 5)).toBe(5);
    expect(turnStep(nearer, -5), 'the other way is away from straight').toBe(-5);
  });
  it('does the same to the left, and for a home that stands across its building', () => {
    const b = turnHome(straight, 0, 93, [0, 0]).building;
    expect(turnStep(b, -5)).toBeCloseTo(-3, 1);
  });
});

describe('metres, the plan and north', () => {
  it('turns metres east and north into degrees and back', () => {
    const p = fromEnu([120, -45], SITE);
    near(toEnu(p.lat, p.lon, SITE), [120, -45], 1e-6);
    expect(toEnu(SITE.lat + 0.001, SITE.lon, SITE)[1]).toBeCloseTo(111.32, 1);
  });

  it('puts north where the site says (CONTRACT v1.4): northDeg clockwise from plan up', () => {
    near(enuToPlan([0, 10], 0, [0, 0]), [0, -10]);
    near(enuToPlan([0, 10], 90, [0, 0]), [10, 0]);
    near(enuToPlan([10, 0], 90, [1, 2]), [1, 12]);
    near(planToEnu(enuToPlan([3, -7], 217, [4, 5]), 217, [4, 5]), [3, -7]);
    near(turn([1, 0], 90, [0, 0]), [0, 1]);
  });

  it('knows what is inside an outline and how big it is', () => {
    const ring = square(0, 0, 24, 12).map((p) => turn(p, 33));
    expect(pointInRing(turn([12, 6], 33), ring)).toBe(true);
    expect(pointInRing([-5, -5], ring)).toBe(false);
    near(outlineSize(ring), [24, 12], 1e-6);
  });

  it('finds the middle of the rooms', () => {
    expect(homeMiddle([room('a', square(-5, -4, 1, 4)), room('b', square(1, -4, 5, 2))])).toEqual([0, 0]);
    expect(homeMiddle([])).toEqual([0, 0]);
  });
});

describe('what the map says (Overpass)', () => {
  it('asks for building ways and multipolygons around the pin, with their shapes', () => {
    const q = overpassQuery({ lat: 48.1, lon: 11.5 });
    expect(q).toContain('way["building"](around:60,48.1,11.5)');
    expect(q).toContain('relation["building"]["type"="multipolygon"](around:60,48.1,11.5)');
    expect(q).toMatch(/out tags geom;$/);
  });

  it('reads OpenStreetMap numbers, never feet', () => {
    expect(osmNumber('6')).toBe(6);
    expect(osmNumber('18.5 m')).toBe(18.5);
    expect(osmNumber('5;6')).toBe(5);
    expect(osmNumber("60'")).toBeNull();
    expect(osmNumber('tall')).toBeNull();
    expect(osmNumber(6)).toBeNull();
  });

  it('joins a ring cut into pieces, either way round', () => {
    const a = { lat: 0, lon: 0 }, b = { lat: 0, lon: 1 }, c = { lat: 1, lon: 1 }, d = { lat: 1, lon: 0 };
    const rings = joinRings([[a, b], [d, c, b], [d, a], [c]]);
    expect(rings).toHaveLength(1);
    expect(rings[0]).toEqual([a, b, c, d, a]);
    expect(joinRings([[a, b, c]])).toEqual([]);
  });

  it('lists the building under the pin first, then the nearest; broken ones are left out', () => {
    const body = {
      elements: [
        { type: 'way', id: 2, tags: { building: 'yes' }, geometry: geometry(square(40, 40, 60, 60)) },
        {
          type: 'way', id: 1, geometry: geometry(square(-10, -8, 14, 6)),
          tags: { building: 'apartments', 'building:levels': '6', height: '20', 'roof:shape': 'gabled', 'roof:height': '2', 'addr:street': 'Example Street', 'addr:housenumber': '12' },
        },
        { type: 'way', id: 3, tags: {}, geometry: geometry(square(20, 0, 30, 10)) },
        { type: 'way', id: 4, geometry: [{ lat: 1, lon: 'x' }] },
        { type: 'node', id: 5 },
        { type: 'way', id: 6, geometry: geometry([[0, 0], [1, 0], [0, 1]]) }, // half a square metre: not a building
        null,
      ],
    };
    const found = parseOverpass(body, SITE);
    expect(found.map((c) => c.osmId)).toEqual(['way/1', 'way/3', 'way/2']);
    const [home] = found;
    expect(home).toMatchObject({ name: 'Example Street 12', levels: 6, height: 20, roof: 'pitched', roofHeight: 2, holes: [] });
    expect(home!.ring).toHaveLength(4);
    near(home!.ring[0]!, [-10, -8], 1e-3);
    expect(found[1]).toMatchObject({ name: null, levels: null, roof: 'flat' });
    expect(parseOverpass({ nope: 1 }, SITE)).toEqual([]);
    expect(parseOverpass(null, SITE)).toEqual([]);
  });

  it('reads a block with a courtyard: the largest outer ring and the inner rings in it', () => {
    const outer = square(-20, -20, 20, 20);
    const body = {
      elements: [{
        type: 'relation', id: 9, tags: { type: 'multipolygon', building: 'yes', name: 'The Block' },
        members: [
          { type: 'way', role: 'outer', geometry: geometry(outer).slice(0, 3) },
          { type: 'way', role: 'outer', geometry: geometry(outer).slice(2) },
          { type: 'way', role: 'outer', geometry: geometry(square(100, 100, 101, 102)) },
          { type: 'way', role: 'inner', geometry: geometry(square(-5, -5, 5, 5)) },
          { type: 'way', role: 'inner', geometry: geometry(square(50, 50, 52, 52)) },
        ],
      }],
    };
    const [block] = parseOverpass(body, SITE);
    expect(block).toMatchObject({ osmId: 'relation/9', name: 'The Block' });
    expect(block!.ring).toHaveLength(4);
    expect(block!.holes).toHaveLength(1);
  });

  it('asks Overpass with a form POST, and says why it could not', async () => {
    let sent: RequestInit | undefined;
    const ok = (async (_url: string, init: RequestInit) => { sent = init; return new Response(JSON.stringify({ elements: [] })); }) as unknown as typeof fetch;
    expect(await findBuildings(SITE, { fetch: ok })).toEqual([]);
    expect(sent!.method).toBe('POST');
    expect(String(sent!.body)).toContain(encodeURIComponent('around:60,48.1,11.5'));
    expect(sent!.credentials).toBe('omit');

    const busy = (async () => new Response('busy', { status: 429 })) as unknown as typeof fetch;
    await expect(findBuildings(SITE, { fetch: busy })).rejects.toBeInstanceOf(BuildingSearchError);
    const down = (async () => { throw new TypeError('network'); }) as unknown as typeof fetch;
    await expect(findBuildings(SITE, { fetch: down })).rejects.toMatchObject({ kind: 'failed' });
    const html = (async () => new Response('<html>')) as unknown as typeof fetch;
    await expect(findBuildings(SITE, { fetch: html })).rejects.toMatchObject({ kind: 'failed' });
  });
});

const candidate = (extra: Partial<BuildingCandidate> = {}): BuildingCandidate => ({
  osmId: 'way/1', name: null, ring: square(-10, -8, 14, 6), holes: [], levels: 6, height: null, roof: 'flat', roofHeight: null, ...extra,
});

describe('from the map to the layout', () => {
  it('starts the floors from the map, or its height, or asks', () => {
    expect(levelsOf(candidate())).toBe(6);
    expect(levelsOf(candidate({ levels: null, height: 14 }))).toBe(5);
    expect(levelsOf(candidate({ levels: null }))).toBeNull();
    expect(levelHeightOf(candidate({ height: 20 }), 6)).toBe(3.33);
    expect(levelHeightOf(candidate({ height: 60 }), 6)).toBe(3); // 10 m floors: not believable
    expect(levelHeightOf(candidate({ height: 21, roof: 'pitched', roofHeight: 3 }), 6)).toBe(3);
  });

  it('puts the pin at the middle of the home and turns the outline by north', () => {
    const b = buildingFrom(candidate({ roof: 'pitched', holes: [square(-2, -2, 2, 2)] }), { northDeg: 90, at: [1, 2], levels: 6, floor: 9 });
    expect(b.origin).toEqual([1, 2]);
    near(b.footprint[0]!, enuToPlan([-10, -8], 90, [1, 2]), 1e-2);
    expect(b.holes).toHaveLength(1);
    expect(b).toMatchObject({ levels: 6, floor: 5, levelHeight: 3, roof: 'pitched', roofHeight: 3, osmId: 'way/1' });
    expect(buildingFrom(candidate(), { northDeg: 0, at: [0, 0], levels: 2, floor: 0 })).not.toHaveProperty('roofHeight');
  });

  it('moving the home moves the building the other way on the plan', () => {
    const b = buildingFrom(candidate(), { northDeg: 0, at: [0, 0], levels: 6, floor: 2 });
    const moved = moveHome(b, 0, 2, 1); // the home 2 m east and 1 m north
    near(moved.footprint[0]!, [b.footprint[0]![0] - 2, b.footprint[0]![1] + 1], 1e-6);
    near(moved.origin, [-2, 1], 1e-6);
  });

  it('turning the home keeps the building where it is in the world, and turns north back', () => {
    const rooms = [room('a', square(-3, -2, 3, 2))];
    const b = buildingFrom(candidate(), { northDeg: 30, at: homeMiddle(rooms), levels: 6, floor: 2 });
    const t = turnHome(b, 30, 15, homeMiddle(rooms));
    expect(t.northDeg).toBe(15);
    // The building's outline in the world (metres around the site) is unchanged …
    t.building.footprint.forEach((p, i) => near(planToEnu(p, t.northDeg, t.building.origin), planToEnu(b.footprint[i]!, 30, b.origin), 1e-2));
    // … and the home's corner moved in the world.
    const was = planToEnu([3, 2], 30, b.origin), now = planToEnu([3, 2], t.northDeg, t.building.origin);
    expect(Math.hypot(was[0] - now[0], was[1] - now[1])).toBeGreaterThan(0.5);
  });

  it('follows the site: a moved pin keeps the photo under the outline', () => {
    const b = buildingFrom(candidate(), { northDeg: 30, at: [0, 0], levels: 6, floor: 2 });
    const to = { ...SITE, lat: SITE.lat + 0.0001, lon: SITE.lon - 0.0002 };
    const f = followSite(b, SITE, to, [0, 0]);
    expect(f.footprint).toEqual(b.footprint);
    // A corner's place on the earth, read from the new pin, is the same place as before.
    const before = planToEnu(b.footprint[2]!, 30, b.origin);
    const earth = fromEnu(before, SITE);
    near(planToEnu(f.footprint[2]!, 30, f.origin), toEnu(earth.lat, earth.lon, to), 2e-2);
  });
});

describe('the layout keeps the building in step', () => {
  const layout = (): HomeLayout => ({ ...demoHomeLayout() });

  it('a north turned elsewhere turns the building about the home', () => {
    const l = layout();
    const next = setSite(l, { northDeg: DEMO_SITE.northDeg + 10 });
    expect(next.building).not.toEqual(l.building);
    next.building!.footprint.forEach((p, i) => near(planToEnu(p, next.site!.northDeg, next.building!.origin), planToEnu(l.building!.footprint[i]!, l.site!.northDeg, l.building!.origin), 1e-2));
    expect(setSite(l, { lat: DEMO_SITE.lat }).building).toBe(l.building); // nothing changed
  });

  it('setBuilding keeps the building with its north, needs a site, and null removes it', () => {
    const l = layout();
    const b = { ...DEMO_BUILDING, floor: 1 };
    const next = setBuilding(l, b, 200);
    expect(next.building).toEqual(b);
    expect(next.site!.northDeg).toBe(200);
    expect(setBuilding({ ...l, site: undefined }, b)).toEqual({ ...l, site: undefined });
    expect(setBuilding(next, null)).not.toHaveProperty('building');
    const bare = setBuilding(next, null);
    expect(setBuilding(bare, null)).toBe(bare);
  });

  it('reads back only a building it can draw, with only its own keys', () => {
    expect(cleanBuilding({ ...DEMO_BUILDING, name: 'Example Street 12' })).toEqual(DEMO_BUILDING);
    for (const bad of [
      null, [], { ...DEMO_BUILDING, floor: 6 }, { ...DEMO_BUILDING, levels: 0 }, { ...DEMO_BUILDING, levelHeight: 1 },
      { ...DEMO_BUILDING, footprint: [[0, 0], [1, 1]] }, { ...DEMO_BUILDING, roof: 'dome' }, { ...DEMO_BUILDING, roofHeight: 2 },
      { ...DEMO_BUILDING, origin: [0, 2000] }, { ...DEMO_BUILDING, osmId: 'node/1' }, { ...DEMO_BUILDING, holes: [[[0, 0]]] },
    ]) expect(cleanBuilding(bad)).toBeUndefined();
    const l = layout();
    expect(withCleanBuilding({ ...l, building: { broken: true } as unknown as Building })).not.toHaveProperty('building');
    expect(withCleanBuilding(l).building).toEqual(DEMO_BUILDING);
  });

  it('a building chosen on this device survives a save conflict', () => {
    const base = layout();
    const { building: _b, ...withoutBuilding } = base;
    const local = { ...withoutBuilding, building: { ...DEMO_BUILDING, floor: 2 } };
    const fresh = { ...base, name: 'Renamed elsewhere', version: 3 };
    const merged = rebaseLayout(base, local, fresh);
    expect(merged.building).toEqual(local.building);
    expect(merged.name).toBe('Renamed elsewhere');
    expect(rebaseLayout(base, base, { ...fresh, building: { ...DEMO_BUILDING, floor: 4 } }).building!.floor).toBe(4);
  });

  it('the demo offers its made-up block and a neighbour, and picking the block gives the demo building back', () => {
    const [block, neighbour] = demoBuildings(DEMO_SITE);
    expect(block!.name).toBe('Demo block');
    expect(neighbour!.levels).toBeNull();
    const again = buildingFrom(block!, { northDeg: DEMO_SITE.northDeg, at: [...DEMO_BUILDING.origin], levels: 6, floor: 3 });
    again.footprint.forEach((p, i) => near(p, DEMO_BUILDING.footprint[i]!, 1e-2));
  });
});

describe('how it is drawn', () => {
  it('counts the floors from the home slab, so the home never moves', () => {
    const h = buildingHeights({ ...DEMO_BUILDING, floor: 3, levels: 6, levelHeight: 3 });
    // Six floors: the ground floor is 1.3 floors tall, so the ground lies 0.9 m lower and the eaves too.
    expect(h.groundFloor).toBeCloseTo(3.9);
    expect(h.ground).toBeCloseTo(-SLAB_M - 9.9);
    expect(h.below).toEqual([h.ground, -SLAB_M]);
    expect(h.home).toEqual([-SLAB_M, -SLAB_M + 3]);
    expect(h.above![1]).toBeCloseTo(h.ground + 18.9);
    // A home on the ground floor of a tall building has the tall floor; two floors or fewer keep every floor alike.
    const low = buildingHeights({ ...DEMO_BUILDING, floor: 0, levels: 4, levelHeight: 3 });
    expect(low.home[1]).toBeCloseTo(-SLAB_M + 3.9);
    expect(low.eaves).toBeCloseTo(-SLAB_M + 12.9);
    expect(buildingHeights({ ...DEMO_BUILDING, floor: 1, levels: 2, levelHeight: 3 }).groundFloor).toBe(3);
    expect(h.top).toBe(h.eaves);
    const ground = buildingHeights({ ...DEMO_BUILDING, floor: 0, levels: 1, roof: 'pitched', roofHeight: 2 });
    expect(ground.below).toBeNull();
    expect(ground.above).toBeNull();
    expect(ground.top).toBeCloseTo(ground.eaves + 2);
  });

  it('gives a window to every 3 m of wall, none to a short one', () => {
    expect(windowBays(1)).toBe(0);
    expect(windowBays(1.6)).toBe(1);
    expect(windowBays(12.4)).toBe(4);
  });

  it('says the floor in plain words', () => {
    expect(floorWords(0)).toBe('On the ground floor');
    expect(floorWords(1)).toBe('1 floor up');
    expect(floorWords(3)).toBe('3 floors up');
    expect(buildingStatus(DEMO_BUILDING)).toBe("6 floors · you're 3 floors up");
    expect(buildingStatus({ ...DEMO_BUILDING, levels: 1, floor: 0 })).toBe("1 floor · you're on the ground floor");
  });
});
