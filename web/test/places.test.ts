import { describe, expect, it } from 'vitest';
import { AREA_KM, areaName, distanceKm, northWords } from '../src/lib/places';

describe('areaName', () => {
  it('names the nearest big town when the home is close to it', () => {
    expect(areaName(59.3293, 18.0686)).toBe('Stockholm area');
    expect(areaName(59.40, 17.95)).toBe('Stockholm area'); // a suburb
    expect(areaName(48.85, 2.35)).toBe('Paris area');
    expect(areaName(-33.87, 151.21)).toBe('Sydney area');
    expect(areaName(40.71, -74.0)).toBe('New York area');
  });

  it('says nothing when no town is near (middle of the sea), or for nonsense', () => {
    expect(areaName(0, -150)).toBeNull();
    expect(areaName(Number.NaN, 0)).toBeNull();
  });

  it('measures distance on the globe', () => {
    expect(distanceKm(59.3293, 18.0686, 57.7089, 11.9746)).toBeGreaterThan(390);
    expect(distanceKm(59.3293, 18.0686, 57.7089, 11.9746)).toBeLessThan(400);
    expect(AREA_KM).toBeGreaterThan(20);
  });
});

describe('northWords', () => {
  it.each([
    [0, 'at the top'], [45, 'at the top right'], [90, 'on the right'], [135, 'at the bottom right'],
    [180, 'at the bottom'], [225, 'at the bottom left'], [270, 'on the left'], [315, 'at the top left'],
    [359, 'at the top'], [-90, 'on the left'], [100, 'on the right'],
  ])('%s° → %s', (deg, words) => {
    expect(northWords(deg)).toBe(words);
  });
});
