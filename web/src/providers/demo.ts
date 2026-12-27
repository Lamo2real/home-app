/** The demo home and site: pretend lights with no backend, used by `?demo=1` (docs/INSTALL-AND-SETTINGS.md). */
import type {
  AppScene, Building, CommandResult, DaylightResponse, DaylightSettings, DaylightStatus, HomeLayout, HomeState,
  InstallCode, LampIdentity, LampSearch, Light, LightCommand, MeResponse, Site, SkyResponse, Person,
} from '../../../shared/contract';
import demoLayout from '../engine/demo-layout.json';
import { planToEnu, type BuildingCandidate, type P2 } from '../lib/building';
import { DEFAULT_DAYLIGHT } from '../lib/daylight';
import { unlinkedCopy } from '../lib/placement';
import { readItem, writeItem } from '../lib/storage';
import { clearSkyDiffuse, clearSkyDirect, sunPosition, sunTimes } from '../lib/sun';
import { ProviderError, type Provider } from './types';

/**
 * Where the demo home stands: central Stockholm, rounded to 2 decimals (~1 km), so Live works in
 * the demo. The living room's windows (plan top) face south.
 */
export const DEMO_SITE: Site = { lat: 59.33, lon: 18.07, northDeg: 180 };

/**
 * The demo home's building (docs/BUILDING.md "Demo"): a made-up six-floor block with a courtyard, not a real place.
 * Plan metres. The home is the wing at the back of the yard, three floors up: its living side looks into the yard.
 */
export const DEMO_BUILDING: Building = {
  footprint: [[-17.2, -22], [16.8, -22], [16.8, 4], [-17.2, 4]],
  holes: [[[-10.6, -14], [8.8, -14], [8.8, 0.4], [5.4, 0.4], [5.4, -4], [-5.4, -4], [-5.4, 0.4], [-10.6, 0.4]]],
  levels: 6,
  levelHeight: 3,
  floor: 3,
  roof: 'flat',
  // The block's place on the map is fixed by the made-up streets round it; the home lies towards its back.
  origin: [-5.2, -18],
};

/** A made-up neighbour for Find my building in the demo: four floors and a pitched roof. */
const DEMO_NEIGHBOUR: P2[] = [[20.8, -22], [38.8, -22], [38.8, -4], [20.8, -4]];

/** The demo layout as the demo provider starts from: the sample home, with its site and its made-up building. */
export function demoHomeLayout(): HomeLayout {
  return { ...(structuredClone(demoLayout) as HomeLayout), site: { ...DEMO_SITE }, building: structuredClone(DEMO_BUILDING) };
}

/** What Find my building offers in the demo, without asking the internet: the demo block and its neighbour. */
export function demoBuildings(site: Site): BuildingCandidate[] {
  const enu = (ring: P2[]) => ring.map((p) => planToEnu(p, site.northDeg, DEMO_BUILDING.origin));
  return [
    { osmId: 'way/1', name: 'Demo block', ring: enu(DEMO_BUILDING.footprint), holes: DEMO_BUILDING.holes!.map(enu), levels: 6, height: 18, roof: 'flat', roofHeight: null },
    { osmId: 'way/2', name: 'Demo neighbour', ring: enu(DEMO_NEIGHBOUR), holes: [], levels: null, height: null, roof: 'pitched', roofHeight: null },
  ];
}

/**
 * A plausible sky for the demo: mostly clear with a few clouds drifting through the day (no
 * network, the same for everyone at a given time), radiation from the clear-sky model.
 */
export function demoSky(site: Site, now: Date): SkyResponse {
  const { altitudeDeg } = sunPosition(now, site.lat, site.lon);
  const hours = now.getTime() / 3_600_000;
  // 5..40 %, changing over a few hours.
  const cloudCover = Math.round(22 + 17 * Math.sin(hours / 2.3) * Math.cos(hours / 5.1));
  const cloud = cloudCover / 100;
  return {
    cloudCover,
    directRadiation: Math.round(clearSkyDirect(altitudeDeg) * (1 - 0.7 * cloud)),
    diffuseRadiation: Math.round(clearSkyDiffuse(altitudeDeg) * (1 + 0.8 * cloud)),
    isDay: altitudeDeg > -0.833,
    condition: cloudCover >= 25 ? 'partly_cloudy' : 'clear',
    fetchedAt: new Date(Math.floor(now.getTime() / 600_000) * 600_000).toISOString(),
    stale: false,
  };
}

