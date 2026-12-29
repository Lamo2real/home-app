/**
 * Walking inside a room (docs/WALK.md): the dot in the middle and the name of the lamp you would switch, with the key or
 * the button that does it; the hint (and on a computer the note when the mouse is free); the one key, More, with whose
 * eyes you see through, how to walk and the walk's settings; the small map, your steps and a game controller; and the phone's
 * stick. And the card a tapped window opens (docs/WINDOW-VIEWS.md "Where to find it").
 * The engine does the walking; this only shows and forwards. Outside, on the street, there is no lamp, map or wall
 * (docs/WALK.md "Outside").
 */
import { BrickWall, Eye, Footprints, Ellipsis, HelpCircle, Lightbulb, LightbulbOff, Map as MapIcon, Mountain, PersonStanding, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import type { House, WalkMouse } from '../engine';
import { playStep, setStepsOn, useStepsOn } from '../lib/footsteps';
import { useSoundSettings } from '../lib/sound';
import { readItem, writeItem } from '../lib/storage';
import { wordsBeside, type Box, type Side } from '../lib/walk-aim';
import { readWalkMap, rememberWalkMap } from '../lib/walk-map';
import { rememberWalkWalls } from '../lib/walk-walls';
import { pointerLook } from '../lib/pointer';
import { useWindowViews, viewsLine, windowViewsUrl } from '../lib/window-views';
import { scenesByPad, useWalkPad } from './walk-pad';
import { WalkMap } from './WalkMap';
import '../styles/walk-play.css';
import { navigate, useApp } from './context';
import { COARSE_QUERY, useMediaQuery } from './media';

/** A finger or a pen, not a mouse: the stick shows and the words say "drag". */
export const useCoarsePointer = () => useMediaQuery(COARSE_QUERY);

/** A phone held upright: one row on top, one at the bottom, and all that is not needed at every step behind "More". */
export const useTallPhone = () => useMediaQuery('(max-width: 479px)');

/** The stick has been pushed on this device: it needs no words any more. */
const STICK_KEY = 'lumen.walkStick';

/**
 * The arrow the computer shows, drawn (docs/SOUNDS-AND-CURSOR.md): a browser that locks the mouse to the view hides its own.
 * Black with a white edge on a Mac, white with a black edge elsewhere. Its tip is on the spot a click acts on.
 */
function Arrow() {
  const [fill, edge] = pointerLook(navigator.userAgent);
  return (
    <svg width="15" height="22" viewBox="0 0 15 22" aria-hidden="true">
      <path d="M1.5 1.5v15.6l3.6-3.4 2.3 5.4 2.7-1.1-2.3-5.3h4.9z" fill={fill} stroke={edge} strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}

/** How long the hint stays after walking in, ms. */
const HINT_MS = 6000;

export function WalkHud({ house, aim, coarse, stick, sheet, bigMap = false, onBigMap, room = 'your home', outside = false }: {
  /** The large map is open, from the small one in a phone's top row. */
  bigMap?: boolean;
  onBigMap?: () => void;
  /** The place in the top row for the small map. */
  house: House | null;
  /** The room you are in, by name. */
  room?: string;
  /** You walk on the street: no lamp, no small map, no walls to open (docs/WALK.md "Outside"). */
  outside?: boolean;
  /** The lamp under the dot: its name, whether it is (or is being turned) on, and whether Hue can reach it; null when none. */
  aim: { name: string; on: boolean; reachable: boolean; pending: boolean } | null;
  coarse: boolean;
  /** The phone's stick and the camera button show (not while a wall's sheet covers their place). */
  stick: boolean;
  /** A wall's sheet or a window's card is open: it has the mouse, so no note asks for a click on the view. */
  sheet: boolean;
}) {
  // 0: gone; else which showing it is, so asking again while it is still up gives it its whole time again.
  const [hint, setHint] = useState(1);
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(0), HINT_MS);
    return () => clearTimeout(t);
  }, [hint]);

  // The mouse on a computer: locked to the view (every move turns it), or free, or a browser that never locks it.
  const [mouse, setMouse] = useState<WalkMouse | null>(() => house?.walkMouse ?? null);
  useEffect(() => {
    if (!house) return;
    setMouse(house.walkMouse);
    const off = house.on('walkmouse', setMouse);
    return () => { off(); };
  }, [house]);
  const locks = !coarse && !!mouse?.supported;

  // Whose eyes: a camera behind you, or your own. Changed here or with the V key; `said` is read out once it changed.
  const [camera, setCamera] = useState(() => house?.walkCamera ?? 'third');
  const [said, setSaid] = useState('');
  useEffect(() => {
    if (!house) return;
    setCamera(house.walkCamera);
    const off = house.on('walkcamera', (e) => {
      setCamera(e.camera);
      setSaid(e.camera === 'third' ? 'You see yourself from behind.' : 'You see through your own eyes.');
    });
    return () => { off(); };
  }, [house]);
  const third = camera === 'third';
  const vKey = third ? 'V to see through your own eyes.' : 'V to see yourself from behind.';

  // The lamp may be one beside you, not under the dot: then the dot stays empty.
  const [near, setNear] = useState(false);
  useEffect(() => {
    const off = house?.on('aim', (e) => setNear(!!e.near));
    return () => { off?.(); };
  }, [house]);
  useEffect(() => {
    const off = house?.on('step', (e) => playStep(e.floor, e.run, e.left));
    return () => { off?.(); };
  }, [house]);

  // The small map, and what else belongs to walking.
  const [map, setMap] = useState(() => readWalkMap(coarse)), [settings, setSettings] = useState(false);
  const showMap = (on: boolean) => { setMap(on); rememberWalkMap(on); setSaid(on ? 'The map shows.' : 'The map is hidden.'); };
  const press = useRef(showMap);
  press.current = showMap;
  const mapShown = useRef(map);
  mapShown.current = map;
  const onStreet = useRef(outside);
  onStreet.current = outside;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as Element | null;
      if (onStreet.current || e.code !== 'KeyM' || e.repeat || e.metaKey || e.ctrlKey || e.altKey || t?.closest?.('input, textarea, select, [contenteditable], [role=listbox], [role=menu]')) return;
      press.current(!mapShown.current);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const narrow = useMediaQuery('(max-width: 1040px)'); // the hint takes the map's place while it shows
  const pad = useWalkPad(house, (p) => {
    if (outside && (p === 'use' || p === 'measure' || p === 'map')) return;
    if (p === 'use') { if (!scenesByPad('use')) house?.walkUse(); }
    else if (p === 'before' || p === 'after') scenesByPad(p);
    else if (p === 'measure') house?.walkMeasure();
    else if (p === 'eyes') house?.setWalkCamera(third ? 'first' : 'third');
    else if (p === 'level') house?.walkLevel();
    else if (p === 'map') showMap(!map);
    else if (!scenesByPad('off')) house?.leaveWalk();
  });

  const words = outside
    ? coarse
      ? 'Drag to look around. Use the stick to walk.'
      : locks
        ? `Move the mouse to look around. W A S D to walk, Shift to run. ${vKey} Esc frees the mouse; Esc again to leave.`
        : `Move the mouse to look. Keep it near an edge to turn round. W A S D to walk, Shift to run. ${vKey} Esc to leave.`
    : coarse
    ? 'Drag to look around. Use the stick to walk. Tap a lamp to turn it on or off. Tap a wall to measure it.'
    : locks
      ? `Move the mouse to look around. W A S D to walk. Click a lamp under the arrow, or press E, to turn it on or off. Click a wall to measure it. ${vKey} Esc frees the mouse; Esc again to leave.`
      : `Move the mouse to look. Keep it near an edge to turn round. W A S D to walk. Click a lamp, or press E, to turn it on or off. Click a wall to measure it. ${vKey} Esc to leave.`;
  // Freed mid-walk (Esc, another window): a click on the view locks it again.
  const freed = locks && !mouse!.locked && !mouse!.asking && !sheet;
  // The note takes the hint's place at once (More still shows the hint).
  useEffect(() => { if (freed) setHint(0); }, [freed]);

  // The mouse locked to the view: the arrow stands in the middle, and a press shows on the lamp's name.
  const arrow = locks && mouse!.locked;
  const [pressed, setPressed] = useState(false);
  useEffect(() => {
    if (!arrow) return;
    const down = (e: PointerEvent) => { if (e.button === 0) setPressed(true); }, up = () => setPressed(false);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      setPressed(false);
    };
  }, [arrow]);

  const eyes = () => house?.setWalkCamera(third ? 'first' : 'third');
  const eyesName = third ? 'See through my eyes' : 'See me from behind', EyesIcon = third ? Eye : PersonStanding;
  const named = useWordsBeside(house, aim?.name ?? null);

  /** The settings card is open: on a phone it lies over the lamp's name, which would shine through its words. */
  const card = settings && stick && !sheet;

  return (
    <>
      {/* Freed by Esc, the computer's own arrow is back: nothing else that looks like a pointer then. */}
      {!freed && !outside && <div className="walk-dot" data-aim={!!aim && !near} data-arrow={arrow || undefined} aria-hidden="true">{arrow && <Arrow />}</div>}
      {/* Always there, so a screen reader hears each lamp as it comes under the dot. */}
      <div className="walk-aim-live" role="status" aria-live="polite">
        {!outside && aim && !card && (
          <p ref={named} className="walk-aim glass" data-pressed={pressed || undefined}>
            <span className="walk-aim-name">{aim.name}</span>
            <span className="walk-aim-state">
              {!aim.reachable ? 'Can’t reach this lamp' : aim.pending ? (aim.on ? 'Turning on…' : 'Turning off…') : aim.on ? 'On' : 'Off'}
              {aim.reachable && !aim.pending && <> · {coarse && !pad ? 'tap' : <><kbd className="walk-key">{pad ? 'A' : 'E'}</kbd>{near || pad ? '' : ' or click'}</>} to turn {aim.on ? 'off' : 'on'}</>}
            </span>
          </p>
        )}
      </div>
      {hint ? (
        <p className="walk-hint glass" role="status">{words}</p>
      ) : (
        <>
          {freed && <p className="walk-hint glass walk-free" role="status">Click the view to look around.</p>}
        </>
      )}
      {stick && (
        <button className="chip glass labelled walk-set" onClick={() => setSettings((v) => !v)} aria-expanded={settings} aria-label="More: walk settings" title="More: whose eyes, how to walk, walk settings">
          <Ellipsis size={20} strokeWidth={2} aria-hidden="true" /><span className="chip-text">More</span>
        </button>
      )}
      {!outside && (bigMap ? <WalkMap key="big" house={house} here={room} onClose={onBigMap} /> : map && !((coarse || narrow) && hint) && <WalkMap house={house} here={room} />)}
      {!outside && coarse && stick && aim?.reachable && (
        // A lamp beside you is hard to hit with a finger: this one is by the right thumb.
        <button className="chip glass walk-hand" onClick={() => house?.walkUse()} aria-label={`Turn ${aim.on ? 'off' : 'on'} ${aim.name}`} data-on={aim.on}>
          {aim.on ? <LightbulbOff size={24} strokeWidth={1.7} aria-hidden="true" /> : <Lightbulb size={24} strokeWidth={1.7} aria-hidden="true" />}
          <span className="chip-text">{aim.on ? 'Turn off' : 'Turn on'}</span>
        </button>
      )}
      {card && <WalkSettings house={house} onEyes={eyes} map={map} onMap={showMap} coarse={coarse} pad={pad} outside={outside} onClose={() => setSettings(false)}>
          <button type="button" className="walk-row" aria-label={eyesName} title={`${eyesName}${coarse ? '' : ' (V)'}`} onClick={() => { setSettings(false); eyes(); }}>
            <EyesIcon size={20} strokeWidth={1.8} aria-hidden="true" />
            <span className="walk-row-text"><span className="walk-row-name">{third ? 'My eyes' : 'From behind'}{!coarse && <kbd className="walk-key">V</kbd>}</span><span className="walk-row-state">{!third ? 'See yourself walk.' : outside ? 'See the street as you would see it.' : 'See the room as you would see it.'}</span></span>
          </button>
          <button type="button" className="walk-row" aria-label="How to walk around" onClick={() => { setSettings(false); setHint((n) => n + 1); }}>
            <HelpCircle size={20} strokeWidth={1.8} aria-hidden="true" />
            <span className="walk-row-text"><span className="walk-row-name">How to walk</span><span className="walk-row-state">{outside ? 'Look round and walk.' : 'Look round, walk and tap.'}</span></span>
          </button>
      </WalkSettings>}
      <p className="sr-only" role="status">{said}</p>
      {coarse && stick && <Stick house={house} />}
    </>
  );
}

