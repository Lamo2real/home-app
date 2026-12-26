/**
 * Saving your place does the rest (docs/BUILDING.md "Saving your place"): after the press that saves where the home is,
 * the map is asked for the buildings round it; where the house can't be told for sure the owner taps theirs; then only the
 * floors and the walls' colour are asked, the building is saved, and the street round it is fetched. North is never touched.
 * The rules are pure; `PlaceFinder` runs them with whatever it is given, so tests run it with fakes.
 */
import type { Building, LayoutRoom, Site } from '../../../shared/contract';
import {
  BuildingSearchError, buildingFrom, DEFAULT_LEVELS, homeMiddle, levelsOf, moveHome, planToEnu, pointInRing,
  type BuildingCandidate, type P2,
} from './building';

/** Outlines this close share a wall: parts of one house, or neighbours built against it. */
const TOUCH_M = 0.6;
/** A lone building this close to the pin is taken as the home's without asking. */
const SURE_M = 10;
/** With the pin in no building, those this much further off than the nearest are offered too. */
const ALSO_M = 15;

/** How far `p` is from the outline's edge; 0 inside it. */
export function metresOff(p: P2, ring: P2[]): number {
  if (pointInRing(p, ring)) return 0;
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!, dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
  }
  return best;
}

const touching = (a: P2[], b: P2[]) => a.some((p) => metresOff(p, b) <= TOUCH_M) || b.some((p) => metresOff(p, a) <= TOUCH_M);

export type Choices = {
  /** The buildings the home may be in. */
  choices: BuildingCandidate[];
  /** Only one can be meant: no need to ask. */
  sure: boolean;
  /** They are built against each other: the parts of one house, as the map holds it. */
  parts: boolean;
};

/** What "which one is yours?" offers, from the buildings found round the pin (metres around it). */
export function houseChoices(found: BuildingCandidate[]): Choices {
  if (!found.length) return { choices: [], sure: false, parts: false };
  const off = new Map(found.map((c) => [c, metresOff([0, 0], c.ring)]));
  const near = [...found].sort((a, b) => off.get(a)! - off.get(b)!);
  const first = near[0]!, nearest = off.get(first)!;
  const joined = near.filter((c) => c !== first && touching(c.ring, first.ring));
  const also = nearest > 0 ? near.filter((c) => c !== first && !joined.includes(c) && off.get(c)! <= nearest + ALSO_M) : [];
  const choices = [first, ...joined, ...also];
  return { choices, sure: choices.length === 1 && nearest <= SURE_M, parts: joined.length > 0 && !also.length };
}

/** The middle of an outline's corners. */
export const centreOf = (ring: P2[]): P2 => [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];

const WAYS = ['northern', 'north-eastern', 'eastern', 'south-eastern', 'southern', 'south-western', 'western', 'north-western'];

/** "The southern part", "The eastern building": where each choice lies among them, which a person can check out of the window. */
export function choiceNames(choices: BuildingCandidate[], parts: boolean): string[] {
  const what = parts ? 'part' : 'building';
  if (choices.length === 1) return [`This ${what}`];
  const centres = choices.map((c) => centreOf(c.ring)), mid = centreOf(centres);
  const names = centres.map(([e, n]) => `The ${WAYS[Math.round(((Math.atan2(e - mid[0], n - mid[1]) * 180) / Math.PI + 360) / 45) % 8]} ${what}`);
  return names.map((name, i) => (names.indexOf(name) === names.lastIndexOf(name) ? name : `${name} (${names.slice(0, i + 1).filter((x) => x === name).length})`));
}

/** Whether the saved building still stands at the home's place (then nothing about it is asked again). */
export function stillHere(b: Building, site: Site): boolean {
  return metresOff([0, 0], b.footprint.map((p) => planToEnu(p, site.northDeg, b.origin))) <= SURE_M;
}

/** A room's corner this little outside the outline still counts as inside it. */
const IN_M = 0.3;

/**
 * How far from the dot the rooms go (metres east and north) to lie inside the chosen outline: the dot may be on the
 * other part of the house, on the street or close to a wall. The shortest such way, in steps of a metre or so; where
 * not every corner fits, as many as can.
 */
export function homeShift(c: BuildingCandidate, rooms: LayoutRoom[], northDeg: number): P2 {
  const mid = homeMiddle(rooms);
  const corners = rooms.flatMap((r) => r.polygon ?? []).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])).map((p) => planToEnu(p, northDeg, mid));
  if (!corners.length) corners.push([0, 0]);
  const inside = ([de, dn]: P2) => corners.filter(([e, n]) => {
    const p: P2 = [e + de, n + dn];
    return metresOff(p, c.ring) <= IN_M && !c.holes.some((h) => pointInRing(p, h));
  }).length;
  let best: P2 = [0, 0], most = inside(best);
  if (most === corners.length) return best;
  const east = c.ring.map((p) => p[0]), north = c.ring.map((p) => p[1]);
  const [e0, e1, n0, n1] = [Math.min(...east), Math.max(...east), Math.min(...north), Math.max(...north)];
  const step = Math.max(1, Math.max(e1 - e0, n1 - n0) / 60), ways: P2[] = [];
  for (let e = e0; e <= e1; e += step) for (let n = n0; n <= n1; n += step) ways.push([e, n]);
  ways.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  for (const way of ways) {
    const k = inside(way);
    if (k > most) [best, most] = [way, k];
    if (most === corners.length) break;
  }
  return best;
}

// ---------- the run ----------

export type StreetResult = 'got' | 'failed' | 'none';

