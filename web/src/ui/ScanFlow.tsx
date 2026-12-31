/**
 * Scan lamps, from the codes to their places (docs/HUE.md "Scan a lamp"): whether the home has each one already, adding
 * those it does not have, what kind of lamp it is, and then the Plan, where one tap places it. ui/ScanLamp.tsx reads the code; the
 * wait and the found lamp are Find new lamps' own (ui/settings/FindLamps.tsx). The install code is only held here, in
 * memory, while the sheet is open.
 *
 * The Plan puts a lamp in the room that is tapped, whatever room its switches know it in. When the two differ, the sheet
 * comes back and says so, with a way to tap again.
 */
import { lampOf } from '../lib/bulbs';
import { ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FixtureKind } from '../../../shared/contract';
import { LAMP_KINDS } from '../lib/catalog';
import { watchSearch } from '../lib/find-lamps';
import { matchRooms } from '../lib/placement';
import { playSound } from '../lib/sound';
import { DEMO_NEW_QR } from '../providers/demo';
import { errorCode, hasCode } from '../providers/types';
import type { Store } from '../state/store';
import { navigate, useApp, useAppStore } from './context';
import { rightHere } from './LampsNote';
import { LampIcon } from './plan/lamps';
import { ScanLamp, ScanSheet, type ScanFound, type ScanItem, type ScanVerdict } from './ScanLamp';
import { FoundLamp, searchTrouble, SearchWait } from './settings/FindLamps';

type Step =
  | { at: 'scan' | 'searching' | 'none' | 'refused' }
  | { at: 'kind'; lightId: string }
  /** `missing`: how many of the lamps asked for did not turn up. */
  | { at: 'found'; ids: string[]; missing: number }
  | { at: 'trouble'; code: string; retry: () => void }
  | ({ at: 'elsewhere' } & Elsewhere);

/** A lamp tapped into another room than the one its switches know it in: `picked` that one, `put` where it went. */
type Elsewhere = { lightId: string; kind: FixtureKind; picked: string; put: string };

/** Said when the sheet opens again. */
let elsewhere: Elsewhere | null = null;
/** The wait for the tap on the Plan, which outlasts the sheet. */
let stopWaiting: (() => void) | null = null;
/** Lamps found together that still wait for a place: the sheet comes back for them after each tap. */
let rest: string[] = [];
/** The sheet comes back a moment after the tap: the lamp is seen where it went first, and the tap cannot close it. */
export const ELSEWHERE_MS = 600;

/** Those placed or gone meanwhile are left out. */
function stillWaiting(store: Store): string[] {
  const { layout, home } = store.get();
  rest = rest.filter((id) => !lampOf(layout.fixtures, id) && home?.lights.some((x) => x.id === id));
  return rest;
}

function waitForTap(store: Store, lightId: string, kind: FixtureKind) {
  stopWaiting?.();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const unsubscribe = store.subscribe(() => {
    const { layout, home } = store.get();
    const placed = lampOf(layout.fixtures, lightId);
    if (!placed || !home || timer) return;
    unsubscribe();
    const picked = home.rooms.find((r) => r.id === home.lights.find((l) => l.id === lightId)?.roomId);
    const put = layout.rooms.find((r) => r.id === placed.roomId);
    if (!picked || !put || matchRooms(layout, home).get(picked.id)?.id === put.id) {
      if (stillWaiting(store).length) timer = setTimeout(() => { if (stillWaiting(store).length) store.openScan(); }, ELSEWHERE_MS);
      return;
    }
    timer = setTimeout(() => {
      elsewhere = { lightId, kind, picked: picked.name, put: put.name };
      store.openScan();
    }, ELSEWHERE_MS);
  });
  stopWaiting = () => { unsubscribe(); if (timer) clearTimeout(timer); };
}

export function resetScanFlowForTests() {
  stopWaiting?.();
  stopWaiting = null;
  elsewhere = null;
  rest = [];
}

/** A lamp the home may have is waited for this long before its tile goes in the tray; the look goes on behind it. */
export const ASK_MS = 900;
const keyOf = (what: ScanFound) => ('mac' in what ? what.mac : what.serial);

/** Slow or silent just now, so worth asking once more; not busy, not refused and not offline. */
const passing = (code = '') => code === 'hue_unavailable' || code === 'timeout' || /^http_5/.test(code);

/** The pictures offered first; every other kind is under More. */
const MAIN: [FixtureKind, string][] = [
  ['ceiling', 'Ceiling'], ['pendant', 'Hanging'], ['wall', 'Wall'], ['floor_lamp', 'Floor'], ['table_lamp', 'Table'], ['strip', 'Strip'],
];
const MORE: [FixtureKind, string][] = LAMP_KINDS.filter((k) => !MAIN.some(([m]) => m === k.kind)).map((k) => [k.kind, k.label]);

