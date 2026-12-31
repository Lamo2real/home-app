/**
 * Join lamps (docs/HUE.md "One lamp, several bulbs"): tick the lamps that belong together, blink one to see which it is,
 * give them a name, done. From then on they are one lamp everywhere. Content only, as MultiColour.tsx.
 */
import { Check, Eye, Link2, Map as MapIcon } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { GroupId } from '../../../../shared/contract';
import { lampOf, NAME_MAX } from '../../lib/bulbs';
import { groupById, groupLamps } from '../../lib/groups';
import { canBeRail, offeredName, whyNotJoin } from '../../lib/join-lamps';
import { navigate, useApp, useAppStore, viewLight } from '../context';
import { LampSign } from '../parts/LampSign';
import { noteUndo } from '../undo-note';
import { PageHead } from './PageHead';
import { picksOf, TickRow } from './TickRow';
import { useBlink } from './use-blink';

export type JoinLampsProps = {
  /** The lamps to pick from. */
  groupId: GroupId;
  /** Ticked already (Pick several lamps): it starts at the name. */
  lightIds?: string[];
  /** `done`: they are one lamp now. */
  onClose: (done: boolean) => void;
};

export function JoinLamps({ groupId, lightIds, onClose }: JoinLampsProps) {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const prefs = useApp((s) => s.prefs);
  const pending = useApp((s) => s.pending);
  const failed = useApp((s) => s.failed);
  const layout = useApp((s) => s.layout);
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const [naming, setNaming] = useState(!!lightIds);
  /** Null until it is typed over: the offered one. */
  const [typed, setTyped] = useState<string | null>(null);
  const [rail, setRail] = useState(true);
  const [refused, setRefused] = useState<string | null>(null);
  const { resting, blink } = useBlink();

  const group = home ? groupById(home, prefs, groupId) : undefined;
  const picks = home && group ? picksOf(groupLamps(home, group, prefs).map((l) => l.id), (id) => viewLight({ home, pending, failed, layout }, id), layout.fixtures) : [];
  const ids = lightIds ?? picks.filter((p) => ticked.includes(p.key)).flatMap((p) => p.ids);

  const back = () => (naming && !lightIds ? (setNaming(false), setRefused(null)) : onClose(false));
  const esc = useRef(back);
  esc.current = back;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      esc.current();
    };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, []);

  if (!home) return null;
  // One lamp ticked that holds several already is still one lamp.
  const one = !lightIds && ticked.length < 2;
  const no = one ? { why: 'Tick at least 2 lamps.', plan: false } : whyNotJoin(layout, home, ids);
  const why = no?.why;
  const toPlan = no?.plan && <button type="button" className="btn" onClick={() => navigate('/plan')}><MapIcon size={18} aria-hidden="true" /> Open the plan</button>;

  if (naming) {
    const name = typed ?? offeredName(layout, home, ids);
    const railed = canBeRail(layout, home, ids);
    const now = ids.map((id) => lampOf(layout.fixtures, id)).find((f) => !!f);
    const save = (e: FormEvent) => {
      e.preventDefault();
      const own = name.trim() || offeredName(layout, home, ids);
      const fault = store.joinLamps(ids, { name: own, ...(railed && rail ? { kind: 'track' } : {}) });
      if (fault) { setRefused(fault); return; }
      noteUndo(`${own} is one lamp now.`, () => { store.undoLayout(); });
      onClose(true);
    };
    return (
      <form className="lamp-multi" onSubmit={save}>
        <PageHead key="name" title="Join lamps" name={`${ids.length} lamps in one`} onBack={back} />
        <label className="light-set">
          <span className="light-set-title">What is it called?</span>
          <input className="input join-name" value={name} maxLength={NAME_MAX} autoComplete="off" enterKeyHint="done" onChange={(e) => setTyped(e.target.value)} />
        </label>
        {railed && (
          <div className="light-set">
            <h3 className="light-set-title" id="join-look">How it looks in the 3D home</h3>
            <div className="lamp-pair" role="group" aria-labelledby="join-look">
              <button type="button" className="chip lamp-picture" aria-pressed={rail} onClick={() => setRail(true)}><LampSign kind="track" /><span>Spots on a rail</span></button>
              <button type="button" className="chip lamp-picture" aria-pressed={!rail} onClick={() => setRail(false)}><LampSign kind={now?.kind === 'track' ? 'spot' : now?.kind ?? 'ceiling'} /><span>One lamp</span></button>
            </div>
          </div>
        )}
        {(refused ?? why) && <p className="light-why" role="alert">{refused ?? why}</p>}
        {toPlan}
        <button type="submit" className="btn primary" disabled={!!why}><Check size={18} aria-hidden="true" /> Done</button>
      </form>
    );
  }

  return (
    <div className="lamp-multi">
      <PageHead key="pick" title="Join lamps" name={group?.name ?? ''} onBack={back} />
      <p className="light-why">Tick the lamps that belong together. They become one lamp with one switch.</p>
      <div className="lamp-list">
        {picks.map((p) => {
          const on = ticked.includes(p.key);
          return (
            <div key={p.key} className="join-row">
              <TickRow pick={p} on={on} onPress={() => setTicked(on ? ticked.filter((id) => id !== p.key) : [...ticked, p.key])} />
              <button type="button" className="btn icon" aria-label={`Blink ${p.name}`} title="Blink it" disabled={!p.reachable || resting}
                onClick={() => blink(p.views.find((v) => v.light.reachable)!.light.id)}><Eye size={20} aria-hidden="true" /></button>
            </div>
          );
        })}
      </div>
      {why && <p className="light-why" role="status">{why}</p>}
      <button type="button" className="btn primary join-go" disabled={!!why} onClick={() => setNaming(true)}><Link2 size={18} aria-hidden="true" /> Join them</button>
      {toPlan}
    </div>
  );
}
