/**
 * A room's or group's light: how bright, how warm, colour, Keep this (`store.setGroup`, docs/LOOK.md). Content only:
 * whoever mounts it gives the plate. Not built yet.
 * `home`: on Home, inside RoomView's plate: head, the light, its lamps, and on a phone its scenes.
 * `page`: the light alone: the room's own screen, and a new button's room.
 */
import type { GroupId } from '../../../../shared/contract';

export type RoomSheetProps = {
  groupId: GroupId;
  variant: 'home' | 'page';
  /** A line on top: "Set the light, then press Keep this." */
  hint?: string;
  /** A button was saved from Keep this. */
  onSaved?: () => void;
};

export function RoomSheet(_props: RoomSheetProps) {
  return null;
}
