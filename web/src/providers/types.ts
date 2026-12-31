/** The `Provider` interface the store talks to, and `ProviderError` for the API error shape (CONTRACT.md §7). */
import type {
  AppScene, Automation, AutomationResponse, AutomationState, AutomationsResponse, CommandResult, Consent, DaylightResponse,
  DaylightPut, DeviceChange, DevicesResponse, GroupChange, HomeLayout, HomePrefs, HomeState, HueSceneChange,
  HueSceneDetail, InstallCode, LampIdentity, LampSearch, LightCommand, MeResponse, MoodJob, MoodRequest, MotionChange,
  PowerUp, RoomArchetype, SceneRecall, Site, Person, SkyResponse,
} from '../../../shared/contract';
import type { BuildingCandidate } from '../lib/building';

/** Everything the app needs from the outside world. Real (Hue via API) and demo share it. */
export interface Provider {
  readonly kind: 'hue' | 'demo';
  /** The demo as a new person sees it (`?demo=1&new=1`): bridge not connected, sample plan, no place (docs/GETTING-STARTED.md). */
  readonly fresh?: boolean;
  me(): Promise<MeResponse>;
  fetchHome(): Promise<HomeState>;
  send(commands: LightCommand[]): Promise<CommandResult[]>;
  /** v1.29: `recall` plays or stops a scene that can play; left out, the scene is set as before. */
  recallHueScene(id: string, recall?: SceneRecall): Promise<void>;
  getLayout(): Promise<HomeLayout | null>;
  saveLayout(layout: HomeLayout): Promise<HomeLayout>;
  listScenes(): Promise<AppScene[]>;
  saveScene(scene: AppScene): Promise<AppScene>;
  deleteScene(id: string): Promise<void>;
  hueAuthorizeUrl(): Promise<string>;
  unlinkHue(): Promise<void>;
  /**
   * Find new lamps (CONTRACT v1.27 `POST /api/hue/search`, docs/HUE.md): the bridge looks for bulbs, with the code
   * printed on one (a string) or what its QR code holds (v1.28) if it is given. A bridge that will not take a QR's
   * install code is a `ProviderError` `hue_code_refused`.
   */
  searchLamps(by?: string | InstallCode): Promise<void>;
  /** `POST /api/hue/identify` (v1.28): which lamp has a scanned address. Reads only. */
  identifyLamp(mac: string): Promise<LampIdentity>;
  /** `GET /api/hue/search`: whether it is still looking. */
  lampSearch(): Promise<LampSearch>;
  /** `PUT /api/hue/lights/{id}/room`: puts the lamp in that Hue room; null takes it out of its room (v1.29). */
  setLampRoom(lightId: string, roomId: string | null): Promise<void>;

  // ---------- v1.29: everything the Hue app does (CONTRACT.md "v1.29 HTTP API") ----------

  /** Lumen's own order, hiding, zones, folders and shortcuts. Never "not found": nothing saved is version 0. */
  getPrefs(): Promise<HomePrefs>;
  /** Saved like the layout: a stale `version` is `version_conflict`. */
  savePrefs(prefs: HomePrefs): Promise<HomePrefs>;

  listDevices(): Promise<DevicesResponse>;
  changeDevice(id: string, change: DeviceChange): Promise<void>;
  /** The bridge forgets the device. */
  deleteDevice(id: string): Promise<void>;
  setMotion(deviceId: string, change: MotionChange): Promise<void>;
  /** Asks for the firmware install. */
  installUpdate(deviceId: string): Promise<void>;
  setPowerUp(lightIds: string[], powerUp: PowerUp): Promise<CommandResult[]>;
  /** The search for lamps, for a switch, sensor or module; `lampSearch` says whether it is still looking. */
  searchAccessories(): Promise<void>;

