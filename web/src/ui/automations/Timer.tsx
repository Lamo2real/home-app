/** "Lamps off in": a room, then one press for 5 to 60 minutes (docs/AUTOMATIONS.md). */
import { Square, Timer as TimerIcon } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { newAutomationId, oneGroupOf, roomChoices, runningWords, timerFor, TIMER_KEYS, hereZone } from '../../lib/automations';
import { listedGroups } from '../../lib/groups';
import { useApp, useAppStore } from '../context';
import { NumberPad } from '../parts/NumberPad';
import { useCardStep } from '../use-card-step';
import { RoomChips } from './parts';

/** The countdowns going now, each with Stop, and what went wrong with one. `groupId`: only that room's; `id`: only it. */
export function RunningTimers({ groupId, id }: { groupId?: string; id?: string }) {
  const store = useAppStore();
  const home = useApp((s) => s.home)!;
  const zones = useApp((s) => s.prefs.zones);
  const fixtures = useApp((s) => s.layout.fixtures);
  const all = useApp((s) => s.automations);
  return (
    <>
      {all?.automations.filter((a) => a.kind === 'timer' && (!groupId || oneGroupOf(a.targets) === groupId) && (!id || a.id === id)).map((a) => {
        const state = all.states.find((s) => s.id === a.id);
        const words = state ? runningWords(a, state, home, zones, fixtures) : null;
        if (!words && !state?.lastError) return null;
        return (
          <div key={a.id} className="clock-going" data-testid="clock-going">
            {words && (
              <>
                <p role="status"><TimerIcon size={20} aria-hidden="true" /> {words}</p>
                <button type="button" className="btn" onClick={() => void store.automations.stop(a.id)}><Square size={18} aria-hidden="true" /> Stop</button>
              </>
            )}
            {state?.lastError && <p className="clock-bad">{state.lastError}</p>}
          </div>
        );
      })}
    </>
  );
}

/** `onStart`: a countdown was asked for. */
export function Timer({ onStart }: { onStart?: () => void }) {
  const store = useAppStore();
  const home = useApp((s) => s.home)!;
  const prefs = useApp((s) => s.prefs);
  const [picked, setPicked] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  const [typing, setTyping] = useState(false);
  const [busy, setBusy] = useState(false);
  const rooms = roomChoices(listedGroups(home, prefs), home);
  const room = rooms.find((g) => g.id === picked) ?? rooms[0]!;

  // Back closes the number pad, not the Clock.
  useCardStep(typing, () => { setTyping(false); return false; });
  // The pad is brought wholly into sight, and so is what a press started.
  const box = useRef<HTMLElement>(null), going = useRef<HTMLDivElement>(null);
  const [started, setStarted] = useState(0);
  useLayoutEffect(() => { if (typing) box.current?.scrollIntoView?.({ block: 'nearest' }); }, [typing]);
  useLayoutEffect(() => { if (started) going.current?.scrollIntoView?.({ block: 'nearest' }); }, [started]);

  const start = async (minutes: number) => {
    if (busy) return;
    onStart?.();
    setBusy(true);
    const all = store.get().automations?.automations ?? [];
    const ok = await store.automations.startTimer(timerFor(all, room.id, { id: newAutomationId(), timeZone: hereZone() }, minutes, flash, room.name));
    setBusy(false);
    if (ok) setStarted((n) => n + 1);
  };

  return (
    <section className="clock-timer plate" aria-label="Lamps off in" ref={box}>
      {typing ? (
        <NumberPad kind="minutes" value={15} name={room.name} onStep={() => {}} onDone={(n) => void start(n)} onBack={() => setTyping(false)} />
      ) : (
        <>
          <h2 className="section-title">Lamps off in</h2>
          {/* Over the keys: what a press started shows where the eyes are, on the smallest phone too. */}
          <div className="clock-now" ref={going}><RunningTimers /></div>
          <RoomChips rooms={rooms} value={room.id} onPick={setPicked} />
          <div className="clock-minutes" role="group" aria-label="How long?">
            {TIMER_KEYS.map((m) => (
              <button type="button" key={m} className="btn clock-minute" aria-label={`${m} minutes`} disabled={busy} onClick={() => void start(m)}>
                <span className="num">{m}</span><span className="clock-unit">min</span>
              </button>
            ))}
            <button type="button" className="btn clock-minute" onClick={() => setTyping(true)}>Other</button>
          </div>
          <button type="button" className="btn clock-toggle" role="switch" aria-checked={flash} onClick={() => setFlash(!flash)}>
            <span>One soft blink at the end</span><span className="switch" aria-hidden="true" data-on={flash} />
          </button>
        </>
      )}
    </section>
  );
}
