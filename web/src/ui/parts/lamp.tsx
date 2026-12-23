/** A lamp on the page: its opal glass and its true light (docs/LOOK.md "True lamp light"). */
import { useMemo, type CSSProperties, type ReactNode } from 'react';
import type { XY } from '../../../../shared/contract';
import { glowVars, lampGlow, rgbOf } from '../look/glow';
import { useUiLight } from '../look/light';

type LampLight = { xy?: XY | null; mirek?: number | null; brightness: number };

/** Turns a lamp's settings into the three colours its glass, slot and glow take, in the light of this hour. */
export function useGlow(): (l: LampLight) => CSSProperties {
  const { finish, warm } = useUiLight();
  return useMemo(() => {
    const made = new Map<string, CSSProperties>();
    return (l: LampLight) => {
      const b = Math.round(l.brightness);
      const key = l.xy ? `x${l.xy.x},${l.xy.y},${b}` : `m${l.mirek ?? 370},${b}`;
      let v = made.get(key);
      if (!v) {
        if (made.size > 400) made.clear();
        v = glowVars(lampGlow(rgbOf(l), b, { finish, warm }));
        made.set(key, v);
      }
      return v;
    };
  }, [finish, warm]);
}

/** The glass itself. Decoration: the words beside it say what it shows. */
export function Opal({ on, glow, className = '', children }: { on: boolean; glow?: CSSProperties; className?: string; children?: ReactNode }) {
  return <span className={`opal ${className}`} data-on={on} style={on ? glow : undefined} aria-hidden="true">{children}</span>;
}