/**
 * The lamp's name stands beside the lamp, not on it nor on you: placed again each time the picture moves (docs/WALK.md
 * "Lamps"). Where the engine can't say where the lamp is, and on a phone on its side, it stays where the styles put it.
 */
function useWordsBeside(house: House | null, name: string | null) {
  const card = useRef<HTMLParagraphElement>(null), side = useRef<Side | null>(null), fixed = useMediaQuery('(pointer: coarse) and (max-height: 500px)');
  const place = useRef(() => {});
  place.current = () => {
    const el = card.current, stage = el?.closest('.stage'), { lamp = null, you = null } = (!fixed && house?.walkBoxes) || {};
    if (!el) return;
    if (!stage || !lamp) { delete el.dataset.beside; el.style.translate = ''; return; }
    const r = stage.getBoundingClientRect(), pad = 12;
    const box = (e: Element): Box => { const b = e.getBoundingClientRect(); return { x0: b.left - r.left - 8, y0: b.top - r.top - 8, x1: b.right - r.left + 8, y1: b.bottom - r.top + 8 }; };
    const taken = [...stage.querySelectorAll('.topbar > :not(.spacer), .walk-map, .walk-hint, .walk-set, .walk-stick, .walk-stick-say, .walk-hand, .scenebar, .walk-scenes, .scenebar-wrap > .scene-for, .scenebar-wrap > .scope-note')].map(box);
    taken.push({ x0: r.width / 2 - 14, y0: r.height / 2 - 14, x1: r.width / 2 + 14, y1: r.height / 2 + 14 }); // the dot
    // The top row of keys is no place for it, however full the screen: in a low window it lay on the time of day.
    // (Not `.walk-set`: on a phone held upright More stands at the foot, and the words went under the screen.)
    const top = Math.max(pad, ...[...stage.querySelectorAll('.topbar > :not(.spacer)')].map((e) => box(e).y1));
    const at = wordsBeside([el.offsetWidth, el.offsetHeight], lamp, you, { x0: pad, y0: top, x1: r.width - pad, y1: r.height - pad }, taken, side.current);
    side.current = at.side;
    el.dataset.beside = at.side;
    el.style.translate = `${Math.round(at.x)}px ${Math.round(at.y)}px`;
  };
  useLayoutEffect(() => { side.current = null; }, [name]);
  useLayoutEffect(() => place.current());
  useEffect(() => {
    const off = house?.on('anchors', () => place.current());
    return () => { off?.(); };
  }, [house]);
  // The controls move while the picture stands still: the line about scenes comes, and the stick goes up over it (--note-h
  // on the stage, set after this has placed the words).
  useEffect(() => {
    const stage = card.current?.closest('.stage');
    if (!stage || typeof MutationObserver !== 'function') return;
    const moved = new MutationObserver(() => place.current());
    moved.observe(stage, { attributeFilter: ['style'] });
    return () => moved.disconnect();
  });
  return card;
}

