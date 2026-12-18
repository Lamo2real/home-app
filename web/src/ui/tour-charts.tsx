/**
 * The tour card's charts, G1–G4 on drawing UI-TOUR-001 (docs/TOUR.md "Which card a room gets", "The whole-home
 * card"): one bar per lamp, the warmth half ring, today's sun on the windows as a band, the rooms' lamps ring, and the
 * room's outline with its doors and windows. Plain SVG sized in CSS px. They draw in once (docs/TOUR.md "Motion"): lines by
 * `stroke-dashoffset` (`pathLength` 1), bars by `clip-path`, 700 ms; with Reduce motion they are simply there (CSS).
 * Every value comes from lib/tour.ts; nothing here is made up.
 */
import type { CardChart, HomeCard } from '../lib/tour';

type Size = { w: number; h: number };

export function TourChart({ chart, accent, w, h }: { chart: CardChart; accent: string } & Size) {
  switch (chart.kind) {
    case 'bars': return <Bars bars={chart.bars} w={w} h={h} />;
    case 'gauge': return <Gauge t={chart.t} min={chart.min} max={chart.max} w={w} h={h} />;
    case 'sun': return <SunBand chart={chart} accent={accent} w={w} h={h} />;
    case 'outline': return <Outline points={chart.points} width={chart.width} depth={chart.depth} openings={chart.openings} lamps={chart.lamps} accent={accent} w={w} h={h} />;
  }
}

/** A lamp's short name for under its bar: its first word in caps when it fits in `chars`, else its first letter. */
export function barLabel(name: string, chars: number): string {
  const word = (name.trim().split(/[\s-]+/)[0] ?? '').toUpperCase();
  if (!word) return '';
  // A whole word or its first letter: never a word cut short ("CEIL").
  return word.length <= Math.floor(chars) ? word : word.charAt(0);
}

/**
 * G1: one thin bar per lamp with air between them, its height its brightness, filled in its own colour (an off lamp
 * is an empty outline as tall as a full bar), over a faint 100 % guide and 50 % ticks, each named under its bar in small caps.
 */
function Bars({ bars, w, h }: { bars: Extract<CardChart, { kind: 'bars' }>['bars'] } & Size) {
  const n = Math.max(1, bars.length);
  const slot = w / n;
  const bw = Math.max(4, Math.min(16, slot * 0.38));
  const labelH = h >= 80 ? 18 : 13;
  const top = h >= 80 ? 12 : 4;
  const base = h - labelH;
  const full = base - top;
  const y = (pct: number) => base - (pct / 100) * full;
  // About 7 px a letter at 10.5 px caps with their spacing.
  const chars = (slot - 6) / 7;
  return (
    <svg className="tc tc-bars" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <line className="tc-guide" x1={0} x2={w} y1={y(100) + 0.5} y2={y(100) + 0.5} />
      <line className="tc-guide" x1={0} x2={6} y1={y(50) + 0.5} y2={y(50) + 0.5} />
      <line className="tc-guide" x1={w - 6} x2={w} y1={y(50) + 0.5} y2={y(50) + 0.5} />
      {h >= 80 && <>
        <text className="tc-label" x={w} y={y(100) - 4} textAnchor="end">100 %</text>
        <text className="tc-label" x={10} y={y(50) + 3.5}>50</text>
      </>}
      <line className="tc-axis" x1={0} x2={w} y1={base + 0.5} y2={base + 0.5} />
      {/* A faint track per lamp, full height: equal bars still read as each lamp's own. */}
      {bars.map((b, i) => (
        <rect key={`t${b.id}`} className="tc-track-bar" x={i * slot + (slot - bw) / 2} y={y(100)} width={bw} height={full} rx={1} />
      ))}
      <g className="tc-grow">
        {bars.map((b, i) => {
          const x = i * slot + (slot - bw) / 2;
          if (!b.on) return <rect key={b.id} className="tc-off" x={x + 0.5} y={y(100) + 0.5} width={bw - 1} height={full - 1} rx={1} />;
          const bh = Math.max(3, (b.brightness / 100) * full);
          return <rect key={b.id} x={x} y={base - bh} width={bw} height={bh} rx={1} fill={b.color} />;
        })}
      </g>
      {bars.map((b, i) => (
        <text key={b.id} className="tc-bar-label" x={i * slot + slot / 2} y={h - 2} textAnchor="middle">{barLabel(b.name, chars)}</text>
      ))}
    </svg>
  );
}

