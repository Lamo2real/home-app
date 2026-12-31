/** "Every day": which lamps, a time of day or the sun's, the days and the light it gets (docs/AUTOMATIONS.md). */
import { Power, SunMoon } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import type { TimeSpec } from '../../../../shared/contract';
import { onlyOff, sameLook, type LookTile, type Of } from '../../lib/automations';
import { navigate, useApp } from '../context';
import { Opal, useGlow } from '../parts/lamp';
import { Choices, DayChips, Step, TimeKeys, type AskPad } from './parts';

/** Sunrise and sunset need to know where the home is (E7). */
export function NeedSite() {
  return (
    <div className="notice warn clock-need" role="status">
      <SunMoon size={20} aria-hidden="true" />
      <div>
        <p>Tell Lumen where you live first.</p>
        <button type="button" className="btn" onClick={() => navigate('/settings/sun')}>Sun and weather</button>
      </div>
    </div>
  );
}

const WHEN = [{ value: 'clock' as const, word: 'A time' }, { value: 'sunrise' as const, word: 'Sunrise' }, { value: 'sunset' as const, word: 'Sunset' }];
const SLOW = [{ value: 0, word: 'At once' }, { value: 1, word: '1 min' }, { value: 10, word: '10 min' }, { value: 30, word: '30 min' }];

const timeOfKind = (at: TimeSpec['at']): TimeSpec => (at === 'clock' ? { at, time: '18:00' } : { at, offsetMin: 0 });

export function Schedule({ draft, which, tiles, change, askPad, onThroughDay }: {
  draft: Of<'schedule'>; which: ReactNode; tiles: readonly LookTile[];
  change: (patch: Partial<Of<'schedule'>>) => void; askPad: AskPad; onThroughDay: () => void;
}) {
  const glow = useGlow();
  const site = useApp((s) => !!s.layout.site);
  const picked = tiles.find((t) => sameLook(t.look, draft.look));
  const hue = tiles.filter((t) => t.hue);
  const tile = (t: LookTile) => (
    <button type="button" key={t.key} className="chip clock-tile" aria-pressed={picked?.key === t.key} onClick={() => change({ look: t.look })}>
      {t.key === 'off' ? <Power size={24} aria-hidden="true" />
        : t.state ? <Opal on glow={glow({ xy: t.state.xy, mirek: t.state.mirek, brightness: t.state.brightness ?? 60 })} />
          : <Opal on glow={{ '--g-core': '#fff', '--g-body': t.swatch ?? '#ffd9a8', '--g-halo': t.swatch ?? '#ffd9a8' } as CSSProperties} />}
      {/* A number is never parted from its sign. */}
      <span className="clock-tile-name">{t.name.replace(/(\d) (?=%|K\b)/g, '$1\u00a0')}</span>
    </button>
  );
  return (
    <>
      <Step n={1} title="Which lamps?">{which}</Step>
      <Step n={2} title="When?">
        <Choices label="When?" className="clock-three" value={draft.time.at} items={WHEN}
          onPick={(at) => { if (at !== draft.time.at) change({ time: timeOfKind(at) }); }} />
        <TimeKeys time={draft.time} name="Every day" askPad={askPad} onChange={(time) => change({ time })} />
        {draft.time.at !== 'clock' && !site && <NeedSite />}
      </Step>
      <Step n={3} title="Which days?"><DayChips days={draft.days} onPick={(days) => change({ days })} /></Step>
      {/* Lamps that only go off need no light, and nothing to switch off later. */}
      {!onlyOff(draft.targets) && (
        <>
          <Step n={4} title="What light?" help={picked ? undefined : 'Now: the light it has had.'}>
            <div className="clock-tiles" role="group" aria-label="What light?">{tiles.filter((t) => !t.hue).map(tile)}</div>
            {hue.length > 0 && (
              <>
                <h4 className="clock-step-title">From the Hue app</h4>
                <div className="clock-tiles" role="group" aria-label="Scenes from the Hue app">{hue.map(tile)}</div>
              </>
            )}
          </Step>
          <Step n={5} title="How slowly?">
            <Choices label="How slowly?" className="clock-four" value={draft.fadeMin} items={SLOW} onPick={(fadeMin) => change({ fadeMin })} />
          </Step>
          <Step n={6} title="Stop at">
            <button type="button" className="btn clock-toggle" role="switch" aria-checked={!!draft.end}
              onClick={() => change({ end: draft.end ? undefined : { at: 'clock', time: '23:00' } })}>
              <span>Turn off later</span><span className="switch" aria-hidden="true" data-on={!!draft.end} />
            </button>
            {draft.end && <TimeKeys time={draft.end} name="Stop at" askPad={askPad} onChange={(end) => change({ end })} />}
            {draft.end && draft.end.at !== 'clock' && !site && <NeedSite />}
          </Step>
        </>
      )}
      <button type="button" className="btn clock-more" onClick={onThroughDay}><SunMoon size={20} aria-hidden="true" /> Change through the day</button>
    </>
  );
}
