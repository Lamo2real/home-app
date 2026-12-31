/**
 * One form of the Clock, new or changed (docs/AUTOMATIONS.md, docs/drawings/hue-w5.html): its questions, Try it, Save,
 * and for one that is there, Play now or Stop, and Delete. The number pad takes its place while a number is typed.
 */
import { Check, ChevronLeft, Eye, Play, Square, Trash2 } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { AutoTargets } from '../../../../shared/contract';
import {
  autoName, endLight, goingOff, lookTiles, needsSun, onlyFor, onlyOff, retarget, roomChoices, rowTitle, whereWords, wholeGroups, whyNoLamps,
  newDay, newAutomationId, slotNow, type FormAutomation,
} from '../../lib/automations';
import { listedGroups } from '../../lib/groups';
import { targetLamps } from '../../lib/looks';
import { useApp, useAppStore, useEscape } from '../context';
import { NumberPad } from '../parts/NumberPad';
import { ConfirmDialog } from '../settings/ConfirmDialog';
import { noteUndo } from '../undo-note';
import { useCardStep } from '../use-card-step';
import { DaySlots } from './DaySlots';
import { KIND_ICON, type AskPad } from './parts';
import { Schedule } from './Schedule';
import { WakeSleep } from './WakeSleep';
import { WhichLamps } from './WhichLamps';

const TITLE = { wake: 'Wake up', sleep: 'Go to sleep', schedule: 'Every day', day: 'Change through the day' };

