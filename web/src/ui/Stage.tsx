/**
 * Home: the 3D home and the few quiet parts round it (docs/LOOK.md "Home"): keys at the top, opal lamps on the lamps,
 * room names on small plates, the shelf of scenes. The engine draws the home; this file places the parts on it.
 */
import { clashes } from '../lib/clash';
import { useWhy } from './useWhy';
import { Building2, Check, ChevronLeft, ChevronRight, ChevronUp, DoorOpen, Flame, Footprints, Hand, House as HouseIcon, Lamp as LampIcon, Lightbulb, LogOut, Play, Power, X } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as RPointerEvent, type RefObject } from 'react';
import type { Fixture } from '../../../shared/contract';
import type { Anchor, House, Quality, View } from '../engine';
import { findImagerySource, IMAGERY_CREDIT, loadGroundPhoto, OUTLINE_CREDIT, photoLayers, photoZoom } from '../lib/aerial';
import { playSound } from '../lib/sound';
import { drawsPlain } from '../engine/light/no-card';
import { demoGround } from '../lib/demo-ground';
import { planToEnu, readStartView } from '../lib/building';
import type { HouseSpec } from '../lib/house-spec';
import { readWalkWalls } from '../lib/walk-walls';
import { readWalkCamera, rememberWalkCamera } from '../lib/third-person';
import { setWalkActive } from '../lib/activity';
import { enterTour } from '../lib/home-history';
import { bulbsOf, joinedName, lampOf, manyWords } from '../lib/bulbs';
import { groupNear, signOff, spreadSpots, type Box } from '../lib/hotspots';
import { keepLast } from '../lib/keep-last';
import { movingOf } from '../lib/moving-light';
import { hiddenBy, metrePx, homeOutline, seeRooms, spotOf, standNames, type Lamp, type Sight, type Stand } from '../lib/room-sight';
import { furnitureLabel, furnitureSize, resolveFixture } from '../lib/catalog';
import { LIMITS, moveFurniture, resizeFurniture, rotateFurniture } from '../lib/layout-edit';
import { footprint, isSampleHome, otherHome, type Footprint } from '../lib/rooms-from-hue';
import { importApiFor } from '../lib/layoutImport';
import { cachedWindowViews, refreshWindowViews, subscribeWindowViews } from '../lib/window-views';
import { CmField, DegField } from './plan/fields';
import { sceneAim } from '../lib/scene-aim';
import { canPlay, isExtraScene } from '../lib/ready-scenes';
import { activeScene, goesDark, intendedHome, nothingToDo } from '../lib/scenes';
import { tourRooms } from '../lib/tour';
import { liveView } from '../state/live';
import { liveActive, liveSelected, type AppState } from '../state/store';
import { navigate, useApp, useAppStore, useEscape, viewLight } from './context';
import { Inspector } from './Inspector';
import { setHomeHeading } from './look/light';
import { besideLamps, KEY_OUT, KEY_TAP, KEY_TUCK, keysFit, keySides, LAMP_CLEAR, placeNames, QUIET_CLEAR, signLamps, tagLamps, type MarkSpot } from './look/places';
import { LampSign } from './parts/LampSign';
import { doneOnce, Indicator, markMore, useIgnites, useIndicator } from './motion';
import { Opal, useGlow } from './parts/lamp';
import { DARK, Photo, SceneMark } from './parts/Photo';
import { CalmBar } from './home/CalmBar';
import { LivePrompt, SkyReadout } from './SkyReadout';
import { TimeOfDayMenu } from './TimeOfDayMenu';
import { useCoarsePointer, useTallPhone, WalkHud, WalkWindowCard } from './Walk';
import { lowEnd, matchesNow, PHONE_QUERY, useMediaQuery } from './media';
import { WalkMini } from './WalkMap';
import { useStreet } from './useStreet';
import { StreetOffer } from './StreetOffer';
import { WallSheet, type WallPick } from './WallSheet';
import { GetAppChip } from './Welcome';
import { SetupChip } from './setup/Checklist';
import type { TourEngine } from './Tour';
import { HomeIntro } from './HomeShow';
import { AutoKey } from './AutoKey';
import { RoomView } from './RoomView';
import { ShortcutTiles } from './home/ShortcutTiles';
import { noteUndo } from './undo-note';
import { changeWords } from '../lib/buttons';
import { useHomeMakesRoom } from './look/make-room';
import { startPhotos } from './look/photos';
import { EXAMPLE_AWAY, LampsNote, useMissingLamps, useWrongRooms, WrongRoomNote } from './LampsNote';
import { photoName, preferPhoto, usePhotosComing } from '../lib/photo-store';
import { useHomeSteps, useKeyboardPlace } from './home-keys';
import { INTRO_KEY, introPlayed, roomLampIds, shouldPlayIntro, showsRoom } from '../lib/home-show';

/** Hue mode with no bridge to talk to: the model is only a picture, lamps and scenes do nothing. */
export const hueNotLinked = (s: Pick<AppState, 'mode' | 'status' | 'home'>) => s.mode === 'hue' && (s.status === 'unlinked' || !s.home);

/** Longer bridge names show as "Hue Bridge" in the top bar (the full name is in the chip's label). */
const BRIDGE_NAME_MAX = 18;

/** Pointer travel (px) before a press on a lamp in Arrange becomes a drag rather than a tap. */
const DRAG_THRESHOLD = 4;

declare global {
  interface Window { __lumen?: { frames: () => number; house: House | null } }
}


/** A room's name in its smaller letters, next to the usual ones. */
const LESS = 12 / 13;

/** How long the home must hold still before the names settle, ms. */
const STILL_MS = 160;

/** A room name's plate on screen, measured once per size of the window (read every frame). */
const pillSizes = new WeakMap<HTMLElement, { vw: number; text: string; size: [number, number] }>();
function pillSize(el: HTMLElement): [number, number] {
  const pill = el.querySelector<HTMLElement>('.room-tag-pill');
  const text = `${pill?.textContent ?? ''}${pill?.querySelector('.tag-lit') && el.closest('[data-grouped]') ? ' *' : ''}`;
  const got = pillSizes.get(el);
  if (got && got.vw === window.innerWidth && got.text === text) return got.size;
  el.removeAttribute('data-less'); // measured in its usual letters; placeHotspots says again which it gets
  const size: [number, number] = pill ? [pill.offsetWidth, pill.offsetHeight] : [0, 0];
  if (size[0] > 0) pillSizes.set(el, { vw: window.innerWidth, text, size }); // not laid out yet: measure again
  return size;
}

/** A lamp's name on its plate, measured once per size of the window. */
const labelSizes = new WeakMap<HTMLElement, { vw: number; text: string; size: [number, number] }>();
function labelSize(el: HTMLElement): [number, number] {
  const text = el.textContent ?? '', got = labelSizes.get(el);
  if (got && got.vw === window.innerWidth && got.text === text) return got.size;
  const size: [number, number] = [el.offsetWidth, el.offsetHeight];
  if (size[0] > 0) labelSizes.set(el, { vw: window.innerWidth, text, size });
  return size;
}

/** The thin line from the middle of a plate to what it names, px from there; none when it stands on it. */
/** A press this near a lamp's mark means that lamp, px, also where the button of the one beside it lies over it. */
const MARK_PX = 16;
/** How far over its lamp a mark stands, px: its key is 30 across, so the lamp itself shows under it. And how far marks keep from each other. */
const MARK_OVER = 24, MARK_GAP = 33;
/** Lamps of one room nearer to each other than this have one sign, px. */
const GROUP_PX = 40;
/** How far the middle of a button may lie from its small mark, px: the whole mark is on it. */
const REST = 13;
/** On a computer the marks at rest are small: they keep this far from each other. */
const QUIET_GAP = 28;
/** Half the width of a lamp's shade as it is drawn, px, and whether it is a long low light, whose mark goes over it. */
function shadePx(f: Fixture | undefined, at: readonly [number, number, number] | null | undefined, s: Sight | null): { half: number; long: boolean } {
  if (!f || !at || !s) return { half: 10, long: false };
  if (f.kind === 'strip' || f.kind === 'track') return { half: 5, long: true };
  const k = Math.hypot(...s.dx) || 1, m = resolveFixture(f).shade?.diameter ?? (f.kind === 'ceiling' ? 0.36 : 0.16);
  const a = spotOf(s, at), b = spotOf(s, [at[0] + (s.dx[0] / k) * (m / 2), at[1] + (s.dx[1] / k) * (m / 2), at[2] + (s.dx[2] / k) * (m / 2)]);
  return { half: Math.min(22, Math.max(5, Math.hypot(b[0] - a[0], b[1] - a[1]))), long: false };
}
/** On a small screen the lamps of a room are one, its name, until a metre of the home is this many px (and back again under the second). */
const NEAR_PX = 48, FAR_PX = 44;
function setLead(el: HTMLElement, to: { x: number; y: number } | null) {
  el.toggleAttribute('data-lead', !!to);
  if (!to) return;
  el.style.setProperty('--lead', `${Math.hypot(to.x, to.y).toFixed(1)}px`);
  el.style.setProperty('--lead-turn', `${Math.atan2(to.y, to.x).toFixed(4)}rad`);
}

/**
 * `touring`: the home tour (docs/TOUR.md) is on at /tour, over this view: the top bar, the lamp buttons, the room
 * tags and the scene bar step aside, and the keyboard goes back to the Tour button when it ends. `onEngine` tells
 * Shell when the engine is ready (or can't be), so it can hand it to the tour.
 */
/** The engine's own files (engine/home.ts), asked for as soon as the app starts. */
let engine: typeof import('../engine/home') | null = null;
const engineComes = import('../engine/home').then((m) => (engine = m));
engineComes.catch(() => { /* said where it is waited for */ });

const drawnOf = new WeakMap<AppState['layout'], AppState['layout']>();
/**
 * The home as the 3D view draws it: in a real home only the lamps with a bulb picked for them (docs/HUE.md "One lamp,
 * several bulbs"). All of them while things are moved, in the demo, without Hue and in the example home. Kept for each
 * plan, so the engine is handed the same one again.
 */
function shownLayout({ mode, status, layout, editMode }: Pick<AppState, 'mode' | 'status' | 'layout' | 'editMode'>): AppState['layout'] {
  if (editMode || mode !== 'hue' || status === 'unlinked' || layout.placeholder) return layout;
  let out = drawnOf.get(layout);
  if (!out) {
    const fixtures = layout.fixtures.filter((f) => f.hueLightId);
    drawnOf.set(layout, out = fixtures.length === layout.fixtures.length ? layout : { ...layout, fixtures });
  }
  return out;
}

/** The house to build (docs/BUILDING.md): the owner's from the place pack, the demo's own, or null for a plain one. */
function houseFor({ mode, layout, place }: Pick<AppState, 'mode' | 'layout' | 'place'>): HouseSpec | null {
  if (!engine) return null;
  if (mode === 'demo') return engine.demoHouse(layout.building);
  if (!place?.house) return null;
  const { spec, error } = engine.cleanHouse(place.house);
  if (error) console.warn('Lumen: the house in the place file cannot be used.', error);
  return spec;
}

/** The keys stand in two columns, left and right of the home (styles/home.css "A very small phone held sideways"). */
const keysAtSides = (bar: Element) => getComputedStyle(bar).display === 'grid';

/** The line over the shelf says how high it stands (--note-h on the stage): a room's plate ends over it (home.css), and while
 *  walking on a phone held upright the stick, the lamp's key and the small map stand over it (walk-play.css). */
function keepNoteHeight(note: HTMLElement | null) {
  const stage = note?.closest<HTMLElement>('.stage');
  if (!note || !stage || typeof ResizeObserver !== 'function') return;
  const sizes = new ResizeObserver(() => stage.style.setProperty('--note-h', `${note.offsetHeight}px`));
  sizes.observe(note);
  return () => { sizes.disconnect(); stage.style.removeProperty('--note-h'); };
}

/** The credit says how high it is (--credit-h on the stage): walking outside, the stick stands over it (walk-play.css). */
function keepCreditHeight(credit: HTMLElement | null) {
  const stage = credit?.closest<HTMLElement>('.stage');
  if (!credit || !stage || typeof ResizeObserver !== 'function') return;
  const sizes = new ResizeObserver(() => stage.style.setProperty('--credit-h', `${credit.offsetHeight}px`));
  sizes.observe(credit);
  return () => { sizes.disconnect(); stage.style.removeProperty('--credit-h'); };
}