/** One thing on or off: all of the row can be pressed. */
function Row({ icon, name, state, on, disabled, onToggle }: { icon: ReactNode; name: ReactNode; state: string; on: boolean; disabled?: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="walk-row" role="switch" aria-checked={on} disabled={disabled} onClick={onToggle}>
      {icon}
      <span className="walk-row-text"><span className="walk-row-name">{name}</span><span className="walk-row-state">{state}</span></span>
      <span className="switch small" aria-hidden="true" aria-checked={on} />
    </button>
  );
}

/** What belongs to walking alone, kept on this device. */
function WalkSettings({ house, onEyes, map, onMap, coarse, pad, outside, onClose, children }: { outside: boolean; children?: ReactNode; house: House | null; onEyes: () => void; map: boolean; onMap: (on: boolean) => void; coarse: boolean; pad: boolean; onClose: () => void }) {
  const steps = useStepsOn(), { on: sounds, volume } = useSoundSettings(), silent = !sounds || !volume;
  const [walls, setWalls] = useState(() => house?.walkWalls ?? 'open'), open = walls === 'open';
  const first = useRef<HTMLButtonElement>(null), card = useRef<HTMLElement>(null);
  useEffect(() => { first.current?.focus({ preventScroll: true }); }, []);
  // Escape and a press anywhere else shut the card. Heard on the window: Safari gives a pressed switch no keyboard, so the
  // Escape after it came from the page, and ended the walk instead.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const own = (e.target as Element).closest?.('[role="dialog"], [role="listbox"], [role="alertdialog"]');
      if (e.key !== 'Escape' || (own && own !== card.current)) return; // a list or a card with its own Escape
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element;
      if (card.current?.contains(t) || t.closest?.('.walk-set')) return; // More shuts it itself
      // A finger on the view only shuts the card: no lamp switches and no wall opens under it. A mouse click goes on, and locks the mouse.
      if (t.tagName === 'CANVAS' && e.pointerType !== 'mouse') e.stopPropagation();
      close.current();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, []);
  return (
    <section ref={card} className="walk-settings glass" role="dialog" aria-label="Walk settings" onKeyDown={(e) => {
      // The engine leaves a card's keys alone, and V is written on it.
      if (e.code === 'KeyV' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) onEyes();
    }}>
      <div className="walk-window-head">
        <h2 className="walk-window-title">Walking</h2>
        <button ref={first} className="btn ghost rp-close" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button>
      </div>
      {children}
      {!outside && <>
      <Row icon={<MapIcon size={20} strokeWidth={1.8} aria-hidden="true" />} name={<>Small map{!coarse && <kbd className="walk-key">M</kbd>}</>} state="Where you are, and what is lit." on={map} onToggle={() => onMap(!map)} />
      <Row icon={<BrickWall size={20} strokeWidth={1.8} aria-hidden="true" />} name="Walls open for you" state="You see yourself in small rooms too." on={open}
        onToggle={() => { const w = open ? 'solid' : 'open'; setWalls(w); house?.setWalkWalls(w); rememberWalkWalls(w); }} />
      </>}
      <Row icon={<Footprints size={20} strokeWidth={1.8} aria-hidden="true" />} name="Footsteps" state={silent ? 'All sounds are off in Settings.' : 'You hear each step.'} on={steps && !silent} disabled={silent} onToggle={() => setStepsOn(!steps)} />
      {pad && <p className="walk-pad-help">Your controller: left stick walks, right stick looks. Press the left stick to run. {!outside && <><kbd className="walk-key">A</kbd> lamp, <kbd className="walk-key">X</kbd> measure a wall, </>}<kbd className="walk-key">Y</kbd> change eyes, {!outside && <><kbd className="walk-key">LB</kbd> <kbd className="walk-key">RB</kbd> scenes, </>}<kbd className="walk-key">Menu</kbd> leave.</p>}
    </section>
  );
}

