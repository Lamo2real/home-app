import { Volume2, VolumeX } from 'lucide-react';
import { useId } from 'react';
import { playSound, previewSound, setSoundSettings, useSoundSettings } from '../../lib/sound';
import { useHeading } from './headings';

/**
 * Settings → Me → Sounds (docs/SOUNDS-AND-CURSOR.md): a big on/off switch, a volume slider (0–100 %,
 * steps of 5, previews the success sound while it moves) and a button to hear each sound. Kept on
 * this device; the next sound uses it at once.
 */
export function SoundSettings() {
  const H = useHeading();
  const { on, volume } = useSoundSettings();
  const id = useId();
  const labelId = `${id}-label`;

  const toggle = () => {
    const next = !on;
    setSoundSettings({ on: next });
    // Turning sounds on says so with a sound; turning them off is quiet.
    if (next) playSound('success');
  };

  return (
    <section className="panel set-card sound-card" aria-labelledby={`${id}-h`}>
      <H className="section-title" id={`${id}-h`}>Sounds</H>
      <p className="set-help">A soft click when something works, and a low beep when it doesn’t.</p>

      <button type="button" className="sound-toggle" role="switch" aria-checked={on} onClick={toggle}>
        {on ? <Volume2 size={22} aria-hidden="true" /> : <VolumeX size={22} aria-hidden="true" />}
        <span className="sound-toggle-text">
          <span className="sound-toggle-name">Play sounds</span>
          <span className="sound-toggle-state">{on ? 'On' : 'Off'}</span>
        </span>
        <span className="switch" aria-hidden="true" data-on={on} />
      </button>

      <div className="sound-more" data-off={!on} inert={!on} aria-disabled={!on || undefined}>
        <div className="sound-volume-head">
          <label className="set-label" id={labelId} htmlFor={`${id}-vol`}>How loud</label>
          <output className="sound-volume-value num" htmlFor={`${id}-vol`} aria-hidden="true">{volume} %</output>
        </div>
        <input
          id={`${id}-vol`} className="sound-slider" type="range" min={0} max={100} step={5} value={volume}
          disabled={!on} aria-valuetext={`${volume} %`}
          style={{ ['--fill' as string]: `calc(20px + (100% - 40px) * ${volume / 100})` }}
          onChange={(e) => {
            const v = Number(e.target.value);
            setSoundSettings({ volume: v });
            previewSound(v);
          }}
        />
        <div className="set-actions sound-samples">
          <button type="button" className="btn" disabled={!on} onClick={() => playSound('success')}>Hear the “it worked” sound</button>
          <button type="button" className="btn" disabled={!on} onClick={() => playSound('error')}>Hear the “oops” sound</button>
        </div>
      </div>
    </section>
  );
}
