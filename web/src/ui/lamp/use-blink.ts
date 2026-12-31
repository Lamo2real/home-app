/** "Blink it" (docs/LOOK.md "The lamp panel"): one lamp goes bright once, and none can blink again for a moment. */
import { useEffect, useRef, useState } from 'react';
import { useAppStore } from '../context';

/** How long "Blink it" waits before it can blink again: one blink at a time, never a flashing lamp. */
export const BLINK_REST_MS = 3000;

export function useBlink(): { resting: boolean; blink: (lightId: string) => void } {
  const store = useAppStore();
  const [resting, setResting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const blink = (lightId: string) => {
    if (resting) return;
    store.identify(lightId);
    setResting(true);
    timer.current = setTimeout(() => setResting(false), BLINK_REST_MS);
  };
  return { resting, blink };
}
