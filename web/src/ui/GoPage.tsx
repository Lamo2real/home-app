/**
 * A button's own page, `/go/<id>` (CONTRACT.md "v1.29 Shortcuts and links", docs/SHORTCUTS.md "A button's own page"):
 * the mark, the button's light and its name. In a browser tab one key, "Turn on" ("Turn off" for a button that turns
 * lamps off); opened as the installed app it runs at once, and again each time the phone brings it back. Nothing runs
 * before the home is there.
 */
import { Check, Power, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { shortcutById, shortcutFacts } from '../lib/shortcuts';
import { useInstall } from '../lib/install';
import { HomeScreenSteps } from './room/PhoneSteps';
import { BrandMark } from './BrandMark';
import { useApp, useAppStore } from './context';
import { TileFace } from './home/TileFace';

export function GoPage({ id }: { id: string }) {
  const store = useAppStore();
  const status = useApp((s) => s.status);
  const home = useApp((s) => s.home);
  const prefs = useApp((s) => s.prefs);
  const prefsStatus = useApp((s) => s.prefsStatus);
  const { running: installed, platform: { os } } = useInstall();
  const phone = os === 'iphone' || os === 'ipad' || os === 'android';
  const [done, setDone] = useState<'done' | 'back' | 'failed' | null>(null);
  const [busy, setBusy] = useState(false);
  const ran = useRef(false);
  const running = useRef(false);
  // Once: a read that failed is tried again by its own key, never round and round.
  useEffect(() => { if (store.get().prefsStatus !== 'ok') void store.prefs.load(); }, [store]);

  const loaded = status === 'ready' && !!home;
  const lost = loaded && prefsStatus === 'unavailable';
  const ready = loaded && prefsStatus === 'ok';
  const button = ready ? shortcutById(prefs.shortcuts, id) : undefined;
  const off = !!button && !shortcutFacts(button.action, { home: home!, zones: prefs.zones, scenes: store.scenes }).on;

  const run = (fresh = false) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setDone(null);
    void (fresh ? store.runShortcut(id, { fresh }) : store.runShortcut(id)).then((ok) => { running.current = false; setBusy(false); setDone(ok ? 'done' : 'failed'); });
  };
  useEffect(() => {
    if (installed && button && !ran.current) { ran.current = true; run(); }
  }, [installed, button]);

  // A phone brings a Home Screen app back without loading it: that press on the icon runs the button again.
  const again = useRef(() => {});
  again.current = () => { if (installed && ran.current) run(true); };
  useEffect(() => {
    let away = document.visibilityState === 'hidden';
    const seen = () => {
      if (document.visibilityState === 'hidden') away = true;
      else if (away) { away = false; again.current(); }
    };
    const shown = (e: PageTransitionEvent) => { if (e.persisted) { away = false; again.current(); } };
    document.addEventListener('visibilitychange', seen);
    window.addEventListener('pageshow', shown);
    return () => { document.removeEventListener('visibilitychange', seen); window.removeEventListener('pageshow', shown); };
  }, []);

  // The icon added to the Home Screen takes the button's name, not "Lumen".
  const name = button?.name;
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]');
    const was = meta?.content;
    document.title = name ?? 'Button, Lumen';
    if (meta && name) meta.content = name;
    return () => { document.title = 'Lumen'; if (meta && was !== undefined) meta.content = was; };
  }, [name]);

  const key = <><Power size={22} aria-hidden="true" /> {off ? 'Turn off' : 'Turn on'}</>;
  return (
    <div className="go-page">
      <BrandMark />
      {lost ? (
        <>
          <p className="go-words" role="status">Lumen can’t reach this button just now.</p>
          <button type="button" className="btn primary large go-key" onClick={() => void store.prefs.load()}>Try again</button>
        </>
      ) : !ready ? <p className="go-words" role="status">{status === 'unlinked' ? 'Your lamps are not linked yet.' : 'Getting your lamps…'}</p>
        : !button ? <h1 className="go-name">This button is gone.</h1> : (
          <>
            <div className="go-face"><TileFace button={button} context={{ home: home!, zones: prefs.zones, scenes: store.scenes }} /></div>
            <h1 className="sr-only">{button.name}</h1>
            {done === null && !installed && !busy ? (
              <button type="button" className="btn primary large go-key" onClick={() => run()}>{key}</button>
            ) : (
              <p className="go-words" role="status">
                {done === 'back' ? 'Put back.' : done === 'failed' ? 'That did not work.' : done === 'done' ? <><Check size={24} aria-hidden="true" /> Done</> : 'One moment…'}
              </p>
            )}
            {done === 'done' && (
              <button type="button" className="btn large go-key" onClick={() => { store.undoLamps(); setDone('back'); }}>
                <Undo2 size={20} aria-hidden="true" /> Undo
              </button>
            )}
            {installed && (done === 'done' || done === 'back') && <button type="button" className="btn large go-key" onClick={() => run(true)}>{key}</button>}
            {done === 'failed' && <button type="button" className="btn primary large go-key" onClick={() => run(true)}>Try again</button>}
          </>
        )}
      {/* Come from “Put on my phone”, the steps it said are still needed here. */}
      {!installed && phone && button && (
        <div className="phone-steps go-steps">
          <p>To keep this button on your Home Screen:</p>
          <ol><HomeScreenSteps android={os === 'android'} share="Press Share." /></ol>
        </div>
      )}
      {(installed || done !== null || lost || (ready && !button)) && <a className="btn large go-key" href="/">Open Lumen</a>}
    </div>
  );
}
