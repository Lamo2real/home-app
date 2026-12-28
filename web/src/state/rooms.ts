/**
 * Writes to the bridge's rooms, zones and scenes (CONTRACT.md "v1.29 HTTP API"). Each one is followed by a fresh look
 * at the home; a bridge that refuses a write is told in the server's one plain sentence (docs/HUE.md).
 */
import type { GroupChange, HueSceneChange, HueSceneDetail, RoomArchetype } from '../../../shared/contract';
import { playSound } from '../lib/sound';
import type { Host } from './host';

/** A new room that was made without all its lamps (CONTRACT "v1.29 HTTP API"): it is there, so saving is not asked again. */
export const PARTLY_MADE_TEXT = 'Only part of this was saved. Press Change room to check its lamps.';

export class BridgeKeeper {
  constructor(private host: Host) {}

  private async write<T>(run: () => Promise<T>, partly?: (made: T) => string | null): Promise<{ made: T } | null> {
    try {
      const made = await run();
      const short = partly?.(made);
      if (!short) playSound('success');
      await this.host.reread();
      if (short) this.host.refused(short);
      return { made };
    } catch (e) {
      this.host.failed(e);
      // A change of rooms is not all-or-nothing: what Hue has now is what is shown.
      await this.host.reread();
      return null;
    }
  }

  private async ok(run: () => Promise<unknown>) { return !!(await this.write(run)); }

  /** The new room's id, or null. */
  async createRoom(room: { name: string; archetype: RoomArchetype; lightIds?: string[] }): Promise<string | null> {
    return (await this.write(() => this.host.provider.createRoom(room), (made) => (made.partial ? PARTLY_MADE_TEXT : null)))?.made.id ?? null;
  }
  changeRoom(id: string, change: GroupChange) { return this.ok(() => this.host.provider.changeRoom(id, change)); }
  deleteRoom(id: string) { return this.ok(() => this.host.provider.deleteRoom(id)); }
  changeZone(id: string, change: GroupChange) { return this.ok(() => this.host.provider.changeZone(id, change)); }
  deleteZone(id: string) { return this.ok(() => this.host.provider.deleteZone(id)); }
  /** Null takes the lamp out of its room. */
  moveLamp(lightId: string, roomId: string | null) { return this.ok(() => this.host.provider.setLampRoom(lightId, roomId)); }

  async scene(id: string): Promise<HueSceneDetail | null> {
    try { return await this.host.provider.getHueScene(id); } catch (e) { this.host.failed(e); return null; }
  }
  changeScene(id: string, change: HueSceneChange) { return this.ok(() => this.host.provider.changeHueScene(id, change)); }
  deleteScene(id: string) { return this.ok(() => this.host.provider.deleteHueScene(id)); }
  setSmartScene(id: string, on: boolean) { return this.ok(() => this.host.provider.setSmartScene(id, on)); }
}
