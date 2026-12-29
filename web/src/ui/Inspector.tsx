/**
 * One lamp's panel (docs/LOOK.md "The lamp panel"): its glass in its own light and a switch; how bright, how warm and
 * which colour; blink, moving light, stripes and more. Its other pages take the panel's place, with Back. On a computer
 * it stands at the right and the home makes room; on a phone it comes up from below.
 */
import { AlertTriangle, ChevronDown, Columns3, Ellipsis, Eye, HelpCircle, MapPin, Move, Sparkles, X } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { LightTarget, XY } from '../../../shared/contract';
import { kelvinRange, kelvinToLampMirek, kelvinToRgb, mirekToShownKelvin, rgbToXy } from '../lib/color';
import { rememberColour, recentColours } from '../lib/recent-colours';
import { REASONS, navigate, useApp, useAppStore, useEscape, viewLight } from './context';
import { Effects, EFFECTS } from './lamp/Effects';
import { Stripes } from './lamp/Gradient';
import { HeldNote } from './lamp/HeldNote';
import { LampSettings } from './lamp/LampSettings';
import { SceneColourRow, useSceneColours } from './lamp/SceneColours';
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

type Page = 'bright' | 'warm' | 'colour' | 'effects' | 'stripes' | 'more' | 'help' | null;

/** How long "Blink it" waits before it can blink again: one blink at a time, never a flashing lamp. */
export const BLINK_REST_MS = 3000;

