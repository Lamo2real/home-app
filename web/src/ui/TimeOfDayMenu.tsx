/** The time of day on Home (docs/TIME-AND-LOCATION.md): a key that shows the choice, and a plate with six rows under it. */
import {
  Check, ChevronDown, Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudMoon, CloudSnow, CloudSun, MapPin, Moon, Sun, Sunrise, Sunset,
} from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent } from 'react';
import type { SkyCondition, SkyResponse, TimeOfDay } from '../../../shared/contract';
import { clock, type LiveView } from '../state/live';
import { liveSelected } from '../state/store';
import { navigate, useApp, useAppStore } from './context';

type Icon = typeof Sun;

/** The fixed moods, in the order of a day. */
const MOODS: readonly { id: TimeOfDay; label: string; Icon: Icon }[] = [
  { id: 'sunrise', label: 'Sunrise', Icon: Sunrise },
  { id: 'afternoon', label: 'Afternoon', Icon: Sun },
  { id: 'sunset', label: 'Sunset', Icon: Sunset },
  { id: 'blue_hour', label: 'Blue hour', Icon: CloudMoon },
  { id: 'night', label: 'Night', Icon: Moon },
];

/** One choice in the menu: Live ("Now") or a fixed mood. */
export type Choice = 'live' | TimeOfDay;
export const CHOICES: readonly Choice[] = ['live', ...MOODS.map((m) => m.id)];

/** A tiny glyph for the weather, or null when there is nothing to add (a clear sky, no reading). */
export function weatherGlyph(condition: SkyCondition | null | undefined): Icon | null {
  switch (condition) {
    case 'partly_cloudy': return CloudSun;
    case 'overcast': return Cloud;
    case 'fog': return CloudFog;
    case 'rain': return CloudDrizzle;
    case 'snow': return CloudSnow;
    case 'thunder': return CloudLightning;
    default: return null;
  }
}

/** The weather in words a 7-year-old knows, for the Now row. */
const SIMPLE_WEATHER: Record<SkyCondition, string> = {
  clear: 'clear', partly_cloudy: 'a bit cloudy', overcast: 'cloudy', fog: 'foggy', rain: 'rainy', snow: 'snowy', thunder: 'stormy',
};
export function simpleWeather(sky: SkyResponse | null, sunShining: boolean): string | null {
  if (!sky) return null;
  if (sky.condition === 'clear' && sunShining) return 'sunny';
  return SIMPLE_WEATHER[sky.condition] ?? null;
}

/** The Now row's second line: "17:22 · cloudy · at home", or where to set the home first. */
export function nowSubtitle(opts: { hasSite: boolean; now: Date; sky: SkyResponse | null; direct: boolean }): string {
  if (!opts.hasSite) return 'Set where your home is';
  return [clock(opts.now), simpleWeather(opts.sky, opts.direct), 'at home'].filter(Boolean).join(' · ');
}

/** The next row for a key in the open menu, or null when the key doesn't move. Wraps at both ends. */
export function moveIndex(key: string, i: number, count: number): number | null {
  switch (key) {
    case 'ArrowDown': return (i + 1) % count;
    case 'ArrowUp': return (i - 1 + count) % count;
    case 'Home': case 'PageUp': return 0;
    case 'End': case 'PageDown': return count - 1;
    default: return null;
  }
}

/**
 * The time of day on Home (docs/TIME-AND-LOCATION.md §1): one pill showing the choice, and a menu
 * under it with Now (the real sun and weather over the saved home) and the five fixed moods.
 */
