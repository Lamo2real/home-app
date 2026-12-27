/**
 * Scan a lamp, from its code to its place (docs/HUE.md "Scan a lamp"): which lamp it is, adding it when the bridge does
 * not have it, what kind of lamp it is, and then the Plan, where one tap places it. ui/ScanLamp.tsx reads the code; the
 * wait and the found lamp are Find new lamps' own (ui/settings/FindLamps.tsx). The install code is only held here, in
 * memory, while the sheet is open.
 */
import { ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FixtureKind } from '../../../shared/contract';
import { LAMP_KINDS } from '../lib/catalog';
import { watchSearch } from '../lib/find-lamps';
import { playSound } from '../lib/sound';
import { DEMO_NEW_QR } from '../providers/demo';
import { errorCode, hasCode } from '../providers/types';
import { navigate, useApp, useAppStore } from './context';
import { LampIcon } from './plan/lamps';
import { ScanLamp, ScanSheet, type ScanFound } from './ScanLamp';
import { FoundLamp, searchTrouble, SearchWait } from './settings/FindLamps';

type Step =
  | { at: 'scan' | 'looking' | 'add' | 'searching' | 'none' | 'refused' }
  | { at: 'known' | 'kind'; lightId: string }
  | { at: 'found'; ids: string[] }
  | { at: 'trouble'; code: string; retry: () => void };

/** The pictures offered first; every other kind is under More. */
const MAIN: [FixtureKind, string][] = [
  ['ceiling', 'Ceiling'], ['pendant', 'Hanging'], ['wall', 'Wall'], ['floor_lamp', 'Floor'], ['table_lamp', 'Table'], ['strip', 'Strip'],
];
const MORE: [FixtureKind, string][] = LAMP_KINDS.filter((k) => !MAIN.some(([m]) => m === k.kind)).map((k) => [k.kind, k.label]);