/** A point on a circle, angle in radians from the +x axis, y down. */
const polar = (cx: number, cy: number, r: number, a: number) => [cx + r * Math.cos(a), cy - r * Math.sin(a)] as const;

/**
 * G2: a half ring from 2000 K (left, warm amber) to 6500 K (right, cool white): a dim track all the way, a bright arc
 * from 2000 K up to the value, and a dot at the value, so the number has the gauge's weight.
 */
function Gauge({ t, min, max, w, h }: { t: number; min: number; max: number } & Size) {
  const label = h >= 80 ? 14 : 0;
  const r = Math.min(w / 2 - 22, h - label - 8);
  const cx = w / 2, cy = h - label - 2;
  const [ax, ay] = polar(cx, cy, r, Math.PI);
  const [bx, by] = polar(cx, cy, r, 0);
  const a = Math.PI * (1 - t);
  const [m1x, m1y] = polar(cx, cy, r - 9, a);
  const [m2x, m2y] = polar(cx, cy, r + 5, a);
  const [dx, dy] = polar(cx, cy, r, a);
  return (
    <svg className="tc tc-gauge" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <defs>
        <linearGradient id="tc-warm" x1={cx - r} x2={cx + r} y1={0} y2={0} gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#f2a54a" />
          <stop offset="0.45" stopColor="#ffd7a0" />
          <stop offset="1" stopColor="#eef3fb" />
        </linearGradient>
      </defs>
      <path className="tc-track" d={`M${ax},${ay} A${r},${r} 0 0 1 ${bx},${by}`} />
      {t > 0.004 && <path className="tc-draw tc-arc" d={`M${ax},${ay} A${r},${r} 0 0 1 ${dx.toFixed(2)},${dy.toFixed(2)}`} pathLength={1} stroke="url(#tc-warm)" />}
      <g className="tc-late">
        <line className="tc-mark" x1={m1x} y1={m1y} x2={m2x} y2={m2y} />
        <circle className="tc-dot" cx={dx} cy={dy} r={3.5} />
      </g>
      {label > 0 && <>
        <text className="tc-label" x={ax} y={h - 1} textAnchor="middle">{min}</text>
        <text className="tc-label" x={bx} y={h - 1} textAnchor="middle">{max}</text>
      </>}
    </svg>
  );
}

/**
 * G3: today, midnight to midnight, as one band: the hours the sun is up in a faint wash of the room's colour, the hours
 * it is on the room's windows in full colour (the card's big number), a mark at now, and the hours 6, 12 and 18 under it.
 */
