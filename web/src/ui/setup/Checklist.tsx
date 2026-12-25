/**
 * Getting started (docs/GETTING-STARTED.md): the list a new person follows, one step at a time, and the chip over
 * the home that says where they are. What is done comes from the app's real state (lib/setup.ts), not from clicks.
 */
import { Check, ChevronRight, ListChecks } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { useInstall } from '../../lib/install';
import { playSound } from '../../lib/sound';
import { setupProgress, setupSteps, setupWanted, type SetupStep } from '../../lib/setup';
import { navigate, useApp, useAppStore } from '../context';
import { useHeading } from '../settings/headings';

/** Everything the list and the chip need, from the store. `applies`: real homes, and the new person's demo. */
export function useSetup() {
  const store = useAppStore();
  const mode = useApp((s) => s.mode);
  const me = useApp((s) => s.me);
  const layout = useApp((s) => s.layout);
  const home = useApp((s) => s.home);
  const northConfirmed = useApp((s) => s.northConfirmed);
  const kept = useApp((s) => s.setup);
  const { installed, running, desktop } = useInstall();
  const fresh = !!store.provider.fresh;
  const applies = mode === 'hue' || fresh;
  const hueLinked = mode === 'demo' && !fresh ? true : !!me?.hue.linked;
  const steps = useMemo(() => setupSteps({
    installed: installed || running || !!desktop, hueLinked, hasSite: !!layout.site, northConfirmed, layout, home, sceneTried: kept.sceneTried,
  }, kept), [installed, running, desktop, hueLinked, layout, northConfirmed, home, kept]);
  const progress = useMemo(() => setupProgress(steps), [steps]);
  return { applies, fresh, steps, progress, kept, wanted: applies && setupWanted(steps, kept) };
}

/** "Getting started · step 3 of 6", on the home's top bar, until the four core steps are done or it is put away. */
export function SetupChip() {
  const { wanted, progress } = useSetup();
  if (!wanted || !progress.current) return null;
  const n = stepNumber(progress.current);
  return (
    <button className="chip glass setup-chip" onClick={() => navigate('/settings/start')}
      aria-label={`Getting started. Step ${n} of ${progress.total}: ${progress.current.title}`}>
      <ListChecks size={16} strokeWidth={1.8} aria-hidden="true" /><span className="chip-text">Step {n} of {progress.total}</span>
    </button>
  );
}

const ORDER = ['app', 'hue', 'place', 'plan', 'lamps', 'scene'];
const stepNumber = (s: SetupStep) => ORDER.indexOf(s.id) + 1;

/** A second, quieter way to do a step. */
const OTHER: Partial<Record<SetupStep['id'], { label: string; path: string }>> = {
  plan: { label: 'Take photos and let Lumen draw it', path: '/plan/import' },
};

/** Said under the button, because it is where people get stuck. */
const HELP: Partial<Record<SetupStep['id'], string>> = {
  hue: 'You need the Hue Bridge plugged in and your Philips Hue account. If you have no account yet, make one in the Hue app first.',
  place: 'Type your street or town, then turn the little compass so the arrow points to the real north.',
  plan: 'The plan you see now is only an example. Draw your own: tap Room, then tap the corners of your room.',
  lamps: 'Open Arrange, then drag each lamp to the spot where it really hangs or stands.',
};

/** Settings → Getting started. */
export function SetupScreen() {
  const store = useAppStore();
  const { steps, progress, kept, fresh } = useSetup();
  const H = useHeading();
  const first = useRef(true);
  const doneCount = steps.filter((x) => x.done).length;
  const before = useRef(doneCount);

  // A step that just became true: the Screen Tap, once (never on the first look, never for a skip or going back).
  useEffect(() => {
    if (first.current) { first.current = false; before.current = doneCount; return; }
    if (doneCount > before.current) playSound('success');
    before.current = doneCount;
  }, [doneCount]);

  const go = async (s: SetupStep) => {
    if (s.id === 'hue' && fresh) {
      // The new person's demo: the pretend bridge answers at once.
      (store.provider as unknown as { pretendConnect(): void }).pretendConnect();
      await store.refreshMe();
      return;
    }
    navigate(s.path);
  };

  return (
    <div className="setup" data-testid="setup">
      <p className="set-lead">
        {progress.complete
          ? 'Everything is done. Lumen is ready.'
          : 'Do one step at a time. Each step has one big button. Lumen ticks it by itself when it is done.'}
      </p>
      <p className="setup-count num" role="status">
        <b>{progress.passed}</b> of {progress.total} done
        <span className="setup-bar" aria-hidden="true"><span style={{ width: `${(progress.passed / progress.total) * 100}%` }} /></span>
      </p>
      <ol className="setup-list">
        {steps.map((s, i) => {
          const here = progress.current?.id === s.id;
          const state = s.done ? 'done' : s.skipped ? 'skipped' : here ? 'here' : 'todo';
          const other = OTHER[s.id];
          return (
            <li key={s.id} className="setup-step" data-state={state} data-step={s.id} aria-current={here ? 'step' : undefined}>
              <span className="setup-mark" aria-hidden="true">{s.done ? <Check size={20} strokeWidth={2.4} /> : i + 1}</span>
              <div className="setup-body">
                <H className="setup-title">
                  {s.title}
                  {state === 'done' && <span className="setup-tag ok"> · Done</span>}
                  {state === 'skipped' && <span className="setup-tag"> · Skipped</span>}
                  {here && <span className="setup-tag here"> · You are here</span>}
                </H>
                {here && (
                  <>
                    <p className="setup-why">{s.why}</p>
                    {HELP[s.id] && <p className="setup-help">{HELP[s.id]}</p>}
                    <div className="set-actions">
                      <button className="btn primary large" onClick={() => void go(s)}>{s.button} <ChevronRight size={18} aria-hidden="true" /></button>
                      {other && <button className="btn" onClick={() => navigate(other.path)}>{other.label}</button>}
                      <button className="btn ghost" onClick={() => store.skipSetupStep(s.id)}>Skip this step</button>
                    </div>
                  </>
                )}
                {state === 'skipped' && <button className="btn ghost setup-back" onClick={() => store.skipSetupStep(s.id, false)}>Bring it back</button>}
              </div>
            </li>
          );
        })}
      </ol>
      <div className="set-actions">
        <button className="btn ghost" onClick={() => store.hideSetup(!kept.hidden)}>
          {kept.hidden ? 'Show the reminder on Home again' : 'Hide the reminder on Home'}
        </button>
      </div>
    </div>
  );
}