export function Stage({ visible, touring = false, onEngine }: { visible: boolean; touring?: boolean; onEngine?: (e: TourEngine) => void }) {
  const store = useAppStore();
  const quality = useRef<Quality>(lowEnd() ? 'low' : 'high').current;
  const tourRef = useRef<HTMLButtonElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const houseRef = useRef<House | null>(null);
  /** Lets the photographs begin: after the home's first picture, or at once on a page where the home is out of sight and draws none. */
  const photosMay = useRef<(() => void) | null>(null);
  const hotspotRefs = useRef(new Map<string, HTMLElement>());
  const anchorsRef = useRef<Record<string, Anchor>>({});
  /** No 3D home: the browser can't draw it (`gl`), or its files did not come (`load`). */
  const [failed, setFailed] = useState<'gl' | 'load' | null>(null);
  const [ready, setReady] = useState(false);
  const ignite = useIgnites(visible);
  /** The piece of furniture tapped while arranging: its sheet shows here, over the 3D home. */
  const [piece, setPiece] = useState<string | null>(null);
  /** Walking (docs/WALK.md): the room you are in, or outside on the street. */
  const [walking, setWalking] = useState<{ roomId: string | null; outside: boolean } | null>(null);
  /** The engine can put you on the street ("Walk outside"); leaving puts the keyboard back on that key. */
  const [outsideReady, setOutsideReady] = useState(false);
  const walkOutRef = useRef<HTMLButtonElement>(null);
  /** Leaving puts the keyboard back on "Walk in", where it was: the room view's own, or the top bar's. */
  const walkInRef = useRef<HTMLButtonElement>(null);
  const showWalkRef = useRef<HTMLButtonElement>(null);
  const walkingRef = useRef(false);
  const [aimId, setAimId] = useState<string | null>(null);
  /** Walking: the window last tapped, for its views (docs/WINDOW-VIEWS.md). */
  const [windowTap, setWindowTap] = useState<string | null>(null);
  /** The wall tapped while walking: its sheet shows (docs/WALK.md "Fix a wall from inside"). */
  const [wallPick, setWallPick] = useState<WallPick | null>(null);
  const coarse = useCoarsePointer();
  /** Walking on a phone: the large map, opened by the small one in the top row. */
  const [mapOpen, setMapOpen] = useState(false);
  /** The whole building or the home inside it (docs/BUILDING.md). */
  const [view, setView] = useState<View>('home');
  const [photoShown, setPhotoShown] = useState(false);
  const homeButtonRef = useRef<HTMLButtonElement>(null);
  /** The Your home mark is there: on the whole building, and on the way in until the home lies open. */
  const [marked, setMarked] = useState(false);
  const api = useMemo(() => importApiFor(store.provider), [store]);
  const windowViews = useSyncExternalStore(subscribeWindowViews, cachedWindowViews, () => null);

  const layout = useApp((s) => s.layout);
  const place = useApp((s) => s.place);
  const placeStatus = useApp((s) => s.placeStatus);
  const home = useApp((s) => s.home);
  const prefsStatus = useApp((s) => s.prefsStatus);
  const pending = useApp((s) => s.pending);
  const failedLights = useApp((s) => s.failed);
  const selection = useApp((s) => s.selection);
  const focusRoom = useApp((s) => s.focusRoom);
  const timeOfDay = useApp((s) => s.timeOfDay);
  const live = useApp(liveSelected);
  const topbarRef = useRef<HTMLDivElement>(null);
  const liveOn = useApp(liveActive);
  const site = useApp((s) => s.layout.site);
  const sky = useApp((s) => s.sky);
  const now = useApp((s) => s.now);
  const editMode = useApp((s) => s.editMode);
  // While things are moved: why one was just refused, and whether anything overlaps already.
  const why = useWhy(useApp((s) => s.planNote));
  const moved = useApp((s) => s.layout);
  const overlapping = useMemo(() => editMode && clashes(moved).length > 0, [editMode, moved]);
  const editModeRef = useRef(editMode);
  /** How far each lamp button was nudged off its lamp (px); kept while arranging. */
  const nudges = useRef(new Map<string, { dx: number; dy: number }>());
  editModeRef.current = editMode;
  const touringRef = useRef(touring);
  touringRef.current = touring;
  const planSelection = useApp((s) => s.planSelection);
  const mode = useApp((s) => s.mode);
  const status = useApp((s) => s.status);

  // ----- engine lifecycle -----
  useEffect(() => {
    let house: House | null = null;
    let stopPhotos: (() => void) | null = null;
    let cancelled = false;
    const host = hostRef.current!;
    let came = false;
    engineComes.then((m) => {
      came = true;
      if (cancelled) return null;
      return m.createHouse(host, { layout: shownLayout(store.get()), timeOfDay: store.get().timeOfDay, quality, grid: false, startView: readStartView(), walkCamera: readWalkCamera(), walkWalls: readWalkWalls(), walkPerson: true, house: houseFor(store.get()) });
    })
      .then((h) => {
        if (!h) return;
        if (cancelled) { h.dispose(); return; }
        house = h;
        houseRef.current = h;
        window.__lumen = { frames: () => h.frames, house: h };
        if (h.ui) setHomeHeading(h.ui.heading);
        if (h.photos) stopPhotos = startPhotos(store, h, quality, new Promise<void>((ok) => { photosMay.current = ok; const off = h.on('frame', (e) => { if (e.simple) return; off(); setTimeout(ok, 0); }); }));
        h.on('anchors', (a) => { anchorsRef.current = a; placeHotspots(); });
        setView(h.view);
        setMarked(h.view === 'building');
        h.on('view', (e) => {
          setView(e.view);
          if (e.view === 'building') setMarked(true);
          if (e.view === 'building' && store.get().selection) store.select(null);
        });
        h.on('walk', (e) => {
          walkingRef.current = e.on;
          setWalking(e.on ? { roomId: e.roomId, outside: !!e.outside } : null);
          if (!e.on) setMapOpen(false);
          setShelfOpen((open) => e.on && open); // folded again at the end of each walk, even when the next one starts at once
          if (!e.on) { setAimId(null); setWindowTap(null); setWallPick(null); requestAnimationFrame(() => (e.outside ? walkOutRef.current : showWalkRef.current ?? walkInRef.current)?.focus({ preventScroll: true })); return; }
          // The Walk in (or Walk outside) button is gone: the keyboard goes to the page, so W A S D and Enter work at once.
          (document.activeElement as HTMLElement | null)?.blur?.();
          // Scenes follow you: they change the room you are standing in.
          if (e.roomId && store.get().focusRoom !== e.roomId) store.setFocusRoom(e.roomId);
          if (store.get().selection) store.select(null);
        });
        h.on('walkcamera', (e) => rememberWalkCamera(e.camera));
        setOutsideReady(h.outsideReady);
        h.on('outside', (e) => setOutsideReady(e.ready));
        h.on('aim', (e) => setAimId(e.fixtureId));
        h.on('wall', (e) => {
          const spot = h.walkSpot;
          if (spot) { setWindowTap(null); setWallPick({ ...e, from: spot.pos }); }
        });
        h.on('select', (e) => {
          const s = store.get();
          if (walkingRef.current) {
            // Walking: a tap on a window shows the way to its views; a tap or click on a lamp turns it on or off.
            if (e.kind === 'window') { setWallPick(null); setWindowTap(e.id); return; }
            const f = e.kind === 'fixture' ? s.layout.fixtures.find((x) => x.id === e.id) : null;
            if (f?.hueLightId && !hueNotLinked(s)) store.toggleLamp(f.hueLightId);
            return;
          }
          if (e.kind === 'furniture') {
            // Only reported in Arrange: a small sheet opens here, with its sizes (and a way to the Plan).
            store.setPlanSelection({ type: 'furniture', id: e.id! });
            setPiece(e.id!);
            return;
          }
          let room = e.kind === 'room' ? e.id : null;
          if (e.kind === 'fixture') {
            const f = s.layout.fixtures.find((x) => x.id === e.id);
            if (f?.hueLightId && !hueNotLinked(s)) { store.select({ kind: 'light', id: f.hueLightId }); return; }
            // A lamp with no Hue light behind it: treat the tap as a tap on its room.
            room = f?.roomId ?? null;
          }
          if (s.selection) store.select(null);
          else if (room) store.setFocusRoom(room);
        });
        h.on('move', (e) => {
          const said = store.get().planNote?.n;
          if (e.kind === 'fixture') store.moveFixture(e.id, e.position);
          else store.editLayout((l) => moveFurniture(l, e.id, [e.position[0], e.position[2]]));
          // Refused (inside a wall or another thing): the view goes back to what the plan says.
          if (store.get().planNote?.n !== said) h.setLayout(shownLayout(store.get()));
        });
        h.setState(s0().home, new Set(Object.keys(s0().pending)));
        setReady(true);
        onEngine?.({ house: h, failed: false, quality });
      })
      .catch((e: unknown) => { console.warn('Lumen: no 3D home.', e); setFailed(came ? 'gl' : 'load'); onEngine?.({ house: null, failed: true, quality }); });
    const s0 = () => store.get();
    return () => { cancelled = true; stopPhotos?.(); house?.dispose(); houseRef.current = null; window.__lumen = undefined; onEngine?.({ house: null, failed: false, quality }); };
    // The engine is made once, on mount.
  }, []);

  const drawnLayout = shownLayout({ mode, status, layout, editMode });
  useEffect(() => { houseRef.current?.setLayout(drawnLayout); }, [drawnLayout, ready]);
  // Another home altogether (made from the Hue rooms, Undo of that, a floor plan brought in): the whole of it is framed
  // again once it is on screen, or the old home's camera would cut it off.
  const framedFor = useRef<Footprint | null>(null);
  const reframe = useRef(false);
  useEffect(() => {
    if (!ready) return;
    const now = footprint(layout);
    if (now) {
      if (framedFor.current && otherHome(framedFor.current, now)) reframe.current = true;
      framedFor.current = now;
    }
    if (reframe.current && visible && !touring && !walkingRef.current) { reframe.current = false; houseRef.current?.resetView(); }
  }, [layout, ready, visible]);
  // The real house from the place pack; the demo's is made up (docs/BUILDING.md "The demo house").
  const houseSpec = useMemo(() => houseFor({ mode, layout, place }), [mode, layout.building, place, ready]);
  useEffect(() => { houseRef.current?.setHouse(houseSpec); }, [houseSpec, ready]);
  // The home follows a press at once, as the keys do; the ring on a lamp says it has not answered yet, and one that refuses goes back.
  const meant = useMemo(() => (home ? intendedHome(home, pending) : home), [home, pending]);
  useEffect(() => { houseRef.current?.setState(meant, new Set(Object.keys(pending))); }, [meant, pending, ready]);
  // Live: the real sun and weather, one step (one frame) each time the store's sun clock moves.
  const sunView = useMemo(() => (liveOn && site ? liveView(site, sky, new Date(now)) : null), [liveOn, site, sky, now]);
  useEffect(() => {
    const h = houseRef.current;
    if (!h) return;
    if (sunView) h.setLiveSky(sunView.engine); else h.setTimeOfDay(timeOfDay);
  }, [sunView, timeOfDay, ready]);
  // Home's opening, once per launch (docs/BUILDING.md "Opening Home"), played by ui/HomeShow.tsx.
  const [intro, setIntro] = useState(false);
  useEffect(() => {
    let off = false;
    try { off = localStorage.getItem(INTRO_KEY) === 'off'; } catch { /* storage blocked: it plays */ }
    if (shouldPlayIntro({ played: introPlayed(), off, path: touring ? '/tour' : '/', visible, ready, failed: !!failed, layout, editMode })) setIntro(true);
  }, [ready, visible, touring, failed, layout, editMode]);
  // Before useHomeMakesRoom measures: it asks where the room will stand once the camera is there.
  useLayoutEffect(() => { if (!intro) houseRef.current?.focusRoom(focusRoom); }, [focusRoom, ready, intro]);
  // A room tapped on Home: its plate stands beside it (docs/LOOK.md "A room on Home"), unless a lamp's panel is there.
  const roomShown = ready && !failed && visible && !touring && !intro && !walking && !editMode && view === 'home' && showsRoom(layout, focusRoom) ? focusRoom : null;
  const roomPlate = roomShown && selection?.kind !== 'light' ? roomShown : null;
  // With no 3D there is nothing to drag here: "Move my lamps" (Settings, My home) goes on to the Plan, where they move too.
  // Written over Home's step, so Back leads to Settings again. Before useHomeSteps: once it has put a step in for a picked
  // room, Back from the Plan would stop on Home.
  useEffect(() => {
    if (!failed || !editMode || !visible) return;
    store.setEditMode(false);
    history.replaceState(null, '', '/plan');
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, [failed, editMode, visible]);
  // Back closes the top one (docs/LOOK.md "Back"), and the keyboard goes where the eye goes (docs/LOOK.md "The keyboard").
  useHomeSteps(houseRef, walkingRef, visible && !touring, [visible, touring, focusRoom, selection, !!walking, ready]);
  useKeyboardPlace(hostRef, visible && !touring && !intro && !walking, view, selection?.kind === 'light' ? { lamp: selection.id } : roomPlate ? { room: roomPlate } : null);
  // The photo from above, once the first frame is up. Its sharp layer is centred on the building and reaches past
  // its corners; a photo that can't load leaves the plain ground (docs/BUILDING.md "How it is drawn"). The demo's
  // building is made up: it stands on a made-up ground instead (lib/demo-ground.ts), never on a real place's photo.
  const building = layout.building;
  const photoBox = useMemo(() => {
    if (!building || !site) return null;
    const enu = building.footprint.map((p) => planToEnu(p, site.northDeg, building.origin));
    const r = (v: number) => Math.round(v);
    return { west: r(Math.min(...enu.map((p) => p[0]))), east: r(Math.max(...enu.map((p) => p[0]))), south: r(Math.min(...enu.map((p) => p[1]))), north: r(Math.max(...enu.map((p) => p[1]))) };
  }, [building, site]);
  const photoKey = ready && building && site && photoBox ? `${mode === 'demo' ? 'demo' : 'photo'},${site.lat},${site.lon},${site.northDeg},${Object.values(photoBox).join(',')}` : null;
  useEffect(() => {
    const h = houseRef.current;
    if (!h || !photoKey || !site || !photoBox || !building) return;
    if (mode === 'demo') {
      const ground = demoGround(building, site.northDeg, matchesNow(PHONE_QUERY) ? 1024 : undefined, drawsPlain());
      if (ground) h.setGround(ground);
      return () => { h.setGround(null); };
    }
    let cancelled = false;
    const device = lowEnd() ? 'low' : matchesNow(PHONE_QUERY) ? 'phone' : 'desktop';
    // Esri says how sharp its own photo is here; the zoom follows (19 where it is finer than about 0.3 m).
    void findImagerySource(site).then(async (source) => {
      if (cancelled) return;
      const layers = photoLayers(site, photoBox, photoZoom(site.lat, source), device);
      const done = await Promise.allSettled(layers.map((l) => loadGroundPhoto(site, l.radius, l.zoom, l.maxTiles, l.center)));
      const photos = done.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      if (cancelled) return;
      if (!photos.length) { console.warn('The ground photo did not load; the ground stays plain.'); return; }
      h.setGround(photos);
      setPhotoShown(true);
    });
    return () => { cancelled = true; h.setGround(null); setPhotoShown(false); };
    // `site` and the building's box are in the key.
  }, [photoKey]);
  useEffect(() => { houseRef.current?.setEditMode(editMode); if (!editMode) setPiece(null); }, [editMode, ready]);
  // The piece or lamp selected on the Plan stays outlined while arranging in 3D.
  const hl = editMode && (planSelection?.type === 'furniture' || planSelection?.type === 'fixture') ? planSelection : null;
  const hlKind = hl?.type ?? null;
  const hlId = hl?.id ?? null;
  useEffect(() => {
    houseRef.current?.highlight(hlKind && hlId ? { kind: hlKind, id: hlId } : null);
  }, [hlKind, hlId, ready]);
  useEffect(() => { if (windowViews) houseRef.current?.setWindowViews(windowViews); }, [windowViews, ready]);
  // The 3D street round the building and out of the windows (docs/STREET.md).
  // Held back until this device's copy of the place pack is read: the map is not asked for a street the pack has.
  const placeStreet = useMemo(() => (place?.street ? { data: place.street, picture: (name: string) => store.placePicture(name) } : null), [place, store]);
  const streetCredits = useStreet(ready && (place || placeStatus !== 'loading') ? houseRef.current : null, { demo: mode === 'demo', layout, sky: liveOn ? sky : null, now, place: placeStreet });
  // While walking inside, the views out of the windows are read again once their links may have run out.
  const isWalking = !!walking && !walking.outside;
  useEffect(() => {
    if (!isWalking || !api) return;
    const read = () => { refreshWindowViews(api).catch((e) => console.warn('The window views did not load.', e)); };
    read();
    const t = setInterval(read, 60_000);
    return () => clearInterval(t);
  }, [isWalking, api]);
  // Pop-ups wait while walking (lib/activity); the flag is cleared if the 3D view goes away mid-walk.
  useEffect(() => { setWalkActive(!!walking); }, [walking]);
  useEffect(() => () => setWalkActive(false), []);
  // Another tab: stop walking (the keys must not walk a home you can't see).
  useEffect(() => { if (!visible) houseRef.current?.leaveWalk(); }, [visible, ready]);
  useEffect(() => {
    const onVis = () => houseRef.current?.setActive(visible && document.visibilityState === 'visible');
    if (!visible) photosMay.current?.();
    onVis();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [visible, ready]);

  // The lamps and names are placed straight from the engine's anchors, without a React render per frame. Lamp
  // buttons that would overlap are nudged apart so each stays a whole 48 px target. While arranging,
  // each button keeps the nudge it had when Arrange began, so a dragged lamp stays under the finger.
  function placeHomeButton() {
    const home = homeButtonRef.current;
    const at = anchorsRef.current['building:home'];
    if (!home) return;
    if (!at) { home.style.visibility = 'hidden'; if (houseRef.current?.view !== 'building') setMarked(false); return; }
    // Never under the photo's credit (or the scene bar under it): the button's whole 48 px stays its own, 8 px over
    // the credit's top.
    // It stands over the roof, on a thin stem that comes down to the home's own floor.
    const roof = anchorsRef.current['building:roof'], bar = roomFor.current ?? (hostRef.current && measureRoom(hostRef.current));
    // Nor under the sun's line, which stands below the top keys in the middle of a phone.
    const half = home.offsetWidth / 2, sun = bar?.sun;
    // The sign may step a little aside (signOff), so it counts as under the line that much sooner.
    const reach = half + Math.max(0, half - 16);
    const top = bar ? Math.max(bar.lamps.t + 8, sun && at.x + reach > sun.l && at.x - reach < sun.r ? sun.b + 4 + home.offsetHeight / 2 : 0) : 0;
    let y = Math.max(Math.min(roof?.y ?? at.y, at.y - 64), top);
    const frame = home.offsetParent, stage = home.closest('.stage');
    const credit = stage?.querySelector<HTMLElement>('.building-credit');
    const over = [...(roof?.over ?? [])];
    if (frame && credit) {
      const f = frame.getBoundingClientRect(), c = credit.getBoundingClientRect();
      const words = { l: c.left - f.left, r: c.right - f.left, t: c.top - f.top, b: c.bottom - f.top };
      // Beside the credit, not over it, the sign may stand as low as the shelf: in a low window there is no room for
      // it between the sun's line and the credit's top.
      const shelf = stage!.querySelector('.scenebar')?.getBoundingClientRect();
      const beside = !!shelf && (at.x - half > words.r + 4 || at.x + half < words.l - 4);
      const limit = (beside ? shelf.top - f.top : words.t) - 8 - home.offsetHeight / 2;
      if (limit > 0) y = Math.min(y, limit);
      if (beside) over.push(words); // nor does a step aside take it onto the credit
    }
    // Nor on the "Walk outside" key, which stands over the credit.
    const out = stage?.querySelector<HTMLElement>(':scope > .walk-out');
    if (frame && out) {
      const f = frame.getBoundingClientRect(), k = out.getBoundingClientRect();
      const key = { l: k.left - f.left, r: k.right - f.left, t: k.top - f.top, b: k.bottom - f.top };
      const limit = key.t - 8 - home.offsetHeight / 2;
      if (at.x + half > key.l - 4 && at.x - half < key.r + 4 && limit > 0) y = Math.min(y, limit);
      over.push(key);
    }
    // It hides no chimney: up on a longer pole, or a little to the side, pole and foot with it.
    const off = houseRef.current?.ui?.flying?.() ? { dx: 0, y } : signOff({ x: at.x, y, w: home.offsetWidth, h: home.offsetHeight }, over, top);
    y = off.y;
    home.style.transform = `translate3d(${(at.x + off.dx).toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
    home.style.visibility = at.visible ? '' : 'hidden';
    setLead(home, at.y - y > home.offsetHeight / 2 ? { x: 0, y: at.y - y } : null);
  }

  /** Where names and lamps may not stand: the keys, the shelf, an open panel. Read again when something moved or changed. */
  const roomFor = useRef<{ at: number; blocks: Box[]; names: Box; lamps: Box; panel: Box | null; sun: Box | null } | null>(null);
  function measureRoom(host: HTMLElement) {
    const f = host.getBoundingClientRect(), stage = host.parentElement!;
    const boxes = (what: string): Box[] => [...stage.querySelectorAll<HTMLElement>(what)]
      .map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0)
      .map((r) => ({ l: r.left - f.left - 4, r: r.right - f.left + 4, t: r.top - f.top - 4, b: r.bottom - f.top + 4 }));
    const bars = boxes('.topbar > :not(.spacer):not(.views):not(.auto-line), .topbar .auto-line > *, .topbar .views > :not(.more), .more-key, :scope > .sky-row, .scenebar-wrap > :not(.tod-scrim, .calm-sheet)'), panel = boxes('.inspector')[0] ?? null;
    const box = { l: 8, t: 8, r: host.clientWidth - 8, b: host.clientHeight - 8 };
    // Lamps keep out of the bars that go all the way across: the keys at the top and the shelf below. Not out of an open
    // panel: what lies behind it stays there, or a phone's sheet would push half the home's lamps into one row.
    const wide = (b: Box) => b.r - b.l > host.clientWidth * 0.6;
    const bar = stage.querySelector('.topbar')?.getBoundingClientRect();
    const top = bar && bar.height > 0 && !keysAtSides(stage.querySelector('.topbar')!) ? bar.bottom - f.top + 4 : 0;
    const low = bars.filter((b) => b.t > host.clientHeight * 0.4 && wide(b)).reduce((n, b) => Math.min(n, b.t), host.clientHeight);
    roomFor.current = { at: performance.now(), blocks: panel ? [...bars, panel] : bars, panel, sun: boxes(':scope > .sky-row .sky-chip')[0] ?? null, names: box, lamps: { l: 24, r: host.clientWidth - 24, t: Math.max(24, top + 24), b: Math.max(top + 60, low - 24) } };
    return roomFor.current;
  }

  /** Small screen, far away: each room's lamps are one, its name. */
  const grouped = useRef(false);
  /** Where each lamp's mark is drawn, px. */
  const drawn = useRef(new Map<string, { x: number; y: number }>());
  /** Which side of its lamp each small mark stood on last: kept while it is free, so none jumps as the home turns. */
  const sides = useRef(new Map<string, number>());
  /** The sides as they were before the tour, given back once the camera is home: flying back over the keys would change them. */
  const beforeTour = useRef<{ sides: Map<string, number>; moved: boolean } | null>(null);
  // Kept as the tour comes up, before the marks are placed again with its bars gone (a layout effect runs before that one).
  useLayoutEffect(() => { if (touring && sides.current.size) beforeTour.current = { sides: new Map(sides.current), moved: false }; }, [touring]);
  /** Each name's last step aside, px: kept while the home turns, so no name flickers from side to side. */
  /** What was worked out for the last picture of the home, while nothing in it has moved. */
  const roomsSeen = useRef(keepLast<ReturnType<typeof seeRooms>>()), stood = useRef(keepLast<Map<string, Stand>>());
  const steps = useRef(new Map<string, { dx: number; dy: number; less?: boolean }>());
  /** Each room's light key, and the end of its name it stands at: kept while the home turns. */
  const keyRefs = useRef(new Map<string, HTMLButtonElement>());
  const keyEnds = useRef(new Map<string, 'left' | 'right'>());
  /** The anchors every name stands settled for. */
  const stoodAt = useRef<object | null>(null);
  const stillTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(stillTimer.current), []);

  /** The lamp whose mark was pressed, when that is not the button's own. A key press has no place: null. */
  function pressedMark(e: { clientX: number; clientY: number; detail: number }, own: string): string | null {
    const host = hostRef.current?.getBoundingClientRect();
    if (!host || !e.detail || editModeRef.current) return null;
    let best: string | null = null, near = MARK_PX;
    for (const [id, p] of drawn.current) { const d = Math.hypot(e.clientX - host.left - p.x, e.clientY - host.top - p.y); if (d < near) { near = d; best = id; } }
    return best && best !== own ? store.get().layout.fixtures.find((f) => f.id === best)?.hueLightId ?? null : null;
  }

  /** `settled`: the home has stopped, so every name takes its best place again. */
  function placeHotspots(settled = false) {
    placeHomeButton();
    // Drawn again by React while the home stands still: nothing has moved, so no name leaves its whole pixels for a moment.
    if (!settled && !editModeRef.current && stoodAt.current === anchorsRef.current) settled = true;
    stoodAt.current = settled ? anchorsRef.current : null;
    const host = hostRef.current;
    if (!host || !host.clientWidth) return;
    const arranging = editModeRef.current;
    const room = !settled && roomFor.current && performance.now() - roomFor.current.at < 250 ? roomFor.current : measureRoom(host);
    const seen = anchorsRef.current;
    const ids = [...hotspotRefs.current.keys()];
    const sight = houseRef.current?.ui?.sight() ?? null, plan = store.get().layout, W = host.clientWidth, H = host.clientHeight;
    // From far away on a small screen a lamp is too small to press: its room's name stands for it (docs/LOOK.md "Lamps").
    const small = W < 768 || H < 500, metre = small && sight ? metrePx(plan, sight) : Infinity;
    const was = touringRef.current ? null : beforeTour.current;
    if (was && !settled) was.moved = true;
    else if (was) { sides.current = new Map(was.sides); if (was.moved) beforeTour.current = null; }
    grouped.current = !arranging && !store.get().focusRoom && metre < (grouped.current ? NEAR_PX : FAR_PX);
    host.parentElement!.toggleAttribute('data-grouped', grouped.current);
    // With a lamp's panel open, the lamps of its room are there to go on to.
    const sel = store.get().selection, picked = sel?.kind === 'light' ? lampOf(plan.fixtures, sel.id) : undefined;
    // The marks at rest are small and stand beside their lamps: on a computer, and on a phone while a lamp's panel is open (docs/LOOK.md "Lamps").
    const quiet = !arranging && (!small || !!picked);
    host.parentElement!.toggleAttribute('data-quiet', quiet);
    const alone = (id: string) => !grouped.current || (!!picked && (picked.id === id || (!!picked.roomId && plan.fixtures.find((f) => f.id === id)?.roomId === picked.roomId)));
    const inSight = ids.filter((id) => !id.startsWith('room:') && seen[id]?.visible && alone(id));
    // Seen from far off, lamps of one room that stand close together have one sign with their number on it; it opens the room.
    const groups = quiet && !store.get().focusRoom ? groupNear(inSight.filter((id) => id !== picked?.id).map((id) => ({ id, x: seen[id]!.x, y: seen[id]!.y, room: plan.fixtures.find((f) => f.id === id)?.roomId ?? '', first: hotspotRefs.current.get(id)!.dataset.on === 'true' })), GROUP_PX) : new Map<string, string[]>();
    const within = new Set([...groups.values()].flat());
    const lifted = new Set<string>(), mine = inSight.filter((id) => !within.has(id));
    // A lamp you can't see, behind a wall or gone with a cut one: its mark stands in its very place, on a computer just under it, so what shows over the wall stays in sight (docs/LOOK.md "Lamps").
    if (sight && !arranging) {
      const at = mine.map((id) => seen[id]!.at ?? null), up = hiddenBy(plan, sight, W, H, at.map((p) => p ?? sight.eye));
      mine.forEach((id, i) => { if (at[i] && id !== picked?.id && (up[i] || houseRef.current?.ui?.cutAway(id))) lifted.add(id); });
    }
    // The others have it just over them, so the fitting shows; on a computer beside the shade. Two lamps close together: their marks stand side by side.
    const bare = (id: string) => arranging || id === picked?.id || (!quiet && lifted.has(id));
    const shades = new Map(mine.map((id) => [id, quiet ? shadePx(plan.fixtures.find((f) => f.id === id), seen[id]!.at, sight) : { half: 8, long: false }]));
    // Which room each spot of the picture shows: the marks and the names stand on their own.
    const map = sight && !arranging && (quiet || !store.get().focusRoom) ? roomsSeen.current(`${W},${H},${JSON.stringify(sight)}`, plan, () => seeRooms(plan, sight, W, H)) : null;
    const fixture = (id: string) => plan.fixtures.find((f) => f.id === id);
    const free = mine.filter((id) => !bare(id));
    const by: Map<string, Pick<MarkSpot, 'dx' | 'dy'> & Partial<MarkSpot>> | null = !quiet ? null : map
      ? signLamps(free.map((id) => ({ id, x: seen[id]!.x, y: seen[id]!.y, half: shades.get(id)!.half, roomId: fixture(id)?.roomId, hidden: lifted.has(id) })), mine.map((id) => ({ id, x: seen[id]!.x, y: seen[id]!.y, half: shades.get(id)!.half, hidden: lifted.has(id) })), map, room.blocks, sides.current)
      : besideLamps(mine.filter((id) => !bare(id)).map((id) => ({ id, x: seen[id]!.x, y: seen[id]!.y, ...shades.get(id)!, hidden: lifted.has(id) })), mine.map((id) => ({ id, x: seen[id]!.x, y: seen[id]!.y, half: shades.get(id)!.half })));
    const wanted = mine.map((id) => ({ id, x: seen[id]!.x + (by?.get(id)?.dx ?? 0), y: seen[id]!.y + (by?.get(id)?.dy ?? (bare(id) ? 0 : -MARK_OVER)) })), only = new Set(picked ? [picked.id] : []);
    const marksAt = arranging ? null : spreadSpots(wanted, quiet && !store.get().focusRoom ? QUIET_GAP : MARK_GAP, undefined, undefined, only);
    const markOf = (id: string) => marksAt?.get(id) ?? seen[id]!;
    // The button lies over the lamp and its small mark both: either can be pressed.
    const spots = mine.map((id) => { const m = markOf(id), a = seen[id]!; const d = Math.hypot(a.x - m.x, a.y - m.y), k = d ? Math.min(0.5, REST / d) : 0; return quiet && !bare(id) ? { id, x: m.x + (a.x - m.x) * k, y: m.y + (a.y - m.y) * k } : { id, x: m.x, y: m.y }; });
    const spread = arranging ? null : spreadSpots(spots, 48, room.lamps, undefined, only);
    const lamps: Lamp[] = [], buttons: { x: number; y: number }[] = [];
    for (const id of ids) {
      if (id.startsWith('room:')) continue;
      const el = hotspotRefs.current.get(id)!, a = seen[id];
      if (!a) continue;
      const m = markOf(id);
      const kept = arranging ? nudges.current.get(id) : undefined;
      const at = kept ? { x: a.x + kept.dx, y: a.y + kept.dy } : spread?.get(id) ?? m;
      if (!arranging) nudges.current.set(id, { dx: at.x - a.x, dy: at.y - a.y });
      // Behind the open panel a lamp can't be seen or pressed, so the keyboard doesn't stop at it either. Never the picked one.
      const k = arranging || el.getAttribute('aria-pressed') === 'true' ? null : room.panel;
      const own = alone(id), shows = own && !within.has(id) && a.visible && !(k && at.x > k.l + 8 && at.x < k.r - 8 && at.y > k.t + 8 && at.y < k.b - 8);
      if (shows) buttons.push(at);
      if (shows && quiet && id !== picked?.id) lamps.push({ x: m.x, y: m.y, r: QUIET_CLEAR }, { x: at.x, y: at.y, r: 15 }, { x: a.x, y: a.y, r: shades.get(id)?.half ?? 8 });
      else if (shows) lamps.push({ x: m.x, y: m.y, r: LAMP_CLEAR }, { x: a.x, y: a.y, r: lifted.has(id) ? LAMP_CLEAR : 8 });
      // From far away: no button, but a name keeps off a lamp that shines where it can.
      else if (a.visible && !own && el.dataset.on === 'true') lamps.push({ x: a.x, y: a.y, r: 12, soft: true });
      // On quarters of a pixel, which the browser keeps exactly.
      el.style.transform = `translate3d(${Math.round(at.x * 4) / 4}px, ${Math.round(at.y * 4) / 4}px, 0)`;
      const more = groups.get(id)?.length ?? 0;
      if (more) { el.dataset.group = String(more + 1); el.style.setProperty('--n', String(more + 1)); el.setAttribute('aria-description', `${more + 1} lamps close together: opens their room`); }
      else if (el.dataset.group) { delete el.dataset.group; el.removeAttribute('aria-description'); }
      el.dataset.offscreen = String(!shows);
      el.style.visibility = shows ? '' : 'hidden';
      const dx = m.x - at.x, dy = m.y - at.y;
      // Only the button makes room for its neighbours: what is drawn stays on the lamp itself.
      el.style.setProperty('--ox', !arranging && id !== picked?.id ? `${dx.toFixed(1)}px` : '0px');
      el.style.setProperty('--oy', !arranging && id !== picked?.id ? `${dy.toFixed(1)}px` : '0px');
      // Which way it grows: away from its lamp, which stays in sight.
      const go = by?.get(id);
      const away = go ? Math.hypot(go.dx, go.dy) || 1 : 1;
      el.style.setProperty('--gx', go ? (go.dx / away).toFixed(2) : '0');
      el.style.setProperty('--gy', go ? (go.dy / away).toFixed(2) : '0');
      // Its stem goes from where the mark is drawn to the edge of the shade.
      const gap = go?.stem ? Math.hypot(a.x - m.x, a.y - m.y) - ((shades.get(id)?.half ?? 0) - 2) : 0;
      el.toggleAttribute('data-stem', gap > 11);
      if (gap > 11) { el.style.setProperty('--stem', `${gap.toFixed(1)}px`); el.style.setProperty('--stem-turn', `${Math.atan2(a.y - m.y, a.x - m.x).toFixed(3)}rad`); }
      if (shows) drawn.current.set(id, m); else drawn.current.delete(id);
    }
    // The lamp being changed is what you look at: no name lies on its shade, its pole or its foot. The pole of any other standing lamp too.
    if (sight) for (const id of drawn.current.keys()) {
      const f = fixture(id), a = seen[id]!, mine = id === picked?.id;
      if (!mine && (f?.kind !== 'floor_lamp' || lifted.has(id))) continue;
      const [fx, fy] = f?.kind === 'floor_lamp' ? spotOf(sight, [f.position[0], 0, f.position[2]]) : [a.x, a.y], n = Math.ceil(Math.hypot(fx - a.x, fy - a.y) / 12) || 1;
      for (let k = 0; k <= n; k++) lamps.push({ x: a.x + ((fx - a.x) * k) / n, y: a.y + ((fy - a.y) * k) / n, r: mine ? 26 : 8 });
    }
    // Then the names: each on its own room as it is seen from here, or beside the home with a line to it (lib/room-sight.ts).
    const names = ids.filter((id) => id.startsWith('room:') && seen[id]).map((id) => {
      const [pill, h] = pillSize(hotspotRefs.current.get(id)!), key = pill && keyRefs.current.has(id.slice(5)) ? KEY_OUT : 0, w = pill + key;
      // In its smaller letters on a small screen (home.css [data-less]): 12 px instead of 13, with the same air round them. On a computer it looks the same and only stands a little nearer to a wall or a lamp.
      return { id, x: seen[id]!.x, y: seen[id]!.y, w, h, key, less: small ? { w: Math.ceil((pill - 12) * LESS) + 12 + key, h: Math.ceil((h - 2) * LESS) + 2 } : { w: w - 8, h: h - 2 } };
    });
    const shown = names.filter((n) => seen[n.id]!.visible && n.w > 0);
    // The names of the picked lamp and of those in the chosen room stand beside their lamps; the rooms' names keep off them.
    const chosen = store.get().focusRoom, blocks = [...room.blocks];
    const named = arranging ? [] : ids.filter((id) => drawn.current.has(id) && (id === picked?.id || (!!chosen && plan.fixtures.find((f) => f.id === id)?.roomId === chosen)))
      .sort((a, b) => Number(b === picked?.id) - Number(a === picked?.id));
    const tags = tagLamps(named.flatMap((id) => {
      const label = hotspotRefs.current.get(id)!.querySelector<HTMLElement>('.hotspot-label'), [w, h] = label ? labelSize(label) : [0, 0];
      return w ? [{ id, ...drawn.current.get(id)!, w, h }] : [];
    }), [...drawn.current].map(([id, p]) => ({ id, ...p })), room.blocks, room.names);
    for (const id of ids) if (!id.startsWith('room:')) {
      const el = hotspotRefs.current.get(id)!, t = tags.get(id), p = drawn.current.get(id), at = spread?.get(id), says = !!t && !!p && !!at && (t.clear || id === picked?.id);
      if (!says) { el.removeAttribute('data-tag'); continue; }
      el.dataset.tag = t.side;
      el.style.setProperty('--tx', `${(p.x - at.x + t.dx).toFixed(1)}px`);
      el.style.setProperty('--ty', `${(p.y - at.y + t.dy).toFixed(1)}px`);
      const [w, h] = labelSize(el.querySelector<HTMLElement>('.hotspot-label')!), x = p.x + t.dx, y = p.y + t.dy;
      blocks.push({ l: x - w / 2 - 4, r: x + w / 2 + 4, t: y - h / 2 - 4, b: y + h / 2 + 4 });
    }
    const last = settled ? null : steps.current;
    const placed = new Map<string, Stand>();
    if (sight && map && !chosen) {
      const stand = () => standNames(shown.map((n) => ({ ...n, id: n.id.slice(5) })), map, homeOutline(plan, sight), lamps, blocks, room.names, last, true,
        (r, n, taken) => !keyRefs.current.has(n.id) || keysFit(r, buttons, blocks, taken, room.names));
      // At rest most drawings change nothing here (a poll, a lamp's light): the places found last are still right.
      const own = settled ? stood.current(JSON.stringify([shown, lamps, blocks, room.names, buttons, [...keyRefs.current.keys()]]), map, stand) : stand();
      // In a flight a name with no room of its own yet would hang far off on a long line: it comes once the camera has landed.
      const flies = !settled && !!houseRef.current?.ui?.flying?.();
      for (const [id, p] of own) if (!flies || !p.tip) placed.set(`room:${id}`, p);
    } else if (shown.length) {
      // The camera is too low to look into the rooms: beside the middle of each floor (ui/look/places.ts).
      for (const [id, p] of placeNames(shown, lamps, blocks, room.names)) if (p.clear) placed.set(id, { x: p.x, y: p.y, tip: null });
    }
    // The light key at one end of each name; as the home turns it stays at the end it has.
    const wide = (n: (typeof names)[number]) => (placed.get(n.id)?.less ? n.less.w : n.w);
    if (settled) keyEnds.current = new Map([...keySides(shown.flatMap((n) => { const p = placed.get(n.id); return p ? [{ id: n.id, x: p.x, y: p.y, w: wide(n), h: n.h, key: !!n.key }] : []; }), buttons, blocks, room.names)].map(([id, k]) => [id, k.side]));
    for (const n of names) {
      const el = hotspotRefs.current.get(n.id)!, p = placed.get(n.id), id = n.id.slice(5), mid = map?.mid[map.ids.indexOf(id)];
      if (p && mid) steps.current.set(id, { dx: p.x - mid.x, dy: p.y - mid.y, less: p.less });
      const mine = p ?? n, end = n.key ? keyEnds.current.get(n.id) : undefined, way = end === 'left' ? -1 : 1;
      const at = { x: mine.x - (end ? (way * KEY_OUT) / 2 : 0), y: mine.y };
      const key = keyRefs.current.get(id);
      if (key) {
        // Its 48 px begin just inside the plate's end (look/places.ts `keySides`).
        const x = mine.x + way * (wide(n) / 2 - KEY_OUT - KEY_TUCK + KEY_TAP / 2);
        key.toggleAttribute('data-settle', settled);
        key.dataset.end = end ?? '';
        key.style.transform = `translate3d(${settled ? Math.round(x) : x.toFixed(1)}px, ${settled ? Math.round(at.y) : at.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
        key.style.visibility = p && end ? '' : 'hidden';
      }
      if (end) el.dataset.end = end; else delete el.dataset.end;
      el.toggleAttribute('data-settle', settled);
      el.toggleAttribute('data-less', !!p?.less);
      // At rest on whole pixels, so its words are sharp; on the way in between, so it glides.
      const [x, y] = settled ? [Math.round(at.x), Math.round(at.y)] : [at.x.toFixed(1), at.y.toFixed(1)];
      el.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
      el.dataset.offscreen = String(!seen[n.id]!.visible);
      // A name with no free place steps out rather than cover a lamp.
      el.style.visibility = p ? '' : 'hidden';
      setLead(el, p?.tip ? { x: p.tip.x - at.x, y: p.tip.y - at.y } : null);
    }
    clearTimeout(stillTimer.current);
    if (!settled) stillTimer.current = setTimeout(() => placeHotspots(true), STILL_MS);
  }
  useEffect(() => placeHotspots());

  // The top bar wraps to a second row rather than cut anything off: what sits under it follows its height.
  useEffect(() => {
    const bar = topbarRef.current;
    if (!bar || !visible || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement.style;
    const apply = () => {
      const pad = parseFloat(getComputedStyle(bar).paddingTop) || 0;
      const high = bar.getBoundingClientRect().height, rows = high - pad;
      if (rows <= 0) return;
      // A very small phone held sideways has its keys at both sides (home.css): only the first row counts as a bar.
      const sides = keysAtSides(bar);
      // The Automatic line under the keys is left out: the home stands where it did, and names and lamps step round it.
      const line = bar.querySelector<HTMLElement>(':scope > .auto-line'), top = bar.firstElementChild as HTMLElement | null;
      const extra = line && top && line.offsetHeight && line.offsetTop > top.offsetTop ? line.offsetHeight + 8 : 0;
      houseRef.current?.ui.bar(sides ? -1 : high - extra);
      root.setProperty('--topbar-h', `${Math.round(12 + (sides ? 48 : rows))}px`);
      root.setProperty('--below-bar', 'calc(var(--safe-t) + var(--topbar-h) + 8px)');
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(bar);
    return () => { ro.disconnect(); root.removeProperty('--topbar-h'); root.removeProperty('--below-bar'); };
  }, [visible, ready]);

  // Leaving the tour puts the keyboard back on the Tour button, or on More, which holds it on a phone (docs/TOUR.md "Controls").
  const wasTouring = useRef(touring);
  useEffect(() => {
    if (wasTouring.current && !touring) requestAnimationFrame(() => tourRef.current?.focus({ preventScroll: true }));
    wasTouring.current = touring;
  }, [touring]);

  // ----- derived -----
  const glow = useGlow();
  // An open panel never covers the home: the home steps aside (docs/LOOK.md "The home makes room"). While you move
  // things it stands still, so a lamp never slips away from under your finger.
  const selectedFixture = selection?.kind === 'light' ? lampOf(layout.fixtures, selection.id)?.id ?? null : null;
  useHomeMakesRoom(houseRef, hostRef, anchorsRef, {
    on: visible && ready && !touring && !intro && !walking, lamp: selection?.kind === 'light' && !editMode ? selectedFixture ?? '' : null, room: roomPlate, view,
    lampRoom: layout.fixtures.find((f) => f.id === selectedFixture)?.roomId ?? null,
  });
  // The lamp being changed lights its room as strongly as the eye needs to see it, by day too (engine ui.lamp).
  useEffect(() => { houseRef.current?.ui?.lamp(editMode || touring ? null : selectedFixture); }, [selectedFixture, editMode, touring, ready]);
  const hueFocus = focusRoom ? store.hueRoomFor(focusRoom) : null;
  const focusName = focusRoom ? layout.rooms.find((r) => r.id === focusRoom)?.name : null;
  const scenes = store.scenes;
  const active = useMemo(() => (home ? activeScene(scenes, meant!, hueFocus) : null), [home, pending, scenes, hueFocus]);
  // The shelf keeps the seven and the owner's own (SPEC 5); another ready-made one joins them while it is on.
  // Fireplace and Candle night stand there where a lamp can play them, before "All off", which ends the row.
  // Not on a screen too low for the row's pictures (`shelfCards`): there they would push "All off" out of sight. A room and the Scenes page have them.
  const low = useMediaQuery('(max-height: 500px)'), plays = !low && !!home?.lights.some((l) => l.effects?.length);
  const shelfScenes = useMemo(() => {
    const lamps = plays ? store.get().home?.lights ?? [] : [], moving = scenes.filter((s) => canPlay(s.id, lamps));
    return scenes.flatMap((s) => (s.id === 'off' ? [...moving, s] : moving.includes(s) || (isExtraScene(s.id) && s.id !== active) ? [] : [s]));
  }, [scenes, active, plays, store]);
  const selectedLight = selection?.kind === 'light' ? selection.id : null;

  const notLinked = hueNotLinked({ mode, status, home });
  const fixtures = editMode ? layout.fixtures : notLinked ? [] : layout.fixtures.filter((f) => f.hueLightId);
  const noLamps = mode === 'hue' && !!home && home.lights.length === 0;
  // Lamps exist but the model can't show them: no walls drawn, or no lamp put on the plan yet. Without a
  // note the owner sees only an empty grid (PRODUCT.md: the home is the interface).
  const notDrawn = layout.walls.length === 0;
  const unplaced = !!home && !notLinked && !noLamps && (notDrawn || !layout.fixtures.some((f) => f.hueLightId));
  // Some lamps or all of them have no place on the plan (docs/LAYOUT-EDITOR.md "Lamps that are not on the plan").
  const missing = useMissingLamps();
  const wrong = useWrongRooms();
  /** Lights connected and still the example home on screen: Home says so once (docs/LAYOUT-EDITOR.md). */
  const connectedHome = useApp((s) => (s.mode === 'hue' ? s.status === 'ready' : !!store.provider.fresh && !!s.me?.hue.linked));
  const exampleAway = useApp((s) => s.lampsAway.includes(EXAMPLE_AWAY));
  const exampleHome = useMemo(() => connectedHome && !exampleAway && !!home?.lights.length && isSampleHome(layout, home), [connectedHome, exampleAway, home, layout]);
  const [making, setMaking] = useState(false);
  const fromHueRooms = async () => {
    setMaking(true);
    if (await store.makeRoomsFromHue(window.innerHeight > window.innerWidth)) playSound('success');
    setMaking(false);
  };
  // Why there are no lamps at all: Hue's side let go of Lumen, or the bridge did not answer at the start.
  const lampsLost = useApp((s) => s.lampsLost);
  const bridgeSilent = useApp((s) => s.bridgeSilent);
  // Focused on a model room that no Hue room is linked to: a scene here would hit the whole home.
  const unlinkedFocus = !!focusRoom && !!home && !notLinked && !hueFocus;
  // Walking keeps the scene bar (docs/WALK.md); in an unlinked room its scenes change the whole home.
  /** In the room picked, or where you stand, this scene leaves every lamp off. */
  const darkHere = (s: (typeof scenes)[number]) => !!home && !!hueFocus && s.id !== 'off' && goesDark(s, home, hueFocus);
  /** It has no lamp here and it is dark already, so its key could do nothing: it lies pressed in and says so. */
  const idleHere = (s: (typeof scenes)[number]) => !!home && !!hueFocus && nothingToDo(s, meant!, hueFocus);
  // Their pictures wait for each other and come in together, the chosen one made first; where none can be taken nothing waits.
  // After three seconds in a room nobody waits any longer: what is there is shown, and the rest follow one by one.
  const [waited, setWaited] = useState<string | null>(null), standsIn = isWalking && visible ? focusRoom : null;
  useEffect(() => { setWaited(null); if (!standsIn) return; const t = setTimeout(() => setWaited(standsIn), 3000); return () => clearTimeout(t); }, [standsIn]);
  const picturesComing = usePhotosComing(isWalking && visible ? shelfScenes.filter((s) => !darkHere(s)).map((s) => photoName({ kind: 'scene', id: s.id })) : []) && waited !== standsIn;
  useEffect(() => { preferPhoto(active ? photoName({ kind: 'scene', id: active }) : null); }, [active]);
  const scenesHere = !unlinkedFocus || isWalking;
  // Walking on a phone held upright the shelf is folded into one button, so the room fills the screen (docs/WALK.md "On a phone").
  const tallPhone = useTallPhone(), [shelfOpen, setShelfOpen] = useState(false), folds = isWalking && tallPhone, shelf = !folds || shelfOpen;
  /** A phone held upright, not walking: one bar, and the rest behind its keys (ui/home/CalmBar.tsx). */
  const calm = tallPhone && !walking && !editMode;
  // How many whole pictures the shelf has room for; it is measured again when a panel opens beside it.
  const [cards, setCards] = useState(0), wrapWatch = useRef<ResizeObserver | null>(null), sceneCount = shelfScenes.length;
  const wrapEl = useRef<HTMLDivElement | null>(null);
  const measureShelf = () => { if (wrapEl.current) setCards(shelfCards(wrapEl.current.clientWidth, sceneCount, window.innerHeight)); };
  const measureRef = useRef(measureShelf);
  measureRef.current = measureShelf;
  useLayoutEffect(() => measureRef.current(), [sceneCount]);
  const wrapRef = useRef((el: HTMLDivElement | null) => {
    wrapWatch.current?.disconnect();
    wrapEl.current = el;
    if (!el) return;
    measureRef.current();
    if (typeof ResizeObserver === 'undefined') return;
    wrapWatch.current = new ResizeObserver(() => measureRef.current());
    wrapWatch.current.observe(el);
  }).current;
  // The scene highlight slides to the chosen scene and takes on its colour (docs/MOTION.md).
  const barShown = !selectedLight && !editMode && !notLinked && !noLamps && scenesHere;
  // The owner's buttons over the shelf are kept free of the home too (--row-h, styles/home.css: none on a phone held
  // sideways). Walking, moving things or with a panel open the camera is elsewhere, so what was told last stands.
  const rowStands = !walking && !editMode && !selection && !focusRoom;
  useEffect(() => {
    const stage = hostRef.current?.parentElement;
    if (!stage || !visible || !rowStands) return;
    const tell = () => houseRef.current?.ui?.row?.(parseFloat(getComputedStyle(stage).getPropertyValue('--row-h')) || 0);
    tell();
    window.addEventListener('resize', tell);
    return () => window.removeEventListener('resize', tell);
  }, [visible, ready, rowStands, barShown, home, prefsStatus]); // the row comes with the saved buttons, after the home

  const [sceneRef, sceneBox, sceneStill] = useIndicator<HTMLDivElement>(`${barShown && !intro && !touring}|${active}|${visible}|${shelf}|${cards}`);
  // The chosen scene is always wholly in sight: the row slides to it (docs/LOOK.md "The shelf").
  useEffect(() => {
    const row = sceneRef.current;
    if (!row) return;
    const on = row.querySelector<HTMLElement>(':scope > [aria-pressed="true"]');
    if (on && row.scrollWidth > row.clientWidth) row.scrollTo({ left: on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2, behavior: sceneStill || matchesNow('(prefers-reduced-motion: reduce)') ? 'instant' : 'smooth' });
    markMore(row);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => markMore(row));
    ro.observe(row);
    return () => ro.disconnect();
  }, [barShown, active, visible, isWalking, shelfScenes, shelf, cards]);
  const walkName = walking?.outside ? 'Outside' : walking ? layout.rooms.find((r) => r.id === (walking.roomId ?? focusRoom))?.name ?? 'Your home' : null;
  const lights = { home, pending, failed: failedLights };
  /** A lamp over all its bulbs: on when any is, showing the brightest one's light, under its own name or the first one's. */
  const lampView = (f: (typeof layout.fixtures)[number]) => {
    const all = bulbsOf(f).flatMap((id) => viewLight(lights, id) ?? []);
    const first = all[0];
    if (!first) return null;
    const lit = all.filter((v) => v.shown.on && v.light.reachable);
    const label = joinedName(f) ?? first.light.name;
    const best = lit.length ? lit.reduce((a, b) => (b.shown.brightness > a.shown.brightness ? b : a)) : first;
    return {
      name: all.length > 1 ? `${label}, ${manyWords(f, all.length)}` : label, label, room: first.room,
      shown: best.shown, on: lit.length > 0, reachable: all.some((v) => v.light.reachable), state: all.find((v) => v.state !== 'ok')?.state ?? first.state,
    };
  };
  /** How many lamps are on in a room. */
  const litIn = (roomId: string) => (notLinked ? 0 : layout.fixtures.filter((f) => {
    return f.roomId === roomId && !!lampView(f)?.on;
  }).length);
  /** A room's lamps as one, for the key at its name: those of its Hue room, or else the lamps that stand in it. Null with none that answers. */
  const roomLight = (roomId: string) => {
    if (notLinked || !home) return null;
    const hue = store.hueRoomFor(roomId), ids = home.rooms.find((r) => r.id === hue)?.lightIds ?? [];
    const own = ids.length ? ids : roomLampIds(layout, home, roomId);
    const views = own.flatMap((id) => viewLight(lights, id) ?? []).filter((v) => v.light.reachable);
    return views.length ? { hue: ids.length ? hue : null, ids: views.map((v) => v.light.id), lit: views.find((v) => v.shown.on) ?? null } : null;
  };
  const switchRoom = (name: string, room: NonNullable<ReturnType<typeof roomLight>>) => {
    const on = !room.lit;
    if (room.hue) store.setRoomOn(room.hue, on);
    else store.setLamps(Object.fromEntries(room.ids.map((id) => [id, { on }])));
    noteUndo(changeWords(name, { on }));
  };
  const aimFixture = walking && aimId ? layout.fixtures.find((f) => f.id === aimId) : null;
  const aimView = aimFixture && !notLinked ? lampView(aimFixture) : null;
  const aim = aimView ? { name: aimView.name, on: aimView.on, reachable: aimView.reachable, pending: aimView.state === 'pending' } : null;
  const inBuilding = view === 'building';
  // The Your home button can mount after the engine's last anchors (a still camera sends no more): place it now.
  // The sun's line may come or grow after the camera came to rest: what stands in the way is read again.
  useLayoutEffect(() => { if (inBuilding) { roomFor.current = null; placeHomeButton(); } }, [inBuilding, marked, sunView]);
  const credit = !layout.building ? ''
    : mode === 'demo' ? 'A made-up building (demo)'
    : [photoShown && IMAGERY_CREDIT, layout.building.osmId && OUTLINE_CREDIT, ...streetCredits].filter(Boolean).join(' · ');
  // "Walk outside" stands over the shelf, what is said over it, and the credit (styles/home.css "Walk outside").
  const showsWalkOut = inBuilding && outsideReady && !walking && !failed && !editMode && !touring && !intro && !selectedLight;
  useLayoutEffect(() => {
    const key = walkOutRef.current, stage = key?.parentElement;
    if (!key || !stage) return;
    const under = [...stage.querySelectorAll<HTMLElement>(':scope > .scenebar-wrap, :scope > .building-credit')];
    const place = () => {
      const tops = under.map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0).map((r) => r.top);
      // Never up into the keys at the top, however much is said over the shelf.
      if (tops.length) key.style.bottom = `min(${Math.round(stage.getBoundingClientRect().bottom - Math.min(...tops) + 8)}px, calc(100% - var(--below-bar) - 56px))`;
      // What comes up over the page (the install card, the update note, Undo) stands over the key (styles/home.css).
      stage.parentElement?.style.setProperty('--over-walk-out', `${Math.round(stage.getBoundingClientRect().bottom - key.getBoundingClientRect().top + 8)}px`);
      placeHomeButton(); // the Your home sign keeps off it
    };
    place();
    const gone = () => { stage.parentElement?.style.removeProperty('--over-walk-out'); };
    if (typeof ResizeObserver !== 'function') return gone;
    const sizes = new ResizeObserver(place);
    for (const e of [stage, ...under]) sizes.observe(e);
    return () => { sizes.disconnect(); gone(); };
  }, [showsWalkOut, credit]);
  const canWalk = !!focusName && !failed && !editMode && !walking && !notDrawn;
  const canTour = !editMode && !failed && tourRooms(layout).length > 0;
  /** The way into the home tour (docs/TOUR.md "What the owner sees"); the keyboard comes back here after it. */
  const startTour = () => { store.select(null); enterTour(navigate); };
  const tourChip = (
    <button ref={tourRef} className="chip glass labelled tour-chip" onClick={startTour}
      aria-label="Take a tour of your home" title="Take a tour of your home">
      <Play size={20} strokeWidth={1.8} aria-hidden="true" /><span className="chip-text">Tour</span>
    </button>
  );
  const arrange = () => { store.setEditMode(!editMode); store.select(null); };
  const wholeHome = () => { store.setFocusRoom(null); houseRef.current?.resetView(); };
  const wholeBuilding = () => { store.setFocusRoom(null); houseRef.current?.showBuilding(); };
  /** Inside or outside, one switch on a computer; on a small screen two keys with the same words. */
  const switches = useMediaQuery('(min-width: 768px) and (min-height: 501px)');
  const viewKeys = (cls: string) => (
    <>
      <button className={cls} aria-pressed={!inBuilding} title="All your rooms" onClick={inBuilding ? () => houseRef.current?.goInside() : wholeHome}
        aria-label={inBuilding ? 'Go inside your home' : 'Inside: show the whole home'}>
        <HouseIcon size={20} strokeWidth={1.8} aria-hidden="true" /><span className="chip-text">Inside</span>
      </button>
      {layout.building && (
        <button className={`${cls} whole-building`} aria-pressed={inBuilding} title="Your building, from the street" onClick={wholeBuilding}
          aria-label="Outside: show the whole building">
          <Building2 size={20} strokeWidth={1.8} aria-hidden="true" /><span className="chip-text">Outside</span>
        </button>
      )}
    </>
  );
  const statusTone = mode === 'demo' ? 'demo' : notLinked ? 'idle' : Object.keys(failedLights).length ? 'bad' : 'ok';
  const statusFull = mode === 'demo' ? 'Demo home' : notLinked ? 'Not connected' : home?.bridge?.name?.trim() || 'Hue Bridge';
  // A long bridge name would crowd the bar: the chip says "Hue Bridge", the full name is in its label.
  // On a phone held upright one short word, whole, is all there is room for.
  const statusText = tallPhone ? (mode === 'demo' ? 'Demo' : notLinked ? 'Connect' : 'Hue') : statusFull.length > BRIDGE_NAME_MAX ? 'Hue Bridge' : statusFull;

  // ----- edit-mode dragging on the hotspot itself -----
  const dragRef = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null);
  const onHotDown = (e: RPointerEvent<HTMLButtonElement>, fixtureId: string) => {
    if (!editMode) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { id: fixtureId, x: e.clientX, y: e.clientY, moved: false };
    houseRef.current?.beginDrag(fixtureId, e.clientX, e.clientY);
  };
  const onHotMove = (e: RPointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d) return;
    // Jitter during a tap is not a drag.
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < DRAG_THRESHOLD) return;
    d.moved = true;
    houseRef.current?.dragTo(e.clientX, e.clientY);
  };
  const onHotUp = () => {
    if (!dragRef.current) return;
    houseRef.current?.endDrag();
    setTimeout(() => { dragRef.current = null; }, 0);
  };

  /** One scene as a key, on the shelf and in a phone's sheet. */
  const sceneKey = (s: (typeof shelfScenes)[number]) => (
      <button key={s.id} className="scene-chip" aria-pressed={active === s.id} aria-disabled={idleHere(s) || undefined} aria-description={idleHere(s) ? 'There is no lamp for it in this room' : darkHere(s) ? 'The lights in this room go off' : undefined} onClick={() => {
        if (idleHere(s)) return;
        store.applyScene(s.id, hueFocus);
        const where = hueFocus ? focusName ?? null : null;
        noteUndo(s.id === 'off' ? changeWords(where, { on: false }) : `${s.name} is on.`);
      }}>
        {darkHere(s)
          // A scene that leaves this room dark: the room with its lamps off, which is the picture All off has already.
          ? <Photo className="photo-mood" of={{ kind: 'scene', id: 'off' }} light={DARK} ask={visible} wait={picturesComing}><SceneMark scene={s} dark none={idleHere(s)} /></Photo>
          : <Photo of={{ kind: 'scene', id: s.id }} aim={() => sceneAim(layout, s.id, focusRoom)} light={s.swatch} ask={visible} wait={picturesComing}><SceneMark scene={s} dark={false} /></Photo>}
        {active === s.id && <span className="scene-tick" aria-hidden="true"><Check size={14} strokeWidth={3} /></span>}
        <span className="scene-chip-name">{s.name}{walking && darkHere(s) && <span className="scene-chip-dark" aria-hidden="true">{idleHere(s) ? 'No lamp for it' : 'Lights go off'}</span>}</span>
      </button>
    );

  /** The rooms of the plan where a lamp plays a candle or a fire: their names carry a small flame. */
  const burning = new Set(fixtures.filter((f) => bulbsOf(f).some((id) => {
    const l = home?.lights.find((x) => x.id === id), way = l && movingOf(l)?.look.way;
    return way === 'flame' || way === 'embers';
  })).map((f) => f.roomId));

  return (
    <div className="stage" data-calm={calm || undefined} data-cinema={touring || intro || undefined} data-panel={!!(selectedLight || roomPlate || piece) || undefined} data-tod={sunView?.mood ?? timeOfDay} data-live={!!sunView} data-focus={!!focusRoom} data-walk={!!walking} data-outside={walking?.outside || undefined} data-shelf={folds ? (shelf ? 'open' : 'folded') : undefined} data-view={view} data-tour={touring || undefined} hidden={!visible} aria-label="Your home in 3D">
      <div className="canvas-host" ref={hostRef} onAnimationEnd={(e) => { if ((e.target as Element).tagName === 'CANVAS') e.currentTarget.dataset.drawn = ''; }} />
      {failed && (
        <div className="stage-fallback">
          <div className="empty-note glass" role="status" data-testid="home-no-3d" style={{ justifyItems: 'center', textWrap: 'balance' }}>
            <strong>{failed === 'load' ? 'Your 3D home did not load' : 'This browser can’t show your home in 3D'}</strong>
            <span>{failed === 'load' ? 'Check the internet, then load the page again. ' : ''}All your lamps are in Rooms. You can turn them on and off there.</span>
            <div className="empty-note-actions"><button className="btn primary large" onClick={() => navigate('/rooms')}>Open Rooms</button></div>
          </div>
        </div>
      )}

      {/* On the way in it goes along as a mark, no longer a button, until the home lies open. */}
      {marked && !touring && !walking && (
        <div className="overlay">
          <button ref={homeButtonRef} className="room-tag building-home" style={{ visibility: 'hidden' }} disabled={!inBuilding} aria-hidden={!inBuilding || undefined} onClick={() => houseRef.current?.goInside()}>
            <i className="lead" aria-hidden="true" /><span className="room-tag-pill">Your home</span>
          </button>
        </div>
      )}

      {!failed && <div className="overlay" hidden={!!walking || inBuilding || touring || intro}>
        {!editMode && layout.rooms.map((r) => {
          const on = litIn(r.id), light = roomLight(r.id), fire = burning.has(r.id);
          return (
          <Fragment key={r.id}>
          <button
            className="room-tag" data-hidden={!!focusRoom} aria-description={on ? `${on} ${on === 1 ? 'lamp' : 'lamps'} on${fire ? ', moving like a flame' : ''}` : undefined}
            ref={(el) => { if (el) hotspotRefs.current.set(`room:${r.id}`, el); else hotspotRefs.current.delete(`room:${r.id}`); }}
            onClick={() => store.setFocusRoom(r.id)}
          >
            <i className="lead" aria-hidden="true" /><span className="room-tag-pill">{fire && <i className="tag-fire" aria-hidden="true"><Flame size={14} strokeWidth={2.4} /></i>}{on > 0 && !light && <i className="tag-lit" aria-hidden="true"><Lightbulb size={12} strokeWidth={2.4} /></i>}{r.name}</span>
          </button>
          {light && (
            <button
              type="button" className="room-key" role="switch" aria-checked={!!light.lit} aria-label={`${r.name} lights`} title={`${r.name}: ${light.lit ? 'turn off' : 'turn on'}`}
              data-hidden={!!focusRoom} style={{ visibility: 'hidden' }}
              ref={(el) => { if (el) keyRefs.current.set(r.id, el); else keyRefs.current.delete(r.id); }}
              onClick={() => switchRoom(r.name, light)}
            >
              <Opal className="sign room-key-cap" on={!!light.lit} glow={light.lit ? glow(light.lit.shown) : undefined}><Power size={14} strokeWidth={2.6} /></Opal>
            </button>
          )}
          </Fragment>
          );
        })}

        {fixtures.map((f) => {
          const v = lampView(f);
          const chosen = !!selectedLight && bulbsOf(f).includes(selectedLight);
          const dim = !!focusRoom && f.roomId !== focusRoom;
          const on = !!v?.on;
          const lit = ignite(f.id, on);
          const plays = v ? movingOf({ on, reachable: v.reachable, effect: v.shown.effect }) : null, flames = plays?.look.way === 'flame' || plays?.look.way === 'embers';
          return (
            <button
              key={f.id}
              className="hotspot"
              data-fixture={f.id}
              ref={(el) => { if (el) hotspotRefs.current.set(f.id, el); else hotspotRefs.current.delete(f.id); }}
              data-on={on}
              data-state={v?.state ?? 'ok'}
              data-dim={dim}
              data-near={(!!focusRoom && f.roomId === focusRoom && (switches || !selectedLight)) || undefined}
              data-edit={editMode}
              aria-pressed={chosen}
              aria-label={v ? `${v.name}, ${v.room?.name ?? ''}, ${on ? `on ${Math.round(v.shown.brightness)} %` : 'off'}` : 'Unlinked lamp'}
              style={on ? glow(v!.shown) : undefined}
              onPointerDown={(e) => onHotDown(e, f.id)}
              onPointerMove={onHotMove}
              onPointerUp={onHotUp}
              onPointerCancel={onHotUp}
              onClick={(e) => {
                if (dragRef.current?.moved) return;
                if (e.currentTarget.dataset.group && f.roomId) { store.setFocusRoom(f.roomId); return; }
                const other = pressedMark(e, f.id);
                if (other) { store.select(lampOf(layout.fixtures, other)?.id === selectedFixture ? null : { kind: 'light', id: other }); return; }
                if (f.hueLightId) store.select(chosen ? null : { kind: 'light', id: f.hueLightId });
              }}
            >
              {lit > 0 && <span key={lit} className="hotspot-bloom" aria-hidden="true" onAnimationEnd={doneOnce} />}
              <Opal className={`hotspot-dot${plays ? ' moves' : ''}`} on={on}>{flames ? <Flame size={18} strokeWidth={2.4} aria-hidden="true" data-sign="flame" /> : <LampSign kind={f.kind} />}</Opal>
              {v && <span className="hotspot-label">{v.label}</span>}
            </button>
          );
        })}
      </div>}

      <div className="topbar" ref={topbarRef} hidden={touring || intro}>
        {/* Looks like a button, so it is one: it opens the lights settings (how Lumen is connected). */}
        {(!calm || statusTone !== 'ok') && <button className="chip glass status" data-tone={statusTone} title={statusFull} data-label={statusFull}
          onClick={() => navigate('/settings/lights')}>
          <span className="status-dot" aria-hidden="true" />
          <span className="chip-text" aria-hidden={statusText !== statusFull || undefined}>{statusText}</span>
          {statusText !== statusFull && <span className="sr-only">{statusFull}</span>}
        </button>}
        {walking ? (
          <>
            <div className="chip glass walk-room">
              <Footprints size={20} strokeWidth={1.8} aria-hidden="true" /><span className="chip-text" role="status">{walkName}</span>
              {tallPhone && !walking.outside && <WalkMini house={houseRef.current} here={walkName ?? ''} open={mapOpen} onOpen={() => setMapOpen(!mapOpen)} />}
            </div>
            <span className="spacer" />
            <TimeOfDayMenu view={sunView} />
            <button className="chip glass labelled walk-leave" onClick={() => houseRef.current?.leaveWalk()} aria-label={walking.outside ? 'Leave and go back to the outside view' : 'Leave and see the whole room'} title="Leave (Esc)">
              <LogOut size={20} strokeWidth={1.8} aria-hidden="true" /><span className="chip-text">Leave</span>
            </button>
          </>
        ) : inBuilding ? (
          <>
            <SetupChip />
            {!calm && <GetAppChip />}
            <span className="spacer" />
            {!calm && <TimeOfDayMenu view={sunView} />}
            <div className="views">
              {canTour && !calm && tourChip}
              {switches ? <div className="view-switch" role="group" aria-label="What you see">{viewKeys('view-key')}</div> : (
                <button className="chip glass labelled go-inside" onClick={() => houseRef.current?.goInside()} aria-label="Go inside your home">
                  <DoorOpen size={20} strokeWidth={1.8} aria-hidden="true" /><span className="chip-text">Go inside</span>
                </button>
              )}
            </div>
          </>
        ) : <>
        <SetupChip />
        {!calm && <GetAppChip />}
        {focusName && !roomShown && (
          <button className="chip glass focus-chip" onClick={() => store.setFocusRoom(null)} aria-label={`Leave ${focusName}`}>
            <span className="chip-text">{focusName}</span> <X size={18} aria-hidden="true" />
          </button>
        )}
        <span className="spacer" />
        {!calm && <TimeOfDayMenu view={sunView} />}
        {canWalk && !roomShown && (
          <button ref={walkInRef} className="chip glass labelled walk-in" onClick={(e) => { if (focusRoom) houseRef.current?.walk(focusRoom, undefined, (e.nativeEvent as PointerEvent).pointerType); }}
            title={`Walk around ${focusName} (or double-tap a room)`} aria-label={`Walk around ${focusName}`}>
            <Footprints size={20} strokeWidth={1.8} aria-hidden="true" /><span className="chip-text">Walk in</span>
          </button>
        )}
        {/* The keys for the view itself; a phone held upright has them under More (CalmBar), and these two while you move things. */}
        {!failed && !calm && <div className="views" data-fold={tallPhone || undefined}>
          {canTour && tourChip}
          <button
            className="chip glass labelled" aria-pressed={editMode} onClick={arrange}
            title={editMode ? 'Done arranging' : 'Arrange lamps and furniture'} aria-label={editMode ? 'Done arranging' : 'Arrange lamps and furniture'}
          >
            {editMode ? <Check size={20} strokeWidth={1.9} aria-hidden="true" /> : <Hand size={20} strokeWidth={1.8} aria-hidden="true" />}<span className="chip-text">{editMode ? 'Done' : 'Move things'}</span>
          </button>
          {editMode || !layout.building ? (
            <button className="chip glass labelled" onClick={wholeHome} title="All your rooms" aria-label="Show the whole home">
              <HouseIcon size={20} strokeWidth={1.8} aria-hidden="true" /><span className="chip-text">All rooms</span>
            </button>
          ) : switches ? <div className="view-switch" role="group" aria-label="What you see">{viewKeys('view-key')}</div> : viewKeys('chip glass labelled')}
        </div>}
        </>}
        {/* Its own line under the keys, in every view: lamps that follow the day (docs/DAYLIGHT.md). */}
        {!calm && <AutoKey visible={visible} />}
      </div>

      {walking && <WalkHud house={houseRef.current} aim={aim} coarse={coarse} stick={!wallPick} sheet={!!wallPick || !!windowTap} bigMap={mapOpen && tallPhone} onBigMap={() => setMapOpen(false)} room={walkName ?? undefined} outside={walking.outside} />}
      {walking && wallPick && (
        <WallSheet key={`${wallPick.wallIndex}:${wallPick.at.join(',')}`} pick={wallPick} onClose={() => setWallPick(null)} />
      )}
      {walking && windowTap && !wallPick && <WalkWindowCard id={windowTap} onClose={() => setWindowTap(null)} />}

      {showsWalkOut && (
        <button ref={walkOutRef} className="chip glass labelled walk-out" onClick={(e) => { houseRef.current?.walkOutside((e.nativeEvent as PointerEvent).pointerType); }}
          title="Walk outside" aria-label="Walk outside">
          <Footprints size={20} strokeWidth={1.8} aria-hidden="true" /><span className="chip-text">Walk outside</span>
        </button>
      )}
      {inBuilding && credit && !touring && <p ref={keepCreditHeight} className="building-credit">{credit}</p>}

      {intro && houseRef.current && <HomeIntro house={houseRef.current} quality={quality} onDone={() => setIntro(false)} />}
      {roomPlate && (
        <RoomView roomId={roomPlate} walkRef={showWalkRef} onWalk={(id, by) => { houseRef.current?.walk(id, undefined, by); }} />
      )}

      {!calm && !touring && !intro && !roomShown && !selectedLight && !editMode && !walking && live && (sunView ? <SkyReadout view={sunView} /> : !site && <LivePrompt />)}

      {/* A sheet over the 3D view (a lamp's, a wall's) takes the scene bar's place. On the street there is none. */}
      {!touring && !intro && !selectedLight && !walking?.outside && !(walking && wallPick) && (
        <div className="scenebar-wrap" ref={wrapRef}>
          {editMode ? (
            !piece && (
              <p className="scope-note glass wrap arrange-note" role="status" data-bad={why?.ref ? true : undefined}>
                {why ? why.words : overlapping ? 'Red things are inside a wall or each other.' : 'Drag things to where they really are.'}
                {overlapping && !why && <button className="btn" onClick={() => store.tidyLayout()}>Move them out</button>}
                <button className="btn primary" onClick={() => store.setEditMode(false)} aria-label="Stop arranging">Done</button>
              </p>
            )
          ) : notLinked ? null : walking ? (
            unlinkedFocus && shelf && <p ref={keepNoteHeight} className="scope-note glass wrap" role="status">{focusName} isn't linked to a Hue room yet, so scenes change the whole home.</p>
          ) : unlinkedFocus ? (
            <p ref={keepNoteHeight} className="scope-note glass wrap" role="status">
              {focusName} isn't linked to a Hue room yet. Link it in Settings, or
              <button className="scope-link" onClick={() => store.setFocusRoom(null)}>use the whole home</button>
            </p>
          ) : focusName ? (
            <p ref={keepNoteHeight} className="scope-note glass">Scenes change {focusName} only <button onClick={() => store.setFocusRoom(null)} aria-label="Apply scenes to the whole home" className="btn icon ghost"><X size={18} aria-hidden="true" /></button></p>
          ) : null}
          {!editMode && notLinked && (lampsLost ? (
            <div className="empty-note glass" role="status" data-testid="home-lamps-lost">
              <strong>Your lamps were disconnected.</strong>
              <button className="btn primary" onClick={() => navigate('/settings/lights')}>Connect my lights</button>
            </div>
          ) : bridgeSilent ? (
            <div className="empty-note glass" role="status">
              <strong>Your Hue Bridge isn’t answering</strong>
              <span>Check it has power and internet. If it is a new bridge, connect your lights again.</span>
              <div className="empty-note-actions">
                <button className="btn primary" onClick={() => void store.retry()}>Try again</button>
                <button className="btn" onClick={() => navigate('/settings/lights')}>Connect my lights</button>
              </div>
            </div>
          ) : (
            <div className="empty-note glass" role="status">
              <strong>Connect your Hue Bridge</strong>
              <span>Lumen shows and controls your lamps once it can reach your bridge.</span>
              <button className="btn primary" onClick={() => navigate('/settings/lights')}>Go to Settings</button>
            </div>
          ))}
          {!editMode && !notLinked && noLamps && notDrawn && (
            <div className="empty-note glass" role="status" data-testid="home-add-plan">
              <strong>Add your floor plan</strong>
              <span>Add a PDF or a picture of your floor plan. Lumen turns it into your home here, with the same walls and rooms.</span>
              <div className="empty-note-actions">
                <button className="btn primary" onClick={() => navigate('/plan/import')}>Use my own floor plan</button>
                <button className="btn" onClick={() => navigate('/plan')}>Draw my floor plan</button>
                <button className="btn" onClick={() => navigate('/settings/lights')}>Find new lamps</button>
              </div>
              <span>There are no lamps on your bridge yet.</span>
            </div>
          )}
          {!editMode && !notLinked && noLamps && !notDrawn && (
            <div className="empty-note glass" role="status">
              <strong>No lamps on your bridge yet</strong>
              <span>Screw a lamp in, switch it on, then press Find new lamps.</span>
              <button className="btn primary" onClick={() => navigate('/settings/lights')}>Find new lamps</button>
            </div>
          )}
          {/* With no wall, or no room a lamp could be put in yet. */}
          {!editMode && !walking && unplaced && (notDrawn || !layout.rooms.length) && (
            <div className="empty-note glass" role="status" data-testid="home-empty">
              <strong>{notDrawn ? 'Your home isn’t drawn yet' : 'Put your lamps on the plan'}</strong>
              <span>{notDrawn
                ? 'Draw your floor plan, or add a picture of it. Your lamps already work from the lamp list.'
                : 'Your lamps work, but they aren’t on the plan yet. Put them where they really are to see them here.'}</span>
              <div className="empty-note-actions">
                {notDrawn && <button className="btn primary" onClick={() => navigate('/plan/import')}>Use my own floor plan</button>}
                <button className={notDrawn ? 'btn' : 'btn primary'} onClick={() => navigate('/plan')}>{notDrawn ? 'Draw my floor plan' : 'Open the Plan'}</button>
                <button className="btn" onClick={() => navigate('/rooms')}>Use the lamp list</button>
              </div>
            </div>
          )}
          {/* One note at a time: nothing about the street while there is something to say about the home itself. */}
          {ready && !failed && !editMode && !walking && !roomShown && !exampleHome && !unplaced && !notLinked && !noLamps && !missing.shown && !wrong.length && <StreetOffer />}
          {!editMode && !walking && (exampleHome ? (
            <div className="empty-note lamps-bar glass" role="status" data-testid="home-example">
              <strong>This is an example home.</strong>
              <div className="empty-note-actions">
                <button className="btn primary" disabled={making} onClick={() => void fromHueRooms()}>Use my Hue rooms</button>
                <button className="btn" onClick={() => { store.putAwayLamps([EXAMPLE_AWAY]); playSound('success'); }}>Not now</button>
              </div>
            </div>
          ) : (
            // With lamps already on the plan the home works: one slim bar, so it stays in sight.
            <LampsNote lamps={missing} className={unplaced ? 'empty-note glass' : 'empty-note lamps-bar glass'} testId="home-empty">
              {unplaced && <button className="btn" onClick={() => navigate('/rooms')}>Use the lamp list</button>}
            </LampsNote>
          ))}
          {!editMode && !walking && !roomShown && !inBuilding && !notLinked && !exampleHome && !missing.shown && <WrongRoomNote wrong={wrong} onHome />}
          {calm && (
            <CalmBar visible={visible && !touring && !intro} sayAt={topbarRef} moreRef={tourRef} scene={scenes.find((s) => s.id === active)?.name ?? null}
              scenes={!notLinked && !noLamps && scenesHere ? () => shelfScenes.map(sceneKey) : null} view={sunView} outside={inBuilding}
              onOutside={!failed && layout.building ? wholeBuilding : undefined} onInside={() => houseRef.current?.goInside()}
              onHome={!failed && !inBuilding ? wholeHome : undefined} onArrange={!failed && !inBuilding ? arrange : undefined} onTour={canTour ? startTour : undefined} />
          )}
          {!calm && !editMode && !notLinked && !noLamps && scenesHere && (
            <>
            {/* The owner's buttons stand over the shelf (docs/SHORTCUTS.md); walking has its own keys. */}
            {!walking && <ShortcutTiles where="home" active={visible && !touring && !intro} />}
            {shelf && <>
            {walking && !unlinkedFocus && <p className="scene-for plate near">For <span>{walkName}</span></p>}
            <nav className="scenebar plate near" aria-label="Scenes" data-paged={cards ? '' : undefined} style={cards ? { ['--cards' as string]: cards } : undefined}>
                            <div className="scene-row" ref={sceneRef} onScroll={(e) => markMore(e.currentTarget)}>
              <Indicator className="scene-ind" box={sceneBox} still={sceneStill} />
              {shelfScenes.filter((s) => !cards || s.id !== 'off').map(sceneKey)}
              </div>
              <SceneMore row={sceneRef} />
              {/* All off is the one needed most: where not all scenes fit, it has a place of its own and is always in sight. */}
              {!!cards && shelfScenes.filter((s) => s.id === 'off').map(sceneKey)}
            </nav>
            </>}
            {folds && (
              <button className="chip glass walk-scenes" aria-expanded={shelf} onClick={() => setShelfOpen(!shelf)}>
                <LampIcon size={20} strokeWidth={1.8} aria-hidden="true" />
                <span className="walk-scenes-text"><span className="walk-scenes-name">Scenes</span><span className="walk-scenes-now">{[unlinkedFocus ? 'Whole home' : walkName, scenes.find((s) => s.id === active)?.name].filter(Boolean).join(' · ')}</span></span>
                <ChevronUp size={18} strokeWidth={1.8} aria-hidden="true" />
              </button>
            )}
            </>
          )}
        </div>
      )}

      {selectedLight && !touring && !intro && <Inspector key={selectedLight} lightId={selectedLight} onClose={() => store.select(null)} />}
      {editMode && piece && <PieceSheet id={piece} onClose={() => { setPiece(null); store.setPlanSelection(null); }} />}
    </div>
  );
}

