/**
 * One lamp's panel (docs/LOOK.md "The lamp panel"): its glass in its own light, a switch, two dimmers and glass beads.
 * On a computer it stands at the right and the home makes room; on a phone it comes up from below.
 */
import { AlertTriangle, ChevronDown, MapPin, Move, Snowflake, Sun, SunDim, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from 'react';
import { hexToRgb, kelvinToMirek, mirekToKelvin, rgbToXy } from '../lib/color';
import { REASONS, navigate, useApp, useAppStore, useEscape, viewLight } from './context';
import { BEADS, isBead, placeWord, warmthWord } from './look/words';
import { matchesNow } from './media';
import { doneOnce, useIgnite } from './motion';
import { Opal, useGlow } from './parts/lamp';

export function Inspector({ lightId, onClose }: { lightId: string; onClose: () => void }) {
  const store = useAppStore();
  const view = useApp((s) => viewLight(s, lightId));
  const editMode = useApp((s) => s.editMode);
  const demo = useApp((s) => s.mode === 'demo');
  const glow = useGlow();
  // The lamp on the plan that shows this light: its place and height can be changed from here.
  const fixture = useApp((s) => s.layout.fixtures.find((f) => f.hueLightId === lightId));
  // A swipe down on the sheet (not on a slider or a button) closes it, as the handle on top suggests.
  const swipe = useRef<{ y: number; id: number } | null>(null);
  const onDown = (e: RPointerEvent<HTMLElement>) => {
    if ((e.target as Element).closest('input, button, label, select')) return;
    swipe.current = { y: e.clientY, id: e.pointerId };
  };
  const onMove = (e: RPointerEvent<HTMLElement>) => {
    const s0 = swipe.current;
    if (!s0 || s0.id !== e.pointerId) return;
    if (e.clientY - s0.y > 80) { swipe.current = null; onClose(); }
  };
  const onUp = () => { swipe.current = null; };
  // Slider positions follow the hand while dragging; the bulb's state is still the truth shown elsewhere.
  const [drag, setDrag] = useState<{ brightness?: number; kelvin?: number }>({});
  /** The exact numbers, and where the lamp's state comes from: asked for, not in the way. */
  const [details, setDetails] = useState(false);
  const facts = useRef<HTMLDListElement>(null);
  // They open at the end of the panel: on a small screen it scrolls to them, or the key would look dead.
  useEffect(() => { if (details) facts.current?.scrollIntoView?.({ block: 'nearest', behavior: matchesNow('(prefers-reduced-motion: reduce)') ? 'instant' : 'smooth' }); }, [details]);
  useEscape(onClose);

  const lit = !!view && view.shown.on && view.light.reachable;
  const ignited = useIgnite(lit);
  const range = view?.light.mirekRange;
  /** The warmth slot shows what each place on it gives: the lamp's own whites, from warm to cool. */
  const whites = useMemo(() => {
    if (!range) return '';
    const stops = [0, 1, 2, 3, 4, 5, 6].map((i) => (glow({ mirek: range[1] - ((range[1] - range[0]) * i) / 6, brightness: 60 }) as Record<string, string>)['--g-body']);
    return `linear-gradient(90deg, ${stops.join(', ')})`;
  }, [range?.[0], range?.[1], glow]);
  if (!view) return null;
  const { light, shown } = view;
  const brightness = drag.brightness ?? shown.brightness;
  const kelvin = drag.kelvin ?? (shown.mirek ? mirekToKelvin(shown.mirek) : 2700);
  const [kMin, kMax] = [mirekToKelvin(light.mirekRange[1]), mirekToKelvin(light.mirekRange[0])];
  const own = glow({ ...shown, brightness: Math.max(1, brightness) });
  const off = !shown.on && drag.brightness === undefined;
  const level = Math.max(1, Math.round(brightness));
  const k = Math.min(kMax, Math.max(kMin, kelvin));
  const waiting = view.state === 'pending';

  return (
    <section className="inspector plate near" aria-label={`${light.name} controls`} role="dialog" data-arrange={editMode || undefined}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      <span className="sheet-handle" aria-hidden="true" />
      <div className="insp-head">
        <span className="insp-lamp">
          {ignited > 0 && <span key={ignited} className="orb-bloom" aria-hidden="true" style={own} onAnimationEnd={doneOnce} />}
          <Opal className="big" on={lit} glow={own} />
        </span>
        <div className="insp-title">
          <h2 className="insp-name">{light.name}</h2>
          <p className="insp-sub">{view.room?.name ?? 'No room'}</p>
        </div>
        <div className="insp-power">
          {/* What it does, once: the numbers stand at their sliders. The word stands by the switch. */}
          <p className="state-line" data-state={view.state} aria-live="polite">
            {waiting && <span className="spinner" aria-hidden="true" />}
            {waiting ? 'Waiting for the lamp' : view.state === 'failed' ? 'Not confirmed' : shown.on ? 'On' : 'Off'}
          </p>
          <button
            className="switch" role="switch" aria-checked={shown.on} aria-label={light.name} data-waiting={waiting || undefined} style={own}
            onClick={() => store.toggleLight(light.id)} disabled={!light.reachable}
          />
        </div>
        <button className="btn icon insp-x" onClick={onClose} aria-label="Close" title="Close"><X size={20} aria-hidden="true" /></button>
      </div>

      {view.state === 'failed' && (
        <p className="notice warn" role="status">
          <AlertTriangle size={18} />
          <span>{REASONS[view.reason ?? ''] ?? 'Something went wrong with this lamp.'}</span>
        </p>
      )}

      {!demo && !light.reachable && view.state !== 'failed' && <p className="notice warn" role="status"><AlertTriangle size={18} /><span>{lampTruth(demo, false)}</span></p>}

      {light.supports.dimming && (
        <div className="field">
          <div className="field-head"><span>Brightness</span><output className="value" data-off={off || undefined}>{Math.round(brightness)} %</output></div>
          <div className="warm-row">
          <SunDim className="dim-end" size={18} strokeWidth={2} aria-hidden="true" />
          <input
            className="slider" type="range" min={1} max={100} step={1} value={level}
            aria-label="Brightness" disabled={!light.reachable} data-off={off} data-waiting={waiting || undefined}
            style={{ ...own, ['--v' as string]: ((level - 1) / 99) * 100 } as CSSProperties}
            onChange={(e) => { const b = Number(e.target.value); setDrag((d) => ({ ...d, brightness: b })); store.adjustLight(light.id, { brightness: b }); }}
            onPointerUp={() => setTimeout(() => setDrag((d) => ({ ...d, brightness: undefined })), 900)}
            onBlur={() => setDrag((d) => ({ ...d, brightness: undefined }))}
          />
          <Sun className="dim-end" size={24} strokeWidth={2} aria-hidden="true" />
          </div>
        </div>
      )}

      {light.supports.ct && (
        <div className="field">
          <div className="field-head"><span>Warmth</span><output className="value">{shown.xy && drag.kelvin === undefined ? 'Colour' : `${warmthWord(kelvin)} white`}</output></div>
          <div className="warm-row">
          <Candle />
          <input
            className="slider" type="range" min={kMin} max={kMax} step={50} value={k} data-all=""
            aria-label="Colour temperature" disabled={!light.reachable}
            style={{ ['--all' as string]: whites, ['--v' as string]: ((k - kMin) / Math.max(1, kMax - kMin)) * 100 } as CSSProperties}
            onChange={(e) => { const v = Number(e.target.value); setDrag((d) => ({ ...d, kelvin: v })); store.adjustLight(light.id, { mirek: kelvinToMirek(v) }); }}
            onPointerUp={() => setTimeout(() => setDrag((d) => ({ ...d, kelvin: undefined })), 900)}
            onBlur={() => setDrag((d) => ({ ...d, kelvin: undefined }))}
            aria-valuetext={shown.xy && drag.kelvin === undefined ? 'Colour' : `${warmthWord(kelvin)} white`}
          />
          <Snowflake className="warm-end" size={24} strokeWidth={1.9} aria-hidden="true" />
          </div>
        </div>
      )}

      {light.supports.color && (
        <div className="field">
          <div className="field-head"><span>Colour</span></div>
          <div className="beads" role="group" aria-label="Colour">
            {BEADS.map(({ name, xy }) => (
              <button key={name} className="bead" aria-label={name} title={name} aria-pressed={isBead(shown.xy, xy)} disabled={!light.reachable}
                onClick={() => store.adjustLight(light.id, { xy })}>
                <Opal on glow={glow({ xy, brightness: 45 })} />
              </button>
            ))}
            <label className="bead any" title="Any colour">
              <Opal on />
              <input type="color" aria-label="Pick any colour" defaultValue="#ffb35c" disabled={!light.reachable}
                onChange={(e) => store.adjustLight(light.id, { xy: rgbToXy(hexToRgb(e.target.value)) })} />
            </label>
          </div>
        </div>
      )}

      <div className="insp-place">
        {fixture && <span className="insp-height">{placeWord(Math.round(fixture.position[1] * 100))}</span>}
        <button className="btn insp-more" aria-expanded={details} onClick={() => setDetails(!details)}>
          Details <ChevronDown size={16} strokeWidth={2.2} aria-hidden="true" />
        </button>
        {fixture && (
          <button className="btn insp-move" onClick={() => { store.setPlanSelection({ type: 'fixture', id: fixture.id }); store.select(null); navigate('/plan'); }}>
            <MapPin size={18} aria-hidden="true" /> Change where it is
          </button>
        )}
      </div>
      {details && (
        <dl className="insp-details" ref={facts}>
          {light.supports.ct && !(shown.xy && drag.kelvin === undefined) && <div><dt>Exact warmth</dt><dd className="num">{Math.round(kelvin / 100) * 100} K</dd></div>}
          {fixture && <div><dt>How high it is</dt><dd className="num">{Math.round(fixture.position[1] * 100)} cm</dd></div>}
          {(demo || light.reachable) && <div><dt>{demo ? 'Is it real?' : 'Did it work?'}</dt><dd>{lampTruth(demo, light.reachable)}</dd></div>}
        </dl>
      )}

      {editMode && <div className="insp-foot"><span className="insp-hint"><Move size={16} aria-hidden="true" /> Drag the dot to move</span></div>}
    </section>
  );
}

/** The warm end of Warmth: light like a candle's. */
export function Candle() {
  return (
    <svg className="warm-end" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 2.5c2 2.2 2.6 3.4 2.6 4.6a2.6 2.6 0 0 1-5.2 0c0-1.2.6-2.4 2.6-4.6Z" fill="#f7b14d" /><path d="M12 9.7V12M8.5 12h7v9.5h-7zM6 21.5h12" />
    </svg>
  );
}

/** Where the lamp's state comes from, in plain words (PRODUCT.md "Never pretend"). */
export function lampTruth(demo: boolean, reachable: boolean): string {
  if (demo) return 'Pretend lamp (demo)';
  return reachable ? 'The lamp says it’s done' : 'Lumen can’t reach this lamp. Is it switched on at the wall?';
}
