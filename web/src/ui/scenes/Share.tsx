/**
 * Sending a scene to somebody, and opening one that was sent (docs/MODES.md "Share"). The link carries the scene's name and colours only
 * (lib/share-scene.ts): the phone's own share sheet where there is one, else Copy link.
 */
import { Check, Copy, Play, Send, Star } from 'lucide-react';
import { useState } from 'react';
import type { LightTarget, SharedScene } from '../../../../shared/contract';
import { mirekToRgb, rgbToHex, xyToRgb } from '../../lib/color';
import { Sheet } from './Sheet';

/** The colour one setting of a scene shows, for a dot. */
export function dotColour(t: LightTarget): string {
  if (!t.on) return '#2a2420';
  const xy = t.xy ?? t.gradient?.points[0];
  return rgbToHex(xy ? xyToRgb(xy) : mirekToRgb(t.mirek ?? 370));
}

/** At most six dots, each colour once, taken evenly: a row to look at, not one dot for every lamp. */
export function fewColours(colours: string[], most = 6): string[] {
  const own = [...new Set(colours)];
  if (own.length <= most) return own;
  return Array.from({ length: most }, (_, i) => own[Math.round((i * (own.length - 1)) / (most - 1))]!);
}

export function Dots({ colours, label }: { colours: string[]; label: string }) {
  return (
    <div className="scene-dots" role="img" aria-label={label}>
      {fewColours(colours).map((c) => <span key={c} className="scene-dot" style={{ background: c }} />)}
    </div>
  );
}

/** What the Share key opens, inside the scene's own plate. */
export function ShareLink({ name, link }: { name: string; link: string }) {
  const [said, setSaid] = useState<'copied' | 'failed' | null>(null);
  const can = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setSaid('copied'); } catch { setSaid('failed'); }
  };
  return (
    <>
      <p className="scene-sheet-text">Send this link. Whoever opens it can try your scene. It holds the scene’s name and its colours, nothing else.</p>
      <div className="scene-sheet-keys">
        {can && (
          <button type="button" className="btn primary" onClick={() => void navigator.share({ title: `Lumen scene: ${name}`, url: link }).catch(() => {})}>
            <Send size={18} aria-hidden="true" /> Share
          </button>
        )}
        <button type="button" className={can ? 'btn' : 'btn primary'} onClick={() => void copy()}><Copy size={18} aria-hidden="true" /> Copy link</button>
      </div>
      <p className="scene-sheet-text" role="status">{said === 'copied' ? <><Check size={16} aria-hidden="true" /> Link copied.</> : said === 'failed' ? 'Lumen couldn’t copy it. Hold on the link below and copy it.' : ''}</p>
      <input className="input" readOnly value={link} aria-label="Link to this scene" onFocus={(e) => e.currentTarget.select()} />
    </>
  );
}

/** A scene somebody sent: try it on the lamps, keep it, or not. */
export function SharedSheet({ shared, ready, why, onTry, onKeep, onClose }: {
  shared: SharedScene; ready: boolean; why: string | null; onTry: () => void; onKeep: () => Promise<void>; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Sheet title="Someone sent you a scene" onClose={onClose}>
      <p className="scene-sheet-name">{shared.name}</p>
      <Dots colours={shared.targets.map(dotColour)} label={`The colours of ${shared.name}`} />
      {why && <p className="light-why">{why}</p>}
      <div className="scene-sheet-keys">
        <button type="button" className="btn" disabled={!ready} onClick={onTry}><Play size={18} aria-hidden="true" /> Try it</button>
        <button type="button" className="btn primary" disabled={!ready || busy}
          onClick={async () => { setBusy(true); await onKeep(); setBusy(false); }}><Star size={18} aria-hidden="true" /> Keep it</button>
      </div>
      <button type="button" className="btn ghost" onClick={onClose}>No thanks</button>
    </Sheet>
  );
}
