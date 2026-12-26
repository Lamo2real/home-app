/**
 * The place file's card in Settings → My building (docs/PLACE.md "In Settings"): add one .zip or a folder that says
 * what the real house and street look like, watch it being sent, put another one in its place, or remove it.
 */
import { AlertTriangle, FileArchive, FolderOpen, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { PlacePack, PlaceStep } from '../../lib/place';
import { canBuild, madeElsewhere, readPlaceFolder, readPlaceZip, type PlaceParcel } from '../../lib/place-file';
import { playSound } from '../../lib/sound';
import { errorText } from '../../state/store';
import { useApp, useAppStore } from '../context';
import { COARSE_QUERY, useMediaQuery } from '../media';
import { ConfirmDialog } from './ConfirmDialog';
import { useHeading } from './headings';

/** "Lumen has your house, your street and 12 pictures (31 MB). Added on 23 December 2026." */
export function placeText(p: PlacePack): string {
  const n = p.files.length, size = Math.round(p.bytes / 1024 / 1024);
  const has = [p.house && 'your house', p.street && 'your street', n > 0 && `${n} ${n === 1 ? 'picture' : 'pictures'}`].filter(Boolean);
  const added = new Date(p.savedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  return `Lumen has ${has.join(', ').replace(/, ([^,]*)$/, ' and $1')}${size ? ` (${size} MB)` : ''}. Added on ${added}.`;
}

/** "Lumen left out notes.txt, old.png and 3 more: it doesn’t need them." Nothing left out: null. */
export function leftText(left: readonly string[]): string | null {
  if (!left.length) return null;
  const names = left.slice(0, 3).join(', ');
  return `Lumen left out ${left.length > 3 ? `${names} and ${left.length - 3} more` : names}: ${left.length === 1 ? 'it doesn’t need it' : 'it doesn’t need them'}.`;
}

/**
 * What still stands between the file and Home, or null when nothing does. Without a saved building Home shows none of
 * it, and a house or street that doesn't fit the saved one is left out: both without a word of their own. A house
 * doesn't fit for two reasons that look the same from here: another building was saved, or the pin is some metres from
 * where it was when the file was made (lib/house-spec.ts `seatHouse`). So both ways out are said.
 */
export function seeText(at: { site: unknown; building: unknown }, elsewhere: readonly ('house' | 'street')[], p: Pick<PlacePack, 'house' | 'street'>): string | null {
  if (!at.site) return 'To see it on Home, first set where your home is, in Sun and weather.';
  if (!at.building) return 'To see it on Home, find your building above and press Save my building.';
  if (!elsewhere.length) return null;
  const what = elsewhere.length === [p.house, p.street].filter(Boolean).length ? 'it' : `your ${elsewhere[0]}`;
  return `Home doesn’t show ${what}: the file doesn’t fit the building you saved. Find your building again above, pick the right one and press Save my building. The map can draw one house as two. If none fits, type your home’s address again in Sun and weather, so the pin is at your front door.`;
}

export function PlaceFile() {
  const H = useHeading();
  const id = useId();
  const store = useAppStore();
  const demo = useApp((s) => s.mode === 'demo');
  const place = useApp((s) => s.place);
  const status = useApp((s) => s.placeStatus);
  const site = useApp((s) => s.layout.site);
  const building = useApp((s) => s.layout.building);
  const [elsewhere, setElsewhere] = useState<('house' | 'street')[]>([]);
  const folders = !useMediaQuery(COARSE_QUERY); // a phone has no folder to pick
  const [work, setWork] = useState<'reading' | PlaceStep | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<'removed' | { left: string | null } | null>(null);
  const [asking, setAsking] = useState<{ busy: boolean; error: string | null } | null>(null);
  const stop = useRef<AbortController | null>(null);
  const zip = useRef<HTMLInputElement>(null), folder = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLElement>(null), first = useRef<HTMLButtonElement>(null), used = useRef(false);

  // Asked again here: another device may have changed it, and with no lights connected nothing asked before.
  useEffect(() => {
    void store.loadPlace();
    return () => stop.current?.abort(); // leaving the page stops the sending, as the card says
  }, [store]);

  const north = site?.northDeg ?? 0;
  useEffect(() => {
    let stale = false;
    setElsewhere([]);
    if (place && building) void madeElsewhere(place, building, north).then((w) => { if (!stale) setElsewhere(w); }, () => {});
    return () => { stale = true; };
  }, [place, building, north]);

  // The button that was pressed goes away while a file is sent, and Remove with the pack: the keyboard stays in this card
  // instead of falling back to the top of the page. Somebody who went elsewhere meanwhile stays there.
  const busy = work !== null;
  useEffect(() => {
    const at = document.activeElement;
    if (used.current && (!at || at === document.body || at === box.current)) (busy ? box.current : first.current)?.focus({ preventScroll: true });
  }, [busy, done]);

  const add = async (read: () => Promise<PlaceParcel>) => {
    used.current = true;
    const { signal } = stop.current = new AbortController();
    setError(null); setDone(null); setWork('reading');
    try {
      const parcel = await read();
      await canBuild(parcel);
      await store.addPlace(parcel, setWork, signal);
      playSound('success');
      setDone({ left: leftText(parcel.left) });
    } catch (e) {
      if (!signal.aborted) { playSound('error'); setError(errorText(e)); }
    }
    setWork(null);
  };

  const remove = async () => {
    used.current = true;
    setAsking({ busy: true, error: null });
    try {
      await store.removePlace();
      playSound('success');
      setAsking(null); setError(null); setDone('removed');
    } catch (e) {
      playSound('error');
      setAsking({ busy: false, error: errorText(e) });
    }
  };

  // Somebody else's home: theirs to add. Until that is known nothing shows, so a card never comes and goes.
  if (!demo && (status === 'off' || (status === 'loading' && !place && !busy))) return null;
  const sending = work !== null && typeof work === 'object';
  const part = sending ? work.part : work === 'checking' ? 1 : 0; // no sliding bar: nothing loops (docs/MOTION.md)
  const see = place && !work ? seeText({ site, building }, elsewhere, place) : null;

  return (
    <section ref={box} tabIndex={-1} className="panel set-card bset" aria-labelledby={`${id}-h`} data-testid="place-file">
      <H className="section-title" id={`${id}-h`}>Your real house and street</H>
      {demo ? (
        <p className="set-help">A place file shows Lumen what your real house and street look like. This is a made-up home. Sign in to add yours.</p>
      ) : (<>
        <p className="set-help">
          {place ? placeText(place) : 'A place file shows Lumen what your real house and street look like. It is one .zip file. Nobody else in Lumen can see it.'}
        </p>
        {work ? (
          <div className="set-actions" style={{ alignItems: 'center' }}>
            <div style={{ flex: '1 1 220px' }}>
              <div className="imp-progress-bar" style={{ width: 'auto' }} role="progressbar" aria-labelledby={`${id}-step`}
                aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(100 * part)}>
                <span style={{ width: `${100 * part}%`, animation: 'none', opacity: 1 }} />
              </div>
              <p className="set-help" role="status" id={`${id}-step`}>
                {work === 'reading' ? 'Looking at your file…' : work === 'checking' ? 'Checking it…' : `Sending ${work.sent + 1} of ${work.of}. Keep this page open.`}
              </p>
            </div>
            {sending && <button className="btn" onClick={() => stop.current?.abort()}>Stop</button>}
          </div>
        ) : (
          <div className="set-actions">
            <button ref={first} className="btn primary" onClick={() => zip.current?.click()}>
              <FileArchive size={16} aria-hidden="true" /> {place ? 'Add a new place file' : 'Add my place file'}
            </button>
            <input ref={zip} type="file" hidden accept=".zip,application/zip"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void add(() => readPlaceZip(f)); }} />
            {folders && (<>
              <button className="btn" onClick={() => folder.current?.click()}><FolderOpen size={16} aria-hidden="true" /> Pick a folder</button>
              <input ref={folder} type="file" hidden webkitdirectory=""
                onChange={(e) => { const all = [...e.target.files ?? []]; if (all.length) void add(() => readPlaceFolder(all)); }} />
            </>)}
            {place && <button className="btn ghost danger" onClick={() => setAsking({ busy: false, error: null })}><Trash2 size={16} aria-hidden="true" /> Remove…</button>}
          </div>
        )}
        {error && <p className="notice warn" role="alert"><AlertTriangle size={16} /><span>{error}</span></p>}
        {done === 'removed' && !place && <p className="loc-removed" role="status">Your place file is gone.</p>}
        {done && done !== 'removed' && <p className="loc-done" role="status">Your place file is in. {done.left}</p>}
        {see && <p className="notice warn" role="status" data-testid="place-unseen"><AlertTriangle size={16} aria-hidden="true" /><span>{see}</span></p>}
        {status === 'failed' && !place && !work && (
          <p className="loc-removed">
            <span>Lumen couldn’t look if you have one already.</span>
            <button className="btn small" onClick={() => void store.loadPlace()}>Try again</button>
          </p>
        )}
      </>)}

      {asking && (
        <ConfirmDialog
          title="Remove your place file?" cancelLabel="Keep" confirmLabel="Yes, remove it"
          busy={asking.busy} error={asking.error} onCancel={() => setAsking(null)} onConfirm={() => void remove()}
        >
          <p>Lumen forgets your real house and street, on every device. Your rooms and your lights stay. You can add the file again.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
