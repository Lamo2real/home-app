/**
 * A slow device steps down by itself (docs/LIVE-SUN.md "A slow device"): when the moving picture falls behind, it is drawn
 * with fewer points, then with a smaller shadow map and a shorter still view. A step that does not help is taken back, and
 * then it stays as it is: the picture never keeps changing under your eyes. Pure: it is told when frames come.
 */

/** Slower than this from frame to frame, ms, and the picture is behind (about 38 a second). */
const BEHIND_MS = 26;
/** A decision needs this many frames in a row, or this long. */
const FRAMES = 20;
const LONG_MS = 2500;
/** A step is worth keeping when it saves at least this share. */
const WORTH = 0.9;

/** So many still views given up, and the device is slow, not only busy: then it stays at its lowest step. */
const GIVE_UPS = 4;

export type PaceLevel = {
  /** The picture's points, against what the screen has. */
  points: number;
  /** The shadow map's side, against the full one's. */
  shadow: number;
  /** Pictures in the still view, against the full number. */
  still: number;
};
export const PACE: readonly PaceLevel[] = [
  { points: 1, shadow: 1, still: 1 }, { points: 0.75, shadow: 1, still: 0.75 }, { points: 0.62, shadow: 0.5, still: 0.5 }, { points: 0.5, shadow: 0.5, still: 0.375 },
];

/** The most points a picture has without a graphics card: a big screen's three million took four seconds and more. */
export const SOFT_POINTS = 1e6;
/** And while something moves there: a rough picture that follows you beats a fine one that is late. */
export const SOFT_MOVING = 3.5e5;
/** Points for each CSS px without a graphics card, on a canvas of `area` CSS px. */
export const softRatio = (ratio: number, area: number, moving: boolean) => Math.min(ratio, Math.sqrt((moving ? SOFT_MOVING : SOFT_POINTS) / area));

export class Pace {
  private times: number[] = [];
  private last = 0;
  private was = 0;
  private settled = false;
  /** Where it was before the still view was given up, how often that happened, and whether the shorter one after it came easily. */
  private before: { level: number; settled: boolean } | null = null;
  private givenUp = 0;
  private easy = false;
  /** The picture stands still and has every point the screen has, however slow the device: only what moves is drawn with fewer. */
  sharp = false;

  constructor(private readonly to: (level: PaceLevel) => void, public level = 0) {}

  /** A picture of something that moves starts to be drawn. */
  frame(now: number) {
    const dt = now - this.last;
    const first = !this.last;
    this.last = now;
    if (first || !(dt > 0) || this.settled) return;
    this.times.push(dt);
    const sum = this.times.reduce((a, b) => a + b, 0);
    if (this.times.length < FRAMES && !(sum > LONG_MS && this.times.length >= 3)) return;
    // The middle one: one long frame (a new room, a picture that arrives) is no reason.
    const middle = [...this.times].sort((a, b) => a - b)[this.times.length >> 1]!;
    this.times = [];
    if (this.was && middle > this.was * WORTH) {
      // The last step did not help: it is not the drawing that takes the time.
      this.settled = true;
      if (middle > BEHIND_MS) this.step(this.level - 1);
      return;
    }
    if (middle <= BEHIND_MS) { this.was = 0; return; }
    if (this.level >= PACE.length - 1) { this.settled = true; return; }
    this.was = middle;
    this.step(this.level + 1);
  }

  /** The picture stands still: the time until it moves again says nothing. */
  rest() {
    this.last = 0;
    // Too few to tell: a short move does not add up with the next one.
    if (this.times.length < 6) this.times = [];
  }

  /** The picture's points now, against what the screen has. */
  get points() { return this.sharp ? 1 : PACE[this.level]!.points; }

  /** A picture was drawn: it moves (false) or came to rest (true). True when it is to be drawn once more, with other points or shadows. */
  still(on: boolean): boolean {
    const was = this.points, back = this.easy ? this.before : null;
    this.sharp = on;
    if (back) {
      // The machine was only busy for a while. The picture is another one anyway: from here on it is drawn as it was before that.
      this.fix(back.level);
      this.settled = back.settled; this.times = [];
    }
    return !!back || this.points !== was;
  }

  /** From now on it stays at this level, whatever comes. */
  fix(level: number) { this.before = null; this.easy = false; this.settled = true; this.step(level); }

  /** The still view found the device far too slow. Not for good the first times: a machine may only have been busy (`finished`). */
  worst() {
    const before = ++this.givenUp < GIVE_UPS ? (this.before ?? { level: this.level, settled: this.settled }) : null;
    this.fix(PACE.length - 1);
    this.before = before;
  }

  /** A still view is finished; `easily`: its pictures came quickly. After one that was given up it is as it was before, from the next picture on. */
  finished(easily: boolean) {
    this.easy = easily && !!this.before;
    if (easily && !this.before) this.givenUp = 0;
  }

  private step(level: number) {
    if (level === this.level || level < 0) return;
    this.level = level;
    this.to(PACE[level]!);
  }
}

/**
 * A phone, however quick it is: a page that holds too much graphics memory is closed by the phone, so there the light makes do with
 * smaller maps and pictures (docs/LIVE-SUN.md "Graphics memory"). By the screen's shorter side, so it stays one when it is turned.
 */
export function smallScreen(): boolean {
  const s = typeof screen === 'undefined' ? null : screen, side = s ? Math.min(s.width, s.height) : 0;
  return side > 0 && side < 600;
}
