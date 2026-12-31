/**
 * Find new lamps (docs/HUE.md "Finding new lamps"; CONTRACT.md v1.27): one button, the wait, each lamp that turned up
 * with "Which room is it in?", and what to do when none did. With `for="accessory"`, the same for a switch, a sensor or a
 * wall module (docs/DEVICES.md "Adding one").
 */
import { Check, Plus, QrCode, Search } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Device, Light } from '../../../../shared/contract';
import { lampCode, watchSearch } from '../../lib/find-lamps';
import { playSound } from '../../lib/sound';
import { errorCode, hasCode } from '../../providers/types';
import { navigate, useApp, useAppStore, viewLight } from '../context';
import { KIND } from '../devices/words';
import { useGlow } from '../parts/lamp';
import { LampMark } from '../parts/room';
import { useHeading } from './headings';
import { roomPath } from './routes';
import '../../styles/my-lights.css';

/** What a search that failed says, by the API's error code. `retry`: the press that starts it over. */
export function searchTrouble(code: string, retry = 'press Find new lamps again', accessory = false): string {
  switch (code) {
    case 'hue_search_unavailable':
      if (accessory) return 'Lumen can’t search with your bridge. Add it in the Hue app: tap Add device. It shows up here.';
      return 'Lumen can’t search with your bridge. Add the lamp in the Hue app: tap Add device, then Lights. It shows up here.';
    case 'hue_rate_limited': return `Hue is busy. Wait a minute, then ${retry}.`;
    case 'hue_not_linked': return 'Your lights are not connected any more. Connect them again first.';
    case 'network': return `No connection. Check your internet, then ${retry}.`;
    case 'hue_unavailable': return `Your Hue Bridge didn’t answer. Check it has power and internet, then ${retry}.`;
    // Nobody said the bridge is at fault.
    default: return `The answer took too long. Wait a moment, then ${retry}.`;
  }
}

type FindProps = { primary?: boolean; for?: undefined } | { for: 'accessory'; onOpen: (deviceId: string) => void };

export function FindLamps(props: FindProps) {
  return props.for === 'accessory' ? <FindAccessories onOpen={props.onOpen} /> : <FindNewLamps primary={props.primary} />;
}

