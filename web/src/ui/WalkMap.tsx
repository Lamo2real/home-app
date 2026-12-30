/**
 * The small map while you walk (docs/WALK.md "The small map"): the home from above, the room you are in filled in blue with
 * its name under it, you as an arrow, and which rooms and lamps are lit. The arrow moves by itself, with the picture; the
 * rest is drawn again only when a lamp changes or you walk into another room. Pressed, it is big, and small again.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import type { House } from '../engine';
import { walkMapOf } from '../lib/walk-map';
import { useApp, viewLight } from './context';

/** You, as an arrow that points where you look; `u` is its unit in the map's own metres. */
const youPath = (u: number) => `M0 ${-6.6 * u}L${5 * u} ${5.2 * u}L0 ${2.6 * u}L${-5 * u} ${5.2 * u}Z`;

/** Keeps the arrow where you stand, turned the way you look: moved with each picture, not drawn again by React. */
function useYou(house: House | null, map: unknown) {
  const you = useRef<SVGGElement>(null);
  useEffect(() => {
    const place = () => {
      const s = house?.walkSpot;
      if (s) you.current?.setAttribute('transform', `translate(${s.pos[0].toFixed(3)} ${s.pos[1].toFixed(3)}) rotate(${((-s.yaw * 180) / Math.PI).toFixed(1)})`);
    };
    place();
    const off = house?.on('anchors', place);
    return () => { off?.(); };
  }, [house, map]);
  return you;
}

/** `onClose`: the map was opened by the small one in a phone's top row: it is big, and a press puts it away. */
export function WalkMap({ house, here, onClose }: { house: House | null; /** The room you are in, by name. */ here: string; onClose?: () => void }) {
  const layout = useApp((s) => s.layout), home = useApp((s) => s.home), pending = useApp((s) => s.pending), failed = useApp((s) => s.failed);
  const map = useMemo(() => walkMapOf(layout), [layout]);
  const [large, setBig] = useState(false), big = large || !!onClose;
  const you = useYou(house, map);

  const lamps = map.lamps.map((l) => ({ ...l, on: l.lights.some((id) => { const v = viewLight({ home, pending, failed }, id); return !!v?.shown.on && v.light.reachable; }) }));
  const lit = new Set(lamps.filter((l) => l.on).map((l) => l.roomId)), names = map.rooms.filter((r) => lit.has(r.id)).map((r) => r.name);
  const shape = map.tight, [x, y, w, h] = shape, unit = big ? w / 100 : w / 72;
  // Two rooms may have one name: the one you stand in is the one the engine says.
  const inRoom = map.rooms.find((r) => r.id === house?.walkSpot?.roomId && r.name === here) ?? map.rooms.find((r) => r.name === here), said = onClose ? 'Close the map' : big ? 'Make the map small' : 'Make the map bigger', Sign = big ? Minimize2 : Maximize2;
  return (
    <div className="walk-map-box" data-big={big}>
    <div className="walk-map glass" role="img" aria-label={`Map of your home. You are in ${here}. ${names.length ? `Lights are on in ${names.join(', ')}.` : 'No lights are on.'}`}>
      <svg viewBox={shape.join(' ')} style={{ aspectRatio: `${w} / ${h}` }} aria-hidden="true" data-lit={[...lit].join(' ')}>
        <clipPath id="walk-map-in"><rect x={x} y={y} width={w} height={h} /></clipPath>
        <g clipPath="url(#walk-map-in)">
          {map.rooms.map((r) => <path key={r.id} className="walk-map-room" data-lit={lit.has(r.id)} data-here={r === inRoom || undefined} d={r.path} />)}
          <path className="walk-map-walls" d={map.walls} strokeWidth={unit * 1.4} />
          {lamps.map((l) => <circle key={l.id} className="walk-map-lamp" data-on={l.on} cx={l.at[0]} cy={l.at[1]} r={unit * 1.9} strokeWidth={unit * 0.8} />)}
          <g ref={you} className="walk-map-you"><path d={youPath(unit)} strokeWidth={unit * 1.8} /></g>
        </g>
      </svg>
      <span className="walk-map-name" aria-hidden="true"><span>{here}</span><Sign size={14} strokeWidth={2.4} /></span>
    </div>
      <button type="button" className="walk-map-press" aria-label={said} title={said} aria-expanded={big} onClick={onClose ?? (() => setBig(!big))} />
    </div>
  );
}

/** The map in the top row of a phone (docs/WALK.md "On a phone"): the home's shape, the room you are in, you as an arrow, and the sign for bigger; the whole row opens the large one. */
export function WalkMini({ house, here, open, onOpen }: { house: House | null; here: string; open: boolean; onOpen: () => void }) {
  const layout = useApp((s) => s.layout), map = useMemo(() => walkMapOf(layout), [layout]), [, , w] = map.tight;
  const inRoom = map.rooms.find((r) => r.id === house?.walkSpot?.roomId && r.name === here) ?? map.rooms.find((r) => r.name === here);
  const you = useYou(house, map), u = w / 100, Sign = open ? Minimize2 : Maximize2;
  return (
    <>
      <svg className="walk-mini" viewBox={map.tight.join(' ')} aria-hidden="true">
        {map.rooms.map((r) => <path key={r.id} className="walk-map-room" data-here={r === inRoom || undefined} d={r.path} />)}
        <path className="walk-map-walls" d={map.walls} strokeWidth={w / 30} />
        <g ref={you} className="walk-mini-you"><path d={youPath(u * 2)} strokeWidth={u * 4} /></g>
      </svg>
      <Sign className="walk-mini-sign" size={16} strokeWidth={2.4} aria-hidden="true" />
      <button type="button" className="walk-mini-press" aria-label={open ? 'Close the map' : 'Open the map'} aria-expanded={open} onClick={onOpen} />
    </>
  );
}