/** `bare`: it stands inside another screen's plate (the room screen), so it draws none. */
export function Editor({ initial, bare, onClose, onSaved }: { initial: FormAutomation; bare?: boolean; onClose: () => void; onSaved: (a: FormAutomation) => void }) {
  const store = useAppStore();
  const home = useApp((s) => s.home)!;
  const prefs = useApp((s) => s.prefs);
  const automations = useApp((s) => s.automations);
  const site = useApp((s) => !!s.layout.site);
  const fixtures = useApp((s) => s.layout.fixtures);
  useApp((s) => s.customScenes); // the light tiles follow a scene saved meanwhile
  const [draft, setDraft] = useState<FormAutomation>(initial);
  const [pad, setPad] = useState<Parameters<AskPad>[0] | null>(null);
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState('');
  const [picked, setPicked] = useState(false); // which lamps, by the owner
  const box = useRef<HTMLDivElement>(null);
  useEscape(() => { if (!asking) onClose(); });
  // Back closes the number pad first, then the form.
  useCardStep(true, () => {
    if (pad) { setPad(null); return true; }
    onClose();
    return false;
  });
  /** Where the questions were scrolled to when the number pad took their place. */
  const at = useRef(0);
  const page = () => box.current?.closest<HTMLElement>('.page');
  // The form starts at its top, and a screen reader starts there too.
  useLayoutEffect(() => {
    if (bare) box.current?.scrollIntoView?.({ block: 'nearest' });
    else page()?.scrollTo?.({ top: 0 });
    box.current?.focus({ preventScroll: true });
  }, []);
  // The pad is shown from its top; leaving it, the questions are where they were.
  const typing = !!pad, typed = useRef(false);
  useLayoutEffect(() => {
    if (!typing && !typed.current) return;
    typed.current = typing;
    if (bare) box.current?.scrollIntoView?.({ block: 'nearest' });
    else page()?.scrollTo?.({ top: typing ? 0 : at.current });
  }, [typing]);

  const zones = prefs.zones;
  const rooms = roomChoices(listedGroups(home, prefs), home);
  const where = whereWords(draft.targets, home, zones, fixtures);
  const saved = automations?.automations.find((a) => a.id === draft.id);
  const state = automations?.states.find((s) => s.id === draft.id);
  const running = !!state?.running;
  const look = { home, zones, scenes: store.scenes, shortcuts: prefs.shortcuts };
  const tiles = draft.kind === 'schedule' || draft.kind === 'day' ? lookTiles(draft.targets, look) : [];

  const change = (patch: object) => { setTried(''); setDraft((d) => ({ ...d, ...patch }) as FormAutomation); };
  const onLamps = (targets: AutoTargets) => { setTried(''); setPicked(true); setDraft((d) => retarget(d, targets, look)); };
  const askPad: AskPad = (p) => { at.current = page()?.scrollTop ?? 0; setPad(p); };

  const noLamps = whyNoLamps(draft, home, zones);
  const why = noLamps ?? (needsSun(draft) && !site ? 'Tell Lumen where you live first, or pick a time.' : null);

  const save = async () => {
    setSaving(true);
    // A name the owner or the AI gave stays; one made here follows the room.
    const ours = !initial.name || initial.name === autoName(initial, whereWords(initial.targets, home, zones, fixtures));
    const next: FormAutomation = ours ? { ...draft, name: autoName(draft, where) } : draft;
    const ok = await store.automations.save(next);
    setSaving(false);
    if (ok) onSaved(next);
  };

  /** A Hue scene: played on the bridge for a whole room, else sent to the chosen lamps only. */
  const tryScene = async (sceneId: string, off: ReturnType<typeof goingOff>) => {
    if (wholeGroups(draft.targets)) { void store.recallHueScene(sceneId); return; }
    const scene = await store.provider.getHueScene(sceneId).catch(() => null);
    store.setLamps({ ...off, ...onlyFor(targetLamps(draft, home, zones), scene?.lights ?? {}) });
  };
  const tryIt = () => {
    const off = goingOff(draft.targets, home);
    const light = onlyOff(draft.targets) ? {} : endLight(draft, home, zones, new Date());
    if (light) store.setLamps({ ...off, ...light });
    else {
      const now = draft.kind === 'schedule' ? draft.look : draft.kind === 'day' ? slotNow(draft.slots, new Date()).look : null;
      if (now?.kind === 'hueScene') void tryScene(now.sceneId, off);
    }
    noteUndo(`Trying the light in ${where}.`);
    setTried(`Look: the lamps in ${where} changed.`);
  };

  const Icon = KIND_ICON[draft.kind];
  const which = (
    <WhichLamps kind={draft.kind} targets={draft.targets} guess={!saved && !bare && !picked} rooms={rooms} home={home} zones={zones} fixtures={fixtures} onChange={onLamps} />
  );
  const step = { which, askPad };
  return (
    <div className={bare ? 'clock-form' : 'clock-form plate'} ref={box} tabIndex={-1} role="region" aria-label={TITLE[draft.kind]}>
      {pad && <NumberPad kind={pad.kind} value={pad.value} name={pad.name} onStep={pad.set} onDone={pad.set} onBack={() => setPad(null)} />}
      {/* Kept while the pad is up, so what was opened in it stays open. */}
      <div className="clock-body" hidden={!!pad}>
        <div className="clock-head">
          <button type="button" className="btn icon" aria-label="Back" title="Back" onClick={onClose}><ChevronLeft size={22} aria-hidden="true" /></button>
          <h2 className="clock-form-title"><Icon size={24} aria-hidden="true" /> {TITLE[draft.kind]}</h2>
        </div>
        {draft.kind === 'wake' || draft.kind === 'sleep' ? <WakeSleep {...step} draft={draft} change={change} />
          : draft.kind === 'schedule' ? (
            <Schedule {...step} draft={draft} tiles={tiles} change={change}
              onThroughDay={() => setDraft({ ...newDay({ id: newAutomationId(), timeZone: draft.timeZone, groupId: '' }), targets: draft.targets })} />
          ) : <DaySlots {...step} draft={draft} tiles={tiles} change={change} />}
        <button type="button" className="btn large clock-wide" disabled={!!noLamps} onClick={tryIt}><Eye size={20} aria-hidden="true" /> Try it</button>
        <p className="clock-say" role="status">{tried}</p>
        {why && <p className="clock-bad" id="clock-why">{why}</p>}
        <div className="clock-save">
          <button type="button" className="btn primary large clock-wide" disabled={!!why || saving} aria-describedby={why ? 'clock-why' : undefined}
            onClick={() => void save()}><Check size={20} aria-hidden="true" /> Save</button>
        </div>
        {saved && (
          <div className="clock-two">
            {running
              ? <button type="button" className="btn" onClick={() => void store.automations.stop(saved.id)}><Square size={18} aria-hidden="true" /> Stop</button>
              : <button type="button" className="btn" onClick={() => void store.automations.run(saved.id)}><Play size={18} aria-hidden="true" /> Play now</button>}
            <button type="button" className="btn danger" onClick={() => setAsking(true)}><Trash2 size={18} aria-hidden="true" /> Delete</button>
          </div>
        )}
        {/* What went wrong with a Play: the rows that say so stand behind this form. */}
        {state?.lastError && <p className="clock-bad" role="status">{state.lastError}</p>}
      </div>
      {asking && saved && (
        <ConfirmDialog title={`Delete “${rowTitle(saved, home)}”?`} confirmLabel="Yes, delete it" cancelLabel="Keep it"
          onCancel={() => setAsking(false)}
          onConfirm={() => { setAsking(false); void store.automations.remove(saved.id).then((ok) => { if (ok) onClose(); }); }}>
          It will not happen any more. Your lamps stay as they are.
        </ConfirmDialog>
      )}
    </div>
  );
}
