/** Switches, sensors, lamps and the bridge as devices (CONTRACT.md "v1.29 Devices", docs/DEVICES.md). */
import type { DeviceChange, MotionChange, PowerUp } from '../../../shared/contract';
import { powerFor, powerUpInParts } from '../lib/power-up';
import { playSound } from '../lib/sound';
import type { Host } from './host';

export const NOT_ALL_TEXT = 'Some lamps did not take that setting. Try them again in a moment.';

export class DevicesKeeper {
  private generation = 0;

  constructor(private host: Host) {}

  async load(): Promise<boolean> {
    const { generation } = this;
    if (!this.host.get().devices) this.host.set({ devicesStatus: 'loading' });
    try {
      const got = await this.host.provider.listDevices();
      if (generation !== this.generation) return false;
      if (Array.isArray(got?.devices)) { this.host.set({ devices: got.devices, devicesStatus: 'ok' }); return true; }
    } catch {
      if (generation !== this.generation) return false;
    }
    this.host.set({ devicesStatus: 'unavailable' });
    return false;
  }

  /** One write to the bridge, then the devices and the home as they are now. */
  private async write(run: () => Promise<unknown>): Promise<boolean> {
    const { generation } = this;
    try {
      await run();
      if (generation !== this.generation) return false;
      playSound('success');
      await Promise.all([this.load(), this.host.reread()]);
      return true;
    } catch (e) {
      if (generation === this.generation) this.host.failed(e);
      return false;
    }
  }

  change(id: string, change: DeviceChange) { return this.write(() => this.host.provider.changeDevice(id, change)); }
  remove(id: string) { return this.write(() => this.host.provider.deleteDevice(id)); }
  setMotion(id: string, change: MotionChange) { return this.write(() => this.host.provider.setMotion(id, change)); }
  installUpdate(id: string) { return this.write(() => this.host.provider.installUpdate(id)); }

  /** What the lamps do after a power cut. False when any lamp did not take it. */
  async setPowerUp(lightIds: string[], powerUp: PowerUp): Promise<boolean> {
    let all = true;
    // One request for each way the setting has to be said: a lamp without colour is not sent one.
    const lamps = this.host.get().home?.lights ?? [];
    const parts = new Map<string, [string[], PowerUp]>();
    for (const id of lightIds) {
      const lamp = lamps.find((l) => l.id === id);
      const setting = lamp ? powerFor(powerUp, lamp) : powerUp;
      const key = JSON.stringify(setting);
      if (!parts.has(key)) parts.set(key, [[], setting]);
      parts.get(key)![0].push(id);
    }
    const done = await this.write(async () => {
      all = (await powerUpInParts([...parts.values()], (ids, setting) => this.host.provider.setPowerUp(ids, setting))).every((r) => r.ok);
    });
    if (done && !all) this.host.refused(NOT_ALL_TEXT);
    return done && all;
  }

  /** Looks for a new switch, sensor or wall module; `searching` says whether the bridge still is. */
  async search(): Promise<boolean> {
    try { await this.host.provider.searchAccessories(); return true; } catch (e) { this.host.failed(e); return false; }
  }

  async searching(): Promise<boolean> {
    try { return (await this.host.provider.lampSearch()).active; } catch { return false; }
  }

  reset() {
    this.generation++;
    this.host.set({ devices: null, devicesStatus: 'idle' });
  }
}
