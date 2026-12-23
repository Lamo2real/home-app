/**
 * A photograph on a plain mount (docs/LOOK.md "Photographs"): the person's own home, taken by the app. Until one is
 * ready the mount is simply empty; it never shimmers. The words beside it always carry the meaning.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useHomePhoto, type PhotoOf } from '../../lib/photo-store';

export function Photo({ of, alt = '', className = '', children }: { of: PhotoOf; alt?: string; className?: string; children?: ReactNode }) {
  const url = useHomePhoto(of);
  // A new picture fades in over the old one; the first one fades in on the empty mount.
  const [shown, setShown] = useState(url);
  const [ready, setReady] = useState(!!url);
  useEffect(() => { if (url !== shown) { setShown(url); setReady(false); } }, [url, shown]);
  return (
    <span className={`photo ${className}`} data-empty={!shown || undefined}>
      {shown && <img src={shown} alt={alt} data-in={ready} decoding="async" draggable={false} onLoad={() => setReady(true)} />}
      {children}
    </span>
  );
}
