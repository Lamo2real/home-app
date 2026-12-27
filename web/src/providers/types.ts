/** The `Provider` interface the store talks to, and `ProviderError` for the API error shape (CONTRACT.md §7). */
import type {
  AppScene, CommandResult, Consent, DaylightResponse, DaylightSettings, HomeLayout, HomeState, InstallCode, LampIdentity,
  LampSearch, LightCommand, MeResponse, Site, Person, SkyResponse,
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
  recallHueScene(id: string): Promise<void>;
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
  /** `PUT /api/hue/lights/{id}/room`: puts the lamp in that Hue room. */
  setLampRoom(lightId: string, roomId: string): Promise<void>;
  /**
   * The weather over the home right now (CONTRACT v1.4 `GET /api/sky`), for the Live sky. Null
   * when the saved layout has no `site` yet (409 `no_site`). Throws ProviderError otherwise.
   */
  getSky(): Promise<SkyResponse | null>;
  /** Lights follow the daylight (CONTRACT v1.7 `GET /api/daylight`): the settings and how tonight looks. */
  getDaylight(): Promise<DaylightResponse>;
  /** `PUT /api/daylight`. */
  saveDaylight(settings: DaylightSettings): Promise<DaylightResponse>;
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
