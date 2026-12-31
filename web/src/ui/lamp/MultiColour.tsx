/**
 * Several lamps at once (`store.setLamps`, docs/LOOK.md "The lamp panel"): tick them, then how bright, how warm and a
 * colour for those; or join them into one lamp (JoinLamps.tsx). Content only: it takes the place of what is in the plate
 * it was opened from.
 */
import { ArrowRight, Link2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { GroupId, Light, LightTarget, XY } from '../../../../shared/contract';
import { kelvinToLampMirek, mirekToShownKelvin } from '../../lib/color';
import { groupById, groupLamps } from '../../lib/groups';
import { runningEffect } from '../../lib/scenes';
import { useApp, useAppStore, viewLight } from '../context';
import { isBead, nearestBead } from '../look/words';
import { ColourBeads } from '../parts/ColourBeads';
import { BrightBlock, WarmBlock, warmNote, WHITE_ONLY } from '../parts/light-keys';
import { NumberPad } from '../parts/NumberPad';
import { noteUndo } from '../undo-note';
import { JoinLamps } from './JoinLamps';
import { PageHead } from './PageHead';
import { picksOf, TickRow } from './TickRow';
import { SceneColourRow, useSceneColours } from './SceneColours';

export type MultiColourProps = {
  /** The lamps to pick from. */
  groupId: GroupId;
  onClose: () => void;
};

/** What is asked of all the ticked lamps; a lamp that can't do it is left as it is. */
export type Ask = { brightness?: number; kelvin?: number; xy?: XY };

/** A slider or the wheel being dragged is sent once the hand rests this long, so that Undo goes back to before it. */
export const REST_MS = 250;

export function askTargets(lamps: readonly Light[], ask: Ask): Record<string, LightTarget> {
  const out: Record<string, LightTarget> = {};
  for (const l of lamps) {
    if (!l.reachable) continue;
    const t: LightTarget = { on: true };
    if (ask.brightness !== undefined && l.supports.dimming) t.brightness = ask.brightness;
    else if (ask.kelvin !== undefined && l.supports.ct) t.mirek = kelvinToLampMirek(ask.kelvin, l.mirekRange);
    else if (ask.xy && l.supports.color) t.xy = ask.xy;
    else continue;
    if (!t.brightness && runningEffect(l)) t.effect = { name: 'no_effect' };
    out[l.id] = t;
  }
  return out;
}

const count = (n: number) => (n === 1 ? '1 lamp' : `${n} lamps`);
const mean = (all: number[]) => (all.length ? Math.round(all.reduce((a, b) => a + b, 0) / all.length) : 0);
const spread = (all: number[], by: number) => all.length > 1 && Math.max(...all) - Math.min(...all) > by;

export function MultiColour({ groupId, onClose }: MultiColourProps) {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const prefs = useApp((s) => s.prefs);
  const pending = useApp((s) => s.pending);
  const failed = useApp((s) => s.failed);
  const layout = useApp((s) => s.layout);
  const [ticked, setTicked] = useState<string[]>([]);
  const [step, setStep] = useState<'pick' | 'set' | 'join'>('pick');
  const [pad, setPad] = useState<'bright' | 'warm' | null>(null);
  const offered = useSceneColours(groupId, groupId);

  const group = home ? groupById(home, prefs, groupId) : undefined;
  const lamps = home && group ? groupLamps(home, group, prefs) : [];
  // One row for each lamp: lamps joined as one are ticked, counted and set as one.
  const picks = home ? picksOf(lamps.map((l) => l.id), (id) => viewLight({ home, pending, failed, layout }, id), layout.fixtures) : [];
  const chosen = picks.filter((p) => ticked.includes(p.key) && p.reachable);
  const picked = chosen.flatMap((p) => p.views).filter((v) => v.light.reachable);
  const n = chosen.length;

  const send = (ask: Ask) => {
    const now = store.get().home?.lights.filter((l) => picked.some((v) => v.light.id === l.id)) ?? [];
    const targets = askTargets(now, ask);
    const done = chosen.filter((p) => p.ids.some((id) => targets[id])).length;
    if (!done) return;
    store.setLamps(targets);
    const what = ask.brightness !== undefined ? `${ask.brightness} % bright` : ask.kelvin !== undefined ? `${ask.kelvin} K` : nearestBead(ask.xy!).name.toLowerCase();
    noteUndo(`${count(done)} ${done === 1 ? 'is' : 'are'} ${what}.`);
  };
  // The newest value of a drag, waiting for the hand to rest. Leaving sends it.
  const waiting = useRef<{ ask: Ask; timer: ReturnType<typeof setTimeout> } | null>(null);
  const sendRef = useRef(send);
  sendRef.current = send;
  const drop = () => { if (waiting.current) clearTimeout(waiting.current.timer); waiting.current = null; };
  const rest = () => { const w = waiting.current; if (!w) return; drop(); sendRef.current(w.ask); };
  const now = (ask: Ask) => { drop(); send(ask); };
  const soon = (ask: Ask) => { drop(); waiting.current = { ask, timer: setTimeout(rest, REST_MS) }; };
  useEffect(() => rest, []);

  // Esc goes back a step before the plate closes. The number pad has its own.
  const back = () => (step === 'pick' ? onClose() : setStep('pick'));
  const esc = useRef(back);
  esc.current = back;
  useEffect(() => {
    if (pad) return;
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      esc.current();
    };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, [pad]);

  const dims = picked.filter((v) => v.light.supports.dimming), whites = picked.filter((v) => v.light.supports.ct), colours = picked.filter((v) => v.light.supports.color);
  const lit = dims.filter((v) => v.shown.on);
  const brightness = mean((lit.length ? lit : dims).map((v) => v.shown.brightness));
  const kelvins = whites.filter((v) => !v.shown.xy && !v.shown.gradient && v.shown.mirek).map((v) => mirekToShownKelvin(v.shown.mirek!));
  const kelvin = mean(kelvins) || 2700;
  const first = colours[0]?.shown.xy;
  const colour = first && colours.every((v) => isBead(v.shown.xy, first)) ? first : null;

  if (pad) {
    return (
      <div className="lamp-multi">
        <NumberPad
          kind={pad} name={count(n)} value={pad === 'bright' ? brightness || 50 : kelvin} light={{ xy: colour, mirek: picked[0]?.shown.mirek }}
          onStep={(v) => now(pad === 'bright' ? { brightness: v } : { kelvin: v })}
          onDone={(v) => now(pad === 'bright' ? { brightness: v } : { kelvin: v })}
          onBack={() => setPad(null)}
        />
      </div>
    );
  }

  if (step === 'join' && n > 1) {
    return <JoinLamps groupId={groupId} lightIds={chosen.flatMap((p) => p.ids)} onClose={(done) => (done ? onClose() : setStep('pick'))} />;
  }

  if (step === 'set' && n) {
    const part = (able: typeof picked, can: string) => {
      const some = chosen.filter((p) => p.views.some((v) => able.includes(v))).length;
      return some && some < n ? `Only ${some} of these ${count(n)} ${can}.` : null;
    };
    return (
      <div className="lamp-multi">
        <PageHead key="set" title={count(n)} name={chosen.map((p) => p.name).join(', ')} onBack={back} />
        <BrightBlock
          value={brightness || 1} off={!lit.length} mixed={spread(lit.map((v) => v.shown.brightness), 1)} light={{ xy: colour, mirek: picked[0]?.shown.mirek }}
          disabled={!dims.length} why={dims.length ? part(dims, 'can get brighter') : 'These lamps only switch on and off.'}
          onKey={(v) => now({ brightness: v })} onSlide={(v) => soon({ brightness: v })} onType={() => setPad('bright')}
        />
        <WarmBlock
          kelvin={kelvin} mixed={spread(kelvins, 50)} colour={!!whites.length && !kelvins.length} disabled={!whites.length}
          why={whites.length ? warmNote(whites.map((v) => v.light), n === 1) : 'These lamps can’t change warmth.'}
          onKey={(k) => now({ kelvin: k })} onSlide={(k) => soon({ kelvin: k })} onType={() => setPad('warm')}
        />
        <div className="light-set">
          <h3 className="light-set-title">Colour</h3>
          <SceneColourRow offered={offered} value={colour} disabled={!colours.length} onPick={(xy) => now({ xy })} />
          <ColourBeads value={colour} disabled={!colours.length} why={colours.length ? part(colours, 'can show colour') : WHITE_ONLY}
            onPick={(xy) => soon({ xy })} onWhite={(k) => now({ kelvin: k })} />
        </div>
      </div>
    );
  }

  const able = picks.filter((p) => p.reachable).map((p) => p.key);
  const all = !!able.length && able.every((id) => ticked.includes(id));
  return (
    <div className="lamp-multi">
      <PageHead key="pick" title="Pick several lamps" name={group?.name ?? ''} onBack={back} />
      <button type="button" className="btn" disabled={!able.length} onClick={() => setTicked(all ? [] : able)}>{all ? 'Untick all' : 'Tick all'}</button>
      <div className="lamp-list">
        {picks.map((p) => {
          const on = ticked.includes(p.key) && p.reachable;
          return <TickRow key={p.key} pick={p} on={on} disabled={!p.reachable} onPress={() => setTicked(on ? ticked.filter((id) => id !== p.key) : [...ticked, p.key])} />;
        })}
      </div>
      <button type="button" className="btn primary" disabled={!n} onClick={() => setStep('set')}>
        {n ? `Next: set ${count(n)}` : 'Next'} <ArrowRight size={18} aria-hidden="true" />
      </button>
      {!n && <p className="light-why">Tick at least 1 lamp.</p>}
      {n > 1 && <button type="button" className="btn" onClick={() => setStep('join')}><Link2 size={18} aria-hidden="true" /> Join them into one lamp</button>}
    </div>
  );
}
