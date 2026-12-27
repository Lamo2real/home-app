/**
 * Small cards, one a room or group: name, percent, switch, Open; holding and dragging sideways dims it
 * (`store.setGroup` with `slide`), a tap turns it on or off. A zone or a Lumen group is marked "Group". Not built yet.
 */
import type { GroupId } from '../../../../shared/contract';
import type { Group } from '../../lib/groups';

export type RoomCardsProps = {
  /** In the order to show them (`listedGroups`). */
  groups: readonly Group[];
  /** The card's Open key. */
  onOpen: (groupId: GroupId) => void;
};

export function RoomCards(_props: RoomCardsProps) {
  return null;
}
