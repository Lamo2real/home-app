/**
 * What happens after your home's place is saved (docs/BUILDING.md "Saving your place"): a card on Sun and weather that
 * shows the steps in plain words, asks which building (or which part of it) is yours when the map can't tell, asks the
 * floors and the colour, and says when it is done. The rules and the run are in lib/place-auto.
 */
import { AlertTriangle, Check, ChevronRight, Loader, X } from 'lucide-react';
import { useEffect, useId, useRef, useSyncExternalStore } from 'react';
import { BUILDING_LIMITS } from '../../../../shared/contract';
import { drawsStreet } from '../../engine/light/no-card';
import { floorWords, levelsOf, outlineSize, readStartView, type BuildingCandidate, type P2 } from '../../lib/building';
import { centreOf, choiceNames, metresOff, PlaceFinder, type Finding } from '../../lib/place-auto';
import { playSound } from '../../lib/sound';
import { askLater } from '../../lib/street-ask';
import { findStreet, mapIsSilent, packStreetFits } from '../../lib/street-source';
import type { Store } from '../../state/store';
import { navigate, useApp, useAppStore } from '../context';
import { useHeading } from './headings';
import { ColourPick, Stepper } from './HouseQuestions';
import { settingsPath } from './routes';

// ---------- one run per app ----------

const finders = new WeakMap<Store, PlaceFinder>();

export function finderFor(store: Store): PlaceFinder {
  const have = finders.get(store);
  if (have) return have;
  const finder = new PlaceFinder({
    find: (site) => store.provider.findBuildings(site),
    home: () => { const { site, building, rooms } = store.get().layout; return { site, building, rooms }; },
    // Put there by Lumen, not turned by the person: it says nothing about north.
    save: (b) => { store.setBuilding(b, undefined, { northSet: false }); },
    houseKnown: async (b, northDeg) => {
      const house = store.get().place?.house;
      if (!house) return false;
      const { cleanHouse, seatHouse } = await import('../../lib/house-spec');
      const { spec } = cleanHouse(house);
      return !!spec && !!seatHouse(spec, b, northDeg);
    },
    street: async (building, site) => {
      const s = store.get(), who = s.me?.user.sub;
      // The sample home's street is made up, and a place file brings its own: the map is not asked.
      if (s.mode === 'demo' || (s.place?.street && packStreetFits(s.place.street, building, site))) return 'got';
      if (!building.osmId || !drawsStreet()) return 'none';
      const street = await findStreet({ demo: false, mayAsk: true, building, site });
      if (store.get().me?.user.sub !== who) return 'failed';
      const home = store.streetHome(building.osmId, site);
      // The save was the yes: a map that did not answer is asked again later in this visit. A home that has the yes
      // already is asked again by the view (ui/useStreet.ts).
      if (!street && mapIsSilent()) { if (!store.get().layout.building?.streetOk) askLater({ building, site }, home); return 'failed'; }
      home.kept();
      return street ? 'got' : 'none';
    },
  });
  let was: Finding['step'] | undefined;
  finder.subscribe(() => {
    const s = finder.get();
    if (s?.step !== was && (s?.step === 'failed' || (s?.step === 'done' && s.street === 'failed'))) playSound('error');
    was = s?.step;
  });
  finders.set(store, finder);
  return finder;
}

/** This person at this place: a run for anything else is not shown. */
const keyOf = (s: ReturnType<Store['get']>) => `${s.me?.user.sub ?? s.mode}|${s.layout.site?.lat},${s.layout.site?.lon}`;

/** The press that saved the home's place: find the building and the street. */
export const startFinding = (store: Store) => { void finderFor(store).start(keyOf(store.get())); };

/** Said before the press that saves a place: what goes to whom. */
export function PlaceSends({ id }: { id: string }) {
  const demo = useApp((s) => s.mode === 'demo');
  return (
    <p className="set-help" id={id} data-testid="place-sends">
      {demo
        ? 'When you save your home’s place, Lumen shows how it finds your building. In the demo the buildings are made up: nothing is sent to the map.'
        : 'When you save your home’s place, Lumen also finds your building and the street around it. The two numbers of your place are sent to OpenStreetMap’s free map server (overpass-api.de), and the photo from above comes from Esri, which is asked for the area around your home. Your name and address are not sent to them. Your other devices then ask for the same street.'}
    </p>
  );
}

// ---------- the card ----------

type Mark = 'done' | 'now' | 'you' | 'wait' | 'failed' | 'skip';
const MARK_WORDS: Record<Mark, string> = { done: 'Done', now: 'Working…', you: 'Your turn', wait: 'Next', failed: 'Not this time', skip: 'Not on this device' };

/** Where each of the four steps stands. */
function marks(f: Finding): [string, Mark][] {
  const at = (building: Mark, floors: Mark, street: Mark): [string, Mark][] =>
    [['Your home’s place', 'done'], ['Your building', building], ['Floors and colour', floors], ['The street around you', street]];
  switch (f.step) {
    case 'looking': return at('now', 'wait', 'wait');
    case 'failed': return at('failed', 'wait', 'wait');
    case 'which': return at('you', 'wait', 'wait');
    case 'ask': return at('done', 'you', 'wait');
    case 'street': return at('done', 'done', 'now');
    case 'done': return at('done', 'done', f.street === 'got' ? 'done' : f.street === 'failed' ? 'failed' : 'skip');
  }
}

