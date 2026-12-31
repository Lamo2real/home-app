/**
 * Settings → My day (docs/DAYLIGHT.md "My day"): how strong and how warm the lamps are in the morning, by day, in the
 * evening and at night, for every lamp or for one, on a circle of 24 hours. The sun and the weather say when the day begins
 * and ends; morning, night and the time the lamps go off are the owner's. Every change saves by itself.
 */
import { AlertTriangle, ChevronDown, Coffee, Lamp, Lightbulb, Moon, Power, Sun, SunDim, Sunrise, Sunset, Undo2, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { DayCycle, DayPart, PartLight } from '../../../../shared/contract';
import { DEFAULT_CYCLE, hhmmOf, lightAt, PART_NAMES, partLight, partNow, PARTS, withoutOwn, withPart } from '../../lib/cycle';
import { askForCard, askForPick, colourWords, DEFAULT_DAYLIGHT, lampRows, needsPick, picked } from '../../lib/daylight';
import { daySky, firstOff, minutesOf, timeOf, typed, type Handle } from '../../lib/day-circle';
import { TimeKeys } from '../automations/parts';
import { navigate, useApp, useAppStore } from '../context';
import { Opal, useGlow } from '../parts/lamp';
import { NumberPad } from '../parts/NumberPad';
import { useDaylight, useDaylightSave } from '../useDaylight';
import { DayCircle, handleName, useWhite } from './DayCircle';
import { useHeading } from './headings';
import { settingsPath } from './routes';

const PART_SIGN: Record<DayPart, LucideIcon> = { morning: Coffee, day: Sun, evening: Lamp, night: Moon };
/** After the last arrow key, this long until it is saved. A hand saves when it lets go. */
const REST_MS = 600;

type Edit = { what: string; make: (c: DayCycle) => DayCycle };
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** One change being made: the screen shows it at once, and it is saved when the hand lets go or the keys rest. */
function useEdit(save: (make: Edit['make']) => void, leave: (make: Edit['make']) => void) {
  const [edit, setEdit] = useState<Edit | null>(null);
  const now = useRef<Edit | null>(null), held = useRef(false), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const saver = useRef(save);
  saver.current = save;
  const leaver = useRef(leave);
  leaver.current = leave;
  const drop = useCallback(() => { clearTimeout(timer.current); now.current = null; setEdit(null); }, []);
  const keep = useCallback(() => {
    held.current = false;
    const e = now.current;
    drop();
    if (e) saver.current(e.make);
  }, [drop]);
  const change = useCallback((what: string, make: Edit['make']) => {
    if (now.current && now.current.what !== what) { const hand = held.current; keep(); held.current = hand; }
    now.current = { what, make };
    setEdit(now.current);
    clearTimeout(timer.current);
    if (!held.current) timer.current = setTimeout(keep, REST_MS);
  }, [keep]);
  const hold = useCallback(() => { held.current = true; }, []);
  // Leaving the screen, or the app, saves what was not saved yet.
  useEffect(() => {
    // A closing page has time for one request, not for reading the settings first.
    const closing = () => { const e = now.current; drop(); if (e) leaver.current(e.make); };
    window.addEventListener('pagehide', closing);
    return () => { window.removeEventListener('pagehide', closing); keep(); };
  }, [keep, drop]);
  return { edit, change, keep, hold, drop };
}

/** The clock, looked at twice a minute while the page is seen. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const look = () => { if (document.visibilityState === 'visible') setNow(new Date()); };
    const timer = setInterval(look, 30_000);
    document.addEventListener('visibilitychange', look);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', look); };
  }, []);
  return now;
}

export function MyDay() {
  const H = useHeading();
  const id = useId();
  const store = useAppStore();
  const { data, failed, take } = useDaylight();
  const { save, saving, trouble } = useDaylightSave(data, take);
  const site = useApp((s) => s.layout.site);
  const fixtures = useApp((s) => s.layout.fixtures);
  const home = useApp((s) => s.home);
  const unlinked = useApp((s) => s.status === 'unlinked');
  const glow = useGlow();
  const now = useNow();
  const white = useWhite();
  /** Every white a lamp gives, from cool to warm, as the slot of "How warm". */
  const whites = useMemo(() => `linear-gradient(90deg, ${Array.from({ length: 8 }, (_, i) => white(153 + (347 * i) / 7)).join(', ')})`, [white]);

  const saveCycle = (make: Edit['make']) => void save((s) => ({ ...s, cycle: make(s.cycle ?? DEFAULT_CYCLE) }));
  const { edit, change, keep, hold, drop } = useEdit(saveCycle, (make) => {
    if (data) void store.provider.saveDaylight({ ...data.settings, cycle: make(data.settings.cycle ?? DEFAULT_CYCLE), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }, true).catch(() => {});
  });
  /** The part chosen; until one is, the one it is now. */
  const [chosen, setChosen] = useState<DayPart | null>(null);
  /** The lamp chosen (its row's key); null is every lamp. */
  const [who, setWho] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [moving, setMoving] = useState<Handle | null>(null);
  const [pad, setPad] = useState<Handle | null>(null);
  /** What a time could not be, after typing one. */
  const [said, setSaid] = useState<string | null>(null);
  const [before, setBefore] = useState<DayCycle | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const forKey = useRef<HTMLButtonElement>(null);

  const settings = data?.settings ?? DEFAULT_DAYLIGHT;
  const saved = settings.cycle ?? DEFAULT_CYCLE;
  const cycle = useMemo(() => (edit ? edit.make(saved) : saved), [edit, saved]);

  const day = now.toDateString();
  const sky = useMemo(() => daySky(site, new Date(day)), [site, day]);
  const place = site ?? { lat: 45, lon: -now.getTimezoneOffset() / 4, northDeg: 0 };

  const lights = home?.lights ?? [];
  const may = new Set(picked(settings, lights));
  const rooms = lampRows(home?.rooms ?? [], lights, fixtures)
    .map((r) => ({ ...r, lamps: r.lamps.filter((l) => l.ids.some((x) => may.has(x))) })).filter((r) => r.lamps.length);
  const lamp = rooms.flatMap((r) => r.lamps).find((l) => l.key === who) ?? null;
  /** The parts these lights have a light of their own for. */
  const own = (ids: readonly string[]) => PARTS.filter((p) => ids.some((x) => cycle.lamps?.[x]?.[p]));
  const lightId = lamp ? lamp.ids.find((x) => cycle.lamps?.[x]) ?? lamp.ids[0] : undefined;

  if (!data) {
    return <p className="set-help" role="status">{failed ? "Couldn't load this just now. It tries again by itself." : 'Loading…'}</p>;
  }

  const nowPart = partNow(cycle, place, now);
  const part = chosen ?? nowPart;
  const light = partLight(cycle, part, lightId);
  const current = lightAt(cycle, place, now, lightId);
  const ownParts = lamp ? own(lamp.ids) : [];
  const dimsOnly = !!lamp && !lights.some((l) => lamp.ids.includes(l.id) && l.supports.ct);

  const setLight = (next: PartLight) => {
    setChosen(part);
    const ids = lamp?.ids ?? null;
    change(`${part}:${who ?? ''}`, (c) => withPart(c, part, next, ids));
  };
  const setTime = (handle: Handle, time: string) => { setSaid(null); change(handle, (c) => typed(c, handle, minutesOf(time))); };
  const typeTime = (handle: Handle, minutes: number) => {
    const got = typed(cycle, handle, minutes)[handle]!;
    setTime(handle, got);
    if (got !== timeOf(minutes)) setSaid(`Morning and night were too close. ${handleName(handle)} at ${got} now.`);
  };
  const grab = (handle: Handle) => { hold(); setMoving(handle); setSaid(null); };
  const release = () => { setMoving(null); keep(); };
  const pick = (key: string | null) => { keep(); setWho(key); setListOpen(false); forKey.current?.focus(); };
  const toCard = () => { if (needsPick(settings)) askForPick(); else askForCard(); navigate(settingsPath('sun')); };
  const turnOn = () => {
    if (needsPick(settings)) { toCard(); return; }
    void save((s) => ({ ...s, auto: true, lightIds: s.lightIds ?? picked(s, lights) }));
  };
  const off = cycle.offAt ?? null;
  /** The keyboard comes back to the time the pad was opened from. */
  const padBack = () => {
    const from = pad;
    keep();
    flushSync(() => setPad(null));
    root.current?.querySelector<HTMLElement>(from === 'offAt' ? '.day-off .clock-big' : `[data-time="${from}"]`)?.focus();
  };

  const notice = !site || data.status.phase === 'no_site'
    ? <Say key="site" text="Lumen can't see your sun yet, because it doesn't know where your home is. You can still choose your light." act="Set where your home is" onAct={() => navigate(settingsPath('sun'))} />
    : unlinked || data.status.phase === 'no_hue'
      ? <Say key="hue" text="Your lamps are not connected yet. What you choose here is saved." act="Connect my lights" onAct={() => navigate(settingsPath('lights'))} />
      : !settings.auto
        ? <Say key="auto" text="Your day only works while Automatic is on. What you choose here is saved." act="Turn on Automatic" onAct={turnOn} />
        : null;

  return (
    <div ref={root} className="my-day" aria-busy={saving || undefined}>
      {notice}
      <div className="day-cols">
        <div className="day-left">
          <DayCircle cycle={cycle} sky={sky} lightId={lightId} part={part} hour={now.getHours() + now.getMinutes() / 60}
            onTime={setTime} onHold={grab} onRelease={release}>
            {moving ? (
              <>
                <span className="day-big num">{cycle[moving]}</span>
                <span className="day-now-part">{handleName(moving)}</span>
              </>
            ) : (
              <>
                <span className="day-big num">{hhmmOf(now.getHours() + now.getMinutes() / 60)}</span>
                <span className="day-now-part">{PART_NAMES[nowPart]}</span>
                <span className="day-now-light num">{current.brightness} %, {colourWords(current.mirek)}</span>
              </>
            )}
          </DayCircle>
          {sky.sunrise !== null && sky.sunset !== null && (
            <p className="day-sun num">
              <span><Sunrise size={18} aria-hidden="true" /> Sun up {hhmmOf(sky.sunrise)}</span>
              <span><Sunset size={18} aria-hidden="true" /> Sun down {hhmmOf(sky.sunset)}</span>
            </p>
          )}
          {pad && pad !== 'offAt' ? (
            <NumberPad kind="time" value={minutesOf(cycle[pad]!)} name={handleName(pad)}
              onStep={(n) => typeTime(pad, n)} onDone={(n) => typeTime(pad, n)} onBack={padBack} />
          ) : (
            <div className="day-times">
              {([['morningAt', Coffee], ['nightAt', Moon]] as const).map(([h, Icon]) => (
                <button key={h} type="button" className="btn day-time" data-time={h} aria-label={`${handleName(h)} ${cycle[h]}, type a time`} onClick={() => { setSaid(null); setPad(h); }}>
                  <Icon size={20} aria-hidden="true" />
                  <span><span className="day-time-name">{handleName(h)}</span><span className="day-time-at num">{cycle[h]}</span></span>
                </button>
              ))}
            </div>
          )}
          {said && <p className="set-help" role="status">{said}</p>}
          <p className="set-help">The sun decides when the evening light comes. On a dark, cloudy day it comes earlier.</p>
        </div>

        <div className="day-right">
          {trouble && (
            <div className="notice warn problem" role="alert"><AlertTriangle size={16} /><div><span>{trouble}</span></div></div>
          )}
          <div className="day-parts" role="group" aria-label="Which part of the day?">
            {PARTS.map((p) => {
              const l = partLight(cycle, p, lightId), Icon = PART_SIGN[p];
              return (
                <button key={p} type="button" className="chip day-part" aria-pressed={p === part} onClick={() => { keep(); setChosen(p); }}>
                  <Opal on glow={glow(l)} className="sign"><Icon size={18} /></Opal>
                  <span className="day-part-word">{PART_NAMES[p]}</span>{' '}
                  <span className="day-part-num num">{p === nowPart && <b>Now </b>}{l.brightness} %</span>
                </button>
              );
            })}
          </div>

          <section className="day-light" aria-labelledby={`${id}-part`}>
            <H className="set-sub" id={`${id}-part`}>{PART_NAMES[part]}, {lamp ? lamp.name : 'all lamps'}</H>
            <Slide name="How strong" value={light.brightness} min={1} max={100} said={`${light.brightness} %`} hold={hold} keep={keep}
              look={{ ...glow(light), ['--v' as string]: ((light.brightness - 1) / 99) * 100 }}
              onSlide={(brightness) => setLight({ ...light, brightness })} />
            <Slide name="How warm" value={light.mirek} min={153} max={500} said={cap(colourWords(light.mirek))} hold={hold} keep={keep} ends={['Cool', 'Warm']}
              look={{ ['--all' as string]: whites }} all disabled={dimsOnly} why={dimsOnly ? 'This lamp has one white. You can only choose how strong.' : null}
              onSlide={(mirek) => setLight({ ...light, mirek })} />
          </section>

          {!rooms.length ? (
            <div className="day-for">
              <p className="set-help">No lamp is picked yet. Pick the lamps that may follow your day.</p>
              <button type="button" className="btn large" onClick={toCard}>Pick lamps</button>
            </div>
          ) : (
            <div className="day-for">
              <button ref={forKey} type="button" className="toggle-row" aria-expanded={listOpen} aria-controls={`${id}-list`} onClick={() => setListOpen(!listOpen)}>
                <Lightbulb size={22} aria-hidden="true" />
                <span className="toggle-row-text">
                  <span className="toggle-row-name">For {lamp ? lamp.name : 'all lamps'}</span>
                  <span className="toggle-row-state">{lamp
                    ? ownParts.length ? `Own light: ${ownParts.map((p) => PART_NAMES[p]).join(', ')}` : 'Same light as the others'
                    : 'Or choose one lamp'}</span>
                </span>
                <ChevronDown className="day-chev" size={20} aria-hidden="true" />
              </button>
              {ownParts.length > 0 && (
                <button type="button" className="btn large" onClick={() => { keep(); const ids = lamp!.ids; saveCycle((c) => withoutOwn(c, ids)); }}>
                  Same as the others
                </button>
              )}
              <div id={`${id}-list`} className="day-lamps" role="group" aria-label="For which lamp?" hidden={!listOpen}>
                <LampKey name="All lamps" on={!lamp} onPress={() => pick(null)} />
                {rooms.map((room) => (
                  <div key={room.id} role="group" aria-label={room.name}>
                    <p className="daylight-room-name" aria-hidden="true">{room.name}</p>
                    {room.lamps.map((l) => <LampKey key={l.key} name={l.name} on={l.key === lamp?.key} own={own(l.ids).length > 0} onPress={() => pick(l.key)} />)}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="day-off">
            <button type="button" className="toggle-row" role="switch" aria-checked={!!off}
              onClick={() => { keep(); setPad(null); saveCycle((c) => ({ ...c, offAt: off ? null : firstOff(c) })); }}>
              <Power size={22} aria-hidden="true" />
              <span className="toggle-row-text">
                <span className="toggle-row-name">Turn lamps off by themselves</span>
                <span className="toggle-row-state">{!off ? 'Off' : settings.enabled
                  ? `At ${off} the lamps go off. They come on again when it gets dark.`
                  : `At ${off} the lamps go off. You turn them on yourself.`}</span>
              </span>
              <span className="switch" aria-hidden="true" data-on={!!off} />
            </button>
            {off && (pad === 'offAt' ? (
              <NumberPad kind="time" value={minutesOf(off)} name={handleName('offAt')}
                onStep={(n) => typeTime('offAt', n)} onDone={(n) => typeTime('offAt', n)} onBack={padBack} />
            ) : (
              <TimeKeys time={{ at: 'clock', time: off }} name={handleName('offAt')} askPad={() => setPad('offAt')}
                onChange={(t) => { if (t.at === 'clock') setTime('offAt', t.time); }} />
            ))}
          </div>

          <button type="button" className="toggle-row day-sundims" role="switch" aria-checked={cycle.sunDims}
            onClick={() => { keep(); const sunDims = !cycle.sunDims; saveCycle((c) => ({ ...c, sunDims })); }}>
            <SunDim size={22} aria-hidden="true" />
            <span className="toggle-row-text">
              <span className="toggle-row-name">Dimmer when the sun fills the room</span>
              <span className="toggle-row-state">{cycle.sunDims ? 'On' : 'Off'}</span>
            </span>
            <span className="switch" aria-hidden="true" data-on={cycle.sunDims} />
          </button>

          <div className="day-over">
            {settings.cycle ? (
              <button type="button" className="btn ghost" onClick={() => { setBefore(cycle); drop(); setPad(null); void save((s) => ({ ...s, cycle: null })); }}>
                Start over with Lumen’s day
              </button>
            ) : <p className="set-help">This is Lumen’s day. Change anything and it is yours.</p>}
            {before && (
              <button type="button" className="btn" onClick={() => { const old = before; drop(); setBefore(null); void save((s) => ({ ...s, cycle: old })); }}>
                <Undo2 size={18} aria-hidden="true" /> Get my day back
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Slide({ name, value, min, max, said, look, all, ends, disabled, why, hold, keep, onSlide }: {
  name: string; value: number; min: number; max: number; said: string; look: Record<string, unknown>; all?: boolean; ends?: [string, string];
  disabled?: boolean; why?: string | null; hold: () => void; keep: () => void; onSlide: (n: number) => void;
}) {
  const id = useId();
  return (
    <div className="day-slide">
      <div className="day-slide-head"><label htmlFor={id}>{name}</label><output className="num" htmlFor={id}>{said}</output></div>
      <input id={id} className="slider" type="range" min={min} max={max} step={1} value={value} aria-valuetext={said} disabled={disabled}
        aria-describedby={why ? `${id}-why` : undefined} data-all={all ? '' : undefined} style={look as CSSProperties}
        onPointerDown={hold} onPointerUp={keep} onPointerCancel={keep} onBlur={keep} onChange={(e) => onSlide(Number(e.target.value))} />
      {ends && <div className="day-ends" aria-hidden="true"><span>{ends[0]}</span><span>{ends[1]}</span></div>}
      {why && <p className="light-why" id={`${id}-why`}>{why}</p>}
    </div>
  );
}

function LampKey({ name, on, own, onPress }: { name: string; on: boolean; own?: boolean; onPress: () => void }) {
  return (
    <button type="button" className="chip day-lamp" aria-pressed={on} onClick={onPress}>
      <span>{name}</span>{own && <span className="day-own"> Own light</span>}
    </button>
  );
}

function Say({ text, act, onAct }: { text: ReactNode; act: string; onAct: () => void }) {
  return (
    <div className="set-card-inner day-say" role="status">
      <p>{text}</p>
      <button type="button" className="btn primary large" onClick={onAct}>{act}</button>
    </div>
  );
}