function SunBand({ chart, accent, w, h }: { chart: Extract<CardChart, { kind: 'sun' }>; accent: string } & Size) {
  const labels = h >= 80 ? 16 : 13;
  const marks = 14;
  const bandH = Math.max(16, Math.min(h >= 80 ? 52 : 30, h - labels - marks - 6));
  // The hour labels sit 6 px under the band's ticks, and the whole chart (times, band, hours) is centred in the box.
  const tall = marks + 2 + bandH + 4 + 6 + 8;
  const y0 = Math.max(0, Math.floor((h - tall) / 2)) + marks + 2;
  const hourY = Math.min(h - 1, y0 + bandH + 4 + 6 + 8);
  const x = (t: number) => Math.max(0, Math.min(1, t)) * w;
  const run = ([a, b]: [number, number], cls: string) => (
    <rect key={`${cls}${a}`} className={cls} x={x(a)} y={y0} width={Math.max(1, x(b) - x(a))} height={bandH} />
  );
  const now = x(chart.nowT);
  // Sunrise and sunset, marked over the band with their times; kept inside the chart's edges.
  const events = ([[chart.sunrise, chart.sunriseText, 'start'], [chart.sunset, chart.sunsetText, 'end']] as const)
    .filter((e): e is readonly [number, string, 'start' | 'end'] => e[0] !== null && !!e[1]);
  return (
    <svg className="tc tc-sun" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" style={{ ['--tc' as string]: accent }}>
      <rect className="tc-band" x={0.5} y={y0 + 0.5} width={w - 1} height={bandH - 1} rx={1} />
      <g className="tc-wipe">
        {chart.day.up.map((r) => run(r, 'tc-up'))}
        {chart.day.windows.map((r) => run(r, 'tc-lit'))}
      </g>
      {[0.25, 0.5, 0.75].map((t) => (
        <g key={t}>
          <line className="tc-guide" x1={x(t)} x2={x(t)} y1={y0 + bandH} y2={y0 + bandH + 4} />
          <text className="tc-label" x={x(t)} y={hourY} textAnchor="middle">{t * 24}</text>
        </g>
      ))}
      <g className="tc-late">
        {events.map(([t, text, side]) => (
          <g key={side}>
            <line className="tc-sun-tick" x1={x(t)} x2={x(t)} y1={y0 - 3} y2={y0 + bandH} />
            <text className="tc-label tc-sun-time" x={side === 'start' ? Math.max(0, x(t) - 2) : Math.min(w, x(t) + 2)} y={y0 - 5}
              textAnchor={side === 'start' ? (x(t) < 40 ? 'start' : 'end') : (x(t) > w - 40 ? 'end' : 'start')}>{text}</text>
          </g>
        ))}
        <line className="tc-now-line" x1={now} x2={now} y1={y0 - 2} y2={y0 + bandH + 2} />
        <circle className="tc-now" cx={now} cy={y0 + bandH / 2} r={3} />
      </g>
    </svg>
  );
}

/**
 * The room's outline in its accent, as big as the chart box allows (its shape kept), its windows marked in white and
 * its doors in grey; on the Lamps card a dot where each lamp stands. The key sits 16 px beside it when that leaves the
 * outline as big or bigger, else under it; the two are centred together in the box.
 */
function Outline({ points, width, depth, openings, lamps, accent, w, h }: {
  points: [number, number][]; width: number; depth: number; openings: Extract<CardChart, { kind: 'outline' }>['openings'];
  lamps?: [number, number][]; accent: string;
} & Size) {
  const has = (kind: 'door' | 'window') => openings.some((o) => o.kind === kind);
  const keys = [has('window') && 'Window', has('door') && 'Door', lamps?.length && 'Lamp'].filter((k): k is string => !!k);
  const W = Math.max(width, 0.01), D = Math.max(depth, 0.01);
  const pad = 2;
  // The key beside the outline: 16 px from it, about 52 px for its widest word ("Window").
  const gapKey = 16, keyW = 52;
  const side = keys.length ? gapKey + keyW : 0;
  const below = keys.length ? 18 : 0;
  const kBelow = Math.min((w - 2 * pad) / W, (h - below - 2 * pad) / D);
  const kSide = keys.length ? Math.min((w - side - 2 * pad) / W, (h - 2 * pad) / D) : 0;
  const besides = kSide >= kBelow;
  const k = Math.max(1, besides ? kSide : kBelow);
  // The outline and its key as one group, centred in the box: no empty middle, no key off at the far edge.
  const ox = besides ? (w - (W * k + side)) / 2 : (w - W * k) / 2;
  const oy = besides ? (h - D * k) / 2 : pad + (h - below - 2 * pad - D * k) / 2;
  const at = ([px, pz]: [number, number]) => [(ox + px * k).toFixed(1), (oy + pz * k).toFixed(1)] as const;
  const d = `M${points.map((p) => at(p).join(',')).join(' L')} Z`;
  // The key: stacked just right of the outline, or in a row centred under it.
  const rowW = keys.length * 64;
  const keyAt = (i: number) => (besides
    ? { x: ox + W * k + gapKey, y: h / 2 - (keys.length - 1) * 9 + i * 18 + 3 }
    : { x: Math.max(0, (w - rowW) / 2) + i * 64, y: h - 3 });
  const keyClass = (key: string) => (key === 'Window' ? 'tc-window' : key === 'Door' ? 'tc-door' : '');
  return (
    <svg className="tc tc-outline" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" style={{ ['--tc' as string]: accent }}>
      <path className="tc-room-fill" d={d} />
      <path className="tc-draw tc-line" d={d} pathLength={1} />
      <g className="tc-late">
        {openings.map((o, i) => {
          const [x1, y1] = at(o.a), [x2, y2] = at(o.b);
          return <line key={i} className={o.kind === 'window' ? 'tc-window' : 'tc-door'} x1={x1} y1={y1} x2={x2} y2={y2} />;
        })}
        {(lamps ?? []).map((p, i) => { const [cx, cy] = at(p); return <circle key={`l${i}`} className="tc-lamp" cx={cx} cy={cy} r={4} />; })}
        {keys.map((key, i) => {
          const { x, y } = keyAt(i);
          return (
            <g key={key}>
              {key === 'Lamp' ? <circle className="tc-lamp" cx={x + 5} cy={y - 3} r={3.5} /> : <line className={keyClass(key)} x1={x} x2={x + 10} y1={y - 3} y2={y - 3} />}
              <text className="tc-label" x={x + 14} y={y}>{key}</text>
            </g>
          );
        })}
      </g>
    </svg>
  );
}

