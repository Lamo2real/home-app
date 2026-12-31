/**
 * The light mode editor (docs/MODES.md "The editor"): name, which rooms and lamps take part, and for each
 * on or off, brightness and warmth. All the logic is in lib/modes.ts; this only draws the draft.
 */
import { useApp } from './context';
import { bulbsOf, lampName, lampOf } from '../lib/bulbs';
import { ChevronDown, Copy, Lightbulb, Play, Snowflake, Trash2, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { HomeState, Light } from '../../../shared/contract';
import { MODE_LIMITS } from '../../../shared/contract';
import { KELVIN_MAX, KELVIN_MIN, kelvinToRgb, rgbToHex } from '../lib/color';
import { cardStep } from '../lib/home-history';
import {
  captureDraft, cleanTarget, draftHasTargets, sceneFromDraft, type DraftTarget, type ModeDraft, type RoomDraft, type RoomUse,
} from '../lib/modes';
import { Candle } from './Inspector';
import { warmthWord } from './look/words';
import { useGlow } from './parts/lamp';
import { IntField } from './plan/fields';
import { ConfirmDialog, dialogKey, dialogOpener, nextFocus } from './settings/ConfirmDialog';

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Warm on the left, cool on the right: the real colours from 2000 K to 6500 K. */
const WARMTH_TRACK = `linear-gradient(90deg, ${[0, 1, 2, 3, 4, 5, 6].map((i) => rgbToHex(kelvinToRgb(KELVIN_MIN + ((KELVIN_MAX - KELVIN_MIN) * i) / 6))).join(', ')})`;

export type ModeEditorProps = {
  home: HomeState;
  initial: ModeDraft;
  /** True when editing a saved mode: shows Duplicate and Delete. */
  saved: boolean;
  /**
   * A ready-made scene (docs/MODES.md "Ready-made"): its name stays, every lamp keeps a setting (no "Leave alone": the
   * one it came with would show through), and it can't be copied or deleted here.
   */
  ready?: boolean;
  busy: boolean;
  /** A save that did not work, in plain words. */
  error?: string | null;
  onSave: (d: ModeDraft) => void;
  onTry: (d: ModeDraft) => void;
  onDuplicate: (d: ModeDraft) => void;
  onDelete: (d: ModeDraft) => void;
  onClose: () => void;
};

export function ModeEditor({ home, initial, saved, ready = false, busy, error, onSave, onTry, onDuplicate, onDelete, onClose }: ModeEditorProps) {
  const [d, setD] = useState<ModeDraft>(initial);
  const titleId = useId();
  const nameId = useId();
  const box = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  /** Something was changed and not saved: leaving asks first, and a press beside the card does nothing. */
  const changed = JSON.stringify(d) !== JSON.stringify(initial);
  const [leaving, setLeaving] = useState(false);
  /** Says whether the card stays: it asks first, or is busy saving. */
  const leave = () => {
    if (!busy && !changed) { onClose(); return false; }
    if (!busy) setLeaving(true);
    return true;
  };
  const close = useRef(leave);
  close.current = leave;

  useEffect(() => {
    const opener = dialogOpener();
    (ready ? box.current?.querySelector<HTMLElement>('[aria-label="Close"]') : nameRef.current)?.focus();
    return () => { if (opener && document.contains(opener)) opener.focus(); };
  }, []);

  // The browser's Back is one more way to leave (lib/home-history.ts). Over a question it takes the safe way out of that.
  useEffect(() => cardStep(() => {
    const safe = document.querySelector<HTMLButtonElement>('[role="alertdialog"] .confirm-safe');
    if (!safe) return close.current();
    safe.click();
    return true;
  }), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="alertdialog"]')) return; // a question over the card handles its own keys
      const what = dialogKey(e.key);
      if (what === 'cancel') { e.preventDefault(); close.current(); return; }
      if (what !== 'trap' || !box.current) return;
      const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const next = nextFocus(items.length, items.indexOf(document.activeElement as HTMLElement), e.shiftKey);
      if (next < 0) return;
      e.preventDefault();
      items[next]!.focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);

  const named = d.name.trim().length > 0;
  const hasTargets = draftHasTargets(d);
  const problem = !named ? 'Give your scene a name first.' : !hasTargets ? 'Pick at least one room or lamp.' : null;
  const lights = new Map(home.lights.map((l) => [l.id, l]));

  return createPortal(
    <div className="confirm-backdrop mode-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !changed) leave(); }}>
      <div ref={box} className="mode-editor" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="mode-head">
          <h2 className="confirm-title" id={titleId}>{saved ? 'Change this scene' : 'New scene'}</h2>
          <button type="button" className="btn ghost icon-btn" aria-label="Close" onClick={leave}><X size={20} /></button>
        </header>

        <div className="mode-body">
          <div className="pf">
            <label className="pf-label" htmlFor={nameId}>Name</label>
            <input
              ref={nameRef} id={nameId} className="input mode-name" value={d.name} maxLength={MODE_LIMITS.nameMax}
              placeholder="Cinema, reading, deep work…" autoComplete="off" readOnly={ready}
              onChange={(e) => setD((x) => ({ ...x, name: e.target.value }))}
            />
          </div>

          <button type="button" className="btn mode-capture" disabled={!home.lights.length}
            onClick={() => setD((x) => captureDraft(home, x))}>
            <Lightbulb size={16} /> Use how my lights are now
          </button>

          <section aria-labelledby={`${titleId}-which`}>
            <h3 className="mode-sub" id={`${titleId}-which`}>Which lights?</h3>
            <div className="segmented mode-seg" role="group" aria-label="Which lights?">
              <button type="button" className="seg" aria-pressed={d.everywhere} onClick={() => setD((x) => ({ ...x, everywhere: true }))}>Whole home, all the same</button>
              <button type="button" className="seg" aria-pressed={!d.everywhere} onClick={() => setD((x) => ({ ...x, everywhere: false }))}>Room by room</button>
            </div>
          </section>

          {d.everywhere ? (
            <div className="mode-group">
              <TargetFields label="Every lamp" value={d.all} onChange={(all) => setD((x) => ({ ...x, all }))} />
            </div>
          ) : (
            <ul className="mode-rooms">
              {home.rooms.map((room) => {
                const rd = d.rooms[room.id];
                return rd && (
                  <GroupFields key={room.id} name={room.name} lampIds={room.lightIds} rd={rd} lights={lights} fixed={ready}
                    onChange={(patch) => setD((x) => ({ ...x, rooms: { ...x.rooms, [room.id]: { ...x.rooms[room.id]!, ...patch } } }))} />
                );
              })}
              {Object.keys(d.loose.lamps).length > 0 && (
                <GroupFields name="Lamps in no room" isRoom={false} lampIds={Object.keys(d.loose.lamps)} rd={d.loose} lights={lights} fixed={ready}
                  onChange={(patch) => setD((x) => ({ ...x, loose: { ...x.loose, ...patch } }))} />
              )}
              {home.rooms.length === 0 && <li className="section-sub">Your lamps are not in any room yet, so use Whole home.</li>}
            </ul>
          )}
        </div>

        <footer className="mode-foot">
          {problem && <p className="mode-problem" role="status">{problem}</p>}
          {error && !problem && <p className="mode-problem" role="alert">{error}</p>}
          <div className="mode-actions">
            <button type="button" className="btn" disabled={!hasTargets || busy} onClick={() => onTry(d)}><Play size={16} /> Try it</button>
            {saved && !ready && <button type="button" className="btn" disabled={busy || !named} onClick={() => onDuplicate(d)}><Copy size={16} /> Duplicate</button>}
            {saved && !ready && <button type="button" className="btn danger" disabled={busy} aria-label={`Delete ${initial.name}`} onClick={() => onDelete(d)}><Trash2 size={16} /> Delete</button>}
            <button type="button" className="btn primary mode-save" disabled={!!problem || busy}
              onClick={() => onSave({ ...d, name: sceneFromDraft(d).name })}>{busy ? 'One moment…' : 'Save'}</button>
          </div>
        </footer>
      </div>
      {leaving && (
        <ConfirmDialog title={saved ? 'Throw your changes away?' : 'Throw this scene away?'} confirmLabel={saved ? 'Yes, throw them away' : 'Yes, throw it away'} cancelLabel="Go back to my scene"
          onCancel={() => setLeaving(false)} onConfirm={onClose}>
          <p>{saved ? 'You changed this scene, but you haven’t saved it yet.' : 'You haven’t saved this scene yet.'}</p>
        </ConfirmDialog>
      )}
    </div>,
    document.body,
  );
}

