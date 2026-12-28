import type {
  AppScene, CommandResult, DaylightResponse, DaylightSettings, HomeLayout, HomeState, Light, LightCommand, MeResponse,
  SkyResponse,
  Person, InstallCode,
  Automation, AutomationResponse, AutomationState, AutomationsResponse, Device, DeviceChange, DevicesResponse, GroupChange,
  HomePrefs, HueSceneChange, HueSceneDetail, MoodJob, MoodRequest, MotionChange, PowerUp, RoomArchetype, SceneRecall,
} from '../../shared/contract';
import { emptyPrefs } from '../src/lib/prefs';
import type { BuildingCandidate } from '../src/lib/building';
import { ProviderError, type Provider } from '../src/providers/types';

/** An in-memory `localStorage`; `map` is what it holds. */
export function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
    map,
  };
}

export function light(id: string, extra: Partial<Light> = {}): Light {
  return {
    id, name: id, archetype: 'classic_bulb', roomId: 'r1',
    on: false, brightness: 0, mirek: 366, xy: null, colorMode: 'ct',
    supports: { dimming: true, ct: true, color: false }, mirekRange: [153, 500], reachable: true,
    ...extra,
  };
}

export function hueHome(lights: Light[] = [light('l1'), light('l2')]): HomeState {
  return {
    source: 'hue',
    bridge: { id: 'b', name: 'Bridge' },
    rooms: lights.length ? [{ id: 'r1', name: 'Living', archetype: 'living_room', lightIds: lights.map((l) => l.id), groupedLightId: 'g1' }] : [],
    lights,
    hueScenes: [],
    fetchedAt: new Date().toISOString(),
  };
}

type Handler<T> = () => Promise<T>;

/**
 * A Hue-mode provider whose every call can be scripted. By default it behaves like a
 * linked, healthy bridge that applies commands at once and checks layout versions like the API.
 */
export class FakeHue implements Provider {
  readonly kind = 'hue' as const;
  linked = true;
  home: HomeState = hueHome();
  stored: HomeLayout | null = null;
  scenes: AppScene[] = [];
  calls: Record<string, number> = {};
  /** Commands land on the lights when true; otherwise they are accepted and ignored. */
  apply = true;
  onFetch: Handler<HomeState> | null = null;
  onSend: ((c: LightCommand[]) => Promise<CommandResult[]>) | null = null;
  onSave: ((l: HomeLayout) => Promise<HomeLayout>) | null = null;
  onSaveScene: Handler<AppScene> | null = null;
  onDeleteScene: Handler<void> | null = null;
  onUnlink: Handler<void> | null = null;
  /** `GET /api/sky`: by default the API's answer for the stored layout (null without a site). */
  sky: SkyResponse = {
    cloudCover: 10, directRadiation: 600, diffuseRadiation: 90, isDay: true, condition: 'clear',
    fetchedAt: '2026-06-21T11:00:00Z', stale: false,
  };
  onSky: Handler<SkyResponse | null> | null = null;
  /** `GET`/`PUT /api/daylight`: kept in memory; the status is whatever a test puts here. */
  daylight: DaylightResponse = {
    settings: { enabled: false, roomIds: null, brightness: 70 },
    status: { phase: 'off', level: 0, startsAt: null, darkAt: null, weather: 'live', handsOff: [], lastRunAt: null },
  };

  private count(name: string) { this.calls[name] = (this.calls[name] ?? 0) + 1; }

  async me(): Promise<MeResponse> {
    this.count('me');
    return { user: { sub: 'u' }, hue: { linked: this.linked, clientConfigured: true } };
  }

  async fetchHome(): Promise<HomeState> {
    this.count('fetchHome');
    if (this.onFetch) return this.onFetch();
    return structuredClone(this.home);
  }

  async send(commands: LightCommand[]): Promise<CommandResult[]> {
    this.count('send');
    if (this.onSend) return this.onSend(commands);
    if (this.apply) this.applyNow(commands);
    return commands.map((c) => ({ target: c.target, ok: true }));
  }

  applyNow(commands: LightCommand[]) {
    for (const c of commands) {
      const ids = c.target.type === 'light' ? [c.target.id] : c.target.id === this.home.allGroupedLightId ? this.home.lights.map((l) => l.id)
        : [...this.home.rooms, ...(this.home.hueZones ?? [])].find((r) => r.groupedLightId === c.target.id)?.lightIds ?? [];
      for (const id of ids) {
        const l = this.home.lights.find((x) => x.id === id)!;
        if (c.on !== undefined) l.on = c.on;
        if (c.brightness !== undefined) l.brightness = c.brightness;
        if (c.mirek !== undefined) { l.mirek = c.mirek; l.xy = null; l.colorMode = 'ct'; }
        if (c.xy) { l.xy = c.xy; l.mirek = null; l.colorMode = 'xy'; }
        if (c.gradient && l.gradient) l.gradient = { ...l.gradient, ...c.gradient };
        if (c.effect) l.effect = c.effect.name === 'no_effect' ? null : c.effect;
      }
    }
  }