/** How wide a scene's picture is at least where not all of them fit, px: on a phone, and on a bigger screen. */
const CARD = [76, 104] as const;
/**
 * How many whole pictures the shelf shows at a time, beside the key to more and All off: 0 when every scene fits, or on a
 * screen too low for pictures (home.css "A phone held sideways").
 */
export function shelfCards(wide: number, scenes: number, high: number): number {
  if (high <= 500 || !wide) return 0;
  const phone = window.innerWidth < 768, room = wide - 2 * (phone ? 12 : 16);
  if (!phone && scenes * 122 + (scenes - 1) * 6 + 16 <= room) return 0;
  return Math.max(2, Math.min(scenes - 1, Math.floor((room - 12 - 52 - (phone ? 62 : 88) + 4) / (CARD[phone ? 0 : 1] + 4))));
}

/** On a phone, beside the scenes: on to the ones that do not fit, and from the last ones back to the first. */
function SceneMore({ row }: { row: RefObject<HTMLDivElement | null> }) {
  const [end, setEnd] = useState(false);
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const look = () => setEnd(el.scrollLeft > 4 && el.scrollLeft >= el.scrollWidth - el.clientWidth - 4);
    look();
    el.addEventListener('scroll', look, { passive: true });
    return () => el.removeEventListener('scroll', look);
  });
  const Arrow = end ? ChevronLeft : ChevronRight;
  return (
    <button type="button" className="scene-more" aria-label={end ? 'Back to the first scenes' : 'More scenes'} title={end ? 'Back to the first scenes' : 'More scenes'}
      onClick={() => { const el = row.current; el?.scrollTo({ left: end ? 0 : el.scrollLeft + el.clientWidth + 4, behavior: matchesNow('(prefers-reduced-motion: reduce)') ? 'instant' : 'smooth' }); }}>
      <Arrow size={24} strokeWidth={2.2} aria-hidden="true" /><span>{end ? 'Back' : 'Next'}</span>
    </button>
  );
}

