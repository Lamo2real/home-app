import { useRef, useSyncExternalStore } from 'react';
import type {
  AppScene, HomeLayout, HomeState, Light, LightTarget, MeResponse, TimeOfDay,
} from '../../../shared/contract';
import demoLayout from '../engine/demo-layout.json';
import { BUILT_IN_SCENES, matches, planScene, toCommand } from '../lib/scenes';
import { matchRooms, placeLights, unlinkedCopy } from '../lib/placement';
import type { Provider } from '../providers/types';
import { ProviderError } from '../providers/types';

export type Status = 'booting' | 'signed_out' | 'unlinked' | 'ready' | 'error';
export type Selection = { kind: 'light'; id: string } | null;
export type Pending = { target: LightTarget; since: number };

export type AppState = {
  status: Status;
  mode: 'demo' | 'hue';
  message: string | null;          // last problem, phrased for the owner
  me: MeResponse | null;
  layout: HomeLayout;
  home: HomeState | null;
  pending: Record<string, Pending>;
  failed: Record<string, string>;  // lightId -> reason
  customScenes: AppScene[];
  selection: Selection;
  focusRoom: string | null;        // layout room id
  timeOfDay: TimeOfDay;
  editMode: boolean;
  lastSync: number | null;
  online: boolean;
};

const CONFIRM_TIMEOUT = 4000;

function defaultTimeOfDay(d = new Date()): TimeOfDay {
  const h = d.getHours() + d.getMinutes() / 60;
  if (h >= 5 && h < 8) return 'sunrise';
  if (h >= 8 && h < 17) return 'afternoon';
  if (h >= 17 && h < 19.5) return 'sunset';
  if (h >= 19.5 && h < 21) return 'blue_hour';
  return 'night';
}

export class Store {
  private state: AppState;
  private listeners = new Set<() => void>();
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private inflight = false;
  private sliderQueue = new Map<string, { target: LightTarget; type: 'light' | 'grouped_light' }>();
  private sliderTimer: ReturnType<typeof setTimeout> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private roomTimer: ReturnType<typeof setTimeout> | null = null;
  private visible = typeof document === 'undefined' ? true : document.visibilityState === 'visible';

  constructor(public provider: Provider, opts: { status?: Status } = {}) {
    this.state = {
      status: opts.status ?? 'booting',
      mode: provider.kind,
      message: null,
      me: null,
      layout: structuredClone(demoLayout) as HomeLayout,
      home: null,
      pending: {},
      failed: {},
      customScenes: [],
      selection: null,
      focusRoom: null,
      timeOfDay: defaultTimeOfDay(),
      editMode: false,
      lastSync: null,
      online: typeof navigator === 'undefined' ? true : navigator.onLine,
    };
  }