  onRecall: Handler<void> | null = null;
  recalls: [string, SceneRecall | undefined][] = [];
  async recallHueScene(id: string, recall?: SceneRecall) { this.count('recallHueScene'); this.recalls.push([id, recall]); if (this.onRecall) return this.onRecall(); }

  // ---------- v1.29 ----------

  prefs: HomePrefs = emptyPrefs();
  onGetPrefs: Handler<HomePrefs> | null = null;
  onSavePrefs: ((p: HomePrefs) => Promise<HomePrefs>) | null = null;
  devices: Device[] = [];
  automations: Automation[] = [];
  states: AutomationState[] = [];
  hueSceneDetails: HueSceneDetail[] = [];
  /** Thrown by the next write to the bridge (rooms, zones, scenes, devices, automations). */
  writeError: ProviderError | null = null;
  /** Every write made, as `[name, ...arguments]`. */
  writes: unknown[][] = [];
  private write(name: string, ...args: unknown[]) {
    this.count(name);
    const error = this.writeError;
    this.writeError = null;
    if (error) throw error;
    this.writes.push([name, ...structuredClone(args)]);
  }

  async getPrefs() { this.count('getPrefs'); return this.onGetPrefs ? this.onGetPrefs() : structuredClone(this.prefs); }
  async savePrefs(prefs: HomePrefs) {
    this.count('savePrefs');
    if (this.onSavePrefs) return this.onSavePrefs(prefs);
    return this.commitPrefs(prefs);
  }
  /** The API's version check, like the layout's. */
  commitPrefs(prefs: HomePrefs): HomePrefs {
    if (prefs.version !== this.prefs.version) throw new ProviderError('version_conflict', 'This was changed on another device.', 409);
    this.prefs = { ...structuredClone(prefs), version: prefs.version + 1 };
    return structuredClone(this.prefs);
  }

  async listDevices(): Promise<DevicesResponse> { this.count('listDevices'); return structuredClone({ devices: this.devices, fetchedAt: new Date().toISOString(), stale: false }); }
  async changeDevice(id: string, change: DeviceChange) { this.write('changeDevice', id, change); }
  async deleteDevice(id: string) { this.write('deleteDevice', id); this.devices = this.devices.filter((d) => d.id !== id); }
  async setMotion(id: string, change: MotionChange) { this.write('setMotion', id, change); }
  async installUpdate(id: string) { this.write('installUpdate', id); }
  async setPowerUp(lightIds: string[], powerUp: PowerUp): Promise<CommandResult[]> {
    this.write('setPowerUp', lightIds, powerUp);
    return lightIds.map((id) => ({ target: { type: 'light', id }, ok: true }));
  }
  async searchAccessories() { this.write('searchAccessories'); }

  async createRoom(room: { name: string; archetype: RoomArchetype; lightIds?: string[] }) { this.write('createRoom', room); return { id: 'new-room' }; }
  async changeRoom(id: string, change: GroupChange) { this.write('changeRoom', id, change); }
  async deleteRoom(id: string) { this.write('deleteRoom', id); this.home.rooms = this.home.rooms.filter((r) => r.id !== id); }
  async changeZone(id: string, change: GroupChange) { this.write('changeZone', id, change); }
  async deleteZone(id: string) { this.write('deleteZone', id); }

  async getHueScene(id: string): Promise<HueSceneDetail> {
    this.count('getHueScene');
    const s = this.hueSceneDetails.find((x) => x.id === id);
    if (!s) throw new ProviderError('not_found', 'That scene is not there any more.', 404);
    return structuredClone(s);
  }
  async changeHueScene(id: string, change: HueSceneChange) { this.write('changeHueScene', id, change); }
  async deleteHueScene(id: string) { this.write('deleteHueScene', id); }
  async setSmartScene(id: string, on: boolean) { this.write('setSmartScene', id, on); }

  async setBridgeAutomation(id: string, enabled: boolean) { this.write('setBridgeAutomation', id, enabled); }
  async deleteBridgeAutomation(id: string) { this.write('deleteBridgeAutomation', id); }
  async getAutomations(): Promise<AutomationsResponse> { this.count('getAutomations'); return structuredClone({ automations: this.automations, states: this.states, bridge: [] }); }
  private state(id: string, running = false): AutomationState { return { id, running, nextAt: null, endsAt: null, lastRunAt: null, lastError: null }; }
  async saveAutomation(a: Automation): Promise<AutomationResponse> {
    this.write('saveAutomation', a);
    this.automations = [...this.automations.filter((x) => x.id !== a.id), structuredClone(a)];
    return structuredClone({ automation: a, state: this.state(a.id) });
  }
  async deleteAutomation(id: string) { this.write('deleteAutomation', id); this.automations = this.automations.filter((a) => a.id !== id); }
  async runAutomation(id: string) { this.write('runAutomation', id); return this.state(id, true); }
  async stopAutomation(id: string) { this.write('stopAutomation', id); return this.state(id); }