const NAMES: Record<string, [string, string]> = {
  'demo-living-ceiling': ['Ceiling', 'ceiling_round'],
  'demo-living-arc': ['Arc lamp', 'floor_shade'],
  'demo-living-reading': ['Reading lamp', 'floor_lantern'],
  'demo-living-tv': ['TV backlight', 'hue_lightstrip_tv'],
  'demo-dining-pendant': ['Table pendant', 'pendant_round'],
  'demo-kitchen-ceiling': ['Ceiling', 'ceiling_square'],
  'demo-kitchen-strip': ['Under-cabinet', 'hue_lightstrip'],
  'demo-hall-ceiling': ['Ceiling', 'ceiling_round'],
  'demo-hall-entry': ['Entry spot', 'recessed_ceiling'],
  'demo-bedroom-ceiling': ['Ceiling', 'ceiling_round'],
  'demo-bedroom-left': ['Bedside left', 'table_shade'],
  'demo-bedroom-right': ['Bedside right', 'table_shade'],
  'demo-office-ceiling': ['Ceiling', 'ceiling_round'],
  'demo-office-desk': ['Desk lamp', 'table_wash'],
  'demo-bath-ceiling': ['Ceiling', 'recessed_ceiling'],
};

/** Find new lamps in the demo (docs/HUE.md "Finding new lamps"): one pretend lamp, a moment after the search starts. */
export const DEMO_NEW_LAMP: Light = {
  id: 'demo-new-lamp', name: 'New colour lamp', archetype: 'sultan_bulb', roomId: null,
  on: true, brightness: 100, mirek: 366, xy: null, colorMode: 'ct',
  supports: { dimming: true, ct: true, color: true }, mirekRange: [153, 500], reachable: true,
};
export const DEMO_FOUND_MS = 4000;
export const DEMO_SEARCH_MS = 8000;

/**
 * Scanning in the demo (docs/HUE.md "Finding new lamps"): two pretend QR codes, made up. The first is on a lamp the
 * demo home has already; searching with the second (or any other) adds one more pretend lamp, which then has its
 * address.
 */
export const DEMO_KNOWN_QR: InstallCode = { mac: '00:00:00:00:00:00:00:01', code: '0'.repeat(36) };
export const DEMO_NEW_QR: InstallCode = { mac: '00:00:00:00:00:00:00:02', code: '0'.repeat(36) };
export const DEMO_KNOWN_LAMP_ID = 'demo-living-arc';
export const DEMO_QR_LAMP: Light = { ...DEMO_NEW_LAMP, id: 'demo-qr-lamp', name: 'Scanned lamp' };

const COLOR = new Set(['demo-living-tv', 'demo-kitchen-strip', 'demo-living-arc', 'demo-office-desk']);

function initialHome(layout: HomeLayout): HomeState {
  const lights: Light[] = layout.fixtures
    .filter((f) => f.hueLightId)
    .map((f) => {
      const id = f.hueLightId!;
      const [name, archetype] = NAMES[id] ?? ['Light', 'classic_bulb'];
      const color = COLOR.has(id);
      const evening = f.roomId === 'living' || f.roomId === 'dining';
      return {
        id, name, archetype, roomId: f.roomId,
        on: evening,
        // A lamp that is off remembers how bright it was, as a real one does: switched on, its room lights up.
        brightness: evening ? 55 : 60,
        mirek: 400, xy: null, colorMode: 'ct',
        supports: { dimming: true, ct: true, color },
        mirekRange: [153, 500],
        reachable: true,
      } satisfies Light;
    });
  return {
    source: 'demo',
    bridge: { id: 'demo-bridge', name: 'Demo bridge' },
    rooms: layout.rooms.map((r) => ({
      id: r.id, name: r.name, archetype: r.archetype,
      lightIds: lights.filter((l) => l.roomId === r.id).map((l) => l.id),
      groupedLightId: `grp-${r.id}`,
    })),
    lights,
    hueScenes: [],
    fetchedAt: new Date().toISOString(),
  };
}

