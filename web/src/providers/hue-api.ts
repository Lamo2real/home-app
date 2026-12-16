import type {
  ApiError, AppScene, CommandResult, DaylightResponse, DaylightSettings, HomeLayout, HomeState, LightCommand,
  MeResponse, Site, SkyResponse,
} from '../../../shared/contract';
import { findBuildings } from '../lib/building';
import { ProviderError, type Provider } from './types';

/** Talks to our backend (CONTRACT.md §7), which talks to the Hue Remote API. */
export class HueApiProvider implements Provider {
  readonly kind = 'hue' as const;

  constructor(private base: string, private token: () => Promise<string | null>) {}

  private async call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    let token: string | null;
    try { token = await this.token(); } catch (e) {
      // Could not refresh the session right now; it is still good and is kept for the next try.
      if ((e as { code?: unknown } | null)?.code === 'network') {
        throw new ProviderError('network', 'No connection. Check your internet and try again.');
      }
      throw new ProviderError('auth_unavailable', "Couldn't check your sign-in just now. Trying again shortly.");
    }
    if (!token) throw new ProviderError('signed_out', 'Your session ended. Sign in again.', 401);
    let res: Response;
    try {
      res = await fetch(`${this.base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        ...(signal ? { signal } : {}),
      });
    } catch {
      throw new ProviderError('network', 'No connection. Check your internet and try again.');
    }
    if (res.status === 204) return undefined as T;
    const json = (await res.json().catch(() => null)) as T | ApiError | null;
    if (!res.ok) {
      const e = (json as ApiError | null)?.error;
      throw new ProviderError(e?.code ?? `http_${res.status}`, e?.message ?? `Request failed (${res.status}).`, res.status);
    }
    return json as T;
  }

  /** An authenticated call to any `/api/*` route (the layout-import client, src/lib/layoutImport.ts). */
  request<T>(method: string, path: string, body?: unknown, opts: { signal?: AbortSignal } = {}): Promise<T> {
    return this.call<T>(method, path, body, opts.signal);
  }

  me() { return this.call<MeResponse>('GET', '/me'); }
  fetchHome() { return this.call<HomeState>('GET', '/home'); }

  async send(commands: LightCommand[]): Promise<CommandResult[]> {
    const out: CommandResult[] = [];
    for (let i = 0; i < commands.length; i += 50) {
      const r = await this.call<{ results: CommandResult[] }>('POST', '/lights/commands', { commands: commands.slice(i, i + 50) });
      out.push(...r.results);
    }
    return out;
  }

  async recallHueScene(id: string) { await this.call('POST', `/hue/scenes/${encodeURIComponent(id)}/recall`); }

  async getLayout(): Promise<HomeLayout | null> {
    try { return await this.call<HomeLayout>('GET', '/layout'); }
    catch (e) { if (e instanceof ProviderError && e.status === 404) return null; throw e; }
  }

  saveLayout(layout: HomeLayout) { return this.call<HomeLayout>('PUT', '/layout', layout); }
  async listScenes() { return (await this.call<{ scenes: AppScene[] }>('GET', '/scenes')).scenes; }
  saveScene(s: AppScene) { return this.call<AppScene>('PUT', `/scenes/${encodeURIComponent(s.id)}`, s); }
  async deleteScene(id: string) { await this.call('DELETE', `/scenes/${encodeURIComponent(id)}`); }
  async hueAuthorizeUrl() { return (await this.call<{ url: string }>('GET', '/hue/authorize')).url; }
  async unlinkHue() { await this.call('DELETE', '/hue/link'); }

  async getSky(): Promise<SkyResponse | null> {
    try { return await this.call<SkyResponse>('GET', '/sky'); }
    catch (e) { if (e instanceof ProviderError && e.code === 'no_site') return null; throw e; }
  }

  getDaylight() { return this.call<DaylightResponse>('GET', '/daylight'); }
  saveDaylight(settings: DaylightSettings) { return this.call<DaylightResponse>('PUT', '/daylight', settings); }
  findBuildings(site: Site) { return findBuildings(site); }
}
