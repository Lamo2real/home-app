/**
 * A photograph on a mount (docs/LOOK.md "Photographs"): the person's own home, taken by the app. Until one is ready, and
 * where none can be taken, the mount shows a room out of focus in the scene's own `light`; it never shimmers. The words beside it
 * always carry the meaning.
 */
import { Moon, Power } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { smallerPhoto } from '../../lib/photo-small';
import { aimStyle, type Aim } from '../../lib/scene-aim';
import { measurePhoto, photoName, seePhoto, useHomePhoto, type PhotoOf } from '../../lib/photo-store';

/** `ask`: false while the card is out of sight, so no picture is taken for it. `wait`: the others of its set are not all there yet: a plain mount until they are. */
export function Photo({ of, light, ask = true, wait = false, className = '', aim, children }: { of: PhotoOf; light?: string; ask?: boolean; wait?: boolean; className?: string; /** Which part of it a low key shows. */ aim?: () => Aim | null; children?: ReactNode }) {
  const made = useHomePhoto(of, ask), url = wait ? null : made;
  const part = useMemo(() => (url && aim ? aim() : null), [url]);
  // What you can see is made first.
  const mount = useRef<HTMLSpanElement>(null), name = photoName(of);
  // How large it is shown, known before it is asked for: even its first, quick picture is never stretched.
  useLayoutEffect(() => { const m = mount.current; if (m && ask) measurePhoto(name, Math.max(m.clientWidth, m.clientHeight * 1.5) * (window.devicePixelRatio || 1)); }, [name, ask]);
  useEffect(() => {
    if (!mount.current || typeof IntersectionObserver === 'undefined') return;
    let leave: (() => void) | null = null;
    const io = new IntersectionObserver((all) => { const seen = all[all.length - 1]!.isIntersecting; if (seen === !!leave) return; if (leave) { leave(); leave = null; } else leave = seePhoto(name); });
    io.observe(mount.current);
    return () => { io.disconnect(); leave?.(); };
  }, [name]);
  // A new picture fades in over the old one, which goes once it is covered. Taken away, both go: the card is of another room now.
  const [pair, setPair] = useState<{ top: string | null; under: string | null; ready: boolean }>({ top: url, under: null, ready: true });
  if (url !== pair.top) setPair({ top: url, under: !url ? null : pair.ready ? pair.top : pair.under, ready: false });
  // Shown much smaller than it was taken, it comes in at the size of its mount: the browser's own shrinking leaves jagged edges.
  const [small, setSmall] = useState<Record<string, string>>({});
  const arrived = (img: HTMLImageElement) => {
    const at = pair.top!, ready = () => setPair((p) => (p.top === at ? { ...p, ready: true } : p));
    const job = small[at] ? null : smallerPhoto(img, at, part?.zoom);
    if (!job) return ready();
    // It loads once more, now at its own size. The one under it stays as it is.
    void job.then((fit) => (fit ? setSmall((s) => ({ ...(pair.under && s[pair.under] ? { [pair.under]: s[pair.under]! } : {}), [at]: fit })) : ready()));
  };
  return (
    <span ref={mount} className={`photo ${className}`} data-empty={!pair.top || undefined} data-wait={wait || undefined} style={{ ...(light && { '--light': light }), ...(part && aimStyle(part)) } as CSSProperties}>
      {pair.under && <img src={small[pair.under] ?? pair.under} alt="" draggable={false} />}
      {pair.top && (
        <img key={pair.top} src={small[pair.top] ?? pair.top} alt="" data-in={pair.ready} decoding="async" draggable={false}
          onLoad={(e) => arrived(e.currentTarget)}
          onTransitionEnd={() => setPair((p) => (p.ready ? { ...p, under: null } : p))} />
      )}
      {children}
    </span>
  );
}

/** The mount's light for a scene that leaves the room dark, until its picture is there. */
export const DARK = '#2a2420';
/** On a scene's picture with hardly any light in it, why: All off has the power sign, one that has no lamp here (`none`: the room is dark already) says that, one that would put this room's lamps out says that. Night light has a small moon in the corner; on a small key of a room it leaves dark, a large one in the middle, so that it is never taken for All off. */
export function SceneMark({ scene, dark, none = false }: { scene: { id: string }; dark: boolean; none?: boolean }) {
  if (scene.id === 'off') return <span className="photo-off" aria-hidden="true"><Power /></span>;
  if (none) return <span className="photo-dark photo-none" aria-hidden="true">No lamp<span className="photo-none-more"> for it</span></span>;
  if (dark && scene.id === 'night') return <><span className="photo-night photo-night-off" aria-hidden="true"><Moon /></span><span className="photo-dark" aria-hidden="true"><Power size={12} strokeWidth={2.6} /> Lights go off</span></>;
  if (dark) return <span className="photo-dark" aria-hidden="true"><Power size={12} strokeWidth={2.6} /> Lights go off</span>;
  return scene.id === 'night' ? <span className="photo-night" aria-hidden="true"><Moon /></span> : null;
}
