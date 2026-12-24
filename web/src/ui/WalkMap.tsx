/**
 * The small map while you walk (docs/WALK.md "The small map"): the home from above, you as an arrow, and which rooms and
 * lamps are lit. The arrow moves by itself, with the picture; the rest is drawn again only when a lamp changes. It is small, in
 * the top row beside the room's name on a computer, so it lies over nothing; pressed, it is big, and small again.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { House } from '../engine';
import { walkMapOf } from '../lib/walk-map';
import { useApp, viewLight } from './context';

export function WalkMap({ house, here, row = null }: { /** Its place in the top row; none where that is full. */ row?: HTMLElement | null; house: House | null; /** The room you are in, by name. */ here: string }) {
  const layout = useApp((s) => s.layout), home = useApp((s) => s.home), pending = useApp((s) => s.pending), failed = useApp((s) => s.failed);
  const map = useMemo(() => walkMapOf(layout), [layout]);
  const [big, setBig] = useState(false);
  const you = useRef<SVGGElement>(null);
  useEffect(() => {
    const place = () => {
      const s = house?.walkSpot;
      if (s) you.current?.setAttribute('transform', `translate(${s.pos[0].toFixed(3)} ${s.pos[1].toFixed(3)}) rotate(${((-s.yaw * 180) / Math.PI).toFixed(1)})`);
    };
    place();
    const off = house?.on('anchors', place);
    return () => { off?.(); };
  }, [house, map, row]);

  const lamps = map.lamps.map((l) => { const v = viewLight({ home, pending, failed }, l.light); return { ...l, on: !!v?.shown.on && v.light.reachable }; });
  const lit = new Set(lamps.filter((l) => l.on).map((l) => l.roomId)), names = map.rooms.filter((r) => lit.has(r.id)).map((r) => r.name);
  const shape = big ? map.box : map.tight, [x, y, w, h] = shape, unit = big ? w / 100 : Math.max(w, h) / 58;
  const it = (
    <div className="walk-map-box" data-big={big}>
    <div className="walk-map glass" role="img" aria-label={`Map of your home. You are in ${here}. ${names.length ? `Lights are on in ${names.join(', ')}.` : 'No lights are on.'}`}>
      <svg viewBox={shape.join(' ')} style={big ? undefined : { aspectRatio: `${w} / ${h}` }} aria-hidden="true" data-lit={[...lit].join(' ')}>
        <clipPath id="walk-map-in"><rect x={x} y={y} width={w} height={h} /></clipPath>
        <g clipPath="url(#walk-map-in)">
          {map.rooms.map((r) => <path key={r.id} className="walk-map-room" data-lit={lit.has(r.id)} d={r.path} />)}
          <path className="walk-map-walls" d={map.walls} strokeWidth={unit * 1.5} />
          {lamps.map((l) => <circle key={l.id} className="walk-map-lamp" data-on={l.on} cx={l.at[0]} cy={l.at[1]} r={unit * 1.9} strokeWidth={unit * 0.8} />)}
          <g ref={you} className="walk-map-you"><path d={`M0 ${-5.4 * unit}L${3.9 * unit} ${4.2 * unit}L0 ${2 * unit}L${-3.9 * unit} ${4.2 * unit}Z`} strokeWidth={unit * 1.3} /></g>
        </g>
      </svg>
    </div>
      <button type="button" className="walk-map-press" aria-label={big ? 'Make the map small' : 'Make the map bigger'} title={big ? 'Make the map small' : 'Make the map bigger'} aria-expanded={big} onClick={() => setBig(!big)} />
    </div>
  );
  return row ? createPortal(it, row) : it;
}
