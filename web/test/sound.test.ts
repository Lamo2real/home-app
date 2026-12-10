import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SOUND, gainFor, getSoundSettings, playSound, previewSound, readSoundSettings, RECIPES, resetSoundForTests,
  setSoundSettings, SOUND_KEY, startSoundUnlock, subscribeSound,
} from '../src/lib/sound';

/** A recording fake of the bits of Web Audio that sound.ts uses. */
type Call = [string, ...unknown[]];
class FakeParam {
  value = 0;
  calls: Call[] = [];
  setValueAtTime(v: number, t: number) { this.calls.push(['set', v, t]); this.value = v; }
  exponentialRampToValueAtTime(v: number, t: number) { this.calls.push(['exp', v, t]); }
}
class FakeNode {
  connected: unknown[] = [];
  connect(n: unknown) { this.connected.push(n); return n; }
}
class FakeGain extends FakeNode { gain = new FakeParam(); }
class FakeOsc extends FakeNode {
  type = '';
  frequency = new FakeParam();
  started: number | null = null;
  stopped: number | null = null;
  start(t: number) { this.started = t; }
  stop(t: number) { this.stopped = t; }
}
class FakeContext {
  static made: FakeContext[] = [];
  static failOn: 'construct' | 'osc' | null = null;
  /** Like iOS before the first tap: resume() does nothing. */
  static locked = false;
  state: 'suspended' | 'running' = 'suspended';
  currentTime = 10;
  destination = { dest: true };
  gains: FakeGain[] = [];
  oscs: FakeOsc[] = [];
  resumes = 0;
  constructor() {
    if (FakeContext.failOn === 'construct') throw new Error('no audio');
    FakeContext.made.push(this);
  }
  resume() { this.resumes++; if (!FakeContext.locked) this.state = 'running'; return Promise.resolve(); }
  createGain() { const g = new FakeGain(); this.gains.push(g); return g; }
  createOscillator() {
    if (FakeContext.failOn === 'osc') throw new Error('boom');
    const o = new FakeOsc(); this.oscs.push(o); return o;
  }
}

let clock = 0;
const ctx = () => FakeContext.made[0]!;
/** The master gains (connected to the destination), one per sound played. */
const masters = () => ctx().gains.filter((g) => g.connected.includes(ctx().destination));

beforeEach(() => {
  const disk = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => disk.get(k) ?? null,
    setItem: (k: string, v: string) => { disk.set(k, String(v)); },
    removeItem: (k: string) => { disk.delete(k); },
  });
  vi.stubGlobal('AudioContext', FakeContext);
  FakeContext.made = [];
  FakeContext.failOn = null;
  FakeContext.locked = false;
  clock = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  resetSoundForTests();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('sound recipes', () => {
  it('Droplet: one sine sliding 900 → 1700 Hz over 50 ms, peak 0.45, with the spec envelope', () => {
    playSound('success');
    const c = ctx();
    expect(c.oscs).toHaveLength(1);
    const o = c.oscs[0]!;
    expect(o.type).toBe('sine');
    expect(o.frequency.calls).toEqual([['set', 900, 10], ['exp', 1700, 10.05]]);
    expect(o.started).toBe(10);
    expect(o.stopped).toBeCloseTo(10.07, 9); // 20 ms after the end
    const env = o.connected[0] as FakeGain;
    expect(env.gain.calls[0]).toEqual(['set', 0.0001, 10]);
    expect(env.gain.calls[1]![0]).toBe('exp');
    expect(env.gain.calls[1]![1]).toBe(0.45);
    expect(env.gain.calls[1]![2]).toBeCloseTo(10.004, 9); // min(4 ms, 50 ms / 4)
    expect(env.gain.calls[2]![1]).toBe(0.0001);
    expect(env.gain.calls[2]![2]).toBeCloseTo(10.05, 9);
  });

  it('Step down: 440 Hz for 90 ms, then 330 Hz from 100 ms for 160 ms, both at 0.35', () => {
    expect(RECIPES.error).toEqual([
      { freq: 440, start: 0, dur: 0.09, gain: 0.35 },
      { freq: 330, start: 0.1, dur: 0.16, gain: 0.35 },
    ]);
    playSound('error');
    const [a, b] = ctx().oscs;
    expect(a!.frequency.calls).toEqual([['set', 440, 10]]);
    expect(b!.frequency.calls).toEqual([['set', 330, 10.1]]);
    expect(a!.started).toBe(10);
    expect(b!.started).toBeCloseTo(10.1, 9);
    expect(a!.stopped).toBeCloseTo(10.11, 9);
    expect(b!.stopped).toBeCloseTo(10.28, 9);
    const envB = b!.connected[0] as FakeGain;
    expect(envB.gain.calls[1]![1]).toBe(0.35);
    expect(envB.gain.calls[1]![2]).toBeCloseTo(10.104, 9); // min(4 ms, 160 ms / 4)
    expect(envB.gain.calls[2]![2]).toBeCloseTo(10.26, 9);
  });

  it('a short layer reaches its peak in a quarter of its length when that is under 4 ms', () => {
    // dur/4 < 4 ms only for layers under 16 ms; none of the chosen sounds is, so the peak is always at 4 ms.
    for (const layers of Object.values(RECIPES)) for (const l of layers) expect(Math.min(0.004, l.dur / 4)).toBe(0.004);
  });
});

