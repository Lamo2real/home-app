/**
 * The Clock tab, at /clock (`store.automations`, docs/AUTOMATIONS.md, docs/drawings/hue-w5.html): leaving and home,
 * wake up, go to sleep and every day, a countdown, what is set, the automatic lamps and what the Hue app made. A computer
 * has the form beside it all; a phone shows one or the other.
 */
import { ranWords } from '../../lib/buttons';
import { CalendarDays, ChevronRight, DoorOpen, House, Moon, Sunrise, Sunset } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import {
  firstRoom, hereZone, lookTiles, newAutomationId, newSchedule, newSleep, newWake, roomChoices, rowSub, rowTitle,
  type FormAutomation,
} from '../../lib/automations';
import { listedGroups } from '../../lib/groups';
import { allShortcuts } from '../../lib/shortcuts';
import { navigate, useApp, useAppStore } from '../context';
import { ConnectHue, NoLamps } from '../parts/empty';
import { awaitNote, noteUndo } from '../undo-note';
import { useDropCardStep } from '../use-card-step';
import { BridgeList } from './BridgeList';
import { Editor } from './Editor';
import { AutomationRows } from './parts';
import { Timer } from './Timer';
import { useClock } from './use-clock';

const DOORS = [
  { kind: 'wake', word: 'Wake up', Icon: Sunrise },
  { kind: 'sleep', word: 'Go to sleep', Icon: Moon },
  { kind: 'schedule', word: 'Every day', Icon: CalendarDays },
] as const;

export function AutomationsScreen() {
  const home = useApp((s) => s.home);
  const status = useApp((s) => s.status);
  return (
    <div className="page clock-page">
      <div className="page-inner">
        <header className="page-head">
          <div>
            <h1 className="page-title">Clock</h1>
            <p className="page-sub">Lamps that change by themselves.</p>
          </div>
        </header>
        {status === 'unlinked' ? <ConnectHue what="your clock" />
          : !home ? <div className="empty">Loading your lights…</div>
          : !home.lights.length ? <NoLamps />
          : <Clock />}
      </div>
    </div>
  );
}

function Clock() {
  const store = useAppStore();
  const home = useApp((s) => s.home)!;
  const prefs = useApp((s) => s.prefs);
  const { automations, status } = useClock();
  const [form, setForm] = useState<FormAutomation | null>(null);
  const [done, setDone] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useDropCardStep();
  // After Save the page is at its top again, where it says what was saved.
  useLayoutEffect(() => { if (done) box.current?.closest('.page')?.scrollTo?.({ top: 0 }); }, [done]);

  const open = (kind: (typeof DOORS)[number]['kind']) => {
    const rooms = roomChoices(listedGroups(home, prefs), home);
    const n = { id: newAutomationId(), timeZone: hereZone(), groupId: firstRoom(rooms, kind) };
    setDone('');
    if (kind === 'wake') setForm(newWake(n));
    else if (kind === 'sleep') setForm(newSleep(n));
    else {
      const tiles = lookTiles({ groupIds: [n.groupId], lightIds: [] }, { home, zones: prefs.zones, scenes: store.scenes, shortcuts: prefs.shortcuts });
      setForm(newSchedule(n, (tiles.find((t) => t.key === 'scene:evening') ?? tiles[0]!).look));
    }
  };

  const press = async (id: 'leaving' | 'home') => {
    const button = allShortcuts(prefs.shortcuts).find((s) => s.id === id)!;
    // What the button does may have been changed: the words are of that.
    const words = home ? ranWords(button, { home, zones: prefs.zones, scenes: store.scenes }) : `${button.name} is on.`;
    const said = awaitNote();
    try {
      if (await store.runShortcut(id)) noteUndo(words);
    } finally { said(); }
  };

  const rows = automations?.automations.filter((a) => a.kind !== 'timer') ?? [];

  return (
    <div className="clock" ref={box} data-open={form ? true : undefined}>
      {done && !form && <p className="clock-done" role="status">{done}</p>}
      <div className="clock-grid">
        <div className="clock-left">
          <div className="clock-two">
            <button type="button" className="btn clock-away" onClick={() => void press('leaving')}><DoorOpen size={24} aria-hidden="true" /> I’m leaving</button>
            <button type="button" className="btn clock-away" onClick={() => void press('home')}><House size={24} aria-hidden="true" /> I’m home</button>
          </div>
          <div className="clock-doors" role="group" aria-label="Set a time">
            {DOORS.map(({ kind, word, Icon }) => (
              <button type="button" key={kind} className="chip clock-door" aria-pressed={form?.kind === kind} onClick={() => open(kind)}>
                <Icon size={40} strokeWidth={1.6} aria-hidden="true" /> <span>{word}</span>
              </button>
            ))}
          </div>
          <Timer onStart={() => setDone('')} />
        </div>
        <div className="clock-right">
          {form ? (
            <Editor key={form.id} initial={form} onClose={() => setForm(null)}
              onSaved={(a) => { setForm(null); setDone(`Saved: ${rowTitle(a, home)}, ${rowSub(a, home, prefs.zones, store.get().layout.fixtures)}.`); }} />
          ) : (
            <>
              <section className="clock-set" aria-label="Already set">
                <h2 className="section-title">Already set</h2>
                {rows.length
                  ? <AutomationRows label="Already set" items={rows} states={automations!.states} onOpen={(a) => { setDone(''); setForm(a as FormAutomation); }} />
                  : status === 'unavailable' ? (
                    <div className="notice warn" role="alert">
                      <div>
                        <p>Lumen can’t reach your clock just now.</p>
                        <button type="button" className="btn" onClick={() => void store.automations.load()}>Try again</button>
                      </div>
                    </div>
                  ) : <p className="clock-say">{automations ? 'Nothing yet. Press Wake up, Go to sleep or Every day.' : 'Loading your clock…'}</p>}
              </section>
              <button type="button" className="btn clock-daylight" onClick={() => navigate('/settings/sun')}>
                <span className="clock-sign"><Sunset size={22} aria-hidden="true" /></span>
                <span className="clock-row-text">
                  <span className="clock-row-name">Automatic lamps</span>
                  <span className="clock-row-sub">Lamps follow the day</span>
                </span>
                <ChevronRight size={22} aria-hidden="true" />
              </button>
              <BridgeList />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