  get = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  private set(patch: Partial<AppState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  get scenes(): AppScene[] { return [...BUILT_IN_SCENES, ...this.state.customScenes]; }

  // ---------- lifecycle ----------

  /** Called by the sign-in screen once Cognito has issued tokens. */
  signedIn() {
    this.set({ status: 'booting', message: null });
    void this.boot();
  }

  /** Back to the sign-in screen (session ended or user asked to switch account). */
  signedOut() {
    this.set({ status: 'signed_out' });
  }

  async boot() {
    if (this.state.status === 'signed_out') return;
    try {
      const me = await this.provider.me();
      this.set({ me });
      if (this.provider.kind === 'hue' && !me.hue.linked) {
        this.set({ status: 'unlinked' });
        return;
      }
      const [layout, scenes] = await Promise.all([this.provider.getLayout(), this.provider.listScenes()]);
      this.set({
        layout: layout ?? (this.provider.kind === 'demo' ? this.state.layout : unlinkedCopy(this.state.layout)),
        customScenes: scenes,
      });
      await this.refresh();
      this.set({ status: 'ready' });
      this.schedule();
    } catch (e) {
      this.fail(e);
    }
  }

  private fail(e: unknown) {
    if (e instanceof ProviderError && e.code === 'signed_out') { this.set({ status: 'signed_out', message: e.message }); return; }
    if (e instanceof ProviderError && (e.code === 'hue_not_linked' || e.code === 'hue_client_not_configured')) { this.set({ status: 'unlinked' }); return; }
    const message = e instanceof Error ? e.message : 'Something went wrong.';
    if (this.state.status === 'ready') this.set({ message });
    else this.set({ status: 'error', message });
  }

  setVisible(visible: boolean) {
    this.visible = visible;
    if (visible) { void this.refresh(); this.schedule(); }
    else if (this.pollTimer) { clearTimeout(this.pollTimer); this.pollTimer = null; }
  }

  setOnline(online: boolean) {
    this.set({ online });
    if (online) void this.refresh();
  }

  private schedule() {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    if (!this.visible || this.state.status !== 'ready') return;
    const busy = Object.keys(this.state.pending).length > 0;
    const every = busy ? 700 : this.provider.kind === 'demo' ? 3000 : 5000;
    this.pollTimer = setTimeout(async () => { await this.refresh(); this.schedule(); }, every);
  }

  /** Fetch the truth and reconcile pending commands against it. */
  async refresh() {
    if (this.inflight) return;
    this.inflight = true;
    try {
      const home = await this.provider.fetchHome();
      this.reconcile(home);
      if (this.state.message && this.state.status === 'ready') this.set({ message: null });
    } catch (e) {
      this.fail(e);
    } finally {
      this.inflight = false;
    }
  }

  private reconcile(home: HomeState) {
    const now = Date.now();
    const pending = { ...this.state.pending };
    const failed = { ...this.state.failed };
    for (const l of home.lights) {
      const p = pending[l.id];
      if (p) {
        if (matches(l, p.target)) { delete pending[l.id]; delete failed[l.id]; }
        else if (now - p.since > CONFIRM_TIMEOUT) {
          delete pending[l.id];
          failed[l.id] = l.reachable ? 'timeout' : 'unreachable';
        }
      } else if (failed[l.id] && failed[l.id] !== 'unreachable' && l.reachable) {
        // A later report clears a stale failure once nothing is in flight.
        delete failed[l.id];
      }
      if (!l.reachable) failed[l.id] = 'unreachable';
      else if (failed[l.id] === 'unreachable') delete failed[l.id];
    }
    let layout = this.state.layout;
    if (home.source === 'hue') {
      const placed = placeLights(layout, home);
      if (placed.changed) { layout = placed.layout; this.queueLayoutSave(); }
    }
    this.set({ home, pending, failed, layout, lastSync: now });
  }

  // ---------- commands ----------

  private markPending(expected: Map<string, LightTarget>) {
    const pending = { ...this.state.pending };
    const failed = { ...this.state.failed };
    const since = Date.now();
    for (const [id, target] of expected) { pending[id] = { target, since }; delete failed[id]; }
    this.set({ pending, failed });
    this.schedule();
  }

  private async run(commands: ReturnType<typeof toCommand>[], expected: Map<string, LightTarget>) {
    if (!commands.length) return;
    this.markPending(expected);
    try {
      const results = await this.provider.send(commands);
      const failed = { ...this.state.failed };
      const pending = { ...this.state.pending };
      for (const r of results) {
        if (r.ok) continue;
        const ids = r.target.type === 'light' ? [r.target.id]
          : this.state.home?.rooms.find((x) => x.groupedLightId === r.target.id)?.lightIds ?? [];
        for (const id of ids) { delete pending[id]; failed[id] = r.error ?? 'rejected'; }
      }
      this.set({ failed, pending });
    } catch (e) {
      const failed = { ...this.state.failed };
      const pending = { ...this.state.pending };
      for (const id of expected.keys()) { delete pending[id]; failed[id] = 'rejected'; }
      this.set({ failed, pending });
      this.fail(e);
    }
  }

  light(id: string): Light | undefined { return this.state.home?.lights.find((l) => l.id === id); }

  /** What the light will be once it confirms: pending target, else reported state. */
  intended(id: string): LightTarget | null {
    const p = this.state.pending[id];
    if (p) return p.target;
    const l = this.light(id);
    return l ? { on: l.on, brightness: l.brightness, mirek: l.mirek ?? undefined, xy: l.xy ?? undefined } : null;
  }

  toggleLight(id: string) {
    const t = this.intended(id);
    if (!t) return;
    const next: LightTarget = t.on ? { on: false } : { on: true, brightness: Math.max(t.brightness ?? 0, 30) };
    void this.run([toCommand({ type: 'light', id }, next, 300)], new Map([[id, next]]));
  }

  /** Sliders call this on every move; we send at most one command per 150 ms per light. */
  adjustLight(id: string, patch: Partial<LightTarget>) {
    const l = this.light(id);
    if (!l) return;
    const base = this.intended(id) ?? { on: true };
    const target: LightTarget = { ...base, on: true, ...patch };
    if (patch.xy) delete target.mirek;
    if (patch.mirek !== undefined) delete target.xy;
    this.markPending(new Map([[id, target]]));
    this.sliderQueue.set(id, { target, type: 'light' });
    this.sliderTimer ??= setTimeout(() => this.flushSliders(), 150);
  }

  private flushSliders() {
    this.sliderTimer = null;
    const batch = [...this.sliderQueue.entries()];
    this.sliderQueue.clear();
    const commands = batch.map(([id, { target }]) => toCommand({ type: 'light', id }, target, 200));
    void this.provider.send(commands).catch((e) => this.fail(e));
  }

  setRoomOn(hueRoomId: string, on: boolean) {
    const room = this.state.home?.rooms.find((r) => r.id === hueRoomId);
    if (!room) return;
    const expected = new Map<string, LightTarget>();
    for (const id of room.lightIds) {
      const prev = this.intended(id);
      expected.set(id, on ? { on: true, brightness: Math.max(prev?.brightness ?? 0, 30) } : { on: false });
    }
    const commands = room.groupedLightId
      ? [toCommand({ type: 'grouped_light', id: room.groupedLightId }, on ? { on: true } : { on: false }, 400)]
      : [...expected].map(([id, t]) => toCommand({ type: 'light', id }, t, 400));
    // Grouped "on" keeps each bulb's last brightness; expect only on/off.
    for (const [id, t] of expected) expected.set(id, { on: t.on });
    void this.run(commands, expected);
  }

  /** Room brightness: one grouped command, every light in the room expected at that level. */
  setRoomBrightness(hueRoomId: string, brightness: number) {
    const room = this.state.home?.rooms.find((r) => r.id === hueRoomId);
    if (!room) return;
    const expected = new Map<string, LightTarget>();
    for (const id of room.lightIds) {
      const l = this.light(id);
      if (l?.supports.dimming) expected.set(id, { on: true, brightness });
    }
    if (this.roomTimer) clearTimeout(this.roomTimer);
    this.markPending(expected);
    this.roomTimer = setTimeout(() => {
      const commands = room.groupedLightId
        ? [toCommand({ type: 'grouped_light', id: room.groupedLightId }, { on: true, brightness }, 250)]
        : [...expected].map(([id, t]) => toCommand({ type: 'light', id }, t, 250));
      void this.provider.send(commands).catch((e) => this.fail(e));
    }, 150);
  }

  applyScene(sceneId: string, hueRoomId: string | null = null) {
    const scene = this.scenes.find((s) => s.id === sceneId);
    const home = this.state.home;
    if (!scene || !home) return;
    const { commands, expected } = planScene(scene, home, hueRoomId);
    if (scene.timeOfDay && !hueRoomId) this.set({ timeOfDay: scene.timeOfDay });
    void this.run(commands, expected);
  }

  async recallHueScene(id: string) {
    try { await this.provider.recallHueScene(id); await this.refresh(); }
    catch (e) { this.fail(e); }
  }

  // ---------- model ----------

  select(selection: Selection) { this.set({ selection }); }
  setFocusRoom(focusRoom: string | null) { this.set({ focusRoom }); }
  setTimeOfDay(timeOfDay: TimeOfDay) { this.set({ timeOfDay }); }
  setEditMode(editMode: boolean) { this.set({ editMode }); }
  dismissMessage() { this.set({ message: null }); }

  /** Layout room shown for a Hue room (and back). */
  layoutRoomFor(hueRoomId: string): string | null {
    const home = this.state.home;
    if (!home) return null;
    return matchRooms(this.state.layout, home).get(hueRoomId)?.id ?? null;
  }

  hueRoomFor(layoutRoomId: string): string | null {
    const home = this.state.home;
    if (!home) return null;
    for (const [hue, lr] of matchRooms(this.state.layout, home)) if (lr.id === layoutRoomId) return hue;
    return null;
  }

  moveFixture(fixtureId: string, position: [number, number, number], roomId?: string) {
    const layout = structuredClone(this.state.layout);
    const f = layout.fixtures.find((x) => x.id === fixtureId);
    if (!f) return;
    f.position = position;
    if (roomId) f.roomId = roomId;
    this.set({ layout });
    this.queueLayoutSave();
  }

  linkRoom(layoutRoomId: string, hueRoomId: string | null) {
    const layout = structuredClone(this.state.layout);
    for (const r of layout.rooms) if (hueRoomId && r.hueRoomId === hueRoomId) delete r.hueRoomId;
    const room = layout.rooms.find((r) => r.id === layoutRoomId);
    if (!room) return;
    if (hueRoomId) room.hueRoomId = hueRoomId; else delete room.hueRoomId;
    this.set({ layout });
    this.queueLayoutSave();
  }

  private queueLayoutSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(async () => {
      try {
        const saved = await this.provider.saveLayout(this.state.layout);
        this.set({ layout: { ...this.state.layout, version: saved.version } });
      } catch (e) {
        if (e instanceof ProviderError && e.code === 'version_conflict') {
          const fresh = await this.provider.getLayout().catch(() => null);
          if (fresh) this.set({ layout: fresh, message: 'Someone else changed the layout. Showing the latest version.' });
        } else this.fail(e);
      }
    }, 800);
  }