export function ScanFlow() {
  const store = useAppStore();
  /** The next of the lamps found together. */
  const waiting = (): Step | null => (stillWaiting(store).length ? { at: 'found', ids: rest, missing: 0 } : null);
  const home = useApp((s) => s.home);
  const layout = useApp((s) => s.layout);
  const demo = useApp((s) => s.mode === 'demo');
  const [step, setStep] = useState<Step>(() => (elsewhere ? { at: 'elsewhere', ...elsewhere } : waiting() ?? { at: 'scan' }));
  // Said once: the next scan starts at the code.
  useEffect(() => { elsewhere = null; }, []);
  /** A found lamp is on its way to a room: one at a time (as in Find new lamps). */
  const [moving, setMoving] = useState(false);
  /** The lamps scanned so far, and the one just told as already added. */
  const [items, setItems] = useState<readonly ScanItem[]>([]);
  const tray = useRef(items);
  const keep = (next: readonly ScanItem[]) => { tray.current = next; setItems(next); };
  const [known, setKnown] = useState<string | null>(null);
  const count = useRef(0);
  /** The look-ups on their way: an address is asked for once at a time. An answer is not kept, for the lamp may be added in
   *  the Hue app, or taken out of it, before its code is scanned again. */
  const asked = useRef(new Map<string, Promise<string | null>>());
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
  /** Closed by the person: what still waited for a place waits on the Plan, and the next scan starts at the camera. */
  const leave = () => { rest = []; close(); };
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
  const who = (mac: string) => {
    let answer = asked.current.get(mac);
    if (!answer) {
      const ask = () => store.provider.identifyLamp(mac).then((r) => r.lightId);
      // Once more by itself: a bridge that was slow a moment ago has mostly woken up.
      answer = ask().catch((e: unknown) => { if (passing(errorCode(e))) return ask(); throw e; });
      asked.current.set(mac, answer);
      const over = () => { asked.current.delete(mac); };
      answer.then(over, over);
    }
    return answer;
  };

  /** A code was read: is it in the tray, in the home already, or new? */
  const found = async (what: ScanFound): Promise<ScanVerdict> => {
    const key = keyOf(what);
    setKnown(null);
    const twice: ScanVerdict = { state: 'twice', says: 'You just scanned this one.' };
    if (tray.current.some((i) => i.key === key && !i.added)) return twice;
    const inHome = (lightId: string): ScanVerdict => {
      void arrived(lightId);
      setKnown(lightId);
      return { state: 'added', says: 'This lamp is already added.' };
    };
    if ('mac' in what) {
      const answer = who(what.mac);
      let late: ReturnType<typeof setTimeout> | undefined;
      const soon = await Promise.race([answer.catch(() => undefined), new Promise<undefined>((ok) => { late = setTimeout(ok, ASK_MS); })]);
      clearTimeout(late);
      if (soon) return inHome(soon);
      if (soon === undefined) {
        // The bridge takes its time: the scanning goes on, and the tile says so if the home turns out to have the lamp.
        void answer.then((id) => {
          if (!id || !tray.current.some((i) => i.key === key)) return;
          keep(tray.current.map((i) => (i.key === key ? { ...i, added: true } : i)));
          inHome(id);
        }, () => {});
      }
    }
    if (tray.current.some((i) => i.key === key)) return twice;
    keep([...tray.current, { key, name: `Lamp ${++count.current}`, what }]);
    // Only a scanned code says which lamp it is: the bridge cannot look a typed one up.
    return { state: 'new', says: 'mac' in what ? 'Got it. Scan the next one, or press Add.' : 'Got it. Lumen can’t see from typed characters if it is already added.' };
  };

  /** The one press that writes: the bridge is asked to look for these lamps, one code after another. */
  const add = async () => {
    const mine = ++run.current;
    stop.current?.();
    setStep({ at: 'searching' });
    const left = new Map<string, ScanFound>();
    let refused = 0;
    for (const { key, what } of tray.current.filter((i) => !i.added)) {
      try {
        // Asked again just before: a lamp the home has is never given to the bridge, however quick the press was.
        const has = 'mac' in what ? await who(what.mac) : null;
        if (mine !== run.current) return;
        if (has) {
          keep(tray.current.map((i) => (i.key === key ? { ...i, added: true } : i)));
          await arrived(has);
          setKnown(has);
          continue;
        }
        await store.provider.searchLamps('serial' in what ? what.serial : what);
        left.set(key, what);
      } catch (e) {
        if (mine !== run.current) return;
        // Refused either way: asking again would be refused again. The others may still be taken.
        if (!hasCode(e, 'hue_code_refused') && !hasCode(e, 'hue_search_unavailable')) { fail(e, () => void add()); return; }
        refused++;
      }
      if (mine !== run.current) return;
    }
    if (!left.size) { playSound('error'); setStep({ at: refused ? 'refused' : 'scan' }); return; }
    const turnedUp = () => (store.get().home?.lights ?? []).filter((l) => !before.current.has(l.id)).map((l) => l.id);
    const here = new Set<string>();
    /** Which of the lamps this search was for are here now. A typed code says nothing of the lamp: any new one is it. */
    const spot = async () => {
      for (const [key, what] of [...left]) {
        if (!('mac' in what)) continue;
        const { lightId } = await store.provider.identifyLamp(what.mac);
        if (lightId !== null && !before.current.has(lightId) && await arrived(lightId)) { here.add(lightId); left.delete(key); }
      }
      const others = turnedUp().filter((id) => !here.has(id));
      const typed = [...left].filter(([, what]) => 'serial' in what);
      if (typed.length && others.length) for (const id of others) { here.add(id); const t = typed.shift(); if (t) left.delete(t[0]); }
    };
    const finish = () => {
      stop.current?.();
      playSound('success'); // the app found it, no press to hear
      rest = [...here];
      setStep({ at: 'found', ids: [...here], missing: left.size + refused });
    };
    let seen = 0;
    stop.current = watchSearch(async () => {
      const answer = await store.provider.lampSearch();
      await store.refresh();
      // The bridge is asked which lamps they are only once another one has turned up.
      const n = turnedUp().length;
      if (n > seen) {
        await spot();
        seen = n;
        if (!left.size && mine === run.current) finish();
      }
      return answer;
    }, async (error) => {
      await spot().catch(() => {});
      if (mine !== run.current) return;
      if (here.size) finish();
      else if (error) fail(error, () => void add());
      else { playSound('error'); setStep({ at: 'none' }); }
    });
  };

  const again = () => {
    run.current++;
    stop.current?.();
    keep([]);
    setKnown(null);
    rest = [];
    before.current = new Set(store.get().home?.lights.map((l) => l.id));
    setStep({ at: 'scan' });
  };

  /** Over to the Plan: the lamp shown where it is, or ready to be placed as `kind`. */
  const toPlan = (lightId: string, kind?: FixtureKind) => {
    store.setLampForPlan({ lightId, kind });
    if (kind) waitForTap(store, lightId, kind);
    close();
    navigate('/plan');
  };

  /** Takes the tap back, and the lamp is ready to be tapped again. */
  const tapAgain = ({ lightId, kind }: Elsewhere) => {
    store.undoLayout();
    toPlan(lightId, kind);
  };

  if (step.at === 'scan') {
    const light = known ? lamp(known) : undefined;
    const room = home?.rooms.find((r) => r.id === light?.roomId)?.name;
    const placed = !!known && !!lampOf(layout.fixtures, known);
    return (
      <ScanLamp items={items} onFound={found} onClose={leave} onNext={() => void add()} pretend={demo ? DEMO_NEW_QR : undefined}
        onRemove={(key) => keep(tray.current.filter((i) => i.key !== key))}>
        {light && (
          <div className="scan-known">
            <p><b>{light.name}</b> is already added{room ? `, in ${room}` : ''}.</p>
            <button type="button" className="btn" onClick={() => (placed ? toPlan(light.id) : setStep({ at: 'kind', lightId: light.id }))}>
              {placed ? 'Show it on the plan' : 'Place it on the plan'}
            </button>
          </div>
        )}
      </ScanLamp>
    );
  }

  const addKey = <button className="btn large primary" onClick={() => void add()}>Try again</button>;
  const scanKey = <button className="btn large" onClick={again}>Scan again</button>;
  const title = step.at === 'kind' ? 'What is it?' : step.at === 'elsewhere' ? 'A different room' : 'Scan your lamps';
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
    <ScanSheet title={title} onClose={leave}>
      {step.at === 'searching' && <SearchWait />}
      {step.at === 'none' && (
        <>
          <p className="notice warn" role="alert">No new lamp yet. Screw it in, switch it on near the Hue Bridge and try again. Or it is already added: look in My lights.</p>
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
          {step.missing > 0 && <p className="notice warn">{step.missing === 1 ? '1 lamp was not found.' : `${step.missing} lamps were not found.`} Switch it on near the Hue Bridge and scan it again.</p>}
          <ul className="find-found">
            {step.ids.map((id) => {
              const l = lamp(id);
              return l && (
                <FoundLamp key={id} lamp={l} moving={moving} onMoving={setMoving}>
                  <button className="btn large primary" onClick={() => { rest = rest.filter((x) => x !== id); setStep({ at: 'kind', lightId: id }); }}>{step.ids.length === 1 ? 'Next' : 'Place this one'}</button>
                </FoundLamp>
              );
            })}
          </ul>
        </>
      )}
      {step.at === 'elsewhere' && (
        <>
          <p className="scan-name" role="status">You put the lamp in the {step.put}.</p>
          <p>But you picked the {step.picked} for it. It still goes on and off with the {step.picked}.</p>
          <button className="btn large primary" onClick={() => tapAgain(step)}>Tap again in the {step.picked}</button>
          <button className="btn large" onClick={() => { store.putAwayLamps([rightHere(step.lightId)]); const more = waiting(); if (more) setStep(more); else close(); }}>Leave it there</button>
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