/** What this device keeps of the demo: a changed plan and the scenes made in it (docs/GETTING-STARTED.md "The demo"). */
export const DEMO_LAYOUT_KEY = 'lumen.demo.layout';
export const DEMO_SCENES_KEY = 'lumen.demo.scenes';

/** What was kept under `key`, if it can still be read and `fits`; anything else counts as nothing kept. */
function kept<T>(key: string, fits: (x: T) => boolean): T | null {
  try {
    const x = JSON.parse(readItem(key) ?? 'null') as T | null;
    return x && fits(x) ? x : null;
  } catch { return null; }
}
const isLayout = (l: HomeLayout) => typeof l.version === 'number' && [l.rooms, l.walls, l.furniture, l.fixtures].every(Array.isArray);
const areScenes = (all: AppScene[]) => Array.isArray(all) && all.every((s) => !!s && typeof s.id === 'string' && typeof s.name === 'string');

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Simulated bridge. Commands land after 120–450 ms, like real hardware, so the
 * pending state shows in the UI exactly as it will with Hue.
 */
/** Made-up people for Settings → People in the demo. Nobody is emailed. */
const demoPeople = (): Person[] => [
  { id: 'demo', name: 'You', email: 'you@example.com', status: 'active', role: 'owner', you: true, createdAt: null },
  { id: 'demo-alex', name: 'Alex', email: 'alex@example.com', status: 'active', role: 'household', you: false, createdAt: null },
  { id: 'demo-sam', name: 'Sam', email: 'sam@example.com', status: 'invited', role: 'member', you: false, createdAt: null },
];

export class DemoProvider implements Provider {
  readonly kind = 'demo' as const;
  private layout: HomeLayout = demoHomeLayout();
  private home: HomeState = initialHome(this.layout);
  private scenes: AppScene[] = [];
  private daylight: DaylightSettings = { ...DEFAULT_DAYLIGHT };
  private people: Person[] = demoPeople();
  private nextPerson = 1;
  /** When the pretend bridge last started looking for lamps. */
  private searchedAt: number | null = null;
  /** The address of the pretend QR that search was given, and of the one whose lamp has turned up. */
  private sought: string | null = null;
  private scanned: string | null = null;

  /** A new person's demo: the pretend bridge starts not connected, the plan is the sample copy, no place is set. */
  readonly fresh: boolean;
  private linked: boolean;

  constructor(private latency: [number, number] = [120, 450], opts: { fresh?: boolean } = {}) {
    this.fresh = !!opts.fresh;
    this.linked = !this.fresh;
    if (!this.fresh) {
      // The pretend bridge keeps all its lamps and rooms, whatever was changed on the plan.
      this.layout = kept(DEMO_LAYOUT_KEY, isLayout) ?? this.layout;
      this.scenes = kept(DEMO_SCENES_KEY, areScenes) ?? this.scenes;
    } else {
      const sample = demoHomeLayout();
      this.home = initialHome(sample);
      this.layout = { ...unlinkedCopy(sample), placeholder: true };
      delete this.layout.site;
      delete this.layout.building;
    }
  }

  /** The new person's demo: "Connect my lights" pretends to reach the bridge. */
  pretendConnect() { this.linked = true; }

  /** Kept on this device only, so a reload does not lose it. The new person's demo starts anew each time. */
  private keep(key: string, value: unknown) { if (!this.fresh) writeItem(key, JSON.stringify(value)); }

  /** "Start the demo again": the demo as it was the first time, with nothing kept. */
  startAgain() {
    this.layout = demoHomeLayout();
    this.home = initialHome(this.layout);
    this.scenes = [];
    this.searchedAt = null;
    this.sought = null;
    this.scanned = null;
    writeItem(DEMO_LAYOUT_KEY, null);
    writeItem(DEMO_SCENES_KEY, null);
  }

