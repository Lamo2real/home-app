import { AlertTriangle, Sunset, SunMoon } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { DaylightPut, DaylightResponse, DaylightSettings } from '../../../../shared/contract';
import {
  BRIGHTNESS_CHOICES, DEFAULT_DAYLIGHT, NONE_PICKED, PICK_LINE, autoSentence, brightnessChoice, daylightLine, lampRows,
  needsPick, picked, saveOverFresh, sunIsDown, takeCardAsk, takePickAsk, whyNot, type DaylightSwitch,
} from '../../lib/daylight';
import { northWords } from '../../lib/places';
import { playSound } from '../../lib/sound';
import { ProviderError } from '../../providers/types';
import { useApp, useAppStore } from '../context';
import { useDaylight } from '../useDaylight';
import { useHeading } from './headings';
import { LampPick } from './LampPick';

/**
 * Settings → Sun and weather → Automatic lamps (docs/DAYLIGHT.md "What the owner sees"): lamps that are on follow
 * the day, lamps may also come on when it gets dark, which rooms and how bright, in plain words. Every change saves
 * at once (`PUT /api/daylight`) with the success sound; the worker in AWS does the rest, with or without the app open.
 */
export function DaylightSettingsCard() {
  const H = useHeading();
  const H2 = useHeading(1);
  const store = useAppStore();
  const provider = store.provider;
  const home = useApp((s) => s.home);
  const rooms = home?.rooms ?? [];
  const site = useApp((s) => s.layout.site);
  const fixtures = useApp((s) => s.layout.fixtures);
  const unlinked = useApp((s) => s.status === 'unlinked');
  const id = useId();
  const { data, failed, take } = useDaylight();
  const [trouble, setTrouble] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // The switch pressed with no lamp picked yet: it starts once there is one.
  const [picking, setPicking] = useState<DaylightSwitch | null>(null);

  const settings = data?.settings ?? DEFAULT_DAYLIGHT;
  const auto = !!settings.auto;
  // Pressed the sentence on Home: this card, not the top of the screen.
  const card = useRef<HTMLElement>(null);
  const loaded = !!data;
  useEffect(() => {
    if (!loaded) return;
    if (takePickAsk()) setPicking('auto');
    if (!takeCardAsk()) return;
    card.current?.scrollIntoView?.({ block: 'start' });
    card.current?.focus({ preventScroll: true });
  }, [loaded]);

  // One save after another: each reads the settings and writes them back whole, so two at once would lose a tick.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const batch = useRef<{ left: number; bad: boolean; known: DaylightResponse | null }>({ left: 0, bad: false, known: null });

  const save = async (change: (now: DaylightSettings) => DaylightPut) => {
    const before = data;
    const b = batch.current;
    if (!b.left++) { b.bad = false; b.known = data; }
    const next = change(settings);
    const { takeBack: _, giveBack: __, ...shown } = next;
    if (data) take({ ...data, settings: shown });
    setSaving(true);
    try {
      const job = queue.current.then(() => saveOverFresh(provider, change));
      queue.current = job.catch(() => {});
      b.known = await job;
      // (The press was heard already: nothing more when the save is done.)
      if (next.takeBack || (next.auto && !before?.settings.auto)) store.forgetHandSet();
      // The lamps may have changed this very moment.
      if (next.auto) void store.refresh();
    } catch (e) {
      b.bad = true;
      // Only a lost connection is the internet's fault; a refused save is not.
      setTrouble(e instanceof ProviderError && e.code === 'network'
        ? "Couldn't save that. Check your internet and try again."
        : "Couldn't save that. Try again.");
      playSound('error');
    } finally {
      // Only the last answer is shown: an earlier one does not know the presses made since.
      if (!--b.left) {
        take(b.known);
        if (!b.bad) setTrouble(null);
        setSaving(false);
      }
    }
  };

  const now = new Date();
  const why = data ? whyNot(data.status, unlinked) : null;
  const says = data && auto && !why ? autoSentence(data.status, { now, night: !!site && sunIsDown(site, now) }) : null;
  // What turning lamps on will do tonight; on its own, Automatic has nothing to say about it.
  const line = data && (!auto || settings.enabled || why) ? daylightLine(data.status, settings, { now }) : null;
  const problem = trouble ?? (failed ? "Couldn't load this just now. It tries again by itself." : null);
  const held = (home?.lights ?? []).filter((l) => data?.status.handsOff.includes(l.id)).map((l) => l.name).join(', ');
  const lights = home?.lights ?? [];
  const lamps = auto || settings.enabled || !!picking;
  const ticked = picked(settings, lights);
  const waits = picking && !settings[picking] ? picking : null;
  const hint = ticked.length ? null : waits ? PICK_LINE : settings.lightIds && (auto || settings.enabled) ? NONE_PICKED : null;
  /** A switch of the card. One that was never told which lamps shows them first: nothing changes that was not picked. */
  const press = (which: DaylightSwitch) => {
    if (!settings[which] && needsPick(settings, which) && !(waits === which && ticked.length)) { setPicking(which); return; }
    setPicking(null);
    void save((s) => ({ ...s, [which]: !settings[which], ...(settings[which] ? {} : { lightIds: s.lightIds ?? ticked }) }));
  };
  const showWhere = () => document.getElementById('loc-h')?.scrollIntoView({ block: 'start' });

  return (
    <section
      ref={card} tabIndex={-1} className="panel set-card set-toggle-card daylight-card" aria-labelledby={`${id}-h`}
      aria-busy={saving || undefined}
    >
      <H className="section-title" id={`${id}-h`}>Automatic lamps</H>
      <p className="set-help">
        Lumen looks at the sun and the sky where you live, and sets how bright and how warm your lamps are.
      </p>
      <p className="set-help">This changes your real lamps. The Now menu only changes the picture.</p>
      {auto && <p className="set-help">A Hue scene that changes through the day takes over its lamps.</p>}

      <button
        type="button" className="toggle-row" role="switch" aria-checked={auto}
        disabled={!data} onClick={() => press('auto')}
      >
        <SunMoon size={22} aria-hidden="true" />
        <span className="toggle-row-text">
          <span className="toggle-row-name">Automatic</span>
          <span className="toggle-row-state">Lamps that are on follow the day.</span>
        </span>
        <span className="switch" aria-hidden="true" data-on={auto} />
      </button>

      <button
        type="button" className="toggle-row" role="switch" aria-checked={settings.enabled}
        disabled={!data} onClick={() => press('enabled')}
      >
        <Sunset size={22} aria-hidden="true" />
        <span className="toggle-row-text">
          <span className="toggle-row-name">Turn lamps on when it gets dark</span>
          <span className="toggle-row-state">{settings.enabled ? 'On' : 'Off'}</span>
        </span>
        <span className="switch" aria-hidden="true" data-on={settings.enabled} />
      </button>

      {(says || line) && (
        <div className="daylight-status" role="status">
          {says && <p>{says.full}</p>}
          {line && <p>{line.text}</p>}
          {line?.notes.map((n) => <p key={n} className="set-help">{n}</p>)}
        </div>
      )}

      {problem && (
        <div className="notice warn problem" role="alert">
          <AlertTriangle size={16} />
          <div><span>{problem}</span></div>
        </div>
      )}

      {hint && <p className="set-help" aria-live="polite">{hint}</p>}

      {lamps && home && (
        <div className="daylight-more">
          <H2 className="set-label">Which lamps?</H2>
          <LampPick
            rooms={lampRows(rooms, lights, fixtures, settings.enabled || waits === 'enabled')} lights={lights} fixtures={fixtures} settings={settings}
            onChange={(change) => void save(change)}
          />
          {waits && ticked.length > 0 && (
            <button type="button" className="btn primary large" onClick={() => press(waits)}>
              Start with {ticked.length === 1 ? 'this lamp' : 'these lamps'}
            </button>
          )}
        </div>
      )}

      {(auto || settings.enabled) && (
        <div className="daylight-more">
          <H2 className="set-label" id={`${id}-bright`}>How bright when it is dark?</H2>
          <div className="segmented choice-seg" role="group" aria-labelledby={`${id}-bright`}>
            {BRIGHTNESS_CHOICES.map((c) => (
              <button
                key={c.value} type="button" className="seg" aria-pressed={brightnessChoice(settings.brightness) === c.value}
                onClick={() => void save((s) => ({ ...s, brightness: c.value }))}
              >{c.label}</button>
            ))}
          </div>

          {auto && !!data?.status.handsOff.length && (
            <>
              {held && <p className="set-help">Set by you: {held}.</p>}
              <button type="button" className="btn large" onClick={() => void save((s) => ({ ...s, takeBack: true }))}>
                Give all lamps back to Automatic
              </button>
            </>
          )}
          <p className="set-help">
            {auto
              ? 'Lumen never turns a lamp off. A lamp you change yourself stays yours until you turn it off for 5 minutes and on again, or until 4 in the morning. A dim night light you set stays as it is.'
              : 'Lumen never turns a light off. If you change a light yourself, Lumen leaves it alone until tomorrow evening.'}
          </p>
        </div>
      )}
      <p className="set-help">
        {site ? `North is ${northWords(site.northDeg)} of your plan.` : 'North is the top of your plan unless you changed it.'}{' '}
        <button type="button" className="scope-link" onClick={showWhere}>See where your home is</button>
      </p>
    </section>
  );
}
