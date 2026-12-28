/**
 * Tell me a mood, the parts with no screen (docs/MOOD.md): what an answer holds, and the words for it.
 */
import type { AppScene, Automation, LightTarget, MoodJob, TimeSpec, Weekday } from '../../../shared/contract';

/** The four examples: one press asks for it. */
export const MOOD_EXAMPLES = ['Cosy', 'Homework', 'Party', 'Sleepy'] as const;

/** The server's sentence with 409 `ai_not_connected` (api importer/ai.py `NOT_ENABLED`): the box then rests. */
export const NOT_CONNECTED_TEXT = "The AI isn't switched on in AWS yet.";
export const NO_IDEA_TEXT = 'Lumen couldn’t make an idea from that. Try other words.';

/** The name the server gives an automation the model left without one: a word Lumen never shows. */
const NO_NAME = 'Automation';

/** The idea's light, listed where it was asked for (the server says so itself; the demo's sample does not). */
export function ideaScene(job: MoodJob | null): AppScene | null {
  const scene = job?.result?.scene ?? null;
  return scene && job?.groupId && !scene.groupId ? { ...scene, groupId: job.groupId } : scene;
}

/** The idea's time or timer, under a name that can be shown. */
export function ideaAutomation(job: MoodJob | null): Automation | null {
  const a = job?.result?.automation ?? null;
  if (!a || a.name !== NO_NAME) return a;
  const name = a.kind === 'wake' ? 'Wake up' : a.kind === 'sleep' ? 'Go to sleep' : a.kind === 'timer' ? 'Timer' : 'Lamps';
  return { ...a, name };
}

/** The lights of a scene, each once, at most five: the dots that show what it looks like. */
export function ideaDots(scene: AppScene): LightTarget[] {
  const all = [...Object.values(scene.lights ?? {}), ...Object.values(scene.rooms ?? {}), ...Object.values(scene.archetypes ?? {}), ...(scene.default ? [scene.default] : [])];
  const seen = new Map<string, LightTarget>();
  for (const t of all) {
    if (!t.on) continue;
    const key = t.xy ? `x${t.xy.x.toFixed(2)},${t.xy.y.toFixed(2)}` : `m${Math.round((t.mirek ?? 370) / 25)}`;
    if (!seen.has(key)) seen.set(key, t);
  }
  return [...seen.values()].slice(0, 5);
}

const DAYS: Record<Weekday, string> = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
const WEEK = Object.keys(DAYS) as Weekday[];

export function daysWords(days: readonly Weekday[]): string {
  const on = WEEK.filter((d) => days.includes(d));
  const is = (want: readonly Weekday[]) => on.length === want.length && want.every((d) => on.includes(d));
  if (!on.length) return 'one time';
  if (is(WEEK)) return 'every day';
  if (is(WEEK.slice(0, 5))) return 'school days';
  if (is(WEEK.slice(5))) return 'at the weekend';
  const names = on.map((d) => DAYS[d]);
  return `on ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]}`;
}

export function timeWords(t: TimeSpec): string {
  if (t.at === 'clock') return `at ${t.time.replace(/^0(?=\d)/, '')}`;
  const n = Math.abs(t.offsetMin);
  return n ? `${n} minutes ${t.offsetMin < 0 ? 'before' : 'after'} ${t.at}` : `at ${t.at}`;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What the Clock would do, in one line: "Wake up at 7:00, school days". */
export function clockWords(a: Automation): string {
  if (a.kind === 'day') return `Light that changes all day, ${daysWords(a.slots.length ? a.days : [])}`;
  if (a.kind === 'timer') {
    const does = a.look.kind !== 'state' ? 'change' : a.look.state.on ? 'on' : 'off';
    return `Lamps ${does} in ${a.minutes === 1 ? '1 minute' : `${a.minutes} minutes`}`;
  }
  const when = `${timeWords(a.time)}, ${daysWords(a.days)}`;
  if (a.kind === 'wake') return `Wake up ${when}`;
  if (a.kind === 'sleep') return `Go to sleep ${when}`;
  if (a.look.kind === 'state') return `Lamps ${a.look.state.on ? 'on' : 'off'} ${when}`;
  return capital(`${when}: lamps change`);
}

/** Said after Keep it. `timer`: a countdown was started; alone it says nothing, the countdown is there with its Stop. */
export function keptWords(scene: boolean, automation: boolean, timer = false): string {
  if (timer) return scene ? 'Kept. Find it in Your scenes. The countdown has started.' : '';
  if (scene && automation) return 'Kept. Find it in Your scenes and in the Clock.';
  return automation ? 'Kept. Find it in the Clock.' : 'Kept. Find it in Your scenes.';
}
