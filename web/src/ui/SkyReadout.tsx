/** What the sky is doing over the home, in Live (docs/LIVE-SUN.md): one line on a key, and a card with the details. */
import { CloudOff, MapPin, RotateCw, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { SkyResponse } from '../../../shared/contract';
import { clock, describeSun, type LiveView } from '../state/live';
import type { SkyStatus } from '../state/store';
import { navigate, useApp, useAppStore } from './context';
import { useMediaQuery } from './media';

/** Live without a location: one line pointing to where it is set. */
export function LivePrompt() {
  return (
    <div className="sky-row">
      <p className="scope-note glass wrap sky-prompt" role="status">
        <MapPin size={18} aria-hidden="true" />
        Live needs to know where the home is.
        <button className="scope-link" onClick={() => navigate('/settings/sun')}>Set the location in Settings</button>
      </p>
    </div>
  );
}

const pct = (v: number) => `${Math.round(v)} %`;
const watts = (v: number) => `${Math.round(v)} W/m²`;

/** What the readout says about the weather's freshness, if anything needs saying. */
function weatherNote(sky: SkyResponse | null, status: SkyStatus, demo: boolean): string | null {
  if (demo) return 'Simulated weather in the demo home.';
  if (sky?.stale) return 'The weather service isn’t answering. This is its last reading.';
  if (!sky && status === 'unavailable') return 'The weather isn’t available right now, so the light assumes a clear sky.';
  if (!sky && status === 'loading') return 'Getting the weather…';
  if (sky && status === 'unavailable') return 'Couldn’t refresh the weather. This is the last reading.';
  return null;
}

/**
 * The Live readout: a key saying what the sky is doing, and a card with the detail
 * (sunrise, sunset, cloud, direct and diffuse light, when the weather was last updated).
 */
export function SkyReadout({ view }: { view: LiveView }) {
  // Below 480 px the long line would wrap in its pill: fewer words there.
  const narrow = useMediaQuery('(max-width: 479px), (max-height: 500px)');
  const store = useAppStore();
  const sky = useApp((s) => s.sky);
  const status = useApp((s) => s.skyStatus);
  const demo = useApp((s) => s.mode === 'demo');
  const [open, setOpen] = useState(false);
  const cardId = useId();
  const rowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const onDown = (e: PointerEvent) => { if (!rowRef.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('pointerdown', onDown); };
  }, [open]);

  const note = weatherNote(sky, status, demo);
  const failing = !demo && (status === 'unavailable' || !!sky?.stale);
  const t = (d: Date | null) => (d ? clock(d) : '—');

  return (
    <div className="sky-row" ref={rowRef}>
      <button
        className="chip glass sky-chip" data-sun={view.direct ? 'direct' : view.up ? 'up' : 'down'}
        aria-expanded={open} aria-controls={cardId} onClick={() => setOpen((o) => !o)}
        title="What the sky is doing over the home"
      >
        <span className="sky-dot" aria-hidden="true" />
        <span className="chip-text sky-summary" aria-live="polite">{narrow ? view.short : view.summary}</span>
        {failing && <CloudOff size={18} aria-label="Weather not up to date" />}
      </button>
      {open && (
        <section className="sky-card glass" id={cardId} role="dialog" aria-label="Live sky">
          <div className="sky-card-head">
            <div>
              <h2 className="sky-card-title">Live sky</h2>
              <p className="sky-card-sub">{view.summary}</p>
            </div>
            <button className="insp-close" onClick={() => setOpen(false)} aria-label="Close"><X size={20} strokeWidth={1.8} aria-hidden="true" /></button>
          </div>
          <dl className="sky-facts num">
            <div><dt>Sun</dt><dd>{describeSun(view.sun)}</dd></div>
            <div><dt>Sunrise</dt><dd>{t(view.todaySunrise)}</dd></div>
            <div><dt>Sunset</dt><dd>{t(view.sunset)}</dd></div>
            <div><dt>Cloud cover</dt><dd>{sky ? pct(sky.cloudCover) : '—'}</dd></div>
            <div><dt>Direct sun</dt><dd>{sky ? watts(sky.directRadiation) : '—'}</dd></div>
            <div><dt>Diffuse light</dt><dd>{sky ? watts(sky.diffuseRadiation) : '—'}</dd></div>
            <div><dt>Weather updated</dt><dd>{sky ? clock(new Date(sky.fetchedAt)) : '—'}</dd></div>
          </dl>
          {note && <p className="sky-note" data-tone={failing ? 'warn' : 'info'}>{note}</p>}
          <div className="sky-card-actions">
            {failing && (
              <button className="btn" onClick={() => store.refreshSky()}><RotateCw size={18} aria-hidden="true" /> Try again</button>
            )}
            <button className="btn" onClick={() => { setOpen(false); navigate('/settings/sun'); }}>
              <MapPin size={18} aria-hidden="true" /> Location
            </button>
          </div>
          <p className="sky-source">{demo ? 'Sun position computed for the demo home in Stockholm.' : 'Sun position computed on this device. Weather from Open-Meteo for the area around the home.'}</p>
        </section>
      )}
    </div>
  );
}
