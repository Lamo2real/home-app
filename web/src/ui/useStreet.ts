/**
 * Hands the engine the street round the home and the weather on it (docs/STREET.md "Where it comes from" and
 * "Weather and seasons"). The street comes late or never; nothing waits for it.
 */
import { useEffect, useState } from 'react';
import type { HomeLayout, SkyResponse } from '../../../shared/contract';
import type { House } from '../engine';
import { planToEnu } from '../lib/building';
import { LATER_MS, mapAnswered } from '../lib/street-ask';
import { findStreet, forgetStreet, mapIsSilent, type PlaceStreet } from '../lib/street-source';
import { groundWeather, seasonOf } from '../lib/street-spec';
import { notePassed, sayStreetYes, streetYes, useStreetMay } from '../lib/street-yes';
import { useAppStore } from './context';

/** Gives back whom to thank for the street that stands there now. */
export function useStreet(house: House | null, { demo, layout, sky, now, place = null }: { demo: boolean; layout: HomeLayout; /** The weather outside, only while the light follows it (Live). */ sky: SkyResponse | null; now: number; place?: PlaceStreet | null }): string[] {
  const [credits, setCredits] = useState<string[]>([]);
  const { building, site } = layout, mayAsk = useStreetMay(building);
  const [again, setAgain] = useState(0);
  const store = useAppStore();
  // The home has an answer: this device's older yes is done with, and a yes taken back takes what the map said too.
  useEffect(() => {
    if (demo || !building?.osmId || building.streetOk === undefined) return;
    notePassed(building.osmId);
    if (building.streetOk) return;
    if (streetYes(building.osmId)) sayStreetYes(null);
    void forgetStreet();
  }, [demo, building?.osmId, building?.streetOk]);
  // The building where it stands in the world: moving the home about inside it changes nothing out there.
  // A device that draws no street (no graphics card) never asks for one, and the map is left alone. So it is until the
  // owner saved the home's place or pressed the button in Settings, My building.
  const key = house?.street?.able && building && site ? JSON.stringify([demo, mayAsk, site.lat, site.lon, building.osmId, building.levels, building.levelHeight, building.footprint.map((p) => planToEnu(p, site.northDeg, building.origin).map(Math.round))]) : null;
  useEffect(() => {
    if (!house || !key || !building || !site) return;
    const stop = new AbortController();
    let later: ReturnType<typeof setTimeout> | undefined;
    // Ten minutes on, the home is asked first: another device may have said no. It is asked again when it cannot be read.
    const wait = () => {
      later = setTimeout(() => void store.streetStill(building.osmId!, site).then(
        (yes) => { if (yes && !stop.signal.aborted) setAgain((n) => n + 1); },
        () => { if (!stop.signal.aborted) wait(); }), LATER_MS);
    };
    findStreet({ demo, mayAsk, building, site, place }, { signal: stop.signal })
      .then((street) => {
        if (stop.signal.aborted) return;
        house.setStreet(street);
        setCredits(street?.credits ?? []);
        if (demo || !mayAsk || !building.osmId) return;
        // The map did not answer: the home says so, and it is asked again later in this visit.
        const silent = !street && mapIsSilent();
        mapAnswered(building.osmId, !silent);
        if (silent) wait();
      }, (e) => { if (!stop.signal.aborted) console.warn('Lumen: no street round the home', e); });
    return () => { clearTimeout(later); stop.abort(); house.setStreet(null); setCredits([]); };
    // `building` and `site` are in the key.
  }, [house, key, place, again]);
  const ground = groundWeather(sky?.condition), season = seasonOf(new Date(now).getMonth() + 1, site?.lat ?? 50);
  useEffect(() => { house?.setWeather({ ground, season }); }, [house, ground, season]);
  return credits;
}
