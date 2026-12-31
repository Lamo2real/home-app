/** The demo home and site: pretend lights with no backend, used by `?demo=1` (docs/INSTALL-AND-SETTINGS.md). */
import type {
  AppScene, Automation, AutomationResponse, AutomationState, AutomationsResponse, AutoLook, BridgeAutomation, Building,
  CommandResult, DayCycle, DaylightPut, DaylightResponse, DaylightSettings, DaylightStatus, Device, DeviceChange, DevicesResponse, GroupChange,
  HomeLayout, HomePrefs, HomeState, HueSceneChange, HueSceneDetail, InstallCode, LampIdentity, LampSearch, Light,
  LightCommand, LightTarget, MeResponse, MoodJob, MoodRequest, MotionChange, PowerUp, Room, RoomArchetype, SceneRecall,
  Site, SkyResponse, Person, SmartScene,
} from '../../../shared/contract';
import { AUTOMATION_LIMITS, MOOD_LIMITS } from '../../../shared/contract';
import demoLayout from '../engine/demo-layout.json';
import { planToEnu, type BuildingCandidate, type P2 } from '../lib/building';
import { hourOf, lightAt } from '../lib/cycle';
import { DEFAULT_DAYLIGHT, demoAuto, inScope } from '../lib/daylight';
import { goingOff, onlyFor, wholeGroups } from '../lib/automations';
import { targetLamps } from '../lib/looks';
import { unlinkedCopy } from '../lib/placement';
import { cleanPrefs, emptyPrefs, prefsFault } from '../lib/prefs';
import { fitTarget, toCommand } from '../lib/scenes';
import { readItem, writeItem } from '../lib/storage';
import { clearSkyDiffuse, clearSkyDirect, sunPosition, sunTimes } from '../lib/sun';
import {
  demoAccessories, demoAutomations, demoBridgeAutomations, demoHome, demoHueScenes, demoMood, demoNextAt, demoPrefs, idleState,
} from './demo-home';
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
/** The pretend switch a search for one finds, and how long its pretend update and idea take. */
export const DEMO_NEW_SWITCH = 'demo-new-switch';
export const DEMO_UPDATE_MS = 6000;
export const DEMO_MOOD_MS = 1500;


/** What this device keeps of the demo: a changed plan and the scenes made in it (docs/GETTING-STARTED.md "The demo"). */
export const DEMO_LAYOUT_KEY = 'lumen.demo.layout';
export const DEMO_SCENES_KEY = 'lumen.demo.scenes';
export const DEMO_PREFS_KEY = 'lumen.demo.prefs';
export const DEMO_AUTOMATIONS_KEY = 'lumen.demo.automations';

/** What was kept under `key`, if it can still be read and `fits`; anything else counts as nothing kept. */
function kept<T>(key: string, fits: (x: T) => boolean): T | null {
  try {
    const x = JSON.parse(readItem(key) ?? 'null') as T | null;
    return x && fits(x) ? x : null;
  } catch { return null; }
}
const isLayout = (l: HomeLayout) => typeof l.version === 'number' && [l.rooms, l.walls, l.furniture, l.fixtures].every(Array.isArray);
const areScenes = (all: AppScene[]) => Array.isArray(all) && all.every((s) => !!s && typeof s.id === 'string' && typeof s.name === 'string');

const areAutomations = (all: Automation[]) => Array.isArray(all) && all.every((a) => !!a && typeof a.id === 'string' && typeof a.kind === 'string' && !!a.targets);
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const gone = (what: string) => new ProviderError('not_found', `That ${what} is not there any more.`, 404);

/** A command as a pretend lamp takes it. */
function apply(l: Light, c: LightCommand) {
  if (c.on !== undefined) l.on = c.on;
  if (c.brightness !== undefined && l.supports.dimming) l.brightness = c.brightness;
  const plain = () => { if (l.gradient) l.gradient = { ...l.gradient, points: [] }; };
  if (c.mirek !== undefined && l.supports.ct) { l.mirek = c.mirek; l.xy = null; l.colorMode = 'ct'; plain(); }
  if (c.xy && l.supports.color) { l.xy = c.xy; l.mirek = null; l.colorMode = 'xy'; plain(); }
  if (c.gradient && l.gradient) {
    l.gradient = { ...l.gradient, points: c.gradient.points, mode: c.gradient.mode ?? l.gradient.mode };
    l.xy = c.gradient.points[0] ?? null; l.mirek = null; l.colorMode = 'xy';
  }
  if (c.effect && l.effects) l.effect = c.effect.name === 'no_effect' ? null : c.effect;
  // A sunrise begins by switching the lamp on.
  if (c.timedEffect?.name === 'sunrise') l.on = true;
}