/** One room (or the lamps in no room): left alone, one setting for all, or each lamp its own. */
function GroupFields({ name, isRoom = true, lampIds, rd, lights, fixed = false, onChange }: {
  name: string; /** False for the lamps in no room. */ isRoom?: boolean; lampIds: string[]; rd: RoomDraft; lights: Map<string, Light>; fixed?: boolean; onChange: (patch: Partial<RoomDraft>) => void;
}) {
  const fixtures = useApp((s) => s.layout.fixtures);
  return (
    <li className="mode-group" aria-label={name}>
      <h4 className="mode-room-name">{name}</h4>
      <div className="segmented mode-seg" role="group" aria-label={`${name}: how`}>
        {(['skip', 'room', 'lamps'] as RoomUse[]).filter((use) => !fixed || use !== 'skip').map((use) => (
          <button key={use} type="button" className="seg" aria-pressed={rd.use === use}
            disabled={use === 'lamps' && lampIds.length === 0} onClick={() => onChange({ use })}>
            {use === 'skip' ? 'Leave alone' : use === 'room' ? (isRoom ? 'Whole room' : 'All of them') : 'Each lamp'}
          </button>
        ))}
      </div>
      {rd.use === 'room' && <TargetFields label={name} value={rd.room} onChange={(room) => onChange({ room })} />}
      {rd.use === 'lamps' && (
        <ul className="mode-lamps">
          {lampIds.map((lid) => {
            const l = lights.get(lid);
            // Lamps joined as one are one row, and get the same.
            const lamp = lampOf(fixtures, lid), all = lamp ? bulbsOf(lamp).filter((id) => lampIds.includes(id)) : [lid];
            if (!l || all[0] !== lid) return null;
            const name = lampName(fixtures, l);
            const t = all.map((id) => rd.lamps[id]).find(Boolean) ?? null;
            const setLamp = (nt: DraftTarget | null) => onChange({ lamps: { ...rd.lamps, ...Object.fromEntries(all.map((id) => [id, nt])) } });
            return (
              <li key={lid} className="mode-lamp">
                <button type="button" className="mode-use" role="switch" aria-checked={!!t} disabled={fixed && !!t}
                  aria-label={`Use ${name}`} onClick={() => setLamp(t ? null : { ...rd.room })}>
                  <span className="switch" aria-hidden="true" data-on={!!t} />
                  <span className="mode-lamp-name">{name}</span>
                  {!t && <span className="mode-hint">Left alone</span>}
                </button>
                {t && <TargetFields label={name} value={t} light={l} onChange={setLamp} />}
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

/**
 * On or off, brightness 0..100 and warmth as on a lamp's own panel: a word, between a candle and a snowflake. The exact
 * kelvin (2000..6500) is behind Details, as there (docs/LOOK.md "Words").
 */
function TargetFields({ label, value, onChange, light }: { label: string; value: DraftTarget; onChange: (t: DraftTarget) => void; light?: Light }) {
  const [details, setDetails] = useState(false);
  const exact = useRef<HTMLDivElement>(null);
  // Opened at the foot of the card, the number would be out of sight and the key would look dead.
  useEffect(() => { if (details) exact.current?.scrollIntoView?.({ block: 'nearest' }); }, [details]);
  const set = (patch: Partial<DraftTarget>) => onChange(cleanTarget({ ...value, ...patch }));
  const noWarmth = !!light && !light.supports.ct;
  const noDim = !!light && !light.supports.dimming;
  const colour = value.xy ?? value.gradient?.points[0];
  const glow = useGlow()({ xy: colour, mirek: 1e6 / value.kelvin, brightness: value.brightness });
  return (
    <div className="mode-target" data-on={value.on} style={glow}>
      <button type="button" className="mode-use" role="switch" aria-checked={value.on} aria-label={`${label}: on`}
        onClick={() => set({ on: !value.on })}>
        <span className="switch" aria-hidden="true" data-on={value.on} style={glow} />
        <span>{value.on ? 'On' : 'Off'}</span>
      </button>
      {value.on && (
        <>
          <div className="mode-field">
            <input
              className="slider" type="range" min={0} max={100} step={1} value={value.brightness} disabled={noDim}
              aria-label={`${label}: brightness`}
              style={{ ['--v' as string]: value.brightness, ...glow }}
              onChange={(e) => set({ brightness: Number(e.target.value) })}
            />
            <IntField label="Brightness" unit="%" value={value.brightness} min={0} max={100} disabled={noDim}
              onCommit={(b) => set({ brightness: b })} />
          </div>
          <div className="field">
            <div className="field-head"><span>Warmth</span><output className="value">{colour ? 'Colour' : `${warmthWord(value.kelvin)} white`}</output></div>
            <div className="warm-row">
              <Candle />
              <input
                className="slider" data-all type="range" min={KELVIN_MIN} max={KELVIN_MAX} step={50} value={value.kelvin} disabled={noWarmth}
                aria-label={`${label}: warmth`} aria-valuetext={colour ? 'Colour' : `${warmthWord(value.kelvin)} white`}
                style={{ ['--all' as string]: WARMTH_TRACK }}
                onChange={(e) => set({ kelvin: Number(e.target.value), xy: undefined, gradient: undefined })}
              />
              <Snowflake className="warm-end" size={24} strokeWidth={1.9} aria-hidden="true" />
            </div>
          </div>
          {(colour || noWarmth) && <p className="mode-hint">{colour ? 'This lamp has a colour. Move Warmth to make it white.' : 'This lamp has one white only.'}</p>}
          {!noWarmth && (
            <button type="button" className="btn insp-more mode-more" aria-expanded={details} aria-label={`${label}: details`} onClick={() => setDetails(!details)}>
              Details <ChevronDown size={16} strokeWidth={2.2} aria-hidden="true" />
            </button>
          )}
          {details && !noWarmth && (
            <div ref={exact} className="mode-exact">
              <IntField label="Exact warmth" unit="K" value={value.kelvin} min={KELVIN_MIN} max={KELVIN_MAX}
                onCommit={(k) => set({ kelvin: k, xy: undefined, gradient: undefined })} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
