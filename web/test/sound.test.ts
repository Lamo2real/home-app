import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SOUND, gainFor, getSoundSettings, newPress, playSound, previewSound, readSoundSettings, RECIPES, resetSoundForTests,
  setSoundSettings, SOUND_KEY, startClickSounds, startSoundUnlock, subscribeSound,
} from '../src/lib/sound';
import { memoryStorage } from './fake-provider';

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
  disconnect() { this.connected = []; }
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
class FakeNoise extends FakeNode { buffer: unknown = null; start() {} stop() {} }
class FakeBand extends FakeNode { type = ''; frequency = new FakeParam(); Q = new FakeParam(); }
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
  bands: FakeBand[] = [];
  sampleRate = 48_000;
  createBuffer(_: number, length: number) { return { length, getChannelData: () => new Float32Array(length) }; }
  createBufferSource() { return new FakeNoise(); }
  createBiquadFilter() { const b = new FakeBand(); this.bands.push(b); return b; }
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
  vi.stubGlobal('localStorage', memoryStorage());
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
  it('Screen Tap: 1200 Hz for 35 ms with 12 ms of noise at 3000 Hz, starting 20 ms after it is asked for', () => {
    playSound('success');
    const c = ctx(), o = c.oscs[0]!;
    expect(c.oscs).toHaveLength(1);
    expect(o.type).toBe('sine');
    expect(o.frequency.calls).toEqual([['set', 1200, 10.02]]);
    expect(o.started).toBe(10.02);
    expect(o.stopped).toBeCloseTo(10.075, 9);
    const env = (o.connected[0] as FakeGain).gain.calls;
    expect(env.map((x) => x[1])).toEqual([0.0001, 0.5, 0.0001]);
    expect(env[1]![2]).toBeCloseTo(10.022, 9);
    expect(env[2]![2]).toBeCloseTo(10.055, 9);
    expect(c.bands.map((b) => [b.type, b.frequency.value, b.Q.value])).toEqual([['bandpass', 3000, 2]]);
  });

  it('Double Buzz: a square tone at 150 Hz, twice', () => {
    playSound('error');
    const [a, b] = ctx().oscs;
    expect([a!.type, b!.type]).toEqual(['square', 'square']);
    expect(a!.started).toBeCloseTo(10.02, 9);
    expect(b!.started).toBeCloseTo(10.13, 9);
    expect(RECIPES.error.map((l) => [l.freq, l.dur, l.gain])).toEqual([[150, 0.08, 0.3], [150, 0.1, 0.3]]);
  });
});

