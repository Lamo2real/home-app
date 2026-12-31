/** A lamp to tick in a list of lamps (docs/HUE.md "One lamp, several bulbs"): lamps joined as one are one row. */
import { Square, SquareCheck } from 'lucide-react';
import type { Fixture } from '../../../../shared/contract';
import { bulbsOf, lampOf, manyWords } from '../../lib/bulbs';
import type { LightView } from '../context';
import { useGlow } from '../parts/lamp';
import { LampMark } from '../parts/room';

/** One row: a lamp with all its lights. `key`: its first light here. */
export type LampPick = { key: string; name: string; ids: string[]; views: LightView[]; reachable: boolean; many: string | null };

/** The rows for these lights, in their order. A lamp's other lights come with it, also those that are not among these. */
export function picksOf(lightIds: readonly string[], view: (id: string) => LightView | null, fixtures: readonly Fixture[]): LampPick[] {
  const seen = new Set<string>();
  return lightIds.flatMap((id) => {
    if (seen.has(id)) return [];
    const lamp = lampOf(fixtures, id);
    const views = (lamp ? bulbsOf(lamp) : [id]).flatMap((x) => view(x) ?? []), ids = views.map((v) => v.light.id);
    for (const x of ids) seen.add(x);
    if (!views.length) return [];
    return [{ key: id, name: (views.find((v) => v.light.id === id) ?? views[0]!).name, ids, views, reachable: views.some((v) => v.light.reachable), many: ids.length > 1 ? manyWords(lamp, ids.length) : null }];
  });
}

export function TickRow({ pick, on, disabled, onPress }: { pick: LampPick; on: boolean; disabled?: boolean; onPress: () => void }) {
  const glow = useGlow();
  const Box = on ? SquareCheck : Square;
  const face = pick.views.find((v) => v.shown.on && v.light.reachable) ?? pick.views[0]!;
  const small = [pick.many, pick.reachable ? null : 'Not answering'].filter(Boolean).join('. ');
  return (
    <button type="button" role="checkbox" aria-checked={on} className="btn lamp-choice lamp-tick" disabled={disabled} onClick={onPress}>
      <Box size={24} aria-hidden="true" />
      <LampMark light={face.light} on={face.shown.on && face.light.reachable} glow={glow(face.shown)} />
      <span>{pick.name}{small && <small> {small}</small>}</span>
    </button>
  );
}