const sizeWords = (c: BuildingCandidate) => { const [long, short] = outlineSize(c.ring); return `about ${Math.round(long)} × ${Math.round(short)} m`; };

/** The outlines from straight above, north up, drawn here: no map picture is asked for. A tap on one of yours picks it. */
function Outlines({ found, choices, onPick }: { found: BuildingCandidate[]; choices: BuildingCandidate[]; onPick: (osmId: string) => void }) {
  const points = [...choices.flatMap((c) => c.ring), [0, 0] as P2];
  const east = points.map((p) => p[0]), south = points.map((p) => -p[1]);
  const span = Math.max(Math.max(...east) - Math.min(...east), Math.max(...south) - Math.min(...south)), pad = span * 0.14;
  const box = [Math.min(...east) - pad, Math.min(...south) - pad, Math.max(...east) - Math.min(...east) + 2 * pad, Math.max(...south) - Math.min(...south) + 2 * pad];
  const path = (c: BuildingCandidate) => [c.ring, ...c.holes].map((r) => `M${r.map(([e, n]) => `${e.toFixed(1)} ${(-n).toFixed(1)}`).join('L')}Z`).join('');
  const letters = span / 13;
  return (
    <figure className="place-map" aria-hidden="true">
      <svg viewBox={box.map((v) => v.toFixed(1)).join(' ')}>
        {found.filter((c) => !choices.includes(c)).map((c) => <path key={c.osmId} className="place-other" d={path(c)} fillRule="evenodd" />)}
        {choices.map((c, i) => {
          // Where the dot lies on the number, the number steps aside.
          const [e, mid] = centreOf(c.ring), n = Math.hypot(e, mid) < letters ? letters * 1.3 : mid;
          return (
            <g key={c.osmId} className="place-choice" data-press="" data-osm={c.osmId} onClick={() => onPick(c.osmId)}>
              <path d={path(c)} fillRule="evenodd" />
              <text x={e} y={-n} fontSize={letters} textAnchor="middle" dominantBaseline="central">{i + 1}</text>
            </g>
          );
        })}
        <circle className="place-pin" cx="0" cy="0" r={span / 45} />
      </svg>
      <figcaption>North is up. The dot is where you put your home.</figcaption>
    </figure>
  );
}