export function Inspector({ lightId, onClose }: { lightId: string; onClose: () => void }) {
  const store = useAppStore();
  const view = useApp((s) => viewLight(s, lightId));
  const editMode = useApp((s) => s.editMode);
  const demo = useApp((s) => s.mode === 'demo');
  const glow = useGlow();
  // The lamp on the plan that shows this light: its place and height can be changed from here.
  const fixture = useApp((s) => s.layout.fixtures.find((f) => f.hueLightId === lightId));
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

  const lit = !!view && view.shown.on && view.light.reachable;
  const ignited = useIgnite(lit);
  if (!view) return null;
  const { light, shown } = view;
  const gone = !light.reachable;
  const range = kelvinRange(light.mirekRange);
  const coloured = !!shown.xy || !!shown.gradient;
  const kelvin = shown.mirek ? mirekToShownKelvin(shown.mirek) : 2700;
  const own = glow({ ...shown, brightness: Math.max(1, shown.brightness) });
  const waiting = view.state === 'pending';
  const effects = light.effects?.filter((e) => EFFECTS.some(([id]) => id === e)) ?? [];

  const say = (what: string) => noteUndo(`${light.name} ${what}.`);
  const set = (patch: Partial<LightTarget>) => store.adjustLight(light.id, patch);
  const bright = (brightness: number) => { set({ brightness }); say(`is ${brightness} % bright`); };
  const warm = (k: number) => {
    // A lamp with no whites of its own takes the colour of that white.
    set(light.supports.ct ? { mirek: kelvinToLampMirek(k, light.mirekRange) } : { xy: rgbToXy(kelvinToRgb(k)) });
    say(`is ${k} K`);
  };
  const colour = (xy: XY) => {
    set({ xy });
    say(`is ${nearestBead(xy).name.toLowerCase()}`);
    if (picked.current) clearTimeout(picked.current.timer);
    picked.current = { xy, timer: setTimeout(keepPicked, 1500) };
  };
  const stripesEnd = (k: number) => { warm(k); setPage(null); };
  /** The colour or white of the moving light that runs; a drag on the wheel is paced like any other. */
  const tintEffect = (tint: { xy: XY } | { mirek: number }) => {
    if (!shown.effect) return;
    set({ effect: { name: shown.effect.name, ...(shown.effect.speed === undefined ? {} : { speed: shown.effect.speed }), ...tint } });
    say('has a new moving colour');
  };
  const blink = () => {
    if (blinked) return;
    store.identify(light.id);
    setBlinked(true);
    blinkTimer.current = setTimeout(() => setBlinked(false), BLINK_REST_MS);
  };
  const toggle = () => { store.toggleLight(light.id); say(`is ${shown.on ? 'off' : 'on'}`); };

  const colours = () => (
    <>
      {recent.length > 0 && (
        <div className="recent-colours" role="group" aria-label="Colours used before">
          <p className="light-why">Used before</p>
          {recent.map((xy) => (
            <button type="button" key={`${xy.x},${xy.y}`} className="recent-colour" disabled={gone} aria-label={`${nearestBead(xy).name}, used before`}
              aria-pressed={!!shown.xy && !shown.gradient && Math.hypot(shown.xy.x - xy.x, shown.xy.y - xy.y) < 0.02} onClick={() => colour(xy)}>
              <Opal on glow={glow({ xy, brightness: 45 })} />
            </button>
          ))}
        </div>
      )}
      <SceneColourRow offered={offered} value={shown.gradient ? null : shown.xy} disabled={gone} onPick={colour} />
      <ColourBeads value={shown.gradient ? null : shown.xy} disabled={gone} onPick={colour} onWhite={warm} />
    </>
  );

  const body = () => {
    if (page === 'bright' || page === 'warm') {
      return (
        <NumberPad
          kind={page} name={light.name} value={page === 'bright' ? Math.max(1, shown.brightness) : kelvin}
          light={{ xy: shown.xy, mirek: shown.mirek, brightness: shown.brightness }} range={page === 'warm' ? range : undefined}
          onStep={page === 'bright' ? bright : warm} onDone={page === 'bright' ? bright : warm} onBack={() => setPage(null)}
        />
      );
    }
    if (page === 'colour') return <><PageHead title="Colour" name={light.name} onBack={() => setPage(null)} />{colours()}</>;
    if (page === 'effects') {
      return (
        <Effects
          name={light.name} effects={effects} running={shown.effect} disabled={gone} onBack={() => setPage(null)}
          colour={light.effectColour && light.supports.color} warmth={light.effectColour && light.supports.ct} dims={light.supports.dimming} paced={light.effectColour}
          onPick={(name, speed) => {
            // A new speed keeps the colour picked for the one running.
            const now = shown.effect?.name === name ? shown.effect : undefined;
            const tint = now?.xy ? { xy: now.xy } : now?.mirek !== undefined ? { mirek: now.mirek } : {};
            store.setLamps({ [light.id]: { on: true, effect: { name, ...tint, ...(speed === undefined ? {} : { speed }) } } });
            say(name === 'no_effect' ? 'is still' : `shows ${EFFECTS.find(([id]) => id === name)![1]}`);
          }}
          onColour={(xy) => tintEffect({ xy })}
          onWhite={(k) => tintEffect({ mirek: kelvinToLampMirek(k, light.mirekRange) })}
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
        </div>
        <div className="insp-power">
          {/* What it does, once: the numbers stand at their sliders. The word stands by the switch. */}
          <p className="state-line" data-state={view.state} aria-live="polite">
            {waiting && <span className="spinner" aria-hidden="true" />}
            {waiting ? 'Waiting for the lamp' : gone ? 'Not answering' : view.state === 'failed' ? 'Not confirmed' : shown.on ? 'On' : 'Off'}
          </p>
          <button
            className="switch" role="switch" aria-checked={shown.on} aria-label={light.name} data-waiting={waiting || undefined} style={own}
            onClick={toggle} disabled={gone}
          />
        </div>
        <button className="btn icon insp-x" onClick={onClose} aria-label="Close" title="Close"><X size={20} aria-hidden="true" /></button>
      </div>

      {view.state === 'failed' && (
        <p className="notice warn" role="status">
          <AlertTriangle size={18} />
          <span>{REASONS[view.reason ?? ''] ?? 'Something went wrong with this lamp.'}</span>
        </p>
      )}
      <HeldNote lightId={light.id} />
      {gone && view.state !== 'failed' && <p className="notice warn" role="status"><AlertTriangle size={18} /><span>{lampTruth(false, false)}</span></p>}
      {gone && <button type="button" className="btn" onClick={() => setPage('help')}><HelpCircle size={18} aria-hidden="true" /> What can I do?</button>}

      {light.supports.dimming && (
        <BrightBlock
          value={shown.brightness} off={!shown.on} light={{ xy: shown.xy, mirek: shown.mirek }} disabled={gone}
          onKey={bright} onSlide={bright} onType={() => setPage('bright')}
        />
      )}
      {/* A phone's sheet over Home is low: the colours are under its edge, so a key says they are there. */}
      {light.supports.color && (
        <button type="button" className="btn insp-colour" disabled={gone} onClick={() => setPage('colour')}>
          <span className="insp-colour-dot" aria-hidden="true" /> Colour
        </button>
      )}
      {light.supports.ct && (
        <WarmBlock
          kelvin={kelvin} range={range} colour={coloured} disabled={gone}
          why={warmNote([light], true) ?? (light.supports.color ? null : 'This lamp only does white.')}
          onKey={warm} onSlide={warm} onType={() => setPage('warm')}
        />
      )}
      {!light.supports.dimming && !light.supports.ct && !light.supports.color && <p className="light-why">This lamp only switches on and off.</p>}

      {light.supports.color && (
        <div className="light-set">
          <h3 className="light-set-title">Colour</h3>
          {colours()}
        </div>
      )}

      {/* While you arrange, the lamp you drag has to stand clear of a phone's sheet: these keys wait (styles/lamp-panel.css). */}
      <div className="insp-place">
        {fixture && <span className="insp-height">{placeWord(Math.round(fixture.position[1] * 100))}</span>}
        <button type="button" className="btn" disabled={gone} onClick={blink} aria-describedby={blinked ? 'blink-said' : undefined}>
          <Eye size={18} aria-hidden="true" /> Blink it
        </button>
        {effects.length > 0 && <button type="button" className="btn" disabled={gone} onClick={() => setPage('effects')}><Sparkles size={18} aria-hidden="true" /> Moving light</button>}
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
          {light.supports.ct && !coloured && <div><dt>Exact warmth</dt><dd className="num">{kelvin} K</dd></div>}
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
