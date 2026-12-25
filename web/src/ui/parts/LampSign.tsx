/**
 * The sign on a lamp's mark on Home, on the Plan and in every list of lamps says what kind of lamp it is (docs/LOOK.md "Lamps"): one that hangs from the ceiling, one
 * on the floor, one on a table, one on a wall, a spot, a strip of light. Drawn heavy and simple: at rest it is 14 px.
 */
import type { ReactNode } from 'react';
import type { FixtureKind } from '../../../../shared/contract';

const CEILING = <><path d="M12 2v6" /><path d="M4 16a8 8 0 0 1 16 0Z" fill="currentColor" /><path d="M10 20.5h4" /></>;
const SPOT = <><path d="M5 3h14" /><path d="M8 3v5h8V3" fill="currentColor" /><path d="M8 13l-3 7M12 13v7.5M16 13l3 7" /></>;
const SIGNS: Partial<Record<FixtureKind, ReactNode>> = {
  ceiling: CEILING, pendant: CEILING, chandelier: CEILING, recessed: SPOT, spot: SPOT, track: SPOT,
  floor_lamp: <><path d="M8 2h8l3 7H5Z" fill="currentColor" /><path d="M12 9v13M8 22h8" /></>,
  table_lamp: <><path d="M8 3h8l4 10H4Z" fill="currentColor" /><path d="M12 13v7M7 21h10" /></>,
  wall: <><path d="M4 3v18" /><path d="M4 16h8v-4" /><path d="M9 4h6l4 8H6Z" fill="currentColor" /></>,
  strip: <><path d="M3 7h18" strokeWidth={5} /><path d="M6 14l-1.5 5M12 14v5.5M18 14l1.5 5" /></>,
};
/** A plain bulb, for a lamp of no kind of its own. */
const BULB = <><path d="M12 2.5a6.5 6.5 0 0 0-4 11.6V17h8v-2.9a6.5 6.5 0 0 0-4-11.6Z" fill="currentColor" /><path d="M9.5 21h5" /></>;

/** `at`: inside another drawing (the Plan), its middle there and its size. */
export function LampSign({ kind, at }: { kind: FixtureKind; at?: { x: number; y: number; size: number } }) {
  return (
    <svg {...(at ? { x: at.x - at.size / 2, y: at.y - at.size / 2 } : {})} width={at?.size ?? 18} height={at?.size ?? 18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-sign={kind}>
      {SIGNS[kind] ?? BULB}
    </svg>
  );
}
