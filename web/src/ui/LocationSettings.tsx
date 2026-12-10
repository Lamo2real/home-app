import { AlertTriangle, Compass, LocateFixed, MapPin, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import type { Site } from '../../../shared/contract';
import { SITE_DECIMALS } from '../lib/layout-edit';
import { areaName, northWords } from '../lib/places';
import { playSound } from '../lib/sound';
import { navigate, useApp, useAppStore } from './context';
import { ConfirmDialog } from './settings/ConfirmDialog';
import { useHeading } from './settings/headings';

type Parsed = { ok: true; value: number } | { ok: false; error: string };

/** A coordinate typed by hand: decimal degrees, point or comma, within `limit`. */
export function parseCoordinate(text: string, limit: 90 | 180): Parsed {
  const what = limit === 90 ? 'first number' : 'second number';
  const like = limit === 90 ? '59.3293' : '18.0686';
  const t = text.trim().replace(/°$/, '').replace('−', '-').replace(',', '.');
  if (!t) return { ok: false, error: `Type the ${what} here, like ${like}.` };
  if (!/^[-+]?\d{1,3}(\.\d+)?$/.test(t)) return { ok: false, error: `Type just a number, like ${like}.` };
  const v = Number(t);
  if (Math.abs(v) > limit) return { ok: false, error: `The ${what} must be between -${limit} and ${limit}.` };
  return { ok: true, value: v };
}

/** A coordinate as stored (4 decimals), without trailing noise. */
export const fmtCoord = (v: number) => String(Number(v.toFixed(SITE_DECIMALS)));

/** Why the device's location couldn't be had, for the owner. */
export function geolocationError(code: number | 'unsupported' | 'insecure'): string {
  switch (code) {
    case 'unsupported': return 'This browser can’t tell where you are. Type the two numbers below instead.';
    case 'insecure': return 'This page isn’t allowed to ask where you are. Type the two numbers below instead.';
    case 1: return 'Lumen isn’t allowed to see where you are. Turn on location for this site in your browser’s settings, or type the two numbers below.';
    case 3: return 'Finding you took too long. Try again, or type the two numbers below.';
    default: return 'This device couldn’t find where it is. Try again, or type the two numbers below.';
  }
}

type GeoState = { busy: boolean; error: string | null; done: string | null };

/**
 * Settings → Sun and weather: where the home is, for the Live sky. The device's location is asked for
 * only when the owner taps for it; latitude and longitude can be typed instead. Nothing but the
 * coordinates (4 decimals) is stored, and no address is ever used.
 */
export function LocationSettings() {
  const H = useHeading();
  const store = useAppStore();
  const site = useApp((s) => s.layout.site);
  const latId = useId();
  const lonId = useId();
  const [lat, setLat] = useState(site ? fmtCoord(site.lat) : '');
  const [lon, setLon] = useState(site ? fmtCoord(site.lon) : '');
  const [errors, setErrors] = useState<{ lat?: string; lon?: string }>({});
  const [geo, setGeo] = useState<GeoState>({ busy: false, error: null, done: null });
  /** Remove asked for, waiting for a yes; then removed, with an undo until something else happens. */
  const [removal, setRemoval] = useState<'confirm' | 'done' | null>(null);
  /** "Change to where I am now" asked, waiting for a yes. */
  const [moving, setMoving] = useState(false);
  /** The place the home was before it moved to this device's location: Undo puts it back. */
  const [movedFrom, setMovedFrom] = useState<Site | null>(null);

  // The saved site changed (the device's location, another device, undo): show it.
  const savedKey = site ? `${site.lat},${site.lon}` : '';
  useEffect(() => {
    setLat(site ? fmtCoord(site.lat) : '');
    setLon(site ? fmtCoord(site.lon) : '');
    setErrors({});
    // A location that comes back (undo, another device) ends the removal flow.
    if (site) setRemoval(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  const dirty = (site ? fmtCoord(site.lat) : '') !== lat.trim() || (site ? fmtCoord(site.lon) : '') !== lon.trim();

  const save = (e?: React.FormEvent) => {
    e?.preventDefault();
    const a = parseCoordinate(lat, 90);
    const b = parseCoordinate(lon, 180);
    setErrors({ lat: a.ok ? undefined : a.error, lon: b.ok ? undefined : b.error });
    if (!a.ok || !b.ok) { playSound('error'); return; }
    store.setSite({ lat: a.value, lon: b.value });
    playSound('success');
    setMovedFrom(null);
    setGeo({ busy: false, error: null, done: 'Saved. Lumen now knows where your home is.' });
  };

  const useDevice = (from: Site | null = null) => {
    if (typeof window !== 'undefined' && window.isSecureContext === false) { playSound('error'); setGeo({ busy: false, error: geolocationError('insecure'), done: null }); return; }
    const g = typeof navigator !== 'undefined' ? navigator.geolocation : undefined;
    if (!g) { playSound('error'); setGeo({ busy: false, error: geolocationError('unsupported'), done: null }); return; }
    setGeo({ busy: true, error: null, done: null });
    g.getCurrentPosition(
      (pos) => {
        const next: Partial<Site> = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        store.setSite(next);
        playSound('success');
        setMovedFrom(from);
        const acc = pos.coords.accuracy;
        setGeo({ busy: false, error: null, done: Number.isFinite(acc) && acc > 0 ? `Found you, to within about ${acc >= 1000 ? `${Math.round(acc / 1000)} km` : `${Math.max(10, Math.round(acc / 10) * 10)} m`}.` : 'Found you.' });
        setErrors({});
      },
      (err) => { playSound('error'); setGeo({ busy: false, error: geolocationError(err.code), done: null }); },
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 10 * 60_000 },
    );
  };

  return (
    <section className="panel set-card" aria-labelledby="loc-h">
      <H className="section-title" id="loc-h">Where is your home?</H>
      <p className="set-help" style={{ marginTop: 6 }}>
        Lumen uses this to show the real sun and weather on your home.
      </p>

      <div className="loc-current" aria-live="polite">
        {site ? (
          <>
            <span className="loc-value"><MapPin size={16} aria-hidden="true" /> {areaName(site.lat, site.lon) ?? 'Your home is saved'}</span>
            <span className="loc-coords num">{fmtCoord(site.lat)}, {fmtCoord(site.lon)}</span>
            <span className="loc-north">North is {northWords(site.northDeg)} of your plan.</span>
          </>
        ) : <span className="loc-value loc-unset">Not set yet</span>}
      </div>

      <div className="set-actions">
        {/* Once a location is saved, replacing it with wherever this device is is not the main action. */}
        <button className={site ? 'btn' : 'btn primary'} onClick={() => (site ? setMoving(true) : useDevice())} disabled={geo.busy}>
          <LocateFixed size={16} />{' '}
          {geo.busy ? 'Looking for you…' : site ? 'Change to where I am now' : 'Use where I am now'}
        </button>
      </div>
      {geo.error && <p className="notice warn" role="alert"><AlertTriangle size={16} /><span>{geo.error}</span></p>}
      {geo.done && !geo.error && (
        <p className="loc-done" role="status">
          <span>{geo.done}{movedFrom && site ? ' Your home moved to here.' : ''}</span>
          {movedFrom && site && (
            <button className="btn small" onClick={() => { store.setSite(movedFrom); playSound('success'); setMovedFrom(null); setGeo({ busy: false, error: null, done: 'Your home is back where it was.' }); }}>
              <Undo2 size={14} /> Undo
            </button>
          )}
        </p>
      )}
      {site && moving && (
        <ConfirmDialog
          title="Move your home to where you are now?"
          cancelLabel="Keep it where it is"
          confirmLabel="Yes, my home is here"
          onCancel={() => setMoving(false)}
          onConfirm={() => { setMoving(false); useDevice(site); }}
        >
          <p>Only do this when you are at home. If you are at work or on holiday, the sun on your home will be wrong.</p>
        </ConfirmDialog>
      )}

      <p className="set-help loc-hint">Or type the two numbers. A map app shows them when you press and hold on your home.</p>

      <form className="loc-form" onSubmit={save} noValidate>
        <div className="pf" data-invalid={!!errors.lat}>
          <label className="pf-label" htmlFor={latId}>First number (latitude)</label>
          <input
            id={latId} className="pf-input pf-text num" inputMode="decimal" autoComplete="off" spellCheck={false} placeholder="59.3293"
            value={lat} onChange={(e) => { setLat(e.target.value); setErrors((x) => ({ ...x, lat: undefined })); }}
            aria-invalid={!!errors.lat} aria-describedby={errors.lat ? `${latId}-err` : undefined}
          />
          {errors.lat && <p className="pf-error" id={`${latId}-err`} role="alert">{errors.lat}</p>}
        </div>
        <div className="pf" data-invalid={!!errors.lon}>
          <label className="pf-label" htmlFor={lonId}>Second number (longitude)</label>
          <input
            id={lonId} className="pf-input pf-text num" inputMode="decimal" autoComplete="off" spellCheck={false} placeholder="18.0686"
            value={lon} onChange={(e) => { setLon(e.target.value); setErrors((x) => ({ ...x, lon: undefined })); }}
            aria-invalid={!!errors.lon} aria-describedby={errors.lon ? `${lonId}-err` : undefined}
          />
          {errors.lon && <p className="pf-error" id={`${lonId}-err`} role="alert">{errors.lon}</p>}
        </div>
        <button className="btn" type="submit" disabled={!dirty}>Save location</button>
      </form>

      <p className="set-help loc-privacy">
        Lumen only keeps these two numbers. The weather is looked up for the area around them. No street address is used or sent anywhere.
      </p>

      <div className="set-actions">
        <button className="btn" onClick={() => navigate('/plan')} disabled={!site} title={site ? undefined : 'Say where your home is first'}>
          <Compass size={16} /> Set which way is north
        </button>
        {site && (
          <button className="btn ghost danger" onClick={() => setRemoval('confirm')}>
            <Trash2 size={16} /> Forget where my home is…
          </button>
        )}
      </div>
      {!site && <p className="set-help">Say where your home is first. Then you can set which way is north on your plan.</p>}
      {site && removal === 'confirm' && (
        <ConfirmDialog
          title="Forget where your home is?"
          cancelLabel="Keep"
          confirmLabel="Yes, forget where my home is"
          onCancel={() => setRemoval(null)}
          onConfirm={() => { store.setSite(null); playSound('success'); setMovedFrom(null); setGeo({ busy: false, error: null, done: null }); setRemoval('done'); }}
        >
          <p>The real sun and the north setting go with it, on every device. You can undo this right after.</p>
        </ConfirmDialog>
      )}
      {!site && removal === 'done' && (
        <p className="loc-removed" role="status">
          <span>Lumen forgot where your home is.</span>
          <button className="btn small" onClick={() => { store.undoLayout(); }}>
            <Undo2 size={14} /> Undo
          </button>
        </p>
      )}
    </section>
  );
}