/** What a lamp shows, to tell whether somebody changed it since Automatic set it. */
const look = (l: Light) => [l.brightness, l.colorMode, l.mirek, l.xy?.x, l.xy?.y].join();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Made-up people for Settings → People in the demo. Nobody is emailed. */
const demoPeople = (): Person[] => [
  { id: 'demo', name: 'You', email: 'you@example.com', status: 'active', role: 'owner', you: true, createdAt: null },
  { id: 'demo-alex', name: 'Alex', email: 'alex@example.com', status: 'active', role: 'household', you: false, createdAt: null },
  { id: 'demo-sam', name: 'Sam', email: 'sam@example.com', status: 'invited', role: 'member', you: false, createdAt: null },
];

/**
 * Simulated bridge. Commands land after 120–450 ms, like real hardware, so the
 * pending state shows in the UI exactly as it will with Hue.
 */
export class DemoProvider implements Provider {
  readonly kind = 'demo' as const;
  private layout: HomeLayout = demoHomeLayout();
  private home: HomeState = demoHome(this.layout);
  private scenes: AppScene[] = [];
  private daylight: DaylightSettings = { ...DEFAULT_DAYLIGHT };
  /** Automatic in the demo: what each lamp was last given, and the lamps changed since ("set by you"). */
  private autoSent = new Map<string, string>();
  private autoHeld = new Set<string>();
  /** The cycle's off time counts from here (a save of the cycle, Automatic turned on), and the last time it was done. */
  private offSince = 0;
  private offDone = 0;
  private people: Person[] = demoPeople();
  private hueScenes: HueSceneDetail[] = demoHueScenes();
  private smartScenes: SmartScene[] = this.home.smartScenes ?? [];
  private prefs: HomePrefs = demoPrefs();
  private accessories: Device[] = demoAccessories();
  private automations: Automation[] = demoAutomations(zone());
  private states = new Map<string, AutomationState>();
  private bridgeAutomations: BridgeAutomation[] = demoBridgeAutomations();
  private moods = new Map<string, { job: MoodJob; at: number }>();
  private made = 0;
  private accessorySearchedAt: number | null = null;
  /** When each pretend firmware install began, by device id. */
  private installing = new Map<string, number>();
  private updated = new Set<string>();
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
      // The sample home begins with every lamp picked for Automatic.
      this.daylight.lightIds = this.home.lights.map((l) => l.id);
      // The pretend bridge keeps all its lamps and rooms, whatever was changed on the plan.
      this.layout = kept(DEMO_LAYOUT_KEY, isLayout) ?? this.layout;
      this.scenes = kept(DEMO_SCENES_KEY, areScenes) ?? this.scenes;
      this.prefs = cleanPrefs(kept<unknown>(DEMO_PREFS_KEY, (x) => !!x)) ?? this.prefs;
      this.automations = kept(DEMO_AUTOMATIONS_KEY, areAutomations) ?? this.automations;
    } else {
      this.prefs = emptyPrefs();
      this.automations = [];
      this.bridgeAutomations = [];
      const sample = demoHomeLayout();
      this.home = demoHome(sample);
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
    this.home = demoHome(this.layout);
    this.scenes = [];
    this.daylight = { ...DEFAULT_DAYLIGHT, lightIds: this.home.lights.map((l) => l.id) };
    this.autoSent.clear();
    this.autoHeld.clear();
    this.offSince = 0;
    this.offDone = 0;
    this.searchedAt = null;
    this.sought = null;
    this.scanned = null;
    this.hueScenes = demoHueScenes();
    this.smartScenes = this.home.smartScenes ?? [];
    this.prefs = demoPrefs();
    this.accessories = demoAccessories();
    this.automations = demoAutomations(zone());
    this.states = new Map();
    this.bridgeAutomations = demoBridgeAutomations();
    this.moods = new Map();
    this.accessorySearchedAt = null;
    this.installing = new Map();
    this.updated = new Set();
    for (const key of [DEMO_LAYOUT_KEY, DEMO_SCENES_KEY, DEMO_PREFS_KEY, DEMO_AUTOMATIONS_KEY]) writeItem(key, null);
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
    return structuredClone({
      ...this.home, fetchedAt: new Date().toISOString(),
      hueScenes: this.hueScenes.map(({ lights: _l, palette: _p, ...s }) => s), smartScenes: this.smartScenes,
    });
  }

  /** Every group Hue switches: rooms, zones and the whole home. */
  private grouped(id: string): string[] {
    if (id === this.home.allGroupedLightId) return this.home.lights.map((l) => l.id);
    return [...this.home.rooms, ...(this.home.hueZones ?? [])].find((r) => r.groupedLightId === id)?.lightIds ?? [];
  }

  async send(commands: LightCommand[]): Promise<CommandResult[]> {
    // An off time that has passed is done first: a lamp turned on after it stays on.
    this.offTime(new Date());
    const results: CommandResult[] = [];
    for (const c of commands) {
      const ids = c.target.type === 'grouped_light' ? this.grouped(c.target.id) : [c.target.id];
      if (!ids.length) { results.push({ target: c.target, ok: false, error: 'not_found' }); continue; }
      const given = c.follow && c.on ? this.lightsNow(ids, new Date()) : {};
      results.push({ target: c.target, ok: true, ...(Object.keys(given).length ? { lights: structuredClone(given) } : {}) });
      this.landed = Promise.all([this.landed, this.delay()]).then(() => {
        for (const id of ids) {
          const l = this.home.lights.find((x) => x.id === id);
          if (!l?.reachable) continue;
          const now = given[id];
          if (now) {
            const { xy: _x, gradient: _g, effect: _e, ...rest } = c;
            apply(l, { ...rest, brightness: now.brightness, mirek: now.mirek });
            if (l.effects) l.effect = null;
            this.autoSent.set(id, look(l));
            this.autoHeld.delete(id);
          } else {
            apply(l, c);
            if (c.on === false) { this.autoSent.delete(id); this.autoHeld.delete(id); }
          }
        }
        // A new colour or white, or off, ends what moves there, as on a real bridge. Brightness and a blink do not.
        if (Object.keys(given).length || c.on === false || c.mirek !== undefined || c.xy || c.gradient || c.effect) this.stopMoving(ids);
      });
    }
    return results;
  }

  /** Whether a scene's room or zone has one of these lamps. */
  private covers(scene: { roomId?: string | null; zoneId?: string | null }, lampIds: string[]): boolean {
    const group = [...this.home.rooms, ...(this.home.hueZones ?? [])].find((g) => g.id === (scene.roomId ?? scene.zoneId));
    return !!group && lampIds.some((id) => group.lightIds.includes(id));
  }

  /** The Hue app's playing scenes and timed scenes of these lamps' rooms and zones are no longer on. */
  private stopMoving(lampIds: string[]) {
    for (const s of this.hueScenes) if (this.covers(s, lampIds)) s.status = 'inactive';
    this.smartScenes = this.smartScenes.map((s) => (this.covers(s, lampIds) ? { ...s, active: false } : s));
  }

  private hueScene(id: string): HueSceneDetail {
    const s = this.hueScenes.find((x) => x.id === id);
    if (!s) throw gone('scene');
    return s;
  }

  async recallHueScene(id: string, recall?: SceneRecall): Promise<void> {
    const scene = this.hueScenes.find((x) => x.id === id);
    if (!scene) return; // the Hue app's scene is gone: the store's next look at the home says what there is
    await this.delay();
    for (const [lightId, t] of Object.entries(scene.lights)) {
      const l = this.home.lights.find((x) => x.id === lightId);
      if (!l?.reachable) continue;
      apply(l, toCommand({ type: 'light', id: lightId }, fitTarget(recall?.brightness !== undefined && t.on ? { ...t, brightness: recall.brightness } : t, l)));
    }
    this.stopMoving(Object.keys(scene.lights));
    scene.status = recall?.action === 'dynamic_palette' || (!recall?.action && scene.autoDynamic) ? 'dynamic' : 'static';
    if (recall?.speed !== undefined) scene.speed = recall.speed;
  }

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
    return { active: [this.searchedAt, this.accessorySearchedAt].some((at) => at !== null && Date.now() - at < DEMO_SEARCH_MS) };
  }

  /** A pretend lamp turns up once, a few seconds into a search: one for Find new lamps, one for a scanned QR. */
  private arrive() {
    if (this.accessorySearchedAt !== null && Date.now() - this.accessorySearchedAt >= DEMO_FOUND_MS
      && !this.accessories.some((d) => d.id === DEMO_NEW_SWITCH)) {
      this.accessories.push({ ...demoAccessories()[0]!, id: DEMO_NEW_SWITCH, name: 'New dimmer switch', roomId: null, zigbeeAddress: '00:00:00:00:00:00:02:99' });
    }
    if (this.searchedAt === null || Date.now() - this.searchedAt < DEMO_FOUND_MS) return;
    const lamp = this.sought ? DEMO_QR_LAMP : DEMO_NEW_LAMP;
    if (this.home.lights.some((l) => l.id === lamp.id)) return;
    this.home.lights.push(structuredClone(lamp));
    if (this.sought) this.scanned = this.sought;
  }

  private lamp(id: string): Light {
    const l = this.home.lights.find((x) => x.id === id);
    if (!l) throw gone('lamp');
    return l;
  }

  private room(id: string): Room {
    const r = this.home.rooms.find((x) => x.id === id);
    if (!r) throw gone('room');
    return r;
  }

  private moveLamp(lightId: string, roomId: string | null) {
    for (const r of this.home.rooms) r.lightIds = r.lightIds.filter((id) => id !== lightId);
    if (roomId) this.room(roomId).lightIds.push(lightId);
    this.lamp(lightId).roomId = roomId;
  }

  async setLampRoom(lightId: string, roomId: string | null) {
    await this.delay();
    if (!this.home.lights.some((l) => l.id === lightId) || (roomId && !this.home.rooms.some((r) => r.id === roomId))) {
      throw new ProviderError('not_found', 'That lamp or room is not there any more.', 404);
    }
    this.moveLamp(lightId, roomId);
  }

  // ---------- v1.29: Lumen's own order and shortcuts ----------

  async getPrefs(): Promise<HomePrefs> { await wait(30); return structuredClone(this.prefs); }

  async savePrefs(prefs: HomePrefs): Promise<HomePrefs> {
    await wait(30);
    if (prefs.version !== this.prefs.version) throw new ProviderError('version_conflict', 'This was changed on another device.', 409);
    const fault = prefsFault(prefs);
    if (fault) throw new ProviderError(fault, fault === 'prefs_too_large' ? 'That is more than Lumen can keep. Delete some buttons or groups of lamps.' : 'Lumen couldn’t save that.', 400);
    this.prefs = { ...structuredClone(prefs), version: prefs.version + 1 };
    this.keep(DEMO_PREFS_KEY, this.prefs);
    return structuredClone(this.prefs);
  }

  // ---------- devices ----------

  private lampDevices(): Device[] {
    return this.home.lights.map((l, i) => ({
      id: l.deviceId ?? `dev-${l.id}`, name: l.name, category: 'light', archetype: l.archetype, roomId: l.roomId, lightIds: [l.id],
      productName: l.gradient ? 'Hue gradient lightstrip' : l.supports.color ? 'Hue color lamp' : 'Hue white ambiance lamp',
      modelId: l.gradient ? 'DEMO-GRADIENT' : l.supports.color ? 'DEMO-COLOR' : 'DEMO-WHITE', manufacturer: 'Demo', firmware: '1.116.3',
      zigbeeAddress: `00:00:00:00:00:00:10:${i.toString(16).padStart(2, '0')}`,
      connectivity: l.reachable ? 'connected' : 'disconnected', update: 'no_update',
    }));
  }

  private allDevices(): Device[] {
    this.arrive();
    const now = Date.now();
    for (const [id, at] of this.installing) if (now - at >= DEMO_UPDATE_MS) { this.installing.delete(id); this.updated.add(id); }
    return [...this.lampDevices(), ...this.accessories].map((d): Device => (
      this.installing.has(d.id) ? { ...d, update: 'installing' } : this.updated.has(d.id) ? { ...d, update: 'no_update' } : d
    ));
  }

  private findDevice(id: string): Device {
    const d = this.allDevices().find((x) => x.id === id);
    if (!d) throw gone('device');
    return d;
  }

  async listDevices(): Promise<DevicesResponse> {
    await wait(30);
    return structuredClone({ devices: this.allDevices(), fetchedAt: new Date().toISOString(), stale: false });
  }

  async changeDevice(id: string, change: DeviceChange) {
    await this.delay();
    const d = this.findDevice(id);
    const lamp = d.category === 'light' ? this.lamp(d.lightIds[0]!) : null;
    if (lamp) Object.assign(lamp, change);
    else this.accessories = this.accessories.map((x) => (x.id === id ? { ...x, ...change } : x));
  }

  async deleteDevice(id: string) {
    await this.delay();
    const d = this.findDevice(id);
    for (const lightId of d.lightIds) {
      this.home.lights = this.home.lights.filter((l) => l.id !== lightId);
      for (const r of [...this.home.rooms, ...(this.home.hueZones ?? [])]) r.lightIds = r.lightIds.filter((x) => x !== lightId);
    }
    this.accessories = this.accessories.filter((x) => x.id !== id);
  }

  async setMotion(id: string, change: MotionChange) {
    await this.delay();
    const d = this.accessories.find((x) => x.id === id);
    if (!d?.motion) throw gone('sensor');
    d.motion = { ...d.motion, ...change };
  }

  async installUpdate(id: string) {
    await this.delay();
    this.findDevice(id);
    this.installing.set(id, Date.now());
  }

  async setPowerUp(lightIds: string[], powerUp: PowerUp): Promise<CommandResult[]> {
    await this.delay();
    return lightIds.map((id) => {
      const l = this.home.lights.find((x) => x.id === id);
      const target = { type: 'light' as const, id };
      if (!l?.powerUp) return { target, ok: false, error: l ? 'rejected' : 'not_found' };
      l.powerUp = structuredClone(powerUp);
      return { target, ok: true };
    });
  }

  async searchAccessories() {
    await this.delay();
    this.accessorySearchedAt = Date.now();
  }

  // ---------- rooms and zones ----------

  private setRoomLamps(room: Room, lightIds: string[]) {
    for (const id of room.lightIds.filter((x) => !lightIds.includes(x))) this.moveLamp(id, null);
    for (const id of lightIds) if (!room.lightIds.includes(id)) this.moveLamp(id, room.id);
  }

  async createRoom({ name, archetype, lightIds = [] }: { name: string; archetype: RoomArchetype; lightIds?: string[] }) {
    await this.delay();
    const id = `demo-room-${++this.made}`;
    const room: Room = { id, name, archetype, lightIds: [], groupedLightId: `grp-${id}` };
    this.home.rooms.push(room);
    this.setRoomLamps(room, lightIds);
    return { id };
  }

  async changeRoom(id: string, { lightIds, ...change }: GroupChange) {
    await this.delay();
    const room = this.room(id);
    Object.assign(room, change);
    if (lightIds) this.setRoomLamps(room, lightIds);
  }

  async deleteRoom(id: string) {
    await this.delay();
    this.setRoomLamps(this.room(id), []);
    this.home.rooms = this.home.rooms.filter((r) => r.id !== id);
  }

  private hueZone(id: string): Room {
    const z = this.home.hueZones?.find((x) => x.id === id);
    if (!z) throw gone('group of lamps');
    return z;
  }

  async changeZone(id: string, change: GroupChange) {
    await this.delay();
    Object.assign(this.hueZone(id), change);
  }

  async deleteZone(id: string) {
    await this.delay();
    this.hueZone(id);
    this.home.hueZones = this.home.hueZones!.filter((z) => z.id !== id);
  }

  // ---------- the Hue app's scenes ----------

  async getHueScene(id: string) { await wait(30); return structuredClone(this.hueScene(id)); }

  async changeHueScene(id: string, change: HueSceneChange) {
    await this.delay();
    Object.assign(this.hueScene(id), structuredClone(change));
  }

  async deleteHueScene(id: string) {
    await this.delay();
    this.hueScene(id);
    this.hueScenes = this.hueScenes.filter((s) => s.id !== id);
  }

  async setSmartScene(id: string, on: boolean) {
    await this.delay();
    const smart = this.smartScenes.find((s) => s.id === id);
    if (!smart) throw gone('scene');
    if (on) this.stopMoving([...this.home.rooms, ...(this.home.hueZones ?? [])].find((g) => g.id === (smart.roomId ?? smart.zoneId))?.lightIds ?? []);
    this.smartScenes = this.smartScenes.map((s) => (s.id === id ? { ...s, active: on } : s));
  }

  // ---------- automations ----------

  /** `starts`: the lamps chosen to go off do so now, and never again while it runs. */
  private applyLook(a: Automation, look: AutoLook, starts = false) {
    const lamps = targetLamps(a, this.home, this.prefs.zones);
    let each: Record<string, LightTarget> = starts ? goingOff(a.targets, this.home) : {};
    if (look.kind === 'state') each = { ...each, ...Object.fromEntries(lamps.map((id) => [id, look.state])) };
    else if (look.kind === 'lights') each = { ...each, ...onlyFor(lamps, look.lights) };
    else if (wholeGroups(a.targets)) { void this.recallHueScene(look.sceneId); return; }
    else each = { ...each, ...onlyFor(lamps, this.hueScenes.find((s) => s.id === look.sceneId)?.lights ?? {}) };
    for (const [id, t] of Object.entries(each)) {
      const l = this.home.lights.find((x) => x.id === id);
      if (l?.reachable) apply(l, toCommand({ type: 'light', id }, fitTarget(t, l)));
    }
  }

  /** What a run ends with, once its time is up. */
  private finish(a: Automation) {
    if (a.kind === 'wake') this.applyLook(a, { kind: 'state', state: { on: true, brightness: a.brightness, ...(a.mirek ? { mirek: a.mirek } : {}) } });
    else if (a.kind === 'sleep') this.applyLook(a, { kind: 'state', state: a.end === 'off' ? { on: false } : { on: true, brightness: 1, mirek: 454 } });
    else if (a.kind === 'timer') this.applyLook(a, a.look, true);
  }

  private stateOf(a: Automation): AutomationState {
    const now = new Date();
    let s = this.states.get(a.id) ?? idleState(a.id);
    if (s.running && s.endsAt && Date.parse(s.endsAt) <= now.getTime()) {
      this.finish(a);
      s = { ...s, running: false, endsAt: null };
      this.states.set(a.id, s);
    }
    return { ...s, nextAt: demoNextAt(a, now, this.layout.site ?? null) };
  }

  private automation(id: string): Automation {
    const a = this.automations.find((x) => x.id === id);
    if (!a) throw gone('time');
    return a;
  }

  private setAutomations(all: Automation[]) { this.automations = all; this.keep(DEMO_AUTOMATIONS_KEY, all); }

  async getAutomations(): Promise<AutomationsResponse> {
    await wait(30);
    return structuredClone({ automations: this.automations, states: this.automations.map((a) => this.stateOf(a)), bridge: this.bridgeAutomations });
  }

  async saveAutomation(a: Automation): Promise<AutomationResponse> {
    await this.delay();
    const there = this.automations.some((x) => x.id === a.id);
    if (!there && this.automations.length >= AUTOMATION_LIMITS.max) throw new ProviderError('too_many_automations', 'Your Clock is full. Delete one first.', 409);
    const times = a.kind === 'timer' ? [] : a.kind === 'day' ? a.slots.map((s) => s.time) : [a.time, ...(a.kind === 'schedule' && a.end ? [a.end] : [])];
    if (!this.layout.site && times.some((t) => t.at !== 'clock')) throw new ProviderError('no_site', 'Lumen needs to know where your home is for sunrise and sunset.', 409);
    this.setAutomations(there ? this.automations.map((x) => (x.id === a.id ? structuredClone(a) : x)) : [...this.automations, structuredClone(a)]);
    return structuredClone({ automation: a, state: this.stateOf(a) });
  }

  async deleteAutomation(id: string) {
    await this.delay();
    this.automation(id);
    this.states.delete(id);
    this.setAutomations(this.automations.filter((a) => a.id !== id));
  }

  async runAutomation(id: string): Promise<AutomationState> {
    await this.delay();
    const a = this.automation(id);
    const now = Date.now();
    const minutes = a.kind === 'wake' || a.kind === 'sleep' ? a.fadeMin : a.kind === 'timer' ? a.minutes : 0;
    if (a.kind === 'wake') this.applyLook(a, { kind: 'state', state: { on: true, brightness: 1, ...(a.mirek ? { mirek: a.mirek } : {}) } }, true);
    else if (a.kind === 'sleep') this.applyLook(a, { kind: 'lights', name: '', lights: {} }, true);
    else if (a.kind === 'schedule') this.applyLook(a, a.look, true);
    else if (a.kind === 'day') this.applyLook(a, a.slots[0]!.look, true);
    this.states.set(id, {
      ...idleState(id), running: minutes > 0, lastRunAt: new Date(now).toISOString(),
      endsAt: minutes > 0 ? new Date(now + minutes * 60_000).toISOString() : null,
    });
    return this.stateOf(a);
  }

  async stopAutomation(id: string): Promise<AutomationState> {
    await this.delay();
    const a = this.automation(id);
    this.states.set(id, { ...(this.states.get(id) ?? idleState(id)), running: false, endsAt: null });
    return this.stateOf(a);
  }

  private bridgeAutomation(id: string) {
    if (!this.bridgeAutomations.some((x) => x.id === id)) throw gone('time');
  }

  async setBridgeAutomation(id: string, enabled: boolean) {
    await this.delay();
    this.bridgeAutomation(id);
    this.bridgeAutomations = this.bridgeAutomations.map((x) => (x.id === id ? { ...x, enabled, status: enabled ? 'running' : 'disabled' } : x));
  }

  async deleteBridgeAutomation(id: string) {
    await this.delay();
    this.bridgeAutomation(id);
    this.bridgeAutomations = this.bridgeAutomations.filter((x) => x.id !== id);
  }

  // ---------- describe a mood: a fixed sample, no model ----------

  async startMood({ text, groupId }: MoodRequest): Promise<MoodJob> {
    await wait(30);
    if (!text.trim() || text.length > MOOD_LIMITS.textMax) throw new ProviderError('invalid_request', 'Write a few words first.', 400);
    const job: MoodJob = {
      id: `m_${(++this.made).toString(16).padStart(16, '0')}`, status: 'queued', createdAt: new Date().toISOString(),
      text, groupId: groupId ?? null, result: null, error: null,
    };
    this.moods.set(job.id, { job, at: Date.now() });
    return { ...job };
  }

  async getMood(id: string): Promise<MoodJob> {
    await wait(30);
    const m = this.moods.get(id);
    if (!m) throw new ProviderError('no_job', 'That idea is not there any more.', 404);
    return Date.now() - m.at >= DEMO_MOOD_MS ? { ...m.job, status: 'done', result: demoMood() } : { ...m.job, status: 'running' };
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

  /** May Automatic set this lamp, and can it show the day? */
  private automatic(l: Light): boolean {
    return inScope(this.daylight, l) && l.reachable && (l.supports.dimming || l.supports.ct);
  }

  /** The light for now: the owner's cycle, else the demo's guess at the day. */
  private dayLight(site: Site, now: Date, lightId?: string): { brightness: number; mirek: number } {
    return this.daylight.cycle ? lightAt(this.daylight.cycle, site, now, lightId) : demoAuto(site, now, this.daylight.brightness);
  }

  /** What a plain switch on gives the lamps Automatic has, by light id (CONTRACT "v1.35"). */
  private lightsNow(ids: string[], now: Date): NonNullable<CommandResult['lights']> {
    const site = this.layout.site;
    const out: NonNullable<CommandResult['lights']> = {};
    if (!this.daylight.auto || !site) return out;
    for (const l of this.home.lights) {
      if (!ids.includes(l.id) || !this.automatic(l)) continue;
      const t = this.dayLight(site, now, l.id);
      const [min, max] = l.mirekRange ?? [153, 500];
      out[l.id] = {
        ...(l.supports.dimming ? { brightness: t.brightness } : {}),
        ...(l.supports.ct ? { mirek: Math.min(max, Math.max(min, t.mirek)) } : {}),
      };
    }
    return out;
  }

  /** The cycle's off time: once a day the picked lamps that are on go off. A time already passed waits for tomorrow. */
  private offTime(now: Date) {
    const at = this.daylight.cycle?.offAt;
    if (!this.daylight.auto || !at) return;
    const hour = hourOf(at);
    const due = new Date(now);
    due.setHours(Math.floor(hour), Math.round((hour % 1) * 60), 0, 0);
    if (due > now) due.setDate(due.getDate() - 1);
    if (due.getTime() <= this.offSince || due.getTime() <= this.offDone) return;
    this.offDone = due.getTime();
    for (const l of this.home.lights) {
      if (!l.on || !l.reachable || !inScope(this.daylight, l)) continue;
      l.on = false;
      this.autoSent.delete(l.id);
      this.autoHeld.delete(l.id);
    }
  }

  async getDaylight(): Promise<DaylightResponse> {
    await wait(30);
    this.offTime(new Date());
    const site = this.layout.site ?? null;
    const status = demoDaylight(this.daylight, site, new Date());
    status.auto = this.daylight.auto && site ? this.follow(site, new Date()) : null;
    status.handsOff = this.daylight.auto ? [...this.autoHeld] : [];
    return { settings: structuredClone(this.daylight), status };
  }

  async saveDaylight({ takeBack, giveBack, ...settings }: DaylightPut): Promise<DaylightResponse> {
    if (giveBack) {
      this.autoSent.delete(giveBack);
      this.autoHeld.delete(giveBack);
    }
    if (takeBack || (settings.auto && !this.daylight.auto) || settings.auto === false) {
      this.autoSent.clear();
      this.autoHeld.clear();
    }
    const cycle: DayCycle | null | undefined = settings.cycle === undefined ? this.daylight.cycle : settings.cycle;
    if ((settings.auto && !this.daylight.auto) || JSON.stringify(cycle ?? null) !== JSON.stringify(this.daylight.cycle ?? null)) {
      this.offSince = Date.now();
    }
    this.daylight = structuredClone({ ...this.daylight, ...settings, cycle });
    if (!cycle) delete this.daylight.cycle;
    return this.getDaylight();
  }

  /**
   * The demo's stand-in for the worker (docs/DAYLIGHT.md): lamps that are on take the day's brightness and white. A
   * lamp changed since is left alone; one turned off and on again follows once more.
   */
  private follow(site: Site, now: Date): NonNullable<DaylightStatus['auto']> {
    const given: { brightness: number; mirek: number }[] = [];
    for (const l of this.home.lights) {
      if (!l.on) { this.autoSent.delete(l.id); this.autoHeld.delete(l.id); continue; }
      if (!inScope(this.daylight, l)) { this.autoSent.delete(l.id); this.autoHeld.delete(l.id); continue; }
      if (!l.reachable || (!l.supports.dimming && !l.supports.ct)) continue;
      const sent = this.autoSent.get(l.id);
      if (sent !== undefined && sent !== look(l)) this.autoHeld.add(l.id);
      if (this.autoHeld.has(l.id)) continue;
      const target = this.dayLight(site, now, l.id);
      const [min, max] = l.mirekRange ?? [153, 500];
      apply(l, { target: { type: 'light', id: l.id }, brightness: target.brightness, mirek: Math.min(max, Math.max(min, target.mirek)) });
      if (l.effects) l.effect = null;
      this.autoSent.set(l.id, look(l));
      given.push(target);
    }
    const typical = this.dayLight(site, now);
    const middle = (k: 'brightness' | 'mirek') => {
      const all = given.map((g) => g[k]).sort((a, b) => a - b);
      return all.length ? Math.round((all[(all.length - 1) >> 1]! + all[all.length >> 1]!) / 2) : typical[k];
    };
    return { brightness: middle('brightness'), mirek: middle('mirek'), sky: demoSky(site, now).condition, following: given.length };
  }

  /** Tests: make a light stop answering. */
  setReachable(id: string, reachable: boolean) {
    const l = this.home.lights.find((x) => x.id === id);
    if (l) { l.reachable = reachable; l.connectivity = reachable ? 'connected' : 'disconnected'; }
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
  if (!sunset) return { ...status, phase: settings.enabled || settings.auto ? 'too_light' : 'off' };
  const start = sunset.getTime() - 20 * 60_000;
  const dark = sunset.getTime() + 60 * 60_000;
  const level = Math.min(1, Math.max(0, (now.getTime() - start) / (dark - start)));
  const phase = !settings.enabled && !settings.auto ? 'off' : level >= 1 ? 'done' : level > 0 ? 'following' : 'waiting';
  return {
    ...status, phase, level: settings.enabled ? level : 0,
    startsAt: new Date(start).toISOString(), darkAt: new Date(dark).toISOString(),
  };
}