export type Answers = {
  levels: number;
  /** The map said how many floors. */
  levelsKnown: boolean;
  floor: number;
  /** undefined: not answered yet. null: "Not sure", Lumen picks one. */
  colour: string | null | undefined;
  /** The colour shown is the map's. */
  fromMap: boolean;
  /** False when the home's place file says what the house looks like. */
  askColour: boolean;
};

export type Finding =
  | { step: 'looking' }
  | { step: 'failed'; why: 'offline' | 'failed' | 'none' }
  | ({ step: 'which'; found: BuildingCandidate[] } & Choices)
  | ({ step: 'ask'; found: BuildingCandidate[]; pick: BuildingCandidate; answers: Answers } & Choices)
  | { step: 'street' }
  | { step: 'done'; kept: boolean; street: StreetResult };

export type FinderWays = {
  find(site: Site): Promise<BuildingCandidate[]>;
  home(): { site: Site | undefined; building: Building | undefined; rooms: LayoutRoom[] };
  save(b: Building): void;
  /** Whether the home's place file brings a house that fits this building: then its colours are known. */
  houseKnown(b: Building, northDeg: number): Promise<boolean>;
  street(b: Building, site: Site): Promise<StreetResult>;
};

/** What tells a building saved by hand from the one there was when the run started. */
const markOf = (b: Building | undefined) => JSON.stringify(b ? [b.osmId, b.levels, b.floor, b.colour, b.footprint[0]] : null);

export class PlaceFinder {
  state: Finding | null = null;
  /** Which home and place this run is for: the screen shows nothing of a run for another. */
  key = '';
  private run = 0;
  private had = '';
  private heard = new Set<() => void>();

  constructor(private ways: FinderWays) {}

  subscribe = (f: () => void) => { this.heard.add(f); return () => { this.heard.delete(f); }; };
  get = () => this.state;

  private set(state: Finding | null) {
    this.state = state;
    this.heard.forEach((f) => f());
  }

  /** The press that saved the home's place. */
  async start(key: string): Promise<void> {
    const run = ++this.run, { site, building } = this.ways.home();
    this.key = key;
    this.had = markOf(building);
    if (!site) return this.set(null);
    if (building && stillHere(building, site)) return this.streetStep(run, building, site, true);
    this.set({ step: 'looking' });
    let found: BuildingCandidate[];
    try {
      found = await this.ways.find(site);
    } catch (e) {
      if (run === this.run) this.set({ step: 'failed', why: e instanceof BuildingSearchError && e.kind === 'offline' ? 'offline' : 'failed' });
      return;
    }
    if (run !== this.run) return;
    const c = houseChoices(found);
    if (!c.choices.length) return this.set({ step: 'failed', why: 'none' });
    this.set({ step: 'which', found, ...c });
    if (c.sure) await this.pick(c.choices[0]!.osmId);
  }

  /** One tap: this one is mine. */
  async pick(osmId: string): Promise<void> {
    const s = this.state, run = this.run;
    if (s?.step !== 'which') return;
    const pick = s.choices.find((c) => c.osmId === osmId), { site, rooms } = this.ways.home();
    if (!pick || !site) return;
    const known = levelsOf(pick), levels = known ?? DEFAULT_LEVELS;
    const draft = buildingFrom(pick, { northDeg: site.northDeg, at: homeMiddle(rooms), levels, floor: 0 });
    const houseKnown = await this.ways.houseKnown(draft, site.northDeg).catch(() => false);
    if (run !== this.run || this.state !== s) return;
    this.set({
      step: 'ask', found: s.found, choices: s.choices, sure: s.sure, parts: s.parts, pick,
      answers: { levels, levelsKnown: known !== null, floor: 0, colour: pick.colour ?? undefined, fromMap: !!pick.colour, askColour: !houseKnown },
    });
  }

  /** Back to "which one is yours?". */
  again(): void {
    const s = this.state;
    if (s?.step === 'ask') this.set({ step: 'which', found: s.found, choices: s.choices, sure: false, parts: s.parts });
  }

  answer(patch: Partial<Pick<Answers, 'levels' | 'floor' | 'colour'>>): void {
    const s = this.state;
    if (s?.step !== 'ask') return;
    const answers = { ...s.answers, ...patch, ...('colour' in patch ? { fromMap: false } : {}) };
    answers.floor = Math.min(answers.floor, answers.levels - 1);
    this.set({ ...s, answers });
  }

  /** Whether the building was saved or removed by hand while the run was still asking: its answer must not replace that. */
  overtaken(): boolean {
    const step = this.state?.step;
    return !!step && step !== 'street' && step !== 'done' && markOf(this.ways.home().building) !== this.had;
  }

  /** The floors and the colour are said: the building is saved, then the street is fetched. */
  async finish(): Promise<void> {
    if (this.overtaken()) return this.close();
    const s = this.state, { site, rooms } = this.ways.home();
    if (s?.step !== 'ask' || !site || (s.answers.askColour && s.answers.colour === undefined)) return;
    const { levels, floor, colour, askColour } = s.answers;
    const byDot = buildingFrom(s.pick, { northDeg: site.northDeg, at: homeMiddle(rooms), levels, floor });
    const [east, north] = homeShift(s.pick, rooms, site.northDeg);
    const building = east || north ? moveHome(byDot, site.northDeg, east, north) : byDot;
    if (askColour && colour) building.colour = colour;
    this.ways.save(building);
    await this.streetStep(this.run, building, site, false);
  }

  close(): void {
    this.run++;
    this.set(null);
  }

  private async streetStep(run: number, building: Building, site: Site, kept: boolean): Promise<void> {
    this.set({ step: 'street' });
    const street = await this.ways.street(building, site).catch((): StreetResult => 'failed');
    if (run === this.run) this.set({ step: 'done', kept, street });
  }
}