/** The ring's stroke, px (`--ring-w` in app.css): one strong chart, as on the card's other charts. */
const RING_W = 7;

/**
 * G4: one ring split into one arc per room, its length that room's lamps, as big as the chart box; the part that is
 * on is drawn in the room's accent, the rest in that accent at 25 %. Lights in no room on the plan are grey.
 */
export function HomeRing({ ring, w, h }: { ring: HomeCard['ring'] } & Size) {
  const total = ring.reduce((s, r) => s + r.total, 0);
  const r = Math.max(4, Math.min(w, h) / 2 - RING_W / 2 - 1);
  const cx = w / 2, cy = h / 2;
  // A gap of about 4 px between rooms.
  const gap = ring.length > 1 ? Math.min(0.2, (4 + RING_W) / r) : 0;
  let a = Math.PI / 2;
  const arcs: { d: string; on: string | null; key: string; grey: boolean }[] = [];
  const arc = (from: number, to: number) => {
    const [x1, y1] = polar(cx, cy, r, from);
    const [x2, y2] = polar(cx, cy, r, to);
    const large = from - to > Math.PI ? 1 : 0;
    return `M${x1.toFixed(2)},${y1.toFixed(2)} A${r},${r} 0 ${large} 1 ${x2.toFixed(2)},${y2.toFixed(2)}`;
  };
  if (total > 0) {
    for (const part of ring) {
      const span = (part.total / total) * Math.PI * 2;
      const from = a - gap / 2, to = a - span + gap / 2;
      const onTo = from - Math.max(0, from - to) * (part.on / Math.max(1, part.total));
      arcs.push({ d: arc(from, to), on: part.on > 0 ? arc(from, onTo) : null, key: part.roomId ?? 'rest', grey: !part.accent });
      a -= span;
    }
  }
  return (
    <svg className="tc tc-ring" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" style={{ ['--ring-w' as string]: `${RING_W}px` }}>
      {total === 0 && <circle className="tc-track-thin" cx={cx} cy={cy} r={r} />}
      {arcs.map((p, i) => (
        <g key={p.key} style={{ ['--tc' as string]: p.grey ? 'var(--text-3)' : ring[i]!.accent! }}>
          <path className="tc-track-thin tc-tint" d={p.d} />
          {p.on && <path className="tc-draw tc-on" d={p.on} pathLength={1} />}
        </g>
      ))}
    </svg>
  );
}
