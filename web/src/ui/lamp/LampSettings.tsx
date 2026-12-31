/**
 * "More" about one lamp (docs/LOOK.md "The lamp panel", CONTRACT.md "v1.29 Devices"): its name, its picture, what it
 * does after a power cut, what it is, a scene on it alone, and forgetting it. What the bridge sends nothing for is not
 * shown. For lamps joined as one the name is the joined lamp's and a scene goes to all of them; the rest is about the
 * first light in it.
 */
import { Check, Palette, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { HueScene, Light, LightTarget } from '../../../../shared/contract';
import { fixtureKindForArchetype } from '../../lib/catalog';
import { fitTarget, resolveTarget, runningEffect } from '../../lib/scenes';
import { playSound } from '../../lib/sound';
import { NAME_MAX } from '../../lib/bulbs';
import { useApp, useAppStore } from '../context';
import { noteUndo } from '../undo-note';
import { LampSign } from '../parts/LampSign';
import { ConfirmDialog } from '../settings/ConfirmDialog';
import { PageHead } from './PageHead';
import { PowerUpChoices } from './PowerUp';

/** The pictures to pick from: Hue's kind of lamp, and the word under it. */
export const PICTURES: readonly (readonly [string, string])[] = [
  ['classic_bulb', 'Bulb'],
  ['ceiling_round', 'Ceiling'],
  ['pendant_round', 'Hanging'],
  ['floor_shade', 'Floor lamp'],
  ['table_shade', 'Table lamp'],
  ['recessed_ceiling', 'Spot'],
  ['wall_lantern', 'Wall lamp'],
  ['hue_lightstrip', 'Strip'],
];

export function LampSettings({ light, lights = [light], joined, onBack, onForgotten }: {
  light: Light;
  /** Every light of the lamp this one sits in. */
  lights?: readonly Light[];
  /** Lamps the owner joined as one: the lamp on the plan and its own name. */
  joined?: { fixtureId: string; name: string };
  onBack: () => void; onForgotten: () => void;
}) {
  const called = joined?.name ?? light.name;
  const store = useAppStore();
  const devices = useApp((s) => s.devices);
  const status = useApp((s) => s.devicesStatus);
  const device = light.deviceId ? devices?.find((d) => d.id === light.deviceId) : undefined;
  const [name, setName] = useState(called);
  const [asking, setAsking] = useState(false);
  const [scenes, setScenes] = useState(false);
  const id = light.deviceId;
  const kind = fixtureKindForArchetype(light.archetype);
  const changed = !!name.trim() && name.trim() !== called;

  useEffect(() => { if (id) void store.devices.load(); }, [id, store]);

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!changed) return;
    if (joined) {
      if (store.nameLamp(joined.fixtureId, name)) noteUndo(`The lamp is called ${name.trim()} now.`, () => { store.undoLayout(); });
    } else if (id) void store.devices.change(id, { name: name.trim() });
  };
  const forget = async () => {
    setAsking(false);
    if (id && await store.devices.remove(id)) onForgotten();
  };

  const sceneKey = <button type="button" className="btn" onClick={() => setScenes(true)}><Palette size={18} aria-hidden="true" /> Put a scene on this lamp</button>;
  if (scenes) return <LampScenes lights={lights} name={called} onBack={() => setScenes(false)} />;
  return (
    <>
      <PageHead title="More" name={called} onBack={onBack} />
      {(id || joined) && (
        <form className="lamp-name" onSubmit={save}>
          <label className="light-set">
            <span className="light-set-title">Name</span>
            <input className="input" value={name} maxLength={joined ? NAME_MAX : 32} onChange={(e) => setName(e.target.value)} />
          </label>
          {changed && <button type="submit" className="btn primary"><Check size={18} aria-hidden="true" /> Save</button>}
        </form>
      )}
      {joined && sceneKey}
      {joined && (id || light.powerUp) && <p className="light-why">What follows is about {light.name}, one of the lamps in it.</p>}
      {id && (
        <>
          <div className="light-set">
            <h3 className="light-set-title" id="lamp-picture">Picture</h3>
            <div className="lamp-pictures" role="group" aria-labelledby="lamp-picture">
              {PICTURES.map(([archetype, word]) => {
                const its = fixtureKindForArchetype(archetype);
                return (
                  <button key={archetype} type="button" className="chip lamp-picture" aria-pressed={its === kind}
                    onClick={() => void store.devices.change(id, { archetype })}>
                    <LampSign kind={its} /><span>{word}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
      {light.powerUp && <PowerUpChoices light={light} />}
      {id && (
        <div className="light-set">
          <h3 className="light-set-title">About this lamp</h3>
          {device ? (
            <dl className="insp-details">
              <div><dt>Model</dt><dd>{device.productName} ({device.modelId})</dd></div>
              <div><dt>Software</dt><dd className="num">{device.firmware}</dd></div>
              {device.zigbeeAddress && <div><dt>Address</dt><dd className="num">{device.zigbeeAddress}</dd></div>}
            </dl>
          ) : <p className="light-why" role="status">{status === 'loading' || status === 'idle' ? 'Looking it up…' : 'Lumen couldn’t get this.'}</p>}
        </div>
      )}
      {!joined && sceneKey}
      {id && <button type="button" className="btn danger" onClick={() => setAsking(true)}><Trash2 size={18} aria-hidden="true" /> {joined ? `Forget ${light.name}` : 'Forget this lamp'}</button>}
      {asking && (
        <ConfirmDialog title={`Forget ${light.name}?`} confirmLabel="Yes, forget it" cancelLabel="Keep it" onConfirm={forget} onCancel={() => setAsking(false)}>
          The lamp leaves your home. You can add it again with Find new lamps.
        </ConfirmDialog>
      )}
    </>
  );
}

/** One scene, on this lamp only: on every light of it that the scene says something about. */
function LampScenes({ lights, name, onBack }: { lights: readonly Light[]; name: string; onBack: () => void }) {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  useApp((s) => s.customScenes);
  useApp((s) => s.prefs);
  const [put, setPut] = useState<string | null>(null);
  /** The Hue app's scene that was pressed and says nothing about this lamp. */
  const [without, setWithout] = useState<string | null>(null);
  const ids = lights.map((l) => l.id);
  const roomOf = (l: Light) => home?.rooms.find((r) => r.lightIds.includes(l.id));
  const room = lights[0] && roomOf(lights[0]);
  const scenes = store.scenes
    .map((scene) => ({ scene, targets: Object.fromEntries(lights.flatMap((l) => { const t = resolveTarget(scene, l, roomOf(l)); return t ? [[l.id, t]] : []; })) }))
    .filter((x) => Object.keys(x.targets).length > 0);
  const fromHue = (home?.hueScenes ?? []).filter((s) => (!!room && s.roomId === room.id) || !!home?.hueZones?.find((z) => z.id === s.zoneId)?.lightIds.some((id) => ids.includes(id)));
  const putOn = (id: string, targets: Record<string, LightTarget>) => {
    store.setLamps(Object.fromEntries(lights.flatMap((l) => (targets[l.id] ? [[l.id, still(l, targets[l.id]!)]] : []))));
    setPut(id);
    setWithout(null);
  };
  const still = (light: Light, target: LightTarget) => {
    const t = fitTarget(target, light);
    // A scene's colour or white ends a moving light.
    if (runningEffect(light) && !t.effect && (t.xy || t.mirek !== undefined || t.gradient)) t.effect = { name: 'no_effect' };
    return t;
  };
  /** A scene of the Hue app: what it says about each lamp is read from the bridge, and only this lamp's is sent. */
  const putHue = async (s: HueScene) => {
    const detail = await store.rooms.scene(s.id);
    if (!detail) return; // the store has said why
    if (ids.some((id) => detail.lights[id])) putOn(s.id, detail.lights);
    else { playSound('error'); setWithout(s.name); }
  };
  const choice = (id: string, name: string, swatch: string, press: () => void) => (
    <button key={id} type="button" className="btn lamp-choice" aria-pressed={put === id} disabled={!lights.some((l) => l.reachable)} onClick={press}>
      <span className="lamp-swatch" style={{ background: swatch }} aria-hidden="true" /><span>{name}</span>
      {put === id && <Check className="lamp-choice-tick" size={18} aria-hidden="true" />}
    </button>
  );
  return (
    <>
      <PageHead title="Put a scene on this lamp" name={name} onBack={onBack} />
      <div className="lamp-list">
        {scenes.map(({ scene, targets }) => choice(scene.id, scene.name, scene.swatch, () => putOn(scene.id, targets)))}
      </div>
      {fromHue.length > 0 && (
        <>
          <h3 className="light-set-title">From the Hue app</h3>
          <div className="lamp-list">{fromHue.map((s) => choice(s.id, s.name, '#ffc98a', () => void putHue(s)))}</div>
          {without && <p className="light-why" role="status">{without} does not set this lamp.</p>}
        </>
      )}
    </>
  );
}
