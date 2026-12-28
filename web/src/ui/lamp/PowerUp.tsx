/**
 * "After a power cut": what the lamp does when its power comes back (CONTRACT.md "v1.29", docs/LOOK.md "The lamp
 * panel"). Kept in the lamp. "My own light" is the light it shines with when the key is pressed.
 */
import { Check, History, Lightbulb, Power, Star } from 'lucide-react';
import { useState } from 'react';
import type { Light, PowerUp as PowerUpSetting } from '../../../../shared/contract';
import { useApp, useAppStore } from '../context';

export const POWER_CHOICES: readonly (readonly [PowerUpSetting['preset'], string, typeof Power])[] = [
  ['safety', 'Turn on warm and bright', Lightbulb],
  ['powerfail', 'Like before the cut', History],
  ['last_on_state', 'Turn on like last time', Power],
  ['custom', 'My own light', Star],
];

/** The setting for a choice; "My own light" takes what the lamp shines with now. */
export function powerSetting(preset: PowerUpSetting['preset'], light: Light): PowerUpSetting {
  if (preset !== 'custom') return { preset };
  return {
    preset, on: 'on', brightness: Math.max(1, Math.round(light.brightness || 100)),
    ...(light.colorMode === 'xy' && light.xy ? { xy: light.xy } : light.mirek ? { mirek: light.mirek } : {}),
  };
}

export function PowerUpChoices({ light }: { light: Light }) {
  const store = useAppStore();
  const others = useApp((s) => s.home?.lights.filter((l) => l.powerUp).length ?? 0);
  const [asked, setAsked] = useState<PowerUpSetting | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const shown = asked ?? light.powerUp!;

  const send = async (setting: PowerUpSetting, all: boolean) => {
    const lamps = all ? (store.get().home?.lights ?? []).filter((l) => l.powerUp) : [light];
    const ids = lamps.map((l) => l.id);
    const white = !!setting.xy && lamps.some((l) => !l.supports.color);
    setAsked(setting);
    setSaid('Saving…');
    const done = await store.devices.setPowerUp(ids, setting);
    setAsked(null);
    setSaid(done ? (all ? `Saved for all lamps.${white ? ' Lamps with no colour use white.' : ''}` : 'Saved.') : null);
  };

  return (
    <div className="light-set">
      <h3 className="light-set-title" id="power-up-title">After a power cut</h3>
      <div className="lamp-list" role="group" aria-labelledby="power-up-title">
        {POWER_CHOICES.map(([preset, words, Sign]) => (
          <button key={preset} type="button" className="btn lamp-choice" aria-pressed={shown.preset === preset} disabled={!light.reachable}
            onClick={() => send(powerSetting(preset, light), false)}>
            <Sign size={18} aria-hidden="true" /><span>{words}</span>
            {shown.preset === preset && <Check className="lamp-choice-tick" size={18} aria-hidden="true" />}
          </button>
        ))}
      </div>
      <p className="light-why">My own light is the way the lamp shines right now.</p>
      {others > 1 && (
        <button type="button" className="btn" disabled={!light.reachable} onClick={() => send(shown.preset === 'custom' ? powerSetting('custom', light) : { preset: shown.preset }, true)}>
          All lamps too
        </button>
      )}
      {said && <p className="light-why" role="status"><strong>{said}</strong></p>}
    </div>
  );
}
