/**
 * Change a scene kept on the Hue Bridge (docs/MODES.md "From the Hue app", D7, D13): its name, each lamp on or off, how
 * bright, how warm and which colour (press the lamp's dot), how fast it moves, or Delete. A bridge that will not take the change is told in the server's own sentence.
 * The Scenes page and a room's screen open it; it is a plate of its own.
 */
import { Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { HueSceneChange, HueSceneDetail, Light, LightTarget } from '../../../../shared/contract';
import { kelvinRange, kelvinToLampMirek, kelvinToRgb, mirekToShownKelvin, rgbToXy } from '../../lib/color';
import { useApp, useAppStore } from '../context';
import { useCardStep } from '../use-card-step';
import { ColourBeads } from '../parts/ColourBeads';
import { Opal, useGlow } from '../parts/lamp';
import { WarmBlock, warmNote } from '../parts/light-keys';
import { NumberPad } from '../parts/NumberPad';
import { ConfirmDialog } from '../settings/ConfirmDialog';
import { SPEEDS, speedWord } from './Playing';
import { Sheet } from './Sheet';

export type HueSceneEditorProps = { sceneId: string; onClose: () => void };

/** What Save sends: only what was changed. */
export function sceneChanges(was: HueSceneDetail, now: HueSceneDetail): HueSceneChange {
  const out: HueSceneChange = {};
  if (now.name.trim() !== was.name) out.name = now.name.trim();
  if (JSON.stringify(now.lights) !== JSON.stringify(was.lights)) out.lights = now.lights;
  if (now.speed !== was.speed) out.speed = now.speed;
  if (now.autoDynamic !== was.autoDynamic) out.autoDynamic = now.autoDynamic;
  return out;
}

/** A lamp's entry with a new colour or white: the other of the two goes, and so do stripes; a moving light takes it too. */
export function tinted(t: LightTarget, look: { xy: { x: number; y: number } } | { mirek: number }): LightTarget {
  const { xy: _xy, mirek: _mirek, gradient: _gradient, effect, ...rest } = t;
  return { ...rest, ...look, ...(effect ? { effect: { name: effect.name, ...(effect.speed === undefined ? {} : { speed: effect.speed }), ...(effect.name === 'no_effect' ? {} : look) } } : {}) };
}

/** A white asked of one lamp: its own whites where it has them, else the colour of that white. */
const whiteFor = (lamp: Light, kelvin: number) => (lamp.supports.ct ? { mirek: kelvinToLampMirek(kelvin, lamp.mirekRange) } : { xy: rgbToXy(kelvinToRgb(kelvin)) });
const kelvinOf = (t: LightTarget) => (t.mirek ? mirekToShownKelvin(t.mirek) : 2700);

export function HueSceneEditor({ sceneId, onClose }: HueSceneEditorProps) {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const message = useApp((s) => s.message);
  const [was, setWas] = useState<HueSceneDetail | null | undefined>(undefined);
  const [d, setD] = useState<HueSceneDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState(false);
  // The lamp whose colour is being picked, and the one whose warmth is being typed.
  const [picking, setPicking] = useState<string | null>(null);
  const [typing, setTyping] = useState<string | null>(null);
  const glow = useGlow();
  // Back closes the number pad, not the whole plate.
  useCardStep(!!typing, () => { setTyping(null); return false; });
  useEffect(() => {
    let off = false;
    void store.rooms.scene(sceneId).then((s) => { if (!off) { setWas(s); setD(s); } });
    return () => { off = true; };
  }, [sceneId, store]);

  const changes = was && d ? sceneChanges(was, d) : {};
  const changed = Object.keys(changes).length > 0;
  const run = async (write: Promise<boolean>) => {
    setBusy(true);
    setFailed(false);
    const ok = await write;
    setBusy(false);
    setFailed(!ok);
    if (ok) onClose();
  };
  const tint = (id: string, look: Parameters<typeof tinted>[1]) => setD((now) => now && { ...now, lights: { ...now.lights, [id]: tinted(now.lights[id]!, look) } });
  const typed = typing ? home?.lights.find((l) => l.id === typing) : undefined;
  return (
    <Sheet title="Change this Hue scene" onClose={() => { if (!busy) onClose(); }} className="hue-editor">
      {!d ? <p className="scene-sheet-text">{was === null ? message ?? 'Lumen couldn’t open that scene. Try again.' : 'Opening the scene…'}</p> : typed ? (
        <NumberPad
          kind="warm" name={typed.name} value={kelvinOf(d.lights[typed.id]!)} light={{ mirek: d.lights[typed.id]!.mirek }} range={kelvinRange(typed.mirekRange)}
          onStep={(k) => tint(typed.id, whiteFor(typed, k))} onDone={(k) => tint(typed.id, whiteFor(typed, k))} onBack={() => setTyping(null)}
        />
      ) : (
        <>
          <label className="scene-field">
            <span>Name</span>
            <input className="input" value={d.name} maxLength={32} onChange={(e) => setD({ ...d, name: e.target.value })} />
          </label>
          <ul className="hue-lamps">
            {Object.entries(d.lights).map(([id, t]) => {
              const lamp = home?.lights.find((l) => l.id === id);
              const name = lamp?.name ?? 'A lamp';
              const tintable = !!lamp && (lamp.supports.ct || lamp.supports.color);
              const xy = t.xy ?? t.gradient?.points[0];
              const set = (patch: Partial<typeof t>) => setD({ ...d, lights: { ...d.lights, [id]: { ...t, ...patch } } });
              return (
                <li key={id}>
                  <div className="hue-lamp-head">
                    <span className="hue-lamp-name">{name}</span>
                    <span className="value">{t.on ? `${Math.round(t.brightness ?? 100)} %` : 'Off'}</span>
                    {t.on && tintable && (
                      <button type="button" className="hue-dot" aria-label={`${name}: colour`} aria-expanded={picking === id} onClick={() => setPicking(picking === id ? null : id)}>
                        <Opal on glow={glow({ xy, mirek: t.mirek, brightness: 60 })} />
                      </button>
                    )}
                    <button type="button" className="switch" role="switch" aria-checked={t.on} aria-label={`${name}: on`} onClick={() => set({ on: !t.on })} />
                  </div>
                  {t.on && (
                    <input className="slider" type="range" min={1} max={100} value={Math.round(t.brightness ?? 100)} aria-label={`${name}: brightness`}
                      style={{ ['--v' as string]: t.brightness ?? 100 }} onChange={(e) => set({ brightness: Number(e.target.value) })} />
                  )}
                  {t.on && tintable && picking === id && (
                    <div className="hue-tint" role="group" aria-label={`${name}: colour and warmth`}>
                      {lamp.supports.color && <ColourBeads value={t.xy ?? null} onPick={(to) => tint(id, { xy: to })} onWhite={(k) => tint(id, whiteFor(lamp, k))} />}
                      {lamp.supports.ct && (
                        <WarmBlock
                          kelvin={kelvinOf(t)} range={kelvinRange(lamp.mirekRange)} colour={!!xy} why={warmNote([lamp], true)}
                          onKey={(k) => tint(id, whiteFor(lamp, k))} onSlide={(k) => tint(id, whiteFor(lamp, k))} onType={() => setTyping(id)}
                        />
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {d.dynamic && (
            <div>
              <h3 className="scene-sheet-sub">How fast does it move?</h3>
              <div className="segmented scene-seg" role="group" aria-label="How fast does it move?">
                {SPEEDS.map(([word, speed]) => <button type="button" key={word} className="seg" aria-pressed={speedWord(d.speed) === word} onClick={() => setD({ ...d, speed })}>{word}</button>)}
              </div>
              <button type="button" className="hue-auto" role="switch" aria-checked={!!d.autoDynamic} onClick={() => setD({ ...d, autoDynamic: !d.autoDynamic })}>
                <span>Starts moving by itself</span>
                <span className="switch" aria-hidden="true" data-on={!!d.autoDynamic} />
              </button>
            </div>
          )}
          {failed && <p className="scene-sheet-text" role="alert">{message ?? 'Lumen couldn’t change that scene. Change it in the Hue app.'}</p>}
          <div className="scene-sheet-keys">
            <button type="button" className="btn danger" disabled={busy} onClick={() => setAsking(true)}><Trash2 size={18} aria-hidden="true" /> Delete</button>
            <button type="button" className="btn primary" disabled={busy || !changed || !d.name.trim()} onClick={() => void run(store.rooms.changeScene(sceneId, changes))}>{busy ? 'One moment…' : 'Save'}</button>
          </div>
        </>
      )}
      {asking && d && (
        <ConfirmDialog title={`Delete the scene “${was!.name}”?`} confirmLabel="Delete" busy={busy} onCancel={() => setAsking(false)}
          onConfirm={() => { setAsking(false); void run(store.rooms.deleteScene(sceneId)); }}>
          <p>It goes away in the Hue app too. You can’t get it back.</p>
        </ConfirmDialog>
      )}
    </Sheet>
  );
}
