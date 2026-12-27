/**
 * The owner's buttons as tiles (docs/SHORTCUTS.md). Not built yet.
 * `home`: the row above the shelf of scenes, "My buttons": All lamps first, the pinned buttons, New button; keys 1 to 9.
 * `scenes`: the Scenes page's section, with its own heading "My buttons": every button, New button, and Change / Done
 * with Change, Delete, Earlier and Later. It opens NewButton and KeepSheet itself, so a page only mounts it.
 */
export type ShortcutTilesProps = { where: 'home' | 'scenes' };

export function ShortcutTiles(_props: ShortcutTilesProps) {
  return null;
}
