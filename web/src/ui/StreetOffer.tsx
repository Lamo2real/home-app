/**
 * Home, for a building from the map with no street yet (docs/STREET.md "From the map"): the owner was never asked, so it
 * offers once, and one press here asks the map and says yes for every device. When there is a yes and the map does not
 * answer, it says so in one line.
 */
import { useEffect, useState } from 'react';
import { drawsStreet } from '../engine/light/no-card';
import { setQuestionUp } from '../lib/activity';
import { playSound } from '../lib/sound';
import { readItem, writeItem } from '../lib/storage';
import { askForStreet, stopAsking, useAsking } from '../lib/street-ask';
import { packStreetFits } from '../lib/street-source';
import { STREET_NO_KEY, useStreetMay } from '../lib/street-yes';
import { useApp, useAppStore } from './context';

export function StreetOffer() {
  const store = useAppStore();
  const demo = useApp((s) => s.mode === 'demo');
  const site = useApp((s) => s.layout.site);
  const building = useApp((s) => s.layout.building);
  const packed = useApp((s) => s.place?.street);
  // Until this device's copy of the place file is read it may still bring the street.
  const reading = useApp((s) => s.placeStatus === 'loading' && !s.place);
  const osmId = building?.osmId, yes = useStreetMay(building);
  const [no, setNo] = useState(() => readItem(STREET_NO_KEY));
  const asking = useAsking();
  const state = asking && asking.osmId === osmId ? asking.state : 'ask';
  const [read, setRead] = useState<string | null>(null);
  const can = !demo && !!site && !!building && !!osmId && !reading && drawsStreet() && !(packed && packStreetFits(packed, building, site));
  const missed = can && yes && state === 'failed' && read !== osmId;
  // Taken back for the home is an answer too: nothing is offered then.
  const shown = missed || (can && !yes && building.streetOk === undefined && no !== osmId);
  // The welcome card stands where this note is: it waits.
  useEffect(() => { if (!shown) return; setQuestionUp(true); return () => setQuestionUp(false); }, [shown]);
  if (!shown) return null;

  if (missed) return (
    <div className="empty-note lamps-bar glass" role="status" data-testid="street-missed">
      <span>The map didn’t answer, so your houses aren’t here yet. Lumen will try again by itself.</span>
      <div className="empty-note-actions"><button className="btn" onClick={() => { setRead(osmId); playSound('success'); }}>OK</button></div>
    </div>
  );
  return (
    <div className="empty-note lamps-bar glass" role="status" data-testid="street-offer">
      <strong>See the houses around your home?</strong>
      <span>{state === 'failed' ? 'The map didn’t answer. Lumen will try again by itself in ten minutes.' : 'Your home’s place on the map is sent to OpenStreetMap. Your name is not. Then the houses show on all your devices.'}</span>
      <div className="empty-note-actions">
        <button className="btn primary" disabled={state === 'busy'} onClick={() => void askForStreet({ building, site }, store.streetHome(osmId, site))}>{state === 'busy' ? 'Looking…' : 'Show them'}</button>
        <button className="btn" onClick={() => { stopAsking(); writeItem(STREET_NO_KEY, osmId); setNo(osmId); playSound('success'); }}>Not now</button>
      </div>
    </div>
  );
}