describe('every click, from one place', () => {
  let stop = () => {};
  beforeEach(() => { stop = startClickSounds(); });
  afterEach(() => { stop(); document.body.innerHTML = ''; });
  const put = (html: string) => { document.body.innerHTML = html; return document.body.querySelector<HTMLElement>('[data-it]')!; };
  /** What is still to be heard, by its first layer's tone: a sound taken back is not there. */
  const heard = () => (FakeContext.made.length ? ctx().oscs.filter((o) => (o.connected[0] as FakeGain).connected.some((m) => masters().includes(m as FakeGain))) : [])
    .map((o) => o.frequency.calls[0]![1]);

  it.each([
    '<button data-it>x</button>', '<button><b data-it>x</b></button>', '<a href="#x" data-it>x</a>', '<div role="tab" data-it>x</div>',
    '<div role="menuitem" data-it>x</div>', '<details><summary data-it>x</summary></details>', '<input type="checkbox" data-it>', '<label data-it>x<input type="checkbox"></label>',
  ])('%s: one tap', (html) => {
    put(html).click();
    expect(heard()).toEqual([1200]);
  });

  it.each(['<p data-it>x</p>', '<input type="range" data-it>', '<input data-it>', '<label data-it>Name<input></label>'])('%s: nothing', (html) => {
    put(html).click();
    expect(heard()).toEqual([]);
  });

  it('is heard where the app stops the event, too', () => {
    const b = put('<button data-it>x</button>');
    b.addEventListener('click', (e) => e.stopPropagation());
    b.click();
    expect(heard()).toEqual([1200]);
  });

  it('a click that works says so once, also when the answer comes a little later', () => {
    const b = put('<button data-it>x</button>');
    b.addEventListener('click', () => playSound('success'));
    b.click();
    clock += 700;
    playSound('success');
    expect(heard()).toEqual([1200]);
    // The next press is another action: here a drag on the Plan, which is no click.
    b.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    playSound('success');
    expect(heard()).toEqual([1200, 1200]);
  });

  it('a click that fails straight away is only the buzz; one that fails later is a tap, then the buzz', () => {
    const b = put('<button data-it>x</button>');
    b.addEventListener('click', () => playSound('error'), { once: true });
    b.click();
    expect(heard()).toEqual([150, 150]);
    clock += 1000;
    newPress();
    b.click();
    clock += 400;
    playSound('error');
    expect(heard()).toEqual([150, 150, 1200, 150, 150]);
  });

  it('refused while the button went down (a field left with a value that can\'t be used): only the buzz, and the next press taps again', () => {
    const b = put('<button data-it>x</button>');
    const down = () => b.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    down();
    playSound('error');
    clock += 90;
    b.click();
    playSound('success');
    expect(heard()).toEqual([150, 150]);
    clock += 300;
    down();
    b.click();
    expect(heard()).toEqual([150, 150, 1200]);
  });

  it('a press on a game controller, and a file that was picked, are actions of their own', () => {
    put('<button data-it>x</button>').click();
    clock += 300;
    newPress();
    playSound('success');
    clock += 300;
    put('<input type="file" data-it>').click();
    clock += 300;
    document.querySelector('input')!.dispatchEvent(new Event('change', { bubbles: true }));
    playSound('success');
    expect(heard()).toEqual([1200, 1200, 1200, 1200]);
  });

  it('what is pressed but is no control by itself is marked', () => {
    put('<svg><g data-press="" data-it></g></svg>').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(heard()).toEqual([1200]);
  });

  it('greyed out: the buzz, from the press (the browser sends no click), and not when the finger slid away', () => {
    const b = put('<button disabled data-it>x</button>');
    const at = (type: string, x: number) => b.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x }));
    at('pointerdown', 5); at('pointerup', 60);
    expect(heard()).toEqual([]);
    at('pointerdown', 5); at('pointerup', 6);
    expect(heard()).toEqual([150, 150]);
    clock += 1000;
    put('<a href="#x" aria-disabled="true" data-it>x</a>').click();
    expect(heard()).toHaveLength(4);
  });

  it('a form the browser refuses buzzes; choosing in a drop-down taps', () => {
    put('<input required data-it>').dispatchEvent(new Event('invalid'));
    expect(heard()).toEqual([150, 150]);
    newPress();
    put('<select data-it><option>a</option></select>').dispatchEvent(new Event('change', { bubbles: true }));
    expect(heard()).toEqual([150, 150, 1200]);
  });

  it('switching sounds off is quiet, and switching them on says so', () => {
    const b = put('<button data-it>x</button>');
    b.addEventListener('click', () => { const on = !getSoundSettings().on; setSoundSettings({ on }); if (on) playSound('success'); });
    b.click();
    expect(heard()).toEqual([]);
    clock += 1000;
    b.click();
    expect(heard()).toEqual([1200]);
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
  it('the same sound plays at most once every 60 ms; a failure is not held back and takes its place', () => {
    playSound('success');
    clock += 30;
    playSound('success');
    playSound('error');
    expect(masters()).toHaveLength(1);
    expect((ctx().oscs.at(-1)!).type).toBe('square');
    clock += 31; // 61 ms after the first
    playSound('success');
    expect(masters()).toHaveLength(2);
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
    playSound('success'); // e.g. the "Hue linked" tap on the redirect back, no tap yet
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


  it('comes back after a phone call: an interrupted context is resumed by the next sound', () => {
    playSound('success');
    clock += 1000;
    (ctx() as { state: string }).state = 'interrupted';
    playSound('success');
    expect(ctx().state).toBe('running');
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
