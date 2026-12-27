/**
 * Several lamps at once (`store.setLamps`, docs/LIGHT-TYPES.md): pick them, then how bright, how warm and a colour for
 * those. Content only: it takes the place of what is in the plate it was opened from. Not built yet.
 */
import type { GroupId } from '../../../../shared/contract';

export type MultiColourProps = {
  /** The lamps to pick from. */
  groupId: GroupId;
  onClose: () => void;
};

export function MultiColour(_props: MultiColourProps) {
  return null;
}
