/**
 * Hands the engine the street round the home and the weather on it (docs/STREET.md "Where it comes from" and
 * "Weather and seasons"). The street comes late or never; nothing waits for it.
 */
import { useEffect, useState } from 'react';
import type { HomeLayout, SkyResponse } from '../../../shared/contract';
import type { House } from '../engine';
import { planToEnu } from '../lib/building';
import { findStreet, type PlaceStreet } from '../lib/street-source';
import { groundWeather, seasonOf } from '../lib/street-spec';
import { useStreetYes } from '../lib/street-yes';

/** Gives back whom to thank for the street that stands there now. */
export function useStreet(house: House | null, { demo, layout, sky, now, place = null }: { demo: boolean; layout: HomeLayout; /** The weather outside, only while the light follows it (Live). */ sky: SkyResponse | null; now: number; place?: PlaceStreet | null }): string[] {
  const [credits, setCredits] = useState<string[]>([]);
  const { building, site } = layout, mayAsk = useStreetYes(building?.osmId);
  // The building where it stands in the world: moving the home about inside it changes nothing out there.
  // A device that draws no street (no graphics card) never asks for one, and the map is left alone. So it is until the
  // owner saved the home's place or pressed the button in Settings, My building.
  const key = house?.street?.able && building && site ? JSON.stringify([demo, mayAsk, site.lat, site.lon, building.osmId, building.levels, building.levelHeight, building.footprint.map((p) => planToEnu(p, site.northDeg, building.origin).map(Math.round))]) : null;
  useEffect(() => {
    if (!house || !key || !building || !site) return;
    const stop = new AbortController();
    findStreet({ demo, mayAsk, building, site, place }, { signal: stop.signal })
      .then((street) => { if (stop.signal.aborted) return; house.setStreet(street); setCredits(street?.credits ?? []); }, (e) => { if (!stop.signal.aborted) console.warn('Lumen: no street round the home', e); });
    return () => { stop.abort(); house.setStreet(null); setCredits([]); };
    // `building` and `site` are in the key.
  }, [house, key, place]);
  const ground = groundWeather(sky?.condition), season = seasonOf(new Date(now).getMonth() + 1, site?.lat ?? 50);
  useEffect(() => { house?.setWeather({ ground, season }); }, [house, ground, season]);
  return credits;
}
