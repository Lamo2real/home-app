/**
 * Getting started (docs/GETTING-STARTED.md): the one thing a new person needs to do (connect the lights), the three
 * things they may do, and the chip over the home. What is done comes from the app's real state (lib/setup.ts), not
 * from clicks.
 */
import { Check, ChevronRight, Download, Lightbulb, ListChecks, MapPin, PencilRuler, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useInstall } from '../../lib/install';
import { playSound } from '../../lib/sound';
import { isNeeded, setupSteps, setupWanted, type SetupStep, type StepId } from '../../lib/setup';
import { navigate, useApp, useAppStore } from '../context';
import { useHeading } from '../settings/headings';

/** Everything the list and the chip need, from the store. `applies`: real homes, and the new person's demo. */
export function useSetup() {
  const store = useAppStore();
  const mode = useApp((s) => s.mode);
  const me = useApp((s) => s.me);
  const layout = useApp((s) => s.layout);
  const kept = useApp((s) => s.setup);
  const { installed, running, desktop } = useInstall();
  const fresh = !!store.provider.fresh;
  const applies = mode === 'hue' || fresh;
  const hueLinked = mode === 'demo' && !fresh ? true : !!me?.hue.linked;
  const steps = useMemo(() => setupSteps({
    installed: installed || running || !!desktop, hueLinked, hasSite: !!layout.site, layout,
  }, kept), [installed, running, desktop, hueLinked, layout, kept]);
  return { applies, fresh, steps, kept, wanted: applies && setupWanted(steps, kept) };
}

/** On the home's top bar until the lights are connected, or it is put away. */
export function SetupChip() {
  const { wanted, steps } = useSetup();
  const next = steps.find((s) => isNeeded(s.id) && !s.done);
  if (!wanted || !next) return null;
  // Two short words: the bar of a narrow phone has room for no more, and the key beside it already says "Connect".
  return (
    <button className="chip glass setup-chip" onClick={() => navigate('/settings/start')} aria-label={`Start here: ${next.title}`}>
      <ListChecks size={16} strokeWidth={1.8} aria-hidden="true" /><span className="chip-text">Start here</span>
    </button>
  );
}

const ICON: Record<StepId, LucideIcon> = { hue: Lightbulb, plan: PencilRuler, place: MapPin, app: Download };

/** Settings → Getting started. */
export function SetupScreen() {
  const { steps, kept } = useSetup();
  const store = useAppStore();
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

  const needed = steps.filter((s) => isNeeded(s.id));
  const extra = steps.filter((s) => !isNeeded(s.id));
  const connected = needed.every((s) => s.done);

  return (
    <div className="setup" data-testid="setup">
      {needed.map((s) => <ConnectStep key={s.id} step={s} />)}

      <H className="setup-more">Make it look like your home, if you like</H>
      <ul className="setup-list">
        {extra.map((s) => {
          const Icon = ICON[s.id];
          const inside = (
            <>
              <span className="setup-mark" aria-hidden="true">{s.done ? <Check size={20} strokeWidth={2.4} /> : <Icon size={20} />}</span>
              <span className="setup-body">
                <span className="setup-title">{s.title}{s.done && <span className="setup-tag"> · Done</span>}</span>
                <span className="setup-why">{s.why}</span>
              </span>
            </>
          );
          // On this device already: there is nothing to open.
          const open = !(s.id === 'app' && s.done);
          return (
            <li key={s.id} data-step={s.id} data-state={s.done ? 'done' : 'todo'}>
              {open
                ? <button className="setup-step setup-row" onClick={() => navigate(s.path)}>{inside}<ChevronRight size={20} aria-hidden="true" /></button>
                : <div className="setup-step">{inside}</div>}
            </li>
          );
        })}
      </ul>

      {/* Once the lights work there is no reminder to put away. */}
      {!connected && (
        <div className="set-actions">
          <button className="btn ghost" onClick={() => store.hideSetup(!kept.hidden)}>
            {kept.hidden ? 'Show the reminder on Home again' : 'Hide the reminder on Home'}
          </button>
        </div>
      )}
    </div>
  );
}

/** The one needed step: connect the lights, then try them. */
function ConnectStep({ step: s }: { step: SetupStep }) {
  const store = useAppStore();
  const fresh = !!store.provider.fresh;
  const lamps = useApp((x) => x.home?.lights.length);
  const H = useHeading();
  const [busy, setBusy] = useState(false);

  // Back from the Philips page with the browser's Back: the page may come out of its cache with the key still busy.
  useEffect(() => {
    const again = () => setBusy(false);
    window.addEventListener('pageshow', again);
    return () => window.removeEventListener('pageshow', again);
  }, []);

  const connect = async () => {
    if (fresh) {
      // The new person's demo: the pretend bridge answers at once.
      (store.provider as unknown as { pretendConnect(): void }).pretendConnect();
      await store.refreshMe();
      return;
    }
    setBusy(true);
    try { location.assign(await store.provider.hueAuthorizeUrl()); }
    catch {
      // My lights says what is wrong and has the same key.
      playSound('error');
      navigate(s.path);
    }
  };

  const state = s.done ? 'done' : s.skipped ? 'skipped' : 'here';
  const Icon = ICON[s.id];
  const empty = lamps === 0;

  return (
    <section className="setup-step setup-main" data-step={s.id} data-state={state}>
      <span className="setup-mark" aria-hidden="true">{s.done ? <Check size={20} strokeWidth={2.4} /> : <Icon size={20} />}</span>
      <div className="setup-body">
        <H className="setup-title">
          {s.title}
          {s.done && <span className="setup-tag"> · Done</span>}
          {s.skipped && <span className="setup-tag"> · Skipped</span>}
        </H>
        {s.done ? (
          <>
            <p className="setup-works" role="status">{empty ? 'Your bridge is connected. It has no lamps yet.' : 'Your lamps work.'}</p>
            <div className="set-actions">
              <button className="btn primary large" onClick={() => navigate(empty ? s.path : '/rooms')}>
                {empty ? 'Find new lamps' : 'Try them'} <ChevronRight size={18} aria-hidden="true" />
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="set-actions">
              <button className="btn primary large" onClick={() => void connect()} disabled={busy}>
                {busy ? 'Opening Philips…' : 'Connect my lights'} <ChevronRight size={18} aria-hidden="true" />
              </button>
            </div>
            <p className="setup-why">{s.why}</p>
            <button className="btn ghost setup-skip" onClick={() => store.skipSetupStep(s.id, !s.skipped)}>
              {s.skipped ? 'Bring it back' : 'Skip this step'}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
