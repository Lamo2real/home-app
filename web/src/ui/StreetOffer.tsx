/**
 * Home, on a device that has not got your street yet (docs/STREET.md "From the map"): the yes is kept on each device, so
 * a second computer shows only the flat photo from above until it is asked too. One press here asks the map.
 */
import { useEffect, useState } from 'react';
import { drawsStreet } from '../engine/light/no-card';
import { setQuestionUp } from '../lib/activity';
import { playSound } from '../lib/sound';
import { readItem, writeItem } from '../lib/storage';
import { askForStreet, stopAsking, useAsking } from '../lib/street-ask';
import { packStreetFits } from '../lib/street-source';
import { STREET_NO_KEY, useStreetYes } from '../lib/street-yes';
import { useApp } from './context';

export function StreetOffer() {
  const demo = useApp((s) => s.mode === 'demo');
  const site = useApp((s) => s.layout.site);
  const building = useApp((s) => s.layout.building);
  const packed = useApp((s) => s.place?.street);
  // Until this device's copy of the place file is read it may still bring the street.
  const reading = useApp((s) => s.placeStatus === 'loading' && !s.place);
  const osmId = building?.osmId, yes = useStreetYes(osmId);
  const [no, setNo] = useState(() => readItem(STREET_NO_KEY));
  const asking = useAsking();
  const state = asking && asking.osmId === osmId ? asking.state : 'ask';
  const shown = !demo && !!site && !!building && !!osmId && !yes && no !== osmId && !reading && drawsStreet() && !(packed && packStreetFits(packed, building, site));
  // The welcome card stands where this note is: it waits.
  useEffect(() => { if (!shown) return; setQuestionUp(true); return () => setQuestionUp(false); }, [shown]);
  if (!shown) return null;

  return (
    <div className="empty-note lamps-bar glass" role="status" data-testid="street-offer">
      <strong>See the houses around your home?</strong>
      <span>{state === 'failed' ? 'That didn’t work. Check the internet and try again in ten minutes.' : 'Your home’s place on the map is sent to OpenStreetMap. Your name is not.'}</span>
      <div className="empty-note-actions">
        <button className="btn primary" disabled={state === 'busy'} onClick={() => void askForStreet({ building, site })}>{state === 'busy' ? 'Looking…' : 'Show them'}</button>
        <button className="btn" onClick={() => { stopAsking(); writeItem(STREET_NO_KEY, osmId); setNo(osmId); playSound('success'); }}>Not now</button>
      </div>
    </div>
  );
}
