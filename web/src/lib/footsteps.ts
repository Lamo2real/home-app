/**
 * Your steps while you walk (docs/WALK.md "Steps you hear"): one short, soft sound as each foot comes down, by the floor
 * under it. Made live with Web Audio like the click sounds (lib/sound.ts), always much quieter than those, and only when
 * the app's sounds are on. They have a switch of their own, kept on this device.
 */
import { useSyncExternalStore } from 'react';
import type { HomeLayout, LayoutRoom } from '../../../shared/contract';
import { furnitureSize } from './catalog';
import type { Point } from './layout-edit';
import { soundOut } from './sound';
import { readItem, writeItem } from './storage';

export type StepFloor = NonNullable<LayoutRoom['floor']>;

/** What is under a foot: a rug is as soft as a carpet, whatever it lies on. */
export function floorUnder(layout: HomeLayout, roomId: string | null, pos: Point): StepFloor {
  const onIt = (f: HomeLayout['furniture'][number]) => {
    const a = ((f.rotation ?? 0) * Math.PI) / 180, x = pos[0] - f.position[0], z = pos[1] - f.position[2], [w, , d] = furnitureSize(f);
    return Math.abs(x * Math.cos(a) - z * Math.sin(a)) <= w / 2 && Math.abs(x * Math.sin(a) + z * Math.cos(a)) <= d / 2;
  };
  if (layout.furniture.some((f) => f.kind === 'rug' && onIt(f))) return 'carpet';
  return layout.rooms.find((r) => r.id === roomId)?.floor ?? 'wood';
}

/**
 * A step's two parts. The heel: a low note (Hz), how loud and how fast it is gone (s). The sole: noise round a pitch,
 * wide (`q` small) or narrow. A sound is gone after about five times its `gone`.
 */
export type StepSound = { heel: { hz: number; gain: number; gone: number }; sole: { hz: number; q: number; gain: number; gone: number } };
export const STEP_SOUNDS: Record<StepFloor, StepSound> = {
  wood: { heel: { hz: 96, gain: 0.12, gone: 0.022 }, sole: { hz: 420, q: 0.8, gain: 0.07, gone: 0.014 } },
  tile: { heel: { hz: 150, gain: 0.05, gone: 0.012 }, sole: { hz: 1900, q: 0.9, gain: 0.055, gone: 0.007 } },
  stone: { heel: { hz: 118, gain: 0.07, gone: 0.014 }, sole: { hz: 1150, q: 0.7, gain: 0.05, gone: 0.01 } },
  carpet: { heel: { hz: 74, gain: 0.045, gone: 0.02 }, sole: { hz: 260, q: 0.5, gain: 0.045, gone: 0.026 } },
};
/** No two steps are quite alike: this much louder or softer, higher or lower. Running, they are this much louder. */
const VARY = { loud: 0.18, pitch: 0.06, run: 1.35 } as const;
/** A sound comes in this fast, s: no click. */
const IN = 0.0015, HOLD = 0.006;

// ---------- the switch ----------

const KEY = 'lumen.footsteps';
let on: boolean | null = null;
const listeners = new Set<() => void>();
export const stepsOn = () => (on ??= readItem(KEY) !== 'off');
export function setStepsOn(v: boolean) { on = v; writeItem(KEY, v ? 'on' : 'off'); listeners.forEach((l) => l()); }
export const useStepsOn = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, stepsOn, stepsOn);

// ---------- the sound ----------

let noise: { ac: BaseAudioContext; buffer: AudioBuffer } | null = null;
/** A quarter of a second of noise, made once. */
function hiss(ac: BaseAudioContext): AudioBuffer {
  if (noise?.ac === ac) return noise.buffer;
  const buffer = ac.createBuffer(1, Math.ceil(ac.sampleRate / 4), ac.sampleRate), d = buffer.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  noise = { ac, buffer };
  return buffer;
}

/** One step, now. `left`: a little to that side. Never throws; silent when the app's sounds or the steps are off. */
export function playStep(floor: StepFloor, run = false, left = false, random: () => number = Math.random): void {
  try {
    if (!stepsOn()) return;
    const out = soundOut();
    if (!out) return;
    const { ac, gain } = out, { heel, sole } = STEP_SOUNDS[floor], t0 = ac.currentTime + 0.004;
    const by = (n: number) => 1 + (random() * 2 - 1) * n, loud = gain * by(VARY.loud) * (run ? VARY.run : 1), pitch = by(VARY.pitch);
    const master = ac.createGain();
    master.gain.value = loud;
    if (ac.createStereoPanner) { const side = ac.createStereoPanner(); side.pan.value = left ? -0.12 : 0.12; master.connect(side).connect(ac.destination); } else master.connect(ac.destination);
    const part = (from: AudioScheduledSourceNode, last: AudioNode, peak: number, gone: number, until: number) => {
      const g = ac.createGain();
      g.gain.value = 0;
      g.gain.setTargetAtTime(peak, t0, IN);
      g.gain.setTargetAtTime(0, t0 + HOLD, gone);
      last.connect(g).connect(master);
      from.start(t0);
      from.stop(t0 + until);
    };
    const osc = ac.createOscillator();
    osc.frequency.value = heel.hz * pitch;
    part(osc, osc, heel.gain, heel.gone, HOLD + heel.gone * 7);
    const src = ac.createBufferSource(), filter = ac.createBiquadFilter();
    src.buffer = hiss(ac);
    filter.type = 'bandpass';
    filter.frequency.value = sole.hz * pitch;
    filter.Q.value = sole.q;
    src.connect(filter);
    part(src, filter, sole.gain, sole.gone, Math.min(0.24, HOLD + sole.gone * 7));
  } catch { /* sound never breaks the app */ }
}

/** Test hook: forgets the switch and the noise. */
export function resetFootstepsForTests() { on = null; noise = null; listeners.clear(); }
