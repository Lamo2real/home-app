/**
 * Settings → My building, "The street around your home" (docs/STREET.md "From the map"): the map is asked for the
 * street only after a press here, or after saving the home's place (PlaceFinding.tsx). The yes is kept on this device
 * and can be taken back.
 */
import { AlertTriangle, Search, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { drawsStreet, STREET_KEY } from '../../engine/light/no-card';
import { playSound } from '../../lib/sound';
import { readItem } from '../../lib/storage';
import { findStreet, forgetStreet, packStreetFits } from '../../lib/street-source';
import { sayStreetYes, useStreetYes } from '../../lib/street-yes';
import { navigate, useApp } from '../context';
import { deviceWord } from '../LocationSettings';
import { useHeading } from './headings';

export function StreetAround() {
  const H = useHeading();
  const id = useId();
  const demo = useApp((s) => s.mode === 'demo');
  const site = useApp((s) => s.layout.site);
  const building = useApp((s) => s.layout.building);
  const packed = useApp((s) => s.place?.street);
  const looking = useApp((s) => s.placeStatus === 'loading' && !s.place);
  const yes = useStreetYes(building?.osmId);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const stop = useRef<AbortController | null>(null);
  const box = useRef<HTMLElement>(null), used = useRef(false);
  useEffect(() => () => stop.current?.abort(), []);
  // The pressed button goes away: the keyboard stays in this card.
  useEffect(() => { if (used.current && document.activeElement === document.body) box.current?.focus({ preventScroll: true }); }, [yes, busy]);

  // A place file that brings the street, a made-up home, a building drawn by hand: nothing to ask the map.
  if (demo || !site || !building?.osmId || (packed && packStreetFits(packed, building, site)) || looking) return null;
  // This device can't draw a street: nothing to ask for, and the card says why. What was kept can still be forgotten.
  const draws = drawsStreet();
  if (!draws && !yes) {
    // Turned off on this device on purpose: nothing to say.
    if (readItem(STREET_KEY) === 'off') return null;
    return (
      <section className="panel set-card bset" aria-labelledby={`${id}-h`} data-testid="street-around">
        <H className="section-title" id={`${id}-h`}>The street around your home</H>
        <p className="set-help">This {deviceWord()} draws without its graphics card, so it can’t show the houses around you. Turn on “graphics acceleration” in your browser’s settings, then load Lumen again.</p>
      </section>
    );
  }
  const osmId = building.osmId;

  const find = async () => {
    used.current = true;
    const { signal } = stop.current = new AbortController();
    setBusy(true); setFailed(false);
    const street = await findStreet({ demo: false, mayAsk: true, building, site }, { signal }).catch(() => null);
    if (signal.aborted) return;
    setBusy(false);
    if (street) sayStreetYes(osmId); else setFailed(true);
    playSound(street ? 'success' : 'error');
  };
  const forget = () => { used.current = true; sayStreetYes(null); void forgetStreet(); playSound('success'); };

  return (
    <section ref={box} tabIndex={-1} className="panel set-card bset" aria-labelledby={`${id}-h`} data-testid="street-around">
      <H className="section-title" id={`${id}-h`}>The street around your home</H>
      {yes ? (<>
        <p className="set-help" role="status">Lumen has your street. It is kept only on this {deviceWord()}.</p>
        <div className="set-actions">
          {draws && <button className="btn" onClick={() => navigate('/')}>See it</button>}
          <button className="btn ghost danger" onClick={forget}><Trash2 size={16} aria-hidden="true" /> Forget the street</button>
        </div>
      </>) : (<>
        <p className="set-help">Lumen can draw the houses, streets and trees around your home. It has to ask a map for them.</p>
        <p className="set-help">When you press the button, your home’s place on the map is sent to OpenStreetMap’s free map server (overpass-api.de). Your name is not sent. Saving your home’s place asks for the street too.</p>
        <div className="set-actions">
          <button className="btn primary" onClick={() => void find()} disabled={busy}><Search size={16} aria-hidden="true" /> {busy ? 'Looking…' : 'Find the street around my home'}</button>
        </div>
        {failed && <p className="notice warn" role="alert"><AlertTriangle size={16} /><span>Lumen couldn’t get the street from the map. Check the internet and try again in ten minutes.</span></p>}
      </>)}
    </section>
  );
}
