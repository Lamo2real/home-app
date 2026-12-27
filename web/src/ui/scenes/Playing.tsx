/** A Hue scene that is moving (docs/MODES.md "Moving scenes", D13): how fast, and Stop. Nothing on it moves by itself. */
import { Square, Waves } from 'lucide-react';
import type { HueScene } from '../../../../shared/contract';

export const SPEEDS = [['Slow', 0.2], ['Normal', 0.5], ['Fast', 0.9]] as const;
export const speedWord = (speed: number | undefined): string =>
  SPEEDS.reduce((a, b) => (Math.abs(b[1] - (speed ?? 0.5)) < Math.abs(a[1] - (speed ?? 0.5)) ? b : a))[0];

export function Playing({ scene, onSpeed, onStop }: { scene: HueScene; onSpeed: (speed: number) => void; onStop: () => void }) {
  return (
    <section className="plate playing" aria-label={`${scene.name} is moving`}>
      <p className="playing-name"><Waves size={20} aria-hidden="true" /> {scene.name} is moving</p>
      <div className="segmented scene-seg" role="group" aria-label="How fast">
        {SPEEDS.map(([word, speed]) => <button type="button" key={word} className="seg" aria-pressed={speedWord(scene.speed) === word} onClick={() => onSpeed(speed)}>{word}</button>)}
      </div>
      <button type="button" className="btn" onClick={onStop}><Square size={16} aria-hidden="true" /> Stop</button>
    </section>
  );
}
