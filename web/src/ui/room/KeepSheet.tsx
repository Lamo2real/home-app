/**
 * "Keep this as a button" (docs/SHORTCUTS.md): a preview, its name, Save, Put on my phone. Content only: it takes the
 * place of what is in the plate it was opened from. Not built yet.
 * `groupId`: a new button from this room's or group's light now. `shortcutId`: change that button (Show on Home too).
 */
import type { GroupId } from '../../../../shared/contract';

export type KeepSheetProps = {
  /** Back, and after Save. */
  onClose: () => void;
  onSaved?: () => void;
} & ({ groupId: GroupId; shortcutId?: undefined } | { shortcutId: string; groupId?: undefined });

export function KeepSheet(_props: KeepSheetProps) {
  return null;
}
