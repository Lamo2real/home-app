import { AlertTriangle, Compass, LocateFixed, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import type { Site } from '../../../shared/contract';
import { SITE_DECIMALS } from '../lib/layout-edit';
import { navigate, useApp, useAppStore } from './context';

type Parsed = { ok: true; value: number } | { ok: false; error: string };

/** A coordinate typed by hand: decimal degrees, point or comma, within `limit`. */
export function parseCoordinate(text: string, limit: 90 | 180): Parsed {
  const what = limit === 90 ? 'Latitude' : 'Longitude';
  const t = text.trim().replace(/°$/, '').replace('−', '-').replace(',', '.');
  if (!t) return { ok: false, error: `Enter the ${what.toLowerCase()}.` };
  if (!/^[-+]?\d{1,3}(\.\d+)?$/.test(t)) return { ok: false, error: `Use decimal degrees, like ${limit === 90 ? '59.3293' : '18.0686'}.` };
  const v = Number(t);
  if (Math.abs(v) > limit) return { ok: false, error: `${what} is between -${limit} and ${limit}.` };
  return { ok: true, value: v };
}

/** A coordinate as stored (4 decimals), without trailing noise. */
export const fmtCoord = (v: number) => String(Number(v.toFixed(SITE_DECIMALS)));

/** Why the device's location couldn't be had, for the owner. */
export function geolocationError(code: number | 'unsupported' | 'insecure'): string {
  switch (code) {
    case 'unsupported': return 'This browser can’t share its location. Type the latitude and longitude instead.';
    case 'insecure': return 'The location can only be shared over a secure connection. Type the latitude and longitude instead.';
    case 1: return 'Location access is turned off for Lumen. Allow it in the browser’s settings, or type the latitude and longitude.';
    case 3: return 'Finding this device took too long. Try again, or type the latitude and longitude.';
    default: return 'This device couldn’t find where it is. Try again, or type the latitude and longitude.';
  }
}

type GeoState = { busy: boolean; error: string | null; done: string | null };

/**
 * Settings → Location: where the home is, for the Live sky. The device's location is asked for
 * only when the owner taps for it; latitude and longitude can be typed instead. Nothing but the
 * coordinates (4 decimals) is stored, and no address is ever used.
 */
export function LocationSettings() {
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
    if (!a.ok || !b.ok) return;
    store.setSite({ lat: a.value, lon: b.value });
    setGeo({ busy: false, error: null, done: 'Location saved.' });
  };

  const useDevice = () => {
    if (typeof window !== 'undefined' && window.isSecureContext === false) { setGeo({ busy: false, error: geolocationError('insecure'), done: null }); return; }
    const g = typeof navigator !== 'undefined' ? navigator.geolocation : undefined;
    if (!g) { setGeo({ busy: false, error: geolocationError('unsupported'), done: null }); return; }
    setGeo({ busy: true, error: null, done: null });
    g.getCurrentPosition(
      (pos) => {
        const next: Partial<Site> = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        store.setSite(next);
        const acc = pos.coords.accuracy;
        setGeo({ busy: false, error: null, done: Number.isFinite(acc) && acc > 0 ? `Set from this device, to within about ${acc >= 1000 ? `${Math.round(acc / 1000)} km` : `${Math.max(10, Math.round(acc / 10) * 10)} m`}.` : 'Set from this device.' });
        setErrors({});
      },
      (err) => setGeo({ busy: false, error: geolocationError(err.code), done: null }),
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 10 * 60_000 },
    );
  };

  return (
    <section className="panel set-card" aria-labelledby="loc-h">
      <h2 className="section-title" id="loc-h">Location</h2>
      <p className="set-help" style={{ marginTop: 6 }}>
        Live lights the model with the real sun and weather over the home. It needs to know where the home is.
      </p>

      <div className="loc-current" aria-live="polite">
        {site ? (
          <>
            <span className="loc-value num">{fmtCoord(site.lat)}, {fmtCoord(site.lon)}</span>
            <span className="loc-north num">North {Math.round(site.northDeg * 10) / 10}° from the top of the plan</span>
          </>
        ) : <span className="loc-value loc-unset">Not set yet</span>}
      </div>

      <div className="set-actions">
        {/* Once a location is saved, replacing it with wherever this device is is not the main action. */}
        <button className={site ? 'btn' : 'btn primary'} onClick={useDevice} disabled={geo.busy}>
          <LocateFixed size={16} />{' '}
          {geo.busy ? 'Finding this device…' : site ? 'Replace with this device’s location' : 'Use this device’s location'}
        </button>
      </div>
      {geo.error && <p className="notice warn" role="alert"><AlertTriangle size={16} /><span>{geo.error}</span></p>}
      {geo.done && !geo.error && <p className="loc-done" role="status">{geo.done}</p>}

      <form className="loc-form" onSubmit={save} noValidate>
        <div className="pf" data-invalid={!!errors.lat}>
          <label className="pf-label" htmlFor={latId}>Latitude</label>
          <input
            id={latId} className="pf-input pf-text num" inputMode="decimal" autoComplete="off" spellCheck={false} placeholder="59.3293"
            value={lat} onChange={(e) => { setLat(e.target.value); setErrors((x) => ({ ...x, lat: undefined })); }}
            aria-invalid={!!errors.lat} aria-describedby={errors.lat ? `${latId}-err` : undefined}
          />
          {errors.lat && <p className="pf-error" id={`${latId}-err`} role="alert">{errors.lat}</p>}
        </div>
        <div className="pf" data-invalid={!!errors.lon}>
          <label className="pf-label" htmlFor={lonId}>Longitude</label>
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
        Only these two numbers are kept, to about 10 m. The weather is looked up for the area around them (about 1 km). No street address is used or sent anywhere.
      </p>

      <div className="set-actions">
        <button className="btn" onClick={() => navigate('/plan')} disabled={!site} title={site ? undefined : 'Set the location first'}>
          <Compass size={16} /> Set which way is north
        </button>
        {site && removal !== 'confirm' && (
          <button className="btn ghost" onClick={() => setRemoval('confirm')}>
            <Trash2 size={15} /> Remove location
          </button>
        )}
      </div>
      {site && removal === 'confirm' && (
        <div className="loc-confirm" role="group" aria-labelledby={`${latId}-rm`}>
          <p id={`${latId}-rm`}>Remove the location? Live and the north setting go with it, on every device.</p>
          <div className="loc-confirm-actions">
            <button className="btn ghost" onClick={() => setRemoval(null)} autoFocus>Keep</button>
            <button
              className="btn danger"
              onClick={() => { store.setSite(null); setGeo({ busy: false, error: null, done: null }); setRemoval('done'); }}
            >
              <Trash2 size={15} /> Remove
            </button>
          </div>
        </div>
      )}
      {!site && removal === 'done' && (
        <p className="loc-removed" role="status">
          <span>Location removed.</span>
          <button className="btn small" onClick={() => { store.undoLayout(); }}>
            <Undo2 size={14} /> Undo
          </button>
        </p>
      )}
    </section>
  );
}
