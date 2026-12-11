import type { FixtureKind } from '../../../../shared/contract';
import type { Point } from '../../lib/layout-edit';

export type Tool = 'select' | 'wall' | 'room' | 'door' | 'window' | 'furniture' | 'lamp';

/** What the placing tools put down. */
export type ToolOptions = {
  furnitureKind: string;
  lampKind: FixtureKind;
  /** Hue light the next lamp shows (from "Unplaced Hue lights"), if one is picked. */
  lampLight: string | null;
  /** Width of the next door and window, metres (set before placing, e.g. 81 cm). */
  doorWidth: number;
  windowWidth: number;
  /** The Room tool also puts walls along the new room's sides that have none. */
  roomWalls: boolean;
};

/**
 * A shape being drawn. A wall chain continues from the end of the wall it last added (so typing
 * an exact length moves where the next wall starts); `start` is the first point, which closes it.
 */
export type Draft =
  | { kind: 'wall'; start: Point; from: Point; lastWall: number | null }
  | { kind: 'polygon'; points: Point[] };

/** Grid steps the snap picker offers, in metres; 0 is off. */
export const SNAP_STEPS = [
  { value: 0, label: 'Off' },
  { value: 0.01, label: '1 cm' },
  { value: 0.05, label: '5 cm' },
  { value: 0.1, label: '10 cm' },
] as const;
export const DEFAULT_SNAP = 0.05;
