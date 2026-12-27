/** "Wake up" and "Go to sleep": four or five questions, already answered (docs/AUTOMATIONS.md). */
import { ChevronDown, ChevronUp, MoonStar, Power } from 'lucide-react';
import { useState } from 'react';
import { clockText, shiftTime, type Of } from '../../lib/automations';
import { kelvinToContractMirek, mirekToShownKelvin } from '../../lib/color';
import type { Group } from '../../lib/groups';
import { BrightBlock, WarmBlock } from '../parts/light-keys';
import { Choices, DayChips, RoomChips, Step, TimeKeys, type AskPad } from './parts';

export type WakeSleepProps = {
  draft: Of<'wake'> | Of<'sleep'>;
  rooms: readonly Group[];
  room: string | null;
  onRoom: (id: string) => void;
  change: (patch: Partial<Of<'wake'>> | Partial<Of<'sleep'>>) => void;
  askPad: AskPad;
};

const SLOW = [10, 20, 30].map((m) => ({ value: m, word: `${m} minutes` }));
const OFF_AFTER = [{ value: 0, word: 'Never' }, { value: 30, word: '30 min' }, { value: 60, word: '1 hour' }, { value: 120, word: '2 hours' }];

export function WakeSleep({ draft, rooms, room, onRoom, change, askPad }: WakeSleepProps) {
  const [more, setMore] = useState(false);
  const wake = draft.kind === 'wake';
  const clock = draft.time.at === 'clock' ? draft.time.time : null;
  const say = clock === null ? undefined : wake
    ? `It starts to get light at ${clockText(shiftTime(clock, -draft.fadeMin))}. At ${clockText(clock)} it is bright.`
    : `It starts to get darker at ${clockText(clock)}. At ${clockText(shiftTime(clock, draft.fadeMin))} it is ${draft.end === 'off' ? 'off' : 'a night light'}.`;
  return (
    <>
      <Step n={1} title="Which room?"><RoomChips rooms={rooms} value={room} onPick={onRoom} /></Step>
      <Step n={2} title="What time?" help={say}>
        <TimeKeys time={draft.time} name={wake ? 'Wake up' : 'Go to sleep'} askPad={askPad} onChange={(time) => change({ time })} />
      </Step>
      <Step n={3} title="Which days?"><DayChips days={draft.days} onPick={(days) => change({ days })} /></Step>
      <Step n={4} title="How slowly?">
        <Choices label="How slowly?" className="clock-three" value={draft.fadeMin} items={SLOW} onPick={(fadeMin) => change({ fadeMin })} />
        {!SLOW.some((c) => c.value === draft.fadeMin) && <p className="clock-say">Now: {draft.fadeMin} minutes.</p>}
      </Step>
      {draft.kind === 'sleep' ? (
        <Step n={5} title="At the end">
          <Choices label="At the end" className="clock-two" value={draft.end} onPick={(end) => change({ end })} items={[
            { value: 'off' as const, word: <><Power size={20} aria-hidden="true" /> Off</> },
            { value: 'nightlight' as const, word: <><MoonStar size={20} aria-hidden="true" /> Night light</> },
          ]} />
        </Step>
      ) : (
        <>
          <button type="button" className="btn clock-more" aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? <ChevronUp size={20} aria-hidden="true" /> : <ChevronDown size={20} aria-hidden="true" />} More
          </button>
          {more && (
            <div className="clock-step">
              <BrightBlock value={draft.brightness} label="Brightness" light={{ mirek: draft.mirek }}
                onKey={(brightness) => change({ brightness })} onSlide={(brightness) => change({ brightness })}
                onType={() => askPad({ kind: 'bright', value: draft.brightness, name: 'Wake up', set: (brightness) => change({ brightness }) })} />
              <WarmBlock kelvin={mirekToShownKelvin(draft.mirek ?? kelvinToContractMirek(4000))}
                onKey={(k) => change({ mirek: kelvinToContractMirek(k) })} onSlide={(k) => change({ mirek: kelvinToContractMirek(k) })}
                onType={() => askPad({ kind: 'warm', value: mirekToShownKelvin(draft.mirek ?? 250), name: 'Wake up', set: (k) => change({ mirek: kelvinToContractMirek(k) }) })} />
              <h4 className="clock-step-title">Off after</h4>
              <Choices label="Off after" className="clock-four" value={draft.offAfterMin ?? 0} items={OFF_AFTER}
                onPick={(m) => change({ offAfterMin: m || undefined })} />
            </div>
          )}
        </>
      )}
    </>
  );
}
