/**
 * A button's own page, `/go/<id>` (CONTRACT.md "v1.29 Shortcuts and links", docs/SHORTCUTS.md "The button's page"):
 * the mark, the button's light and its name. In a browser tab one key, "Turn on"; opened as the installed app it runs
 * at once. Nothing runs before the home is there.
 */
import { Check, Power, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { shortcutById } from '../lib/shortcuts';
import { useInstall } from '../lib/install';
import { BrandMark } from './BrandMark';
import { useApp, useAppStore } from './context';
import { TileFace } from './home/TileFace';

export function GoPage({ id }: { id: string }) {
  const store = useAppStore();
  const status = useApp((s) => s.status);
  const home = useApp((s) => s.home);
  const prefs = useApp((s) => s.prefs);
  const prefsStatus = useApp((s) => s.prefsStatus);
  const installed = useInstall().running;
  const [done, setDone] = useState<'done' | 'back' | 'failed' | null>(null);
  const [busy, setBusy] = useState(false);
  const ran = useRef(false);
  useEffect(() => { if (prefsStatus !== 'ok') void store.prefs.load(); }, [prefsStatus, store]);

  const ready = status === 'ready' && !!home && prefsStatus === 'ok';
  const button = ready ? shortcutById(prefs.shortcuts, id) : undefined;

  const run = () => {
    setBusy(true);
    void store.runShortcut(id).then((ok) => { setBusy(false); setDone(ok ? 'done' : 'failed'); });
  };
  useEffect(() => {
    if (installed && button && !ran.current) { ran.current = true; run(); }
  }, [installed, button]);

  return (
    <div className="go-page">
      <BrandMark />
      {!ready ? <p className="go-words" role="status">{status === 'unlinked' ? 'Your lamps are not linked yet.' : 'Getting your lamps…'}</p>
        : !button ? <h1 className="go-name">This button is gone.</h1> : (
          <>
            <div className="go-face"><TileFace button={button} context={{ home, zones: prefs.zones, scenes: store.scenes }} /></div>
            <h1 className="sr-only">{button.name}</h1>
            {done === null && !installed ? (
              <button type="button" className="btn primary large go-key" disabled={busy} onClick={run}><Power size={22} aria-hidden="true" /> Turn on</button>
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
            {done === 'failed' && <button type="button" className="btn primary large go-key" onClick={run}>Try again</button>}
          </>
        )}
      {(!installed ? done !== null || (ready && !button) : true) && <a className="btn large go-key" href="/">Open Lumen</a>}
    </div>
  );
}
