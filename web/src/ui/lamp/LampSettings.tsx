/**
 * "More" about one lamp (docs/LOOK.md "The lamp panel", CONTRACT.md "v1.29 Devices"): its name, its picture, what it
 * does after a power cut, what it is, a scene on it alone, and forgetting it. What the bridge sends nothing for is not
 * shown.
 */
import { Check, Palette, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { Light } from '../../../../shared/contract';
import { fixtureKindForArchetype } from '../../lib/catalog';
import { fitTarget, resolveTarget, runningEffect } from '../../lib/scenes';
import { useApp, useAppStore } from '../context';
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

export function LampSettings({ light, onBack, onForgotten }: { light: Light; onBack: () => void; onForgotten: () => void }) {
  const store = useAppStore();
  const devices = useApp((s) => s.devices);
  const status = useApp((s) => s.devicesStatus);
  const device = light.deviceId ? devices?.find((d) => d.id === light.deviceId) : undefined;
  const [name, setName] = useState(light.name);
  const [asking, setAsking] = useState(false);
  const [scenes, setScenes] = useState(false);
  const id = light.deviceId;
  const kind = fixtureKindForArchetype(light.archetype);
  const changed = !!name.trim() && name.trim() !== light.name;

  useEffect(() => { if (id) void store.devices.load(); }, [id, store]);

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (id && changed) void store.devices.change(id, { name: name.trim() });
  };
  const forget = async () => {
    setAsking(false);
    if (id && await store.devices.remove(id)) onForgotten();
  };

  if (scenes) return <LampScenes light={light} onBack={() => setScenes(false)} />;
  return (
    <>
      <PageHead title="More" name={light.name} onBack={onBack} />
      {id && (
        <>
          <form className="lamp-name" onSubmit={save}>
            <label className="light-set">
              <span className="light-set-title">Name</span>
              <input className="input" value={name} maxLength={32} onChange={(e) => setName(e.target.value)} />
            </label>
            {changed && <button type="submit" className="btn primary"><Check size={18} aria-hidden="true" /> Save</button>}
          </form>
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
      <button type="button" className="btn" onClick={() => setScenes(true)}><Palette size={18} aria-hidden="true" /> Put a scene on this lamp</button>
      {id && <button type="button" className="btn danger" onClick={() => setAsking(true)}><Trash2 size={18} aria-hidden="true" /> Forget this lamp</button>}
      {asking && (
        <ConfirmDialog title={`Forget ${light.name}?`} confirmLabel="Yes, forget it" cancelLabel="Keep it" onConfirm={forget} onCancel={() => setAsking(false)}>
          The lamp leaves your home. You can add it again with Find new lamps.
        </ConfirmDialog>
      )}
    </>
  );
}

/** One scene, on this lamp only. */
function LampScenes({ light, onBack }: { light: Light; onBack: () => void }) {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  useApp((s) => s.customScenes);
  useApp((s) => s.prefs);
  const [put, setPut] = useState<string | null>(null);
  const room = home?.rooms.find((r) => r.lightIds.includes(light.id));
  const scenes = store.scenes
    .map((s) => ({ scene: s, target: resolveTarget(s, light, room) }))
    .filter((x) => !!x.target);
  return (
    <>
      <PageHead title="Put a scene on this lamp" name={light.name} onBack={onBack} />
      <div className="lamp-list">
        {scenes.map(({ scene, target }) => (
          <button key={scene.id} type="button" className="btn lamp-choice" aria-pressed={put === scene.id} disabled={!light.reachable}
            onClick={() => {
              const t = fitTarget(target!, light);
              // A scene's colour or white ends a moving light.
              if (runningEffect(light) && (t.xy || t.mirek !== undefined)) t.effect = { name: 'no_effect' };
              store.setLamps({ [light.id]: t });
              setPut(scene.id);
            }}>
            <span className="lamp-swatch" style={{ background: scene.swatch }} aria-hidden="true" /><span>{scene.name}</span>
            {put === scene.id && <Check className="lamp-choice-tick" size={18} aria-hidden="true" />}
          </button>
        ))}
      </div>
    </>
  );
}