export function ScanFlow() {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const layout = useApp((s) => s.layout);
  const demo = useApp((s) => s.mode === 'demo');
  const [step, setStep] = useState<Step>({ at: 'scan' });
  /** A found lamp is on its way to a room: one at a time (as in Find new lamps). */
  const [moving, setMoving] = useState(false);
  /** What the code said. */
  const read = useRef<ScanFound | null>(null);
  /** Goes up with every new ask and on close: an older answer is then ignored. */
  const run = useRef(0);
  const stop = useRef<(() => void) | null>(null);
  /** The lamps there were before this one: any other is new. */
  const before = useRef<ReadonlySet<string>>(new Set());

  useEffect(() => {
    before.current = new Set(store.get().home?.lights.map((l) => l.id));
    const release = store.holdNewLamps();
    return () => { run.current++; stop.current?.(); release(); };
  }, [store]);

  const close = () => store.closeScan();
  const lamp = (id: string) => home?.lights.find((l) => l.id === id);
  const has = (id: string) => !!store.get().home?.lights.some((l) => l.id === id);
  /** Brings a lamp Hue has into the home. A poll already on its way was asked before it was there: one more after it. */
  const arrived = async (id: string) => {
    for (let i = 0; i < 2 && !has(id); i++) await store.refresh();
    return has(id);
  };
  const fail = (e: unknown, retry: () => void) => {
    playSound('error');
    setStep({ at: 'trouble', code: errorCode(e) ?? 'unknown', retry });
  };

  /** Which lamp has this address? Reads only. */
  const identify = async (mac: string) => {
    const mine = ++run.current;
    setStep({ at: 'looking' });
    try {
      const { lightId } = await store.provider.identifyLamp(mac);
      const here = lightId !== null && await arrived(lightId);
      if (mine !== run.current) return;
      if (lightId === null) setStep({ at: 'add' });
      else if (here) setStep({ at: 'known', lightId });
      else fail(null, () => void identify(mac));
    } catch (e) {
      if (mine === run.current) fail(e, () => void identify(mac));
    }
  };

  const found = (what: ScanFound) => {
    read.current = what;
    if ('mac' in what) void identify(what.mac);
    else setStep({ at: 'add' });
  };

  /** The one press that writes: the bridge is asked to look for this lamp. */
  const add = async () => {
    const what = read.current!;
    const mine = ++run.current;
    stop.current?.();
    setStep({ at: 'searching' });
    try {
      await store.provider.searchLamps('serial' in what ? what.serial : what);
    } catch (e) {
      if (mine !== run.current) return;
      // Refused either way: asking again would be refused again.
      if (hasCode(e, 'hue_code_refused') || hasCode(e, 'hue_search_unavailable')) { playSound('error'); setStep({ at: 'refused' }); }
      else fail(e, () => void add());
      return;
    }
    if (mine !== run.current) return;
    const turnedUp = () => (store.get().home?.lights ?? []).filter((l) => !before.current.has(l.id)).map((l) => l.id);
    /** The lamps this search was for that are here now. */
    const spot = async () => {
      if ('serial' in what) return turnedUp();
      const { lightId } = await store.provider.identifyLamp(what.mac);
      return lightId !== null && await arrived(lightId) ? [lightId] : [];
    };
    const finish = (ids: string[]) => {
      stop.current?.();
      playSound('success'); // the app found it, no press to hear
      setStep({ at: 'found', ids });
    };
    stop.current = watchSearch(async () => {
      const answer = await store.provider.lampSearch();
      await store.refresh();
      // The bridge is asked which lamp it is only once one has turned up.
      if (turnedUp().length) {
        const ids = await spot();
        if (ids.length && mine === run.current) finish(ids);
      }
      return answer;
    }, async (error) => {
      const ids = await spot().catch(() => []);
      if (mine !== run.current) return;
      if (ids.length) finish(ids);
      else if (error) fail(error, () => void add());
      else { playSound('error'); setStep({ at: 'none' }); }
    });
  };

  const again = () => {
    run.current++;
    stop.current?.();
    read.current = null;
    before.current = new Set(store.get().home?.lights.map((l) => l.id));
    setStep({ at: 'scan' });
  };

  /** Over to the Plan: the lamp shown where it is, or ready to be placed as `kind`. */
  const toPlan = (lightId: string, kind?: FixtureKind) => {
    store.setLampForPlan({ lightId, kind });
    close();
    navigate('/plan');
  };

  if (step.at === 'scan') {
    return (
      <ScanLamp onFound={found} onClose={close}>
        {demo && <button type="button" className="btn large" onClick={() => found(DEMO_NEW_QR)}>Try with a pretend lamp</button>}
      </ScanLamp>
    );
  }

  const addKey = <button className="btn large primary" onClick={() => void add()}>Add this lamp</button>;
  const scanKey = <button className="btn large" onClick={again}>Scan again</button>;
  const title = step.at === 'kind' ? 'What is it?' : 'Scan a lamp';
  const kinds = (list: [FixtureKind, string][], lightId: string) => (
    <div className="scan-kinds" role="group" aria-label={list === MAIN ? 'Type of lamp' : 'More types of lamp'}>
      {list.map(([kind, words]) => (
        <button key={kind} className="btn scan-kind" data-kind={kind} onClick={() => toPlan(lightId, kind)}>
          <LampIcon kind={kind} size={44} strokeWidth={1.5} />
          <span>{words}</span>
        </button>
      ))}
    </div>
  );

  return (
    <ScanSheet title={title} onClose={close}>
      {step.at === 'looking' && (
        <div className="find-wait" role="status"><span className="spinner" aria-hidden="true" /><p>Looking for this lamp…</p></div>
      )}
      {step.at === 'known' && (() => {
        const placed = layout.fixtures.some((f) => f.hueLightId === step.lightId);
        return (
          <>
            <p className="scan-name" role="status">This is {lamp(step.lightId)?.name ?? 'your lamp'}.</p>
            <p>{placed ? 'It is on your plan.' : 'It is not on your plan yet.'}</p>
            <button className="btn large primary" onClick={() => (placed ? toPlan(step.lightId) : setStep({ at: 'kind', lightId: step.lightId }))}>
              {placed ? 'Show it on the plan' : 'Place it on the plan'}
            </button>
            {scanKey}
          </>
        );
      })()}
      {step.at === 'add' && read.current && (
        <>
          <p>{'serial' in read.current ? <>Code <b className="num">{read.current.serial}</b>. </> : 'This lamp is new to your bridge. '}
            Screw it in and switch it on, near the Hue Bridge.</p>
          {addKey}
          {scanKey}
        </>
      )}
      {step.at === 'searching' && <SearchWait />}
      {step.at === 'none' && (
        <>
          <p className="notice warn" role="alert">No new lamp yet. Switch it on near the Hue Bridge and try again.</p>
          <p>Or add it in the <b>Hue app</b>, then scan it again.</p>
          {addKey}
          {scanKey}
        </>
      )}
      {step.at === 'refused' && (
        <>
          <p className="notice warn" role="alert">Add it in the Hue app, then scan it again. Lumen will know which one it is.</p>
          {scanKey}
        </>
      )}
      {step.at === 'trouble' && (
        <>
          <p className="notice warn" role="alert">{searchTrouble(step.code, 'press Try again')}</p>
          <button className="btn large primary" onClick={step.retry}>Try again</button>
          {scanKey}
        </>
      )}
      {step.at === 'found' && (
        <>
          <p className="set-label" role="status">{step.ids.length === 1 ? 'Found your new lamp.' : `Found ${step.ids.length} new lamps. Press a switch to see which lamp is which.`}</p>
          <ul className="find-found">
            {step.ids.map((id) => {
              const l = lamp(id);
              return l && (
                <FoundLamp key={id} lamp={l} moving={moving} onMoving={setMoving}>
                  <button className="btn large primary" onClick={() => setStep({ at: 'kind', lightId: id })}>{step.ids.length === 1 ? 'Next' : 'This is my lamp'}</button>
                </FoundLamp>
              );
            })}
          </ul>
        </>
      )}
      {step.at === 'kind' && (
        <>
          <p>Pick the picture that looks like {lamp(step.lightId)?.name ?? 'your lamp'}.</p>
          {kinds(MAIN, step.lightId)}
          <details className="scan-more">
            <summary><ChevronDown size={18} aria-hidden="true" /> More</summary>
            {kinds(MORE, step.lightId)}
          </details>
        </>
      )}
    </ScanSheet>
  );
}