/**
 * A piece of furniture tapped while arranging in 3D: its sizes, typed exactly, right here; the Plan
 * is one tap away for the rest. The same kind of sheet a lamp gets.
 */
function PieceSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const store = useAppStore();
  const f = useApp((s) => s.layout.furniture.find((x) => x.id === id));
  const why = useWhy(useApp((s) => s.planNote));
  useEscape(onClose);
  if (!f) return null;
  const size = furnitureSize(f);
  const max = LIMITS.size * 100;
  /** False when the app refused or moved it and has said so: the field then says nothing of its own. */
  const edit = (op: Parameters<typeof store.editLayout>[0], o: { coalesceKey?: string }) => {
    const said = store.get().planNote?.n;
    store.editLayout(op, o);
    return store.get().planNote?.n === said;
  };
  const resize = (i: 0 | 1 | 2) => (v: number, o: { coalesceKey?: string }) => edit((l) => {
    const cur = l.furniture.find((x) => x.id === id);
    if (!cur) return l;
    const s = [...furnitureSize(cur)] as [number, number, number];
    s[i] = v;
    return resizeFurniture(l, id, s);
  }, o);
  return (
    <section className="inspector plate near piece-sheet" role="dialog" aria-label={`${furnitureLabel(f.kind)} size`}>
      <div className="insp-head piece-head">
        <h2 className="insp-name">{furnitureLabel(f.kind)}</h2>
      </div>
      <div className="plan-fields">
        <CmField label="Width" value={size[0]} min={1} max={max} onCommit={resize(0)} />
        <CmField label="Depth" value={size[2]} min={1} max={max} onCommit={resize(2)} />
        <CmField label="Height" value={size[1]} min={1} max={max} onCommit={resize(1)} />
        <DegField label="Turned" value={f.rotation ?? 0} onCommit={(v, o) => edit((l) => rotateFurniture(l, id, v), o)} />
      </div>
      {why && <p className="why-line" role="status">{why.words}</p>}
      <div className="insp-foot">
        <button className="btn" onClick={() => { store.setPlanSelection({ type: 'furniture', id }); navigate('/plan'); }}>Open in Plan</button>
        <button className="btn ghost" onClick={onClose}><X size={18} aria-hidden="true" /> Close</button>
      </div>
    </section>
  );
}
