/** One room's lamps as one (docs/LOOK.md "Pages"): what they do now, one switch, one dimmer, and a line per lamp. */
import { Sun, SunDim } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import type { Fixture, Light } from '../../../../shared/contract';
import { bulbsOf, lampOf, manyWords } from '../../lib/bulbs';
import { changeWords } from '../../lib/buttons';
import { fixtureKindForArchetype } from '../../lib/catalog';
import { describeLamp, useApp, useAppStore, viewLight, type LightView } from '../context';
import { Opal, useGlow } from './lamp';
import { LampSign } from './LampSign';
import { noteUndo } from '../undo-note';

/** `views`: every Hue light. `rows`: one for each lamp, whose bulbs share it (docs/HUE.md "One lamp, several bulbs"); `rowsLit`: how many of those are on. */
export type RoomSum = { views: LightView[]; lit: LightView[]; avg: number; away: number; rows: LightView[]; rowsLit: number };

/** One line for each lamp: the lights that sit in the same lamp on the plan are one, under the first of them here and, joined by the owner, the lamp's own name. */
export function lampRows(views: readonly LightView[], fixtures: readonly Fixture[]): { rows: LightView[]; rowsLit: number } {
  const lamps = new Map<string, { row: LightView; face: number; on: boolean }>();
  // A lamp is shown by a light of it that is on and answers, else one that answers, else its first.
  const rank = (v: LightView) => (!v.light.reachable ? 0 : v.shown.on ? 2 : 1);
  for (const v of views) {
    const key = lampOf(fixtures, v.light.id)?.id ?? v.light.id, was = lamps.get(key), on = v.shown.on && v.light.reachable;
    if (was) {
      was.on ||= on;
      if (rank(v) > was.face) { was.face = rank(v); was.row = { ...v, light: { ...v.light, id: was.row.light.id, name: was.row.light.name } }; }
    } else lamps.set(key, { row: v.name === v.light.name ? v : { ...v, light: { ...v.light, name: v.name } }, face: rank(v), on });
  }
  const all = [...lamps.values()];
  return { rows: all.map((l) => l.row), rowsLit: all.filter((l) => l.on).length };
}

export function useRoomSum(lightIds: readonly string[]): RoomSum {
  const views = useApp((s) => lightIds.map((id) => viewLight(s, id)).filter((v) => !!v));
  const fixtures = useApp((s) => s.layout.fixtures);
  const lit = views.filter((v) => v.shown.on && v.light.reachable);
  return {
    views, lit, ...lampRows(views, fixtures),
    avg: lit.length ? Math.round(lit.reduce((a, v) => a + v.shown.brightness, 0) / lit.length) : 0,
    away: views.filter((v) => !v.light.reachable).length,
  };
}

/** "3 of 4 on, 55 % bright", or "All off"; and how many lamps don't answer. */
export function RoomWords({ sum }: { sum: RoomSum }) {
  return (
    <>
      {sum.lit.length ? `${sum.rowsLit} of ${sum.rows.length} on, ${sum.avg} % bright` : sum.views.length ? 'All off' : 'No lamps yet'}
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
  const kind = useApp((s) => lampOf(s.layout.fixtures, light.id)?.kind ?? fixtureKindForArchetype(light.archetype));
  return <Opal className="sign" on={on} glow={glow}><LampSign kind={kind} /></Opal>;
}

/** One lamp in a list: its glass, its name, what it does, its own switch, for all its bulbs. The name opens its panel. */
export function LampRow({ v, label, index = 0 }: { v: LightView; label?: string; index?: number }) {
  const store = useAppStore();
  const glow = useGlow();
  const lamp = useApp((s) => lampOf(s.layout.fixtures, v.light.id));
  const bulbs = useApp((s) => (lamp?.bulbs ? bulbsOf(lamp).map((id) => viewLight(s, id)).filter((b) => !!b) : []));
  const many = bulbs.length > 1;
  // What the lamp does is read from a bulb that is on; one that does not answer says so only when none does.
  const face = many ? bulbs.find((b) => b.shown.on && b.light.reachable) ?? bulbs.find((b) => b.light.reachable) ?? v : v;
  const on = face.shown.on && face.light.reachable;
  const own = glow(face.shown);
  return (
    <div className="light-row" style={{ ['--i' as string]: Math.min(index, 8) }}>
      <button className="light-row-btn" onClick={() => store.select({ kind: 'light', id: v.light.id })}>
        <LampMark light={v.light} on={on} glow={own} />
        <span className="light-row-text">
          <span className="light-row-name">{v.light.name}</span>
          <span className="light-row-meta num" data-state={face.light.reachable ? face.state : 'failed'}>{describeLamp(face)}{many && <>, <span className="many-lamps">{manyWords(lamp, bulbs.length)}</span></>}</span>
        </span>
      </button>
      <button className="switch" role="switch" aria-checked={face.shown.on} aria-label={label ?? v.light.name} style={own}
        data-waiting={face.state === 'pending' || undefined} disabled={!face.light.reachable} onClick={() => {
        if (many) store.toggleLamp(v.light.id);
        else store.toggleLight(v.light.id);
        noteUndo(changeWords(v.light.name, { on: !face.shown.on }));
      }} />
    </div>
  );
}
