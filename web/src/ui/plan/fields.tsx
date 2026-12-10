import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { r6 } from '../../lib/layout-edit';
import { playSound } from '../../lib/sound';
import { cm, fmtDeg } from './viewport';

/** How a committed value is recorded: arrow-key steps in one focus share a key, so they undo together. */
export type CommitOpts = { coalesceKey?: string };

type Parsed = { ok: true; value: number } | { ok: false; error: string };

/** Whole centimetres (sign allowed when `min` is negative). */
export function parseCm(text: string, min: number, max: number): Parsed {
  const t = text.trim().replace(/\s*cm$/i, '');
  if (!t) return { ok: false, error: 'Enter a number of centimetres.' };
  if (!/^[-+−]?\d+$/.test(t)) return { ok: false, error: 'Use whole centimetres, like 347.' };
  const v = Number(t.replace('−', '-'));
  if (v < min || v > max) return { ok: false, error: `Use ${min} to ${max} cm.` };
  return { ok: true, value: v };
}

/** Degrees with at most one decimal. */
export function parseDeg(text: string): Parsed {
  const t = text.trim().replace(/\s*°$/, '').replace('−', '-');
  if (!t) return { ok: false, error: 'Enter an angle in degrees.' };
  if (!/^[-+]?\d+([.,]\d)?$/.test(t)) return { ok: false, error: 'Use degrees with at most one decimal, like 90 or 12.5.' };
  const v = Number(t.replace(',', '.'));
  if (Math.abs(v) > 360) return { ok: false, error: 'Use -360 to 360 degrees.' };
  return { ok: true, value: v };
}

type NumberFieldProps = {
  label: string;
  /** Current value in the field's own unit (cm or degrees). */
  shown: string;
  unit: string;
  parse: (text: string) => Parsed;
  /** Value one arrow-key step away from `base` (Shift: the big step). */
  step: (base: number, dir: 1 | -1, big: boolean) => number;
  onCommit: (value: number, opts: CommitOpts) => void;
  disabled?: boolean;
  help?: string;
};

/**
 * A number typed exactly: commits on Enter or blur; arrow keys step and commit at once; Escape
 * puts back what is stored. Input that can't be used shows why, inline, and is not applied.
 */
function NumberField({ label, shown, unit, parse, step, onCommit, disabled, help }: NumberFieldProps) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const focusToken = useRef(0);
  // Something else changed the value (a drag, undo): show it unless the owner is mid-typing.
  useEffect(() => { if (draft === null) setError(null); }, [shown, draft]);

  const commit = (text: string, opts: CommitOpts = {}) => {
    const p = parse(text);
    if (!p.ok) { setError(p.error); playSound('error'); return false; }
    setError(null);
    setDraft(null);
    if (text.trim() !== shown || opts.coalesceKey) onCommit(p.value, opts);
    return true;
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); if (draft !== null) commit(draft); return; }
    if (e.key === 'Escape') {
      if (draft !== null || error) { e.preventDefault(); e.stopPropagation(); setDraft(null); setError(null); }
      return;
    }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const typed = parse(draft ?? shown);
    const stored = parse(shown);
    const base = typed.ok ? typed.value : stored.ok ? stored.value : 0;
    const next = step(base, e.key === 'ArrowUp' ? 1 : -1, e.shiftKey);
    const text = String(next);
    const v = parse(text);
    if (!v.ok) { setError(v.error); playSound('error'); return; }
    setError(null);
    setDraft(null);
    onCommit(v.value, { coalesceKey: `field-${id}-${focusToken.current}` });
  };

  const errId = `${id}-err`;
  const helpId = `${id}-help`;
  return (
    <div className="pf" data-invalid={!!error}>
      <label className="pf-label" htmlFor={id}>{label}</label>
      <div className="pf-box">
        <input
          id={id} className="pf-input num" inputMode={unit === '°' ? 'decimal' : 'numeric'} autoComplete="off" spellCheck={false}
          value={draft ?? shown} disabled={disabled}
          aria-invalid={!!error} aria-describedby={[error ? errId : '', help ? helpId : ''].filter(Boolean).join(' ') || undefined}
          onFocus={(e) => { focusToken.current++; e.currentTarget.select(); }}
          onChange={(e) => { setDraft(e.target.value); setError(null); }}
          onBlur={() => { if (draft !== null) commit(draft); }}
          onKeyDown={onKey}
        />
        <span className="pf-unit" aria-hidden="true">{unit}</span>
      </div>
      {help && !error && <p className="pf-help" id={helpId}>{help}</p>}
      {error && <p className="pf-error" id={errId} role="alert">{error}</p>}
    </div>
  );
}

type CmProps = {
  label: string;
  /** Metres. */
  value: number;
  /** Allowed range in centimetres. */
  min: number;
  max: number;
  /** Gets metres. */
  onCommit: (metres: number, opts: CommitOpts) => void;
  disabled?: boolean;
  help?: string;
};

/** A length in whole centimetres; stores metres exactly (347 cm → 3.47). */
export function CmField({ label, value, min, max, onCommit, disabled, help }: CmProps) {
  return (
    <NumberField
      label={label} shown={String(cm(value))} unit="cm" disabled={disabled} help={help}
      parse={(t) => parseCm(t, min, max)}
      step={(b, dir, big) => Math.min(max, Math.max(min, b + dir * (big ? 10 : 1)))}
      onCommit={(v, o) => onCommit(r6(v / 100), o)}
    />
  );
}

/**
 * An angle in degrees, one decimal. Arrow keys step 1°, Shift 15°. With no range it wraps round
 * (-180..180); with `min`/`max` (a tilt, 0..90) it refuses values outside and the arrows stop at the ends.
 */
export function DegField({ label, value, onCommit, disabled, help, min, max }: {
  label: string; value: number; onCommit: (deg: number, opts: CommitOpts) => void; disabled?: boolean; help?: string; min?: number; max?: number;
}) {
  const ranged = min !== undefined && max !== undefined;
  return (
    <NumberField
      label={label} shown={fmtDeg(value)} unit="°" disabled={disabled} help={help}
      parse={(t) => {
        const p = parseDeg(t);
        if (p.ok && ranged && (p.value < min || p.value > max)) return { ok: false, error: `Use ${min} to ${max}°.` };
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

/** A whole number in a range (a chandelier's arms, a track's heads). Arrow keys step 1. */
export function IntField({ label, value, min, max, onCommit, disabled, help }: {
  label: string; value: number; min: number; max: number; onCommit: (v: number, opts: CommitOpts) => void; disabled?: boolean; help?: string;
}) {
  return (
    <NumberField
      label={label} shown={String(value)} unit="" disabled={disabled} help={help}
      parse={(text) => {
        const t = text.trim();
        if (!t) return { ok: false, error: 'Enter a number.' };
        if (!/^\d+$/.test(t)) return { ok: false, error: `Use a whole number, ${min} to ${max}.` };
        const v = Number(t);
        if (v < min || v > max) return { ok: false, error: `Use ${min} to ${max}.` };
        return { ok: true, value: v };
      }}
      step={(b, dir) => Math.min(max, Math.max(min, Math.round(b) + dir))}
      onCommit={onCommit}
    />
  );
}

/** A compass angle 0..360 (north on the plan), one decimal. Arrow keys step 1°, Shift 15°, and wrap round. */
export function NorthField({ label, value, onCommit, disabled, help }: { label: string; value: number; onCommit: (deg: number, opts: CommitOpts) => void; disabled?: boolean; help?: string }) {
  return (
    <NumberField
      label={label} shown={fmtDeg(value)} unit="°" disabled={disabled} help={help}
      parse={parseDeg}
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
