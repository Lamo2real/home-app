/** One room's lamps as one (docs/LOOK.md "Pages"): what they do now, one switch, one dimmer, and a line per lamp. */
import { Sun, SunDim } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import type { Light } from '../../../../shared/contract';
import { changeWords } from '../../lib/buttons';
import { fixtureKindForArchetype } from '../../lib/catalog';
import { describeLamp, useApp, useAppStore, viewLight, type LightView } from '../context';
import { Opal, useGlow } from './lamp';
import { LampSign } from './LampSign';
import { noteUndo } from '../undo-note';

export type RoomSum = { views: LightView[]; lit: LightView[]; avg: number; away: number };

export function useRoomSum(lightIds: readonly string[]): RoomSum {
  const views = useApp((s) => lightIds.map((id) => viewLight(s, id)).filter((v) => !!v));
  const lit = views.filter((v) => v.shown.on && v.light.reachable);
  return {
    views, lit,
    avg: lit.length ? Math.round(lit.reduce((a, v) => a + v.shown.brightness, 0) / lit.length) : 0,
    away: views.filter((v) => !v.light.reachable).length,
  };
}

/** "3 of 4 on, 55 % bright", or "All off"; and how many lamps don't answer. */
export function RoomWords({ sum }: { sum: RoomSum }) {
  return (
    <>
      {sum.lit.length ? `${sum.lit.length} of ${sum.views.length} on, ${sum.avg} % bright` : sum.views.length ? 'All off' : 'No lamps yet'}
      {sum.away > 0 && <span className="room-panel-bad">, {sum.away} not responding</span>}
    </>
  );
}

/** The whole room up and down at once. The cap follows the hand; the number is where it stands. `signs`: a small sun and a big one at its ends, less light and more. */
export function RoomDimmer({ roomId, name, sum, signs }: { roomId: string; name: string; sum: RoomSum; signs?: boolean }) {
  const store = useAppStore();
  const glow = useGlow();
  const [drag, setDrag] = useState<number | null>(null);
  const off = !sum.lit.length && drag === null;
  const level = Math.max(1, drag ?? sum.avg);
  return (
    <div className="room-dim">
      {signs && <SunDim className="room-dim-sign" size={20} aria-hidden="true" />}
      <input
        className="slider" type="range" min={1} max={100} value={level} aria-label={`${name} brightness`} data-off={off}
        style={{ ...glow({ xy: sum.lit[0]?.shown.xy, mirek: sum.lit[0]?.shown.mirek, brightness: level }), ['--v' as string]: ((level - 1) / 99) * 100 } as CSSProperties}
        onChange={(e) => { const b = Number(e.target.value); setDrag(b); store.setRoomBrightness(roomId, b); }}
        onPointerUp={() => setTimeout(() => setDrag(null), 900)}
        onBlur={() => setDrag(null)}
      />
      {signs && <Sun className="room-dim-sign" size={24} aria-hidden="true" />}
      <span className="value num" aria-hidden="true">{off ? 'Off' : `${level} %`}</span>
    </div>
  );
}

/** A lamp's own glass with the sign of its kind on it, the same as over the 3D home: what stands on the plan says which kind, or else Hue does. */
export function LampMark({ light, on, glow }: { light: Light; on: boolean; glow?: CSSProperties }) {
  const kind = useApp((s) => s.layout.fixtures.find((f) => f.hueLightId === light.id)?.kind ?? fixtureKindForArchetype(light.archetype));
  return <Opal className="sign" on={on} glow={glow}><LampSign kind={kind} /></Opal>;
}

/** One lamp in a list: its glass, its name, what it does, its own switch. The name opens its panel. */
export function LampRow({ v, label, index = 0 }: { v: LightView; label?: string; index?: number }) {
  const store = useAppStore();
  const glow = useGlow();
  const on = v.shown.on && v.light.reachable;
  const own = glow(v.shown);
  return (
    <div className="light-row" style={{ ['--i' as string]: Math.min(index, 8) }}>
      <button className="light-row-btn" onClick={() => store.select({ kind: 'light', id: v.light.id })}>
        <LampMark light={v.light} on={on} glow={own} />
        <span className="light-row-text">
          <span className="light-row-name">{v.light.name}</span>
          <span className="light-row-meta num" data-state={v.light.reachable ? v.state : 'failed'}>{describeLamp(v)}</span>
        </span>
      </button>
      <button className="switch" role="switch" aria-checked={v.shown.on} aria-label={label ?? v.light.name} style={own}
        data-waiting={v.state === 'pending' || undefined} disabled={!v.light.reachable} onClick={() => {
        store.toggleLight(v.light.id);
        noteUndo(changeWords(v.light.name, { on: !v.shown.on }));
      }} />
    </div>
  );
}
