/**
 * Lumen's own order, hiding, zones, folders and shortcuts in the store (CONTRACT.md "v1.29 Lumen's own data"). A change
 * shows at once and is saved behind it; on a version conflict the newer document is read and the changes made again.
 */
import type { HomePrefs } from '../../../shared/contract';
import { cleanPrefs, emptyPrefs, prefsFault, type PrefsChange } from '../lib/prefs';
import { playSound } from '../lib/sound';
import { ProviderError } from '../providers/types';
import type { Host } from './host';

const MAX_CLASHES = 5;
export const TOO_MUCH_TEXT = 'That is more than Lumen can keep. Delete some buttons or groups of lamps.';
export const NOT_REACHED_TEXT = 'Lumen can’t reach your saved things just now. Try again in a moment.';

type Waiting = { change: PrefsChange; done: (saved: boolean) => void };

export class PrefsKeeper {
  /** The document as the server last had it. Nothing is saved before it was read. */
  private saved: HomePrefs | null = null;
  private queue: Waiting[] = [];
  private sending = false;
  private loading: Promise<boolean> | null = null;
  private generation = 0;

  constructor(private host: Host) {}

  /** Reads the document (again). True when there is one to show. */
  load(): Promise<boolean> {
    if (this.sending) return Promise.resolve(true); // the save on its way brings the newest
    return this.loading ??= this.read().finally(() => { this.loading = null; });
  }

  private async read(): Promise<boolean> {
    const { generation } = this;
    if (!this.saved) this.host.set({ prefsStatus: 'loading' });
    try {
      const got = cleanPrefs(await this.host.provider.getPrefs());
      if (generation !== this.generation) return false;
      if (got && !this.sending) { this.saved = got; this.show(); return true; }
    } catch {
      if (generation !== this.generation) return false;
    }
    if (!this.saved) this.host.set({ prefsStatus: 'unavailable' });
    return !!this.saved;
  }

  private show() {
    this.host.set({ prefs: this.queue.reduce((p, w) => w.change(p), this.saved!), prefsStatus: 'ok' });
  }

  /** Makes a change (lib/prefs.ts) and saves it. True once the server has it. */
  async edit(change: PrefsChange): Promise<boolean> {
    if (!this.saved && !(await this.load())) { this.host.refused(NOT_REACHED_TEXT); return false; }
    const fault = prefsFault(change(this.host.get().prefs));
    if (fault) { this.host.refused(fault === 'prefs_too_large' ? TOO_MUCH_TEXT : 'Lumen can’t keep that. Check the name and the numbers.'); return false; }
    return new Promise<boolean>((done) => {
      this.queue.push({ change, done });
      this.show();
      void this.send();
    });
  }

  private async send() {
    if (this.sending) return;
    this.sending = true;
    const { generation } = this;
    let clashes = 0;
    while (this.queue.length && generation === this.generation) {
      const batch = [...this.queue];
      try {
        const saved = await this.host.provider.savePrefs(batch.reduce((p, w) => w.change(p), this.saved!));
        if (generation !== this.generation) break;
        this.saved = saved;
        clashes = 0;
        this.queue.splice(0, batch.length);
        this.show();
        playSound('success');
        for (const w of batch) w.done(true);
      } catch (e) {
        if (generation !== this.generation) break;
        if (e instanceof ProviderError && e.code === 'version_conflict' && ++clashes < MAX_CLASHES) {
          const theirs = cleanPrefs(await this.host.provider.getPrefs().catch(() => null));
          if (generation !== this.generation) break;
          if (theirs) { this.saved = theirs; this.show(); continue; }
        }
        this.queue.splice(0, batch.length);
        this.show();
        for (const w of batch) w.done(false);
        this.host.failed(e);
      }
    }
    if (generation === this.generation) this.sending = false;
  }

  /** Signed out, or another account: nothing of this home stays. */
  reset() {
    this.generation++;
    this.saved = null;
    this.sending = false;
    this.loading = null;
    for (const w of this.queue.splice(0)) w.done(false);
    this.host.set({ prefs: emptyPrefs(), prefsStatus: 'idle' });
  }
}
