/** lib/aerial.ts: which photo tiles cover the area around the home (docs/BUILDING.md "How it is drawn"). */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ZOOM, edgeFade, findImagerySource, IMAGERY_CREDIT, IMAGERY_IDENTIFY, IMAGERY_URL, MAX_TILES, OUTER_RADIUS_M, TILE_BUDGET, INNER_MAX_M, parseSource, photoLayers,
  photoZoom, pixelMetres, tileGrid, tilesFor, tileUrl,
} from '../src/lib/aerial';

describe('the photo from above (docs/BUILDING.md "How it is drawn")', () => {
  it('names an Esri World Imagery tile by zoom, row and column', () => {
    expect(IMAGERY_URL.startsWith('https://server.arcgisonline.com/')).toBe(true);
    expect(tileUrl(18, 140_000, 76_000)).toBe('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/18/76000/140000');
  });

  it('covers the whole area around the site, in metres east and north of it', () => {
    for (const site of [{ lat: 48.1, lon: 11.5 }, { lat: -33.9, lon: 151.2 }, { lat: 0.01, lon: -0.01 }]) {
      const g = tileGrid(site, 120, 18);
      expect(g.west).toBeLessThanOrEqual(-120);
      expect(g.east).toBeGreaterThanOrEqual(120);
      expect(g.south).toBeLessThanOrEqual(-120);
      expect(g.north).toBeGreaterThanOrEqual(120);
      expect((g.x1 - g.x0 + 1) * (g.y1 - g.y0 + 1)).toBeLessThanOrEqual(MAX_TILES);
    }
  });

  it('asks a lower zoom rather than more than 25 tiles', () => {
    const g = tileGrid({ lat: 48.1, lon: 11.5 }, 250, 19);
    expect(g.z).toBeLessThan(19);
    expect((g.x1 - g.x0 + 1) * (g.y1 - g.y0 + 1)).toBeLessThanOrEqual(MAX_TILES);
    // At zoom 18 one tile is about 100 m across at this latitude: a 240 m area needs 3 to 4 across.
    const close = tileGrid({ lat: 48.1, lon: 11.5 }, 120, 18);
    expect(close.z).toBe(18);
    expect(close.x1 - close.x0 + 1).toBeGreaterThanOrEqual(3);
  });

  it('a layer may ask for more tiles than the default', () => {
    const g = tileGrid({ lat: 48.1, lon: 11.5 }, 110, 19, 64);
    expect(g.z).toBe(19);
    expect((g.x1 - g.x0 + 1) * (g.y1 - g.y0 + 1)).toBeGreaterThan(MAX_TILES);
    expect((g.x1 - g.x0 + 1) * (g.y1 - g.y0 + 1)).toBeLessThanOrEqual(64);
  });

  it('credits Esri as its item page does today (no more "Maxar")', () => {
    expect(IMAGERY_CREDIT).toBe('Photo: Esri, Vantor, Earthstar Geographics, and the GIS User Community');
    expect(IMAGERY_CREDIT).not.toMatch(/Maxar/);
  });

  it('asks for zoom 19 only where Esri\'s own photo is finer than a zoom 18 pixel (about 0.3 m at 59° N)', () => {
    expect(pixelMetres(59.3, 18)).toBeCloseTo(0.3, 1);
    expect(photoZoom(59.3, { resolution: 0.5, maxZoom: 19 })).toBe(18); // a 50 cm satellite photo: 19 only upscales
    expect(photoZoom(59.3, { resolution: 0.3, maxZoom: 19 })).toBe(18);
    expect(photoZoom(59.3, { resolution: 0.25, maxZoom: 19 })).toBe(19);
    expect(photoZoom(48.25, { resolution: 0.075, maxZoom: 21 })).toBe(19); // never past 19
    expect(photoZoom(48.25, { resolution: 0.075, maxZoom: 18 })).toBe(18); // never past what Esri has
    expect(photoZoom(10, { resolution: 2.4, maxZoom: 19 })).toBe(17); // never coarser than 17
    expect(photoZoom(59.3, null)).toBe(DEFAULT_ZOOM);
  });

  it('reads Esri\'s source table, and nothing that is not one', () => {
    const body = { results: [{ attributes: { 'RESOLUTION (M)': '0.5', MaxMapLevel: '19', SOURCE: 'Vantor' } }] };
    expect(parseSource(body)).toEqual({ resolution: 0.5, maxZoom: 19 });
    for (const bad of [null, {}, { results: 'x' }, { results: [{ attributes: { 'RESOLUTION (M)': 'n/a', MaxMapLevel: 19 } }] }]) expect(parseSource(bad)).toBeNull();
  });

  it('asks Esri about the point to 4 decimals, without credentials, and gives up quietly', async () => {
    const asked: { url: string; init?: RequestInit }[] = [];
    const ok = (async (url: string, init?: RequestInit) => {
      asked.push({ url, init });
      return new Response(JSON.stringify({ results: [{ attributes: { 'RESOLUTION (M)': 0.15, MaxMapLevel: 20 } }] }));
    }) as unknown as typeof fetch;
    expect(await findImagerySource({ lat: 46.512345, lon: 8.256789 }, { fetch: ok })).toEqual({ resolution: 0.15, maxZoom: 20 });
    const u = new URL(asked[0]!.url);
    expect(`${u.origin}${u.pathname}`).toBe(IMAGERY_IDENTIFY);
    expect(u.searchParams.get('geometry')).toBe('8.2568,46.5123');
    expect(asked[0]!.init?.credentials).toBe('omit');
    const down = (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch;
    expect(await findImagerySource({ lat: 46.5, lon: 8.25 }, { fetch: down })).toBeNull();
    const busy = (async () => new Response('busy', { status: 503 })) as unknown as typeof fetch;
    expect(await findImagerySource({ lat: 46.5, lon: 8.25 }, { fetch: busy })).toBeNull();
    const slow = ((_: string, init?: RequestInit) => new Promise<Response>((_r, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    })) as unknown as typeof fetch;
    expect(await findImagerySource({ lat: 46.5, lon: 8.25 }, { fetch: slow, timeoutMs: 10 })).toBeNull();
  });

  it('lays a sharp layer round the building as wide as its tiles allow, and a wide one under it at zoom 17', () => {
    const site = { lat: 59.33, lon: 18.07 };
    const small = { west: -20, east: 20, south: -15, north: 15 };
    const [inner, outer] = photoLayers(site, small, 19, 'desktop');
    // Far more than the building's half-diagonal plus 40 m: grown until the 64 tiles are spent.
    expect(inner.zoom).toBe(19);
    expect(inner.radius).toBeGreaterThanOrEqual(120);
    expect(tilesFor(site, inner.radius, 19)).toBeLessThanOrEqual(64);
    expect(tilesFor(site, inner.radius + 10, 19)).toBeGreaterThan(64);
    // The wide layer is one zoom coarser, 17 at the least.
    expect(outer).toMatchObject({ radius: OUTER_RADIUS_M, zoom: 17, center: [0, 0] });
    expect(tilesFor(site, outer.radius, outer.zoom)).toBeLessThanOrEqual(outer.maxTiles);
    expect(inner.maxTiles + outer.maxTiles).toBeLessThanOrEqual(TILE_BUDGET.desktop.pool);
    // A phone keeps the wide layer at 17 too, spending fewer tiles on the sharp one; the low path 16 and 18.
    const [pin, pout] = photoLayers(site, small, 19, 'phone');
    expect(pout.zoom).toBe(17);
    expect(pin.radius).toBeGreaterThanOrEqual(60);
    expect(tilesFor(site, pin.radius, 19) + tilesFor(site, pout.radius, 17)).toBeLessThanOrEqual(TILE_BUDGET.phone.pool);
    expect(photoLayers(site, small, 19, 'low')[0].zoom).toBe(18);
    expect(photoLayers(site, small, 19, 'low')[1].zoom).toBe(16);
    // Never past INNER_MAX_M, even where tiles are big (near the equator).
    expect(photoLayers({ lat: 1, lon: 18 }, small, 17, 'desktop')[0].radius).toBeLessThanOrEqual(INNER_MAX_M);
  });

  it('centres the sharp layer on a 250 m building, not on the home pin, and covers all of it at the same zoom', () => {
    const site = { lat: 59.33, lon: 18.07 };
    // The home pin sits at the west end of a 250 m long building.
    const box = { west: -10, east: 240, south: -40, north: 40 };
    const [inner, outer] = photoLayers(site, box, 18, 'desktop');
    expect(inner.center).toEqual([115, 0]);
    expect(inner.zoom).toBe(18);
    const half = Math.hypot(250, 80) / 2;
    expect(inner.radius).toBeGreaterThanOrEqual(half + 10);
    expect(tilesFor(site, inner.radius, inner.zoom, inner.center)).toBeLessThanOrEqual(64);
    // Its picture really covers the building's far end.
    const g = tileGrid(site, inner.radius, inner.zoom, inner.maxTiles, inner.center);
    expect(g.z).toBe(18);
    expect(g.east).toBeGreaterThanOrEqual(240);
    expect(g.west).toBeLessThanOrEqual(-10);
    expect(outer.center).toEqual([115, 0]);
    // At zoom 19 the same building keeps zoom 19 and is still covered, the margin trimmed to what 64 tiles hold.
    const [sharp] = photoLayers(site, box, 19, 'desktop');
    expect(sharp.zoom).toBe(19);
    expect(sharp.radius).toBeGreaterThanOrEqual(half + 10);
    expect(tilesFor(site, sharp.radius, 19, sharp.center)).toBeLessThanOrEqual(64);
  });

  it('fades the photo softly into the sky at its edge: whole in the middle, nothing at the rim, no corner sticks out', () => {
    expect(edgeFade(0.5, 0.5)).toBe(1);
    expect(edgeFade(0.3, 0.6)).toBe(1);
    expect(edgeFade(0, 0.5)).toBe(0);
    expect(edgeFade(1, 1)).toBe(0);
    expect(edgeFade(0.95, 0.95)).toBe(0); // a rounded corner
    const a = edgeFade(0.9, 0.5), b = edgeFade(0.95, 0.5);
    expect(a).toBeGreaterThan(b);
    expect(b).toBeGreaterThan(0);
  });
});
