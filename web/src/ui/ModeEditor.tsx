/**
 * The light mode editor (docs/MODES.md "The editor"): name, which rooms and lamps take part, and for each
 * on or off, brightness and warmth in Kelvin. All the logic is in lib/modes.ts; this only draws the draft.
 */
import { Copy, Lightbulb, Play, Trash2, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { HomeState, Light } from '../../../shared/contract';
import { MODE_LIMITS } from '../../../shared/contract';
import { KELVIN_MAX, KELVIN_MIN, kelvinToRgb, rgbToHex } from '../lib/color';
import {
  captureDraft, cleanTarget, draftHasTargets, sceneFromDraft, type DraftTarget, type ModeDraft, type RoomUse,
} from '../lib/modes';
import { IntField } from './plan/fields';
import { dialogKey, dialogOpener, nextFocus } from './settings/ConfirmDialog';

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Warm on the left, cool on the right: the real colours from 2000 K to 6500 K. */
const WARMTH_TRACK = `linear-gradient(90deg, ${[0, 1, 2, 3, 4, 5, 6].map((i) => rgbToHex(kelvinToRgb(KELVIN_MIN + ((KELVIN_MAX - KELVIN_MIN) * i) / 6))).join(', ')})`;

export type ModeEditorProps = {
  home: HomeState;
  initial: ModeDraft;
  /** True when editing a saved mode: shows Duplicate and Delete. */
  saved: boolean;
  busy: boolean;
  onSave: (d: ModeDraft) => void;
  onTry: (d: ModeDraft) => void;
  onDuplicate: (d: ModeDraft) => void;
  onDelete: (d: ModeDraft) => void;
  onClose: () => void;
};

export function ModeEditor({ home, initial, saved, busy, onSave, onTry, onDuplicate, onDelete, onClose }: ModeEditorProps) {
  const [d, setD] = useState<ModeDraft>(initial);
  const titleId = useId();
  const nameId = useId();
  const box = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const opener = dialogOpener();
    nameRef.current?.focus();
    return () => { if (opener && document.contains(opener)) opener.focus(); };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="alertdialog"]')) return; // the delete question handles its own keys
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
  const problem = !named ? 'Give your mode a name first.' : !hasTargets ? 'Pick at least one room or lamp.' : null;
  const lights = new Map(home.lights.map((l) => [l.id, l]));

  const setRoom = (id: string, patch: Partial<ModeDraft['rooms'][string]>) =>
    setD((x) => ({ ...x, rooms: { ...x.rooms, [id]: { ...x.rooms[id]!, ...patch } } }));
  const setLamp = (roomId: string, lightId: string, t: DraftTarget | null) =>
    setD((x) => ({ ...x, rooms: { ...x.rooms, [roomId]: { ...x.rooms[roomId]!, lamps: { ...x.rooms[roomId]!.lamps, [lightId]: t } } } }));

  return createPortal(
    <div className="confirm-backdrop mode-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className="mode-editor" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="mode-head">
          <h2 className="confirm-title" id={titleId}>{saved ? 'Change this mode' : 'New mode'}</h2>
          <button type="button" className="btn ghost icon-btn" aria-label="Close" onClick={onClose}><X size={20} /></button>
        </header>

        <div className="mode-body">
          <div className="pf">
            <label className="pf-label" htmlFor={nameId}>Name</label>
            <input
              ref={nameRef} id={nameId} className="input mode-name" value={d.name} maxLength={MODE_LIMITS.nameMax}
              placeholder="Cinema, reading, deep work…" autoComplete="off"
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
                if (!rd) return null;
                return (
                  <li key={room.id} className="mode-group" aria-label={room.name}>
                    <h4 className="mode-room-name">{room.name}</h4>
                    <div className="segmented mode-seg" role="group" aria-label={`${room.name}: how`}>
                      {(['skip', 'room', 'lamps'] as RoomUse[]).map((use) => (
                        <button key={use} type="button" className="seg" aria-pressed={rd.use === use}
                          disabled={use === 'lamps' && room.lightIds.length === 0}
                          onClick={() => setRoom(room.id, { use })}>
                          {use === 'skip' ? 'Leave alone' : use === 'room' ? 'Whole room' : 'Each lamp'}
                        </button>
                      ))}
                    </div>
                    {rd.use === 'room' && <TargetFields label={room.name} value={rd.room} onChange={(t) => setRoom(room.id, { room: t })} />}
                    {rd.use === 'lamps' && (
                      <ul className="mode-lamps">
                        {room.lightIds.map((lid) => {
                          const l = lights.get(lid);
                          if (!l) return null;
                          const t = rd.lamps[lid] ?? null;
                          return (
                            <li key={lid} className="mode-lamp">
                              <button type="button" className="mode-use" role="switch" aria-checked={!!t}
                                aria-label={`Use ${l.name}`} onClick={() => setLamp(room.id, lid, t ? null : { ...rd.room })}>
                                <span className="switch small" aria-hidden="true" data-on={!!t} />
                                <span className="mode-lamp-name">{l.name}</span>
                                {!t && <span className="mode-hint">Left alone</span>}
                              </button>
                              {t && <TargetFields label={l.name} value={t} light={l} onChange={(nt) => setLamp(room.id, lid, nt)} />}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                );
              })}
              {d.loose.length > 0 && (
                <li className="mode-group" aria-label="Lamps in no room">
                  <h4 className="mode-room-name">Lamps in no room</h4>
                  <button type="button" className="mode-use" role="switch" aria-checked={!!d.elsewhere}
                    aria-label="Use the lamps in no room" onClick={() => setD((x) => ({ ...x, elsewhere: x.elsewhere ? null : { ...x.all } }))}>
                    <span className="switch small" aria-hidden="true" data-on={!!d.elsewhere} />
                    <span className="mode-lamp-name">{d.loose.map((id) => lights.get(id)?.name ?? id).join(', ')}</span>
                    {!d.elsewhere && <span className="mode-hint">Left alone</span>}
                  </button>
                  {d.elsewhere && <TargetFields label="Lamps in no room" value={d.elsewhere} onChange={(elsewhere) => setD((x) => ({ ...x, elsewhere }))} />}
                </li>
              )}
              {home.rooms.length === 0 && <li className="section-sub">Your lamps are not in any room yet, so use Whole home.</li>}
            </ul>
          )}
        </div>

        <footer className="mode-foot">
          {problem && <p className="mode-problem" role="status">{problem}</p>}
          <div className="mode-actions">
            <button type="button" className="btn" disabled={!hasTargets || busy} onClick={() => onTry(d)}><Play size={16} /> Try it</button>
            {saved && <button type="button" className="btn" disabled={busy || !named} onClick={() => onDuplicate(d)}><Copy size={16} /> Duplicate</button>}
            {saved && <button type="button" className="btn danger" disabled={busy} aria-label={`Delete ${initial.name}`} onClick={() => onDelete(d)}><Trash2 size={16} /> Delete</button>}
            <button type="button" className="btn primary mode-save" disabled={!!problem || busy}
              onClick={() => onSave({ ...d, name: sceneFromDraft(d).name })}>{busy ? 'One moment…' : 'Save'}</button>
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/** On or off, brightness 0..100 and warmth 2000..6500 K, each with a slider and an exact number. */
function TargetFields({ label, value, onChange, light }: { label: string; value: DraftTarget; onChange: (t: DraftTarget) => void; light?: Light }) {
  const set = (patch: Partial<DraftTarget>) => onChange(cleanTarget({ ...value, ...patch }));
  const noWarmth = !!light && !light.supports.ct;
  const noDim = !!light && !light.supports.dimming;
  const fill = rgbToHex(kelvinToRgb(value.kelvin));
  return (
    <div className="mode-target" data-on={value.on}>
      <button type="button" className="mode-use" role="switch" aria-checked={value.on} aria-label={`${label}: on`}
        onClick={() => set({ on: !value.on })}>
        <span className="switch small" aria-hidden="true" data-on={value.on} />
        <span>{value.on ? 'On' : 'Off'}</span>
      </button>
      {value.on && (
        <>
          <div className="mode-field">
            <input
              className="slider" type="range" min={0} max={100} step={1} value={value.brightness} disabled={noDim}
              aria-label={`${label}: brightness`}
              style={{ ['--track' as string]: `linear-gradient(90deg, ${fill} 0%, ${fill} ${value.brightness}%, rgba(255,236,214,.08) ${value.brightness}%)` }}
              onChange={(e) => set({ brightness: Number(e.target.value) })}
            />
            <IntField label="Brightness" unit="%" value={value.brightness} min={0} max={100} disabled={noDim}
              onCommit={(b) => set({ brightness: b })} />
          </div>
          <div className="mode-field">
            <input
              className="slider" type="range" min={KELVIN_MIN} max={KELVIN_MAX} step={50} value={value.kelvin} disabled={noWarmth}
              aria-label={`${label}: warmth`} aria-valuetext={`${value.kelvin} Kelvin`}
              style={{ ['--track' as string]: WARMTH_TRACK }}
              onChange={(e) => set({ kelvin: Number(e.target.value), xy: undefined })}
            />
            <IntField label="Warmth" unit="K" value={value.kelvin} min={KELVIN_MIN} max={KELVIN_MAX} disabled={noWarmth}
              onCommit={(k) => set({ kelvin: k, xy: undefined })} />
          </div>
          <p className="mode-hint">
            {value.xy ? 'A colour from the Hue app. Move Warmth to make it white.' : noWarmth ? 'This lamp has one white only.' : 'Warm 2000 K · cool 6500 K'}
          </p>
        </>
      )}
    </div>
  );
}
