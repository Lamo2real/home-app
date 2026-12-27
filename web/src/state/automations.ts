/** Automations in the store (CONTRACT.md "v1.29 Automations", docs/AUTOMATIONS.md): read, saved, run and stopped. */
import type { AppScene, Automation, AutomationState } from '../../../shared/contract';
import { withScene } from '../lib/looks';
import { playSound } from '../lib/sound';
import type { Host } from './host';

export class AutomationsKeeper {
  private generation = 0;

  constructor(private host: Host) {}

  async load(): Promise<boolean> {
    const { generation } = this;
    if (!this.host.get().automations) this.host.set({ automationsStatus: 'loading' });
    try {
      const got = await this.host.provider.getAutomations();
      if (generation !== this.generation) return false;
      if (Array.isArray(got?.automations)) { this.host.set({ automations: got, automationsStatus: 'ok' }); return true; }
    } catch {
      if (generation !== this.generation) return false;
    }
    this.host.set({ automationsStatus: 'unavailable' });
    return false;
  }

  /** One write, then what it changed. False, with the owner told, when it did not work. */
  private async write(run: () => Promise<void>): Promise<boolean> {
    const { generation } = this;
    try {
      await run();
      if (generation !== this.generation) return false;
      playSound('success');
      return true;
    } catch (e) {
      if (generation === this.generation) this.host.failed(e);
      return false;
    }
  }

  private put(a: Automation | null, state: AutomationState) {
    const all = this.host.get().automations ?? { automations: [], states: [], bridge: [] };
    const automations = !a ? all.automations
      : all.automations.some((x) => x.id === a.id) ? all.automations.map((x) => (x.id === a.id ? a : x)) : [...all.automations, a];
    this.host.set({ automations: { ...all, automations, states: [...all.states.filter((s) => s.id !== state.id), state] } });
  }

  /** Creates or replaces (also how one is switched on or off). */
  save(a: Automation) {
    return this.write(async () => {
      const got = await this.host.provider.saveAutomation(a);
      this.put(got.automation, got.state);
    });
  }

  remove(id: string) {
    return this.write(async () => {
      await this.host.provider.deleteAutomation(id);
      const all = this.host.get().automations;
      if (all) this.host.set({ automations: { ...all, automations: all.automations.filter((a) => a.id !== id), states: all.states.filter((s) => s.id !== id) } });
    });
  }

  run(id: string) { return this.write(async () => { this.put(null, await this.host.provider.runAutomation(id)); await this.host.reread(); }); }
  stop(id: string) { return this.write(async () => { this.put(null, await this.host.provider.stopAutomation(id)); await this.host.reread(); }); }

  /** A timer is saved and started at once. */
  async startTimer(a: Automation) { return (await this.save(a)) && this.run(a.id); }

  setBridge(id: string, enabled: boolean) {
    return this.write(async () => { await this.host.provider.setBridgeAutomation(id, enabled); await this.load(); });
  }

  removeBridge(id: string) {
    return this.write(async () => { await this.host.provider.deleteBridgeAutomation(id); await this.load(); });
  }

  /** A scene was changed: the automations that carry a copy of it are saved again. */
  async sceneChanged(scene: AppScene) {
    if (!this.host.get().automations && !(await this.load())) return;
    for (const a of this.host.get().automations!.automations) {
      const { home, prefs } = this.host.get();
      const next = home && withScene(a, scene, home, prefs.zones);
      if (next) await this.save(next);
    }
  }

  reset() {
    this.generation++;
    this.host.set({ automations: null, automationsStatus: 'idle' });
  }
}
