/**
 * Home, on a device that has not got your street yet (docs/STREET.md "From the map"): the yes is kept on each device, so
 * a second computer shows only the flat photo from above until it is asked too. One press here asks the map.
 */
import { useEffect, useRef, useState } from 'react';
import { drawsStreet } from '../engine/light/no-card';
import { playSound } from '../lib/sound';
import { readItem, writeItem } from '../lib/storage';
import { findStreet } from '../lib/street-source';
import { sayStreetYes, STREET_NO_KEY, useStreetYes } from '../lib/street-yes';
import { useApp } from './context';

export function StreetOffer() {
  const demo = useApp((s) => s.mode === 'demo');
  const site = useApp((s) => s.layout.site);
  const building = useApp((s) => s.layout.building);
  // Until this device's copy of the place file is read it may still bring the street.
  const needless = useApp((s) => !!s.place?.street || (s.placeStatus === 'loading' && !s.place));
  const osmId = building?.osmId, yes = useStreetYes(osmId);
  const [no, setNo] = useState(() => readItem(STREET_NO_KEY));
  const [state, setState] = useState<'ask' | 'busy' | 'failed'>('ask');
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  if (demo || !site || !building || !osmId || yes || no === osmId || needless || !drawsStreet()) return null;

  const show = async () => {
    const { signal } = stop.current = new AbortController();
    setState('busy');
    const street = await findStreet({ demo: false, mayAsk: true, building, site }, { signal }).catch(() => null);
    if (signal.aborted) return;
    setState(street ? 'ask' : 'failed');
    if (street) sayStreetYes(osmId);
    playSound(street ? 'success' : 'error');
  };

  return (
    <div className="empty-note lamps-bar glass" role="status" data-testid="street-offer">
      <strong>See the houses around your home?</strong>
      <span>{state === 'failed' ? 'That didn’t work. Check the internet and try again in ten minutes.' : 'Your home’s place on the map is sent to OpenStreetMap. Your name is not.'}</span>
      <div className="empty-note-actions">
        <button className="btn primary" disabled={state === 'busy'} onClick={() => void show()}>{state === 'busy' ? 'Looking…' : 'Show them'}</button>
        <button className="btn" onClick={() => { writeItem(STREET_NO_KEY, osmId); setNo(osmId); playSound('success'); }}>Not now</button>
      </div>
    </div>
  );
}