export function PlaceFinding() {
  const store = useAppStore();
  const finder = finderFor(store);
  const finding = useSyncExternalStore(finder.subscribe, finder.get);
  const key = useApp(keyOf);
  const building = useApp((s) => s.layout.building);
  const northSet = useApp((s) => s.northConfirmed);
  const demo = useApp((s) => s.mode === 'demo');
  const H = useHeading();
  const id = useId();
  const card = useRef<HTMLElement>(null);
  const shown = !!finding && finder.key === key && !(finding.step === 'done' && !building);
  const step = shown ? finding.step : null;
  // Each new step comes into sight, and takes the keyboard unless the person is busy elsewhere.
  useEffect(() => {
    const el = card.current;
    if (!step || !el) return;
    const at = document.activeElement;
    if (step === 'looking' || !at || at === document.body || el.contains(at)) {
      el.focus({ preventScroll: true });
      el.scrollIntoView?.({ block: 'nearest' });
    }
  }, [step]);
  // Saved by hand in the meantime (My building): the questions are over.
  useEffect(() => { if (finder.overtaken()) finder.close(); }, [finder, building, step]);
  if (!shown) return null;

  const names = finding.step === 'which' || finding.step === 'ask' ? choiceNames(finding.choices, finding.parts) : [];
  const close = <button type="button" className="btn ghost" onClick={() => finder.close()}><X size={16} aria-hidden="true" /> {finding.step === 'done' ? 'Close' : 'Not now'}</button>;
  const byHand = <button type="button" className="btn" onClick={() => navigate(settingsPath('building'))}>Choose it on the map</button>;

  return (
    <section ref={card} tabIndex={-1} className="panel set-card bset place-finding" aria-labelledby={`${id}-h`} data-testid="place-finding" data-step={finding.step}>
      <H className="section-title" id={`${id}-h`}>Setting up your home</H>
      <ol className="place-steps" aria-live="polite">
        {marks(finding).map(([label, mark]) => (
          <li key={label} data-mark={mark}>
            <span className="place-mark" aria-hidden="true">{mark === 'done' ? <Check size={16} /> : mark === 'now' ? <Loader size={16} /> : mark === 'failed' ? <AlertTriangle size={16} /> : <ChevronRight size={16} />}</span>
            <span className="place-step-name">{label}</span>
            <span className="place-step-word">{MARK_WORDS[mark]}</span>
          </li>
        ))}
      </ol>

      {finding.step === 'looking' && (<>
        <p className="set-help">Asking the map for the buildings around you. This takes a few seconds.</p>
        <div className="set-actions">{close}</div>
      </>)}

      {finding.step === 'failed' && (<>
        <p className="notice warn" role="alert"><AlertTriangle size={16} /><span>{
          finding.why === 'none' ? 'No buildings were found right here. Check that the pin sits on your building.'
            : finding.why === 'offline' ? 'You seem to be offline. Connect to the internet and try again.'
              : 'Lumen couldn’t reach the building map. Check the internet and try again.'}</span></p>
        <p className="set-help">Your home’s place is saved all the same.</p>
        <div className="set-actions"><button type="button" className="btn primary" onClick={() => startFinding(store)}>Try again</button>{byHand}{close}</div>
      </>)}

      {finding.step === 'which' && (<>
        <p className="set-label">{finding.parts ? 'Which part is yours?' : 'Which building is yours?'}</p>
        <p className="set-help">{finding.parts ? `The map has ${finding.choices.length} parts built against each other here. Tap the one your home is in.` : finding.choices.length === 1 ? 'The pin isn’t on it. Tap it if this is your building.' : 'Tap the one your home is in.'}</p>
        <Outlines found={finding.found} choices={finding.choices} onPick={(osmId) => void finder.pick(osmId)} />
        <ul className="bset-list" aria-label="Which one is yours">
          {finding.choices.map((c, i) => {
            const floors = levelsOf(c);
            return (
              <li key={c.osmId}>
                <button type="button" className="loc-result" onClick={() => void finder.pick(c.osmId)}>
                  <span className="place-number num" aria-hidden="true">{i + 1}</span>
                  <span className="loc-result-text">
                    <span className="loc-result-title">{names[i]}</span>
                    <span className="loc-result-detail">{[sizeWords(c), floors && `${floors} floors`, metresOff([0, 0], c.ring) === 0 && 'the dot is on it'].filter(Boolean).join(' · ')}</span>
                  </span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
        <div className="set-actions">{byHand}{close}</div>
      </>)}

      {finding.step === 'ask' && (() => {
        const a = finding.answers, open = a.askColour && a.colour === undefined;
        const name = names[finding.choices.indexOf(finding.pick)];
        return (<>
          <p className="set-help">{finding.choices.length > 1 ? `${name}, ${sizeWords(finding.pick)}. ` : `Found it: ${sizeWords(finding.pick)}. `}Two things only you know.</p>
          {finding.choices.length > 1 && <div className="set-actions"><button type="button" className="btn small" onClick={() => finder.again()}>Not this one</button></div>}
          <Stepper label="How many floors does the building have?" value={a.levels} min={1} max={BUILDING_LIMITS.maxLevels} words={String(a.levels)} onChange={(levels) => finder.answer({ levels })} />
          {!a.levelsKnown && <p className="set-help">The map doesn’t say. Count the floors and set it here.</p>}
          <Stepper label="Which floor is your home on?" value={a.floor} min={0} max={a.levels - 1} words={floorWords(a.floor)} onChange={(floor) => finder.answer({ floor })} />
          {a.askColour ? <ColourPick value={a.colour} onChange={(colour) => finder.answer({ colour })} /> : <p className="set-help">Your place file already says what your house looks like.</p>}
          {a.askColour && a.fromMap && <p className="set-help">The map says this colour. Change it if it’s wrong.</p>}
          {open && <p className="set-help" id={`${id}-colour`}>Tap your building’s colour, or Not sure.</p>}
          <div className="set-actions">
            <button type="button" className="btn primary" disabled={open} aria-describedby={open ? `${id}-colour` : undefined} onClick={() => { playSound('success'); void finder.finish(); }}>That’s my building</button>
            {byHand}{close}
          </div>
        </>);
      })()}

      {finding.step === 'street' && (<>
        <p className="set-help">Asking the map for the houses, streets and trees around you. This can take half a minute.</p>
        <div className="set-actions">{close}</div>
      </>)}

      {finding.step === 'done' && (<>
        <p className="loc-done" role="status"><span>{
          finding.kept ? (demo ? 'Your made-up building and street are ready.' : 'Your building is still the one you saved.')
            : readStartView() === 'home' ? 'Your building is saved.' : 'Your home now opens on your building.'}</span></p>
        {finding.street === 'failed' && <p className="notice warn"><AlertTriangle size={16} /><span>Lumen couldn’t get the street from the map just now. Lumen will try again by itself in ten minutes.</span></p>}
        {!finding.kept && (
          <p className="set-help">
            Lumen put your rooms in your building, by the dot.{' '}
            {northSet ? 'If they sit wrong in the building, move them in My building.' : 'It doesn’t know yet which way they face: turn them in My building until they sit right. That also sets north.'}
          </p>
        )}
        <div className="set-actions">
          <button type="button" className="btn primary" onClick={() => navigate('/')}>See it</button>
          {finding.kept ? byHand : <button type="button" className="btn" onClick={() => navigate(settingsPath('building'))}>Put my home in its place</button>}
          {close}
        </div>
      </>)}
    </section>
  );
}
