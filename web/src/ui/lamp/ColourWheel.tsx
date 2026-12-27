/** Any colour: a wheel to drag on or move with the arrow keys (ui/parts/ColourBeads.tsx opens it). Not built yet. */
import type { XY } from '../../../../shared/contract';

export type ColourWheelProps = {
  value: XY | null;
  disabled?: boolean;
  onPick: (xy: XY) => void;
};

export function ColourWheel(_props: ColourWheelProps) {
  return null;
}
