/** Your steps while you walk (docs/WALK.md "Steps you hear"; src/lib/footsteps.ts). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { floorUnder, playStep, resetFootstepsForTests, setStepsOn, STEP_SOUNDS, stepsOn, type StepFloor } from '../src/lib/footsteps';
import { RECIPES, resetSoundForTests, setSoundSettings } from '../src/lib/sound';
import { memoryStorage } from './fake-provider';

const layout = demo as unknown as HomeLayout, FLOORS = Object.keys(STEP_SOUNDS) as StepFloor[];

/** Writes down each node, and refuses what would be heard as another sound of the app's (e2e counts those by setValueAtTime). */
class Param { value = 0; to: number[] = []; setTargetAtTime(v: number) { this.to.push(v); } setValueAtTime() { throw new Error('not here'); } }
class Node { out: unknown[] = []; connect<T>(n: T) { this.out.push(n); return n; } }
const made: { gains: (Node & { gain: Param })[]; starts: number; contexts: number } = { gains: [], starts: 0, contexts: 0 };
let state = 'running';
class FakeContext {
  state = state; currentTime = 5; sampleRate = 8000; destination = {};
  constructor() { made.contexts++; }
  resume() { return Promise.resolve(); }
  createGain() { const g = Object.assign(new Node(), { gain: new Param() }); made.gains.push(g); return g; }
  createStereoPanner() { return Object.assign(new Node(), { pan: new Param() }); }
  private source() { return Object.assign(new Node(), { frequency: new Param(), start() { made.starts++; }, stop() {} }); }
  createOscillator() { return this.source(); }
  createBufferSource() { return Object.assign(this.source(), { buffer: null }); }
  createBiquadFilter() { return Object.assign(new Node(), { type: '', frequency: new Param(), Q: new Param() }); }
  createBuffer(_: number, n: number) { return { getChannelData: () => new Float32Array(n) }; }
}
/** How loud one step is at most: its overall gain times its loudest part. */
const loudest = (floor: StepFloor, run = false, random = () => 1) => { made.gains = []; playStep(floor, run, false, random); const [all, ...parts] = made.gains; return all ? all.gain.value * Math.max(...parts.map((p) => p.gain.to[0]!)) : 0; };

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('AudioContext', FakeContext);
  Object.assign(made, { gains: [], starts: 0, contexts: 0 });
  state = 'running';
  resetSoundForTests();
  resetFootstepsForTests();
});
afterEach(() => vi.unstubAllGlobals());

describe('what is under a foot', () => {
  it('the floor of the room you are in; a rug is soft wherever it lies, only where it lies', () => {
    const room = (id: string) => layout.rooms.find((r) => r.id === id)!.floor;
    expect(floorUnder(layout, 'bath', [2.8, 2.4])).toBe(room('bath'));
    expect(floorUnder(layout, 'living', [-3, -1.6])).toBe('carpet');
    expect(floorUnder(layout, 'living', [-1, -0.4])).toBe(room('living'));
    expect(floorUnder(layout, null, [90, 90])).toBe('wood');
  });
  it('a rug turned round is as soft along its own length', () => {
    const turned: HomeLayout = { ...layout, furniture: [{ id: 'r', kind: 'rug', roomId: 'living', position: [0, 0, 0], size: [3, 0.01, 1], rotation: 90 }] };
    expect([floorUnder(turned, 'living', [0, 1.4]), floorUnder(turned, 'living', [1.4, 0])]).toEqual(['carpet', layout.rooms.find((r) => r.id === 'living')!.floor]);
  });
});

describe('a step', () => {
  it('has its own sound on every floor, always much quieter than a click', () => {
    expect(FLOORS.sort()).toEqual(['carpet', 'stone', 'tile', 'wood']);
    setSoundSettings({ volume: 100 });
    for (const f of FLOORS) { const v = loudest(f, true); expect(v, f).toBeGreaterThan(0.02); expect(v, f).toBeLessThan(RECIPES.success[0]!.gain / 2); }
    expect(STEP_SOUNDS.tile.sole.hz).toBeGreaterThan(STEP_SOUNDS.wood.sole.hz);
    expect(STEP_SOUNDS.wood.sole.hz).toBeGreaterThan(STEP_SOUNDS.carpet.sole.hz);
  });
  it('no two are quite alike, and running is louder', () => {
    expect(loudest('wood', false, () => 0)).toBeLessThan(loudest('wood', false, () => 1));
    expect(loudest('wood', true, () => 0.5)).toBeGreaterThan(loudest('wood', false, () => 0.5));
  });
  it('follows the app’s sounds: as loud as they are, and not at all when they are off', () => {
    setSoundSettings({ volume: 100 });
    const full = loudest('wood', false, () => 0.5);
    setSoundSettings({ volume: 50 });
    expect(loudest('wood', false, () => 0.5)).toBeCloseTo(full / 4, 6);
    setSoundSettings({ on: false });
    expect(loudest('wood')).toBe(0);
    expect(made.starts).toBe(4); // two steps, two parts each
  });
  it('has a switch of its own, remembered', () => {
    expect(stepsOn()).toBe(true);
    setStepsOn(false);
    expect(loudest('wood')).toBe(0);
    expect(made.contexts).toBe(0);
    resetFootstepsForTests();
    expect(stepsOn()).toBe(false);
    setStepsOn(true);
    expect(loudest('wood')).toBeGreaterThan(0);
  });
  it('is dropped, not kept for later, while the browser holds sounds back; and never breaks a walk', () => {
    state = 'suspended';
    playStep('wood');
    expect(made.starts).toBe(0);
    vi.stubGlobal('AudioContext', class { constructor() { throw new Error('none'); } });
    resetSoundForTests();
    expect(() => playStep('tile')).not.toThrow();
  });
});