export function TimeOfDayMenu({ view }: { view: LiveView | null }) {
  const store = useAppStore();
  const live = useApp(liveSelected);
  const timeOfDay = useApp((s) => s.timeOfDay);
  const site = useApp((s) => s.layout.site);
  const sky = useApp((s) => s.sky);
  const now = useApp((s) => s.now);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const pillRef = useRef<HTMLButtonElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<(HTMLElement | null)[]>([]);
  const listId = useId();

  const chosen: Choice = live ? 'live' : timeOfDay;
  const chosenIndex = CHOICES.indexOf(chosen);
  const mood = MOODS.find((m) => m.id === timeOfDay)!;

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) pillRef.current?.focus({ preventScroll: true });
  };
  const openAt = (i: number) => { setActive(i); setOpen(true); };

  // The menu hangs from the pill's right side; where that would reach past the left edge of the screen it moves in.
  useLayoutEffect(() => {
    const wrap = wrapRef.current, menu = menuRef.current;
    if (!open || !wrap || !menu) return;
    const place = () => { menu.style.right = `${Math.min(0, Math.round(wrap.getBoundingClientRect().right - menu.offsetWidth - 8))}px`; };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  // The row in reach gets focus as the menu opens and as the arrows move.
  useEffect(() => {
    if (!open) return;
    const row = rowRefs.current[active], menu = menuRef.current;
    row?.focus({ preventScroll: true });
    // On a very low window the list scrolls: only the list, never the page.
    if (row && menu) menu.scrollTop += Math.min(0, row.offsetTop - menu.scrollTop) + Math.max(0, row.offsetTop + row.offsetHeight - menu.scrollTop - menu.clientHeight);
  }, [open, active]);

  // Anything else pressed (the sidebar, a field) closes it too. Focus goes back to the pill only if it
  // was in the menu and the press didn't land on something that takes focus itself.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current?.contains(e.target as Node)) return;
      const inMenu = wrapRef.current?.contains(document.activeElement);
      const focusable = e.target instanceof Element && !!e.target.closest('button, a, input, select, textarea, [tabindex]');
      close(!!inMenu && !focusable);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [open]);

  const pick = (c: Choice) => {
    close(true);
    if (c === 'live') {
      store.setLive();
      // Now without a home location: straight to where it is set.
      if (!site) navigate('/settings/sun');
    } else {
      store.setTimeOfDay(c);
    }
  };

  const onPillKey = (e: RKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      openAt(e.key === 'ArrowUp' ? CHOICES.length - 1 : Math.max(0, chosenIndex));
    }
  };
  const onListKey = (e: RKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' || e.key === 'Esc') { e.preventDefault(); e.stopPropagation(); close(true); return; }
    if (e.key === 'Tab') { close(false); return; }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(CHOICES[active]!); return; }
    const next = moveIndex(e.key, active, CHOICES.length);
    if (next !== null) { e.preventDefault(); setActive(next); }
  };

  const direct = !!view?.direct;
  const LiveIcon = view ? (view.up ? Sun : Moon) : CloudSun;
  const Glyph = view ? weatherGlyph(sky?.condition) : null;
  const pillLabel = live ? 'Now' : mood.label;
  const nowSub = nowSubtitle({ hasSite: !!site, now: new Date(now), sky, direct });

  return (
    <div className="tod" ref={wrapRef} data-open={open}>
      <button
        ref={pillRef}
        className="chip glass tod-pill"
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
        aria-label={`Time of day: ${live ? 'Now, the real sun and weather' : mood.label}`}
        title="Time of day in the model"
        onClick={() => (open ? close(true) : openAt(Math.max(0, chosenIndex)))}
        onKeyDown={onPillKey}
      >
        {live ? <LiveIcon size={20} strokeWidth={1.8} aria-hidden="true" /> : <mood.Icon size={20} strokeWidth={1.8} aria-hidden="true" />}
        <span className="tod-label">{pillLabel}</span>
        {live && Glyph && <Glyph className="tod-weather" size={18} strokeWidth={1.8} aria-hidden="true" />}
        <ChevronDown className="tod-chev" size={16} strokeWidth={2} aria-hidden="true" />
      </button>
      {/* A tap anywhere else only closes the menu: it doesn't also press a lamp or turn the 3D view. */}
      {open && <div className="tod-scrim" aria-hidden="true" onClick={() => close(true)} />}
      {open && (
        <div ref={menuRef} className="tod-menu glass" id={listId} role="listbox" aria-label="Time of day in the model" onKeyDown={onListKey}>
          {CHOICES.map((c, i) => {
            const m = c === 'live' ? null : MOODS.find((x) => x.id === c)!;
            const Icon = m ? m.Icon : site ? LiveIcon : MapPin;
            const selected = c === chosen;
            return (
              <div
                key={c}
                ref={(el) => { rowRefs.current[i] = el; }}
                className="tod-row" role="option" aria-selected={selected} tabIndex={i === active ? 0 : -1}
                data-live={c === 'live'} data-unset={c === 'live' && !site}
                onClick={() => pick(c)}
              >
                <Icon className="tod-row-icon" size={20} strokeWidth={1.8} aria-hidden="true" />
                <span className="tod-row-text">
                  <span className="tod-row-name">{m ? m.label : 'Now'}</span>
                  {!m && <span className="tod-row-sub">{nowSub}</span>}
                </span>
                {selected ? <Check className="tod-check" size={18} strokeWidth={2.2} aria-hidden="true" /> : <span className="tod-check" aria-hidden="true" />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** The same six choices as keys side by side, in the phone's More sheet (ui/home/CalmBar.tsx). */
export function TimeOfDayKeys({ view, go }: { view: LiveView | null; go: (what: () => void) => void }) {
  const store = useAppStore();
  const live = useApp(liveSelected);
  const timeOfDay = useApp((s) => s.timeOfDay);
  const site = useApp((s) => s.layout.site);
  const LiveIcon = !site ? MapPin : view ? (view.up ? Sun : Moon) : CloudSun;
  const title = useId();
  const key = (label: string, Icon: Icon, on: boolean, act: () => void) => (
    <button type="button" key={label} className="calm-tod" aria-pressed={on} onClick={act}><Icon size={22} strokeWidth={1.8} aria-hidden="true" />{label}</button>
  );
  return (
    <section className="calm-tods" role="group" aria-labelledby={title}>
      <h3 id={title}>Time of day in the picture</h3>
      {key('Now', LiveIcon, live, () => { store.setLive(); if (!site) go(() => navigate('/settings/sun')); })}
      {MOODS.map((m) => key(m.label, m.Icon, !live && timeOfDay === m.id, () => store.setTimeOfDay(m.id)))}
    </section>
  );
}
