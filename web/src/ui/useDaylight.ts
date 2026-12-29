/**
 * `GET /api/daylight` for the Home key and the Settings card (docs/DAYLIGHT.md "What the owner sees"): asked when
 * shown, again every 5 minutes while the page is visible, once the home's place has changed, and a few seconds after a
 * lamp is changed here.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DaylightResponse } from '../../../shared/contract';
import { withMine } from '../lib/daylight';
import { useApp, useAppStore } from './context';

const REFRESH_MS = 5 * 60_000;
const AFTER_CHANGE_MS = 4_000;

export function useDaylight(on = true) {
  const provider = useAppStore().provider;
  // Where the home is, and the save that took it to the API: today is asked for again after either.
  const placed = useApp((s) => `${s.layout.version}:${s.layout.site?.lat ?? ''},${s.layout.site?.lon ?? ''}`);
  const [data, setData] = useState<DaylightResponse | null>(null);
  const [failed, setFailed] = useState(false);
  // Only the newest answer counts: a slow look must not undo a press made after it was asked.
  const asked = useRef(0);

  const take = useCallback((next: DaylightResponse | null) => {
    asked.current++;
    setData(next);
    setFailed(false);
  }, []);

  const load = useCallback(async () => {
    const n = ++asked.current;
    try {
      const next = await provider.getDaylight();
      if (n === asked.current) take(next);
    } catch {
      if (n === asked.current) setFailed(true);
    }
  }, [provider, take]);

  useEffect(() => {
    if (!on) return;
    const look = () => { if (document.visibilityState === 'visible') void load(); };
    void load();
    const timer = window.setInterval(look, REFRESH_MS);
    document.addEventListener('visibilitychange', look);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', look); };
  }, [on, load, placed]);

  const handSet = useApp((s) => s.handSet);
  const lights = useApp((s) => s.home?.lights);
  useEffect(() => {
    if (!on || !Object.keys(handSet).length) return;
    const timer = window.setTimeout(() => void load(), AFTER_CHANGE_MS);
    return () => window.clearTimeout(timer);
  }, [on, load, handSet]);

  const shown = useMemo(() => data && withMine(data, handSet, lights ?? []), [data, handSet, lights]);
  return { data: shown, failed, take };
}
