import type {
  AppScene, CommandResult, HomeLayout, HomeState, Light, LightCommand, MeResponse,
} from '../../../shared/contract';
import demoLayout from '../engine/demo-layout.json';
import type { Provider } from './types';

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
        brightness: evening ? 55 : 0,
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

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Simulated bridge. Commands land after 120–450 ms, like real hardware, so the
 * pending state shows in the UI exactly as it will with Hue.
 */
export class DemoProvider implements Provider {
  readonly kind = 'demo' as const;
  private layout: HomeLayout = structuredClone(demoLayout) as HomeLayout;
  private home: HomeState = initialHome(this.layout);
  private scenes: AppScene[] = [];

  constructor(private latency: [number, number] = [120, 450]) {}

  private delay() {
    const [lo, hi] = this.latency;
    return wait(lo + Math.random() * (hi - lo));
  }

  async me(): Promise<MeResponse> {
    return { user: { sub: 'demo' }, hue: { linked: false, clientConfigured: false } };
  }

  async fetchHome(): Promise<HomeState> {
    await wait(40);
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
      void this.delay().then(() => {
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
    return structuredClone(this.layout);
  }

  async listScenes() { return structuredClone(this.scenes); }
  async saveScene(s: AppScene) { this.scenes = [...this.scenes.filter((x) => x.id !== s.id), s]; return s; }
  async deleteScene(id: string) { this.scenes = this.scenes.filter((x) => x.id !== id); }
  async hueAuthorizeUrl(): Promise<string> { throw new Error('Sign in to connect your Hue bridge.'); }
  async unlinkHue() {}

  /** Tests: make a light stop answering. */
  setReachable(id: string, reachable: boolean) {
    const l = this.home.lights.find((x) => x.id === id);
    if (l) l.reachable = reachable;
  }
}