  /** Commands land in the order they were sent, as a bridge applies them: each waits for the one before. */
  private landed: Promise<unknown> = Promise.resolve();

  private delay() {
    const [lo, hi] = this.latency;
    return wait(lo + Math.random() * (hi - lo));
  }

  async me(): Promise<MeResponse> {
    return { user: { sub: 'demo', owner: true }, hue: this.fresh ? { linked: this.linked, clientConfigured: true } : { linked: false, clientConfigured: false } };
  }

  async fetchHome(): Promise<HomeState> {
    await wait(40);
    this.arrive();
    return structuredClone({ ...this.home, fetchedAt: new Date().toISOString() });
  }

  async send(commands: LightCommand[]): Promise<CommandResult[]> {
    const results: CommandResult[] = [];
    for (const c of commands) {
      const ids = c.target.type === 'grouped_light'
        ? this.home.rooms.find((r) => r.groupedLightId === c.target.id)?.lightIds ?? []
        : [c.target.id];
      if (!ids.length) { results.push({ target: c.target, ok: false, error: 'not_found' }); continue; }
      results.push({ target: c.target, ok: true });
      this.landed = Promise.all([this.landed, this.delay()]).then(() => {
        for (const id of ids) {
          const l = this.home.lights.find((x) => x.id === id);
          if (!l || !l.reachable) continue;
          if (c.on !== undefined) l.on = c.on;
          if (c.brightness !== undefined) l.brightness = c.brightness;
          if (c.mirek !== undefined && l.supports.ct) { l.mirek = c.mirek; l.xy = null; l.colorMode = 'ct'; }
          if (c.xy && l.supports.color) { l.xy = c.xy; l.mirek = null; l.colorMode = 'xy'; }
        }
      });
    }
    return results;
  }

  async recallHueScene(): Promise<void> {}

  async getLayout(): Promise<HomeLayout> {
    return structuredClone(this.layout);
  }

  async saveLayout(layout: HomeLayout): Promise<HomeLayout> {
    this.layout = { ...structuredClone(layout), version: layout.version + 1 };
    this.keep(DEMO_LAYOUT_KEY, this.layout);
    return structuredClone(this.layout);
  }

  async listScenes() { return structuredClone(this.scenes); }
  async saveScene(s: AppScene) { this.setScenes([...this.scenes.filter((x) => x.id !== s.id), s]); return s; }
  async deleteScene(id: string) { this.setScenes(this.scenes.filter((x) => x.id !== id)); }
  private setScenes(scenes: AppScene[]) { this.scenes = scenes; this.keep(DEMO_SCENES_KEY, scenes); }
  async hueAuthorizeUrl(): Promise<string> { throw new Error('Sign in to connect your Hue bridge.'); }
  async unlinkHue() {}

  async searchLamps(by?: string | InstallCode) {
    await this.delay();
    this.searchedAt = Date.now();
    this.sought = typeof by === 'object' ? by.mac.toLowerCase() : null;
  }

  async identifyLamp(mac: string): Promise<LampIdentity> {
    await wait(30);
    this.arrive();
    const at = mac.toLowerCase();
    if (at === DEMO_KNOWN_QR.mac) return { lightId: DEMO_KNOWN_LAMP_ID };
    return { lightId: at === this.scanned ? DEMO_QR_LAMP.id : null };
  }

  async lampSearch(): Promise<LampSearch> {
    await wait(30);
    this.arrive();
    return { active: this.searchedAt !== null && Date.now() - this.searchedAt < DEMO_SEARCH_MS };
  }

  /** A pretend lamp turns up once, a few seconds into a search: one for Find new lamps, one for a scanned QR. */
  private arrive() {
    if (this.searchedAt === null || Date.now() - this.searchedAt < DEMO_FOUND_MS) return;
    const lamp = this.sought ? DEMO_QR_LAMP : DEMO_NEW_LAMP;
    if (this.home.lights.some((l) => l.id === lamp.id)) return;
    this.home.lights.push(structuredClone(lamp));
    if (this.sought) this.scanned = this.sought;
  }

