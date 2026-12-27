import { AlertTriangle, ChevronDown, ChevronRight, Compass, Home, LocateFixed, Map as MapIcon, MapPin, Search, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { Site } from '../../../shared/contract';
import { SITE_DECIMALS } from '../lib/layout-edit';
import { roundCoord, searchAddress, searchErrorText, type Place } from '../lib/geocode';
import { areaName, northWords } from '../lib/places';
import { playSound } from '../lib/sound';
import { navigate, useApp, useAppStore } from './context';
import { COARSE_QUERY, matchesNow } from './media';
import { ConfirmDialog } from './settings/ConfirmDialog';
import { HomeMap, type Pin } from './HomeMap';
import { useHeading } from './settings/headings';
import { PlaceSends, startFinding } from './settings/PlaceFinding';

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

/** Why the device's location couldn't be had, for the owner, and what to do instead. */
export function geolocationError(code: number | 'unsupported' | 'insecure'): string {
  switch (code) {
    case 'unsupported': return 'This browser can’t tell where you are. Search for your home’s address below instead.';
    case 'insecure': return 'This page isn’t allowed to ask where you are. Search for your home’s address below instead.';
    case 1: return 'Lumen isn’t allowed to see where you are. Turn on location for this site in your browser’s settings, or search for your home’s address below.';
    case 3: return 'Finding you took too long. Try again, or search for your home’s address below.';
    default: return 'This device couldn’t find where it is. Try again, or search for your home’s address below.';
  }
}

type GeoState = { busy: boolean; error: string | null; done: string | null };
type Search = { busy: boolean; error: string | null; results: Place[] | null };

/** What this device is called in the device-location button: a phone, a tablet or a computer. */
export function deviceWord(): 'phone' | 'tablet' | 'computer' {
  if (!matchesNow(COARSE_QUERY)) return 'computer';
  return Math.min(screen.width, screen.height) >= 600 ? 'tablet' : 'phone';
}

/**
 * Settings → Sun and weather: where the home is, for the Live sky (docs/TIME-AND-LOCATION.md §2).
 * It is the apartment's own place, set once. Two big choices: **I'm at home now** (this device's location, only
 * when pressed) or the address (OpenStreetMap's search, only when the owner presses Search), put exactly on the
 * building with a pin on a map, which is asked for only by **Show the map** or by picking a place that was found.
 * What is sent to whom is folded under **What is sent?**. The place is two numbers (4 decimals), and saving it
 * goes on to find the building (settings/PlaceFinding.tsx); the address typed is never kept.
 */
export function LocationSettings() {
  const H = useHeading();
  const store = useAppStore();
  const site = useApp((s) => s.layout.site);
  const latId = useId();
  const lonId = useId();
  const searchId = useId();
  const sendsId = useId();
  const hereId = useId();
  const [lat, setLat] = useState(site ? fmtCoord(site.lat) : '');
  const [lon, setLon] = useState(site ? fmtCoord(site.lon) : '');
  const [errors, setErrors] = useState<{ lat?: string; lon?: string }>({});
  const [geo, setGeo] = useState<GeoState>({ busy: false, error: null, done: null });
  /** The address being typed: only in this screen's memory, gone when it closes. */
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<Search>({ busy: false, error: null, results: null });
  /** Where the pin on the map is: the saved home, a place picked, or where the owner dragged it. */
  const [pin, setPin] = useState<Pin | null>(site ? { lat: site.lat, lon: site.lon } : null);
  /** The map is somebody else's server, asked for the streets round the home: only after a press, each visit anew. */
  const [mapOpen, setMapOpen] = useState(false);
  const mapRef = useRef<HTMLDivElement>(null);
  const mapShown = !!pin && mapOpen;
  const numbersRef = useRef<HTMLDetailsElement>(null);
  /** Bumped when the map should jump to the pin. */
  const [view, setView] = useState(0);
  /** Remove asked for, waiting for a yes; then removed, with an undo until something else happens. */
  const [removal, setRemoval] = useState<'confirm' | 'done' | null>(null);
  /** "I'm at home right now" asked with a home saved, waiting for a yes. */
  const [moving, setMoving] = useState(false);
  /** The place the home was before it moved to this device's location: Undo puts it back. */
  const [movedFrom, setMovedFrom] = useState<Site | null>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const device = deviceWord();

  // The saved site changed (the device's location, another device, undo): show it, pin included.
  const savedKey = site ? `${site.lat},${site.lon}` : '';
  useEffect(() => {
    setLat(site ? fmtCoord(site.lat) : '');
    setLon(site ? fmtCoord(site.lon) : '');
    setErrors({});
    if (site) { setPin({ lat: site.lat, lon: site.lon }); setView((v) => v + 1); } else { setPin(null); setMapOpen(false); }
    // A location that comes back (undo, another device) ends the removal flow.
    if (site) setRemoval(null);
    // Only when the saved place itself changes, not on every new site object.
  }, [savedKey]);
  // A search still running when the screen closes is dropped.
  useEffect(() => () => abortRef.current?.abort(), []);

  const dirty = (site ? fmtCoord(site.lat) : '') !== lat.trim() || (site ? fmtCoord(site.lon) : '') !== lon.trim();
  const pinMoved = !!pin && (!site || pin.lat !== site.lat || pin.lon !== site.lon);

  const saved = (text: string) => {
    playSound('success');
    setMovedFrom(null);
    setGeo({ busy: false, error: null, done: text });
  };

  const save = (e?: React.FormEvent) => {
    e?.preventDefault();
    const a = parseCoordinate(lat, 90);
    const b = parseCoordinate(lon, 180);
    setErrors({ lat: a.ok ? undefined : a.error, lon: b.ok ? undefined : b.error });
    if (!a.ok || !b.ok) { playSound('error'); return; }
    store.setSite({ lat: a.value, lon: b.value });
    saved('Saved. Lumen now knows where your home is.');
    startFinding(store);
  };

  /** "This is my home": the pin becomes the home (north stays as it was). */
  const savePin = () => {
    if (!pin) return;
    store.setSite({ lat: pin.lat, lon: pin.lon });
    saved('Saved. The sun now follows your home.');
    startFinding(store);
  };

  const runSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) { playSound('error'); setSearch({ busy: false, error: 'Type your home’s address first, like “Example Street 12, Sampletown”.', results: null }); return; }
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setSearch({ busy: true, error: null, results: null });
    try {
      const results = await searchAddress(q, { signal: ac.signal });
      if (ac.signal.aborted) return;
      setSearch({ busy: false, error: null, results });
      if (!results.length) playSound('error');
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      playSound('error');
      setSearch({ busy: false, error: searchErrorText(err, mapShown), results: null });
      // With no map to drag a pin on, the two numbers are the other way in: open them.
      if (!mapShown && numbersRef.current) numbersRef.current.open = true;
    }
  };

  const pick = (p: Place) => {
    setPin({ lat: roundCoord(p.lat), lon: roundCoord(p.lon) });
    setView((v) => v + 1);
    setMapOpen(true);
    setSearch({ busy: false, error: null, results: null });
    setGeo({ busy: false, error: null, done: null });
    playSound('success');
    // The list is gone: the next thing to do is check the pin and save.
    requestAnimationFrame(() => saveRef.current?.focus({ preventScroll: true }));
  };

  const showMap = () => {
    setMapOpen(true);
    // The key is gone: the keyboard goes on from the map that took its place.
    requestAnimationFrame(() => mapRef.current?.focus({ preventScroll: true }));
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
        startFinding(store);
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

      <div className="loc-current" aria-live="polite">
        {site ? (
          <>
            <span className="loc-value"><MapPin size={16} aria-hidden="true" /> {areaName(site.lat, site.lon) ?? 'Your home is saved'}</span>
            <span className="loc-coords num">{fmtCoord(site.lat)}, {fmtCoord(site.lon)}</span>
            <span className="loc-north">North is {northWords(site.northDeg)} of your plan.</span>
          </>
        ) : <span className="loc-value loc-unset">Not set yet</span>}
      </div>

      <div className="loc-device">
        {/* The device's location only when pressed: the big way while no place is saved. */}
        <button className={site ? 'btn large' : 'btn primary large'} onClick={() => (site ? setMoving(true) : useDevice())} disabled={geo.busy} aria-describedby={`${hereId} ${sendsId}`}>
          <LocateFixed size={18} aria-hidden="true" /> {geo.busy ? 'Looking for you…' : 'I’m at home now'}
        </button>
        <p className="set-help" id={hereId}>Uses this {device}’s location, and finds your building.</p>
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

      <form className="loc-search" role="search" aria-label="Find your home by its address" onSubmit={runSearch} noValidate>
        <label className="pf-label" htmlFor={searchId}>Type your home’s address</label>
        <div className="loc-search-row">
          <input
            id={searchId} className="pf-input pf-text" type="search" enterKeyHint="search" autoComplete="off" spellCheck={false}
            placeholder="Street and number, town" value={query}
            onChange={(e) => { setQuery(e.target.value); if (search.error) setSearch((x) => ({ ...x, error: null })); }}
          />
          <button className="btn primary" type="submit" disabled={search.busy}>
            <Search size={16} aria-hidden="true" /> {search.busy ? 'Searching…' : 'Search'}
          </button>
        </div>
        <p className="loc-osm">Search by OpenStreetMap</p>
      </form>
      {search.error && <p className="notice warn" role="alert"><AlertTriangle size={16} /><span>{search.error}</span></p>}
      {search.results && (
        search.results.length ? (
          <div className="loc-results" role="group" aria-label="Places found">
            <p className="set-help">Which one is your home?</p>
            <ul>
              {search.results.map((p, i) => (
                <li key={`${p.lat},${p.lon},${i}`}>
                  <button className="loc-result" onClick={() => pick(p)}>
                    <MapPin size={18} aria-hidden="true" />
                    <span className="loc-result-text"><span className="loc-result-title">{p.title}</span>{p.detail && <span className="loc-result-detail">{p.detail}</span>}</span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : <p className="notice info" role="status"><span>No places found. Check the spelling, or try just the street and the town.</span></p>
      )}

      {pin && !mapOpen && (
        <div className="loc-ask">
          <button className="btn" onClick={showMap}><MapIcon size={18} aria-hidden="true" /> Show the map</button>
          <p className="set-help">The map comes from OpenStreetMap. It is asked for the streets around your home.</p>
        </div>
      )}
      {mapShown && (
        <div className="loc-map" ref={mapRef} tabIndex={-1} role="group" aria-label="Your home on the map">
          <HomeMap pin={pin} view={view} onPin={(p) => { setPin(p); setGeo((g) => ({ ...g, done: null })); }} />
          <p className="set-help">Drag the pin onto your building, or {matchesNow(COARSE_QUERY) ? 'tap' : 'click'} the map where it is.</p>
          {pinMoved && <p className="set-help">Saving also asks the map about this spot, to find your building.</p>}
          <div className="set-actions">
            <button ref={saveRef} className="btn primary" onClick={savePin} disabled={!pinMoved} aria-describedby={sendsId}>
              <Home size={16} aria-hidden="true" /> This is my home
            </button>
          </div>
        </div>
      )}

      <details ref={numbersRef} className="loc-numbers">
        <summary><ChevronRight className="loc-numbers-chev" size={16} aria-hidden="true" />Or type the two numbers</summary>
        <p className="set-help loc-hint">A map app shows them when you press and hold on your home.</p>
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
          <button className="btn" type="submit" disabled={!dirty} aria-describedby={sendsId}>Save location</button>
        </form>
      </details>

      <details className="set-more">
        <summary><ChevronDown size={18} aria-hidden="true" /> What is sent?</summary>
        <PlaceSends id={sendsId} />
        <p className="set-help loc-privacy">
          Lumen never keeps your address. It keeps two numbers for your home and, once you say which building is yours, that building’s outline, floors and colour. The address you type goes only to OpenStreetMap’s search, and only when you press Search. The map you can open here is theirs too: it is asked for the streets around your home only when you press Show the map or pick a place you found.
        </p>
      </details>

      {/* North is for later, and only means something once there is a place. */}
      {site && (
        <>
          <div className="set-actions">
            <button className="btn" onClick={() => navigate('/plan')} aria-describedby={`${hereId}-north`}>
              <Compass size={16} /> Set which way is north
            </button>
            <button className="btn ghost danger" onClick={() => setRemoval('confirm')}>
              <Trash2 size={16} /> Forget where my home is…
            </button>
          </div>
          <p className="set-help" id={`${hereId}-north`}>For north, drag the little compass on your plan until N points north.</p>
        </>
      )}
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
