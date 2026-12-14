import { AlertTriangle, Lightbulb, MapPin, Move, X } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { hexToRgb, kelvinToMirek, mirekToKelvin, rgbToHex, rgbToXy, xyToRgb, kelvinToRgb } from '../lib/color';
import { doneOnce, useIgnite } from './motion';
import { REASONS, describeShown, navigate, useApp, useAppStore, viewLight } from './context';

const COLORS = ['#ff6a3d', '#ff9f43', '#ffd166', '#7bd389', '#4cc9f0', '#5a5bd8', '#b072e6', '#ff5d8f'];

/** Track for the warmth slider: actual black-body colours across the lamp's range. */
function warmthTrack(min: number, max: number) {
  const stops: string[] = [];
  for (let i = 0; i <= 6; i++) {
    const mirek = max - ((max - min) * i) / 6; // warm on the left
    stops.push(rgbToHex(kelvinToRgb(mirekToKelvin(mirek))));
  }
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

export function Inspector({ lightId, onClose }: { lightId: string; onClose: () => void }) {
  const store = useAppStore();
  const view = useApp((s) => viewLight(s, lightId));
  const editMode = useApp((s) => s.editMode);
  const demo = useApp((s) => s.mode === 'demo');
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
  useEffect(() => setDrag({}), [lightId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const lit = !!view && view.shown.on && view.light.reachable;
  const ignited = useIgnite(lit);
  if (!view) return null;
  const { light, shown } = view;
  const brightness = drag.brightness ?? shown.brightness;
  const kelvin = drag.kelvin ?? (shown.mirek ? mirekToKelvin(shown.mirek) : 2700);
  const [kMin, kMax] = [mirekToKelvin(light.mirekRange[1]), mirekToKelvin(light.mirekRange[0])];
  const shownHex = shown.xy ? rgbToHex(xyToRgb(shown.xy)) : null;

  return (
    <section className="inspector glass" aria-label={`${light.name} controls`} role="dialog"
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      <div className="insp-head">
        <div className="lamp-orb" data-on={lit} style={{ ['--lamp' as string]: view.color }}>
          {ignited > 0 && <span key={ignited} className="orb-bloom" aria-hidden="true" onAnimationEnd={doneOnce} />}
          <Lightbulb size={20} strokeWidth={1.8} />
        </div>
        <div className="insp-title">
          <h2 className="insp-name">{light.name}</h2>
          <p className="insp-sub">
            <span>{view.room?.name ?? 'No room'}</span>
            <span aria-hidden="true">·</span>
            <span className="state-line num" data-state={view.state} aria-live="polite">
              {view.state === 'pending' && <span className="spinner" aria-hidden="true" />}
              {view.state === 'pending' ? 'Waiting for the lamp' : view.state === 'failed' ? 'Not confirmed' : describeShown(view)}
            </span>
          </p>
        </div>
        <button
          className="switch" role="switch" aria-checked={shown.on} aria-label={light.name}
          onClick={() => store.toggleLight(light.id)} disabled={!light.reachable}
        />
      </div>

      {view.state === 'failed' && (
        <p className="notice warn" role="status">
          <AlertTriangle size={16} />
          <span>{REASONS[view.reason ?? ''] ?? 'Something went wrong with this lamp.'}</span>
        </p>
      )}

      {light.supports.dimming && (
        <div className="field">
          <div className="field-head"><span>Brightness</span><strong className="num">{Math.round(brightness)}%</strong></div>
          <input
            className="slider" type="range" min={1} max={100} step={1} value={Math.max(1, Math.round(brightness))}
            aria-label="Brightness" disabled={!light.reachable}
            style={{ ['--track' as string]: `linear-gradient(90deg, ${view.color} 0%, ${view.color} ${brightness}%, rgba(255,236,214,.08) ${brightness}%)` }}
            onChange={(e) => { const b = Number(e.target.value); setDrag((d) => ({ ...d, brightness: b })); store.adjustLight(light.id, { brightness: b }); }}
            onPointerUp={() => setTimeout(() => setDrag((d) => ({ ...d, brightness: undefined })), 900)}
            onBlur={() => setDrag((d) => ({ ...d, brightness: undefined }))}
          />
        </div>
      )}

      {light.supports.ct && (
        <div className="field">
          <div className="field-head"><span>Warmth</span><strong className="num">{shown.xy && drag.kelvin === undefined ? 'Colour' : `${Math.round(kelvin / 100) * 100} K`}</strong></div>
          <input
            className="slider" type="range" min={kMin} max={kMax} step={50} value={Math.min(kMax, Math.max(kMin, kelvin))}
            aria-label="Colour temperature" disabled={!light.reachable}
            style={{ ['--track' as string]: warmthTrack(light.mirekRange[0], light.mirekRange[1]) }}
            onChange={(e) => { const k = Number(e.target.value); setDrag((d) => ({ ...d, kelvin: k })); store.adjustLight(light.id, { mirek: kelvinToMirek(k) }); }}
            onPointerUp={() => setTimeout(() => setDrag((d) => ({ ...d, kelvin: undefined })), 900)}
            onBlur={() => setDrag((d) => ({ ...d, kelvin: undefined }))}
          />
        </div>
      )}

      {light.supports.color && (
        <div className="field">
          <div className="field-head"><span>Colour</span></div>
          <div className="swatches" role="group" aria-label="Colour">
            {COLORS.map((hex) => (
              <button
                key={hex} className="color-swatch" style={{ ['--sw' as string]: hex }} aria-label={`Colour ${hex}`}
                aria-pressed={!!shownHex && near(shownHex, hex)} disabled={!light.reachable}
                onClick={() => store.adjustLight(light.id, { xy: rgbToXy(hexToRgb(hex)) })}
              />
            ))}
            <label className="color-swatch custom" aria-label="Pick any colour">
              <input type="color" defaultValue="#ffb35c" onChange={(e) => store.adjustLight(light.id, { xy: rgbToXy(hexToRgb(e.target.value)) })} />
            </label>
          </div>
        </div>
      )}

      {fixture && (
        <div className="insp-place">
          <span className="insp-height num">{Math.round(fixture.position[1] * 100)} cm above the floor</span>
          <button className="btn small" onClick={() => { store.setPlanSelection({ type: 'fixture', id: fixture.id }); store.select(null); navigate('/plan'); }}>
            <MapPin size={14} /> Change where it is
          </button>
        </div>
      )}

      <div className="insp-foot">
        <span className="insp-truth">{lampTruth(demo, light.reachable)}</span>
        {editMode ? (
          <span className="btn small ghost" aria-hidden="true"><Move size={14} /> Drag the dot to move</span>
        ) : (
          <button className="btn small ghost" onClick={onClose}><X size={14} /> Close</button>
        )}
      </div>
    </section>
  );
}

/** Where the lamp's state comes from, in plain words (PRODUCT.md "Never pretend"). */
export function lampTruth(demo: boolean, reachable: boolean): string {
  if (demo) return 'Pretend lamp (demo)';
  return reachable ? 'The lamp says it’s done' : 'Lumen can’t reach this lamp. Is it switched on at the wall?';
}

function near(a: string, b: string) {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  return Math.abs(r1 - r2) + Math.abs(g1 - g2) + Math.abs(b1 - b2) < 0.25;
}
