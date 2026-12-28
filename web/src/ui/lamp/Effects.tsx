/**
 * Moving light: the lamp's own effects, played by the lamp itself (docs/LOOK.md "The lamp panel", CONTRACT.md "v1.29").
 * Only the ones known here to be gentle are offered: none of them flashes. A name not in this list is left out, so a
 * lamp that learns a new one shows nothing new. Sunrise and sunset are not here. While one runs, a lamp that can
 * (`Light.effectColour`) takes a speed, and a colour or a white for it; How bright is how strong it is.
 */
import { Ban, Flame, Gem, Sparkle, Sparkles, Star, Sun, Triangle, Wand2, Waves } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { LightEffect, XY } from '../../../../shared/contract';
import { kelvinToContractMirek, mirekToShownKelvin } from '../../lib/color';
import { WARM_KEYS } from '../../lib/shortcuts';
import { ColourBeads } from '../parts/ColourBeads';
import { Candle } from '../parts/light-keys';
import { PageHead } from './PageHead';

export const EFFECTS: readonly (readonly [string, string, ReactNode])[] = [
  ['candle', 'Candle', <Candle size={24} />],
  ['fire', 'Fireplace', <Flame size={24} aria-hidden="true" />],
  ['sparkle', 'Sparkle', <Sparkles size={24} aria-hidden="true" />],
  ['glisten', 'Glisten', <Sparkle size={24} aria-hidden="true" />],
  ['opal', 'Opal', <Gem size={24} aria-hidden="true" />],
  ['prism', 'Prism', <Triangle size={24} aria-hidden="true" />],
  ['sunbeam', 'Sunbeam', <Sun size={24} aria-hidden="true" />],
  ['underwater', 'Under water', <Waves size={24} aria-hidden="true" />],
  ['enchant', 'Magic', <Wand2 size={24} aria-hidden="true" />],
  ['cosmos', 'Stars', <Star size={24} aria-hidden="true" />],
];

/** How fast, as the contract's 0..1. */
export const SPEEDS = [['Slow', 0.2], ['Normal', 0.5]] as const;

export type EffectsProps = {
  name: string;
  /** What the lamp offers. */
  effects: readonly string[];
  /** What runs now, if anything. */
  running?: LightEffect | null;
  /** Its moving light takes a colour; a white. */
  colour?: boolean;
  warmth?: boolean;
  /** It takes a speed: elsewhere the Speed keys would do nothing, so there are none. */
  paced?: boolean;
  /** The lamp can be dimmed. */
  dims?: boolean;
  onColour?: (xy: XY) => void;
  onWhite?: (kelvin: number) => void;
  disabled?: boolean;
  /** `name` 'no_effect' stops it. */
  onPick: (name: string, speed?: number) => void;
  onBack: () => void;
};

export function Effects({ name, effects, running, colour, warmth, paced, dims, disabled, onColour, onWhite, onPick, onBack }: EffectsProps) {
  const on = running && running.name !== 'no_effect' ? running.name : null;
  const [speed, setSpeed] = useState<number>(() => (running?.speed !== undefined && running.speed < 0.35 ? SPEEDS[0][1] : SPEEDS[1][1]));
  return (
    <>
      <PageHead title="Moving light" name={name} onBack={onBack} />
      <div className="effect-tiles" role="group" aria-label="Moving light">
        <button type="button" className="chip effect-tile" aria-pressed={!on} disabled={disabled} onClick={() => onPick('no_effect')}>
          <Ban size={24} aria-hidden="true" /><span>None</span>
        </button>
        {EFFECTS.filter(([id]) => effects.includes(id)).map(([id, word, picture]) => (
          <button key={id} type="button" className="chip effect-tile" aria-pressed={on === id} disabled={disabled} onClick={() => onPick(id, paced ? speed : undefined)}>
            {picture}<span>{word}</span>
          </button>
        ))}
      </div>
      {paced && (
        <>
          <h3 className="light-set-title" id="effect-speed">Speed</h3>
          <div className="lamp-pair" role="group" aria-labelledby="effect-speed" aria-describedby={on ? undefined : 'effect-speed-why'}>
            {SPEEDS.map(([word, value]) => (
              <button key={word} type="button" className="chip" aria-pressed={!!on && speed === value} disabled={disabled || !on}
                onClick={() => { setSpeed(value); if (on) onPick(on, value); }}>
                {word}
              </button>
            ))}
          </div>
          {!on && <p className="light-why" id="effect-speed-why">Pick a moving light first.</p>}
        </>
      )}
      {on && dims && <p className="light-why">How bright also says how strong it is.</p>}
      {on && warmth && (
        <>
          <h3 className="light-set-title" id="effect-warm">How warm?</h3>
          <div className="lamp-pair" role="group" aria-labelledby="effect-warm">
            {WARM_KEYS.map(([word, kelvin]) => (
              <button key={word} type="button" className="chip" aria-label={`${word} ${kelvin} K`} disabled={disabled} onClick={() => onWhite?.(kelvin)}
                aria-pressed={!running?.xy && running?.mirek !== undefined && Math.abs(mirekToShownKelvin(running.mirek) - mirekToShownKelvin(kelvinToContractMirek(kelvin))) <= 50}>
                {word} <span className="num">{kelvin} K</span>
              </button>
            ))}
          </div>
        </>
      )}
      {on && colour && (
        <>
          <h3 className="light-set-title">Colour</h3>
          <ColourBeads value={running?.xy ?? null} disabled={disabled} onPick={(xy) => onColour?.(xy)} onWhite={(k) => onWhite?.(k)} />
        </>
      )}
    </>
  );
}
