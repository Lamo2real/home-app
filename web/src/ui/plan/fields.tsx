import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { r6 } from '../../lib/layout-edit';
import { playSound } from '../../lib/sound';
import { cm, fmtDeg } from './viewport';

/** How a committed value is recorded: arrow-key steps in one focus share a key, so they undo together. */
export type CommitOpts = { coalesceKey?: string };

/** A value that can be used; `note` says, in plain words, how it was changed to fit (rounded, made smaller …). */
type Parsed = { ok: true; value: number; note?: string } | { ok: false; error: string };

/**
 * A length typed in any common way, as whole centimetres: "81", "81 cm", "81.5" (rounded to 82),
 * "0.81 m", "810 mm", "4,5 m". A value outside `min`..`max` is made to fit, with a note saying so.
 */
export function parseCm(text: string, min: number, max: number): Parsed {
  const t = text.trim().toLowerCase().replace(/\u2212/g, '-').replace(/\s+/g, '');
  if (!t) return { ok: false, error: 'Type a number of centimetres, like 81.' };
  const m = /^([-+]?\d*(?:[.,]\d+)?)(cm|mm|m)?$/.exec(t);
  if (!m || !m[1] || !/\d/.test(m[1])) return { ok: false, error: 'Type a number of centimetres, like 81.' };
  const raw = Number(m[1].replace(',', '.'));
  const unit = m[2] ?? 'cm';
  const exact = unit === 'm' ? raw * 100 : unit === 'mm' ? raw / 10 : raw;
  let v = Math.round(exact);
  let note: string | undefined;
  if (Math.abs(v - exact) > 1e-9) note = `Rounded to ${v} cm.`;
  else if (unit !== 'cm') note = `That is ${v} cm.`;
  if (v > max) { v = max; note = `Made it ${max} cm, the most it can be here.`; }
  else if (v < min) { v = min; note = `Made it ${min} cm, the least it can be here.`; }
  return { ok: true, value: v, note };
}

/** Degrees, rounded to one decimal. */
export function parseDeg(text: string): Parsed {
  const t = text.trim().replace(/\s*°$/, '').replace('\u2212', '-');
  if (!t) return { ok: false, error: 'Type an angle in degrees, like 90.' };
  if (!/^[-+]?\d*([.,]\d+)?$/.test(t) || !/\d/.test(t)) return { ok: false, error: 'Type an angle in degrees, like 90.' };
  const exact = Number(t.replace(',', '.'));
  const v = Math.round(exact * 10) / 10;
  const note = v !== exact ? `Rounded to ${v}°.` : undefined;
  if (Math.abs(v) > 360) return { ok: true, value: Math.sign(v) * 360, note: `Made it ${Math.sign(v) * 360}°.` };
  return { ok: true, value: v, note };
}

/** How long a commit that changes nothing waits before its note is shown. */
const SETTLE_MS = 120;

type NumberFieldProps = {
  label: string;
  /** Current value in the field's own unit (cm or degrees). */
  shown: string;
  unit: string;
  parse: (text: string) => Parsed;
  /** Value one step away from `base` (arrow keys, − and +; Shift: the big step). */
  step: (base: number, dir: 1 | -1, big: boolean) => number;
  onCommit: (value: number, opts: CommitOpts) => unknown;
  disabled?: boolean;
  help?: string;
  /** Negative values allowed: the phone gets a keyboard with a minus key. */
  signed?: boolean;
  /** − and + buttons beside the box (default on). */
  stepper?: boolean;
};

/**
 * A number typed exactly. Commits on Enter, on leaving the box, and when the box goes away. A value
 * that can't be used as typed is made to fit (rounded, or made the most or least it can be) and a
 * short note says what happened; the box always shows the stored value. − and + step one unit
 * (hold to repeat), arrow keys too. Escape puts back what is stored, then leaves the box.
 */
