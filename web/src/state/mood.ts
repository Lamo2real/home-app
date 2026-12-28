/** Describe a mood (CONTRACT.md "v1.29 Describe a mood", docs/MOOD.md): a job asked after until it has an answer. */
import type { GroupId, MoodJob } from '../../../shared/contract';
import { ProviderError } from '../providers/types';
import type { Host } from './host';

export const MOOD_POLL_MS = 2000;
/** The server may work on one idea for minutes (a model call of up to 300 s): one not there by now is not coming. */
export const MOOD_WAIT_MS = 6 * 60_000;
export const MOOD_SLOW_TEXT = 'That took too long. Try again.';
/** Looks in a row that may not get through (the internet, a busy server) before the idea is given up. */
export const MOOD_MISSES = 5;

const passing = (e: unknown) => e instanceof ProviderError && (e.code === 'network' || e.code === 'timeout' || e.status === 429 || e.status >= 500);

export class MoodKeeper {
  private run = 0;

  constructor(private host: Host) {}

  /** Asks for an idea; the job, and at last its answer, is in `AppState.mood`. Nothing changes until it is kept. */
  async ask(text: string, groupId?: GroupId): Promise<MoodJob | null> {
    const run = ++this.run;
    const until = Date.now() + MOOD_WAIT_MS;
    try {
      let job = await this.host.provider.startMood({ text, ...(groupId ? { groupId } : {}), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      let missed = 0;
      for (;;) {
        if (run !== this.run) return null;
        this.host.set({ mood: job });
        if (job.status === 'done' || job.status === 'failed') return job;
        if (Date.now() >= until) { this.host.set({ mood: null }); this.host.refused(MOOD_SLOW_TEXT); return null; }
        await new Promise((r) => setTimeout(r, MOOD_POLL_MS));
        if (run !== this.run) return null;
        try {
          job = await this.host.provider.getMood(job.id);
          missed = 0;
        } catch (e) {
          // The idea is still being made (and counted): a blip must not throw it away.
          if (!passing(e) || ++missed >= MOOD_MISSES) throw e;
        }
      }
    } catch (e) {
      if (run !== this.run) return null;
      this.host.set({ mood: null });
      this.host.failed(e);
      return null;
    }
  }

  /** Closes the answer, or stops waiting for one. */
  clear() {
    this.run++;
    this.host.set({ mood: null });
  }
}
