/**
 * `GET /api/daylight` for the Home key and the Settings card (docs/DAYLIGHT.md "What the owner sees"): asked when
 * shown, again every 5 minutes while the page is visible, once the home's place has changed, and a few seconds after a
 * lamp is changed here. `useDaylightSave` saves what the Settings card and My day change.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DaylightPut, DaylightResponse, DaylightSettings } from '../../../shared/contract';
import { DEFAULT_DAYLIGHT, saveOverFresh, withMine } from '../lib/daylight';
import { playSound } from '../lib/sound';
import { ProviderError } from '../providers/types';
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

/**
 * Saves changes one after another: each reads the settings and writes them back whole, so two at once would lose one. What is
 * chosen shows at once; a failure says so and shows what was there before.
 */
export function useDaylightSave(data: DaylightResponse | null, take: (next: DaylightResponse | null) => void) {
  const store = useAppStore();
  const [trouble, setTrouble] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const batch = useRef<{ left: number; bad: boolean; known: DaylightResponse | null }>({ left: 0, bad: false, known: null });
  // What is on the screen, also between two changes made in the same moment.
  const shown = useRef(data);
  shown.current = data;

  const save = async (change: (now: DaylightSettings) => DaylightPut) => {
    const before = shown.current;
    const b = batch.current;
    if (!b.left++) { b.bad = false; b.known = before; }
    const next = change(before?.settings ?? DEFAULT_DAYLIGHT);
    const { takeBack: _, giveBack: __, ...settings } = next;
    if (before) take(shown.current = { ...before, settings });
    setSaving(true);
    try {
      const job = queue.current.then(() => saveOverFresh(store.provider, change));
      queue.current = job.catch(() => {});
      b.known = await job;
      // (The press was heard already: nothing more when the save is done.)
      if (next.takeBack || (next.auto && !before?.settings.auto)) store.forgetHandSet();
      // The lamps may have changed this very moment.
      if (next.auto) void store.refresh();
    } catch (e) {
      b.bad = true;
      // Only a lost connection is the internet's fault; a refused save is not.
      setTrouble(e instanceof ProviderError && e.code === 'network'
        ? "Couldn't save that. Check your internet and try again."
        : "Couldn't save that. Try again.");
      playSound('error');
    } finally {
      // Only the last answer is shown: an earlier one does not know the presses made since.
      if (!--b.left) {
        take(b.known);
        if (!b.bad) setTrouble(null);
        setSaving(false);
      }
    }
  };
  return { save, saving, trouble };
}