/** Dead centre of the stick: small wobbles of the thumb don't walk. */
const DEAD = 0.12;
/** Pushed this far (of the ring), you hurry. */
const RUN_AT = 0.92;

/** The phone's walking stick: push the knob the way you want to go. */
function Stick({ house }: { house: House | null }) {
  const base = useRef<HTMLDivElement>(null);
  const [knob, setKnob] = useState<[number, number]>([0, 0]);
  const active = useRef<number | null>(null);
  const [known, setKnown] = useState(() => readItem(STICK_KEY) === 'used');

  const send = (x: number, y: number) => {
    const m = Math.hypot(x, y);
    const k = m < DEAD ? 0 : Math.min(1, (m - DEAD) / (1 - DEAD)) / (m || 1);
    if (k && !known) { setKnown(true); writeItem(STICK_KEY, 'used'); }
    house?.walkInput({ forward: -y * k, right: x * k, run: m >= RUN_AT });
  };
  const at = (e: RPointerEvent) => {
    const r = base.current!.getBoundingClientRect();
    const radius = r.width / 2;
    let x = (e.clientX - (r.left + radius)) / radius, y = (e.clientY - (r.top + radius)) / radius;
    const m = Math.hypot(x, y);
    if (m > 1) { x /= m; y /= m; }
    setKnob([x, y]);
    send(x, y);
  };
  const end = () => {
    active.current = null;
    setKnob([0, 0]);
    house?.walkInput({ forward: 0, right: 0 });
  };
  useEffect(() => () => { house?.walkInput({ forward: 0, right: 0 }); }, [house]);

  return (
    <div
      ref={base} className="walk-stick glass" aria-hidden="true" data-held={knob[0] !== 0 || knob[1] !== 0}
      onPointerDown={(e) => {
        active.current = e.pointerId;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
        at(e);
      }}
      onPointerMove={(e) => { if (active.current === e.pointerId) at(e); }}
      onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
    >
      <svg className="walk-stick-ways" viewBox="-60 -60 120 120" aria-hidden="true">{[0, 90, 180, 270].map((a) => <path key={a} d="M-6 -42L0 -49L6 -42" transform={`rotate(${a})`} />)}</svg>
      {!known && <span className="walk-stick-say plate">Push to walk</span>}
      <span className="walk-knob" style={{ transform: `translate(${(knob[0] * 34).toFixed(1)}px, ${(knob[1] * 34).toFixed(1)}px)` }} />
    </div>
  );
}

