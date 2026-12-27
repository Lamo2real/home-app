/** Reads what is set when a Clock screen opens, and once more when something running is due to end (docs/AUTOMATIONS.md). */
import { useEffect } from 'react';
import { useApp, useAppStore } from '../context';

export function useClock() {
  const store = useAppStore();
  const automations = useApp((s) => s.automations);
  const status = useApp((s) => s.automationsStatus);
  useEffect(() => { void store.automations.load(); }, [store]);
  const next = Math.min(...(automations?.states ?? []).flatMap((s) => (s.running && s.endsAt ? [Date.parse(s.endsAt)] : [])));
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    // One timer, never a countdown: the words say when, not how long.
    const t = setTimeout(() => void store.automations.load(), Math.max(1000, next - Date.now() + 1000));
    return () => clearTimeout(t);
  }, [next, store]);
  return { automations, status };
}
