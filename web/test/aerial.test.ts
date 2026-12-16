/** lib/aerial.ts: which photo tiles cover the area around the home (docs/BUILDING.md "How it is drawn"). */
import { describe, expect, it } from 'vitest';
import { IMAGERY_URL, MAX_TILES, tileGrid, tileUrl } from '../src/lib/aerial';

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
});
