/** The real backend client (CONTRACT.md §7; docs/HUE.md "Being gentle"). */
import type {
  ApiError, AppScene, Automation, AutomationResponse, AutomationState, AutomationsResponse, CommandResult,
  DaylightResponse, DaylightPut, DeviceChange, DevicesResponse, GroupChange, HomeLayout, HomePrefs, HomeState,
  HueSceneChange, HueSceneDetail, InstallCode, LampIdentity, LampSearch, LightCommand, MeResponse, MoodJob, MoodRequest,
  MotionChange, PeopleResponse, PersonResponse, PowerUp, RoomArchetype, SceneRecall, Site, SkyResponse,
} from '../../../shared/contract';
import { findBuildings } from '../lib/building';
import { deleteAccount, stopEmails } from '../lib/consent';
import { powerUpInParts } from '../lib/power-up';
import { API_TIMEOUT_MS, CHANGE_TIMEOUT_MS, COMMAND_TIMEOUT_MS, timed } from '../lib/timeout';
import { errorCode, networkError, ProviderError, type Provider } from './types';

/** The backend takes at most this many commands per request (CONTRACT.md §7). */
const MAX_COMMANDS_PER_REQUEST = 50;

/** A browser refuses a request that outlives its page over 64 KiB, all of them together: a little under it. */
const OUTLIVE_MAX_BYTES = 60_000;

/** Talks to our backend (CONTRACT.md §7), which talks to the Hue Remote API. */
export class HueApiProvider implements Provider {
  readonly kind = 'hue' as const;

  constructor(private base: string, private token: () => Promise<string | null>) {}

  /**
   * An authenticated call to any `/api/*` route (also used by the layout-import client, src/lib/layoutImport.ts). It
   * always ends: a caller with a `signal` keeps its own time limit, every other call gets `limit` ms (lib/timeout.ts).
   */
  request<T>(
    method: string, path: string, body?: unknown,
    { signal, limit = method === 'GET' ? API_TIMEOUT_MS : CHANGE_TIMEOUT_MS, outlive }: { signal?: AbortSignal; limit?: number; outlive?: boolean } = {},
  ): Promise<T> {
    return signal ? this.ask<T>(method, path, body, signal, outlive) : timed(limit, (stop) => this.ask<T>(method, path, body, stop, outlive));
  }

