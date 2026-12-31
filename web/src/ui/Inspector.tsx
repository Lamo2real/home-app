/**
 * One lamp's panel (docs/LOOK.md "The lamp panel"): its glass in its own light and a switch; how bright, how warm and
 * which colour; blink, moving light, stripes and more. Its other pages take the panel's place, with Back. On a computer
 * it stands at the right and the home makes room; on a phone it comes up from below.
 */
import { AlertTriangle, ChevronDown, Columns3, Ellipsis, Eye, HelpCircle, Lightbulb, MapPin, Move, Sparkles, X } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { LightTarget, XY } from '../../../shared/contract';
import { bulbsOf, lampOf } from '../lib/bulbs';
import { kelvinRange, kelvinToLampMirek, kelvinToRgb, mirekToShownKelvin, rgbToXy } from '../lib/color';
import { rememberColour, recentColours } from '../lib/recent-colours';
import { REASONS, navigate, useApp, useAppStore, useEscape, viewLight } from './context';
import { Bulbs } from './lamp/Bulbs';
import { Effects, EFFECTS } from './lamp/Effects';
import { Stripes } from './lamp/Gradient';
import { HeldNote } from './lamp/HeldNote';
import { LampSettings } from './lamp/LampSettings';
import { SceneColourRow, useSceneColours } from './lamp/SceneColours';
import { WrongRoomNote, useWrongRooms } from './LampsNote';
import { UnreachableHelp } from './lamp/UnreachableHelp';
import { nearestBead, placeWord } from './look/words';
import { matchesNow } from './media';
import { doneOnce, useIgnite } from './motion';
import { ColourBeads } from './parts/ColourBeads';
import { Opal, useGlow } from './parts/lamp';
import { PageHead } from './lamp/PageHead';
import { BrightBlock, Candle, WarmBlock, warmNote } from './parts/light-keys';
import { NumberPad } from './parts/NumberPad';
import { noteUndo } from './undo-note';

type Page = 'bright' | 'warm' | 'colour' | 'effects' | 'stripes' | 'more' | 'help' | 'bulbs' | null;

/** How long "Blink it" waits before it can blink again: one blink at a time, never a flashing lamp. */
export const BLINK_REST_MS = 3000;