  /** What `getMood` answers, one per call; the last one stays. */
  moodJobs: MoodJob[] = [];
  async startMood(request: MoodRequest): Promise<MoodJob> {
    this.write('startMood', request);
    return { id: 'm_1', status: 'queued', createdAt: new Date().toISOString(), text: request.text, groupId: request.groupId ?? null, result: null, error: null };
  }
  async getMood(): Promise<MoodJob> {
    this.count('getMood');
    const job = this.moodJobs.length > 1 ? this.moodJobs.shift()! : this.moodJobs[0];
    if (!job) throw new ProviderError('no_job', 'That idea is not there any more.', 404);
    return structuredClone(job);
  }

  async getLayout(): Promise<HomeLayout | null> {
    this.count('getLayout');
    return this.stored ? structuredClone(this.stored) : null;
  }

  async saveLayout(layout: HomeLayout): Promise<HomeLayout> {
    this.count('saveLayout');
    if (this.onSave) return this.onSave(layout);
    return this.commitLayout(layout);
  }

  /** The API's optimistic check (api/src/home_api/store.py). */
  commitLayout(layout: HomeLayout): HomeLayout {
    if (this.stored && this.stored.version !== layout.version) {
      throw new ProviderError('version_conflict', 'The layout changed.', 409);
    }
    this.stored = { ...structuredClone(layout), version: layout.version + 1 };
    return structuredClone(this.stored);
  }

  async listScenes() { this.count('listScenes'); return structuredClone(this.scenes); }
  async saveScene(s: AppScene) {
    this.count('saveScene');
    if (this.onSaveScene) return this.onSaveScene();
    this.scenes = [...this.scenes.filter((x) => x.id !== s.id), s];
    return s;
  }
  async deleteScene(id: string) {
    this.count('deleteScene');
    if (this.onDeleteScene) return this.onDeleteScene();
    this.scenes = this.scenes.filter((x) => x.id !== id);
  }
  async hueAuthorizeUrl() { return 'https://example.invalid/authorize'; }
  /** Find new lamps (CONTRACT v1.27): the codes searched with, whether the bridge is still looking, and what a try throws. */
  codes: (string | InstallCode | undefined)[] = [];
  /** Scanning (v1.28): the lamp at each address Hue knows. */
  addresses: Record<string, string> = {};
  searching = false;
  onSearch: Handler<void> | null = null;
  async searchLamps(code?: string | InstallCode) { this.count('searchLamps'); this.codes.push(code); if (this.onSearch) return this.onSearch(); }
  async identifyLamp(mac: string) { this.count('identifyLamp'); return { lightId: this.addresses[mac.toLowerCase()] ?? null }; }
  async lampSearch() { this.count('lampSearch'); return { active: this.searching }; }
  async setLampRoom(lightId: string, roomId: string | null) {
    this.count('setLampRoom');
    for (const r of this.home.rooms) r.lightIds = r.lightIds.filter((id) => id !== lightId);
    this.home.rooms.find((r) => r.id === roomId)?.lightIds.push(lightId);
    const lamp = this.home.lights.find((l) => l.id === lightId);
    if (lamp) lamp.roomId = roomId;
  }

  async unlinkHue() { this.count('unlinkHue'); if (this.onUnlink) return this.onUnlink(); }
  async getDaylight(): Promise<DaylightResponse> {
    this.count('getDaylight');
    return structuredClone(this.daylight);
  }

  async saveDaylight(settings: DaylightSettings): Promise<DaylightResponse> {
    this.count('saveDaylight');
    this.daylight = { ...this.daylight, settings: structuredClone(settings) };
    return structuredClone(this.daylight);
  }

  async getSky(): Promise<SkyResponse | null> {
    this.count('getSky');
    if (this.onSky) return this.onSky();
    return this.stored?.site ? structuredClone(this.sky) : null;
  }

  async findBuildings(): Promise<BuildingCandidate[]> {
    this.count('findBuildings');
    return [];
  }

  people: Person[] = [];
  async listPeople() { this.count('listPeople'); return structuredClone(this.people); }
  async addPerson(name: string, email: string): Promise<Person> {
    this.count('addPerson');
    const p: Person = { id: email, name, email, status: 'invited', role: 'member', you: false, createdAt: null };
    this.people.push(p);
    return { ...p };
  }
  async changePerson(id: string, change: { name?: string; email?: string }) { this.count('changePerson'); return this.patch(id, change); }
  async invitePerson(id: string) { this.count('invitePerson'); return this.patch(id, {}); }
  async setPersonActive(id: string, active: boolean) { this.count('setPersonActive'); return this.patch(id, { status: active ? 'active' : 'off' }); }
  async deletePerson(id: string) { this.count('deletePerson'); this.people = this.people.filter((p) => p.id !== id); }
  private patch(id: string, change: Partial<Person>): Person {
    const p = this.people.find((x) => x.id === id);
    if (!p) throw new ProviderError('no_person', 'That person is not there any more.', 404);
    Object.assign(p, change);
    return { ...p };
  }
}

/** A promise you resolve or reject from outside. */
export function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