function NumberField({ label, shown, unit, parse, step, onCommit, disabled, help, signed, stepper = true }: NumberFieldProps) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const focusToken = useRef(0);
  /**
   * What the last commit asked for, to tell the owner when the plan had to change it to fit. It is read once the
   * stored value has moved away from `before`, not on the first render after the commit: a render with the old
   * value can come first (seen in WebKit), and judging that one said "Made it 347 cm" after 3.5 m was stored.
   * A commit that changes nothing (the same value, or one the plan refuses) is read after `SETTLE_MS`.
   */
  const asked = useRef<{ value: number; note?: string; before: string } | null>(null);
  const shownNow = useRef(shown);
  shownNow.current = shown;
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settle = () => {
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = null;
    const a = asked.current;
    if (!a) return;
    asked.current = null;
    const now = shownNow.current;
    const stored = Number(now);
    if (Number.isFinite(stored) && Math.abs(stored - a.value) > 1e-6) setNote(`Made it ${now}${unit ? ` ${unit}` : ''} so it fits.`);
    else if (a.note) setNote(a.note);
  };
  // Something else changed the value (a drag, undo): show it unless the owner is mid-typing.
  useEffect(() => { if (draft === null) setError(null); }, [shown, draft]);
  useEffect(() => { if (asked.current && shown !== asked.current.before) settle(); });
  useEffect(() => () => { if (settleTimer.current) clearTimeout(settleTimer.current); }, []);

  const commit = (text: string, opts: CommitOpts = {}) => {
    const p = parse(text);
    if (!p.ok) { setError(p.error); playSound('error'); return false; }
    setError(null);
    setDraft(null);
    asked.current = { value: p.value, note: p.note, before: shown };
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(settle, SETTLE_MS);
    // `false`: it was refused or moved, and that has been said.
    if ((String(p.value) !== shown || opts.coalesceKey) && onCommit(p.value, opts) === false) {
      clearTimeout(settleTimer.current);
      asked.current = null;
    }
    return true;
  };

  // A value typed and not yet committed is kept when the box goes away (another item was picked).
  const pending = useRef({ draft, commit, refused: !!error });
  pending.current = { draft, commit, refused: !!error };
  useEffect(() => () => {
    const { draft: d, commit: c, refused } = pending.current;
    if (d !== null && !refused) c(d); // one that was refused has been said
  }, []);

  const stepBy = (dir: 1 | -1, big: boolean) => {
    const typed = parse(draft ?? shown);
    const stored = parse(shown);
    const base = typed.ok ? typed.value : stored.ok ? stored.value : 0;
    const v = parse(String(step(base, dir, big)));
    if (!v.ok) { setError(v.error); playSound('error'); return; }
    setError(null);
    setNote(null);
    asked.current = null;
    setDraft(null);
    onCommit(v.value, { coalesceKey: `field-${id}-${focusToken.current}` });
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); if (draft !== null) commit(draft); return; }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (draft !== null || error) { setDraft(null); setError(null); }
      else e.currentTarget.blur();
      return;
    }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    stepBy(e.key === 'ArrowUp' ? 1 : -1, e.shiftKey);
  };

  // Hold − or + to keep stepping.
  const repeat = useRef<{ t: ReturnType<typeof setTimeout> | null }>({ t: null });
  const stopRepeat = () => { if (repeat.current.t) clearTimeout(repeat.current.t); repeat.current.t = null; };
  useEffect(() => stopRepeat, []);
  const press = (dir: 1 | -1) => (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault(); // keep the keyboard closed and the focus where it is
    focusToken.current++;
    stepBy(dir, false);
    stopRepeat();
    const tick = (ms: number) => { repeat.current.t = setTimeout(() => { stepBy(dir, false); tick(70); }, ms); };
    tick(420);
  };

  const errId = `${id}-err`;
  const helpId = `${id}-help`;
  const noteId = `${id}-note`;
  return (
    <div className="pf pf-num" data-invalid={!!error} data-stepper={stepper || undefined}>
      <label className="pf-label" htmlFor={id}>{label}</label>
      <div className="pf-row">
        {stepper && (
          <button type="button" className="pf-step" disabled={disabled} aria-label={`${label}: 1${unit ? ` ${unit}` : ''} less`}
            onPointerDown={press(-1)} onPointerUp={stopRepeat} onPointerLeave={stopRepeat} onPointerCancel={stopRepeat}
            onClick={(e) => { if (e.detail === 0) stepBy(-1, false); }}>−</button>
        )}
        <div className="pf-box">
          <input
            ref={inputRef}
            id={id} className="pf-input num" inputMode={signed ? 'text' : 'decimal'} enterKeyHint="done" autoComplete="off" spellCheck={false}
            value={draft ?? shown} disabled={disabled}
            aria-invalid={!!error} aria-describedby={[error ? errId : '', note && !error ? noteId : '', help ? helpId : ''].filter(Boolean).join(' ') || undefined}
            onFocus={(e) => { focusToken.current++; e.currentTarget.select(); }}
            onChange={(e) => { asked.current = null; setDraft(e.target.value); setError(null); setNote(null); }}
            onBlur={() => { if (draft !== null) commit(draft); }}
            onKeyDown={onKey}
          />
          <span className="pf-unit" aria-hidden="true">{unit}</span>
        </div>
        {stepper && (
          <button type="button" className="pf-step" disabled={disabled} aria-label={`${label}: 1${unit ? ` ${unit}` : ''} more`}
            onPointerDown={press(1)} onPointerUp={stopRepeat} onPointerLeave={stopRepeat} onPointerCancel={stopRepeat}
            onClick={(e) => { if (e.detail === 0) stepBy(1, false); }}>+</button>
        )}
      </div>
      {help && !error && <p className="pf-help" id={helpId}>{help}</p>}
      {note && !error && <p className="pf-note" id={noteId} role="status">{note}</p>}
      {error && <p className="pf-error" id={errId} role="alert">{error}</p>}
    </div>
  );
}

