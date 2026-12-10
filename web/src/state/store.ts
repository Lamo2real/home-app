import { useRef, useSyncExternalStore } from 'react';
import type {
  AppScene, CommandResult, HomeLayout, HomeState, Light, LightCommand, LightTarget, MeResponse, TimeOfDay,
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

/** A slider target waiting to be sent: one command, the lights it should move to `expected`. */
type SliderEntry = { target: LightCommand['target']; command: LightTarget; expected: Map<string, LightTarget> };

/**
 * Why a whole send failed, as a per-lamp reason (the request never reached the bridge,
 * so "the bridge refused" would be wrong). Null when the session or link ended instead.
 */
export function sendFailureReason(e: unknown): string | null {
  if (!(e instanceof ProviderError)) return 'unavailable';
  if (e.code === 'signed_out' || e.code === 'hue_not_linked' || e.code === 'hue_client_not_configured') return null;
  if (e.code === 'network') return 'offline';
  if (e.code === 'hue_rate_limited' || e.status === 429) return 'busy';
  if (e.status >= 400 && e.status < 500) return 'rejected';
  return 'unavailable';
}

const fixtureKey = (f: HomeLayout['fixtures'][number]) => JSON.stringify([f.position, f.roomId, f.hueLightId ?? null]);

/**
 * Re-applies what changed locally since `base` (the last copy the server had) onto `fresh`
 * (what the server has now), so a genuine conflict keeps both devices' edits.
 */
export function rebaseLayout(base: HomeLayout | null, local: HomeLayout, fresh: HomeLayout): HomeLayout {
  const next = structuredClone(fresh);
  const baseFixtures = new Map(base?.fixtures.map((f) => [f.id, f]) ?? []);
  const baseRooms = new Map(base?.rooms.map((r) => [r.id, r]) ?? []);
  for (const f of local.fixtures) {
    const before = baseFixtures.get(f.id);
    if (before && fixtureKey(before) === fixtureKey(f)) continue; // untouched here
    const there = next.fixtures.find((x) => x.id === f.id);
    if (there) {
      there.position = f.position;
      there.roomId = f.roomId;
      if (f.hueLightId && !next.fixtures.some((x) => x !== there && x.hueLightId === f.hueLightId)) there.hueLightId = f.hueLightId;
      else if (!f.hueLightId) delete there.hueLightId;
    } else if (!before && !(f.hueLightId && next.fixtures.some((x) => x.hueLightId === f.hueLightId))) {
      next.fixtures.push(structuredClone(f)); // added here (e.g. a newly placed lamp)
    }
  }
  for (const r of local.rooms) {
    const before = baseRooms.get(r.id);
    if (before && (before.hueRoomId ?? null) === (r.hueRoomId ?? null)) continue;
    const there = next.rooms.find((x) => x.id === r.id);
    if (!there) continue;
    if (r.hueRoomId) {
      for (const o of next.rooms) if (o !== there && o.hueRoomId === r.hueRoomId) delete o.hueRoomId;
      there.hueRoomId = r.hueRoomId;
    } else delete there.hueRoomId;
  }
  return next;
}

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
  private inflight: Promise<boolean> | null = null;
  private booting: Promise<void> | null = null;
  /** True once the layout is the owner's own (saved, or the stripped starting copy), not the demo's. */
  private ownLayout = false;
  /** Target of each failed command: the failure holds until a report matches it (CONTRACT §3). */
  private failedTargets: Record<string, LightTarget> = {};
  /** Newest slider target per command target; at most one slider request is in flight. */
  private sliderQueue = new Map<string, SliderEntry>();
  private sliderTimer: ReturnType<typeof setTimeout> | null = null;
  private sliderInFlight = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saving = false;
  private saveAgain = false;
  /** The layout as the server last confirmed it; local edits are rebased from here on a conflict. */
  private savedLayout: HomeLayout | null = null;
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

  /** Loads everything and goes 'ready'. Calls made while a boot is running share it. */
  boot(): Promise<void> {
    if (this.state.status === 'signed_out') return Promise.resolve();
    return this.booting ??= this.runBoot().finally(() => { this.booting = null; });
  }

  /** "Try again" on the error screen: back to the splash (so it can't be pressed twice), then boot. */
  retry(): Promise<void> {
    this.set({ status: 'booting', message: null });
    return this.boot();
  }

  private async runBoot() {
    try {
      const me = await this.provider.me();
      this.set({ me });
      if (this.provider.kind === 'hue' && !me.hue.linked) {
        this.enterUnlinked();
        return;
      }
      const [layout, scenes] = await Promise.all([this.provider.getLayout(), this.provider.listScenes()]);
      // Nothing saved yet: start from the demo geometry without its links, once. A later boot
      // keeps the lamps already placed this session instead of stripping them again.
      const initial = layout
        ?? (this.provider.kind === 'demo' || this.ownLayout ? this.state.layout : unlinkedCopy(this.state.layout));
      if (this.provider.kind === 'hue') this.ownLayout = true;
      // Nothing on the server yet: the starting copy is the base a conflict is rebased from, so
      // only what this device changed on top of it wins over another device's first save.
      this.savedLayout = layout ?? this.savedLayout ?? initial;
      this.set({ layout: initial, customScenes: scenes });
      // Store the starting layout so later loads find one (debounced: a first placement joins it).
      if (!layout && this.provider.kind === 'hue') this.queueLayoutSave();
      // A failed first fetch leaves the status fail() chose (error, unlinked, signed_out).
      if (!(await this.refresh())) return;
      this.set({ status: 'ready', message: null });
      this.schedule();
    } catch (e) {
      this.fail(e);
    }
  }

  /** Signed in, no bridge: nothing of the demo home may show, and nothing polls. */
  private enterUnlinked() {
    if (this.pollTimer) { clearTimeout(this.pollTimer); this.pollTimer = null; }
    const layout = this.ownLayout ? this.state.layout : unlinkedCopy(this.state.layout);
    this.ownLayout = true;
    this.failedTargets = {};
    // Settings reads the link from `me`: show "Connect", not a bridge that is gone.
    const me = this.state.me?.hue.linked ? { ...this.state.me, hue: { ...this.state.me.hue, linked: false } } : this.state.me;
    this.set({ status: 'unlinked', me, home: null, layout, selection: null, pending: {}, failed: {}, editMode: false });
  }

  private fail(e: unknown) {
    if (e instanceof ProviderError && e.code === 'signed_out') { this.set({ status: 'signed_out', message: e.message }); return; }
    if (e instanceof ProviderError && (e.code === 'hue_not_linked' || e.code === 'hue_client_not_configured')) { this.enterUnlinked(); return; }
    const message = e instanceof Error ? e.message : 'Something went wrong.';
    if (this.state.status === 'ready') this.set({ message });
    else this.set({ status: 'error', message });
  }

  setVisible(visible: boolean) {
    this.visible = visible;
    if (visible && this.state.status === 'ready') { void this.refresh(); this.schedule(); }
    else if (this.pollTimer) { clearTimeout(this.pollTimer); this.pollTimer = null; }
  }

  setOnline(online: boolean) {
    this.set({ online });
    if (online && this.state.status === 'ready') void this.refresh();
  }

  private schedule() {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    if (!this.visible || this.state.status !== 'ready') return;
    const busy = Object.keys(this.state.pending).length > 0;
    const every = busy ? 700 : this.provider.kind === 'demo' ? 3000 : 5000;
    this.pollTimer = setTimeout(async () => { await this.refresh(); this.schedule(); }, every);
  }

  /** Fetch the truth and reconcile pending commands against it. True when the fetch worked. */
  refresh(): Promise<boolean> {
    return this.inflight ??= this.fetchAndReconcile().finally(() => { this.inflight = null; });
  }

  private async fetchAndReconcile(): Promise<boolean> {
    try {
      const home = await this.provider.fetchHome();
      if (this.state.status === 'unlinked' || this.state.status === 'signed_out') return false;
      this.reconcile(home);
      if (this.state.message && this.state.status === 'ready') this.set({ message: null });
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    }
  }

  private reconcile(home: HomeState) {
    const now = Date.now();
    const pending = { ...this.state.pending };
    const failed = { ...this.state.failed };
    const targets = this.failedTargets;
    for (const l of home.lights) {
      const p = pending[l.id];
      if (p) {
        if (matches(l, p.target)) { delete pending[l.id]; delete failed[l.id]; delete targets[l.id]; }
        else if (now - p.since > CONFIRM_TIMEOUT) {
          delete pending[l.id];
          failed[l.id] = l.reachable ? 'timeout' : 'unreachable';
          targets[l.id] = p.target;
        }
      } else if (failed[l.id]) {
        // Only a report that matches the failed command clears it (CONTRACT §3). A failure with
        // no command behind it (the lamp just stopped answering) clears once it answers again.
        const t = targets[l.id];
        if (t ? matches(l, t) : l.reachable) { delete failed[l.id]; delete targets[l.id]; }
      }
      if (!l.reachable) failed[l.id] = 'unreachable';
      // Back online but the change never landed: it is still not confirmed.
      else if (failed[l.id] === 'unreachable') { if (targets[l.id]) failed[l.id] = 'timeout'; else delete failed[l.id]; }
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
    for (const [id, target] of expected) { pending[id] = { target, since }; delete failed[id]; delete this.failedTargets[id]; }
    this.set({ pending, failed });
    this.schedule();
  }

  /**
   * Marks lights failed for a send that `expected` describes. A light whose pending target is no
   * longer the one sent (a newer slider move or command replaced it) is left alone.
   */
  private markFailed(ids: Iterable<string>, expected: Map<string, LightTarget>, reason: string | null) {
    const failed = { ...this.state.failed };
    const pending = { ...this.state.pending };
    for (const id of ids) {
      const target = expected.get(id);
      if (!target || (pending[id] && pending[id].target !== target)) continue;
      delete pending[id];
      if (reason) { failed[id] = reason; this.failedTargets[id] = target; }
    }
    this.set({ failed, pending });
  }

  /** Per-command results: a refused command fails its lights at once, with the bridge's reason. */
  private applyResults(results: CommandResult[], expected: Map<string, LightTarget>) {
    for (const r of results) {
      if (r.ok) continue;
      const ids = r.target.type === 'light' ? [r.target.id]
        : this.state.home?.rooms.find((x) => x.groupedLightId === r.target.id)?.lightIds ?? [];
      this.markFailed(ids, expected, r.error ?? 'rejected');
    }
  }

  /** The whole request failed: its lights fail with why (offline, busy...), and the owner is told. */
  private failSend(expected: Map<string, LightTarget>, e: unknown) {
    this.markFailed(expected.keys(), expected, sendFailureReason(e));
    this.fail(e);
  }

  private async run(commands: ReturnType<typeof toCommand>[], expected: Map<string, LightTarget>) {
    if (!commands.length) return;
    this.markPending(expected);
    try {
      this.applyResults(await this.provider.send(commands), expected);
    } catch (e) {
      this.failSend(expected, e);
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

  /**
   * Sliders call this on every move. Moves are sent at most every 150 ms, one request at a
   * time, newest value wins: requests can't overtake each other and leave a lamp at an old value.
   */
  adjustLight(id: string, patch: Partial<LightTarget>) {
    const l = this.light(id);
    if (!l) return;
    const base = this.intended(id) ?? { on: true };
    const target: LightTarget = { ...base, on: true, ...patch };
    if (patch.xy) delete target.mirek;
    if (patch.mirek !== undefined) delete target.xy;
    this.markPending(new Map([[id, target]]));
    this.queueSlider({ type: 'light', id }, target, new Map([[id, target]]));
  }

  private queueSlider(target: LightCommand['target'], command: LightTarget, expected: Map<string, LightTarget>) {
    const key = `${target.type}:${target.id}`;
    this.sliderQueue.delete(key); // re-insert so the newest move is sent last
    // A room move supersedes queued moves of its own lights (they'd undo it).
    if (target.type === 'grouped_light') for (const id of expected.keys()) this.sliderQueue.delete(`light:${id}`);
    this.sliderQueue.set(key, { target, command, expected });
    if (!this.sliderInFlight) this.sliderTimer ??= setTimeout(() => void this.flushSliders(), 150);
  }

  private async flushSliders() {
    this.sliderTimer = null;
    if (this.sliderInFlight || !this.sliderQueue.size) return;
    const batch = [...this.sliderQueue.values()];
    this.sliderQueue.clear();
    const expected = new Map<string, LightTarget>();
    for (const b of batch) for (const [id, t] of b.expected) expected.set(id, t);
    this.sliderInFlight = true;
    try {
      this.applyResults(await this.provider.send(batch.map((b) => toCommand(b.target, b.command, 200))), expected);
    } catch (e) {
      this.failSend(expected, e);
    } finally {
      this.sliderInFlight = false;
      if (this.sliderQueue.size) this.sliderTimer ??= setTimeout(() => void this.flushSliders(), 0);
    }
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
    if (!expected.size) return;
    this.markPending(expected);
    // Same single-flight queue as the lamp sliders, so room and lamp moves stay in order.
    if (room.groupedLightId) this.queueSlider({ type: 'grouped_light', id: room.groupedLightId }, { on: true, brightness }, expected);
    else for (const [id, t] of expected) this.queueSlider({ type: 'light', id }, t, new Map([[id, t]]));
  }

  applyScene(sceneId: string, hueRoomId: string | null = null) {
    const scene = this.scenes.find((s) => s.id === sceneId);
    const home = this.state.home;
    if (!scene || !home) return;
    const { commands, expected } = planScene(scene, home, hueRoomId);
    if (!commands.length) {
      const any = hueRoomId ? home.lights.some((l) => l.roomId === hueRoomId) : home.lights.length > 0;
      if (!any) { this.set({ message: 'There are no lamps to set yet. Add them in the Philips Hue app.' }); return; }
    }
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

  /** Debounced 800 ms. Saves run one at a time, each carrying the version the last one returned. */
  private queueLayoutSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => { this.saveTimer = null; void this.saveLayoutNow(); }, 800);
  }

  private async saveLayoutNow() {
    if (this.saving) { this.saveAgain = true; return; }
    this.saving = true;
    try {
      const sent = this.state.layout;
      const saved = await this.provider.saveLayout(sent);
      this.savedLayout = { ...sent, version: saved.version };
      this.set({ layout: { ...this.state.layout, version: saved.version } });
    } catch (e) {
      if (e instanceof ProviderError && e.code === 'version_conflict') await this.resolveConflict();
      else this.fail(e);
    } finally {
      this.saving = false;
      if (this.saveAgain) { this.saveAgain = false; void this.saveLayoutNow(); }
    }
  }

  /** Another device saved first: put this device's edits on top of its copy and save once more. */
  private async resolveConflict() {
    const fresh = await this.provider.getLayout().catch(() => null);
    if (!fresh) { this.set({ message: "Couldn't save the layout. Try again in a moment." }); return; }
    const local = this.state.layout;
    const merged = rebaseLayout(this.savedLayout, local, fresh);
    try {
      const saved = await this.provider.saveLayout(merged);
      this.savedLayout = { ...merged, version: saved.version };
      // Edits made while this ran stay on top (the queued save that follows carries them).
      const now = this.state.layout === local ? merged : rebaseLayout(local, this.state.layout, merged);
      this.set({ layout: { ...now, version: saved.version } });
    } catch {
      this.savedLayout = fresh;
      this.set({ layout: fresh, message: 'Someone else changed the layout. Showing the latest version.' });
    }
  }

  // ---------- scenes ----------

  /** True when saved. A failure is shown to the owner through `message`. */
  async saveCustomScene(scene: AppScene): Promise<boolean> {
    const targets = Object.keys(scene.lights ?? {}).length + Object.keys(scene.rooms ?? {}).length
      + Object.keys(scene.archetypes ?? {}).length + (scene.default ? 1 : 0);
    if (!targets) { this.set({ message: 'There are no lamps to save in a scene yet.' }); return false; }
    try {
      const saved = await this.provider.saveScene(scene);
      this.set({ customScenes: [...this.state.customScenes.filter((s) => s.id !== saved.id), saved] });
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    }
  }

  async deleteCustomScene(id: string): Promise<boolean> {
    try {
      await this.provider.deleteScene(id);
      this.set({ customScenes: this.state.customScenes.filter((s) => s.id !== id) });
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    }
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