  // ---------- scenes ----------

  async saveCustomScene(scene: AppScene) {
    const saved = await this.provider.saveScene(scene);
    this.set({ customScenes: [...this.state.customScenes.filter((s) => s.id !== saved.id), saved] });
  }

  async deleteCustomScene(id: string) {
    await this.provider.deleteScene(id);
    this.set({ customScenes: this.state.customScenes.filter((s) => s.id !== id) });
  }

  /** Capture the lights as they are now into a new scene (home or one room). */
  captureScene(name: string, hueRoomId: string | null): AppScene {
    const home = this.state.home!;
    const lights: Record<string, LightTarget> = {};
    const roomIds = hueRoomId ? [hueRoomId] : home.rooms.map((r) => r.id);
    for (const l of home.lights) {
      if (hueRoomId && !roomIds.includes(l.roomId ?? '')) continue;
      lights[l.id] = l.on
        ? { on: true, brightness: l.brightness, ...(l.colorMode === 'xy' && l.xy ? { xy: l.xy } : l.mirek ? { mirek: l.mirek } : {}) }
        : { on: false };
    }
    const lit = home.lights.find((l) => l.on);
    return {
      id: `custom-${Date.now().toString(36)}`,
      name, builtIn: false,
      swatch: lit ? '#ffc98a' : '#2a2420',
      lights,
    };
  }
}

export function useStore<T>(store: Store, select: (s: AppState) => T): T {
  // Cache per state object so selectors that build new arrays don't loop.
  const cache = useRef<{ s: AppState | null; v: T | undefined }>({ s: null, v: undefined });
  const get = () => {
    const s = store.get();
    if (cache.current.s !== s) cache.current = { s, v: select(s) };
    return cache.current.v as T;
  };
  return useSyncExternalStore(store.subscribe, get, get);
}