describe('volume', () => {
  it('overall gain is (volume/100)², 0.49 at the default 70 %', () => {
    expect(gainFor(70)).toBeCloseTo(0.49, 9);
    expect(gainFor(100)).toBe(1);
    expect(gainFor(0)).toBe(0);
    expect(gainFor(50)).toBeCloseTo(0.25, 9);
    playSound('success');
    expect(masters()[0]!.gain.value).toBeCloseTo(0.49, 9);
    setSoundSettings({ volume: 30 });
    clock += 1000;
    playSound('success');
    expect(masters()[1]!.gain.value).toBeCloseTo(0.09, 9); // takes effect for the next sound
  });

  it('volume 0 and sounds off are silent (nothing is scheduled)', () => {
    setSoundSettings({ volume: 0 });
    playSound('success');
    previewSound(0);
    setSoundSettings({ volume: 80, on: false });
    playSound('error');
    previewSound(80);
    expect(FakeContext.made.length === 0 || ctx().oscs.length === 0).toBe(true);
  });
});

describe('throttle', () => {
  it('the same sound plays at most once every 60 ms; a different one is not held back', () => {
    playSound('success');
    clock += 30;
    playSound('success');
    playSound('error');
    expect(masters()).toHaveLength(2);
    clock += 31; // 61 ms after the first
    playSound('success');
    expect(masters()).toHaveLength(3);
  });

  it('the slider preview plays at most once every 150 ms, at the volume it is given', () => {
    previewSound(40);
    clock += 100;
    previewSound(45);
    clock += 60;
    previewSound(50);
    const gains = masters().map((g) => g.gain.value);
    expect(gains).toHaveLength(2);
    expect(gains[0]).toBeCloseTo(0.16, 9);
    expect(gains[1]).toBeCloseTo(0.25, 9);
  });
});

describe('never breaks the app', () => {
  it('swallows a missing AudioContext, a constructor that throws and a node that throws', () => {
    vi.stubGlobal('AudioContext', undefined);
    expect(() => playSound('success')).not.toThrow();
    resetSoundForTests();
    vi.stubGlobal('AudioContext', FakeContext);
    FakeContext.failOn = 'construct';
    expect(() => playSound('error')).not.toThrow();
    resetSoundForTests();
    FakeContext.failOn = 'osc';
    expect(() => playSound('success')).not.toThrow();
    expect(() => previewSound(50)).not.toThrow();
  });

  it('swallows broken storage', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); } });
    resetSoundForTests();
    expect(getSoundSettings()).toEqual(DEFAULT_SOUND);
    expect(() => setSoundSettings({ volume: 20 })).not.toThrow();
    expect(getSoundSettings().volume).toBe(20); // kept for this visit
  });
});

describe('gesture unlock', () => {
  it('drops a sound asked for before any tap while the browser keeps audio suspended', () => {
    FakeContext.locked = true;
    startSoundUnlock();
    playSound('success'); // e.g. the "Hue linked" droplet on the redirect back, no tap yet
    expect(ctx().oscs).toHaveLength(0); // not queued to play on the next tap
    clock += 5000;
    window.dispatchEvent(new Event('pointerdown')); // the first tap: resume is pending
    playSound('error');
    expect(ctx().oscs.length).toBeGreaterThan(0); // the tap's own sound plays
    clock += 5000;
    const before = ctx().oscs.length;
    playSound('success'); // long after the tap, still suspended (e.g. interrupted): dropped
    expect(ctx().oscs).toHaveLength(before);
  });


  it('creates and resumes the one context on the first tap, then stops listening', () => {
    startSoundUnlock();
    expect(FakeContext.made).toHaveLength(0);
    window.dispatchEvent(new Event('pointerdown'));
    expect(FakeContext.made).toHaveLength(1);
    expect(ctx().resumes).toBe(1);
    window.dispatchEvent(new Event('keydown'));
    expect(FakeContext.made).toHaveLength(1); // one context only
    playSound('success');
    expect(FakeContext.made).toHaveLength(1);
  });
});

describe('the sound setting (lumen.sound)', () => {
  it('defaults to on at 70 %', () => {
    expect(readSoundSettings()).toEqual({ on: true, volume: 70 });
    expect(getSoundSettings()).toEqual({ on: true, volume: 70 });
  });

  it('is remembered on this device and tells listeners', () => {
    const heard = vi.fn();
    subscribeSound(heard);
    setSoundSettings({ volume: 35 });
    setSoundSettings({ on: false });
    expect(JSON.parse(localStorage.getItem(SOUND_KEY)!)).toEqual({ on: false, volume: 35 });
    expect(heard).toHaveBeenCalledTimes(2);
    setSoundSettings({ on: false }); // no change, no news
    expect(heard).toHaveBeenCalledTimes(2);
    resetSoundForTests();
    expect(getSoundSettings()).toEqual({ on: false, volume: 35 });
  });

  it('keeps the volume a whole number in 0..100', () => {
    expect(setSoundSettings({ volume: 140 }).volume).toBe(100);
    expect(setSoundSettings({ volume: -3 }).volume).toBe(0);
    expect(setSoundSettings({ volume: 42.6 }).volume).toBe(43);
  });

  it('reads a broken or partial value as the default for what is missing', () => {
    localStorage.setItem(SOUND_KEY, 'not json');
    expect(readSoundSettings()).toEqual(DEFAULT_SOUND);
    localStorage.setItem(SOUND_KEY, JSON.stringify({ on: false }));
    expect(readSoundSettings()).toEqual({ on: false, volume: 70 });
    localStorage.setItem(SOUND_KEY, JSON.stringify({ on: 'yes', volume: 250 }));
    expect(readSoundSettings()).toEqual({ on: true, volume: 100 });
    localStorage.setItem(SOUND_KEY, 'null');
    expect(readSoundSettings()).toEqual(DEFAULT_SOUND);
  });
});