export function Inspector({ lightId, onClose }: { lightId: string; onClose: () => void }) {
  const store = useAppStore();
  const view = useApp((s) => viewLight(s, lightId));
  const editMode = useApp((s) => s.editMode);
  const demo = useApp((s) => s.mode === 'demo');
  const glow = useGlow();
  // The lamp on the plan that shows this light: its place and height can be changed from here.
  const fixture = useApp((s) => lampOf(s.layout.fixtures, lightId));
  const wrong = useWrongRooms().filter((m) => m.fixtureId === fixture?.id);
  const home = useApp((s) => s.home);
  const pending = useApp((s) => s.pending);
  const failed = useApp((s) => s.failed);
  const [page, setPage] = useState<Page>(null);
  // A swipe down on the sheet (not on a control) closes it, as the handle on top suggests; scrolled down, it only scrolls.
  const swipe = useRef<{ y: number; id: number } | null>(null);
  const onDown = (e: RPointerEvent<HTMLElement>) => {
    if (e.currentTarget.scrollTop > 0 || (e.target as Element).closest('input, button, label, select, .number-pad, .colour-wheel')) return;
    swipe.current = { y: e.clientY, id: e.pointerId };
  };
  const onMove = (e: RPointerEvent<HTMLElement>) => {
    const s0 = swipe.current;
    if (!s0 || s0.id !== e.pointerId) return;
    if (e.clientY - s0.y > 80) { swipe.current = null; onClose(); }
  };
  const onUp = () => { swipe.current = null; };
  /** The exact numbers, and where the lamp's state comes from: asked for, not in the way. */
  const [details, setDetails] = useState(false);
  const facts = useRef<HTMLDListElement>(null);
  // They open at the end of the panel: on a small screen it scrolls to them, or the key would look dead.
  useEffect(() => { if (details) facts.current?.scrollIntoView?.({ block: 'nearest', behavior: matchesNow('(prefers-reduced-motion: reduce)') ? 'instant' : 'smooth' }); }, [details]);
  // Each page starts at its top.
  const panel = useRef<HTMLElement>(null);
  useEffect(() => { if (panel.current) panel.current.scrollTop = 0; }, [page]);
  // Esc goes back from a page, then closes the panel.
  useEscape(() => (page ? setPage(null) : onClose()));

  // The colours used before, as they were when this page opened: nothing moves under a finger on the wheel.
  const [recent, setRecent] = useState(recentColours);
  // A drag on the wheel is one colour: kept once the hand rests, or on the way out.
  const picked = useRef<{ xy: XY; timer: ReturnType<typeof setTimeout> } | null>(null);
  const keepPicked = () => {
    const p = picked.current;
    if (!p) return;
    clearTimeout(p.timer);
    picked.current = null;
    rememberColour(p.xy);
  };
  useEffect(() => keepPicked, []);
  useEffect(() => { keepPicked(); setRecent(recentColours()); }, [page]);
  const offered = useSceneColours(view?.room?.id ?? null, lightId);
  const [blinked, setBlinked] = useState(false);
  const blinkTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(blinkTimer.current), []);

  // Every bulb of the lamp this light sits in; the switch and the sliders speak for all of them.
  const bulbs = (fixture ? bulbsOf(fixture) : []).flatMap((id) => viewLight({ home, pending, failed }, id) ?? []);
  const views = bulbs.length > 1 ? bulbs : view ? [view] : [];
  const multi = views.length > 1;
  const on = multi ? views.some((v) => v.shown.on && v.light.reachable) : !!view?.shown.on;
  // The bulb a number is read from: the first one that answers and is on, else the first.
  const leadOf = (can: 'dimming' | 'ct' | 'color') => {
    const able = views.filter((v) => v.light.supports[can]);
    return able.find((v) => v.light.reachable && v.shown.on) ?? able[0] ?? view;
  };
  const face = multi ? views.find((v) => v.light.reachable && v.shown.on) ?? view : view;
  const lit = multi ? on : !!view && view.shown.on && view.light.reachable;
  const ignited = useIgnite(lit);
  if (!view || !face) return null;
  const { light, shown } = view;
  const gone = !light.reachable;
  const allGone = views.every((v) => !v.light.reachable);
  const has = { dimming: views.some((v) => v.light.supports.dimming), ct: views.some((v) => v.light.supports.ct), color: views.some((v) => v.light.supports.color) };
  const whites = views.filter((v) => v.light.supports.ct).map((v) => kelvinRange(v.light.mirekRange));
  // The widest range any bulb has; each bulb is held to its own.
  const range: [number, number] = multi && whites.length
    ? [Math.min(...whites.map((w) => w[0])), Math.max(...whites.map((w) => w[1]))]
    : kelvinRange(light.mirekRange);
  const dim = leadOf('dimming')!.shown;
  const white = leadOf('ct')!.shown;
  const hue = leadOf('color')!.shown;
  const coloured = !!white.xy || !!white.gradient;
  const kelvin = white.mirek ? mirekToShownKelvin(white.mirek) : 2700;
  const own = glow({ ...face.shown, brightness: Math.max(1, face.shown.brightness) });
  const state = views.some((v) => v.state === 'pending') ? 'pending' : views.some((v) => v.state === 'failed') ? 'failed' : 'ok';
  const reason = views.find((v) => v.state === 'failed')?.reason ?? '';
  const waiting = state === 'pending';
  // The bulbs with a moving light of their own; the page offers what any of them has, and shows the one that runs.
  const movers = views.filter((v) => v.light.effects?.some((e) => EFFECTS.some(([id]) => id === e)));
  const effects = EFFECTS.map(([id]) => id).filter((id) => movers.some((v) => v.light.effects!.includes(id)));
  const running = (movers.find((v) => v.shown.effect && v.shown.effect.name !== 'no_effect') ?? movers[0])?.shown.effect;
  const still = movers.every((v) => !v.light.reachable);

  const say = (what: string) => noteUndo(`${light.name} ${what}.`);
  const set = (patch: Partial<LightTarget>) => store.adjustLight(light.id, patch);
  const bright = (brightness: number) => {
    if (multi) store.adjustLamp(light.id, { brightness });
    else set({ brightness });
    say(`is ${brightness} % bright`);
  };
  const warm = (k: number) => {
    // A lamp with no whites of its own takes the colour of that white.
    if (multi) store.adjustLamp(light.id, { kelvin: k });
    else set(light.supports.ct ? { mirek: kelvinToLampMirek(k, light.mirekRange) } : { xy: rgbToXy(kelvinToRgb(k)) });
    say(`is ${k} K`);
  };
  const colour = (xy: XY) => {
    if (multi) store.adjustLamp(light.id, { xy });
    else set({ xy });
    say(`is ${nearestBead(xy).name.toLowerCase()}`);
    if (picked.current) clearTimeout(picked.current.timer);
    picked.current = { xy, timer: setTimeout(keepPicked, 1500) };
  };
  const stripesEnd = (k: number) => { warm(k); setPage(null); };
  /** The colour or white of the moving light that runs; a drag on the wheel is paced like any other. */
  const tintEffect = (tint: { xy: XY } | { kelvin: number }) => {
    if (!running) return;
    for (const { light: l, shown: { effect } } of movers) {
      if (effect?.name !== running.name || !l.effectColour || !('xy' in tint ? l.supports.color : l.supports.ct)) continue;
      const own = 'xy' in tint ? tint : { mirek: kelvinToLampMirek(tint.kelvin, l.mirekRange) };
      store.adjustLight(l.id, { effect: { name: effect.name, ...(effect.speed === undefined ? {} : { speed: effect.speed }), ...own } }, `lamp:${light.id}`);
    }
    say('has a new moving colour');
  };
  const blink = (id = light.id) => {
    if (blinked) return;
    store.identify(id);
    setBlinked(true);
    blinkTimer.current = setTimeout(() => setBlinked(false), BLINK_REST_MS);
  };
  const toggle = () => {
    if (multi) store.toggleLamp(light.id);
    else store.toggleLight(light.id);
    say(`is ${on ? 'off' : 'on'}`);
  };

  const colours = () => (
    <>
      {recent.length > 0 && (
        <div className="recent-colours" role="group" aria-label="Colours used before">
          <p className="light-why">Used before</p>
          {recent.map((xy) => (
            <button type="button" key={`${xy.x},${xy.y}`} className="recent-colour" disabled={allGone} aria-label={`${nearestBead(xy).name}, used before`}
              aria-pressed={!!hue.xy && !hue.gradient && Math.hypot(hue.xy.x - xy.x, hue.xy.y - xy.y) < 0.02} onClick={() => colour(xy)}>
              <Opal on glow={glow({ xy, brightness: 45 })} />
            </button>
          ))}
        </div>
      )}
      <SceneColourRow offered={offered} value={hue.gradient ? null : hue.xy} disabled={allGone} onPick={colour} />
      <ColourBeads value={hue.gradient ? null : hue.xy} disabled={allGone} onPick={colour} onWhite={warm} />
    </>
  );

  const body = () => {
    if (page === 'bright' || page === 'warm') {
      return (
        <NumberPad
          kind={page} name={light.name} value={page === 'bright' ? Math.max(1, dim.brightness) : kelvin}
          light={{ xy: face.shown.xy, mirek: face.shown.mirek, brightness: face.shown.brightness }} range={page === 'warm' ? range : undefined}
          onStep={page === 'bright' ? bright : warm} onDone={page === 'bright' ? bright : warm} onBack={() => setPage(null)}
        />
      );
    }
    if (page === 'colour') return <><PageHead title="Colour" name={light.name} onBack={() => setPage(null)} />{colours()}</>;
    if (page === 'effects') {
      return (
        <Effects
          name={light.name} effects={effects} running={running} disabled={still} onBack={() => setPage(null)}
          colour={movers.some((v) => v.light.effectColour && v.light.supports.color)} warmth={movers.some((v) => v.light.effectColour && v.light.supports.ct)}
          dims={movers.some((v) => v.light.supports.dimming)} paced={movers.some((v) => v.light.effectColour)}
          onPick={(name, speed) => {
            // Every bulb that has it, each as far as it can.
            store.setLamps(Object.fromEntries(movers.filter((v) => name === 'no_effect' || v.light.effects!.includes(name)).map((v) => {
              // A new speed keeps the colour picked for the one running.
              const now = v.shown.effect?.name === name ? v.shown.effect : undefined;
              const tint = now?.xy ? { xy: now.xy } : now?.mirek !== undefined ? { mirek: now.mirek } : {};
              return [v.light.id, { on: true, effect: { name, ...tint, ...(speed === undefined || !v.light.effectColour ? {} : { speed }) } }];
            })));
            say(name === 'no_effect' ? 'is still' : `shows ${EFFECTS.find(([id]) => id === name)![1]}`);
          }}
          onColour={(xy) => tintEffect({ xy })}
          onWhite={(k) => tintEffect({ kelvin: k })}
        />
      );
    }
    if (page === 'stripes' && light.gradient) {
      return (
        <Stripes
          name={light.name} points={shown.gradient?.points} own={shown.xy} mode={shown.gradient?.mode ?? light.gradient.mode}
          modes={light.gradient.modes} maxPoints={light.gradient.maxPoints} disabled={gone} onBack={() => setPage(null)}
          onWhite={stripesEnd}
          onChange={(points, mode) => {
            const running = shown.effect && shown.effect.name !== 'no_effect';
            set({ gradient: { points, mode }, ...(running ? { effect: { name: 'no_effect' } } : {}) });
            say('has stripes');
          }}
        />
      );
    }
    if (page === 'more') return <LampSettings light={light} onBack={() => setPage(null)} onForgotten={onClose} />;
    if (page === 'help') return <UnreachableHelp name={light.name} onBack={() => setPage(null)} />;
    if (page === 'bulbs' && fixture) return <Bulbs fixtureId={fixture.id} light={light} blinking={blinked} onBlink={blink} onBack={() => setPage(null)} />;
    return main();
  };

  const main = () => (
    <>
      <div className="insp-head">
        <span className="insp-lamp">
          {ignited > 0 && <span key={ignited} className="orb-bloom" aria-hidden="true" style={own} onAnimationEnd={doneOnce} />}
          <Opal className="big" on={lit} glow={own} />
        </span>
        <div className="insp-title">
          <h2 className="insp-name">{light.name}</h2>
          <p className="insp-sub">{view.room?.name ?? 'No room'}</p>
          {multi && <p className="insp-together">{views.length} bulbs in this lamp. They change together.</p>}
        </div>
        <div className="insp-power">
          {/* What it does, once: the numbers stand at their sliders. The word stands by the switch. */}
          <p className="state-line" data-state={state} aria-live="polite">
            {waiting && <span className="spinner" aria-hidden="true" />}
            {waiting ? 'Waiting for the lamp' : allGone ? 'Not answering' : state === 'failed' ? 'Not confirmed' : on ? 'On' : 'Off'}
          </p>
          <button
            className="switch" role="switch" aria-checked={on} aria-label={light.name} data-waiting={waiting || undefined} style={own}
            onClick={toggle} disabled={allGone}
          />
        </div>
        <button className="btn icon insp-x" onClick={onClose} aria-label="Close" title="Close"><X size={20} aria-hidden="true" /></button>
      </div>

      {state === 'failed' && (
        <p className="notice warn" role="status">
          <AlertTriangle size={18} />
          <span>{REASONS[reason] ?? 'Something went wrong with this lamp.'}</span>
        </p>
      )}
      <HeldNote lightId={light.id} />
      <WrongRoomNote wrong={wrong} />
      {allGone && state !== 'failed' && <p className="notice warn" role="status"><AlertTriangle size={18} /><span>{lampTruth(false, false)}</span></p>}
      {allGone && <button type="button" className="btn" onClick={() => setPage('help')}><HelpCircle size={18} aria-hidden="true" /> What can I do?</button>}

      {has.dimming && (
        <BrightBlock
          value={dim.brightness} off={!on} light={{ xy: dim.xy, mirek: dim.mirek }} disabled={allGone}
          onKey={bright} onSlide={bright} onType={() => setPage('bright')}
        />
      )}
      {/* A phone's sheet over Home is low: the colours are under its edge, so a key says they are there. */}
      {has.color && (
        <button type="button" className="btn insp-colour" disabled={allGone} onClick={() => setPage('colour')}>
          <span className="insp-colour-dot" aria-hidden="true" /> Colour
        </button>
      )}
      {has.ct && (
        <WarmBlock
          kelvin={kelvin} range={range} colour={coloured} disabled={allGone}
          why={(multi ? null : warmNote([light], true)) ?? (has.color ? null : 'This lamp only does white.')}
          onKey={warm} onSlide={warm} onType={() => setPage('warm')}
        />
      )}
      {!has.dimming && !has.ct && !has.color && <p className="light-why">This lamp only switches on and off.</p>}
      {fixture && (
        <button type="button" className="btn insp-bulbs" onClick={() => setPage('bulbs')}>
          <Lightbulb size={18} aria-hidden="true" /> Bulbs in this lamp
        </button>
      )}

      {has.color && (
        <div className="light-set">
          <h3 className="light-set-title">Colour</h3>
          {colours()}
        </div>
      )}

      {/* While you arrange, the lamp you drag has to stand clear of a phone's sheet: these keys wait (styles/lamp-panel.css). */}
      <div className="insp-place">
        {fixture && <span className="insp-height">{placeWord(Math.round(fixture.position[1] * 100))}</span>}
        <button type="button" className="btn" disabled={gone} onClick={() => blink()} aria-describedby={blinked ? 'blink-said' : undefined}>
          <Eye size={18} aria-hidden="true" /> Blink it
        </button>
        {effects.length > 0 && <button type="button" className="btn" disabled={still} onClick={() => setPage('effects')}><Sparkles size={18} aria-hidden="true" /> Moving light</button>}
        {light.gradient && <button type="button" className="btn" disabled={gone} onClick={() => setPage('stripes')}><Columns3 size={18} aria-hidden="true" /> Stripes</button>}
        <button type="button" className="btn" onClick={() => setPage('more')}><Ellipsis size={18} aria-hidden="true" /> More</button>
        {fixture && (
          <button className="btn insp-move" onClick={() => { store.setPlanSelection({ type: 'fixture', id: fixture.id }); store.select(null); navigate('/plan'); }}>
            <MapPin size={18} aria-hidden="true" /> Change where it is
          </button>
        )}
        <button className="btn insp-more" aria-expanded={details} onClick={() => setDetails(!details)}>
          Details <ChevronDown size={16} strokeWidth={2.2} aria-hidden="true" />
        </button>
        {blinked && <p className="light-why lamp-blinked" id="blink-said" role="status">Watch the lamp: it goes bright once.</p>}
      </div>
      {details && (
        <dl className="insp-details" ref={facts}>
          {has.ct && !coloured && <div><dt>Exact warmth</dt><dd className="num">{kelvin} K</dd></div>}
          {fixture && <div><dt>How high it is</dt><dd className="num">{Math.round(fixture.position[1] * 100)} cm</dd></div>}
          {(demo || light.reachable) && <div><dt>{demo ? 'Is it real?' : 'Did it work?'}</dt><dd>{lampTruth(demo, light.reachable)}</dd></div>}
        </dl>
      )}

      {editMode && <div className="insp-foot"><span className="insp-hint"><Move size={16} aria-hidden="true" /> Drag the dot to move</span></div>}
    </>
  );

  return (
    <section ref={panel} className="inspector lamp-panel plate near" aria-label={`${light.name} controls`} role="dialog" data-arrange={editMode || undefined} data-page={page ?? undefined}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      <span className="sheet-handle" aria-hidden="true" />
      {body()}
    </section>
  );
}

export { Candle };

/** Where the lamp's state comes from, in plain words (PRODUCT.md "Never pretend"). */
export function lampTruth(demo: boolean, reachable: boolean): string {
  if (demo) return 'Pretend lamp (demo)';
  return reachable ? 'The lamp says it’s done' : 'Lumen can’t reach this lamp. Is it switched on at the wall?';
}