function FindNewLamps({ primary }: { primary?: boolean }) {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const H = useHeading();
  const id = useId();
  const [phase, setPhase] = useState<'idle' | 'searching' | 'over'>('idle');
  /** The lamps there were when the button was first pressed: any other one is new. */
  const [before, setBefore] = useState<ReadonlySet<string> | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [badCode, setBadCode] = useState(false);
  /** A lamp is on its way to a room. One at a time: each move rewrites the rooms' whole lists (CONTRACT v1.27). */
  const [moving, setMoving] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  const run = useRef(0);
  const heard = useRef(0);
  // Leaving the screen: nothing keeps asking.
  useEffect(() => () => { run.current++; stop.current?.(); }, []);

  const found = before && home ? home.lights.filter((l) => !before.has(l.id)) : [];
  useEffect(() => {
    if (found.length > heard.current) playSound('success'); // the app found it, no press to hear
    heard.current = found.length;
  }, [found.length]);

  const start = async (code?: string) => {
    const mine = ++run.current;
    stop.current?.();
    setBefore((b) => b ?? new Set(home?.lights.map((l) => l.id)));
    setTrouble(null);
    setBadCode(false);
    setPhase('searching');
    const over = (error: unknown) => {
      setPhase('over');
      if (error) { setTrouble(errorCode(error) ?? 'unknown'); playSound('error'); }
    };
    try { await store.provider.searchLamps(code); } catch (e) { if (mine === run.current) over(e); return; }
    if (mine !== run.current) return;
    stop.current = watchSearch(async () => {
      const answer = await store.provider.lampSearch();
      await store.refresh();
      return answer;
    }, over);
  };

  const withCode = (e: FormEvent) => {
    e.preventDefault();
    const code = lampCode(typed);
    if (!code) { setBadCode(true); playSound('error'); return; }
    void start(code);
  };

  const searching = phase === 'searching';
  const nothing = phase === 'over' && !trouble && !found.length;
  const cannot = trouble === 'hue_search_unavailable';
  return (
    <section className="find-lamps" aria-labelledby={`${id}-h`}>
      <H className="set-sub" id={`${id}-h`}>Add a new lamp</H>
      {found.length > 0 && (
        <>
          <p className="set-label" role="status">{found.length === 1 ? 'Found a new lamp.' : `Found ${found.length} new lamps.`}</p>
          {found.length > 1 && <p className="set-help">Press a switch to see which lamp is which.</p>}
          <ul className="find-found">{found.map((l) => <FoundLamp key={l.id} lamp={l} moving={moving} onMoving={setMoving} />)}</ul>
        </>
      )}
      {phase === 'idle' && <p className="set-help">Screw it in and switch it on, near the Hue Bridge.</p>}
      {nothing && <p className="set-label" role="status">No new lamp yet. Switch it on near the Hue Bridge and try again.</p>}
      {trouble && <p className="notice warn" role="alert">{searchTrouble(trouble)}</p>}
      {searching ? (
        <SearchWait />
      ) : (
        <div className="set-actions">
          {cannot
            ? <button className="btn large" onClick={() => void store.refresh()}>Check again</button>
            : (
              <button className={`btn large${primary ? ' primary' : ''}`} disabled={!home} onClick={() => void start()}>
                <Search size={18} aria-hidden="true" /> Find new lamps
              </button>
            )}
          <ScanButton />
        </div>
      )}
      {nothing && (
        <>
          <form className="find-code" onSubmit={withCode} noValidate>
            <label className="set-label" htmlFor={`${id}-code`}>Still nothing? Type the 6-letter code on the lamp.</label>
            <input id={`${id}-code`} className="input" value={typed} placeholder="1A2B3C" maxLength={12}
              autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="search"
              aria-invalid={badCode || undefined} aria-describedby={badCode ? `${id}-bad` : undefined}
              onChange={(e) => { setTyped(e.target.value); setBadCode(false); }} />
            <button className="btn large" type="submit">Search with this code</button>
            {badCode && <p className="find-bad" id={`${id}-bad`} role="alert">The code is 6 long: numbers, and letters from A to F.</p>}
          </form>
          <p className="set-help">Or add it in the <b>Hue app</b>: tap <b>Add device</b>, then <b>Lights</b>.</p>
        </>
      )}
    </section>
  );
}

/** A switch, sensor or wall module: one key, the wait, and each one that turned up, to be named. */
function FindAccessories({ onOpen }: { onOpen: (deviceId: string) => void }) {
  const store = useAppStore();
  const devices = useApp((s) => s.devices);
  const H = useHeading();
  const id = useId();
  const [phase, setPhase] = useState<'idle' | 'searching' | 'over'>('idle');
  const [before, setBefore] = useState<ReadonlySet<string> | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const run = useRef(0);
  const heard = useRef(0);
  useEffect(() => () => { run.current++; stop.current?.(); }, []);

  // A lamp or the bridge that shows up meanwhile is not what this looks for.
  const found: Device[] = before && devices
    ? devices.filter((d) => !before.has(d.id) && d.category !== 'light' && d.category !== 'bridge') : [];
  useEffect(() => {
    if (found.length > heard.current) playSound('success');
    heard.current = found.length;
  }, [found.length]);

  const start = async () => {
    const mine = ++run.current;
    stop.current?.();
    setBefore((b) => b ?? new Set(store.get().devices?.map((d) => d.id)));
    setTrouble(null);
    setPhase('searching');
    const over = (error: unknown) => {
      setPhase('over');
      if (error) { setTrouble(errorCode(error) ?? 'unknown'); playSound('error'); }
    };
    try { await store.provider.searchAccessories(); } catch (e) { if (mine === run.current) over(e); return; }
    if (mine !== run.current) return;
    stop.current = watchSearch(async () => {
      const answer = await store.provider.lampSearch();
      await store.devices.load();
      return answer;
    }, over);
  };

  return (
    <section className="find-lamps" aria-labelledby={`${id}-h`}>
      <H className="set-sub" id={`${id}-h`}>New switch or sensor</H>
      {found.length > 0 && (
        <>
          <p className="set-label" role="status">{found.length === 1 ? 'Found a new one.' : `Found ${found.length} new ones.`}</p>
          <ul className="find-found">
            {found.map((d) => (
              <li key={d.id} className="set-card-inner find-lamp">
                <p className="set-label">{d.name} <span className="set-aside">({KIND[d.category].word})</span></p>
                <button className="btn large primary" onClick={() => onOpen(d.id)}>Name it</button>
              </li>
            ))}
          </ul>
        </>
      )}
      {phase === 'idle' && <p className="set-help">Put its battery in and hold it near the Hue Bridge.</p>}
      {phase === 'over' && !trouble && !found.length && (
        <>
          <p className="set-label" role="status">Nothing new yet. Take its battery out, put it back, and try again.</p>
          <p className="set-help">Or add it in the <b>Hue app</b>: tap <b>Add device</b>.</p>
        </>
      )}
      {trouble && <p className="notice warn" role="alert">{searchTrouble(trouble, 'press Add a switch or sensor again', true)}</p>}
      {phase === 'searching' ? (
        <SearchWait what="Keep it near the Hue Bridge." />
      ) : (
        <div className="set-actions">
          {trouble === 'hue_search_unavailable'
            ? <button className="btn large" onClick={() => void store.devices.load()}>Check again</button>
            : (
              <button className="btn large" disabled={!devices} onClick={() => void start()}>
                <Plus size={18} aria-hidden="true" /> Add a switch or sensor
              </button>
            )}
        </div>
      )}
    </section>
  );
}

