/** "Change through the day": two to ten times, each with a light and how slowly it comes (docs/AUTOMATIONS.md). */
import { Plus, Trash2 } from 'lucide-react';
import type { DaySlot, TimeSpec } from '../../../../shared/contract';
import { AUTOMATION_LIMITS } from '../../../../shared/contract';
import {
  addSlot, atWords, clockText, DAY_LIGHTS, lightsNothing, lookWords, sameLook, toMinutes, fromMinutes, type LookTile, type Of,
} from '../../lib/automations';
import type { Group } from '../../lib/groups';
import { useApp } from '../context';
import { NeedSite } from './Schedule';
import { DayChips, RoomChips, Step, type AskPad } from './parts';

const FADES = [{ value: 0, word: 'At once' }, { value: 1, word: '1 minute' }, { value: 10, word: '10 minutes' }, { value: 30, word: '30 minutes' }];
const WHEN = [{ value: 'clock', word: 'At a time' }, { value: 'sunrise', word: 'At sunrise' }, { value: 'sunset', word: 'At sunset' }];

export function DaySlots({ draft, rooms, room, onRoom, tiles, change, askPad }: {
  draft: Of<'day'>; rooms: readonly Group[]; room: string | null; onRoom: (id: string) => void; tiles: readonly LookTile[];
  change: (patch: Partial<Of<'day'>>) => void; askPad: AskPad;
}) {
  const home = useApp((s) => s.home)!;
  const site = useApp((s) => !!s.layout.site);
  // No Off here: a time of the day only changes lamps that are on.
  const lights: LookTile[] = [...DAY_LIGHTS.map((d) => ({ key: d.key, name: d.name, look: { kind: 'state' as const, state: d.state } })), ...tiles.filter((t) => !lightsNothing(t.look))];
  // Morning, Bright day and Sleepy are also ready-made scenes with the same light: once is enough until one is changed.
  const changed = useApp((s) => s.prefs.readyScenes);
  const twice = (t: LookTile) => t.key.startsWith('scene:ready-') && !changed[t.key.slice('scene:'.length)] && DAY_LIGHTS.some((d) => d.name === t.name);
  const option = (t: LookTile) => <option key={t.key} value={t.key}>{t.name}</option>;
  const set = (i: number, patch: Partial<DaySlot>) => change({ slots: draft.slots.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const when = (i: number, at: string) => set(i, { time: (at === 'clock' ? { at, time: '12:00' } : { at, offsetMin: 0 }) as TimeSpec });
  return (
    <>
      <Step n={1} title="Which room?"><RoomChips rooms={rooms} value={room} onPick={onRoom} /></Step>
      <Step n={2} title="Which days?"><DayChips once={false} days={draft.days} onPick={(days) => change({ days })} /></Step>
      <Step n={3} title="The times" help="Only lamps that are on change.">
        <ol className="clock-slots">
          {draft.slots.map((s, i) => {
            const at = atWords(s.time);
            const picked = lights.find((t) => sameLook(t.look, s.look));
            const fades = FADES.some((f) => f.value === s.fadeMin) ? FADES : [...FADES, { value: s.fadeMin, word: `${s.fadeMin} minutes` }];
            return (
              <li key={i} className="clock-slot" data-testid="clock-slot">
                <select className="select" aria-label={`When, time ${i + 1}`} value={s.time.at} onChange={(e) => when(i, e.target.value)}>
                  {WHEN.map((w) => <option key={w.value} value={w.value}>{w.word}</option>)}
                </select>
                {s.time.at === 'clock' ? (
                  <button type="button" className="value clock-slot-time num" aria-label={`${clockText(s.time.time)}, type a time`}
                    onClick={() => {
                      const time = (s.time as { time: string }).time;
                      askPad({ kind: 'time', value: toMinutes(time), name: `Time ${i + 1}`, set: (n) => set(i, { time: { at: 'clock', time: fromMinutes(n) } }) });
                    }}>{clockText(s.time.time)}</button>
                ) : <span className="clock-slot-sun">{at}</span>}
                <label className="clock-slot-line">
                  <span>Light</span>
                  <select className="select" aria-label={`Light ${at}`} value={picked?.key ?? ''}
                    onChange={(e) => { const t = lights.find((x) => x.key === e.target.value); if (t) set(i, { look: t.look }); }}>
                    {!picked && <option value="">{lookWords(s.look, home)}</option>}
                    {lights.filter((t) => !t.hue && (t === picked || !twice(t))).map(option)}
                    {lights.some((t) => t.hue) && <optgroup label="From the Hue app">{lights.filter((t) => t.hue).map(option)}</optgroup>}
                  </select>
                </label>
                <label className="clock-slot-line">
                  <span>How slowly</span>
                  <select className="select" aria-label={`How slowly ${at}`} value={s.fadeMin} onChange={(e) => set(i, { fadeMin: Number(e.target.value) })}>
                    {fades.map((f) => <option key={f.value} value={f.value}>{f.word}</option>)}
                  </select>
                </label>
                {draft.slots.length > AUTOMATION_LIMITS.minSlots && (
                  <button type="button" className="btn ghost danger clock-slot-off" aria-label={`Remove the time ${at}`}
                    onClick={() => change({ slots: draft.slots.filter((_, j) => j !== i) })}><Trash2 size={18} aria-hidden="true" /> Remove</button>
                )}
              </li>
            );
          })}
        </ol>
        {draft.slots.length < AUTOMATION_LIMITS.maxSlots && (
          <button type="button" className="btn" onClick={() => change({ slots: addSlot(draft.slots) })}><Plus size={20} aria-hidden="true" /> Add a time</button>
        )}
        {!site && draft.slots.some((s) => s.time.at !== 'clock') && <NeedSite />}
      </Step>
    </>
  );
}