  /** `outlive`: it goes on when the page is closed or loaded again, if it is small enough for the browser to allow that. */
  private async ask<T>(method: string, path: string, body: unknown, signal: AbortSignal, outlive = false): Promise<T> {
    let token: string | null;
    try { token = await this.token(); } catch (e) {
      // Could not refresh the session right now; it is still good and is kept for the next try.
      if (errorCode(e) === 'network') throw networkError();
      throw new ProviderError('auth_unavailable', "Couldn't check your sign-in just now. Trying again shortly.");
    }
    if (!token) throw new ProviderError('signed_out', 'Your session ended. Sign in again.', 401);
    const text = body !== undefined ? JSON.stringify(body) : undefined;
    let res: Response;
    try {
      res = await fetch(`${this.base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: text,
        signal,
        ...(outlive && text && new Blob([text]).size <= OUTLIVE_MAX_BYTES ? { keepalive: true } : {}),
      });
    } catch {
      throw networkError();
    }
    if (res.status === 204) return undefined as T;
    const json = (await res.json().catch(() => null)) as T | ApiError | null;
    if (!res.ok) {
      const e = (json as ApiError | null)?.error;
      // Turned off or deleted by the owner: the same as a session that ended (docs/PEOPLE.md).
      if (e?.code === 'account_off') throw new ProviderError('signed_out', 'This account is turned off. Ask the person who invited you.', 401);
      throw new ProviderError(e?.code ?? `http_${res.status}`, e?.message ?? `Request failed (${res.status}).`, res.status);
    }
    return json as T;
  }

  me() { return this.request<MeResponse>('GET', '/me'); }
  fetchHome() { return this.request<HomeState>('GET', '/home'); }

  async send(commands: LightCommand[]): Promise<CommandResult[]> {
    const out: CommandResult[] = [];
    for (let i = 0; i < commands.length; i += MAX_COMMANDS_PER_REQUEST) {
      const r = await this.request<{ results: CommandResult[] }>('POST', '/lights/commands', { commands: commands.slice(i, i + MAX_COMMANDS_PER_REQUEST) }, { limit: COMMAND_TIMEOUT_MS });
      out.push(...r.results);
    }
    return out;
  }

  async recallHueScene(id: string, recall?: SceneRecall) { await this.request('POST', `/hue/scenes/${encodeURIComponent(id)}/recall`, recall, { limit: COMMAND_TIMEOUT_MS }); }

  async getLayout(): Promise<HomeLayout | null> {
    let layout: HomeLayout | null;
    try { layout = await this.request<HomeLayout | null>('GET', '/layout'); }
    catch (e) { if (e instanceof ProviderError && e.status === 404) return null; throw e; }
    // Only a 404 means "nothing saved yet". A page that is not our API's (a hotel's Wi-Fi sign-in) says nothing about the plan.
    if (!layout) throw new ProviderError('bad_answer', 'Lumen isn’t answering right now. Try again in a moment.');
    return layout;
  }

  /** Sent when Lumen is left, too (Store.setVisible): the browser must not drop it with the page. */
  saveLayout(layout: HomeLayout) { return this.request<HomeLayout>('PUT', '/layout', layout, { outlive: true }); }
  async listScenes() { return (await this.request<{ scenes: AppScene[] }>('GET', '/scenes')).scenes; }
  saveScene(s: AppScene) { return this.request<AppScene>('PUT', `/scenes/${encodeURIComponent(s.id)}`, s); }
  async deleteScene(id: string) { await this.request('DELETE', `/scenes/${encodeURIComponent(id)}`); }
  async hueAuthorizeUrl() { return (await this.request<{ url: string }>('GET', '/hue/authorize')).url; }
  async unlinkHue() { await this.request('DELETE', '/hue/link'); }
  async searchLamps(by?: string | InstallCode) {
    await this.request('POST', '/hue/search', !by ? {} : typeof by === 'string' ? { code: by } : { installCode: by });
  }
  identifyLamp(mac: string) { return this.request<LampIdentity>('POST', '/hue/identify', { mac }); }
  lampSearch() { return this.request<LampSearch>('GET', '/hue/search'); }
  async setLampRoom(lightId: string, roomId: string | null) { await this.request('PUT', `/hue/lights/${encodeURIComponent(lightId)}/room`, { roomId }); }

  /** A write whose answer says nothing more than that it worked. */
  private async change(method: string, path: string, body?: unknown) { await this.request(method, path, body, { limit: COMMAND_TIMEOUT_MS }); }

  getPrefs() { return this.request<HomePrefs>('GET', '/prefs'); }
  savePrefs(prefs: HomePrefs) { return this.request<HomePrefs>('PUT', '/prefs', prefs, { outlive: true }); }

  listDevices() { return this.request<DevicesResponse>('GET', '/devices'); }
  changeDevice(id: string, change: DeviceChange) { return this.change('PUT', `/hue/devices/${encodeURIComponent(id)}`, change); }
  deleteDevice(id: string) { return this.change('DELETE', `/hue/devices/${encodeURIComponent(id)}`); }
  setMotion(id: string, change: MotionChange) { return this.change('PUT', `/hue/devices/${encodeURIComponent(id)}/motion`, change); }
  installUpdate(id: string) { return this.change('POST', `/hue/devices/${encodeURIComponent(id)}/update`); }
  /** At most 50 lamps a request, as for commands. */
  setPowerUp(lightIds: string[], powerUp: PowerUp) {
    const parts: [string[], PowerUp][] = [];
    for (let i = 0; i < lightIds.length; i += MAX_COMMANDS_PER_REQUEST) parts.push([lightIds.slice(i, i + MAX_COMMANDS_PER_REQUEST), powerUp]);
    return powerUpInParts(parts, async (ids, setting) =>
      (await this.request<{ results: CommandResult[] }>('PUT', '/hue/power-up', { lightIds: ids, powerUp: setting }, { limit: COMMAND_TIMEOUT_MS })).results);
  }
  searchAccessories() { return this.change('POST', '/hue/search', { for: 'accessory' }); }

  createRoom(room: { name: string; archetype: RoomArchetype; lightIds?: string[] }) {
    return this.request<{ id: string; partial?: boolean }>('POST', '/hue/rooms', room, { limit: COMMAND_TIMEOUT_MS });
  }
  changeRoom(id: string, change: GroupChange) { return this.change('PUT', `/hue/rooms/${encodeURIComponent(id)}`, change); }
  deleteRoom(id: string) { return this.change('DELETE', `/hue/rooms/${encodeURIComponent(id)}`); }
  changeZone(id: string, change: GroupChange) { return this.change('PUT', `/hue/zones/${encodeURIComponent(id)}`, change); }
  deleteZone(id: string) { return this.change('DELETE', `/hue/zones/${encodeURIComponent(id)}`); }

  getHueScene(id: string) { return this.request<HueSceneDetail>('GET', `/hue/scenes/${encodeURIComponent(id)}`); }
  changeHueScene(id: string, change: HueSceneChange) { return this.change('PUT', `/hue/scenes/${encodeURIComponent(id)}`, change); }
  deleteHueScene(id: string) { return this.change('DELETE', `/hue/scenes/${encodeURIComponent(id)}`); }
  setSmartScene(id: string, on: boolean) { return this.change('PUT', `/hue/smart-scenes/${encodeURIComponent(id)}`, { on }); }

  setBridgeAutomation(id: string, enabled: boolean) { return this.change('PUT', `/hue/automations/${encodeURIComponent(id)}`, { enabled }); }
  deleteBridgeAutomation(id: string) { return this.change('DELETE', `/hue/automations/${encodeURIComponent(id)}`); }
  getAutomations() { return this.request<AutomationsResponse>('GET', '/automations'); }
  saveAutomation(a: Automation) { return this.request<AutomationResponse>('PUT', `/automations/${encodeURIComponent(a.id)}`, a); }
  async deleteAutomation(id: string) { await this.request('DELETE', `/automations/${encodeURIComponent(id)}`); }
  private async playing(id: string, what: 'run' | 'stop') {
    return (await this.request<{ state: AutomationState }>('POST', `/automations/${encodeURIComponent(id)}/${what}`, undefined, { limit: COMMAND_TIMEOUT_MS })).state;
  }
  runAutomation(id: string) { return this.playing(id, 'run'); }
  stopAutomation(id: string) { return this.playing(id, 'stop'); }

  async startMood(request: MoodRequest) { return (await this.request<{ job: MoodJob }>('POST', '/mood', request)).job; }
  async getMood(id: string) { return (await this.request<{ job: MoodJob }>('GET', `/mood/${encodeURIComponent(id)}`)).job; }

  async getSky(): Promise<SkyResponse | null> {
    try { return await this.request<SkyResponse>('GET', '/sky'); }
    catch (e) { if (e instanceof ProviderError && e.code === 'no_site') return null; throw e; }
  }

  getDaylight() { return this.request<DaylightResponse>('GET', '/daylight'); }
  saveDaylight(settings: DaylightPut, leaving = false) { return this.request<DaylightResponse>('PUT', '/daylight', settings, { outlive: leaving }); }
  findBuildings(site: Site) { return findBuildings(site); }

  async listPeople() { return (await this.request<PeopleResponse>('GET', '/users')).people; }
  private async person(method: string, path: string, body?: unknown) {
    return (await this.request<PersonResponse>(method, `/users${path}`, body)).person;
  }
  addPerson(name: string, email: string) { return this.person('POST', '', { name, email }); }
  changePerson(id: string, change: { name?: string; email?: string }) { return this.person('PUT', `/${encodeURIComponent(id)}`, change); }
  invitePerson(id: string) { return this.person('POST', `/${encodeURIComponent(id)}/invite`); }
  setPersonActive(id: string, active: boolean) { return this.person('PUT', `/${encodeURIComponent(id)}/active`, { active }); }
  async deletePerson(id: string) { await this.request('DELETE', `/users/${encodeURIComponent(id)}`); }
  stopEmails() { return stopEmails(this); }
  deleteAccount() { return deleteAccount(this); }
}