  async setLampRoom(lightId: string, roomId: string) {
    await this.delay();
    const lamp = this.home.lights.find((l) => l.id === lightId);
    const room = this.home.rooms.find((r) => r.id === roomId);
    if (!lamp || !room) throw new ProviderError('not_found', 'That lamp or room is not there any more.', 404);
    for (const r of this.home.rooms) r.lightIds = r.lightIds.filter((id) => id !== lightId);
    room.lightIds.push(lightId);
    lamp.roomId = roomId;
  }

  async getSky(): Promise<SkyResponse | null> {
    await wait(30);
    return this.layout.site ? demoSky(this.layout.site, new Date()) : null;
  }

  private found(id: string): Person {
    const p = this.people.find((x) => x.id === id);
    if (!p) throw new ProviderError('no_person', 'That person is not there any more.', 404);
    return p;
  }

  private free(email: string, apartFrom?: string) {
    if (this.people.some((p) => p.email === email && p.id !== apartFrom)) {
      throw new ProviderError('email_taken', 'Someone already uses that email.', 409);
    }
  }

  private async changed(id: string, change: Partial<Person>): Promise<Person> {
    await this.delay();
    const next = { ...this.found(id), ...change };
    this.people = this.people.map((p) => (p.id === id ? next : p));
    return { ...next };
  }

  async listPeople(): Promise<Person[]> {
    await this.delay();
    return structuredClone(this.people);
  }

  async addPerson(name: string, email: string): Promise<Person> {
    await this.delay();
    this.free(email);
    const p: Person = { id: `demo-new-${this.nextPerson++}`, name, email, status: 'invited', role: 'member', you: false, createdAt: null };
    this.people = [...this.people, p];
    return { ...p };
  }

  async changePerson(id: string, change: { name?: string; email?: string }) {
    if (change.email) this.free(change.email, id);
    return this.changed(id, change);
  }

  async invitePerson(id: string) { return this.changed(id, {}); }

  async setPersonActive(id: string, active: boolean) {
    return this.changed(id, { status: !active ? 'off' : id === 'demo-sam' || id.startsWith('demo-new') ? 'invited' : 'active' });
  }

  async deletePerson(id: string) {
    await this.delay();
    this.found(id);
    this.people = this.people.filter((p) => p.id !== id);
  }

  async findBuildings(site: Site): Promise<BuildingCandidate[]> {
    await this.delay();
    return demoBuildings(site);
  }

  async getDaylight(): Promise<DaylightResponse> {
    await wait(30);
    return { settings: structuredClone(this.daylight), status: demoDaylight(this.daylight, this.layout.site ?? null, new Date()) };
  }

  async saveDaylight(settings: DaylightSettings): Promise<DaylightResponse> {
    this.daylight = structuredClone(settings);
    return this.getDaylight();
  }

  /** Tests: make a light stop answering. */
  setReachable(id: string, reachable: boolean) {
    const l = this.home.lights.find((x) => x.id === id);
    if (l) l.reachable = reachable;
  }
}

/**
 * The demo's daylight status (docs/DAYLIGHT.md): no worker runs in the demo, so it is a rough guess from
 * today's sunset, from 20 minutes before it to an hour after it.
 */
export function demoDaylight(settings: DaylightSettings, site: Site | null, now: Date): DaylightStatus {
  const status: DaylightStatus = {
    phase: 'off', level: 0, startsAt: null, darkAt: null, weather: 'live', handsOff: [], lastRunAt: null,
  };
  if (!site) return { ...status, phase: 'no_site' };
  const { sunset } = sunTimes(now, site.lat, site.lon);
  if (!sunset) return { ...status, phase: settings.enabled ? 'too_light' : 'off' };
  const start = sunset.getTime() - 20 * 60_000;
  const dark = sunset.getTime() + 60 * 60_000;
  const level = Math.min(1, Math.max(0, (now.getTime() - start) / (dark - start)));
  const phase = !settings.enabled ? 'off' : level >= 1 ? 'done' : level > 0 ? 'following' : 'waiting';
  return {
    ...status, phase, level: settings.enabled ? level : 0,
    startsAt: new Date(start).toISOString(), darkAt: new Date(dark).toISOString(),
  };
}