/** The wait while the bridge looks. */
export function SearchWait({ what = 'Keep the new lamp switched on.' }: { what?: string }) {
  return (
    <div className="find-wait" role="status">
      <span className="spinner" aria-hidden="true" />
      <p><b>Searching…</b> {what} This can take 2 minutes.</p>
    </div>
  );
}

/** Opens "Scan a lamp" (docs/HUE.md "Scan a lamp"). */
export function ScanButton() {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  return (
    <button type="button" className="btn large" disabled={!home} onClick={() => store.openScan()}>
      <QrCode size={18} aria-hidden="true" /> Scan a lamp
    </button>
  );
}

/** One lamp that turned up: its switch, and the rooms to put it in. */
export function FoundLamp({ lamp, moving, onMoving, children }: {
  lamp: Light; moving: boolean; onMoving: (on: boolean) => void; children?: ReactNode;
}) {
  const store = useAppStore();
  const rooms = useApp((s) => s.home?.rooms) ?? [];
  const view = useApp((s) => viewLight(s, lamp.id));
  const glow = useGlow();
  const [put, setPut] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const room = rooms.find((r) => r.id === (put ?? lamp.roomId));
  const on = view?.shown.on ?? lamp.on;

  const choose = async (roomId: string) => {
    onMoving(true);
    setFailed(null);
    try {
      await store.provider.setLampRoom(lamp.id, roomId);
      setPut(roomId);
      store.followLampRoom(lamp.id, roomId);
      await store.refresh();
    } catch (e) {
      playSound('error');
      setFailed(hasCode(e, 'hue_room_unavailable')
        ? 'Lumen couldn’t put it in a room. Choose the room in the Hue app.'
        : 'That didn’t work. Wait a moment, then press the room again.');
    }
    onMoving(false);
  };

  return (
    <li className="set-card-inner find-lamp">
      <div className="find-lamp-head">
        <LampMark light={lamp} on={on && lamp.reachable} glow={(view && glow(view.shown)) ?? undefined} />
        <span className="set-label">{lamp.name}</span>
        <button className="switch" role="switch" aria-checked={on} aria-label={lamp.name} style={(view && glow(view.shown)) ?? undefined}
          disabled={!lamp.reachable} onClick={() => store.toggleLight(lamp.id)} />
      </div>
      {room ? (
        <p className="find-in" role="status"><Check size={18} aria-hidden="true" /> It is in {room.name}.</p>
      ) : rooms.length ? (
        <div role="group" aria-label={`Room for ${lamp.name}`}>
          <p className="set-label">Which room is it in?</p>
          <div className="set-actions">
            {rooms.map((r) => <button key={r.id} className="btn" disabled={moving} onClick={() => void choose(r.id)}>{r.name}</button>)}
          </div>
        </div>
      ) : (
        <>
          <p className="set-help">There are no rooms yet. Press New room and tick this lamp.</p>
          <button type="button" className="btn" onClick={() => navigate(roomPath('new-room'))}>New room</button>
        </>
      )}
      {failed && <p className="find-bad" role="alert">{failed}</p>}
      {children}
    </li>
  );
}
