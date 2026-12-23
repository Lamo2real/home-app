/**
 * A photograph on a mount (docs/LOOK.md "Photographs"): the person's own home, taken by the app. Until one is ready, and
 * where none can be taken, the mount shows a room out of focus in the scene's own `light`; it never shimmers. The words beside it
 * always carry the meaning.
 */
import { useState, type CSSProperties, type ReactNode } from 'react';
import { useHomePhoto, type PhotoOf } from '../../lib/photo-store';

/** `ask`: false while the card is out of sight, so no picture is taken for it. */
export function Photo({ of, light, ask = true, className = '', children }: { of: PhotoOf; light?: string; ask?: boolean; className?: string; children?: ReactNode }) {
  const url = useHomePhoto(of, ask);
  // A new picture fades in over the old one, which goes once it is covered.
  const [pair, setPair] = useState<{ top: string | null; under: string | null; ready: boolean }>({ top: url, under: null, ready: true });
  if (url !== pair.top) setPair({ top: url, under: url && pair.ready ? pair.top : pair.under, ready: false });
  return (
    <span className={`photo ${className}`} data-empty={!pair.top || undefined} style={light ? { ['--light' as string]: light } as CSSProperties : undefined}>
      {pair.under && <img src={pair.under} alt="" draggable={false} />}
      {pair.top && (
        <img key={pair.top} src={pair.top} alt="" data-in={pair.ready} decoding="async" draggable={false}
          onLoad={() => setPair((p) => (p.top === url ? { ...p, ready: true } : p))}
          onTransitionEnd={() => setPair((p) => (p.ready ? { ...p, under: null } : p))} />
      )}
      {children}
    </span>
  );
}