type CmProps = {
  label: string;
  /** Metres. */
  value: number;
  /** Allowed range in centimetres; a value outside is made to fit. */
  min: number;
  max: number;
  /** Gets metres. */
  onCommit: (metres: number, opts: CommitOpts) => unknown;
  disabled?: boolean;
  help?: string;
  stepper?: boolean;
};

/** A length in whole centimetres; stores metres exactly (347 cm → 3.47). */
export function CmField({ label, value, min, max, onCommit, disabled, help, stepper }: CmProps) {
  return (
    <NumberField
      label={label} shown={String(cm(value))} unit="cm" disabled={disabled} help={help} signed={min < 0} stepper={stepper}
      parse={(t) => parseCm(t, min, max)}
      step={(b, dir, big) => Math.min(max, Math.max(min, b + dir * (big ? 10 : 1)))}
      onCommit={(v, o) => onCommit(r6(v / 100), o)}
    />
  );
}

/**
 * An angle in degrees, one decimal. Steps 1°, Shift 15°. With no range it wraps round (-180..180);
 * with `min`/`max` (a tilt, 0..90) a value outside is made the nearest end, and the steps stop there.
 */
export function DegField({ label, value, onCommit, disabled, help, min, max }: {
  label: string; value: number; onCommit: (deg: number, opts: CommitOpts) => unknown; disabled?: boolean; help?: string; min?: number; max?: number;
}) {
  const ranged = min !== undefined && max !== undefined;
  return (
    <NumberField
      label={label} shown={fmtDeg(value)} unit="°" disabled={disabled} help={help} signed={!ranged || min < 0}
      parse={(t) => {
        const p = parseDeg(t);
        if (p.ok && ranged && p.value > max) return { ok: true, value: max, note: `Made it ${max}°, the most it can be.` };
        if (p.ok && ranged && p.value < min) return { ok: true, value: min, note: `Made it ${min}°, the least it can be.` };
        return p;
      }}
      step={(b, dir, big) => {
        const next = Math.round((b + dir * (big ? 15 : 1)) * 10) / 10;
        if (ranged) return Math.min(max, Math.max(min, next));
        return next > 180 ? next - 360 : next <= -180 ? next + 360 : next;
      }}
      onCommit={onCommit}
    />
  );
}

