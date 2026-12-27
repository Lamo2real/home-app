/** Describe a mood (CONTRACT.md "v1.29 Describe a mood", docs/MOOD.md): a job asked after until it has an answer. */
import type { GroupId, MoodJob } from '../../../shared/contract';
import type { Host } from './host';

export const MOOD_POLL_MS = 2000;
/** An idea not there by now is not coming. */
export const MOOD_WAIT_MS = 90_000;
export const MOOD_SLOW_TEXT = 'That took too long. Try again.';

export class MoodKeeper {
  private run = 0;

  constructor(private host: Host) {}

  /** Asks for an idea; the job, and at last its answer, is in `AppState.mood`. Nothing changes until it is kept. */
  async ask(text: string, groupId?: GroupId): Promise<MoodJob | null> {
    const run = ++this.run;
    const until = Date.now() + MOOD_WAIT_MS;
    try {
      let job = await this.host.provider.startMood({ text, ...(groupId ? { groupId } : {}), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      for (;;) {
        if (run !== this.run) return null;
        this.host.set({ mood: job });
        if (job.status === 'done' || job.status === 'failed') return job;
        if (Date.now() >= until) { this.host.set({ mood: null }); this.host.refused(MOOD_SLOW_TEXT); return null; }
        await new Promise((r) => setTimeout(r, MOOD_POLL_MS));
        if (run !== this.run) return null;
        job = await this.host.provider.getMood(job.id);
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