  /** `partial`: the room is made, and not all its lamps moved into it. */
  createRoom(room: { name: string; archetype: RoomArchetype; lightIds?: string[] }): Promise<{ id: string; partial?: boolean }>;
  changeRoom(id: string, change: GroupChange): Promise<void>;
  deleteRoom(id: string): Promise<void>;
  changeZone(id: string, change: GroupChange): Promise<void>;
  deleteZone(id: string): Promise<void>;

  getHueScene(id: string): Promise<HueSceneDetail>;
  changeHueScene(id: string, change: HueSceneChange): Promise<void>;
  deleteHueScene(id: string): Promise<void>;
  setSmartScene(id: string, on: boolean): Promise<void>;

  /** An automation made in the Hue app: switched and deleted, never edited. */
  setBridgeAutomation(id: string, enabled: boolean): Promise<void>;
  deleteBridgeAutomation(id: string): Promise<void>;
  getAutomations(): Promise<AutomationsResponse>;
  saveAutomation(automation: Automation): Promise<AutomationResponse>;
  deleteAutomation(id: string): Promise<void>;
  /** Does the first step now (E5). */
  runAutomation(id: string): Promise<AutomationState>;
  stopAutomation(id: string): Promise<AutomationState>;

  /** Describe a mood (D22): a job to ask after. Nothing is saved and no lamp changes. */
  startMood(request: MoodRequest): Promise<MoodJob>;
  getMood(id: string): Promise<MoodJob>;
  /**
   * The weather over the home right now (CONTRACT v1.4 `GET /api/sky`), for the Live sky. Null
   * when the saved layout has no `site` yet (409 `no_site`). Throws ProviderError otherwise.
   */
  getSky(): Promise<SkyResponse | null>;
  /** Automatic lamps (CONTRACT v1.7, v1.33 `GET /api/daylight`): the settings and how today looks. */
  getDaylight(): Promise<DaylightResponse>;
  /** `PUT /api/daylight`. */
  /** `leaving`: the page is closing; the save goes on without it. */
  saveDaylight(settings: DaylightPut, leaving?: boolean): Promise<DaylightResponse>;
  /**
   * The buildings the map knows around the site (docs/BUILDING.md): OpenStreetMap through Overpass, asked by the
   * browser directly; made-up ones in the demo. Throws BuildingSearchError when the map can't be reached.
   */
  findBuildings(site: Site): Promise<BuildingCandidate[]>;
  /** Settings → People (CONTRACT v1.16 `/api/users`): the owner only. */
  listPeople(): Promise<Person[]>;
  addPerson(name: string, email: string): Promise<Person>;
  changePerson(id: string, change: { name?: string; email?: string }): Promise<Person>;
  invitePerson(id: string): Promise<Person>;
  setPersonActive(id: string, active: boolean): Promise<Person>;
  deletePerson(id: string): Promise<void>;
  /** Settings → Stop emails and Delete my account (CONTRACT v1.17). Real accounts only: the demo has neither. */
  stopEmails?(): Promise<{ consent: Consent }>;
  deleteAccount?(): Promise<unknown>;
}

export class ProviderError extends Error {
  constructor(public code: string, message: string, public status = 0) {
    super(message);
  }
}

/** The sentence for a call that could not reach the network at all. */
export const NETWORK_TEXT = 'No connection. Check your internet and try again.';
export const networkError = () => new ProviderError('network', NETWORK_TEXT);

/** The error's `code`, from a ProviderError or anything shaped like one. */
export const errorCode = (e: unknown): string | undefined => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
};
/** True when `e` is an API error with this code. */
export const hasCode = (e: unknown, code: string) => errorCode(e) === code;

/** The error's own sentence when it is short enough to show, else `fallback`. A fault in the code itself is never one. */
export function shortMessage(e: unknown, fallback = 'Something went wrong. Try again.'): string {
  const msg = e instanceof TypeError || e instanceof ReferenceError || e instanceof SyntaxError || e instanceof RangeError ? '' : (e as { message?: unknown } | null)?.message;
  return typeof msg === 'string' && msg && msg.length < 160 ? msg : fallback;
}