/** A whole number in a range (a chandelier's arms, a track's heads). Steps 1; a value outside is made the nearest end. */
export function IntField({ label, value, min, max, onCommit, disabled, help, unit = '' }: {
  label: string; value: number; min: number; max: number; onCommit: (v: number, opts: CommitOpts) => void; disabled?: boolean; help?: string; unit?: string;
}) {
  return (
    <NumberField
      label={label} shown={String(value)} unit={unit} disabled={disabled} help={help}
      parse={(text) => {
        const t = text.trim().replace(',', '.');
        if (!t || !/^\d*(\.\d+)?$/.test(t) || !/\d/.test(t)) return { ok: false, error: `Type a whole number, like ${min}.` };
        const exact = Number(t);
        const v = Math.round(exact);
        if (v > max) return { ok: true, value: max, note: `Made it ${max}, the most it can be.` };
        if (v < min) return { ok: true, value: min, note: `Made it ${min}, the least it can be.` };
        return { ok: true, value: v, note: v !== exact ? `Rounded to ${v}.` : undefined };
      }}
      step={(b, dir) => Math.min(max, Math.max(min, Math.round(b) + dir))}
      onCommit={onCommit}
    />
  );
}

/** A compass angle 0..360 (north on the plan), one decimal. Steps 1°, Shift 15°, and wrap round. */
export function NorthField({ label, value, onCommit, disabled, help }: { label: string; value: number; onCommit: (deg: number, opts: CommitOpts) => unknown; disabled?: boolean; help?: string }) {
  return (
    <NumberField
      label={label} shown={fmtDeg(value)} unit="°" disabled={disabled} help={help}
      parse={(t) => { const p = parseDeg(t); return p.ok ? { ...p, value: ((p.value % 360) + 360) % 360 } : p; }}
      step={(b, dir, big) => {
        const next = Math.round((b + dir * (big ? 15 : 1)) * 10) / 10;
        return ((next % 360) + 360) % 360;
      }}
      onCommit={onCommit}
    />
  );
}

/** Free text (a name), committed on Enter or blur; empty is refused. */
export function TextField({ label, value, onCommit, maxLength = 80, emptyError = 'Give it a name.' }: { label: string; value: string; onCommit: (v: string) => void; maxLength?: number; emptyError?: string }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = draft.trim();
    if (!v) { setError(emptyError); playSound('error'); return; }
    setError(null);
    setDraft(null);
    if (v !== value) onCommit(v);
  };
  return (
    <div className="pf pf-wide" data-invalid={!!error}>
      <label className="pf-label" htmlFor={id}>{label}</label>
      <input
        id={id} className="pf-input pf-text" value={draft ?? value} maxLength={maxLength} autoComplete="off"
        aria-invalid={!!error} aria-describedby={error ? `${id}-err` : undefined}
        onChange={(e) => { setDraft(e.target.value); setError(null); }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); commit(); }
          if (e.key === 'Escape' && (draft !== null || error)) { e.preventDefault(); e.stopPropagation(); setDraft(null); setError(null); }
        }}
      />
      {error && <p className="pf-error" id={`${id}-err`} role="alert">{error}</p>}
    </div>
  );
}

/** A labelled select. */
export function SelectField<T extends string>({ label, value, options, onChange, disabled, help }: {
  label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; disabled?: boolean; help?: string;
}) {
  const id = useId();
  return (
    <div className="pf pf-wide">
      <label className="pf-label" htmlFor={id}>{label}</label>
      <select id={id} className="select pf-select" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as T)}
        aria-describedby={help ? `${id}-help` : undefined}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {help && <p className="pf-help" id={`${id}-help`}>{help}</p>}
    </div>
  );
}