/** A window tapped while walking: how many photos of its view there are, and the way to take them. */
export function WalkWindowCard({ id, onClose }: { id: string; onClose: () => void }) {
  const views = useWindowViews(id);
  const demo = useApp((s) => s.mode === 'demo'); // it keeps no photos: the page for them is a dead end, and going there ends the walk
  const close = useRef(onClose);
  close.current = onClose;
  // Escape closes the card alone. The walk hears keys on the window too, and would end with it, so the card hears them first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const own = (e.target as Element).closest?.('[role="dialog"], [role="listbox"], [role="alertdialog"]');
      if (e.key !== 'Escape' || (own && !own.classList.contains('walk-window'))) return; // a list or a card with its own Escape
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  return (
    <section className="walk-window glass" role="dialog" aria-label="This window">
      <div className="walk-window-head">
        <h2 className="walk-window-title">This window</h2>
        <button className="btn ghost rp-close" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button>
      </div>
      <p className="walk-window-line">{demo ? 'Photos of the view need you to sign in. Here in the demo you can walk on and look around.' : viewsLine(views)}</p>
      {!demo && (
        <button className="btn primary large" onClick={() => navigate(windowViewsUrl(id))}>
          <Mountain size={18} aria-hidden="true" /> {views.length ? 'See the photos of the view' : 'Take photos of the view'}
        </button>
      )}
    </section>
  );
}
