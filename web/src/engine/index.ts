/**
 * The 3D home (CONTRACT.md §6 Engine API): renderer, lights, the sky in both modes (docs/LIVE-SUN.md), lamp fades,
 * camera flights and framing, the building around the home (docs/BUILDING.md), walking inside a room
 * (docs/WALK.md), picking, dragging and taps, the ground grid and the home tour's shots in the blueprint look
 * (docs/TOUR.md "Engine API (CONTRACT v1.18)"). Drawn on demand only.
 */
import * as THREE from 'three';
import type { Furniture, HomeLayout, HomeState, Light, TimeOfDay, WindowViews } from '../../../shared/contract';
import { lightRgb } from '../lib/color';
import { beat, movingOf, tinted, tintOf } from '../lib/moving-light';
import type { FixtureView } from './build';
import { Flame, type Spark } from './light/flame';
import type { StillView } from './light/still';
import { bulbsOf } from '../lib/bulbs';
import { cameraWorld, glideAt, glideBetween, glideLook, sameSide, THIRD, type CameraWorld, type Facing, type Glide, type WalkCamera } from '../lib/third-person';
import { canTouch, REACH } from '../lib/gait';
import { streetWalk, type StreetWalk } from '../lib/street-walk';
import { clampPitch, edgeLook, keysInput, lockedLook, pushOut, standAfter, startSpot, walkRoomAt, walkWorld, WALK, WALK_KEYS, type WalkInput, type WalkWorld } from '../lib/walk';
import { lampBeside, lampsByDot, type Box, type Lamp } from '../lib/walk-aim';
import { floorUnder, type StepFloor } from '../lib/footsteps';
import { OPEN, roomOfWalk, type Sight, type WalkWalls } from '../lib/walk-walls';
import type { GroundPhoto } from '../lib/aerial';
import { buildingHeights } from '../lib/building';
import { seatHome } from '../lib/seat-home';
import { housePoint, seatHouse } from '../lib/house-spec';
import type { StreetSpec } from '../lib/street-spec';
import type { Point } from '../lib/layout-edit';
import { nightAt, nightOf, type ViewSlot } from '../lib/window-views';
import { furnitureSize } from '../lib/catalog';
import { homeBox, labelPoint, roomWalls, tourRooms, WALL_REACH } from '../lib/tour';
import {
  easeInOut as tourEase, azimuthDir, bestAzimuth, blockOccluders, CUT, dollyAmount, dollyAt, eventProgress, fillGlow, maskFeather,
  maskStrength, ownWallCut, frontWallCut, pickPolar, polygonCentre, roomContext, ROOM_PAD, roomAzimuths, roomFramePoints, shotLevel, shotTime, SMALL_ROOM_M2,
  swingGain, unfillGlow, visibleShare, radiusAt, insetRects, stallSkip, typicalFrame, type MaskRect, wallScale, approach, type Block, type Occluder, type TourEvent, type TourInsets, type TourPhase, type TourShot, type TourStartOptions, TOUR_MS,
} from '../lib/tour-shots';
import { WALL_HEIGHT, SHADOW_LAYER, buildCeiling, trimOf, buildShutDoors, disposeObject, wallTop, doorWays } from './build';
import { dressFor, rehearse, roomSkyOn, roomsFit, roomsLoading, startRooms, stopRooms, type RoomHost } from './materials/library';
import {
  buildGroundGrid, buildRing, FOCUS_EDGE, FOCUS_FILL, FOCUS_FLOOR, lookOf, partEdges, setBlueprintStrength, setGlow, setGlowStrength, setLook,
  setWallSpan, wallGhost, wallSpanOf, setBlueprintMask, setBlueprintMaskStrength, setFurnitureStrength, PLAN_FURNITURE, type Look, type WallSpan,
} from './blueprint';
import { BuildingView } from './building';
import { setHouseBounce } from './house/material';
import { flightFloor } from '../lib/facade';
import { flightLens, flightPose, hoverPose, type Pose } from '../lib/flight';
import { compileAndWait, deleteWhenBuilt, Idle, type Compiler } from './compile-wait';
import { SteadyOrbit } from './steady-orbit';
import { aimDown, airInsets, BASE_FOV, boxCorners, centreOn, fitDistance, fitHome, fitUpright, fromStreet, HOLD, holdWhole, homeStance, LOWEST, NEAR, nearFor, roomBox, viewFor, type CameraView, type FitInsets } from './camera-fit';
import { LayoutView, type EngineRef, type TourPart } from './layout-view';
import type { HouseSpec } from '../lib/house-spec';
import { cutEase, flyEase, FLY_MS } from './light/cut';
import { HomeLight } from './light';
import { drawPlain, noCard } from './light/no-card';
import { smallScreen } from './light/pace';
import { rememberUnpack } from './unpack-known';
import { findBacklights, shineBack } from './light/backlight';
import { squeezeFor } from './pictures/squeeze';
import { Mirrors } from './mirrors';
import { slimShadow } from './light/still';
import { fitSunShadow, resolveLiveSky, shadowBiasFor, shadowRadiusFor, type LiveSky, type ResolvedSky } from './sun';
import { WalkOpen } from './walk-open';
import { partsOf, WalkOutline } from './walk-outline';
import { FigureShadow } from './person-shadow';
import { WalkHide } from './walk-hide';
import { CELL, FarShapes } from './lod';
import { outlook } from './sectors';
import { onCeiling } from './furniture/lamps';
import { HomeCut, wholeWalls, type Cuts } from './home-cut';
import { CUT_SHARE } from '../lib/room-sight';
import { PERSON_FILE, WalkRig, type OutdoorPlace, type WalkFigure } from './walk-rig';
import { StreetHost, type StreetWeather } from './street/in-home';
import { WindowViewLayer } from './window-views';
import { createStudio, type Outside, type Studio } from './photo/studio';
import { uiHooks, type UiHooks } from './photo/ui-hooks';

export type { EngineRef } from './layout-view';
export type { LiveSky } from './sun';
export type { GroundPhoto } from '../lib/aerial';
export type { WalkCamera } from '../lib/third-person';
export type { WalkWalls } from '../lib/walk-walls';
export type { WalkFigure } from './walk-rig';
export type { MaskRect, TourEvent, TourInsets, TourPhase, TourShot, TourStartOptions } from '../lib/tour-shots';

export type Quality = 'high' | 'low';
/** The whole building around the home, or the home itself (docs/BUILDING.md). */
export type View = 'building' | 'home';
/** `at`: a lamp's glass in the home, world metres, so its button can come out over a wall in front of it. */
export type Anchor = { x: number; y: number; visible: boolean; at?: [number, number, number]; /** Over the roof: the boxes of what stands on it, px. */ over?: { l: number; t: number; r: number; b: number }[] };
export type EngineEvents = {
  /**
   * A tap. Furniture is reported as itself only in edit mode; otherwise a tap on it is a tap on its room. A window
   * (its id) only while walking (docs/WINDOW-VIEWS.md).
   */
  select: { kind: 'fixture' | 'furniture' | 'room' | 'window' | 'none'; id: string | null };
  /** A lamp or piece of furniture dragged to a new place (edit mode, on release). Height is kept. */
  move: { kind: EngineRef['kind']; id: string; position: [number, number, number]; roomId: string | null };
  anchors: Record<string, Anchor>;
  /** A picture is on the screen. `simple`: in the plainer light of a first visit, until the full look is ready (docs/LIVE-SUN.md "A first visit"). */
  frame: { count: number; simple?: boolean };
  /** Walking started, ended, or went into another room (docs/WALK.md). `outside`: it is the walk on the street, in no room. */
  walk: { on: boolean; roomId: string | null; outside?: boolean };
  /** `outsideReady` changed: whether you can walk outside now (docs/WALK.md "Outside"). */
  outside: { ready: boolean };
  /** While walking: the lamp under the dot in the middle of the view; or, `near`, one beside you that your hand can reach. Enter and E switch it. */
  aim: { fixtureId: string | null; near?: boolean };
  /** While walking: a foot came down, on this floor. */
  step: { floor: StepFloor; run: boolean; left: boolean };
  /** The building view or the home: at the start of each flight, and when a building comes or goes. */
  view: { view: View };
  /**
   * While walking: a tap or click on a wall (not on a lamp). `wallIndex` is its index in the layout's walls, `at`
   * the plan point (metres) tapped on its face, `roomId` the room you stand in (null in a doorway).
   */
  wall: { roomId: string | null; wallIndex: number; at: [number, number] };
  /**
   * While walking on a computer: whether the mouse is locked to the view (the arrow hidden, every move turns it),
   * whether this browser lets it be (false: the mouse looks round as it moves, with the edge bands), and whether a
   * lock was just asked for and has not come yet (docs/WALK.md "Moving").
   */
  walkmouse: WalkMouse;
  /** Whose eyes you walk with changed: the V key, or `setWalkCamera` (docs/WALK.md "Seen from behind"). */
  walkcamera: { camera: WalkCamera };
  /**
   * The home tour (CONTRACT v1.18): each frame of a move or a fill-in, and once when a shot is still. `progress` runs
   * 0..1 through the part named by `phase` (eased while moving, linear while filling; 1 when still).
   */
  tour: TourEvent;
};

/** The home tour's camera and look (docs/TOUR.md "Engine API (CONTRACT v1.18)"). The UI drives it shot by shot. */
export type TourControl = {
  /**
   * Starts the tour: the controls go off, the building hides, walking and arranging stop, and the blueprint shaders are
   * compiled. `insets` is the space the HUD and card cover (CSS px); the home is framed in the rest. Called again
   * while it runs, it only takes new insets and frames the shot again. `opts` (lib/tour-shots.ts TourStartOptions):
   * Home's opening and its rooms use the tour with the sky's own light, flying in from the building, ending on Home.
   */
  start(insets: TourInsets, opts?: TourStartOptions): void;
  /**
   * The boxes on screen (CSS px from the canvas's top left) the blueprint fades away from: the HUD, the card, the
   * controls. Uniforms only; null goes back to the insets. At most MAX_MASK_RECTS.
   */
  setMask(rects: readonly MaskRect[] | null): void;
  /** Moves to a shot (instant: one frame; so is every shot when Reduce motion is on). Nothing before start(). */
  show(shot: TourShot, opts?: { instant?: boolean }): void;
  /** Back to the camera, view and look from before start(), and to a room focusRoom named meanwhile. */
  end(): void;
  readonly running: boolean;
  /** The shot asked for last; null before the first. */
  readonly shot: TourShot | null;
  /** Where a shot's camera lands for the canvas and insets as they are now; null for a room with no shape. */
  viewOf(shot: TourShot): CameraView | null;
};
export type { StepFloor } from '../lib/footsteps';
export type WalkMouse = { locked: boolean; supported: boolean; asking: boolean };
type Handler<K extends keyof EngineEvents> = (e: EngineEvents[K]) => void;

export type House = {
  /** Redraws only what changed; keeps the camera. During a drag the new layout waits for the drop. */
  setLayout(layout: HomeLayout): void;
  setState(home: HomeState | null, pending: Set<string>): void;
  /** One of the fixed moods (preset mode). Switches Live off. */
  setTimeOfDay(t: TimeOfDay): void;
  /**
   * The real sky right now (Live mode, docs/LIVE-SUN.md). Switches the fixed moods off. The rooms
   * get a shadow-only roof so the sun comes in through the window openings only. Draws one frame
   * and one shadow pass per call; a sun below the horizon or ~0 intensity is off and casts nothing.
   */
  setLiveSky(sky: LiveSky): void;
  /** Which kind of sky was applied last. */
  readonly skyMode: SkyMode;
  focusRoom(roomId: string | null): void;
  /** On: lamps and furniture can be dragged, and a tap on furniture selects it. */
  setEditMode(on: boolean): void;
  setActive(active: boolean): void;
  /**
   * Start dragging a lamp or a piece of furniture across the floor (its height is kept). A bare
   * string is a fixture id. Pass the pointer so the item keeps its offset under the finger.
   * In edit mode the engine also starts these drags itself when furniture is pressed on the canvas.
   */
  beginDrag(target: EngineRef | string, clientX?: number, clientY?: number): void;
  dragTo(clientX: number, clientY: number): void;
  /** Ends a drag. Emits 'move' (and returns true) only if the item actually moved. */
  endDrag(): boolean;
  /** Outlines a lamp or piece of furniture in the accent colour; null clears. Kept across edits. */
  highlight(ref: EngineRef | null): void;
  /** The lamp or piece of furniture under a screen point, if any. */
  pick(clientX: number, clientY: number): EngineRef | null;
  resetView(): void;
  /**
   * Walk inside a room (docs/WALK.md), seen from behind or through your own eyes (`setWalkCamera`). `at` is a screen point
   * on its floor to stand on.
   * False when there is no such room, no walls, nowhere free to stand, or while arranging. `by` is the pointer type
   * of the click or tap that walked in ('mouse', 'touch', 'pen'; '' or left out for a key): only a mouse or a key
   * locks the mouse to the view.
   */
  walk(roomId: string, at?: { clientX: number; clientY: number }, by?: string): boolean;
  /** Back to the dollhouse view of the room you walked in (or the one focusRoom named since). */
  leaveWalk(): void;
  /**
   * Walk on the street round your building (docs/WALK.md "Outside"): from the Outside view, you stand before one of its
   * doors. `by` as for `walk`. False when it can't. `leaveWalk` returns to the Outside view. Out there nothing is
   * pressed, and `walk`, `goInside` and `showBuilding` do nothing.
   */
  walkOutside(by?: string): boolean;
  /** The Outside view is up, the street stands, and `walkOutside` would work. The 'outside' event says when it changes. */
  readonly outsideReady: boolean;
  /** The phone's stick: -1..1 forward and right; run when pushed all the way. */
  walkInput(input: WalkInput): void;
  /** Walking: switches the lamp with the line round it, as Enter does; and what a click on the wall or window under the dot does. For a button or a game controller. */
  walkUse(): void;
  /** Walking: where the lamp you would switch is on the view, and where you are when you see yourself (px from its top left); null when not in sight. */
  readonly walkBoxes: { lamp: Box | null; you: Box | null };
  walkMeasure(): void;
  /** Walking: look straight ahead again, neither up nor down. */
  walkLevel(): void;
  /** Whose eyes you walk with: a camera behind you ('third') or your own ('first'). Any time; while walking it changes over. */
  setWalkCamera(camera: WalkCamera): void;
  readonly walkCamera: WalkCamera;
  /** Whether walls, furniture and lamps in the way of the camera behind you open for it, or stop it (docs/WALK.md "Walls open for the camera"). Any time. */
  setWalkWalls(walls: WalkWalls): void;
  readonly walkWalls: WalkWalls;
  /** Tests: your figure and the camera behind it, and what is open for it now; null when not walking. */
  readonly walkFigure: (WalkFigure & { open: { walls: number[]; things: string[] }; outline: number }) | null;
  /** Turn the view by screen pixels, as a drag moves. (A mouse moved with no button held turns it too, by half.) */
  look(dx: number, dy: number): void;
  readonly walking: boolean;
  /** The mouse while walking, as the last `walkmouse` event said. */
  readonly walkMouse: WalkMouse;
  /**
   * The photos out of the windows (docs/WINDOW-VIEWS.md), drawn outside the glass while walking. Links may change on
   * every call: a photo already loaded is kept. Windows not in the layout are left out.
   */
  setWindowViews(windows: WindowViews[]): void;
  /** Tests: windows with views, those drawn now, photos loaded, and how far from day (0) to night (1). */
  readonly windowViews: { windows: number; drawn: number; loaded: number; night: number };
  /** Where you stand while walking (plan metres; not where the camera is), which way you look, and the room; null when not walking. */
  readonly walkSpot: { pos: [number, number]; yaw: number; pitch: number; roomId: string | null; outside?: boolean } | null;
  /** The photo from above under the building (docs/BUILDING.md): one picture or layers of it; null takes it away. */
  setGround(photo: GroundPhoto | readonly GroundPhoto[] | null): void;
  /** What the home's house really looks like (lib/house-spec.ts); null: worked out from the building's outline. */
  setHouse(spec: HouseSpec | null): void;
  /** The 3D street round the building and out of the windows (docs/STREET.md); null takes it away. */
  setStreet(street: StreetSpec | null): void;
  /** What lies on that street's ground, and which leaves its trees wear. */
  setWeather(weather: StreetWeather): void;
  /** Whether this device draws streets at all (`able`), and for tests: it stands, shows, is still being made, its triangles. */
  readonly street: StreetHost['stats'];
  /** The fly-in from the whole building into the home (into one room when given). */
  goInside(roomId?: string): void;
  /** The fly-out from the home to the whole building. */
  showBuilding(): void;
  /**
   * The building view's opening settle (docs/BUILDING.md "Opening Home"): the camera starts a little further out and
   * turned, and glides to the building view in `ms`. Returns how long it takes (0: nothing to settle, or Reduce motion).
   */
  settleOutside(ms?: number): number;
  /** 'home' whenever the layout has no building. */
  readonly view: View;
  /** Tests only: stand at a plan point (out of anything in the way), facing yaw, looking pitch. */
  placeForTests(pos: [number, number], yaw: number, pitch: number): void;
  /**
   * Tests and judged screenshots only: the camera `distance` metres from what it looks at, `polar` radians from
   * straight down (0) and turned `azimuth` radians round it (kept when left out). One frame.
   */
  orbitForTests(o: { distance: number; polar: number; azimuth?: number }): void;
  /** Tests: the device counts as this fast from now on, whatever it draws with (docs/LIVE-SUN.md "A slow device"; 0: full speed). */
  paceForTests(level: number): void;
  /** The home tour (CONTRACT v1.18). */
  readonly tour: TourControl;
  /** For the interface round the home (engine/photo/ui-hooks.ts, docs/LOOK.md). */
  readonly ui: UiHooks;
  /** Photographs of the home (docs/LOOK.md "Photographs"). */
  readonly photos: Studio;
  on<K extends keyof EngineEvents>(event: K, fn: Handler<K>): () => void;
  readonly frames: number;
  /** A candle or a fire plays: pictures come all the time, though nothing in the home moves (light/flame.ts). */
  readonly playing: boolean;
  /** Tests: the simple first picture still stands (docs/LIVE-SUN.md "A first visit"). */
  readonly simple: boolean;
  /** Nothing moves: the picture that stands is only getting finer. */
  readonly refining: boolean;
  /** Tests: a frame is booked (something is still moving). */
  readonly drawing: boolean;
  /** Tests: the still view (none without a graphics card), how many pictures it has, how far a slow device stepped down (0: not), and the tour's old look. */
  readonly light: { still: 'none' | 'waiting' | 'working' | 'done'; pictures: number; level: number; exposure: number; aside: boolean };
  /** Tests: the ground grid under the home is drawn now, and its strength 0..1 (docs/TOUR.md "The grid backdrop"). */
  readonly groundGrid: { shown: boolean; opacity: number };
  dispose(): void;
};

/** How strong the lamp whose panel is open is drawn in full sun, against a lamp at night. After dark it is drawn as it is. */
const SHOWN = 3;

export type SkyMode = 'preset' | 'live';

type Sky = { sun: string; sunIntensity: number; sunDir: [number, number, number]; sky: string; ground: string; hemi: number; exposure: number; lampGain: number };

export const SKIES: Record<TimeOfDay, Sky> = {
  sunrise: { sun: '#ffb47e', sunIntensity: 1.7, sunDir: [6, 3.2, 4], sky: '#f3c7a1', ground: '#3b2b22', hemi: 0.75, exposure: 1.0, lampGain: 0.7 },
  afternoon: { sun: '#fff3e2', sunIntensity: 2.8, sunDir: [3, 9, 5], sky: '#dde6ec', ground: '#5c4b3c', hemi: 1.1, exposure: 0.95, lampGain: 0.55 },
  sunset: { sun: '#ff9659', sunIntensity: 1.6, sunDir: [-7, 2.6, 3], sky: '#e9a07a', ground: '#2b1f19', hemi: 0.55, exposure: 1.05, lampGain: 0.85 },
  blue_hour: { sun: '#7389c4', sunIntensity: 0.35, sunDir: [-5, 4, -4], sky: '#4c5e8e', ground: '#1a2340', hemi: 0.32, exposure: 1.15, lampGain: 1 },
  // The ground light at night is navy, never black (the Night Blueprint look, docs/BUILDING.md "At night").
  night: { sun: '#8ea2d6', sunIntensity: 0.16, sunDir: [-3, 8, -5], sky: '#26304e', ground: '#141c33', hemi: 0.16, exposure: 1.2, lampGain: 1 },
};

/** Shadow softness of the fixed moods (0 crisp .. 1 soft). */
export const PRESET_SHADOW_SOFTNESS = 0.3;

/**
 * A lamp's light over all its bulbs (docs/HUE.md "One lamp, several bulbs"): on when any bulb is on and answers, as
 * bright as the mean of those, in the colour of the brightest one. One bulb: that light, as it is.
 */
export function lampLight(fixture: Parameters<typeof bulbsOf>[0], byId: ReadonlyMap<string, Light>): Light | undefined {
  const all = bulbsOf(fixture).map((id) => byId.get(id)).filter((l): l is Light => !!l);
  if (all.length < 2) return all[0];
  const lit = all.filter((l) => l.on && l.reachable);
  if (!lit.length) return { ...(all.find((l) => l.reachable) ?? all[0]!), on: false };
  const brightest = lit.reduce((a, b) => (b.brightness > a.brightness ? b : a));
  return { ...brightest, brightness: lit.reduce((sum, l) => sum + l.brightness, 0) / lit.length };
}

/** A fixed mood as a resolved sky, so both modes go through one path. */
export function presetSky(t: TimeOfDay): ResolvedSky {
  const s = SKIES[t] ?? SKIES.night;
  const direction = new THREE.Vector3(...s.sunDir).normalize();
  return {
    sunColor: s.sun, sunIntensity: s.sunIntensity, direction, castShadow: direction.y > 0 && s.sunIntensity > 0,
    hemiSky: s.sky, hemiGround: s.ground, hemiIntensity: s.hemi, exposure: s.exposure, lampGain: s.lampGain,
    shadowSoftness: PRESET_SHADOW_SOFTNESS,
  };
}

/** How bright a lit shade is against the walls round it: it is the brightest thing in the room but for the bulb itself. */
const SHADE_LIT = 1.5;
const GAIN: Record<string, number> = {
  ceiling: 7, pendant: 5, chandelier: 8, wall: 2.6, floor_lamp: 4.5, table_lamp: 2.4,
  spot: 4, track: 4.5, recessed: 5, strip: 2.6, bulb: 4,
};
/** Canvas resolution for this screen: capped so 3x phones and big monitors stay cheap. */
export function pixelRatioFor(devicePixelRatio: number, quality: Quality): number {
  return Math.min(devicePixelRatio || 1, quality === 'high' ? 2 : 1.5);
}

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInOut = tourEase;
/** The plan is seen from straight above; a hair off it, so the camera's up stays the plan's up (-z). */
const PLAN_POLAR = 0.002;
/** How steeply the tour looks down into a room (from straight down, rad); a small room is seen from higher up, so its
 *  walls hide less of its floor. */
const ROOM_POLAR = 0.76;
const SMALL_ROOM_POLAR = 0.5;
/** A room of SMALL_ROOM_M2 or more is seen this low, nearer the 3/4 view, when that still shows its floor (pickPolar). */
const LOW_ROOM_POLAR = 0.92;
/** Furniture taller than this, metres, makes a room's shot look down from higher up (SMALL_ROOM_POLAR). */
const TALL_FURNITURE_M = 1.5;
/** Plan shot: px kept free round the plan for its dimension lines and their labels (Tour.tsx PlanMarks). */
const PLAN_DIM_PX = 16;
/** Plan shot: furniture smaller than this on the floor is left off the flat plan, so the room fills read clean, m². */
export const PLAN_SMALL_M2 = 0.5;
/** Plan shot: the dimension labels sit this far out from the plan's edge, px (Tour.tsx PlanMarks), so at least this
 *  much is kept clear on the left even where the HUD takes no width (the phone). */
const PLAN_DIM_REACH = 52;
/** Space kept clear between the framed home and the tour's HUD and card, px. */
const TOUR_MARGIN = 24;
/** TourRun.t0 before a move's first frame (tourFrame): that frame draws the start, the clock starts after it. */
const WARM_FRAME = -2;
/** Leaving a walk, what has opened shuts again when the camera is this far on its way (0..1): it is over the walls by then. */
const OUT_SHUTS = 0.4;
/** Walking from behind is made ready this long after the last frame, ms: nothing moves then, so nobody sees the moment it takes. */
const WARM_MS = 1200;
/** Without a graphics card it also waits this long after the last press or key, ms. */
const HANDS_OFF_MS = 4000;
/** Walking in waits no longer than this for the graphics card, ms. */
const WALK_WAITS_MS = 2500;
/** The picture of where you were stays no longer than this; then you walk in the simple look (light/quick.ts), which may take `slow` for the rest, ms. */
const WALK_SHOWS_MS = 450, WALK_SLOW_MS = 8000;
const TOUCHES = ['pointerdown', 'keydown', 'input', 'wheel'] as const;
/** The first picture (buildFirst): the simple look's few shaders took longer than this, so this machine has none saved, ms. */
const FRESH_MS = 150;
/** All of the full look's shaders built in less than this came out of the store, ms. */
const SWIFT_MS = 700;
/** After a press, a key or a turn of the wheel the work behind the simple picture rests for this long, ms. */
const HAND_MS = 500;
/** Else the full look has this long to be ready, or the simple one shows first, ms. */
const GRACE_MS = 400;
/** The full look's shaders are waited for this long, ms: a simple picture stands and moves meanwhile. */
const PATIENCE_MS = 60_000;
/** How long the full look takes to come in over the simple one, ms. */
const SOFT_MS = 600;
/** The corner of the canvas the tour's looks are drawn into once at start (compileTour), px (drawing buffer). */
const PREWARM_PX = [192, 128] as const;
/** `--bg` in app.css: the tour's background. */
const TOUR_BG = '#05080f';
/**
 * The tour's neutral fill on the real parts (docs/TOUR.md "The real room"): the hemisphere light turns neutral and at
 * least this strong, plus a weak key light from above the camera's side, so a room reads at night with its lamps off.
 * The lamps' warm pools stay on top. Only while the tour runs.
 */
const TOUR_FILL = { sky: '#eef0f4', ground: '#5a4c3e', hemi: 0.72, key: '#ffe9d2', keyIntensity: 0.9 } as const;
/** The fly-in and the fly-out (docs/BUILDING.md "The fly-in"): the camera and the cut through the building on one clock (light/cut.ts). */
const FLY_IN_MS = FLY_MS;
/** Home's opening: the building view settles in this long, from this much further out, higher and turned. */
const SETTLE_MS = 2000;
const SETTLE_FROM = { radius: 1.18, phi: 0.1, theta: 0.42 } as const;
/** The picture reaches at least this far, metres: the street and the ground end in haze, never in a line. */
const FAR_M = 1500;
/** How far over the walls that still show the fly-in keeps the camera, metres: the roof never fills the view. */
const FLY_CLEAR_M = 6;

type LampTween = { from: THREE.Color; to: THREE.Color; fromI: number; toI: number; t0: number; dur: number; color: THREE.Color; intensity: number };

export async function createHouse(
  el: HTMLElement,
  opts: {
    layout: HomeLayout; timeOfDay?: TimeOfDay; quality?: Quality; startView?: View; grid?: boolean;
    /** Walking (docs/WALK.md): whose eyes, and whether walls open for the camera behind you or stop it ('solid' when left out). */
    walkCamera?: WalkCamera; walkWalls?: WalkWalls;
    /** The person from his file walks (engine/person.ts); left out, the figure built from code does. */
    walkPerson?: boolean;
    /** What the building round the home looks like (docs/BUILDING.md); without it, it is worked out from the plan. */
    house?: HouseSpec | null;
  },
): Promise<House> {
  const quality: Quality = opts.quality ?? 'high';
  // A phone or a tablet gets his pictures at half the size: from behind him nobody sees the difference.
  const personFile = opts.walkPerson ? PERSON_FILE[quality === 'low' || window.matchMedia?.('(pointer: coarse)').matches ? 'small' : 'full'] : undefined;
  // The stencil: window glass marks where the views out of the windows may draw (window-views.ts).
  const newRenderer = (antialias: boolean) => new THREE.WebGLRenderer({ antialias, alpha: true, stencil: true, powerPreference: 'high-performance' });
  let made = newRenderer(true);
  // Without a graphics card (docs/LIVE-SUN.md) smooth edges cost as much as the picture: another one, without them.
  const plainly = noCard(made.getContext?.() as WebGL2RenderingContext | undefined);
  if (plainly) { made.dispose(); made.forceContextLoss(); made = newRenderer(false); }
  drawPlain(plainly); // before the home is built: its mirrors stay plain pictures there
  const renderer = made;
  rememberUnpack(renderer.getContext?.() as WebGL2RenderingContext | undefined, renderer.domElement);
  deleteWhenBuilt(renderer.getContext?.() as WebGL2RenderingContext | undefined);
  renderer.setPixelRatio(pixelRatioFor(window.devicePixelRatio, quality));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // three.js would stop the page three times for each shader to ask how it went; compile-wait.ts asks once, when that costs nothing.
  if (renderer.debug && !import.meta.env.DEV) renderer.debug.checkShaderErrors = false;
  renderer.shadowMap.enabled = true;
  // PCF (not PCFSoft): the only filter that honours shadow.radius, which Live drives from cloud cover.
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.setClearColor(0x000000, 0);
  // The tour splits a wall into a real span and a blueprint rest with clipping planes (blueprint.ts setWallSpan).
  renderer.localClippingEnabled = true;
  const canvas = renderer.domElement;
  canvas.style.display = 'block';
  canvas.style.touchAction = 'none';
  canvas.setAttribute('aria-hidden', 'true');
  el.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(BASE_FOV, 1, NEAR, 200);
  const ui = uiHooks({
    camera, size: () => canvasSize(), heading: () => homeAngles().azimuth, bounds: () => model.bounds,
    room: (id) => model.layout.rooms.find((r) => r.id === id)?.polygon, goal: () => (poseTween?.out ? { pos: poseTween.p1, target: new THREE.Vector3(0, 0, -1).applyQuaternion(poseTween.q1).add(poseTween.p1), fov: poseTween.f1 }
      : cameraTween && { pos: cameraTween.p1, target: cameraTween.t1v }),
    taken: () => (tourRun ? 'tour' : walkState ? 'walk' : null), redraw: () => { anchorsDirty = true; requestRender(); },
    steady: (c) => light.still?.steady(c), bar: (px) => keepClear(px, rowPx), row: (px) => keepClear(barTo, px), lamp: (id) => showLamp(id), cutAway: (id) => homeCut.gone(id) || aloft(id), flying: () => !!cameraTween?.flight, low: () => (light.software ? squashed : homeCut.cuts), halt: () => { if (light.still?.running) light.still.stop(); },
  });
  const controls = new SteadyOrbit(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.minPolarAngle = 0.12;
  controls.maxPolarAngle = LOWEST.wide;
  controls.minDistance = 4;
  controls.maxDistance = 40;
  controls.screenSpacePanning = false;
  controls.zoomToCursor = true;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

  const hemi = new THREE.HemisphereLight('#ffffff', '#000000', 1);
  scene.add(hemi);
  // The tour's soft key light (docs/TOUR.md "The real room"): in the scene from the start at 0, so turning it up during
  // the tour changes one number and compiles nothing. No shadow. Added before the sun, which stays the last one.
  const tourKey = new THREE.DirectionalLight(TOUR_FILL.key, 0);
  tourKey.name = 'tour-key';
  scene.add(tourKey, tourKey.target);
  const sun = new THREE.DirectionalLight('#ffffff', 1);
  sun.castShadow = true;
  const shadowMapSize = quality === 'high' && !smallScreen() ? 2048 : 1024;
  sun.shadow.mapSize.setScalar(shadowMapSize);
  slimShadow(sun);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 2;
  const sc = sun.shadow.camera;
  // The shadow pass also sees the shadow-only stand-ins (full-height walls, the roof).
  sc.layers.enable(SHADOW_LAYER);
  // three's shadow pass tests each object's layers against the MAIN camera, not the shadow camera
  // (WebGLShadowMap.renderObject), so the main camera must see SHADOW_LAYER too or the stand-ins
  // never cast. They draw nothing in the main pass (no colour, no depth write) and cannot be picked
  // (raycast is a no-op and the raycaster stays on layer 0).
  camera.layers.enable(SHADOW_LAYER);
  scene.add(sun, sun.target);

  const ground = new THREE.Mesh(new THREE.CircleGeometry(30, 64), new THREE.ShadowMaterial({ opacity: 0.25 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.34;
  ground.receiveShadow = true;
  // No depth: the views out of the windows reach below it.
  (ground.material as THREE.ShadowMaterial).depthWrite = false;
  scene.add(ground);
  /** The ground grid (docs/TOUR.md "The grid backdrop"), rebuilt when the home's footprint changes. */
  let groundGrid: THREE.LineSegments | null = null;
  let gridKey = '';

  const world = new THREE.Group();
  scene.add(world);
  const tweens = new Map<string, LampTween>();
  const maxLights = quality === 'high' ? 16 : 8;
  const model = new LayoutView(opts.layout, maxLights);
  findBacklights(model.layout);
  world.add(model.root);
  const views = model.fixtures;
  const windowViews = new WindowViewLayer(opts.layout, loadViewTexture, quality === 'high' ? 2048 : 1024, () => requestRender());
  scene.add(windowViews.root);
  /** You while walking, and the camera behind you. */
  const walkRig = new WalkRig(opts.walkCamera ?? 'third', reducedMotion, () => requestRender(),
    async (o) => {
      // His file may come in while the tour runs, which nobody walks through: his shaders would be built in the middle of one of its moves.
      while (tourRun && !disposed) await new Promise<void>((r) => { afterTour.push(r); });
      plainLights();
      await compileAndWait(renderer as unknown as Compiler, o, camera, () => !disposed, scene);
      if (!light.warms || disposed) return;
      if (o !== walkRig.root) await figureShadow.prepare(o, () => !disposed, (one) => light.warmer.all(one, () => !disposed));
      else if (walkState) await new Promise<void>((r) => { figureWaits = r; requestRender(); });
    }, personFile);
  walkRig.walls = opts.walkWalls ?? 'solid';
  scene.add(walkRig.root);
  /** What waits for the tour to end. */
  const afterTour: (() => void)[] = [];
  /** The figure is there, but the graphics card has not drawn with its shaders yet: one a frame, in a corner, while you walk (figureStep). Told once that is done. */
  let figureWaits: (() => void) | null = null;
  const cardIdle = new Idle(renderer);
  const walkHide = new WalkHide();
  /** Simpler shapes while the home is far away and on the move: the picture that stays has all of them (light/still.ts). */
  const farShapes = new FarShapes(world, quality === 'high' && !smallScreen() ? CELL.big : CELL.small);
  const figureShadow = new FigureShadow(renderer, scene, sun, walkRig.root);
  /** The line round the lamp you can switch. */
  const lampLine = new WalkOutline(renderer);
  /**
   * While a still view is being made its own lamps stand in the scene, between frames too. What was built then (the person, who often comes in
   * while you stand still) was built for those, and once more in the middle of the picture he came with, a shader at a time: two seconds and
   * more. So the still view makes way; it would start afresh with him anyway.
   */
  const plainLights = () => { if (light.still?.running) { light.still.stop(); requestRender(); } };
  /** What has opened for that camera. */
  const walkOpen = new WalkOpen();

  /** The street round the building and out of the windows (docs/STREET.md "In the app"). */
  const street = new StreetHost({
    quality, renderer, wake: () => requestRender(), changed: () => { if (frames > 0) schedulePrewarm(); requestRender(); },
    compile: (o) => { plainLights(); return compileAndWait(renderer as unknown as Compiler, o, camera, () => !disposed, scene); },
  });
  scene.add(street.root);
  const mirrors = new Mirrors(renderer, scene, camera, (on, faint) => { if (!faint) walkRig.mirrored(on); else if (on) walkRig.root.visible = false; else walkRig.wear(false); walkOpen.whole(on); walkHide.whole(on); },
    () => light.windowsHere(), () => [street.root, building?.root ?? null, light.sky.dome], () => [model.wallShadows, model.roof], () => world, farShapes);
  /** Everything that shines (docs/LIVE-SUN.md): the sky, the sun, the rooms' light, the building in it and the still view. */
  const light = new HomeLight({
    renderer, scene, camera, sun, hemi, ground, world, model, high: quality === 'high', figure: walkRig.root, stands: () => { if (walkState?.out) return null; const f = walkRig.figure; return f?.camera === 'third' ? f.pos : null; },
    building: () => building, standing: () => (openForStill ? 0 : fade), facing: () => homeAngles().azimuth,
    walkRoom: () => (walkState && !walkState.out ? walkState.roomId : undefined), walkedInto: () => (walkState?.out ? null : walkState?.back ?? null), gliding: () => !!poseTween, shutIn: () => ceiling,
    relight: () => reapplyLamps(), refit: () => { fitShadow(); renderer.shadowMap.needsUpdate = true; },
    requestRender: () => requestRender(), resize: () => { resizeDue = true; }, reducedMotion,
    skyMade: (sky) => { street.setSky(sky); setHouseBounce(sky); }, gone: () => walkOpen.gone(), low: () => homeCut.heights, quietly: () => { creeping = true; requestRender(); creeping = false; }, beforeStill: (i) => mirrors.before('light', inRoom() ? walkRig.pos : null, i),
  }, opts.layout);

  // ---------- render on demand ----------

  let frames = 0;
  /** The full look has been on the screen. */
  let inFull = false;
  let raf = 0;
  let active = true;
  let disposed = false;
  /**
   * A camera flight; with `orbit` it swings round the target (the fly-in) instead of a straight line, and with `clear`
   * it keeps over the walls that still show (docs/BUILDING.md "The fly-in").
   */
  let cameraTween: {
    p0: THREE.Vector3; p1: THREE.Vector3; t0v: THREE.Vector3; t1v: THREE.Vector3; t0: number; dur: number;
    flight?: { a: Pose; via: Pose | null; b: Pose; maxDistance: number }; clear?: boolean;
  } | null = null;
  /**
   * Ends the camera's flight. A fly-in or fly-out lifts the zoom-out limit while it flies (the home view's limit is
   * set before it starts: kept, it would pull the camera in to it on the first frame) and puts it back here.
   */
  function endTween() {
    if (cameraTween?.flight) {
      controls.maxDistance = cameraTween.flight.maxDistance;
      // Stopped on the way: the home's own lens again, as much nearer as it sees wider.
      if (camera.fov !== BASE_FOV) {
        camera.position.sub(controls.target).multiplyScalar(Math.tan((camera.fov * Math.PI) / 360) / Math.tan((BASE_FOV * Math.PI) / 360)).add(controls.target);
        camera.fov = BASE_FOV;
        camera.updateProjectionMatrix();
      }
    }
    cameraTween = null;
  }
  const orbitAt = new THREE.Spherical();
  let anchorsDirty = true;
  /** You stand somewhere else in one step: said once that picture is drawn. */
  let walkNews = false;
  let pending = new Set<string>();
  const listeners: { [K in keyof EngineEvents]?: Set<Handler<K>> } = {};
  const emit = <K extends keyof EngineEvents>(k: K, e: EngineEvents[K]) => {
    (listeners[k] as Set<Handler<K>> | undefined)?.forEach((fn) => fn(e));
  };

  function reducedMotion() {
    return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  }

  /** Something asked for a new picture since the last one (a step of the still view does not). */
  let asked = true;
  /** Only Live's sun asked, a hair further on: the finished picture may stay until the new one is ready (setLiveSky). */
  let quiet = false;
  let creeping = false;
  /** The picture gets another size on the next frame (never between two: the canvas would show empty). */
  let resizeDue = false;
  /** The first picture waits for its shaders, so the page never stands still for them: 'yes', then 'building', then ''. */
  let hold: 'yes' | 'building' | '' = light.warms ? 'yes' : '';

  function requestRender() {
    quiet = creeping && (!asked || quiet);
    asked = true;
    if (!active || disposed || raf) return;
    raf = requestAnimationFrame(frame);
  }

  /** Home's opening and its room view (tours without the blueprint page's own fill): every room is real there. */
  const showsHome = (r: { fill: boolean }) => !r.fill;
  /** Nothing moves by itself: a still picture may be made. */
  const atRest = () => !poseTween && !cameraTween && !fadeTween && !tweens.size && !anchorsDirty && (!tourRun || (showsHome(tourRun) && tourRun.settled));

  /**
   * As many lamps as the home has, all dark: they stand in for its own while it is hidden. three.js writes the number of lamps into every
   * shader, and without them the building seen from outside had shaders of its own, every one of them built again for the open home.
   */
  const darkLamps = new THREE.Group();
  darkLamps.userData.painted = true; // (the still view has its own lamps: these rest with what else is only for the plain view)
  scene.add(darkLamps);
  function showWorld(on: boolean) {
    world.visible = on;
    // (Without a graphics card every lamp costs time in every picture, and shaders are few: none there.)
    darkLamps.visible = !on && light.warms;
    if (!darkLamps.visible) return;
    const own = [...views.values()].flatMap((v) => v.light ?? []), spots = own.filter((l) => l instanceof THREE.SpotLight).length;
    const key = `${own.length - spots},${spots}`;
    if (darkLamps.name === key) return;
    darkLamps.name = key;
    darkLamps.clear();
    for (const l of own) { const dark = l instanceof THREE.SpotLight ? new THREE.SpotLight('#fff', 0) : new THREE.PointLight('#fff', 0); darkLamps.add(dark); }
  }

  /** The simple first picture is on the screen (light/quick.ts), and when the full look began to come in over it (0: not yet). */
  let simple = false, softFrom = 0;
  /** Where the camera stood in the simple picture that was kept to fade away. */
  let keptAt = '';
  /** Told once the simple picture has been drawn. */
  let simpleShown: (() => void) | null = null;
  /** The first picture is worked on, or a frame will take it further. Out of sight none is booked: a wait for one is no work (setActive). */
  const holding = () => !!hold && (active || (hold === 'building' && !simpleShown));
  /** What came while the first picture was being built (the photo of the ground, the street, the furniture): its shaders are still to be built. */
  let late = false;
  /** Has the shaders of all that shows built in the background; `all`: of the hidden home too. */
  function firstShaders(all = false) {
    const aside = all ? [] : scene.children.filter((o) => !o.visible);
    for (const o of aside) scene.remove(o);
    const built = compileAndWait(renderer as unknown as Compiler, scene, camera, () => !disposed && !!hold, undefined, PATIENCE_MS);
    for (const o of aside) scene.add(o);
    return built;
  }

  /**
   * The first picture's shaders, built in the background and then drawn with once, one after another (light/warm.ts); then it
   * is drawn. The page stays quick meanwhile. A machine that has them saved shows it at once. One that does not gets the same home in a
   * simpler light first, which moves and answers as it always does, and the full look comes in over it once all of it is ready.
   */
  async function buildFirst() {
    hold = 'building';
    const { quick } = light, here = () => !disposed && !!hold, t0 = performance.now();
    if (quick) await quick.with(() => compileAndWait(renderer as unknown as Compiler, scene, camera, here, undefined, undefined, true));
    // (What came meanwhile, as the photo of the ground does, is in it too.)
    if (quick && late && here()) { late = false; await quick.with(() => compileAndWait(renderer as unknown as Compiler, scene, camera, here, undefined, undefined, true)); }
    if (!here()) return;
    const fresh = performance.now() - t0 > FRESH_MS;
    // The tour's blueprint has no simple picture: it waits on its own navy, as ever.
    const blueprint = () => !!tourRun && !showsHome(tourRun);
    const show = () => { if (blueprint()) return; simple = true; anchorsDirty = true; requestRender(); };
    // Nothing saved: the simple picture first, by itself. What the graphics card has to build for the full one would only hold it up.
    if (quick && fresh && !blueprint()) { show(); await new Promise<void>((r) => { simpleShown = r; }); }
    let built = false;
    const t1 = performance.now();
    // (What makes the sky's light and the floor's shadow is built beside them, not after.)
    const whole = simple, others = light.prepare(), all = firstShaders(whole).then(() => { built = true; });
    if (quick && !simple) await Promise.race([all, new Promise((r) => setTimeout(r, GRACE_MS))]); else await all;
    if (!built && here()) show();
    await all;
    // Built in no time: they were saved after all, this machine was only busy. Then nothing has to wait for a move to end.
    const swift = performance.now() - t1 < SWIFT_MS;
    await others;
    if (!here()) return;
    let known = whole === simple;
    do {
      if (late || !known) { late = false; await firstShaders(simple); }
      known = false;
      const step = (cut: number | null, open: boolean) => () => {
        if (cut !== null) light.surfaces.slice(cut);
        if (open) showWorld(true);
        const more = inCorner(() => light.warmer.step(scene, camera, 'screen'));
        applyFade(fade);
        if (simple && !blueprint()) keepSimple(true); else renderer.clear();
        return more;
      };
      // (While something moves in the simple picture, or a hand is on it, nothing is drawn with for the first time: it would stutter.
      // Out of sight nothing can, and no frame comes that would bring that picture to rest: it would ask every frame for good.)
      const rests = () => !active || !simple || swift || blueprint() || (atRest() && performance.now() - touchedAt > HAND_MS);
      // The picture that comes, cut a little: what only the cut shows is drawn with too. Behind a simple picture there is time for
      // the way in or out as well: half open, and at its other end.
      const first: [number | null, boolean] = [building && fade === 1 ? 0.97 : null, false];
      const way: [number | null, boolean][] = !simple || !building ? [] : [[0.5, fade < 1], [fade < 1 ? 1 : 0, fade === 1]];
      for (const at of [first, ...way]) if (!(await light.warmer.all(step(...at), here, rests))) return;
    } while (late && here());
    if (!here()) return;
    hold = '';
    if (blueprint() && simple) { simple = false; quick!.dispose(); }
    // A tour that waited meanwhile starts its move now, not somewhere in the middle of it.
    if (tourRun?.shot && !tourRun.settled && !simple) tourRun.t0 = WARM_FRAME;
    softFrom = simple && !reducedMotion() ? performance.now() : 0;
    renderer.shadowMap.needsUpdate = true;
    requestRender();
  }

  /** The simple picture is kept, drawn again only when something in it moved or changed. `show`: and put back on the screen. */
  function keepSimple(show = false) {
    camera.updateMatrixWorld(); // it may have moved since it was last drawn with
    const at = `${camera.matrixWorld.elements.map((n) => n.toFixed(4))}|${camera.zoom}|${fade}|${renderer.domElement.width}`;
    if (at !== keptAt) { drawSimple(); light.quick!.keep(); keptAt = at; if (!show) renderer.shadowMap.needsUpdate = true; }
    else if (show) light.quick!.fade(1);
  }

  /** The simple picture's last moment: how much of it still lies over the full one, 1 .. 0. */
  const soft = (now: number) => (softFrom ? Math.max(0, 1 - Math.max(0, now - softFrom) / SOFT_MS) : 0);

  /** Draws into a small corner of the canvas: for getting things ready, never to be seen (the caller draws over it at once). */
  function inCorner<T>(draw: () => T): T {
    const scissor = renderer.getScissorTest(), box = renderer.getScissor(new THREE.Vector4()), port = renderer.getViewport?.(new THREE.Vector4());
    try {
      renderer.setScissorTest(true);
      renderer.setViewport?.(0, 0, PREWARM_PX[0], PREWARM_PX[1]);
      renderer.setScissor(0, 0, PREWARM_PX[0], PREWARM_PX[1]);
      return draw();
    } finally {
      if (port) renderer.setViewport?.(port);
      renderer.setScissor(box);
      renderer.setScissorTest(scissor);
    }
  }

  // ---------- moving light (light/flame.ts, docs/LIVE-SUN.md "Moving light") ----------
  const flame = new Flame(renderer);
  /** The fine pair being made behind the one that plays: first with the lamps at their highest, then at their lowest. */
  let fine: { high: THREE.FramebufferTexture | null } | null = null;
  const players = () => [...views].filter(([, v]) => v.moving && (v.userIntensity ?? 0) > 0);
  const flames = () => !light.aside && !light.software && !tourRun && world.visible && view !== 'building' && !walkState?.out && !editMode && !reducedMotion() && players().length > 0;
  /** The picture being made has the playing lamps at their lowest. */
  let sunk = false;
  function lampAsItIs(id: string, v: FixtureView) {
    const look = sunk ? v.moving?.look : undefined;
    applyLamp(id, look ? new THREE.Color().setRGB(...look.low, THREE.SRGBColorSpace) : v.userColor!, v.userIntensity! * (look ? look.floor : 1));
  }
  /** The playing lamps at their highest or lowest, and all the light in the rooms that comes of it. */
  function pose(low: boolean, now: number) {
    sunk = low;
    for (const [id, v] of players()) lampAsItIs(id, v);
    light.steady = true;
    try { light.frame(now, currentSky.exposure); } finally { light.steady = false; }
  }
  const beatOf = (v: { moving?: FixtureView['moving'] }, now: number) => { const m = v.moving!; return beat(m.look.way, now / 1000, m.seed, m.speed); };
  const sparkAt = new THREE.Vector3();
  function sparks(now: number): Spark[] {
    return players().map(([, v]) => {
      sparkAt.copy(v.source).project(camera);
      const ahead = sparkAt.z < 1;
      return { x: ahead ? sparkAt.x / 2 + 0.5 : 0.5, y: ahead ? sparkAt.y / 2 + 0.5 : -0.5, level: beatOf(v, now) };
    });
  }
  /** While the view moves the home is drawn anyway: the lamps themselves go up and down, and are put back after the picture. */
  function flicker(now: number): () => void {
    const back: (() => void)[] = [];
    if (flames()) for (const [, v] of players()) {
      const { floor } = v.moving!.look, k = floor + (1 - floor) * beatOf(v, now);
      if (v.light) { const l = v.light, was = l.intensity; l.intensity = was * k; back.push(() => { l.intensity = was; }); }
      for (const m of [...v.emitters, ...v.shades]) { const was = m.emissiveIntensity; m.emissiveIntensity = was * Math.sqrt(k); back.push(() => { m.emissiveIntensity = was; }); }
    }
    return () => back.forEach((f) => f());
  }
  /** The view has come to rest: two plain pictures play at once, and the fine ones are made behind them. */
  function kindle(now: number) {
    drawHome();
    const high = flame.shot();
    pose(true, now); drawHome();
    const low = flame.shot();
    pose(false, now);
    flame.show(high, low, now);
    flame.draw(now, sparks(now));
    refine(false);
  }
  function refine(again: boolean) {
    fine?.high?.dispose(); fine = null;
    const { still } = light;
    if (!still) return;
    still.silent = true;
    still.begin(again);
    if (still.running) fine = { high: null };
  }
  /** One of the fine pictures is finished. */
  function refined(still: StillView, now: number) {
    if (!fine || !still.redraw()) { fine = null; return; }
    const shot = flame.shot();
    if (!fine.high) { fine.high = shot; pose(true, now); still.begin(true); if (!still.running) { pose(false, now); shot.dispose(); fine = null; } return; }
    pose(false, now);
    flame.show(fine.high, shot, now);
    fine = null;
  }
  function snuff() {
    if (!flame.playing) return;
    // Its last picture may be the one with the lamps at their lowest: nobody gets that one back.
    light.still?.drop();
    fine?.high?.dispose(); fine = null; sunk = false;
    flame.stop();
    for (const [id, v] of players()) if (!tweens.has(id)) lampAsItIs(id, v);
    if (light.still) light.still.silent = false;
  }

  function frame(now: number) {
    raf = 0;
    const still = light.still;
    // Reduce Motion came on, say: the home is drawn as it is at rest.
    if (flame.playing && !flames()) asked = true;
    if (flame.playing && (!asked || (quiet && atRest() && (still?.done || fine)))) {
      const shown = still?.shown;
      if (asked) { asked = quiet = false; pose(false, now); light.frame(now, currentSky.exposure); refine(true); } // Live's sun crept on
      if (still?.running) { still.step(); if (still.done) { refined(still, now); if (!fine) planWarmWalk(); } }
      if (flame.draw(now, sparks(now), still?.shown !== shown)) { frames++; emit('frame', { count: frames }); }
      if (!raf) raf = requestAnimationFrame(frame);
      return;
    }
    if (still?.running && !asked) {
      // Nothing moved since the last frame: a few pictures more of the still view (a frame counts once it is on the screen).
      const { shown } = still, more = still.step();
      if (still.shown !== shown) { frames++; emit('frame', { count: frames }); }
      if (more && !raf) raf = requestAnimationFrame(frame);
      if (still.done) { stillAhead(still); planWarmWalk(); }
      return;
    }
    asked = false;
    // The tour's shaders are still being built on the GPU: draw nothing until they are (tourStart). Nor does a move start
    // while the first picture is being built.
    const waits = !!tourRun && (tourRun.warming || (hold === 'building' && !(simple && showsHome(tourRun))));
    if (walkWaits && walkState && !tourRun && !simple) {
      // (Asked again once it is time: waitForWalk.)
      if (performance.now() < walkShows) return;
      simple = true;
    }
    if (resizeDue && !waits) { resizeDue = false; sizeCanvas(); }
    if (quiet) {
      quiet = false;
      if (still?.done && atRest() && (!walkState || !walkRig.tick(now, light.sunlit, camera.position, (x, z) => light.comesFrom(x, z)))) {
        light.frame(now, currentSky.exposure);
        still.begin(true);
        frames++;
        emit('frame', { count: frames });
        if (still.running) { if (!raf) raf = requestAnimationFrame(frame); return; }
      }
    }
    snuff();
    still?.drop();
    if (waits) { simpleShown?.(); simpleShown = null; return; }
    let more = false;

    if (tourRun) {
      if (tourFrame(now)) more = true;
    } else if (poseTween) {
      const k = Math.min(1, (now - poseTween.t0) / poseTween.dur);
      const e = easeInOut(k), u = poseTween.out ? e : 1 - e;
      setFov(poseTween.f0 + (poseTween.f1 - poseTween.f0) * e);
      const [yaw, pitch] = glideLook(poseTween.way, u, camera.fov);
      camera.position.fromArray(glideAt(poseTween.way, u));
      camera.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
      anchorsDirty = true;
      if (poseTween.out && u > OUT_SHUTS) openSight = null;
      if (k >= 1) finishGlide(); else more = true;
    } else if (walkState) {
      if (walkFrame(now)) more = true;
    } else {
      if (cameraTween) {
        const k = Math.min(1, (now - cameraTween.t0) / cameraTween.dur);
        const fl = cameraTween.flight;
        // A fly-in or fly-out moves from its first frame (light/cut.ts flyEase); other moves ease in and out.
        const e = fl ? flyEase(k) : easeInOut(k);
        if (!fl) controls.target.lerpVectors(cameraTween.t0v, cameraTween.t1v, e);
        if (fl) {
          // From further off through a longer lens: the same picture, its walls more upright.
          const p = flightPose(fl.a, fl.via, fl.b, e, camera.aspect < 0.9), off = flightLens(e, fl.a.radius >= fl.b.radius);
          poseTo({ ...p, radius: p.radius * off });
          setFov((Math.atan(Math.tan((BASE_FOV * Math.PI) / 360) / off) * 360) / Math.PI);
        } else camera.position.lerpVectors(cameraTween.p0, cameraTween.p1, e);
        if (cameraTween.clear && k < 1) overTheWalls();
        if (k >= 1) endTween(); else more = true;
        anchorsDirty = true;
      }
      aimOutside();
      if (controls.update()) { more = true; anchorsDirty = true; }
      if (updateCutaway()) more = true;
    }

    if (fadeTween && stepFade(now)) more = true;
    // The fade moved the walls' top: keep the camera over it (the same frame, so it never dips in for one).
    if (cameraTween?.clear && !tourRun && !walkState) overTheWalls();
    lookOut();
    showStreet();
    tellOutside();
    hideSlab();
    // The views out of the windows show once you stand in the room, not while the camera glides there; only the
    // windows of the room you stand in, and of the one the camera behind you is in.
    windowViews.root.visible = inRoom() && !poseTween;
    windowViews.setRoom(inRoom() ? walkState!.roomId : null, inRoom() && !poseTween ? walkRoomAt(walkState!.world, [camera.position.x, camera.position.z]) : null);
    if (windowViews.tick(now)) more = true;
    if (walkRig.tick(now, light.sunlit, camera.position, (x, z) => light.comesFrom(x, z))) more = true;
    if (openWalls(now)) more = true;
    if (inRoom() && !poseTween) walkHide.update(model.layout, model, camera.position, walkOpen.open.walls); else walkHide.show();
    outlook.camera = camera; // (the still view's pictures are taken with it too)
    outlook.box = inRoom() && !poseTween && !tourRun && !light.software ? walkHide.outlook(model.layout, camera, walkOpen.open.walls) : null;
    hangLamps();

    for (const [id, tw] of tweens) {
      const k = Math.max(0, Math.min(1, (now - tw.t0) / tw.dur)); // a frame's clock can be a hair behind the click
      const e = easeOut(k);
      tw.color.copy(tw.from).lerp(tw.to, e);
      tw.intensity = tw.fromI + (tw.toI - tw.fromI) * e;
      applyLamp(id, tw.color, tw.intensity);
      if (k >= 1) tweens.delete(id); else more = true;
    }

    fitNear();
    fitFar();
    if (light.frame(now, currentSky.exposure)) more = true;
    // The camera stands in the next room, behind an open wall: over it is your room's ceiling and nothing else.
    const past = light.over > 0 && inRoom() ? walkState!.roomId : null;
    if (ceiling) trimOf(ceiling, past);
    walkOpen.beams(!past);
    if (hold || (walkWaits && walkState && !tourRun)) {
      if (hold === 'yes') buildFirst().catch((e: unknown) => { console.warn('Lumen: could not prepare the first picture', e); hold = ''; requestRender(); });
      if (simple) {
        drawSimple();
        keptAt = '';
        if (simpleShown) { setTimeout(simpleShown, 0); simpleShown = null; }
        frames++;
        if (frames === 1) setTimeout(furnish, 0);
        emit('frame', { count: frames, simple: true });
        if (anchorsDirty) { anchorsDirty = false; emit('anchors', computeAnchors()); }
      }
      if (more) requestRender();
      return;
    }
    const over = simple ? soft(now) : 0;
    if (over > 0) {
      // The simple picture is drawn again only while something moves in it: else the one that was kept will do.
      keepSimple();
    }
    if (figureWaits) { if (figureStep()) more = true; else { figureWaits(); figureWaits = null; } }
    // Outside you throw no shadow: when the home's is drawn again anyway, it is drawn without you, or you would stay in it.
    figureShadow.update(walkRig.castsNew || (!!walkState?.out && renderer.shadowMap.needsUpdate), walkRig.casts, camera);
    mirrors.before('screen', inRoom() ? walkRig.pos : null);
    const steady = flicker(now);
    try { drawHome(); } finally { steady(); }
    if (over > 0) { light.quick!.fade(over); more = true; }
    if (lampLine.draw(camera, now, reducedMotion())) more = true;
    frames++;
    if (!inFull) {
      inFull = true;
      if (!world.visible) setTimeout(warmHome, 0);
      setTimeout(furnish, 0);
    }
    if (simple && !over) { simple = false; light.quick!.dispose(); }
    emit('frame', { count: frames });
    if (walkNews) { walkNews = false; emitWalk(); }
    if (anchorsDirty) { anchorsDirty = false; emit('anchors', computeAnchors()); }
    // A sky that came while the camera flew to a room on Home: taken now it has landed.
    if (!more && tourRun?.sky && !skyWaits()) { const sky = tourRun.sky; tourRun.sky = undefined; sky(); }
    // On a slow device what moves is drawn with fewer points; the picture that stays has all of them.
    if ((still || light.software) && !light.aside && light.pace.still(!more && atRest())) { resizeDue = true; if (!more) { light.pace.rest(); requestRender(); return; } }
    if (more) { if (!light.aside) light.pace.frame(now); requestRender(); return; }
    light.pace.rest();
    if (!walkState) figureShadow.rest();
    if (!asked && active && atRest() && !prewarming && !simple && flames()) { kindle(now); if (!raf) raf = requestAnimationFrame(frame); return; }
    if (still && !asked && !light.aside && active && atRest() && !prewarming) {
      still.silent = false;
      still.begin();
      if (still.running && !raf) raf = requestAnimationFrame(frame);
    }
    if (!raf) planWarmWalk();
  }

  /** Draws with one more of the figure's shaders into the corner that this frame's own picture covers. True while there are more. */
  function figureStep(): boolean {
    if (!cardIdle.now()) return true; // still at the last one
    const { root } = walkRig, { shadowMap } = renderer, was = root.visible, due = shadowMap.needsUpdate;
    root.visible = true; shadowMap.needsUpdate = false;
    try { return inCorner(() => light.warmer.step(scene, camera, 'screen', 1)); } finally { root.visible = was; shadowMap.needsUpdate = due; }
  }

  /** The picture, without what nobody can see in it. Each thing left out is back right after. */
  function drawHome() {
    const plain = light.software || light.aside || !!tourRun, twins = model.wallShadows;
    // What throws the walls' shadows for them is in the home's one shadow now (light/caster.ts): here it would only be drawn for nothing.
    const idle = !plain && !!twins?.visible && !twins.children[0]?.children.some((o) => o.castShadow);
    if (idle) twins.visible = false;
    if (!plain && inRoom() && !poseTween) { camera.updateMatrixWorld(); walkHide.veil(model.walls, camera.position, walkOpen.open.walls, camera); }
    if (!plain && !walkState && !poseTween && farShapes.far(camera, renderer.domElement.height, camera.position.distanceTo(model.bounds.getCenter(mid)))) farShapes.on();
    try { renderer.render(scene, camera); } finally {
      farShapes.off();
      walkHide.unveil();
      if (idle) twins.visible = true;
    }
  }

  /**
   * A lamp on the ceiling goes with the ceiling: seen from above there is none, and it would hang in mid-air. Its button says
   * where it is, as that of one on a wall that is cut (home-cut.ts). The one whose panel is open stays; so do all while you arrange.
   */
  const aloft = (id: string) => {
    const v = views.get(id);
    return !!v && !tourRun && !editMode && id !== shownLamp && camera.position.y > model.bounds.max.y && onCeiling(v.fixture, model.bounds.max.y);
  };
  function hangLamps(all = false) {
    for (const [id, v] of views) {
      const gone = !all && aloft(id);
      if (!gone && !v.group.userData.aloft) continue;
      v.group.userData.aloft = gone;
      for (const o of v.group.children) if ((o as THREE.Mesh).isMesh && o.userData.glow === undefined && !o.userData.outline) { o.visible = !gone; o.userData.aloft = gone; }
    }
  }

  /** The camera swung round the target: distance in proportion (a long way out shrinks smoothly), angles the short way. */
  function orbitTo(s0: THREE.Spherical, s1: THREE.Spherical, e: number) {
    orbitAt.radius = s0.radius * Math.pow(s1.radius / s0.radius, e);
    orbitAt.phi = s0.phi + (s1.phi - s0.phi) * e;
    orbitAt.theta = s0.theta + Math.atan2(Math.sin(s1.theta - s0.theta), Math.cos(s1.theta - s0.theta)) * e;
    camera.position.setFromSpherical(orbitAt).add(controls.target);
  }

  /** The camera at a flight's pose (lib/flight.ts): its target, then round it. */
  function poseTo(p: Pose) {
    controls.target.set(p.target[0], p.target[1], p.target[2]);
    orbitAt.set(p.radius, p.phi, p.theta);
    camera.position.setFromSpherical(orbitAt).add(controls.target);
  }

  /** A camera view as a flight pose round its target. */
  function poseOf(v: CameraView): Pose {
    const sph = new THREE.Spherical().setFromVector3(v.pos.clone().sub(v.target));
    return { target: [v.target.x, v.target.y, v.target.z], radius: Math.max(0.01, sph.radius), phi: sph.phi, theta: sph.theta };
  }

  controls.addEventListener('change', () => { anchorsDirty = true; requestRender(); });
  controls.addEventListener('start', () => { endTween(); });

  // ---------- dollhouse cut: outer walls facing the camera drop to half height ----------

  const camDir = new THREE.Vector3();
  /** The lamp whose panel is open (ui.lamp). By day the sun drowns a lamp: this one alone is drawn as strong as SHOWN. */
  let shownLamp: string | null = null;
  /** True while an inner wall is on its way. */
  function updateCutaway(): boolean {
    const walls = model.walls;
    if (!walls) return false;
    camDir.copy(camera.position).sub(controls.target);
    camDir.y = 0;
    if (camDir.lengthSq() < 1e-6) return homeCut.moving;
    camDir.normalize();
    // Shadows do not change: full-height shadow-only twins (build.ts) block the sun, not these.
    const cuts = new Map<number, 'all'>();
    for (const o of walls.children) {
      const u = o.userData as { wall?: boolean; exterior?: boolean; nx?: number; nz?: number; index?: number };
      if (u.wall && u.exterior && u.nx! * camDir.x + u.nz! * camDir.z > 0.3) cuts.set(u.index!, 'all');
    }
    const rays = lampRays(cuts);
    // A machine with no graphics card makes nothing new: there a wall is drawn low as it is.
    if (light.software) { squash(walls, cuts); return false; }
    const cutsThrough = (f: Furniture) => {
      const [w, h, d] = furnitureSize(f), turn = ((f.rotation ?? 0) * Math.PI) / 180, c = Math.cos(turn), s = Math.sin(turn);
      return rays.some(({ p, r }) => {
        for (let t = 0.03; t < 1; t += 0.03 / Math.max(1, Math.hypot(r.x, r.z) / 3)) {
          const y = p.y + r.y * t, x = p.x + r.x * t - f.position[0], z = p.z + r.z * t - f.position[2];
          if (y > f.position[1] + h) return false;
          if (Math.abs(x * c - z * s) < w / 2 && Math.abs(x * s + z * c) < d / 2 && y > f.position[1]) return true;
        }
        return false;
      });
    };
    homeCut.update(model, cuts, cutsThrough, reducedMotion() ? undefined : performance.now());
    return homeCut.moving;
  }
  const homeCut = new HomeCut();
  let squashed: Cuts = new Map();
  function squash(walls: THREE.Group, cuts: Cuts) {
    for (const o of walls.children) {
      const u = o.userData as { wall?: boolean; exterior?: boolean; index?: number }, low = cuts.has(u.index ?? -1);
      if (!u.wall) continue;
      o.scale.y = low ? CUT_SHARE : 1;
      const hung = u.exterior ? null : o.children.find((c) => c.name === 'dressing');
      if (hung) hung.visible = !low;
    }
    squashed = new Map(cuts);
  }

  /**
   * The walls between you and the lamp whose panel is open go down, each as far as it runs, so the lamp itself is what its
   * ring is round (docs/LOOK.md "Lamps"). Up again when another lamp is picked. The lines from the
   * lamp to you come back, for what stands in their way.
   */
  function lampRays(cuts: Map<number, 'all'>): { p: THREE.Vector3; r: THREE.Vector3 }[] {
    const v = shownLamp ? views.get(shownLamp) : undefined;
    if (!v) return [];
    const side = new THREE.Vector3(-camDir.z, 0, camDir.x), need = new Set<number>();
    // Its middle and both its sides.
    const rays = [0, -0.3, 0.3].map((k) => { const p = v.source.clone().addScaledVector(side, k); return { p, r: camera.position.clone().sub(p) }; });
    for (const { p, r } of rays) model.layout.walls.forEach((w, i) => {
      if (cuts.has(i)) return;
      const ux = w.b[0] - w.a[0], uz = w.b[1] - w.a[1], den = r.x * uz - r.z * ux;
      if (Math.abs(den) < 1e-9) return;
      const dx = w.a[0] - p.x, dz = w.a[1] - p.z, t = (dx * uz - dz * ux) / den, s = (dx * r.z - dz * r.x) / den;
      if (!(t > 0.002 && t < 1 && s >= -0.02 && s <= 1.02 && p.y + r.y * t < (w.height && w.height > 0 ? w.height : WALL_HEIGHT))) return;
      need.add(i);
    });
    for (const i of wholeWalls(model.layout.walls, need)) cuts.set(i, 'all');
    return rays;
  }

  /** Every outer wall at full height (walking inside: no dollhouse cut). */
  function fullWalls() {
    homeCut.clear();
    if (light.software && model.walls) squash(model.walls, new Map());
    model.walls?.traverse((o) => { if ((o.userData as { wall?: boolean }).wall) o.scale.y = 1; });
    model.walls?.updateMatrixWorld(true); // a tap before the next picture already finds them standing
  }

  // ---------- building ----------

  /** Brings the drawing in step with a layout; returns whether anything was redrawn. */
  function build(next: HomeLayout): boolean {
    const rebuilt = syncBuilding(next), dressed = walkOpen.on;
    walkOpen.undress(); // the plan's own meshes, before any of them is thrown away
    walkHide.reset();
    farShapes.reset();
    mirrors.forget();
    homeCut.clear(); // and whole
    const r = model.sync(next);
    model.markBad(editMode);
    for (const id of tweens.keys()) if (r.fixtures.has(id) || !views.has(id)) tweens.delete(id);
    if (r.changed) { light.layoutChanged(model.layout, r.structure); findBacklights(model.layout); }
    if (r.structure) { fitShadow(); rebuildCeiling(); windowViews.setLayout(model.layout); rebuildGrid(); }
    if (tourRun && r.changed) retouchTour(r.structure);
    if (walkState && !walkState.out && r.changed) {
      // The plan changed under your feet (another device, undo; a floor lamp moved; the length of a wall you typed here).
      const was = walkState.world;
      walkState.world = walkWorld(model.layout);
      walkRig.setLayout(model.layout, standAfter(was, walkState.world, walkRig.pos, walkState.roomId));
      fullWalls();
    }
    if (dressed && inRoom()) dressOpen(true);
    if (r.structure || r.fixtures.size) renderer.shadowMap.needsUpdate = true;
    if (r.changed) {
      anchorsDirty = true;
      // New or changed lamps take the current light state at once (no fade in from dark).
      if (lastHome && r.fixtures.size) setState(lastHome, pending, true, r.fixtures);
    }
    return r.changed || rebuilt;
  }

  function showLamp(id: string | null) {
    if (id === shownLamp) return;
    shownLamp = id;
    if (!tourRun && !walkState) updateCutaway();
    reapplyLamps();
    requestRender();
  }

  function applyLamp(fixtureId: string, color: THREE.Color, intensity: number) {
    const v = views.get(fixtureId);
    if (!v) return;
    const all = light.lamp(currentSky.lampGain), by = Math.min(1, Math.max(0.05, all.light)), up = fixtureId === shownLamp && !light.plain ? 1 + (SHOWN / by - 1) * (1 - by) : 1;
    const gain = GAIN[v.fixture.kind] ?? 4, k = { light: all.light * up, shade: all.shade * (light.plain ? 1 : SHADE_LIT) * Math.sqrt(up), bulb: all.bulb * Math.sqrt(up) }, lit = light.shine(color);
    light.lampsChanged();
    for (const m of v.emitters) {
      m.emissive.copy(lit);
      m.emissiveIntensity = (intensity > 0 ? 0.25 + intensity * 2.2 : 0) * k.bulb;
      m.color.set(intensity > 0 ? '#fffaf2' : ((m.userData.off as string | undefined) ?? '#d8d1c6'));
      dullWhenOff(m, intensity > 0);
    }
    // Shades keep their own colour and glow through it, tinted by the lamp.
    for (const m of v.shades) {
      m.emissive.copy(lit).multiply(m.color);
      m.emissiveIntensity = (intensity > 0 ? 0.35 + intensity * 2.5 : 0) * k.shade;
      dullWhenOff(m, intensity > 0);
    }
    if (v.light) {
      v.light.color.copy(lit);
      ((v.light.userData.own ??= new THREE.Color()) as THREE.Color).copy(color);
      v.light.intensity = Math.pow(intensity, 1.15) * gain * k.light;
      if (v.fixture.kind === 'strip') shineBack(fixtureId, lit, v.light.intensity);
    }
    for (const p of [v.pool, ...v.glows]) {
      const weight = (p.userData.glow as number | undefined) ?? 1;
      (p.material as THREE.MeshBasicMaterial).color.copy(color).multiplyScalar(intensity * 0.42 * weight * currentSky.lampGain);
      // Painted pools and washes belong to the tour's look: elsewhere the light itself draws them. A lamp in blueprint
      // shows none either (docs/TOUR.md "01 … R, one room").
      p.visible = light.aside && intensity > 0.002 && weight > 0 && lookOfGroup(v.group) === 'real';
    }
  }

  /** A window shining in the glass of a lamp that is off looks as if the lamp were on: off, its glass is matt. */
  function dullWhenOff(m: THREE.MeshStandardMaterial, on: boolean) {
    const own = (m.userData.gloss ??= m.roughness) as number;
    m.roughness = on ? own : Math.max(own, 0.92);
  }

  const lookOfGroup = (o: THREE.Object3D): Look => (o.userData.bpLook as Look | undefined) ?? 'real';

  let currentSky: ResolvedSky = presetSky(opts.timeOfDay ?? 'night');
  let skyMode: SkyMode = 'preset';
  let lastHome: HomeState | null = null;

  /** Fits the sun's shadow box tightly around what it falls on: the home, and seen from outside the building with it. */
  function fitShadow() {
    const box = light.aside ? model.bounds : light.boxes().sun, whole = box !== model.bounds && !!building;
    const fit = fitSunShadow(box, light.plain ? currentSky.direction : light.sunIn, whole ? building!.bounds.min.y : ground.position.y);
    const side = Math.round(light.shadowSize(shadowMapSize));
    if (sun.shadow.mapSize.x !== side) {
      sun.shadow.mapSize.setScalar(side);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
      slimShadow(sun);
    }
    sun.position.copy(fit.position);
    sun.target.position.copy(fit.target);
    sun.updateMatrixWorld();
    sun.target.updateMatrixWorld();
    sc.left = fit.left; sc.right = fit.right; sc.top = fit.top; sc.bottom = fit.bottom;
    sc.near = fit.near; sc.far = fit.far;
    sc.updateProjectionMatrix();
    const texel = Math.max(fit.right - fit.left, fit.top - fit.bottom) / side;
    sun.shadow.radius = shadowRadiusFor(currentSky.shadowSoftness, texel);
    sun.shadow.bias = shadowBiasFor(fit.near, fit.far);
    // A wide shadow map (the whole building) has coarse steps: a moulding thinner than two of them would throw a row of dashes.
    sun.shadow.normalBias = whole ? Math.max(0.02, 2 * texel) : 0.02;
  }

  /** Lamps not mid-fade take the new lamp gain at once (fading ones pick it up on their next frame). */
  function reapplyLamps() {
    for (const [id, v] of views) {
      if (tweens.has(id) || !v.userColor || v.userIntensity === undefined) continue;
      lampAsItIs(id, v);
    }
  }

  /** The tour's own light on the real parts (docs/TOUR.md), and all there is without a graphics card: the sky's plain numbers, as three.js draws them. */
  function tourSky(s: ResolvedSky) {
    sun.color.set(s.sunColor);
    sun.intensity = s.castShadow ? s.sunIntensity : 0;
    hemi.color.set(s.hemiSky);
    hemi.groundColor.set(s.hemiGround);
    hemi.intensity = s.hemiIntensity;
    light.backdrop.set(s.hemiSky);
    if (light.software) light.sunIn.copy(light.toSun.copy(s.direction).normalize());
    applyTourFill(light.aside);
    (ground.material as THREE.ShadowMaterial).opacity = s.castShadow ? Math.min(0.32, s.sunIntensity * 0.12) : 0;
  }

  /** The sky was changed (light.preset or light.live), or the light stepped aside or back: everything takes it. */
  function applySky(s: ResolvedSky, mode: SkyMode) {
    currentSky = s;
    skyMode = mode;
    model.shadowRoof = mode === 'live' || inRoom();
    if (light.plain) tourSky(s);
    fitShadow();
    renderer.shadowMap.needsUpdate = true;
    reapplyLamps();
    // Day and night share their shaders: only a stand-in's are other ones for another light.
    if (frames > 0 && !light.warms) schedulePrewarm();
    requestRender();
  }

  /**
   * A room left open on Home follows the sky as Home does. While it still moves, in Home's opening and on /tour the newest
   * sky waits (TourRun.sky).
   */
  const skyWaits = () => !!tourRun && !(showsHome(tourRun) && tourRun.settled && tourRun.shot?.kind === 'room');

  function setTimeOfDay(t: TimeOfDay) {
    if (skyWaits()) { tourRun!.sky = () => setTimeOfDay(t); return; }
    light.preset(t);
    applySky(presetSky(t), 'preset');
    windowViews.setNight(nightOf(t), reducedMotion());
  }

  const UP = new THREE.Vector3(0, 1, 0);
  /** How far the building round the home was turned to stand square to it (lib/seat-home.ts): the sun turns with it. */
  let seatTurn = 0;
  let lastLive: LiveSky | null = null;

  function setLiveSky(p: LiveSky) {
    if (skyWaits()) { tourRun!.sky = () => setLiveSky(p); return; }
    lastLive = p;
    const s = resolveLiveSky(p);
    if (seatTurn) s.direction.applyAxisAngle(UP, -seatTurn * THREE.MathUtils.DEG2RAD);
    // Too little changed to see: the last picture stays, and nothing is drawn at all.
    if (!light.live(s, (model.layout.site?.northDeg ?? 0) + seatTurn)) return;
    creeping = light.creeping;
    applySky(s, 'live');
    windowViews.setNight(nightAt((Math.asin(Math.max(-1, Math.min(1, s.direction.y))) * 180) / Math.PI), reducedMotion());
    creeping = false;
  }

  function setState(home: HomeState | null, nextPending: Set<string>, instant = false, only?: Set<string>) {
    lastHome = home;
    pending = nextPending;
    const byId = new Map<string, Light>(home?.lights.map((l) => [l.id, l]) ?? []);
    const now = performance.now();
    let changed = instant;
    for (const [id, v] of views) {
      if (only && !only.has(id)) continue;
      const l = lampLight(v.fixture, byId);
      const on = !!l && l.on && l.reachable;
      const plays = l ? movingOf(l) : null, e = l?.effect;
      const look = plays && tinted(plays.look, tintOf(e!));
      const key = plays ? JSON.stringify(e) : '';
      if (key !== (v.moving?.key ?? '')) {
        v.moving = look ? { key, look, speed: plays!.speed, seed: [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 997, 7) / 10 } : undefined;
        changed = true;
      }
      const [r, g, b] = look ? look.high : l ? lightRgb(l) : [1, 0.85, 0.7];
      const to = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
      const toI = on ? Math.max(0.04, l!.brightness / 100) : 0;
      const cur = tweens.get(id);
      if (instant) { applyLamp(id, to, toI); tweens.delete(id); v.userIntensity = toI; v.userColor = to; continue; }
      // Same target as last time: nothing to draw.
      if (v.userColor?.equals(to) && Math.abs((v.userIntensity ?? -1) - toI) < 1e-3) continue;
      const fromColor = cur?.color.clone() ?? v.userColor?.clone() ?? to.clone();
      const fromI = cur?.intensity ?? v.userIntensity ?? 0;
      v.userIntensity = toI;
      v.userColor = to;
      tweens.set(id, { from: fromColor, to, fromI, toI, t0: now, dur: 450, color: fromColor.clone(), intensity: fromI });
      changed = true;
    }
    if (walkState && !poseTween && updateAim()) changed = true; // a lamp Hue has lost, or found again
    light.glowing = [...views.values()].some((v) => v.moving && (v.moving.look.way === 'flame' || v.moving.look.way === 'embers'));
    if (changed) requestRender();
  }

  // ---------- camera ----------

  /** How far down the keys at the top reach, px (ui.bar), and how high the owner's buttons stand over the shelf (ui.row). */
  let barTo = 0, rowPx = 0;
  function keepClear(bar: number, row: number) {
    if (Math.abs(bar - barTo) < 1 && Math.abs(row - rowPx) < 1) return;
    // The keys took another row while the camera still stands where Home put it, or is on its way there: framed again. Turned by hand, it stays.
    const was = framed && view === 'home' && !tourRun && !walkState && !fadeTween ? homeView().pos : null;
    barTo = bar;
    rowPx = row;
    if (!was) return;
    if (cameraTween) {
      if (cameraTween.p1.distanceTo(was) >= 0.01) return;
      const v = homeView();
      cameraTween.p1 = v.pos;
      cameraTween.t1v = v.target;
      if (cameraTween.flight) cameraTween.flight.b = poseOf(v);
    } else if (camera.position.distanceTo(was) < 0.01) jumpTo(homeView());
    else return;
    anchorsDirty = true;
    requestRender();
  }

  /** The home's own angles: portrait screens turn it so its long side runs up the screen. */
  function homeAngles() {
    const size = model.bounds.getSize(new THREE.Vector3());
    return homeStance(size, canvas.clientWidth || el.clientWidth || camera.aspect, canvas.clientHeight || el.clientHeight || 1, barTo, rowPx);
  }

  function homeView() {
    const bounds = model.bounds;
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    center.y = 0;
    const { portrait, azimuth, polar, near } = homeAngles();
    const v = viewFor(camera.aspect, center, Math.hypot(size.x, size.z) * (portrait ? 0.86 : 0.8), polar, azimuth);
    // The whole home and every lamp must be on screen and clear of the bars (a phone in portrait
    // crops the turned footprint otherwise): move back until they all project inside.
    if (bounds.isEmpty()) return v;
    const pts = boxCorners(bounds);
    for (const [, f] of views) pts.push(f.source.clone());
    const { center: at, dist } = fitHome(ui.plain(), canvas.clientWidth || el.clientWidth, canvas.clientHeight || el.clientHeight, center, polar, azimuth, v.pos.distanceTo(center) * near, pts, barTo, rowPx);
    controls.maxDistance = Math.max(40, dist * 1.25); // a big home on a small phone may need to be further away
    return { pos: new THREE.Vector3().setFromSphericalCoords(dist, polar, azimuth).add(at), target: at.clone() };
  }

  /** fitDistance for the canvas as it is now. */
  function fitFrom(center: THREE.Vector3, polar: number, azimuth: number, base: number, pts: THREE.Vector3[]) {
    return fitDistance(ui.plain(), canvas.clientWidth || el.clientWidth, canvas.clientHeight || el.clientHeight, center, polar, azimuth, base, pts);
  }

  /**
   * The fly-in and fly-out never pass through a wall (docs/BUILDING.md "The fly-in"): over the building the camera
   * stays above the walls that still show, and outside it the floor under the camera falls away at 45°, so the path
   * bends smoothly over the roof edge instead of cutting through the front wall. The camera keeps looking at its target.
   */
  function overTheWalls() {
    if (!building) return;
    const { outline: ring, holes } = building.rings;
    const floor = flightFloor([camera.position.x, camera.position.z], ring, holes, Math.min(building.bounds.max.y, light.surfaces.cutAt), FLY_CLEAR_M);
    if (camera.position.y < floor) {
      camera.position.y = floor;
      camera.lookAt(controls.target);
    }
  }

  /**
   * Flies the camera to `v`. `flight`: the fly-in or fly-out's two stages (lib/flight.ts), through the pose over the
   * home (`via`), keeping over the walls that still show.
   */
  function flyTo(v: CameraView, dur = 750, flight?: { via: Pose | null }) {
    // Still gliding out of a walk: land it now, so the flight starts from where the camera really is.
    if (poseTween && !walkState) finishGlide();
    if (reducedMotion()) dur = 0;
    if (dur === 0) {
      endTween(); camera.position.copy(v.pos); controls.target.copy(v.target);
      controls.update(); anchorsDirty = true; requestRender(); return;
    }
    endTween();
    cameraTween = { p0: camera.position.clone(), p1: v.pos, t0v: controls.target.clone(), t1v: v.target, t0: performance.now(), dur };
    if (flight) {
      cameraTween.clear = true;
      cameraTween.flight = { a: poseOf({ pos: camera.position.clone(), target: controls.target.clone() }), via: flight.via, b: poseOf(v), maxDistance: controls.maxDistance };
      controls.maxDistance = Infinity;
    }
    requestRender();
  }

  /** The dollhouse view of one room from the given angles; null when the room has no shape. */
  function roomView(roomId: string, polar: number, azimuth: number) {
    const room = model.layout.rooms.find((r) => r.id === roomId);
    if (!room || !room.polygon.length) return null;
    const box = roomBox(room.polygon);
    return viewFor(camera.aspect, new THREE.Vector3(box.x, 0, box.z), box.span + 1.2, polar, azimuth);
  }

  function focusRoom(roomId: string | null, dur = 750) {
    // The tour, or walking inside: only where the camera goes back to when it ends.
    if (tourRun) { tourRun.back = roomId; return; }
    // A room pressed while out on the street: in from there.
    if (walkState?.out) { if (roomId) { leaveWalk(true); goInside(roomId); } return; }
    if (walkState) { walkState.back = roomId; return; }
    // The whole building shows: a room is a reason to go inside; no room keeps the building.
    if (view === 'building') { if (roomId) goInside(roomId); return; }
    if (!roomId) { flyTo(homeView(), dur); return; }
    const sph = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    const v = roomView(roomId, Math.min(0.95, Math.max(0.6, sph.phi)), sph.theta);
    if (v) flyTo(v, dur);
  }

  // ---------- the building around the home (docs/BUILDING.md) ----------

  let building: BuildingView | null = null;
  let builtFrom: { building: HomeLayout['building']; rooms: HomeLayout['rooms']; north: number; house: HouseSpec | null; wall: number; seat: string; drawnNorth: number } | null = null;
  let houseSpec: HouseSpec | null = opts.house ?? null;
  let view: View = opts.layout.building && opts.startView !== 'home' ? 'building' : 'home';
  let fade = view === 'building' ? 1 : 0;
  let fadeTween: { from: number; to: number; t0: number; flight?: boolean } | null = null;
  let groundPhoto: GroundPhoto | readonly GroundPhoto[] | null = null;
  /** The photo from above is seen at a slant: as sharp as the GPU allows on the high path, plain on the low one. */
  const photoAnisotropy = quality === 'high' ? Math.min(16, renderer.capabilities?.getMaxAnisotropy?.() ?? 4) : 1;

  /**
   * The far plane reaches past the ground's furthest edge (the widest photo, or the navy plate 15 % past it) from as
   * far out as you may zoom (controls.maxDistance) or the camera now stands: zoomed out to the limit, the ground never
   * ends in a hard line. Checked before every frame, so a new limit or a new photo takes it along.
   */
  function fitFar() {
    const reach = building ? (street.stats.shown ? street.reach : building.reach * 1.15) + Math.max(0, building.bounds.max.y) : 0;
    const d = camera.position.distanceTo(controls.target);
    const out = Number.isFinite(controls.maxDistance) ? Math.max(controls.maxDistance, d) : d;
    // The tour keeps its own reach: its rug and its pools of light lie at one height, and which shows hangs on the depth's last digit.
    const far = Math.max(light.aside ? 200 : FAR_M, out + reach + 10);
    if (Math.abs(far - camera.far) > camera.far * 0.02 || far > camera.far) {
      camera.far = far;
      camera.updateProjectionMatrix();
    }
  }

  /**
   * The street shows wherever its building does, and while you walk; never in the tour's blueprint look. It brings its own ground, so
   * the building's plate, photo and shadows and the home's own disc are not drawn then (docs/STREET.md "In the app").
   */
  /** The photos of the ground that are off the graphics card, because the street stands there. */
  let photosRest: object | null = null;
  function showStreet() {
    street.show(!!building && !light.aside);
    const mask = street.stats.shown ? 0 : 1;
    if (!mask && !simple && building && photosRest !== building.photosNow) { photosRest = building.photosNow; building.restPhotos(); }
    if (mask) photosRest = null;
    ownGround(mask);
  }
  /** The ground the building brings along: there (1) or not (0). */
  function ownGround(mask: number) {
    light.surfaces.far.visible = !light.aside && !!mask;
    ground.layers.mask = mask;
    for (const o of building?.root.children ?? []) if (/^(ground|building-grid|sun-shadow|contact-shadow)/.test(o.name)) o.layers.mask = mask;
  }
  /** The first visit's simple picture. A street that is there already waits for the full look, with which it comes in: the building's own ground lies there. */
  function drawSimple() {
    const { shown } = street.stats;
    if (shown) { street.root.visible = false; ownGround(1); }
    try { light.quick!.draw(camera); } finally { if (shown) { street.root.visible = true; ownGround(0); } }
  }

  /** The dark slab a home of its own sits on; inside its house the floor below is the house's (else a black band sticks out round the walls). */
  function hideSlab() {
    const slab = model.root.getObjectByName('slab');
    if (slab) slab.layers.mask = building && !light.aside ? 0 : 1;
  }

  /** The street's own lamps light the house and the ground round it; without a street, the usual eight round the block. */
  function streetLamps() { light.surfaces.setLamps(street.lampHeads()); }

  /**
   * Standing in the home you look out of its windows at the yard and the house across it: the building stands whole round you then,
   * but for the wall right before your rooms (docs/BUILDING.md "Out of the windows"). From above it is cut open.
   */
  function lookOut() {
    const out = inRoom() && !poseTween && !light.aside;
    if (out && building && !light.software) building.house.sunOn(renderer, light.sunOutside, smallScreen());
    if (!building || building.lookOut === out) return;
    building.lookOut = out;
    applyFade(fade);
    fitShadow();
  }

  /** Walking, the picture starts nearer to the camera, so it can stand close to a wall; also on the way out, until the glide has left that wall. */
  function fitNear() {
    const near = walkState || (poseTween && camera.near < NEAR) ? THIRD.near : nearFor(camera.position.distanceTo(controls.target));
    if (Math.abs(near - camera.near) < camera.near * 0.02) return;
    camera.near = near;
    camera.updateProjectionMatrix();
  }

  /** From how far the whole building fits, metres; and how far under its middle the camera looks now (null: it is on its way). */
  let outsideFit = 0, aimed: number | null = null;
  /** What fitUpright found for the way the camera looks now. */
  let upright: { key: string; fit: ReturnType<typeof fitUpright> } | null = null;
  /** Outside: how far off you asked the camera to be, and where it stood for that. */
  let zoomed: { want: number; at: number } | null = null;
  /** Outside the camera looks lower the nearer and the lower it is, so the building stands on its street and not on the scene bar (camera-fit.ts aimDown). */
  function aimOutside() {
    const out = view === 'building' && !!building && !cameraTween && outsideFit > 0;
    controls.maxPolarAngle = view === 'building' && camera.aspect < 0.9 ? LOWEST.tall : LOWEST.wide;
    if (!out) { aimed = null; upright = null; zoomed = null; controls.minDistance = 4; return; }
    const { min, max } = building!.bounds, at = camera.position.clone().sub(controls.target);
    let far = at.length();
    const polar = Math.min(controls.maxPolarAngle, Math.acos(THREE.MathUtils.clamp(at.y / Math.max(far, 1e-3), -1, 1))), low = fromStreet(polar);
    let down = aimDown(polar, far, outsideFit, (max.y - min.y) / 2);
    controls.minDistance = 4;
    const azimuth = Math.atan2(at.x, at.z), key = [polar, azimuth, canvas.clientWidth || el.clientWidth, canvas.clientHeight || el.clientHeight, barTo, rowPx].map((v) => v.toFixed(3)).join();
    if (upright?.key !== key) upright = { key, fit: wholeFrom(polar, azimuth) };
    const fit = upright.fit;
    if (fit) {
      // How far off you ask it to be: it holds where the whole building just fits, and goes in when you ask for more.
      const moved = zoomed && Math.abs(far - zoomed.at) > 1e-3 ? far / zoomed.at : 1;
      let want = zoomed ? (moved > 1 && zoomed.at >= fit.dist - 1e-3 ? far : zoomed.want * moved) : far;
      // From the street the whole house stands between the bars, and you come no nearer: its roof was behind the keys, and the house across the street in the picture.
      const least = Math.min(controls.maxDistance, fit.dist * low);
      controls.minDistance = least;
      want = Math.max(want, least * HOLD);
      const to = Math.max(least, holdWhole(want, Math.min(controls.maxDistance, fit.dist)));
      if (Math.abs(to - far) > 1e-3) { camera.position.copy(controls.target).addScaledVector(at, to / Math.max(far, 1e-3)); far = to; anchorsDirty = true; }
      zoomed = { want, at: far };
      const whole = fit.down * fitted(far / fit.dist);
      down = whole + (1 - low) * aimDown(polar, far, fit.dist, (max.y - min.y) / 2);
    }
    if (aimed !== null && Math.abs(down - aimed) > 1e-4) { camera.position.y += aimed - down; controls.target.y += aimed - down; anchorsDirty = true; }
    aimed = down;
  }

  /** How much the camera still centres the whole building when it stands this many times as far off as that takes, 0..1. */
  const fitted = (times: number) => 1 - THREE.MathUtils.smoothstep(times, 1.05, 1.6);

  /** The building and what stands on its roofs between the bars, seen from this way. */
  function wholeFrom(polar: number, azimuth: number) {
    const w = canvas.clientWidth || el.clientWidth, h = canvas.clientHeight || el.clientHeight, b = building!, air = fromStreet(polar) < 1;
    return fitUpright(ui.plain(), w, h, b.bounds.getCenter(new THREE.Vector3()), polar, azimuth, air ? [...b.corners, ...b.onTop.flat()] : b.corners, airInsets(w, h, polar, rowPx, barTo));
  }

  /** The whole building on screen, from the home's own side (so its floor faces you), a little low so the walls show. */
  function buildingCamera() {
    const b = building!;
    const center = b.bounds.getCenter(new THREE.Vector3());
    const size = b.bounds.getSize(new THREE.Vector3());
    const [hx, hz] = b.homeMiddle;
    const off = Math.hypot(hx - center.x, hz - center.z);
    const seen = b.seenFrom;
    const azimuth = seen ? Math.atan2(seen[0], seen[1]) : off > 1 ? Math.atan2(hx - center.x, hz - center.z) : homeAngles().azimuth;
    const polar = 0.98;
    const base = viewFor(camera.aspect, center, Math.max(Math.hypot(size.x, size.z), size.y) * 0.8, polar, azimuth).pos.distanceTo(center);
    const whole = wholeFrom(polar, azimuth), dist = Math.max(whole ? whole.dist * 1.04 : 0, fitFrom(center, polar, azimuth, base, boxCorners(b.bounds)));
    if (whole) center.y -= whole.down * fitted(dist / whole.dist);
    outsideFit = dist;
    aimed = null;
    zoomed = null;
    controls.maxDistance = Math.max(40, dist * 1.6, Math.min(450, b.reach * 0.75));
    return { pos: new THREE.Vector3().setFromSphericalCoords(dist, polar, azimuth).add(center), target: center };
  }

  /**
   * `s` of the building stands (1 all of it, 0 its home lies open): the rest is cut away from the top down
   * (docs/BUILDING.md "The fly-in"). The home is drawn from when the cut comes down to its ceiling: before that it is
   * inside a solid house. On /tour nothing of the building shows.
   */
  function applyFade(s: number) {
    fade = s;
    light.surfaces.slice(s);
    street.clearView(s > 0.5 && !walkState?.out);
    if (building) building.root.visible = !light.aside;
    const whole = !!building && (light.aside ? s >= 0.999 : building.hidesHome);
    showWorld(!whole);
    ground.visible = !whole && light.aside;
    if (building) renderer.shadowMap.needsUpdate = true;
    updateGrid();
  }

  /** The ground grid belongs to the blueprint look: on /tour only (docs/TOUR.md "The grid backdrop"). */
  function updateGrid() {
    if (!groundGrid) return;
    groundGrid.visible = light.aside && !walkState && fade < 0.999;
    (groundGrid.material as THREE.LineBasicMaterial).opacity = 1 - fade;
  }

  function rebuildGrid() {
    const b = model.bounds;
    const key = [b.min.x, b.max.x, b.min.z, b.max.z, ground.position.y].map((n) => n.toFixed(2)).join(',');
    if (key === gridKey && groundGrid) return;
    gridKey = key;
    if (groundGrid) { scene.remove(groundGrid); disposeObject(groundGrid); }
    groundGrid = buildGroundGrid({ minX: b.min.x, maxX: b.max.x, minZ: b.min.z, maxZ: b.max.z }, ground.position.y + 0.004);
    scene.add(groundGrid);
    updateGrid();
  }

  /** The rooms' pictures and furniture models come in once the first frame is on screen (docs/MATERIALS.md "Loading"). */
  const rooms: RoomHost = {
    ...roomsFit(renderer, quality === 'low'),
    lit: () => !!scene.environment,
    upload: (t) => renderer.initTexture(t),
    moving: () => !disposed && !!tourRun?.shot && !tourRun.settled && tourRun.t0 !== WARM_FRAME,
    changed: (rebuild) => {
      if (disposed) return;
      // Nothing is built in the middle of a move: what came in waits for the end of a flight of the tour, and for the
      // drop while a piece is being dragged, as an edit does.
      if (rebuild && tourRun && !tourRun.settled) furnitureWaits = true;
      else if (rebuild) {
        furnitureWaits = false;
        if (dragging) queuedLayout ??= model.layout;
        else { build(model.layout); light.layoutChanged(model.layout, false); }
        schedulePrewarm();
      }
      requestRender();
    },
  };
  dressFor(rooms);
  squeezeFor(renderer);
  let furnitureWaits = false, furnished = false;
  /** Asks for them, once: after the first picture, or for a photograph taken before it (photo/studio.ts). */
  function furnish() {
    if (disposed || furnished) return;
    furnished = true;
    startRooms(rooms);
  }

  /**
   * Opening on the whole building, the home itself is never drawn, so its shaders are not built yet; built on the
   * first frame of the flight in, they would stall it for seconds on a slow device. Build them after the first frame.
   */
  function warmHome() {
    if (disposed || world.visible) return;
    schedulePrewarm(0);
  }

  let prewarmTimer = 0;
  /** Counts the prewarms: only the newest one's wait goes on to draw the first frame. */
  let prewarmGen = 0;
  /** One is on its way: a still picture waits for it (light/still.ts), or it would be made twice. */
  let prewarming = false;
  /**
   * The home's shaders depend on the building and photo (and on a stand-in's lights, a sun that casts a shadow or not): built
   * again shortly after any of them changes while the building view stands, so the next fly-in still finds them ready.
   */
  function schedulePrewarm(ms = 250) {
    if (disposed) return;
    stillReady = false;
    if (hold) { late = true; return; } // the first picture is being built: this goes with it
    if (prewarmTimer) clearTimeout(prewarmTimer);
    prewarmTimer = window.setTimeout(() => {
      prewarmTimer = 0;
      if (disposed || tourRun || walkState || view !== 'building' || !building || world.visible) return;
      light.surfaces.slice(0);
      showWorld(true);
      // Not three's compileAsync: it throws from its timer when a material it waits on is thrown away meanwhile
      // (a new building or photo). A newer prewarm makes this one stop waiting (compile-wait.ts).
      const gen = ++prewarmGen;
      const compiled = compileAndWait(renderer as unknown as Compiler, scene, camera, () => !disposed && gen === prewarmGen);
      applyFade(fade);
      prewarming = true;
      void compiled.then((ready) => (ready && gen === prewarmGen ? prewarmFlight() : undefined)).catch((e: unknown) => console.warn('Lumen: could not prepare the fly-in', e)).then(() => {
        if (gen !== prewarmGen || disposed) return;
        prewarming = false;
        if (light.still && !light.still.done) requestRender(); // a finished picture stays
      });
    }, ms);
  }

  /**
   * Once the shaders are built, what the fly-in shows is drawn once into a small corner, a shader or two a frame
   * (light/warm.ts), at last all of it with nothing culled: every texture goes up to the GPU, the GPU builds its own code for
   * each shader, and the sun's shadow takes in the home. The building is drawn again at once each time (the corner
   * never shows). So no frame of the fly-in stalls, and none before it (docs/BUILDING.md "Cheap"). Only while the building
   * view stands still.
   */
  function prewarmFlight(): Promise<void> | void {
    const gen = prewarmGen;
    const can = () => !(disposed || gen !== prewarmGen || tourRun || walkState || view !== 'building' || !building || world.visible || cameraTween || fadeTween);
    const draw = (last: boolean) => {
      let more = false;
      const culled: THREE.Object3D[] = [];
      try {
        light.surfaces.slice(0);
        showWorld(true);
        if (last) {
          scene.traverse((o) => { if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; } });
          uploadTextures();
          renderer.shadowMap.needsUpdate = true;
        }
        more = inCorner(() => (last ? void renderer.render(scene, camera) : light.warmer.step(scene, camera, 'screen'))) ?? false;
      } catch (e) {
        console.warn('Lumen: could not prepare the fly-in', e);
      } finally {
        for (const o of culled) o.frustumCulled = true;
        applyFade(fade);
        renderer.render(scene, camera);
      }
      return more;
    };
    if (!can()) return;
    // This draws on the canvas: the still view makes way, and starts afresh after it.
    light.still?.drop();
    if (!light.warms) { draw(true); return; }
    return light.warmer.all(() => draw(false), can).then((all) => { if (all) draw(true); });
  }

  let stillReady = false, openForStill = false;
  /** The building's still picture is done: the open home's shaders for one are made ready too, for when the flight has landed. */
  function stillAhead(still: NonNullable<typeof light.still>) {
    if (stillReady || view !== 'building' || !building || world.visible) return;
    stillReady = true;
    const gen = prewarmGen;
    still.ahead((draw) => {
      light.surfaces.slice(0);
      showWorld(true);
      openForStill = true;
      try { draw(); } finally { openForStill = false; applyFade(fade); }
    }, () => !disposed && gen === prewarmGen && view === 'building' && !world.visible && !cameraTween && !tourRun)
      .then((all) => { stillReady = all; }, (e) => console.warn('Lumen: could not prepare the still view', e));
  }

  function stepFade(now: number): boolean {
    const f = fadeTween!;
    const k = Math.min(1, (now - f.t0) / FLY_IN_MS);
    // In a flight the cut runs ahead of the camera going in, and behind it coming out (light/cut.ts cutEase).
    const p = f.flight ? (f.to < f.from ? 1 - cutEase(k, true) : cutEase(k, false)) : easeInOut(k);
    applyFade(f.from + (f.to - f.from) * p);
    anchorsDirty = true;
    if (k < 1) return true;
    fadeTween = null;
    return false;
  }

  function fadeTo(to: number, flight = false) {
    if (reducedMotion()) { fadeTween = null; applyFade(to); return; }
    fadeTween = { from: fade, to, t0: performance.now(), flight };
  }

  function setView(v: View) {
    if (view === v) return;
    view = v;
    emit('view', { view });
    tellOutside();
  }

  function jumpTo(v: CameraView) {
    endTween();
    camera.position.copy(v.pos);
    controls.target.copy(v.target);
    controls.update();
  }

  /** Brings the building in step with the layout: rebuilt when it, the rooms, north or where it stands change. True when it was. */
  function syncBuilding(next: HomeLayout): boolean {
    const north = next.site?.northDeg ?? 0, wall = wallTop(next.walls);
    // Drawn with its outside wall flush with the home's window wall (lib/seat-home.ts). With a house file that is used,
    // by the file's walls, which go where the building goes; one drawn on the plan itself already says where they are.
    const at = next.building && houseSpec ? seatHouse(houseSpec, next.building, north) : null;
    const own = at ? houseSpec!.bodies[houseSpec!.home.body]! : null;
    const shell = own && { footprint: own.outline.map((p) => housePoint(at!, p)), holes: (own.holes ?? []).map((r) => r.map((p) => housePoint(at!, p))) };
    const seated = next.building && !(at && houseSpec!.frame.on === 'plan') ? seatHome(next.building, next.rooms, next.walls, shell) : null;
    const stands = seated?.building ?? next.building, drawnNorth = north + (seated?.turn ?? 0), ways = doorWays(next.walls, next.rooms), seat = `${drawnNorth} ${stands?.origin} ${ways}`;
    if (builtFrom && builtFrom.wall === wall && builtFrom.building === next.building && builtFrom.rooms === next.rooms && builtFrom.north === north && builtFrom.house === houseSpec && builtFrom.seat === seat) return false;
    // On the Plan or in Settings nobody sees it, and every step of a drag there changes the rooms: it is built once, when
    // Home shows again (setActive).
    if (!active && building && next.building) return false;
    const first = !builtFrom, had = !!builtFrom?.building;
    // Out on the street, and the street's place or your building is about to change under your feet.
    if (!first && walkState?.out) leaveWalk(true);
    const before = building ? building.bounds.clone() : null;
    const swapped = had && !!next.building && builtFrom!.building!.osmId !== next.building.osmId;
    builtFrom = { building: next.building, rooms: next.rooms, north, house: houseSpec, wall, seat, drawnNorth };
    const turned = drawnNorth - north, askew = turned !== seatTurn;
    seatTurn = turned;
    const was = building;
    if (was) scene.remove(was.root);
    building = null;
    if (stands) {
      building = new BuildingView(stands, next.rooms, photoAnisotropy, drawnNorth, { house: houseSpec, small: quality !== 'high', wall, ways, onChange: requestRender, was });
      // Cut open, what is left of the house and the street round it stay: the home stands in its own real house (docs/BUILDING.md).
      building.stays = true;
      if (groundPhoto) building.setGround(groundPhoto, drawnNorth);
      scene.add(building.root);
      fitFar();
    }
    // With the home's own house file the pavement is where that says it is, which need not be where so many floors of so
    // much each would put it: else the house floats over the street, or is sunk into it.
    const heights = stands ? (building?.ownHouse ? building.house.heights : buildingHeights(stands)) : null;
    street.place(stands ? { origin: stands.origin, northDeg: drawnNorth, ground: heights!.ground } : null,
      next.rooms.map((r) => (r.polygon ?? []).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])) as [number, number][]).filter((r) => r.length > 2),
      stands ? { footprint: stands.footprint, holes: stands.holes ?? [], top: heights!.top } : null);
    streetLamps();
    light.dress(groundPhoto, drawnNorth);
    if (!first) { fitShadow(); renderer.shadowMap.needsUpdate = true; }
    was?.dispose();
    // The sun is where the sky has it, seen from the house as it is drawn now.
    if (askew && skyMode === 'live' && lastLive) setLiveSky(lastLive);
    // At creation the start view stands. Later, a building just chosen (Settings) shows whole on the Home tab,
    // unless you are walking or arranging inside; a building taken away while it showed lands you in the home.
    if (!first && !had && next.building && !walkState && !editMode && !tourRun) {
      fadeTween = null;
      setView('building');
      if (framed) jumpTo(buildingCamera());
    } else if (!first && had && building && view === 'building' && !fadeTween && !walkState && !editMode && !tourRun && (swapped || movedMuch(before, building.bounds))) {
      // Another building, or this one moved or grown a lot, while the building view shows: frame it afresh, or the
      // camera stays on where the old one was (inside its roof, say).
      if (framed) jumpTo(buildingCamera());
    } else if (!first && had && !next.building) {
      const out = view === 'building';
      fadeTween = null;
      setView('home');
      if (framed && out) jumpTo(homeView());
    }
    applyFade(tourRun ? 0 : view === 'building' && !fadeTween ? 1 : fade);
    anchorsDirty = true;
    if (frames > 0) schedulePrewarm();
    return true;
  }

  /** Whether a building's box moved or changed size by more than a fifth of its size. */
  function movedMuch(a: THREE.Box3 | null, b: THREE.Box3): boolean {
    if (!a) return true;
    const sa = a.getSize(new THREE.Vector3()), sb = b.getSize(new THREE.Vector3());
    const d = Math.max(1, Math.hypot(sa.x, sa.z));
    const shift = a.getCenter(new THREE.Vector3()).sub(b.getCenter(new THREE.Vector3())).setY(0).length();
    return shift > 0.2 * d || Math.abs(Math.hypot(sb.x, sb.z) - d) > 0.2 * d;
  }

  function goInside(roomId?: string, instant = false) {
    if (view !== 'building' || !building || tourRun || walkState?.out) return;
    setView('home');
    const to = (roomId ? roomView(roomId, 0.86, homeAngles().azimuth) : null) ?? homeView();
    if (instant) { fadeTween = null; applyFade(0); jumpTo(to); requestRender(); return; }
    fadeTo(0, true);
    flyTo(to, FLY_IN_MS, { via: null });
  }

  /**
   * The pose over the home both flights pass (lib/flight.ts hoverPose): high over the roof, looking down at the home,
   * from the side of `from` (the camera where the flight starts or ends outside), never nearer than `least` (the
   * home view's own distance, so the camera never dips in past it and back out).
   */
  function overHome(from: THREE.Vector3, least: number): Pose | null {
    if (!building) return null;
    const [hx, hz] = building.homeMiddle;
    const b = model.bounds;
    const span = b.isEmpty() ? 10 : Math.hypot(b.max.x - b.min.x, b.max.z - b.min.z);
    const theta = Math.atan2(from.x - hx, from.z - hz);
    const p = hoverPose([hx, hz], 0, building.bounds.min.y, building.bounds.max.y, span, theta);
    // Further off at the same angle (so higher) when the home view itself stands further off.
    if (p.radius < least) p.radius = least;
    return p;
  }

  /** Where the camera flies to from the building, and half way there: the Your home mark picks a window seen from those too. */
  function markAhead(): THREE.Vector3[] {
    const most = controls.maxDistance, home = homeView().pos, mid = new THREE.Vector3(building!.homeMiddle[0], 0, building!.homeMiddle[1]);
    controls.maxDistance = most;
    // The flight turns, tilts and nears evenly round the home (lib/flight.ts), never straight through.
    const [a, b] = [camera.position, home].map((p) => new THREE.Spherical().setFromVector3(p.clone().sub(mid))) as [THREE.Spherical, THREE.Spherical], turn = Math.atan2(Math.sin(b.theta - a.theta), Math.cos(b.theta - a.theta));
    return [new THREE.Vector3().setFromSphericalCoords((a.radius + b.radius) / 2, (a.phi + b.phi) / 2, a.theta + turn / 2).add(mid), home];
  }

  function showBuilding() {
    if (view === 'building' || !building || walkState || editMode || tourRun) return;
    setView('building');
    fadeTo(1, true);
    const to = buildingCamera();
    building.markToward(to.pos, false, markAhead); // the mark comes in on the window it stays on
    flyTo(to, FLY_IN_MS, { via: null });
  }

  /** A tap in the building view: on the home's floor (the first thing under it) it goes inside; elsewhere nothing. */
  function tapBuilding(clientX: number, clientY: number) {
    if (!building) return;
    toNdc(clientX, clientY);
    const first = raycaster.intersectObject(building.root, true).find((h) => h.object instanceof THREE.Mesh && h.object.visible);
    if (first && building.pickables.includes(first.object)) goInside();
  }

  // ---------- walking inside a room (docs/WALK.md) ----------

  type WalkState = {
    world: WalkWorld; yaw: number; pitch: number;
    /** The room you are in now (null in a doorway), and the room the camera goes back to. */
    roomId: string | null; back: string | null;
    keys: Set<string>; stick: WalkInput; last: number;
    /** The lamp that would be switched now: under the dot, or beside you (`near`). `thumb`: a stick aims, so near the dot will do. */
    aim: string | null; near: boolean; thumb: boolean;
    /** Where the mouse rests over the view (canvas pixels), no button held; null when it is not over it. */
    hover: { x: number; y: number } | null;
    /** How long you have stood still, s. */
    stood: number;
    /** Outside on the street (docs/WALK.md "Outside"): what you walk among there, and which street it is. Null indoors. */
    out: { walk: StreetWalk; place: OutdoorPlace; spec: StreetSpec } | null;
  };
  let walkState: WalkState | null = null;
  /** The camera on its way in to you, or `out` again over the home. */
  let poseTween: { way: Glide; out: boolean; p1: THREE.Vector3; q1: THREE.Quaternion; f0: number; f1: number; t0: number; dur: number; done?: () => void } | null = null;

  /** The way a camera turned like this looks. */
  const facingOf = (q: THREE.Quaternion): Facing => { const e = new THREE.Euler().setFromQuaternion(q, 'YXZ'); return [e.y, e.x]; };

  function setFov(f: number) {
    if (Math.abs(camera.fov - f) < 1e-3) return;
    camera.fov = f;
    camera.updateProjectionMatrix();
  }

  function finishGlide() {
    const g = poseTween;
    if (!g) return;
    poseTween = null;
    camera.position.copy(g.p1); camera.quaternion.copy(g.q1); setFov(g.f1);
    g.done?.();
    anchorsDirty = true;
  }

  /** Nothing to get over: outside, the glide goes straight (the home's walls are not in its way, the building's are asked about apart). */
  const OPEN_AIR: CameraWorld = { solid: [], top: Infinity };
  /** You walk in the home, not on the street. */
  function inRoom() { return !!walkState && !walkState.out; }

  function glideTo(p1: THREE.Vector3, q1: THREE.Quaternion, f1: number, dur: number, out: boolean, done?: () => void, world: CameraWorld = cameraWorld(model.layout)) {
    endTween();
    if (reducedMotion()) dur = 0;
    if (dur <= 0) {
      camera.position.copy(p1); camera.quaternion.copy(q1); setFov(f1);
      poseTween = null; anchorsDirty = true; done?.(); requestRender(); return;
    }
    const here = [camera.position.toArray(), facingOf(camera.quaternion)] as const, there = [p1.toArray(), facingOf(q1)] as const;
    const way = glideBetween(world, ...(out ? here : there), ...(out ? there : here));
    poseTween = { way, out, p1, q1, f0: camera.fov, f1, t0: performance.now(), dur, done };
    requestRender();
  }

  /** You stand here now; the camera glides to its place behind you, or into your eyes. */
  function glideToYou(ws: WalkState, pos: Point, dur: number) {
    walkRig.enter(model.layout, ws.world, pos, ws.yaw, ws.pitch, camera.aspect, true, ws.out?.place ?? null);
    const v = walkRig.view(ws.yaw, ws.pitch);
    ws.stood = OPEN.still; // what is in the way of the camera there opens while it is on its way
    if (ws.out) {
      // Through your own building it cuts.
      const through = ws.out.walk.crosses(camera.position.toArray(), v.pos.toArray());
      glideTo(v.pos, v.q, v.fov, through ? 0 : dur, false, requestRender, OPEN_AIR);
      return;
    }
    seeFrom(ws, v.pos, 0);
    glideTo(v.pos, v.q, v.fov, dur, false, requestRender); // one walking frame after: names the lamp under the dot
  }

  function emitWalk() {
    emit('walk', walkState?.out ? { on: true, roomId: null, outside: true } : { on: !!walkState, roomId: walkState?.roomId ?? null });
  }

  /** The floor point under a screen point, if the ray meets the floor. */
  function floorAt(clientX: number, clientY: number): Point | null {
    toNdc(clientX, clientY);
    const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const p = raycaster.ray.intersectPlane(floor, new THREE.Vector3());
    return p ? [p.x, p.z] : null;
  }

  /**
   * Walking in before what only walking shows was made ready (warmWalk): the picture that stands stays for the moment its shaders take
   * in the background, and the way in starts then. Drawn with at once, each of them would hold the page up by itself. The graphics card
   * builds its own code for them only when they are first drawn with: that is done in a corner too, with the old picture put back over it.
   */
  let walkWaits = 0, walkShows = 0;
  /** The picture that stands before a walk, to be put back: the finished one, or a copy. Null: this walk waits for nothing. */
  function beforeWalk(): (() => void) | null {
    snuff();
    const { still, quick } = light;
    if (!light.warms || light.aside || hold || simple || walkOpen.warm || walkState || !quick) return null;
    if (still?.done) return () => void still.redraw();
    drawHome();
    quick.keep();
    return () => quick.fade(1);
  }
  function waitForWalk(back: (() => void) | null) {
    if (!light.warms || light.aside || hold || walkOpen.warm) return;
    const mine = ++warmGen, t0 = performance.now(), glide = poseTween, current = () => !disposed && walkWaits === mine && !!walkState;
    walkWaits = mine;
    // With shaders to build, or a busy machine, that takes seconds, and the picture of the room before stood there under the new one's name.
    walkShows = t0 + WALK_SHOWS_MS;
    setTimeout(() => { if (current()) requestRender(); }, WALK_SHOWS_MS + 5);
    void compileAndWait(renderer as unknown as Compiler, scene, camera, current).then((built) => built && (back || simple) && light.warmer.all(() => {
      renderer.shadowMap.needsUpdate = false;
      try { return inCorner(() => light.warmer.step(scene, camera, 'screen')); } finally { if (simple) keepSimple(true); else back?.(); renderer.shadowMap.needsUpdate = true; }
    }, () => current() && performance.now() - t0 < (simple ? WALK_SLOW_MS : WALK_WAITS_MS), () => !simple || (!raf && atRest()))).catch((e: unknown) => console.warn('Lumen: could not prepare the walk', e)).then(() => {
      if (back && !simple && !light.still?.done) light.quick?.dispose();
      if (walkWaits !== mine) return;
      walkWaits = 0;
      if (simple) { softFrom = reducedMotion() ? 0 : performance.now(); renderer.shadowMap.needsUpdate = true; }
      else if (glide && poseTween === glide) glide.t0 += performance.now() - t0;
      requestRender();
    });
  }

  function walk(roomId: string, at?: { clientX: number; clientY: number }, by?: string): boolean {
    if (editMode || dragging || disposed || view === 'building' || tourRun) return false;
    const w = walkWorld(model.layout);
    if (!w.segs.length) return false;
    // A double tap whose first tap was seen here and already moved the view (a room shown on Home): the first one says where.
    const first = at && lastTap?.room === roomId && performance.now() - lastTap.t < 2000 ? lastTap.floor : null;
    lastTap = null;
    const s = startSpot(w, roomId, first ?? (at ? floorAt(at.clientX, at.clientY) : null), walkRig.behind(model.layout, w, camera.aspect), walkRig.picture(model.layout, w, camera.aspect));
    if (!s) return false;
    const back = walkState?.back ?? roomId, standing = beforeWalk();
    walkState = { world: w, yaw: s.yaw, pitch: walkRig.startPitch, roomId: walkRoomAt(w, s.pos) ?? roomId, back, keys: new Set(), stick: { forward: 0, right: 0 }, last: 0, aim: null, near: false, thumb: coarsePointer(), hover: null, stood: 0, out: null };
    ui.move(null); // a walk fills the whole picture: no step aside for a panel is left over in its first one
    controls.enabled = false;
    fullWalls();
    updateGrid();
    windowViews.setShown(true);
    rebuildCeiling();
    model.shadowRoof = true;
    renderer.shadowMap.needsUpdate = true;
    dressOpen();
    glideToYou(walkState, s.pos, 900);
    waitForWalk(standing);
    emitWalk();
    mouseIn(by);
    return true;
  }

  /** Walking in or out to the street, with a press of this kind of pointer (none: a key). */
  function mouseIn(by?: string) {
    // A computer walking in from a mouse click or a key: the mouse is locked to the view at once (in that same
    // gesture). A finger or a pen, even on a laptop with a touch screen, locks nothing.
    const ua = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
    if ((!by || by === 'mouse') && (!ua || ua.isActive)) lockMouse(!!ua);
    else emitMouse();
  }

  // ---------- walking outside (docs/WALK.md "Outside") ----------

  /** How far from the middle of your rooms you can walk, m; less far on a small or slow device. */
  const REACH_OUT = { big: 95, small: 65 } as const;
  let outsideReady = false;
  /** Whether `walkOutside` would work, short of finding a place to begin; said when it changes. */
  function tellOutside() {
    const ready = !disposed && view === 'building' && !hold && !!building && !walkState && !editMode && !tourRun && !light.aside && street.walkable() !== null;
    if (ready === outsideReady) return;
    outsideReady = ready;
    emit('outside', { ready });
  }

  /** The middle of the rooms' box, plan; without rooms, of your part of the building. */
  function roomsMiddle(): Point {
    const pts = model.layout.rooms.flatMap((r) => r.polygon ?? []).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
    if (!pts.length) return [building!.homeMiddle[0], building!.homeMiddle[1]];
    const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
    return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];
  }

  function walkOutside(by?: string): boolean {
    if (disposed || hold || editMode || dragging || tourRun || walkState || view !== 'building' || !building || light.aside) return false;
    const on = street.walkable();
    if (!on) return false;
    const walk = streetWalk({
      spec: on.spec, cars: on.cars, things: on.things, spot: on.spot, hidden: on.hidden,
      house: { rings: building.house.rings, entrances: building.house.entrances }, middle: roomsMiddle(), radius: on.small ? REACH_OUT.small : REACH_OUT.big, quality: on.small ? 'low' : 'high',
    });
    const start = walk.start();
    if (!start) return false;
    const place: OutdoorPlace = { height: walk.height, floor: walk.floor, near: walk.near };
    endTween();
    controls.enabled = false;
    ui.move(null);
    // Nothing waits for shaders here: a wait left from a walk indoors is over.
    walkWaits = 0;
    warmGen++;
    walkState = { world: walk.near(start.pos).walk, yaw: start.yaw, pitch: walkRig.startPitch, roomId: '', back: '', keys: new Set(), stick: { forward: 0, right: 0 }, last: 0, aim: null, near: false, thumb: coarsePointer(), hover: null, stood: 0, out: { walk, place, spec: on.spec } };
    openSight = null;
    street.clearView(false, true); // every house stands while you are among them
    updateGrid();
    glideToYou(walkState, start.pos, 900);
    emitWalk();
    tellOutside();
    mouseIn(by);
    return true;
  }

  /** Back to the view of the building from the street. `atOnce`: no glide, because what comes next moves the camera itself. */
  function leaveOutside(ws: WalkState, atOnce: boolean) {
    walkHide.show();
    walkRig.leave(true); // gone at once: left standing while it fades, its shadow would be drawn into the home's kept one
    updateGrid();
    lockPress = null;
    freeMouse();
    emitMouse();
    street.clearView(true, true);
    renderer.shadowMap.needsUpdate = true;
    const v = buildingCamera();
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(v.pos, v.target, camera.up));
    const cut = atOnce || ws.out!.walk.crosses(camera.position.toArray(), v.pos.toArray());
    glideTo(v.pos, q, BASE_FOV, cut ? 0 : 800, true, () => {
      controls.target.copy(v.target);
      controls.enabled = !dragging;
      controls.update();
    }, OPEN_AIR);
    emit('walk', { on: false, roomId: null, outside: true });
    tellOutside();
  }

  function leaveWalk(atOnce = false) {
    const ws = walkState;
    if (!ws) return;
    walkState = null;
    if (ws.out) { leaveOutside(ws, atOnce); return; }
    walkHide.show(); // now, not with the next frame: a hidden view draws none, and photographs copy what they find
    walkRig.leave();
    updateGrid();
    lockPress = null;
    freeMouse();
    emitMouse();
    windowViews.setShown(false);
    rebuildCeiling();
    model.shadowRoof = skyMode === 'live';
    renderer.shadowMap.needsUpdate = true;
    if (ws.aim) emit('aim', { fixtureId: null });
    lampLine.show(null);
    const v = (ws.back ? roomView(ws.back, 0.9, ws.yaw) : null) ?? homeView();
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(v.pos, v.target, camera.up));
    glideTo(v.pos, q, BASE_FOV, 800, true, () => {
      controls.target.copy(v.target);
      controls.enabled = !dragging;
      controls.update();
      updateCutaway();
    });
    emitWalk();
  }

  /** From behind you, or through your own eyes (docs/WALK.md "Seen from behind"). Still gliding in, it glides to the new place. */
  function setWalkCamera(c: WalkCamera) {
    if (c === walkRig.camera) return;
    const ws = walkState, aim = ws && !ws.out && !poseTween ? firstSeen()?.point : null;
    walkRig.setCamera(c, aim ? [aim.x, aim.y, aim.z] : null);
    if (ws && poseTween) { ws.pitch = walkRig.startPitch; glideToYou(ws, walkRig.pos, 500); }
    emit('walkcamera', { camera: c });
    requestRender();
  }

  /** One frame of walking: move with the keys and the stick, place the camera, name the lamp in the middle. */
  function walkFrame(now: number): boolean {
    const ws = walkState!;
    const k = keysInput(ws.keys);
    const input: WalkInput = {
      forward: THREE.MathUtils.clamp(k.forward + ws.stick.forward, -1, 1),
      right: THREE.MathUtils.clamp(k.right + ws.stick.right, -1, 1),
      turn: k.turn,
      run: k.run || !!ws.stick.run,
    };
    const turn = k.turn ?? 0, [spin, tilt] = ws.stick.look ?? [0, 0];
    // The mouse resting near an edge keeps turning; looking up or down stops at its limit, and so do the frames.
    const edge = ws.hover ? edgeLook(ws.hover.x, ws.hover.y, canvas.clientWidth, canvas.clientHeight) : null;
    const upDown = (edge?.pitch ?? 0) + tilt, pitching = !!upDown && clampPitch(ws.pitch + Math.sign(upDown) * 1e-3) !== ws.pitch;
    const moving = Math.abs(input.forward) + Math.abs(input.right) > 1e-3 || turn !== 0 || !!spin || !!edge?.yaw || pitching;
    const dt = ws.last ? (now - ws.last) / 1000 : 0, t = Math.min(dt, 0.1);
    ws.yaw += (turn * WALK.turn + spin + (edge?.yaw ?? 0)) * t;
    if (pitching) ws.pitch = clampPitch(ws.pitch + upDown * t);
    const from = walkRig.pos;
    const you = walkRig.step({ world: ws.world, input, yaw: ws.yaw, pitch: ws.pitch, aspect: camera.aspect, dt });
    ws.yaw = you.yaw;
    ws.pitch = you.pitch;
    // Standing still for a moment opens the rest of what the camera has passed: seen from behind only, and at once with Reduce Motion.
    ws.stood = from[0] === walkRig.pos[0] && from[1] === walkRig.pos[1] ? (reducedMotion() ? OPEN.still : ws.stood + t) : 0;
    const more = moving || you.more || (!ws.out && walkOpen.on && behindYou() && ws.stood < OPEN.still);
    ws.last = more ? now : 0;
    if (ws.out) {
      ws.world = ws.out.place.near(walkRig.pos).walk;
      openSight = null;
    } else {
      const room = roomOfWalk(model.layout, walkRig.pos, ws.yaw);
      if (room && room !== ws.roomId) { ws.roomId = room; emitWalk(); }
    }
    if (walkRig.landed !== null) emit('step', { floor: ws.out ? 'stone' : floorUnder(model.layout, walkRoomAt(ws.world, walkRig.pos) ?? ws.roomId, walkRig.pos), run: !!input.run, left: walkRig.landed === 0 });
    const v = walkRig.view(ws.yaw, ws.pitch);
    camera.position.copy(v.pos);
    camera.quaternion.copy(v.q);
    setFov(v.fov);
    if (!ws.out) seeFrom(ws, v.pos, dt);
    anchorsDirty = true;
    updateAim();
    return more;
  }

  // What opens for the camera behind you (docs/WALK.md "Walls open for the camera").

  /** Where you and the camera are, for what is in its way; null when nothing need be open. */
  let openSight: Sight | null = null;
  /** The camera is behind you, or on its way there: through your own eyes nothing is in its way. */
  const behindYou = () => walkRig.arm > THIRD.hide && walkRig.camera === 'third';

  /** The camera is at `cam` now, `dt` seconds after the last time (0: it was not there before). Through your own eyes nothing is in the way. */
  function seeFrom(ws: WalkState, cam: THREE.Vector3, dt: number) {
    const was = openSight?.cam, at = cam.toArray();
    // Where it will be a moment on, going on as it does: what it is about to go through is open by then.
    const on = (was && dt > 0 && dt < 0.1 ? at.map((v, i) => v + THREE.MathUtils.clamp(((v - was[i]!) / dt) * OPEN.soon, -1, 1)) : at) as Sight['on'];
    openSight = behindYou()
      ? { me: walkRig.pos, room: ws.roomId, cam: at, on, yaw: ws.yaw + walkRig.turnedIn.toe, pitch: ws.pitch - walkRig.turnedIn.dip, arm: walkRig.arm, still: ws.stood } : null;
  }

  /** Looks up what can open in the home as it is drawn now. `keep`: what is open stays so. */
  function dressOpen(keep = false) {
    if (walkRig.walls !== 'open' || walkState?.out) return;
    walkOpen.dress(model.layout, { walls: model.walls, doors: ceiling?.getObjectByName('shut-doors') ?? null, objectFor: (ref) => model.objectFor(ref) }, keep);
    mirrors.forget(); farShapes.reset();
  }

  /** One drawn frame of it; true while there is more to draw. */
  function openWalls(now: number): boolean {
    if (!walkOpen.on) return false;
    const more = walkOpen.tick(openSight, now, reducedMotion(), camera);
    // The walk is over and all is shut: the plan's own meshes again.
    if (!inRoom() && !poseTween && walkOpen.shut) walkOpen.undress();
    return more;
  }

  /** Walls that open, or that stop the camera. */
  function setWalkWalls(w: WalkWalls) {
    if (w === walkRig.walls) return;
    walkRig.walls = w;
    if (walkState && !walkState.out) {
      walkRig.setLayout(model.layout, walkRig.pos);
      if (w === 'open') dressOpen(); else walkOpen.undress();
    }
    requestRender();
  }

  let warmTimer = 0, warmGen = 0;
  /** What the fading looks were made ready for: their shaders depend on the lights. */
  let warmFor = '';
  const lightsNow = () => {
    const n: Record<string, number> = {};
    scene.traverseVisible((o) => { const l = o as THREE.Light; if (l.isLight) { const k = `${l.type}${l.castShadow ? '+' : ''}`; n[k] = (n[k] ?? 0) + 1; } });
    return JSON.stringify(n);
  };

  /**
   * Without a graphics card each step of it holds the page for a moment, so there it waits until nobody has pressed or
   * changed anything for a while: a dimmer, a switch and a key come first.
   */
  let touchedAt = -Infinity;
  const touched = () => { touchedAt = performance.now(); };
  for (const e of TOUCHES) window.addEventListener(e, touched, { capture: true, passive: true });
  const handsOff = () => !light.software || performance.now() - touchedAt > HANDS_OFF_MS;

  /** Someone may walk seen from behind here, and there is something to make ready for it. */
  const warms = () => !disposed && walkRig.camera === 'third' && (walkRig.walls === 'open' || !!personFile);

  /** Nothing is drawn for now: a good moment, a little later, to make walking from behind ready. */
  function planWarmWalk() {
    if (!warms()) return;
    if (warmTimer) clearTimeout(warmTimer);
    warmTimer = window.setTimeout(() => { warmTimer = 0; void warmWalk(); }, WARM_MS);
  }

  /** At rest at home or standing still on a walk: a frame nobody sees may take a moment. */
  const walkRests = () => !disposed && active && (!raf || (flame.playing && !fine && !asked)) && !tourRun && !dragging && !editMode && !poseTween && !cameraTween && !fadeTween && world.visible && framed;

  /**
   * The first time a wall fades its shader would be built in the middle of the picture, a quarter of a second or more, and
   * the person's pictures would be sent to the graphics chip as he comes in. So he is fetched, and the whole home compiled
   * in its fading look, while nothing moves; then it is drawn into a small corner, a few shaders a frame and at last all of
   * it, and the picture is drawn again at once each time as it was (docs/WALK.md "Cheap"). Again when the lights change what the shaders are.
   */
  async function warmWalk() {
    const key = lightsNow(), opens = walkRig.walls === 'open';
    if (!walkRests() || !warms() || warmFor === key) return;
    if (!handsOff()) { planWarmWalk(); return; }
    const gen = ++warmGen, guest = !walkOpen.on, dress = () => { if (opens && guest) rehearse(dressOpen); }, undress = () => { if (opens && guest) walkOpen.undress(); };
    // On a connection that is paid for by the bit he is fetched when someone walks in.
    const person = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData ? null : walkRig.makeReady();
    dress();
    walkOpen.warm = false;
    walkOpen.wear(true);
    const compiled = compileAndWait(renderer as unknown as Compiler, scene, camera, () => !disposed && gen === warmGen);
    walkOpen.wear(false);
    undress();
    await person;
    if (!(await compiled) || gen !== warmGen) return;
    if (!walkRests() || !warms() || lightsNow() !== key || guest !== !walkOpen.on) { planWarmWalk(); return; }
    const props = (renderer as unknown as Compiler).properties;
    const dressed = (draw: () => void) => {
      dress();
      walkOpen.wear(true);
      walkRig.wear(true);
      try { draw(); } finally { walkRig.wear(false); walkOpen.wear(false); undress(); }
    };
    const putBack = () => {
      if (flame.playing) { const now = performance.now(); flame.draw(now, sparks(now), true); return; }
      if (!light.still?.redraw()) { mirrors.before('screen', walkState && walkRig.pos); renderer.render(scene, camera); } // the finished picture stays finished
      lampLine.draw(camera, performance.now(), true); // and so does the line round the lamp you mean
    };
    // A shader or two a frame (light/warm.ts), so the page never stands still for it; whatever happens meanwhile comes first.
    if (light.warms || light.software) {
      light.warmer.least = light.software ? 3 : 1;
      const can = () => gen === warmGen && walkRests() && handsOff() && warms() && lightsNow() === key && guest === !walkOpen.on;
      const all = await light.warmer.all(() => {
        let more = false;
        dressed(() => {
          renderer.compile(scene, camera); // nothing is built again: the fading looks are new ones, and hear which shader is theirs
          rehearse(() => { more = inCorner(() => light.warmer.step(scene, camera, 'walk')); });
          if (!more && light.software) walkOpen.keep(props);
        });
        putBack();
        return more;
      }, can);
      if (!all) { if (gen === warmGen && !disposed) planWarmWalk(); return; }
    }
    // At last all of it at once, for its pictures. Where the processor draws that is a second's work: there they come as they are seen.
    if (!light.software) {
      dressed(() => { rehearse(drawInCorner); walkOpen.keep(props); });
      putBack();
    }
    walkOpen.warm = true;
    warmFor = key;
  }

  /** The whole scene and the line round a lamp once into a small corner of the canvas, nothing left out. The caller draws the picture again at once. */
  function drawInCorner() {
    const culled: THREE.Object3D[] = [], scissor = renderer.getScissorTest(), box = renderer.getScissor(new THREE.Vector4()), port = renderer.getViewport?.(new THREE.Vector4());
    try {
      scene.traverse((o) => { if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; } });
      renderer.setScissorTest(true);
      renderer.setViewport?.(0, 0, PREWARM_PX[0], PREWARM_PX[1]);
      renderer.setScissor(0, 0, PREWARM_PX[0], PREWARM_PX[1]);
      renderer.render(scene, camera);
      const lamp = [...views.values()][0]?.group;
      if (lamp) lampLine.warm(lamp, camera);
    } catch (e) {
      console.warn('Lumen: could not prepare the walk', e);
    } finally {
      for (const o of culled) o.frustumCulled = true;
      if (port) renderer.setViewport?.(port);
      renderer.setScissor(box);
      renderer.setScissorTest(scissor);
    }
  }

  type WalkHit = { kind: 'fixture' | 'window'; id: string; point: THREE.Vector3 } | { kind: 'wall'; index: number; at: Point };

  /**
   * While walking, the first thing drawn under a screen point (the centre dot when none), within 12 m of you. What stands
   * between the camera and you is passed over, as your own figure is (it is not in the world): you reach what is ahead of you.
   */
  function firstSeen(clientX?: number, clientY?: number): THREE.Intersection | undefined {
    camera.updateMatrixWorld(); // moved this frame and not drawn yet: aim from where it is now
    if (clientX === undefined || clientY === undefined) { ndc.set(0, 0); raycaster.setFromCamera(ndc, camera); }
    else toNdc(clientX, clientY);
    raycaster.far = 12 + walkRig.arm;
    const hits = raycaster.intersectObjects(world.children, true);
    raycaster.far = Infinity;
    return hits.find((h) => h.object.visible && !walkRig.between(h.point) && !walkOpen.isOpen(h.object));
  }

  /**
   * What a tap or a click there reaches: a lamp, a window, or a wall on the side you are on. A lamp behind a wall is not
   * under it; furniture, floors, the ceiling and a wall's far side (which only the camera sees) are nothing.
   */
  function walkHit(clientX?: number, clientY?: number): WalkHit | null {
    if (walkState?.out) return null; // on the street nothing is pressed, and the hidden home is not to be met by a ray
    const h = firstSeen(clientX, clientY);
    let o: THREE.Object3D | null = h?.object ?? null;
    while (o && !o.userData?.kind && !o.userData?.wall) o = o.parent;
    if (!h || !o) return null;
    if (o.userData.kind === 'fixture' || o.userData.kind === 'window') return { kind: o.userData.kind, id: o.userData.id as string, point: h.point };
    const index = o.userData.index as number, w = o.userData.wall ? model.layout.walls[index] : undefined;
    if (!w || !sameSide(w, walkRig.pos, [camera.position.x, camera.position.z])) return null;
    return { kind: 'wall', index, at: [h.point.x, h.point.z] };
  }

  /** A finger is wider than a point: the first lamp up to this far round it, px, when there is none right under it. */
  const FINGER = [12, 24] as const;
  function tapHit(clientX: number, clientY: number): WalkHit | null {
    const hit = walkHit(clientX, clientY);
    if (hit?.kind === 'fixture') return hit;
    for (const r of FINGER) for (let i = 0; i < 8; i++) {
      const near = walkHit(clientX + r * Math.cos((i * Math.PI) / 4), clientY + r * Math.sin((i * Math.PI) / 4));
      if (near?.kind === 'fixture') return near;
    }
    return hit;
  }

  /** The Hue light behind a lamp, as last told; none for a lamp that has none. */
  const lightOf = (id: string): Light | undefined => {
    const fixture = views.get(id)?.fixture;
    return fixture && lastHome ? lampLight(fixture, new Map(lastHome.lights.map((l) => [l.id, l]))) : undefined;
  };

  /** The lamps in the room you stand in that can be switched, and where their light comes from. */
  const lampsHere = (ws: WalkState): Lamp[] => [...views.values()].filter((v) => v.fixture.roomId === ws.roomId && lightOf(v.fixture.id)).map((v) => ({ id: v.fixture.id, at: v.source.toArray() }));

  /**
   * Which lamp you would switch now: the one under the dot; else one beside you that your hand can reach; else, when a
   * thumb aims, one very near the dot that you see. It gets a line round it. True when that line is to be drawn anew.
   */
  function updateAim(): boolean {
    const ws = walkState;
    if (!ws || ws.out) return false;
    const hit = walkHit();
    let id = hit?.kind === 'fixture' ? hit.id : null, near = false;
    if (!id) {
      const lamps = lampsHere(ws);
      id = lampBeside(lamps, walkRig.pos, ws.yaw, ws.near ? ws.aim : null);
      near = !!id;
      if (!id && ws.thumb) id = lampsByDot(lamps, camera.position.toArray(), ws.yaw + walkRig.turnedIn.toe, ws.pitch - walkRig.turnedIn.dip).find((l) => seenLamp(l))?.id ?? null;
    }
    const light = id ? lightOf(id) : undefined;
    const fresh = lampLine.show(light ? views.get(id!)!.group : null, light?.reachable);
    if (id !== ws.aim || near !== ws.near) {
      ws.aim = id;
      ws.near = near;
      emit('aim', near ? { fixtureId: id, near } : { fixtureId: id });
    }
    return fresh;
  }

  /** Nothing is between the camera and this lamp. */
  function seenLamp(l: Lamp): boolean {
    const p = new THREE.Vector3(...l.at).project(camera), r = canvas.getBoundingClientRect();
    const hit = walkHit(r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height);
    return hit?.kind === 'fixture' && hit.id === l.id;
  }

  /** A lamp's switch is under its shade, on the side you stand at: this far under where its light comes from, m, and this far over its foot. */
  const SWITCH = { under: 0.24, over: 0.12 } as const;
  /** The lamp is switched, at once. Your hand goes to it, or points at it. */
  function switchLamp(id: string, at?: THREE.Vector3) {
    emit('select', { kind: 'fixture', id });
    const v = views.get(id);
    if (!v || !lightOf(id)?.reachable) return;
    let to = at && !canTouch(walkRig.pos, at.toArray()) ? at : null;
    if (!to) {
      const from = new THREE.Vector3(walkRig.pos[0], REACH.shoulder, walkRig.pos[1]), foot = v.fixture.kind === 'table_lamp' || v.fixture.kind === 'floor_lamp' ? v.fixture.position[1] + SWITCH.over : -Infinity;
      to = v.source.clone();
      to.y = Math.max(foot, to.y - SWITCH.under);
      raycaster.set(from, to.clone().sub(from).normalize());
      to = raycaster.intersectObject(v.group, true)[0]?.point ?? to;
    }
    walkRig.reachFor(to.toArray());
    requestRender();
  }

  function look(dx: number, dy: number, perPx: number = WALK.lookPerPx) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    turnBy(-dx * perPx, -dy * perPx);
  }

  /** Turn the view by radians: yaw to the left, pitch up (stopping 80° from level). Not while gliding in or out. */
  function turnBy(yaw: number, pitch: number) {
    const ws = walkState;
    if (!ws || poseTween) return;
    ws.yaw += yaw;
    ws.pitch = clampPitch(ws.pitch + pitch);
    requestRender();
  }

  // ---------- the mouse locked to the view while walking (docs/WALK.md "Moving") ----------
  // A computer only. The arrow hides and the centre dot is the pointer (docs/SOUNDS-AND-CURSOR.md); every move turns
  // the view, so turning never runs out. Esc, another window or a sheet frees the mouse; a click on the view locks it
  // again. A browser that won't lock it (some desktop app views) keeps the hover look with the edge bands.

  /** A finger or a pen is the main pointer: nothing is locked. */
  const coarsePointer = () => !!window.matchMedia?.('(pointer: coarse)').matches;
  /** False once this browser has refused a lock it never granted: the hover look for the rest of the session. */
  let lockSupported = typeof canvas.requestPointerLock === 'function';
  let lockEverGranted = false;
  let lockAsking = false;
  /** When the lock was last asked for: a browser that never answers may be asked again after a while. */
  let lockAskedAt = -Infinity;
  /** Whether the pending ask came from a known click, tap or key: only its refusal means the browser won't lock. */
  let lockGesture = false;
  /** A browser that neither grants nor refuses the lock: after this long the ask counts as refused. */
  let lockTimer = 0;
  /** When the lock was last let go while walking (Esc, another window, a sheet), for the Esc that may follow it. */
  let lockLostAt = -Infinity;
  /** A press while locked: a click (moved less than a tap's slop) acts on what is under the dot. */
  let lockPress: { pointerId: number; t: number; travel: number } | null = null;
  let lastMouse: WalkMouse = { locked: false, supported: lockSupported, asking: false };

  const mouseLocked = () => !!walkState && document.pointerLockElement === canvas;
  /** The locked way applies: walking, a computer, and a browser that locks. */
  const lockMode = () => !!walkState && lockSupported && !coarsePointer();

  function emitMouse() {
    const m: WalkMouse = { locked: mouseLocked(), supported: lockSupported, asking: !!walkState && lockAsking };
    if (m.locked === lastMouse.locked && m.supported === lastMouse.supported && m.asking === lastMouse.asking) return;
    lastMouse = m;
    emit('walkmouse', m);
  }

  function stopLockTimer() {
    if (lockTimer) clearTimeout(lockTimer);
    lockTimer = 0;
  }

  /** The lock was refused, or never came. Only a refusal of an ask from a known click or key, before any lock was
   *  granted this session, means the browser won't lock: one outside a gesture (or a cooldown after Esc) does not. */
  function lockRefused(missing = false) {
    if (!lockAsking && !missing) return;
    stopLockTimer();
    const gesture = lockGesture;
    lockAsking = false;
    lockGesture = false;
    if (!lockEverGranted && (gesture || missing)) lockSupported = false;
    if (walkState) walkState.hover = null;
    emitMouse();
  }

  /** Ask for the lock: only from a click, a tap or a key (the browser refuses it otherwise). `gesture`: the ask is
   *  known to come from one. */
  function lockMouse(gesture: boolean) {
    if (!lockMode() || mouseLocked() || (lockAsking && performance.now() - lockAskedAt < 1500)) { emitMouse(); return; }
    lockAsking = true;
    lockGesture = gesture;
    lockAskedAt = performance.now();
    stopLockTimer();
    lockTimer = window.setTimeout(() => { lockTimer = 0; if (lockAsking) lockRefused(); }, 1500);
    try {
      const p = canvas.requestPointerLock() as unknown;
      if (p && typeof (p as Promise<void>).then === 'function') (p as Promise<void>).catch(() => lockRefused());
    } catch { lockRefused(true); return; }
    emitMouse();
  }

  function freeMouse() {
    lockAsking = false;
    lockGesture = false;
    stopLockTimer();
    if (document.pointerLockElement !== canvas) return;
    try { document.exitPointerLock(); } catch { /* already free */ }
  }

  /** Whether the last pointerlockchange left the view holding the mouse: a repeated change while it does is no new grant. */
  let lockHeld = false;
  const onLockChange = () => {
    const mine = document.pointerLockElement === canvas;
    const was = lockHeld;
    lockHeld = mine;
    if (mine && was) { emitMouse(); return; } // still ours (a browser may say so twice): nothing to do
    if (mine) {
      const wanted = lockAsking;
      lockAsking = false;
      lockGesture = false;
      stopLockTimer();
      lockEverGranted = true;
      lockSupported = true;
      // Granted after the walk ended, or after a sheet asked for the mouse back meanwhile: let go at once.
      if (!walkState || !wanted) { freeMouse(); emitMouse(); return; }
      walkState.hover = null;
    } else if (walkState) lockLostAt = performance.now(); // any release while walking: a doubled Esc stays in
    lockPress = null;
    emitMouse();
  };
  const onLockError = () => lockRefused();
  document.addEventListener('pointerlockchange', onLockChange);
  document.addEventListener('pointerlockerror', onLockError);

  const editable = (t: EventTarget | null) => {
    const el = t as HTMLElement | null;
    return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName ?? ''));
  };
  /** Focus in a menu, list or dialog (the time-of-day menu stays open while walking): its arrows are its own. */
  const inWidget = (t: EventTarget | null) =>
    !!(t as Element | null)?.closest?.('[role=listbox],[role=menu],[role=dialog],[role=radiogroup],[role=slider]');
  const onKeyDown = (e: KeyboardEvent) => {
    const ws = walkState;
    if (!ws || !active) return;
    // macOS sends no keyup for keys let go while Cmd is down: drop them all so nothing walks on alone.
    if (e.metaKey || e.key === 'Meta') { clearKeys(); return; }
    if (editable(e.target) || inWidget(e.target) || e.ctrlKey || e.altKey) return;
    if (e.code === 'Escape' || e.key === 'Escape') {
      // The first Esc only frees the mouse (the browser may let go of it before this key arrives); the next one leaves.
      if (document.pointerLockElement === canvas) {
        lockLostAt = performance.now();
        try { document.exitPointerLock(); } catch { /* already free */ }
        return;
      }
      if (performance.now() - lockLostAt < 200) return;
      leaveWalk();
      return;
    }
    // Enter or Space with nothing else focused: switch the lamp under the dot (keyboard, screen readers).
    if ((e.code === 'Enter' || e.code === 'Space') && (e.target === document.body || e.target === canvas || e.target === document.documentElement)) {
      e.preventDefault();
      if (ws.aim) switchLamp(ws.aim);
      return;
    }
    // E switches the lamp with the line round it; with none it turns you to the right, as it always did.
    if (e.code === 'KeyE' && ws.aim && lightOf(ws.aim) && !e.repeat && !ws.keys.has('KeyE')) { e.preventDefault(); switchLamp(ws.aim); return; }
    if (e.code === 'KeyE' && e.repeat && !ws.keys.has('KeyE')) return; // still held down from that
    if (e.code === 'KeyV') { if (!e.repeat) setWalkCamera(walkRig.camera === 'third' ? 'first' : 'third'); return; }
    if (!WALK_KEYS.has(e.code)) return;
    e.preventDefault();
    ws.keys.add(e.code); // held on the way in, it counts from the moment you stand there
    requestRender();
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === 'Meta') { clearKeys(); return; }
    walkState?.keys.delete(e.code);
  };
  const clearKeys = () => { if (walkState) { walkState.keys.clear(); walkState.stick = { forward: 0, right: 0 }; walkState.hover = null; } };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', clearKeys);

  let ceiling: THREE.Group | null = null;
  /** What closes the home while you walk, and is there only then: the ceilings, and the doors that lead out of it. */
  function rebuildCeiling() {
    if (ceiling) { world.remove(ceiling); disposeObject(ceiling); ceiling = null; }
    if (!inRoom()) return;
    ceiling = buildCeiling(model.layout.rooms, model.layout.walls, model.layout.fixtures);
    ceiling.add(buildShutDoors(model.layout));
    world.add(ceiling);
  }

  // ---------- anchors ----------

  const v3 = new THREE.Vector3(), mid = new THREE.Vector3();
  /** Each room's label point, worked out once per polygon. */
  const labelAt = new WeakMap<object, [number, number]>();
  const roomLabelAt = (poly: HomeLayout['rooms'][number]['polygon']) => {
    let p = labelAt.get(poly);
    if (!p) { p = labelPoint(poly); labelAt.set(poly, p); }
    return p;
  };
  /** The box round these places on the view, px, as much of it as shows; null when all are behind the camera or beside the view. */
  function boxOnView(points: readonly THREE.Vector3[]): Box | null {
    const w = canvas.clientWidth, h = canvas.clientHeight, b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const p of points) {
      p.project(camera);
      if (!(p.z < 1)) continue;
      const x = (p.x * 0.5 + 0.5) * w, y = (-p.y * 0.5 + 0.5) * h;
      b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y);
    }
    return b.x1 > 0 && b.y1 > 0 && b.x0 < w && b.y0 < h ? { x0: Math.max(b.x0, 0), y0: Math.max(b.y0, 0), x1: Math.min(b.x1, w), y1: Math.min(b.y1, h) } : null;
  }

  function computeAnchors(): Record<string, Anchor> {
    const out: Record<string, Anchor> = {};
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const project = (p: THREE.Vector3): Anchor => {
      v3.copy(p).project(camera);
      const x = (v3.x * 0.5 + 0.5) * w;
      const y = (-v3.y * 0.5 + 0.5) * h;
      // A camera framed before the canvas had a size projects to NaN: such an anchor is not drawn (no NaN reaches an SVG).
      if (!Number.isFinite(x) || !Number.isFinite(y)) return { x: 0, y: 0, visible: false };
      return { x, y, visible: v3.z < 1 && x > -20 && y > -20 && x < w + 20 && y < h + 20 };
    };
    // The lamps' buttons and the rooms' tags belong inside: while the building still stands round the camera (the
    // fly-in until the home's floor has gone, the fly-out from its start) they are not shown.
    const outside = !!building && fade > 0.12 && !tourRun;
    const inside = (p: THREE.Vector3): Anchor => {
      const a = project(p);
      return outside ? { ...a, visible: false } : a;
    };
    for (const [id, v] of views) out[id] = { ...inside(mid.copy(v.group.position).add(v.middleDelta)), at: mid.toArray() };
    // A room's tag sits well inside it (an L-shaped room's box middle can lie in the room next to it).
    for (const r of model.layout.rooms) {
      if (!r.polygon.length) continue;
      const [x, z] = roomLabelAt(r.polygon);
      out[`room:${r.id}`] = inside(new THREE.Vector3(x, 0.05, z));
    }
    // In a flight the mark stays on the home until its lamps and names take over: something always says which one is yours.
    if (building && !tourRun && !walkState && fade > 0.12) {
      const at = building.markAt(camera.position, !!fadeTween, markAhead);
      out['building:home'] = project(at);
      out['building:roof'] = { ...project(building.overHome()), over: building.onTop.map((c) => {
        const p = c.map((v) => project(v)), x = p.map((q) => q.x), y = p.map((q) => q.y);
        return { l: Math.min(...x), t: Math.min(...y), r: Math.max(...x), b: Math.max(...y) };
      }) };
    }
    // The tour's dimension lines run along the home's box on the plan (docs/TOUR.md "00 Floor plan").
    if (tourRun) {
      const hb = homeBox(model.layout);
      if (hb.width > 0 || hb.depth > 0) {
        out['tour:nw'] = project(new THREE.Vector3(hb.minX, 0, hb.minZ));
        out['tour:ne'] = project(new THREE.Vector3(hb.maxX, 0, hb.minZ));
        out['tour:se'] = project(new THREE.Vector3(hb.maxX, 0, hb.maxZ));
        out['tour:sw'] = project(new THREE.Vector3(hb.minX, 0, hb.maxZ));
      }
    }
    return out;
  }

  // ---------- picking ----------

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function toNdc(clientX: number, clientY: number) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
  }

  /** The first tagged thing under the pointer, skipping hidden objects and untagged ones (walls). */
  function hitTagged(clientX: number, clientY: number): THREE.Object3D | null {
    toNdc(clientX, clientY);
    const hits = raycaster.intersectObjects(world.children, true);
    for (const h of hits) {
      if (!h.object.visible) continue; // raycasting ignores `visible`; hidden things must not be picked
      let o: THREE.Object3D | null = h.object;
      while (o && !o.userData?.kind) o = o.parent;
      // From the dollhouse a tap goes through the glass to the room behind it.
      if (o && o.userData.kind !== 'window') return o;
    }
    return null;
  }

  function pick(clientX: number, clientY: number): EngineRef | null {
    const o = hitTagged(clientX, clientY);
    const kind = o?.userData.kind;
    return kind === 'fixture' || kind === 'furniture' ? { kind, id: o!.userData.id as string } : null;
  }

  // ---------- edit: drag a lamp or a piece of furniture across the floor ----------

  // The pointer is projected onto a level plane at the item's own height (a lamp's light source,
  // a piece of furniture's base), not the floor: under the angled camera a floor hit lands metres
  // behind a ceiling lamp.
  let editMode = false;
  let dragging: EngineRef | null = null;
  let grab: { dx: number; dz: number } | null = null;
  /** A table lamp's drag: from the pointer to the lamp on screen. */
  let held: [number, number] | null = null;
  let queuedLayout: HomeLayout | null = null;
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hit = new THREE.Vector3();

  function pointerOnPlane(clientX: number, clientY: number) {
    toNdc(clientX, clientY);
    return raycaster.ray.intersectPlane(plane, hit);
  }

  /** From the pointer to where `obj` is drawn, in screen pixels. */
  function screenOffset(obj: THREE.Object3D, clientX: number, clientY: number): [number, number] {
    const r = canvas.getBoundingClientRect(), p = obj.getWorldPosition(new THREE.Vector3()).project(camera);
    return [r.left + ((p.x + 1) / 2) * r.width - clientX, r.top + ((1 - p.y) / 2) * r.height - clientY];
  }

  function beginDrag(target: EngineRef | string, clientX?: number, clientY?: number) {
    const ref: EngineRef = typeof target === 'string' ? { kind: 'fixture', id: target } : target;
    const obj = model.objectFor(ref);
    const height = model.dragHeight(ref);
    dragging = obj && height !== null ? { kind: ref.kind, id: ref.id } : null;
    controls.enabled = !dragging;
    grab = null;
    held = null;
    if (!dragging || !obj) return;
    if (model.isTableLamp(dragging)) {
      if (clientX !== undefined && clientY !== undefined) held = screenOffset(obj, clientX, clientY);
      return;
    }
    plane.constant = -height!;
    if (clientX !== undefined && clientY !== undefined && pointerOnPlane(clientX, clientY)) {
      grab = { dx: obj.position.x - hit.x, dz: obj.position.z - hit.z };
    }
  }

  function dragTo(clientX: number, clientY: number) {
    if (!dragging) return;
    const obj = model.objectFor(dragging);
    if (!obj) return;
    if (model.isTableLamp(dragging)) {
      // Held by the spot on screen it was taken by, so it can climb from the floor onto a table and down again.
      held ??= screenOffset(obj, clientX, clientY);
      const x = clientX + held[0], y = clientY + held[1];
      const spot = model.tableSpot((h) => {
        plane.constant = -h;
        const p = pointerOnPlane(x, y);
        return p ? [p.x, p.z] : null;
      });
      if (!spot || !model.moveTo(dragging, spot.p[0], spot.p[1], spot.y)) return;
      model.markBad(true, dragging);
      anchorsDirty = true;
      requestRender();
      return;
    }
    if (!pointerOnPlane(clientX, clientY)) return;
    // No grab point from beginDrag: keep the item where it was relative to the first move.
    grab ??= { dx: obj.position.x - hit.x, dz: obj.position.z - hit.z };
    if (!model.moveTo(dragging, hit.x + grab.dx, hit.z + grab.dz)) return;
    model.markBad(true, dragging);
    anchorsDirty = true;
    requestRender();
  }

  function finishDrag(): EngineRef | null {
    const ref = dragging;
    dragging = null;
    grab = null;
    controls.enabled = true;
    return ref;
  }

  function flushQueuedLayout() {
    if (!queuedLayout) return;
    const next = queuedLayout;
    queuedLayout = null;
    if (build(next)) requestRender();
  }

  function endDrag(): boolean {
    const ref = finishDrag();
    if (!ref) return false;
    const done = model.commit(ref);
    model.markBad(editMode);
    if (done) {
      renderer.shadowMap.needsUpdate = true;
      emit('move', { kind: ref.kind, id: ref.id, position: done.position, roomId: done.roomId });
    }
    anchorsDirty = true;
    flushQueuedLayout();
    requestRender();
    return !!done;
  }

  /** A drag the browser took away (pointercancel): the item goes back, nothing is saved. */
  function cancelDrag() {
    const ref = finishDrag();
    if (!ref) return;
    model.revert(ref);
    model.markBad(editMode);
    anchorsDirty = true;
    flushQueuedLayout();
    requestRender();
  }

  // ---------- pointer: taps select, presses on furniture in edit mode drag it ----------

  const TAP_SLOP = 6;
  /** When the finger or button actually went down or up, not when this busy page got to it: a slow frame
   *  between the two must not turn a quick tap into a long press. */
  const eventTime = (e: Event) => (e.timeStamp > 0 ? e.timeStamp : performance.now());
  /** The last tap on a room, and the floor under it: a second one soon after walks in there (docs/WALK.md "Getting in"). */
  let lastTap: { x: number; y: number; t: number; room: string; floor: Point | null } | null = null;
  let walkDrag: { pointerId: number; x: number; y: number; lx: number; ly: number; t: number; moved: boolean } | null = null;
  let down: { x: number; y: number; t: number; id: number } | null = null;
  let canvasDrag: { pointerId: number; x: number; y: number; moved: boolean } | null = null;

  // Capture phase: on the canvas itself this runs before OrbitControls' own listener, so a press
  // on furniture can switch orbiting off before the controls start a rotate.
  const onDown = (e: PointerEvent) => {
    // The tour: the view is not turned or tapped by hand (its own layer takes swipes).
    if (tourRun) return;
    if (walkState) {
      // A press on the view takes the keyboard back from a button on top (the "?", say), so Enter and W A S D
      // then work in the room instead of pressing that button again.
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && focused !== document.body && !editable(focused)) focused.blur();
      // A computer with the mouse locked: a press is a click on what is under the dot, or the start of a look.
      // Only the left button clicks; a finger or a pen on a touch laptop goes the touch way below.
      if (e.pointerType === 'mouse' && mouseLocked()) {
        if (!lockPress && e.button === 0) lockPress = { pointerId: e.pointerId, t: eventTime(e), travel: 0 };
        return;
      }
      // A computer with the mouse free: a click on the view only locks it again (no lamp, no wall).
      if (e.pointerType === 'mouse' && lockMode()) {
        if (e.button === 0) lockMouse(true);
        return;
      }
      // Walking: a drag looks around, a tap turns a lamp on or off. Any finger: the other thumb may be
      // on the stick (the primary pointer then), and you look with this one.
      if (walkDrag) return;
      walkState.hover = null; // a drag looks around; the mouse at an edge turns again once it is let go and moved
      walkDrag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, t: eventTime(e), moved: false };
      try { canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      return;
    }
    if (!e.isPrimary) return;
    down = { x: e.clientX, y: e.clientY, t: eventTime(e), id: e.pointerId };
    if (!editMode || dragging || e.button > 0) return;
    const ref = pick(e.clientX, e.clientY);
    if (ref?.kind !== 'furniture') return;
    beginDrag(ref, e.clientX, e.clientY);
    if (!dragging) return;
    canvasDrag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    try { canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  };
  const onMove = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && mouseLocked()) {
      // Every move turns the view by a drag's rate, button held or not; one huge jump is dropped.
      const t = lockedLook(e.movementX, e.movementY);
      if (!t) return;
      if (lockPress) lockPress.travel += Math.hypot(e.movementX, e.movementY);
      turnBy(t.yaw, t.pitch);
      return;
    }
    const wd = walkDrag;
    if (wd && e.pointerId === wd.pointerId) {
      if (!wd.moved && Math.hypot(e.clientX - wd.x, e.clientY - wd.y) < TAP_SLOP) return;
      if (!wd.moved) { wd.lx = e.clientX; wd.ly = e.clientY; }
      wd.moved = true;
      look(e.clientX - wd.lx, e.clientY - wd.ly);
      wd.lx = e.clientX; wd.ly = e.clientY;
      return;
    }
    const ws = walkState;
    // The mouse freed (Esc, another window, a sheet) in a browser that locks: it turns nothing until a click locks it.
    if (ws && !wd && e.pointerType === 'mouse' && lockMode()) { ws.hover = null; return; }
    if (ws && !wd && e.pointerType === 'mouse' && e.buttons === 0) {
      // A computer: moving the mouse looks around, no button held (the arrow stays: no pointer lock). The first
      // move over the view only says where the mouse is. A sheet or menu with the keyboard (the wall sheet, the
      // time of day) has the mouse too: reaching for it turns nothing, until a click on the view.
      if (inWidget(document.activeElement)) { ws.hover = null; return; }
      const r = canvas.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      if (ws.hover) look(x - ws.hover.x, y - ws.hover.y, WALK.hoverPerPx);
      ws.hover = { x, y };
      requestRender();
      return;
    }
    const d = canvasDrag;
    if (!d || e.pointerId !== d.pointerId) return;
    // Jitter during a tap is not a drag.
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < TAP_SLOP) return;
    d.moved = true;
    dragTo(e.clientX, e.clientY);
  };
  /** While walking, act on what a click hit: a lamp or a window's glass is a select, a wall opens its sheet. A sheet or
   *  a card wants the arrow back to be reached, so the mouse is let go. */
  function walkClick(hit: WalkHit | null) {
    const ws = walkState;
    if (!ws || !hit) return;
    if (hit.kind === 'fixture') { switchLamp(hit.id, hit.point); return; }
    freeMouse();
    if (hit.kind === 'wall') emit('wall', { roomId: ws.roomId, wallIndex: hit.index, at: hit.at });
    else emit('select', { kind: 'window', id: hit.id });
  }
  const onUp = (e: PointerEvent) => {
    if (tourRun) { down = null; return; }
    const lp = lockPress;
    if (lp && e.pointerId === lp.pointerId) {
      lockPress = null;
      // A click with the mouse locked: whatever is under the dot in the middle, not under the hidden arrow.
      if (lp.travel < TAP_SLOP && eventTime(e) - lp.t <= 600 && mouseLocked()) walkClick(walkHit());
      return;
    }
    const wd = walkDrag;
    if (wd && e.pointerId === wd.pointerId) {
      walkDrag = null;
      try { canvas.releasePointerCapture(e.pointerId); } catch { /* already released */ }
      if (wd.moved || eventTime(e) - wd.t > 600 || !walkState) return;
      walkClick(e.pointerType === 'mouse' ? walkHit(e.clientX, e.clientY) : tapHit(e.clientX, e.clientY));
      return;
    }
    const d = canvasDrag;
    if (d && e.pointerId === d.pointerId) {
      canvasDrag = null;
      try { canvas.releasePointerCapture(e.pointerId); } catch { /* already released */ }
      if (d.moved) { down = null; endDrag(); return; }
      cancelDrag(); // a press without a move: no drag, fall through to the tap
    }
    if (!down || e.pointerId !== down.id) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const quick = eventTime(e) - down.t < 600;
    down = null;
    if (moved > TAP_SLOP || !quick) return;
    if (view === 'building') { tapBuilding(e.clientX, e.clientY); return; }
    const o = hitTagged(e.clientX, e.clientY);
    const kind = o?.userData.kind as string | undefined;
    const id = o?.userData.id as string | undefined;
    // Which room the tap was in: a floor, or the room a lamp or a piece of furniture belongs to.
    const room = kind === 'room' ? id!
      : kind === 'furniture' ? (o!.userData.roomId as string | undefined) ?? null
      : kind === 'fixture' ? model.layout.fixtures.find((f) => f.id === id)?.roomId ?? null
      : null;
    const t = eventTime(e);
    if (!editMode && room && lastTap && lastTap.room === room && t - lastTap.t < WALK.doubleMs
      && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < WALK.doublePx) {
      lastTap = null;
      if (walk(room, { clientX: e.clientX, clientY: e.clientY }, e.pointerType)) return;
    }
    lastTap = room ? { x: e.clientX, y: e.clientY, t, room, floor: floorAt(e.clientX, e.clientY) } : null;
    if (kind === 'fixture' || kind === 'room') emit('select', { kind, id: id! });
    else if (kind === 'furniture' && editMode) emit('select', { kind: 'furniture', id: id! });
    else if (kind === 'furniture' && o!.userData.roomId) emit('select', { kind: 'room', id: o!.userData.roomId as string });
    else emit('select', { kind: 'none', id: null });
  };
  /** The mouse left the view (for the top bar, the scenes, another window): it stops turning. */
  const onLeave = () => { if (walkState) walkState.hover = null; };
  const onCancel = (e: PointerEvent) => {
    if (lockPress?.pointerId === e.pointerId) lockPress = null;
    if (walkDrag?.pointerId === e.pointerId) walkDrag = null;
    if (down?.id === e.pointerId) down = null;
    if (canvasDrag?.pointerId !== e.pointerId) return;
    canvasDrag = null;
    cancelDrag();
  };
  canvas.addEventListener('pointerdown', onDown, { capture: true });
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('pointerleave', onLeave);

  // ---------- the home tour (docs/TOUR.md "Engine API (CONTRACT v1.18)") ----------
  // The UI asks for shots; the engine moves the camera, raises or lowers the walls and turns parts from blueprint to
  // real. It draws only while a shot moves or fills (and while the dollhouse cut settles): 0 frames while it is read.

  type TourRun = {
    insets: TourInsets;
    /** The boxes the blueprint fades from (TourControl.setMask), CSS px; null: the insets as strips. */
    rects: MaskRect[] | null;
    saved: { pos: THREE.Vector3; target: THREE.Vector3; fade: number; controls: boolean; ground: boolean; fov: number };
    /** focusRoom while the tour runs: where the camera goes when it ends (left out: nowhere new). */
    back?: string | null;
    /** setEditMode while the tour runs, applied when it ends. */
    edit?: boolean;
    /**
     * The newest setTimeOfDay or setLiveSky while the tour runs, applied when it ends: Live's sun steps every 30 s,
     * too little to see, and the tour draws nothing while a step is read (docs/TOUR.md "Performance").
     */
    sky?: () => void;
    shot: TourShot | null;
    t0: number;
    /** The tour's typical frame time so far, ms (lib/tour-shots.ts typicalFrame). */
    typical: number;
    instant: boolean;
    settled: boolean;
    cam: { s0: THREE.Spherical; s1: THREE.Spherical; t0v: THREE.Vector3; t1v: THREE.Vector3 } | null;
    /** How much of the dolly this flight gets (lib/tour-shots.ts dollyAmount): room to room only. */
    dolly: number;
    /** How tall the walls stand: 0 the plan's 2 cm, 1 full (before the cut). */
    level0: number; level1: number; level: number;
    /** The rooms that are real once the shot is still ('all' on the whole home), and their walls: by index, the span
     *  of each that is real (null: the whole wall). */
    real: 'all' | Set<string>;
    realWalls: Map<number, WallSpan | null> | null;
    /** On a room shot: the angle it is seen from, picked once when the shot starts (from where the camera was). */
    azimuth: number | null;
    /** On a room shot: that room's walls and which way is out of it, so the walls between you and it are cut too. */
    roomCut: Map<number, OwnWall>;
    /** On a room shot: the room's centre of area (a wall between it and the camera is cut too). */
    roomCentre: [number, number];
    /** On a room shot: the room's outline (the walls of the home in front of it are cut too, frontWallCut). */
    roomPoly: [number, number][];
    /** The screen mask's strength: from, to, and now (it follows the words, lib/tour-shots.ts maskStrength). */
    mask0: number; mask1: number; mask: number;
    /** Parts that fill in after landing, and parts going back to blueprint at the start of the move. */
    filling: TourPart[]; unfilling: TourPart[]; fillStarted: boolean;
    ring0: number; ring1: number;
    /** How strong the blueprint is on the rest of the home (fill, edges), from and to: weaker while a room is shown. */
    focus0: Focus; focus1: Focus; focus: Focus;
    /** Each wall's dollhouse cut as it eases (1 whole, 0.4 cut). */
    cut: WeakMap<THREE.Object3D, number>;
    lampsShown: boolean;
    last: number;
    phase: TourPhase | null;
    /** The GPU is still building the tour's shaders (compileTour): no frames yet, and the first shot waits. */
    warming: boolean;
    pending: { shot: TourShot; o?: { instant?: boolean } } | null;
    /** The tour's own fill light on the real parts (off: the sky's light, as on Home). */
    fill: boolean;
    /** The plan's fly-in from the building view (TourStartOptions `from`): the flight's poses; null once landed. */
    outside: { a: Pose; via: Pose | null } | null;
    /** The projection's offset when a 'home' shot started (it eases to none: Home's own view has none). */
    offset0: [number, number];
  };
  let tourRun: TourRun | null = null;
  /** A room's own wall on a room shot: which way is out of the room, and the middle of its stretch along the room. */
  type OwnWall = { out: [number, number]; mid: [number, number] };
  /** A room's own walls and its centre, for the cut (lib/tour-shots.ts ownWallCut). */
  function roomCutOf(roomId: string): { cut: Map<number, OwnWall>; centre: [number, number]; poly: [number, number][] } {
    const room = tourRooms(model.layout).find((x) => x.id === roomId);
    const cut = new Map<number, OwnWall>();
    for (const w of roomWalls(model.layout, roomId)) {
      const len = Math.hypot(w.wall.b[0] - w.wall.a[0], w.wall.b[1] - w.wall.a[1]) || 1;
      const t0 = Math.min(...w.spans.map((x) => x[0])), t1 = Math.max(...w.spans.map((x) => x[1]));
      const tm = (t0 + t1) / 2 / len;
      cut.set(w.index, { out: w.outward, mid: [w.wall.a[0] + (w.wall.b[0] - w.wall.a[0]) * tm, w.wall.a[1] + (w.wall.b[1] - w.wall.a[1]) * tm] });
    }
    return { cut, centre: room ? polygonCentre(room.polygon) : [0, 0], poly: room ? room.polygon.map(([x, z]) => [x, z] as [number, number]) : [] };
  }
  /** The furniture of a room as blocks on the plan (lib/tour-shots.ts blockOccluders). */
  function roomBlocks(roomId: string): Block[] {
    return model.layout.furniture.filter((f) => f.roomId === roomId && f.size).map((f) => ({
      x: f.position[0], z: f.position[2], w: f.size![0], d: f.size![2], h: f.size![1] + Math.max(0, f.position[1] ?? 0), rotation: f.rotation,
    }));
  }
  /** The blueprint's strength on the rest of the home: fill, edges, floors (blueprint.ts setBlueprintStrength), and how
   *  much it fades toward the HUD, the card and the controls (setBlueprintMask: on a room shot, where it spills past them). */
  type Focus = [number, number, number, number];
  let ring: THREE.Mesh | null = null;
  let ringKey = '';

  /**
   * The tour's fill on the real parts (TOUR_FILL): on, the hemisphere light turns neutral and at least TOUR_FILL.hemi
   * strong and the key light comes up from the home's south-east, high; off, the sky's own values come back. Light
   * strength and colour only: no shader changes.
   */
  function applyTourFill(on: boolean) {
    if (!on) {
      hemi.color.set(currentSky.hemiSky);
      hemi.groundColor.set(currentSky.hemiGround);
      hemi.intensity = currentSky.hemiIntensity;
      tourKey.intensity = 0;
      return;
    }
    hemi.color.set(TOUR_FILL.sky);
    hemi.groundColor.set(TOUR_FILL.ground);
    hemi.intensity = Math.max(currentSky.hemiIntensity, TOUR_FILL.hemi);
    const c = model.bounds.getCenter(new THREE.Vector3());
    tourKey.target.position.set(c.x, 0, c.z);
    tourKey.position.set(c.x + 4, 9, c.z + 6);
    tourKey.target.updateMatrixWorld();
    tourKey.updateMatrixWorld();
    tourKey.intensity = TOUR_FILL.keyIntensity;
  }

  /** The low quality path outlines walls and floors only (docs/TOUR.md "Performance"). */
  const edgesFor = (p: TourPart) => quality === 'high' || p.kind === 'wall' || p.kind === 'floor';

  /**
   * The real rooms' walls, each with the span along it that is real: the stretch that runs along a real room (from
   * roomWalls), out to the wall's end when it reaches within a wall's thickness of it; null when that is all of it.
   */
  function wallsOf(real: 'all' | Set<string>): Map<number, WallSpan | null> | null {
    if (real === 'all') return null;
    const out = new Map<number, WallSpan | null>();
    for (const id of real) {
      for (const w of roomWalls(model.layout, id)) {
        const len = Math.hypot(w.wall.b[0] - w.wall.a[0], w.wall.b[1] - w.wall.a[1]);
        const half = (Number.isFinite(w.wall.thickness) && w.wall.thickness! > 0 ? w.wall.thickness! : 0.12) / 2;
        let t0 = Math.min(...w.spans.map((x) => x[0])), t1 = Math.max(...w.spans.map((x) => x[1]));
        // roomWalls' spans reach WALL_REACH past the room's corners on the wall's line: back to the corner itself.
        const pad = half + WALL_REACH;
        const atA = t0 <= 0.02, atB = t1 >= len - 0.02;
        t0 = atA ? -half - 0.01 : t0 + pad;
        t1 = atB ? len + half + 0.01 : t1 - pad;
        const had = out.get(w.index);
        if (had === null) continue;
        if (had) { t0 = Math.min(t0, had[0]); t1 = Math.max(t1, had[1]); }
        out.set(w.index, t0 <= -half && t1 >= len + half ? null : [t0, t1]);
      }
    }
    return out;
  }

  const spanKey = (s: WallSpan | null | undefined) => (s ? `${s[0].toFixed(3)},${s[1].toFixed(3)}` : 'whole');

  function isRealPart(p: TourPart, real: 'all' | Set<string>, walls: Map<number, WallSpan | null> | null): boolean {
    if (real === 'all') return true;
    if (p.kind === 'slab') return false;
    if (p.kind === 'wall') return !!walls?.has(Number(p.id));
    return !!p.roomId && real.has(p.roomId);
  }

  /** Whether a piece of furniture takes less floor than PLAN_SMALL_M2 (worked out once per piece). */
  function smallOnPlan(p: TourPart): boolean {
    if (p.kind !== 'furniture') return false;
    let a = p.obj.userData.bpFoot as number | undefined;
    if (a === undefined) {
      const s = new THREE.Box3().setFromObject(p.obj).getSize(new THREE.Vector3());
      a = s.x * s.z;
      p.obj.userData.bpFoot = a;
    }
    return a < PLAN_SMALL_M2;
  }

  /** The look a part has once the current shot is still (lamps hide while the walls are down, small furniture on the plan). */
  function lookFor(r: TourRun, p: TourPart): Look {
    if (p.kind === 'fixture' && !r.lampsShown) return 'hidden';
    if (r.shot?.kind === 'plan' && smallOnPlan(p)) return 'hidden';
    return isRealPart(p, r.real, r.realWalls) ? 'real' : 'blueprint';
  }

  function applyPartLook(p: TourPart, look: Look) {
    const changed = setLook(p, look, edgesFor(p));
    // A real wall of a room shot is real only along that room (blueprint.ts setWallSpan).
    if (p.kind === 'wall') setWallSpan(p, look === 'real' ? tourRun?.realWalls?.get(Number(p.id)) ?? null : null, edgesFor(p));
    if (!changed || p.kind !== 'fixture' || look !== 'real') return;
    // A lamp that turns real shows its light again, glows and all.
    const v = views.get(p.id);
    if (v?.userColor && v.userIntensity !== undefined && !tweens.has(p.id)) applyLamp(p.id, v.userColor, v.userIntensity);
  }

  /** Free space for framing a shot, px: the tour's insets plus a margin. */
  function tourFitInsets(): FitInsets {
    const i = tourRun?.insets ?? { top: 0, right: 0, bottom: 0, left: 0 };
    const n = (x: number) => (Number.isFinite(x) && x > 0 ? x : 0);
    return { l: n(i.left) + TOUR_MARGIN, r: n(i.right) + TOUR_MARGIN, t: n(i.top) + TOUR_MARGIN, b: n(i.bottom) + TOUR_MARGIN };
  }

  const canvasSize = () => ({ w: canvas.clientWidth || el.clientWidth, h: canvas.clientHeight || el.clientHeight });

  /**
   * The projection's middle moves to the middle of the free space, so a shot framed round its target sits between the
   * HUD and the card instead of under one of them.
   */
  function applyTourOffset() {
    const { w, h } = canvasSize();
    if (!w || !h) return;
    const [x, y] = tourOffset();
    // Home's own view has no offset: a 'home' shot eases it away (tourFrame), and keeps none once there.
    const k = tourRun?.shot?.kind === 'home' ? (tourRun.settled ? 0 : 1) : 1;
    camera.setViewOffset(w, h, x * k, y * k, w, h);
    applyTourMask();
  }
  /** The projection's offset that centres the free space between the tour's insets, px. */
  function tourOffset(): [number, number] {
    const ins = tourFitInsets();
    return [(ins.r - ins.l) / 2, (ins.b - ins.t) / 2];
  }

  /**
   * The blueprint fades out round the HUD, the card and the controls (the boxes the UI sent with setMask, or the insets
   * as strips), so they sit on clean navy; everywhere else it runs to the screen's edges.
   */
  function applyTourMask() {
    const { w, h } = canvasSize();
    if (!w || !h || !tourRun) return;
    const i = tourRun.insets;
    const n = (x: number) => (Number.isFinite(x) && x > 0 ? x : 0);
    const free = Math.min(w - n(i.left) - n(i.right), h - n(i.top) - n(i.bottom));
    const rects = tourRun.rects ?? insetRects(w, h, i);
    setBlueprintMask({ w, h, pr: renderer.getPixelRatio(), rects, feather: maskFeather(free) });
  }

  function tourSetMask(rects: readonly MaskRect[] | null) {
    const r = tourRun;
    if (!r || disposed) return;
    const next = rects ? rects.map((x) => ({ x: x.x, y: x.y, w: x.w, h: x.h })) : null;
    const key = (v: MaskRect[] | null) => (v ? v.map((x) => [x.x, x.y, x.w, x.h].map(Math.round).join(',')).join(';') : '');
    if (key(next) === key(r.rects)) return;
    r.rects = next;
    applyTourMask();
    // Seen only where the mask shows: a still view draws the one frame it needs, a moving one picks it up anyway.
    if (r.mask > 0 && r.settled) requestRender();
  }

  /** A view round `center` from these angles, as close as it can be with every point inside the free space. */
  function tourFit(
    center: THREE.Vector3, polar: number, azimuth: number, span: number, pts: THREE.Vector3[], pad: Partial<FitInsets> = {},
    centre = false,
  ): CameraView {
    const { w, h } = canvasSize();
    const i0 = tourFitInsets();
    const ins = { l: i0.l + (pad.l ?? 0), r: i0.r + (pad.r ?? 0), t: i0.t + (pad.t ?? 0), b: i0.b + (pad.b ?? 0) };
    // Before the canvas has a size (the stage is still going fullscreen) the aspect is NaN: frame for a square, and the
    // first resize frames the shot again (reframeTour).
    const aspect = Number.isFinite(camera.aspect) && camera.aspect > 0 ? camera.aspect : 1;
    let first = viewFor(aspect, center, span, polar, azimuth).pos.distanceTo(center);
    if (!Number.isFinite(first) || first <= 0) first = Math.max(1, span) * 2;
    const roomy = w > 0 && h > 0 && w - ins.l - ins.r >= 40 && h - ins.t - ins.b >= 40;
    const fit = roomy ? fitDistance(camera, w, h, center, polar, azimuth, first * 0.3, pts, ins) : first;
    let dist = Number.isFinite(fit) && fit > 0 ? fit : first;
    // A room: what is seen (floor and wall tops) sits in the middle of the free space, not its floor's middle.
    if (centre && roomy) {
      const c = centreOn(camera, w, h, center, polar, azimuth, dist, pts, ins);
      const d2 = fitDistance(camera, w, h, c, polar, azimuth, first * 0.3, pts, ins);
      if (Number.isFinite(d2) && d2 > 0 && Number.isFinite(c.x) && Number.isFinite(c.z)) { center = c; dist = d2; }
    }
    return { pos: new THREE.Vector3().setFromSphericalCoords(dist, polar, azimuth).add(center), target: center.clone() };
  }

  /** The phone layout: the HUD on top and the card docked at the bottom, nothing at the sides. */
  function tourDocked(): boolean {
    const i = tourRun?.insets;
    return !!i && !(i.left > 0) && !(i.right > 0);
  }

  /** The home's 3/4 angles for the free space (a tall free space turns the home's long side up the screen). */
  function tourAngles() {
    const { w, h } = canvasSize();
    const ins = tourFitInsets();
    const fw = w - ins.l - ins.r, fh = h - ins.t - ins.b;
    const aspect = fw > 40 && fh > 40 ? fw / fh : camera.aspect;
    const size = model.bounds.getSize(new THREE.Vector3());
    const portrait = aspect < 0.9;
    return { azimuth: portrait === (size.x >= size.z) ? -0.62 + Math.PI / 2 : -0.62, polar: portrait ? 0.78 : 0.86 };
  }

  /**
   * Every wall as it stands on a room shot seen from `azimuth`: the room's own walls between it and the camera, and the
   * outer walls facing the camera, cut to 0.4 of their height (as applyLevel cuts them); the rest full height.
   */
  function occluders(roomCut: Map<number, OwnWall>, centre: [number, number], azimuth: number, blocks: Occluder[] = [], poly: [number, number][] = []): Occluder[] {
    const [dx, dz] = azimuthDir(azimuth);
    const out: Occluder[] = [];
    for (const wg of model.walls?.children ?? []) {
      const u = wg.userData as { wall?: boolean; exterior?: boolean; nx?: number; nz?: number; index?: number };
      const w = u.wall ? model.layout.walls[u.index ?? -1] : undefined;
      if (!w) continue;
      const own = roomCut.get(u.index!);
      const facing = own ? ownWallCut(own.out, own.mid, centre, [dx, dz])
        : (!!u.exterior && u.nx! * dx + u.nz! * dz > 0.3) || frontWallCut(w.a, w.b, poly, centre, [dx, dz]);
      const h = Number.isFinite(w.height) && w.height! > 0 ? w.height! : WALL_HEIGHT;
      out.push({ a: w.a, b: w.b, height: (facing ? CUT : 1) * h });
    }
    return out.concat(blocks);
  }

  /** Where a shot's camera lands (docs/TOUR.md "What the owner sees"). */
  function shotView(shot: TourShot): CameraView | null {
    // Home's own view, exactly: the opening and Back from a room end where Home's camera rests (no jump at end()).
    if (shot.kind === 'home') return homeView();
    const b = model.bounds;
    const center = b.getCenter(new THREE.Vector3());
    center.y = 0;
    const size = b.getSize(new THREE.Vector3());
    if (shot.kind === 'plan') {
      // Straight above, the plan's up the screen's up, with just room round it for the dimension lines.
      const m = 0.25;
      const pts = [
        new THREE.Vector3(b.min.x - m, 0, b.min.z - m), new THREE.Vector3(b.max.x + m, 0, b.min.z - m),
        new THREE.Vector3(b.max.x + m, 0, b.max.z + m), new THREE.Vector3(b.min.x - m, 0, b.max.z + m),
      ];
      // The dimension lines run along the bottom and the left (Tour.tsx PlanMarks): room for them there. The plan's
      // short HUD words leave the HUD column's right part free: the plan may come up to `planLeft`.
      const i0 = tourRun?.insets;
      const gain = i0 && Number.isFinite(i0.planLeft) && i0.planLeft! < i0.left ? i0.left - Math.max(0, i0.planLeft!) : 0;
      const left = Math.max(PLAN_DIM_PX, PLAN_DIM_REACH - TOUR_MARGIN - (i0?.left ?? 0) + gain) - gain;
      const pad = { l: left, b: PLAN_DIM_PX };
      const first = tourFit(center, PLAN_POLAR, 0, Math.max(size.x, size.z) + 2 * m, pts, pad);
      // The room for the dimension lines is on two sides only: slide the plan away from them by half of it (the
      // projection's middle stays the free space's), and fit again, so the plan takes the rest of the width.
      const { h } = canvasSize();
      const ppm = h / (2 * first.pos.distanceTo(first.target) * Math.tan((camera.fov * Math.PI) / 360));
      if (!(ppm > 0) || !Number.isFinite(ppm)) return first;
      const moved = center.clone().add(new THREE.Vector3(-pad.l / 2 / ppm, 0, pad.b / 2 / ppm));
      return tourFit(moved, PLAN_POLAR, 0, Math.max(size.x, size.z) + 2 * m, pts, pad);
    }
    if (shot.kind === 'room') {
      const rooms = tourRooms(model.layout);
      const i = rooms.findIndex((r) => r.id === shot.roomId);
      if (i < 0) return null;
      const poly = rooms[i]!.polygon;
      const box = roomBox(poly);
      let area2 = 0;
      poly.forEach(([x, z], k) => { const [x2, z2] = poly[(k + 1) % poly.length]!; area2 += x * z2 - x2 * z; });
      const area = Math.abs(area2) / 2;
      // A small room, or one with tall furniture (cupboards, shelves over TALL_FURNITURE_M), is seen from higher up, so
      // its floor shows past them.
      const tall = roomBlocks(shot.roomId).some((f) => f.h > TALL_FURNITURE_M);
      const steep = area < SMALL_ROOM_M2 || tall ? SMALL_ROOM_POLAR : ROOM_POLAR;
      // From the angle that sees most of its floor past its own walls (and the cut ones) and its furniture, and no more
      // than a short turn from where the camera is (docs/TOUR.md "01 … R, one room"). Picked once per shot, so the
      // framing holds still.
      const r = tourRun;
      let azimuth = r && r.shot === shot && r.azimuth !== null ? r.azimuth : null;
      const { cut, centre, poly: own } = roomCutOf(shot.roomId);
      const blocks = blockOccluders(roomBlocks(shot.roomId));
      const share = (a: number, pol: number) => visibleShare(poly, occluders(cut, centre, a, blocks, own), pol, a);
      if (azimuth === null) {
        const from = camera.position.clone().sub(controls.target);
        const now = from.x * from.x + from.z * from.z > 1e-6 ? Math.atan2(from.x, from.z) : undefined;
        azimuth = bestAzimuth(roomAzimuths(tourAngles().azimuth, i), (a) => share(a, steep), now, swingGain(area));
      }
      // Then as low as still shows its floor: rooms of SMALL_ROOM_M2 or more are seen nearer the 3/4 view.
      const az = azimuth;
      const polar = area < SMALL_ROOM_M2 ? steep : pickPolar([LOW_ROOM_POLAR, steep], (pol) => share(az, pol));
      // The room's own outline, floor and wall tops (cut ones lower), and on a computer a thin ring of the home round
      // it; on a phone the room alone, so it fills the space between the HUD and the card (docs/TOUR.md "Framing").
      const docked = tourDocked();
      const top = Math.max(WALL_HEIGHT, ...roomWalls(model.layout, shot.roomId).map((w) => w.wall.height ?? 0));
      const pts = roomFramePoints(poly, top, azimuth, roomContext(area, docked), [b.min.x, b.min.z, b.max.x, b.max.z])
        .map(([x, y, z]) => new THREE.Vector3(x, y, z));
      const p = docked ? ROOM_PAD.docked : ROOM_PAD.wide;
      return tourFit(new THREE.Vector3(box.x, 0, box.z), polar, azimuth, box.span + 0.6, pts, { l: p, r: p, t: p, b: p }, true);
    }
    // The walls risen and the whole home: framed on the home's box, floor to wall tops, nothing round it.
    // Its footprint and the wall tops over it, the corner nearest the camera at the dollhouse cut's height: no air round
    // it, so the risen home is the hero of the screen (docs/TOUR.md "Framing").
    const { polar, azimuth } = tourAngles();
    const foot: [number, number][] = [[b.min.x, b.min.z], [b.max.x, b.min.z], [b.max.x, b.max.z], [b.min.x, b.max.z]];
    const pts = roomFramePoints(foot, b.max.y, azimuth, 0).map(([x, y, z]) => new THREE.Vector3(x, y, z));
    // On a phone the whole home's ring is framed too (its bright part, 90 % of its radius), so the card never cuts it
    // and the home keeps its margins at the screen's sides.
    if (shot.kind === 'whole' && tourDocked()) {
      const rr = (Math.hypot(size.x, size.z) / 2 + 0.6) * 0.9;
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * Math.PI * 2;
        pts.push(new THREE.Vector3(center.x + Math.cos(a) * rr, 0, center.z + Math.sin(a) * rr));
      }
    }
    const span = Math.hypot(size.x, size.z) * 0.8;
    // The risen walls are still the plan's step: its short HUD words leave the HUD column's right part free, so the
    // home may come up to `planLeft`, as the flat plan does. Slide it left by half of that and fit again.
    const i0 = tourRun?.insets;
    const gain = shot.kind === 'rise' && i0 && Number.isFinite(i0.planLeft) && i0.planLeft! < i0.left ? i0.left - Math.max(0, i0.planLeft!) : 0;
    if (gain <= 0) return tourFit(center, polar, azimuth, span, pts);
    const pad = { l: -gain };
    const first = tourFit(center, polar, azimuth, span, pts, pad);
    const { h } = canvasSize();
    const ppm = h / (2 * first.pos.distanceTo(first.target) * Math.tan((camera.fov * Math.PI) / 360));
    if (!(ppm > 0) || !Number.isFinite(ppm)) return first;
    // The screen's right on the ground for this azimuth (three.js spherical: the camera at (sin, cos) from the target).
    // Looking further right moves the home left on screen.
    const right = new THREE.Vector3(Math.cos(azimuth), 0, -Math.sin(azimuth));
    return tourFit(center.clone().addScaledVector(right, gain / 2 / ppm), polar, azimuth, span, pts, pad);
  }

  /**
   * The walls at the tour's level, each with its dollhouse cut easing toward where the camera is now; the furniture
   * rises with them. `dt` null: the cut lands at once. Returns whether a cut is still easing.
   */
  function applyLevel(r: TourRun, dt: number | null): boolean {
    camDir.copy(camera.position).sub(controls.target);
    camDir.y = 0;
    const level = camDir.lengthSq() > 1e-6;
    if (level) camDir.normalize();
    let easing = false;
    for (const wg of model.walls?.children ?? []) {
      const u = wg.userData as { wall?: boolean; exterior?: boolean; nx?: number; nz?: number; index?: number };
      if (!u.wall) continue;
      const own = r.roomCut.get(u.index ?? -1);
      const w = model.layout.walls[u.index ?? -1];
      // The home's walls standing just in front of the room (on a room shot) are cut as its own are.
      const front = !!w && frontWallCut(w.a, w.b, r.roomPoly, r.roomCentre, [camDir.x, camDir.z]);
      const outer = !!u.exterior && u.nx! * camDir.x + u.nz! * camDir.z > 0.3;
      const facing = own ? ownWallCut(own.out, own.mid, r.roomCentre, [camDir.x, camDir.z]) : outer || front;
      const target = level && facing ? CUT : 1;
      const cur = r.cut.get(wg);
      const next = cur === undefined || dt === null ? target : approach(cur, target, dt);
      r.cut.set(wg, next);
      if (next !== target) easing = true;
      const h = w && Number.isFinite(w.height) && w.height! > 0 ? w.height! : WALL_HEIGHT;
      wg.scale.y = wallScale(r.level, next, h);
      // A split wall: the blueprint rest is cut as any wall of the home is (outside and facing you, or standing just in
      // front of the room), not as the room's own wall: so it never stands full height past the room's cut corner.
      const ghost = wallGhost(wg);
      if (ghost) {
        const gTarget = level && (outer || front) ? CUT : 1;
        const gCur = r.cut.get(ghost);
        const gNext = gCur === undefined || dt === null ? gTarget : approach(gCur, gTarget, dt);
        r.cut.set(ghost, gNext);
        if (gNext !== gTarget) easing = true;
        ghost.scale.y = wallScale(r.level, gNext, h) / Math.max(1e-6, wg.scale.y);
      }
    }
    model.furnitureRoot.scale.y = wallScale(r.level, 1, 1);
    // On a room shot, the other rooms' furniture standing just in front of it (a tall shelf behind its cut front wall)
    // is cut as those walls are, so no blueprint piece stands over the real room (lib/tour-shots.ts frontWallCut).
    const shownRoom = r.shot?.kind === 'room' ? r.shot.roomId : null;
    for (const obj of model.furnitureRoot.children) {
      const u = obj.userData as { kind?: string; roomId?: string };
      if (u.kind !== 'furniture') continue;
      const p: [number, number] = [obj.position.x, obj.position.z];
      const front = !!shownRoom && u.roomId !== shownRoom && level && frontWallCut(p, p, r.roomPoly, r.roomCentre, [camDir.x, camDir.z]);
      const target = front ? CUT : 1;
      const cur = r.cut.get(obj);
      const next = cur === undefined || dt === null ? target : approach(cur, target, dt);
      r.cut.set(obj, next);
      if (next !== target) easing = true;
      obj.scale.y = next;
    }
    // Furniture is soft on the flat plan and comes up to full strength with the walls.
    setFurnitureStrength(PLAN_FURNITURE + (1 - PLAN_FURNITURE) * Math.max(0, Math.min(1, r.level)));
    const shown = r.level >= 0.999;
    if (shown !== r.lampsShown) {
      r.lampsShown = shown;
      if (!shown) r.unfilling = r.unfilling.filter((p) => p.kind !== 'fixture');
      for (const p of model.tourParts()) {
        if (p.kind !== 'fixture') continue;
        // A lamp that fills in after landing waits in blueprint until then.
        const waiting = !r.fillStarted && r.filling.includes(p);
        applyPartLook(p, shown && waiting ? 'blueprint' : lookFor(r, p));
      }
    }
    return easing;
  }

  function setRing(k: number) {
    if (!ring) return;
    (ring.material as THREE.MeshBasicMaterial).opacity = k;
    ring.visible = k > 0.001;
  }
  const ringOpacity = () => (ring?.visible ? (ring.material as THREE.MeshBasicMaterial).opacity : 0);

  /** The ring under the whole home, built for its footprint (again only when that changes). */
  function ensureRing() {
    const b = model.bounds;
    const key = [b.min.x, b.max.x, b.min.z, b.max.z].map((n) => n.toFixed(2)).join(',');
    if (ring && key === ringKey) return;
    const k = ringOpacity();
    if (ring) { scene.remove(ring); disposeObject(ring); }
    ringKey = key;
    const size = b.getSize(new THREE.Vector3());
    const c = b.getCenter(new THREE.Vector3());
    ring = buildRing(Math.hypot(size.x, size.z) / 2 + 0.6, ground.position.y + 0.006, quality);
    ring.position.x = c.x;
    ring.position.z = c.z;
    scene.add(ring);
    setRing(k);
  }

  /** The blueprint's strength `e` (0..1, eased) of the way through the move. */
  function setFocus(r: TourRun, e: number) {
    const f = (i: 0 | 1 | 2 | 3) => r.focus0[i] + (r.focus1[i] - r.focus0[i]) * e;
    r.focus = [f(0), f(1), f(2), f(3)];
    setBlueprintStrength(r.focus[0], r.focus[1], r.focus[2]);
  }

  function setMask(r: TourRun, k: number) {
    r.mask = k;
    setBlueprintMaskStrength(k);
  }

  function emitTour(r: TourRun, phase: TourPhase, progress: number) {
    if (!r.shot) return;
    r.phase = phase;
    emit('tour', { shot: r.shot, phase, progress });
  }

  /** Every fade of the shot before lands at once: parts filling are real, parts going back are blueprint. */
  function finishFades(r: TourRun) {
    for (const p of r.filling) { applyPartLook(p, lookFor(r, p)); setGlow(p, false); }
    for (const p of r.unfilling) applyPartLook(p, lookFor(r, p));
    r.filling = []; r.unfilling = [];
    setGlowStrength(0);
  }

  /** The shot as it ends: camera, walls, looks, ring, shadows. */
  function settleShot(r: TourRun) {
    if (r.cam) {
      controls.target.copy(r.cam.t1v);
      camera.position.setFromSpherical(r.cam.s1).add(controls.target);
      camera.lookAt(controls.target);
    }
    r.level = r.level1;
    if (r.outside) landOutside(r);
    if (r.shot?.kind === 'home') { const { w, h } = canvasSize(); if (w && h) camera.setViewOffset(w, h, 0, 0, w, h); }
    // Instant: the cut lands too. Otherwise it goes on easing in the frames after (tourFrame).
    if (r.instant) applyLevel(r, null);
    finishFades(r);
    for (const p of model.tourParts()) applyPartLook(p, lookFor(r, p));
    setRing(r.ring1);
    setFocus(r, 1);
    setMask(r, r.mask1);
    ground.visible = r.real === 'all';
    // One shadow pass now the room has filled in, not during the flight (docs/TOUR.md "Performance"); the plan and the
    // risen walls are all blueprint, which casts none.
    if (r.shot?.kind === 'room' || r.shot?.kind === 'whole' || r.shot?.kind === 'home') renderer.shadowMap.needsUpdate = true;
    anchorsDirty = true;
    r.settled = true;
  }

  /** One frame of the tour. Returns whether another is needed. */
  function tourFrame(now: number): boolean {
    const r = tourRun!;
    // The first frame after a pause counts as one ordinary frame, so the cut never jumps. Up to 250 ms a frame counts in
    // full (the cut's ease is exponential, so a long step is still smooth): a slow renderer settles in a few frames,
    // not in a dozen (CI's software GL takes 1 to 3 s a frame on a big screen).
    const raw = r.last ? Math.max(0, now - r.last) : 0;
    const dt = r.last ? Math.min(250, raw) : 16;
    r.last = now;
    // A stall mid-move (the renderer busy, a slow software renderer's first frame of a fill) does not jump the camera:
    // the move's clock leaves it out and goes on from where it was (lib/tour-shots.ts stallSkip).
    if (r.shot && !r.settled && r.t0 >= 0 && raw > 0) {
      r.t0 += stallSkip(raw, r.typical);
      r.typical = typicalFrame(r.typical, raw);
    }
    const shot = r.shot;
    if (!shot || r.settled) {
      const easing = applyLevel(r, dt);
      camera.lookAt(controls.target);
      if (easing) anchorsDirty = true;
      return easing;
    }
    // The first frame of a move draws where it starts (the look swaps of tourShow land on a camera that has not moved
    // yet); the move's clock starts on the frame after, so a slow first frame never shows as a jump.
    const warm = r.t0 === WARM_FRAME;
    if (warm) r.t0 = -1;
    else if (r.t0 < 0) r.t0 = now - Math.min(dt, 17);
    let elapsed = r.t0 < 0 ? 0 : now - r.t0;
    // The plan flown into from the building takes the fly-in's own time (light/cut.ts FLY_MS), on the same clock.
    const fly = r.outside && shot.kind === 'plan' ? r.outside : null;
    if (fly) elapsed *= TOUR_MS.plan / FLY_IN_MS;
    const st = shotTime(shot.kind, elapsed, r.instant);
    if (st.phase === 'still') {
      settleShot(r);
      if (furnitureWaits) rooms.changed(true);
      emitTour(r, 'still', 1);
      return applyLevel(r, dt);
    }
    const e = easeInOut(st.move);
    if (fly && r.cam) {
      // The fly-in (docs/BUILDING.md "The fly-in"): one eased move through the pose over the home, the building cut
      // away on the same clock, ending straight above the plan; never through a wall.
      poseTo(flightPose(fly.a, fly.via, poseOf({ pos: new THREE.Vector3().setFromSpherical(r.cam.s1).add(r.cam.t1v), target: r.cam.t1v }), flyEase(st.move)));
      applyFade(cutEase(st.move, true));
      ground.visible = false;
      overTheWalls();
    } else if (r.cam) {
      controls.target.lerpVectors(r.cam.t0v, r.cam.t1v, e);
      if (r.dolly > 0) {
        // A flight to a room at about the same distance: a dolly that pulls back and up, then pushes into the room.
        const d = dollyAt(r.cam.s0.radius, r.cam.s1.radius, r.cam.s0.phi, r.cam.s1.phi, e, r.dolly);
        orbitAt.radius = d.radius;
        orbitAt.phi = d.phi;
        orbitAt.theta = r.cam.s0.theta + Math.atan2(Math.sin(r.cam.s1.theta - r.cam.s0.theta), Math.cos(r.cam.s1.theta - r.cam.s0.theta)) * e;
        camera.position.setFromSpherical(orbitAt).add(controls.target);
      } else {
        // The target and the angles ease in and out; the distance goes evenly in log space (radiusAt), so the push-in
        // to the first room (or the fly-out) is a steady glide and not crammed into the last moments.
        orbitTo(r.cam.s0, r.cam.s1, e);
        orbitAt.radius = radiusAt(r.cam.s0.radius, r.cam.s1.radius, st.move);
        camera.position.setFromSpherical(orbitAt).add(controls.target);
      }
    }
    camera.lookAt(controls.target);
    if (shot.kind === 'home') {
      const { w, h } = canvasSize();
      if (w && h) camera.setViewOffset(w, h, r.offset0[0] * (1 - e), r.offset0[1] * (1 - e), w, h);
    }
    r.level = r.level0 + (r.level1 - r.level0) * e;
    applyLevel(r, dt);
    if (r.unfilling.length) {
      if (st.unfill < 1) setGlowStrength(unfillGlow(st.unfill));
      else {
        const parts = r.unfilling;
        r.unfilling = [];
        // A wall that is real again at the end, along another span, waits in blueprint until the fill.
        for (const p of parts) applyPartLook(p, r.filling.includes(p) ? 'blueprint' : lookFor(r, p));
        setGlowStrength(0);
      }
    }
    if (st.phase === 'filling') {
      if (!r.fillStarted) {
        r.fillStarted = true;
        for (const p of r.filling) { applyPartLook(p, lookFor(r, p)); setGlow(p, true); }
      }
      setGlowStrength(fillGlow(st.fill));
    }
    // The ring comes in over the second half of the fly-out, once the camera is high (close to the ground it would
    // cover the whole view: a heavy frame), and goes in the first half of a move away.
    const re = r.ring1 > r.ring0 ? Math.max(0, (e - 0.5) / 0.5) : Math.min(1, e / 0.5);
    setRing(r.ring0 + (r.ring1 - r.ring0) * re);
    setFocus(r, e);
    setMask(r, maskStrength(shot.kind, elapsed, r.mask0, r.mask1));
    anchorsDirty = true;
    emitTour(r, st.phase, eventProgress(st));
    return true;
  }

  function tourShow(shot: TourShot, o?: { instant?: boolean }) {
    const r = tourRun;
    if (!r || disposed) return;
    if (r.warming) { r.pending = { shot, o }; return; }
    const kept = r.azimuth;
    r.azimuth = null;
    const v = shotView(shot);
    if (!v) { r.azimuth = kept; return; }
    finishFades(r);
    r.shot = shot;
    // The room's angle as picked from where the camera is now: kept for every reframe of this shot.
    r.azimuth = shot.kind === 'room' ? new THREE.Spherical().setFromVector3(v.pos.clone().sub(v.target)).theta : null;
    r.instant = !!o?.instant || reducedMotion();
    if (r.outside && shot.kind === 'plan') {
      if (r.instant) landOutside(r);
      else r.outside = { a: poseOf({ pos: camera.position.clone(), target: controls.target.clone() }), via: overHome(camera.position, v.pos.distanceTo(v.target)) };
    }
    // The move's clock starts after its first drawn frame (tourFrame), not here: the work done between the ask and that
    // frame (the screen changing round it, the look swaps) never shows as a jump at the start of the move.
    r.t0 = WARM_FRAME;
    r.typical = r.typical > 0 ? r.typical : 16.7;
    r.last = 0;
    r.settled = false;
    r.phase = null;
    r.cam = {
      s0: new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target)),
      s1: new THREE.Spherical().setFromVector3(v.pos.clone().sub(v.target)),
      t0v: controls.target.clone(), t1v: v.target.clone(),
    };
    r.level0 = r.level;
    r.level1 = showsHome(r) ? 1 : shotLevel(shot.kind);
    const real: 'all' | Set<string> = showsHome(r) || shot.kind === 'whole' || shot.kind === 'home' ? 'all' : new Set(shot.kind === 'room' ? [shot.roomId] : []);
    const off = camera.view?.enabled ? [camera.view.offsetX, camera.view.offsetY] as [number, number] : [0, 0] as [number, number];
    r.offset0 = off;
    // Not from the building: a shot asked for mid-fly-in lands the fly-in at once.
    if (r.outside && shot.kind !== 'plan') landOutside(r);
    const walls = wallsOf(real);
    const parts = model.tourParts();
    // A wall real now and at the end, but along another span (a long outside wall from one room to the next).
    const moved = (p: TourPart) =>
      p.kind === 'wall' && lookOf(p) === 'real' && isRealPart(p, real, walls) && spanKey(wallSpanOf(p)) !== spanKey(walls?.get(Number(p.id)) ?? null);
    // Lamps hide at once when the walls go down; everything else real that is not real at the end (or not along the
    // same span) goes back to blueprint at the start of the move, and what is real at the end fills in after landing.
    r.unfilling = parts.filter((p) => lookOf(p) === 'real' && (!isRealPart(p, real, walls) || moved(p)) && !(p.kind === 'fixture' && r.level1 < 1));
    r.filling = parts.filter((p) => isRealPart(p, real, walls) && (lookOf(p) !== 'real' || moved(p)));
    r.real = real;
    r.realWalls = walls;
    const own = shot.kind === 'room' ? roomCutOf(shot.roomId) : null;
    r.roomCut = own?.cut ?? new Map();
    r.roomCentre = own?.centre ?? [0, 0];
    r.roomPoly = own?.poly ?? [];
    r.fillStarted = false;
    // Small furniture leaves the plan, and comes back as the walls rise, at once (no fade).
    for (const p of parts) {
      if (!smallOnPlan(p) || r.filling.includes(p) || r.unfilling.includes(p)) continue;
      const want = lookFor(r, p);
      if (lookOf(p) !== want && lookOf(p) !== 'real') applyPartLook(p, want);
    }
    r.ring0 = ringOpacity();
    r.ring1 = shot.kind === 'whole' ? 1 : 0;
    r.focus0 = [...r.focus];
    r.focus1 = shot.kind === 'room' ? [FOCUS_FILL, FOCUS_EDGE, FOCUS_FLOOR, 1] : [1, 1, 1, 0];
    r.mask0 = r.mask;
    r.mask1 = shot.kind === 'room' ? 1 : 0;
    r.dolly = shot.kind === 'room' && !r.instant ? dollyAmount(r.cam.s0.radius, r.cam.s1.radius) : 0;
    if (r.instant) { setFocus(r, 1); setMask(r, r.mask1); }
    if (r.instant && shot.kind === 'home') { const { w, h } = canvasSize(); if (w && h) camera.setViewOffset(w, h, 0, 0, w, h); }
    if (r.ring1 > 0) ensureRing();
    ground.visible = false;
    for (const p of r.unfilling) setGlow(p, true);
    setGlowStrength(0);
    if (!r.instant) emitTour(r, 'moving', 0);
    requestRender();
  }

  /** The fly-in from the building has landed (or is cut short): the building is gone, the tour's navy look is on. */
  function landOutside(r: TourRun) {
    r.outside = null;
    applyFade(0);
    ground.visible = false;
    if (r.fill) applyTourFill(true);
    anchorsDirty = true;
  }

  function tourStart(insets: TourInsets, o: TourStartOptions = {}) {
    if (disposed) return;
    if (tourRun) { tourRun.insets = { ...insets }; reframeTour(); requestRender(); return; }
    if (walkState?.out) leaveWalk(true);
    const fromBuilding = o.from === 'building' && view === 'building' && !!building && !walkState && !editMode;
    if (walkState) leaveWalk();
    walkRig.leave(true); // nobody stands in the tour's picture
    lampLine.drop();
    walkOpen.undress();
    // Still gliding out of a walk: a tour that ends on Home flies on from there; one that gives the camera back lands it
    // first. Left running, the old glide would take the camera once the tour is over.
    if (o.endAt === 'home') poseTween = null; else finishGlide();
    homeCut.clear();
    hangLamps(true);
    if (dragging) cancelDrag();
    if (editMode) { editMode = false; canvasDrag = null; }
    endTween();
    fadeTween = null;
    const outline = model.outlineObject;
    if (o.endAt === 'home' || fromBuilding) setView('home');
    // Ending on Home: its own view, the home itself (no building), the controls on.
    const home = o.endAt === 'home' ? homeView() : null;
    tourRun = {
      insets: { ...insets }, rects: null,
      saved: home
        ? { pos: home.pos, target: home.target, fade: 0, controls: true, ground: true, fov: BASE_FOV }
        : { pos: camera.position.clone(), target: controls.target.clone(), fade, controls: controls.enabled, ground: ground.visible, fov: camera.fov },
      shot: null, t0: 0, typical: 16.7, instant: false, settled: true, cam: null, level0: 1, level1: 1, level: 1,
      real: 'all', realWalls: null, azimuth: null, roomCut: new Map(), roomCentre: [0, 0], roomPoly: [], mask0: 0, mask1: 0, mask: 0, dolly: 0, filling: [], unfilling: [], fillStarted: true, ring0: 0, ring1: 0,
      focus0: [1, 1, 1, 0], focus1: [1, 1, 1, 0], focus: [1, 1, 1, 0],
      cut: new WeakMap(), lampsShown: true, last: 0, phase: null, warming: false, pending: null,
      fill: o.fill !== false, outside: fromBuilding ? { a: poseOf({ pos: camera.position.clone(), target: controls.target.clone() }), via: null } : null,
      offset0: [0, 0],
    };
    // From the building the home starts flat: the plan is what the fly-in finds as the building goes. With real rooms it
    // keeps its height: flat it would lie hidden under the cut until the very end.
    if (fromBuilding && !showsHome(tourRun)) { tourRun.level = 0; tourRun.lampsShown = false; }
    // The blueprint page keeps its own light, as it was drawn.
    if (tourRun.fill) { light.setAside(true); applySky(currentSky, skyMode); }
    controls.enabled = false;
    setFov(BASE_FOV);
    // The tour is all navy (docs/TOUR.md "Colour tokens", --bg): an opaque canvas lets the blueprint add light.
    if (tourRun.fill) renderer.setClearColor(TOUR_BG, 1);
    // From the building the tour's fill light waits until the building has gone (landOutside): it would light it too.
    if (tourRun.fill && !fromBuilding) applyTourFill(true);
    if (!fromBuilding) applyFade(0); // the building hides, the home shows
    if (outline) outline.visible = false;
    ground.visible = false;
    applyTourOffset();
    camera.lookAt(controls.target);
    applyLevel(tourRun, null);
    roomSkyOn(rooms); // straight to /tour: what shiny things show is part of what is compiled now
    // Home's opening shows the home as it is: there is nothing of the blueprint to build, and no navy before its first frame.
    if (tourRun.fill) compileTour();
    // The tour opens in blueprint (the screen changes round it at the same moment), so its first move draws the light
    // blueprint and not the whole real home under a wash.
    tourRun.real = showsHome(tourRun) ? 'all' : new Set();
    tourRun.realWalls = wallsOf(tourRun.real);
    for (const p of model.tourParts()) applyPartLook(p, lookFor(tourRun, p));
    if (tourRun.fill) warmUp(tourRun);
    anchorsDirty = true;
    requestRender();
  }

  /**
   * Waits, without blocking the page, until the GPU has built what compileTour drew (a WebGL 2 fence), so no frame of a
   * move stalls on it; then the shot asked for meanwhile starts. Up to 4 s; at once without WebGL 2.
   */
  function warmUp(r: TourRun) {
    const gl = (renderer as { getContext?: () => WebGLRenderingContext | WebGL2RenderingContext }).getContext?.();
    const gl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext ? gl : null;
    const fence = gl2?.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0) ?? null;
    if (!gl2 || !fence) return;
    gl2.flush();
    r.warming = true;
    const t0 = performance.now();
    const poll = () => {
      const done = tourRun !== r || disposed || gl2.isContextLost() || performance.now() - t0 > 4000
        || gl2.getSyncParameter(fence, gl2.SYNC_STATUS) === gl2.SIGNALED;
      if (!done) { setTimeout(poll, 16); return; }
      gl2.deleteSync(fence);
      r.warming = false;
      if (tourRun !== r || disposed) return;
      const p = r.pending;
      r.pending = null;
      if (p) tourShow(p.shot, p.o);
      requestRender();
    };
    setTimeout(poll, 0);
  }

  /**
   * Every edge is built and every shader the tour needs is compiled now, while the view is still, so no flight stalls
   * on one (docs/TOUR.md "Performance"): the parts are shown in blueprint for the compile, then put back.
   */
  function compileTour() {
    const parts = model.tourParts();
    for (const p of parts) partEdges(p, edgesFor(p));
    ensureRing();
    const k = ringOpacity();
    ring!.visible = true;
    const before = parts.map((p) => lookOf(p));
    const lampsWere = tourRun?.lampsShown ?? true;
    if (tourRun) tourRun.lampsShown = true;
    const walls = parts.filter((p) => p.kind === 'wall');
    const half = (p: TourPart): WallSpan => {
      const w = model.layout.walls[Number(p.id)];
      return [0, (w ? Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) : 1) / 2];
    };
    // Every look a part takes in the tour, each drawn once: the real look with its fill-in wash and lamps lit, split
    // walls (their clipped real half, wash and blueprint rest), and the blueprint. Three's own compile() leaves out the
    // clipped materials' shaders (it does not set the clipping state per material), so each look is drawn for real, into
    // one pixel, with nothing culled (docs/TOUR.md "Performance").
    // The lamps' glow planes (pools on the floor, washes, halos) show only for a lamp that is on: when the tour opens
    // before the lamps' state has come in (straight to /tour) they are all hidden, and their shader would be built in
    // the middle of the first room's fill. So they are drawn too, in black (they add nothing), then put back.
    const glowsWere: [THREE.Mesh, boolean][] = [];
    // The whole home's real look stands on the ground (settleShot): the ground is drawn with it, ring and all.
    const groundWas = ground.visible;
    const looks: (() => void)[] = [
      () => {
        ground.visible = true;
        for (const p of parts) { applyPartLook(p, 'real'); setGlow(p, true); }
        for (const v of views.values()) for (const g of [v.pool, ...v.glows]) { if (g) { glowsWere.push([g, g.visible]); g.visible = true; } }
      },
      () => { for (const p of walls) { setWallSpan(p, half(p), edgesFor(p)); setGlow(p, true); } },
      () => { for (const p of parts) { setGlow(p, false); applyPartLook(p, 'blueprint'); } },
    ];
    const culled: THREE.Object3D[] = [];
    // From the building the home is not drawn yet (fade 1): it is drawn for the compile too.
    const worldWas = world.visible;
    showWorld(true);
    scene.traverse((o) => { if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; } });
    const scissor = renderer.getScissorTest();
    const box = renderer.getScissor(new THREE.Vector4());
    const view = renderer.getViewport?.(new THREE.Vector4());
    try {
      // A small corner of the canvas, with the whole view squeezed into it, so every part covers some pixels: a
      // software renderer (SwiftShader) builds a shader's pixel code only when it draws a pixel with it, and a stall on
      // the first frame of a fill is just that. The frame is cleared to the tour's navy after (nothing of it shows).
      renderer.setScissorTest(true);
      renderer.setViewport?.(0, 0, PREWARM_PX[0], PREWARM_PX[1]);
      renderer.setScissor(0, 0, PREWARM_PX[0], PREWARM_PX[1]);
      for (const [i, look] of looks.entries()) {
        look();
        // Every texture of the real look goes up to the GPU now (with its mipmaps), not on the frame a room fills in.
        if (i === 0) uploadTextures();
        renderer.shadowMap.needsUpdate = true;
        renderer.render(scene, camera);
      }
    } catch (e) {
      console.warn('Lumen: could not prepare the tour', e);
    } finally {
      if (view) renderer.setViewport?.(view);
      renderer.setScissor(box);
      renderer.setScissorTest(false);
      // The canvas shows plain navy until the first real frame of the tour.
      renderer.clear?.();
      renderer.setScissorTest(scissor);
      for (const o of culled) o.frustumCulled = true;
    }
    for (const [g, was] of glowsWere) g.visible = was;
    ground.visible = groundWas;
    showWorld(worldWas);
    for (const p of walls) { setGlow(p, false); setWallSpan(p, null); }
    for (const p of parts) setGlow(p, false);
    if (tourRun) tourRun.lampsShown = lampsWere;
    parts.forEach((p, i) => applyPartLook(p, before[i]!));
    setRing(k);
  }

  /** Every texture the scene's materials use, uploaded once (three skips one already on the GPU). */
  function uploadTextures() {
    const seen = new Set<THREE.Texture>();
    scene.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (!m || !o.visible || (!o.layers.mask && o.name.startsWith('ground-photo'))) return;
      for (const mat of Array.isArray(m) ? m : [m]) {
        for (const v of Object.values(mat as unknown as Record<string, unknown>)) {
          if (v instanceof THREE.Texture && !seen.has(v) && v.image) { seen.add(v); renderer.initTexture?.(v); }
        }
      }
    });
  }

  /** The canvas or the insets changed: frame the shot again (at once when it is still, as a new end when moving). */
  function reframeTour() {
    const r = tourRun;
    if (!r) return;
    applyTourOffset();
    if (!r.shot) return;
    const v = shotView(r.shot);
    if (!v) return;
    if (r.cam) { r.cam.s1.setFromVector3(v.pos.clone().sub(v.target)); r.cam.t1v.copy(v.target); }
    if (r.settled) {
      controls.target.copy(v.target);
      camera.position.copy(v.pos);
      camera.lookAt(controls.target);
    }
    anchorsDirty = true;
  }

  /** A layout change during the tour: new parts take the look of the shot at once (no fade), the ring its new size. */
  function retouchTour(structure: boolean) {
    const r = tourRun!;
    finishFades(r);
    r.realWalls = wallsOf(r.real);
    if (r.shot?.kind === 'room') { const own = roomCutOf(r.shot.roomId); r.roomCut = own.cut; r.roomCentre = own.centre; r.roomPoly = own.poly; }
    for (const p of model.tourParts()) { partEdges(p, edgesFor(p)); applyPartLook(p, lookFor(r, p)); }
    if (structure && ring) ensureRing();
    r.cut = new WeakMap();
    applyLevel(r, null);
    const outline = model.outlineObject;
    if (outline) outline.visible = false;
    if (building && light.aside) building.root.visible = false;
  }

  function tourEnd() {
    const r = tourRun;
    if (!r) return;
    if (r.outside) landOutside(r);
    finishFades(r);
    tourRun = null;
    for (const go of afterTour.splice(0)) go();
    for (const p of model.tourParts()) { setGlow(p, false); applyPartLook(p, 'real'); }
    setGlowStrength(0);
    setBlueprintStrength(1, 1);
    if (r.fill) applyTourFill(false);
    setRing(0);
    model.furnitureRoot.scale.y = 1;
    for (const obj of model.furnitureRoot.children) if ((obj.userData as { kind?: string }).kind === 'furniture') obj.scale.y = 1;
    const outline = model.outlineObject;
    if (outline) outline.visible = true;
    camera.clearViewOffset();
    setBlueprintMask(null);
    setFurnitureStrength(1);
    renderer.setClearColor(0x000000, 0);
    setFov(r.saved.fov);
    camera.position.copy(r.saved.pos);
    controls.target.copy(r.saved.target);
    controls.enabled = r.saved.controls && !dragging;
    controls.update();
    fullWalls();
    updateCutaway();
    if (light.aside) { light.setAside(false); applySky(currentSky, skyMode); }
    applyFade(r.saved.fade);
    for (const [id, v] of views) if (v.userColor && v.userIntensity !== undefined && !tweens.has(id)) applyLamp(id, v.userColor, v.userIntensity);
    renderer.shadowMap.needsUpdate = true;
    anchorsDirty = true;
    if ('back' in r) focusRoom(r.back ?? null, 0);
    if (r.edit !== undefined) house.setEditMode(r.edit);
    if (furnitureWaits) rooms.changed(true);
    r.sky?.();
    requestRender();
  }

  // ---------- size ----------

  /** The canvas as large as its place, with as many points as the screen has and the device keeps up with (light/pace.ts). */
  function sizeCanvas() {
    const pr = light.pixelRatio(pixelRatioFor(window.devicePixelRatio, quality), el.clientWidth * el.clientHeight);
    if (renderer.getPixelRatio() !== pr) renderer.setPixelRatio(pr);
    renderer.setSize(el.clientWidth, el.clientHeight, false);
  }

  let framed = false;
  /** Takes the canvas's size; the first time, the camera takes the start view. */
  function fit() {
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (!w || !h) return;
    const first = !framed;
    framed = true;
    // Another size empties the canvas, and this comes after the page's frame: the picture was gone until the next one was drawn, on a busy
    // machine or while a walk waits for its shaders (waitForWalk) for a second or more. So it is done right before the next one is drawn.
    if (first) sizeCanvas(); else resizeDue = true;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (first && !tourRun) jumpTo(view === 'building' && building ? buildingCamera() : homeView());
    if (tourRun) reframeTour();
    anchorsDirty = true;
    requestRender();
  }
  const ro = new ResizeObserver(fit);

  // Moving the window to a screen with another pixel density (or zooming) changes
  // devicePixelRatio without resizing the element, so the observer above never hears of it.
  let dprQuery: MediaQueryList | null = null;
  const onDprChange = () => {
    dprQuery?.removeEventListener('change', onDprChange);
    dprQuery = window.matchMedia?.(`(resolution: ${window.devicePixelRatio}dppx)`) ?? null;
    dprQuery?.addEventListener('change', onDprChange);
    if (disposed || !el.clientWidth || !el.clientHeight || renderer.getPixelRatio() === light.pixelRatio(pixelRatioFor(window.devicePixelRatio, quality), el.clientWidth * el.clientHeight)) return;
    if (framed) resizeDue = true; else sizeCanvas();
    renderer.shadowMap.needsUpdate = true;
    anchorsDirty = true;
    requestRender();
  };

  // iOS drops the GL context when the PWA is backgrounded or memory is tight. three rebuilds its
  // state on restore but draws nothing, and rendering here is on demand: redraw, shadows included.
  const onContextLost = (e: Event) => {
    e.preventDefault();
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    snuff();
    light.contextLost();
  };
  const onContextRestored = () => {
    stopRooms(rooms); // the pictures went with it
    startRooms(rooms);
    renderer.shadowMap.needsUpdate = true;
    light.contextRestored();
    hold = '';
    anchorsDirty = true;
    requestRender();
  };
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  syncBuilding(opts.layout);
  rebuildGrid();
  renderer.shadowMap.needsUpdate = true;
  setTimeOfDay(opts.timeOfDay ?? 'night');
  // device-pixel-content-box also fires when only the pixel density changes (Chromium, Firefox);
  // Safari does not know it and throws, so it falls back to the CSS box plus the media query.
  try { ro.observe(el, { box: 'device-pixel-content-box' }); } catch { ro.observe(el); }
  onDprChange();

  /** What a photograph sees out of the windows: the home's own building round its yard, and the street behind it. */
  const outside: Outside = {
    busy: () => light.still?.share(),
    get on() { return street.on; },
    get house() { return !!building && !light.plain && !light.aside; },
    want: () => street.want(),
    ...(light.warms && { step: (scene: THREE.Scene, eye: THREE.Camera) => light.warmer.step(scene, eye, 'photo', 1) }),
    lend: (night, withStreet, use) => (building && outside.house
      ? (night || building.house.sunOn(renderer, light.sunOutside, smallScreen()), building).lend(night, withStreet && street.on, (root) => street.lend(night, use, { house: root, sky: light.sky.dome, alone: !withStreet })) : withStreet && street.lend(night, use)),
  };

  const house: House = {
    ui,
    photos: createStudio(renderer, () => model, () => disposed, { begin: furnish, state: () => (roomsLoading() || street.coming ? 'coming' : 'here'), whole: (on) => walkOpen.whole(on) }, outside),
    setLayout(next) {
      // Rebuilding under a dragged item would drop it from the pointer: apply on release.
      if (dragging) { queuedLayout = next; return; }
      if (build(next)) requestRender();
    },
    setState: (h, p) => setState(h, p),
    setTimeOfDay,
    setLiveSky,
    get skyMode() { return skyMode; },
    focusRoom: (roomId) => focusRoom(roomId),
    setEditMode(on) {
      // Not during the tour: kept for when it ends.
      if (tourRun) { tourRun.edit = on; return; }
      if (on) { leaveWalk(true); goInside(undefined, true); }
      editMode = on;
      tellOutside();
      if (!on) { canvasDrag = null; endDrag(); }
      model.markBad(on);
      requestRender();
    },
    setActive(a) {
      active = a;
      if (a) syncBuilding(model.layout);
      if (!a) { clearKeys(); snuff(); light.still?.away(); }
      if (!a && raf) { cancelAnimationFrame(raf); raf = 0; }
      if (!a) return;
      // Nothing changed while it was hidden: the finished picture once more, nothing is worked out again. The lamp buttons may be new: they hear where they go.
      if (!asked && !anchorsDirty && !tourRun && !flames() && light.still?.redraw()) { emit('anchors', computeAnchors()); return; }
      // Shadows too: a context restored while hidden comes back with empty shadow maps.
      renderer.shadowMap.needsUpdate = true; anchorsDirty = true; requestRender();
    },
    beginDrag, dragTo, endDrag, pick,
    highlight(ref) {
      const cur = model.highlighted;
      if (cur?.kind === ref?.kind && cur?.id === ref?.id) return;
      model.highlight(ref);
      // Kept for when the tour ends; not drawn during it.
      const outline = model.outlineObject;
      if (tourRun && outline) outline.visible = false;
      requestRender();
    },
    resetView() {
      if (tourRun) { tourRun.back = null; return; }
      if (walkState?.out) leaveWalk(true);
      if (walkState) { walkState.back = null; leaveWalk(); return; }
      flyTo(view === 'building' && building ? buildingCamera() : homeView());
    },
    setGround(photo) {
      groundPhoto = photo;
      const north = builtFrom?.drawnNorth ?? model.layout.site?.northDeg ?? 0;
      building?.setGround(photo, north);
      street.setPhotos(photo ? [photo].flat() : []);
      light.dress(photo, north);
      // A new photo shows the building again. It can arrive after the tour has begun, which hides it (applyFade).
      if (building && light.aside) building.root.visible = false;
      if (hold === 'building') late = true;
      fitFar();
      if (frames > 0) schedulePrewarm();
      if (building && view === 'building') controls.maxDistance = Math.max(controls.maxDistance, Math.min(450, building.reach * 0.75));
      requestRender();
    },
    setHouse(spec) {
      if (spec === houseSpec) return;
      houseSpec = spec;
      if (syncBuilding(model.layout)) requestRender();
    },
    setStreet: (spec) => {
      if (walkState?.out && spec !== walkState.out.spec) leaveWalk(true);
      street.set(spec);
      streetLamps();
      tellOutside();
    },
    setWeather: (w) => street.setWeather(w),
    get street() { return street.stats; },
    goInside: (roomId) => goInside(roomId),
    showBuilding,
    settleOutside(ms = SETTLE_MS) {
      // The opening can start before the browser has reported the canvas's size (a slow device): it is read here then,
      // or the settle was left out and only the fly-in played.
      if (!framed) fit();
      if (view !== 'building' || !building || tourRun || walkState || editMode || reducedMotion() || !framed) return 0;
      // From a little further out and turned, as a presentation's first shot settles (docs/BUILDING.md "Opening Home").
      const end = buildingCamera();
      const s = new THREE.Spherical().setFromVector3(end.pos.clone().sub(end.target));
      const from = new THREE.Spherical(s.radius * SETTLE_FROM.radius, Math.max(0.2, s.phi - SETTLE_FROM.phi), s.theta + SETTLE_FROM.theta);
      jumpTo({ pos: new THREE.Vector3().setFromSpherical(from).add(end.target), target: end.target.clone() });
      flyTo(end, ms, { via: null });
      return ms;
    },
    get view() { return view; },
    walk, leaveWalk: () => leaveWalk(),
    walkOutside,
    get outsideReady() { return outsideReady; },
    look: (dx, dy) => look(dx, dy),
    walkInput(input) {
      if (!walkState) return;
      const [yaw, pitch] = input.look ?? [0, 0];
      walkState.stick = { forward: Number(input.forward) || 0, right: Number(input.right) || 0, run: !!input.run, look: [Number(yaw) || 0, Number(pitch) || 0] };
      if (yaw || pitch) walkState.thumb = true;
      requestRender();
    },
    get walkBoxes() {
      const lamp = walkState?.aim ? views.get(walkState.aim)?.group : null, f = walkRig.figure;
      const side = f && f.shown > 0 ? [Math.cos(walkState!.yaw) * 0.3, -Math.sin(walkState!.yaw) * 0.3] as const : null;
      return {
        lamp: lamp ? boxOnView(partsOf(lamp).flatMap((m) => {
          if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
          const { min, max } = m.geometry.boundingBox!;
          return [min.x, max.x].flatMap((x) => [min.y, max.y].flatMap((y) => [min.z, max.z].map((z) => new THREE.Vector3(x, y, z).applyMatrix4(m.matrixWorld))));
        })) : null,
        you: side && boxOnView([-1, 1].flatMap((s) => [0.1, 1.78].map((y) => new THREE.Vector3(f!.pos[0] + side[0] * s, y + walkRig.lift, f!.pos[1] + side[1] * s)))),
      };
    },
    walkUse() { if (walkState?.aim && lightOf(walkState.aim)) switchLamp(walkState.aim); },
    walkLevel() { if (walkState && !poseTween) turnBy(0, walkRig.startPitch - walkState.pitch); },
    walkMeasure() { const hit = walkState && walkHit(); if (hit && hit.kind !== 'fixture') walkClick(hit); },
    setWalkCamera,
    get walkCamera() { return walkRig.camera; },
    setWalkWalls,
    get walkWalls() { return walkRig.walls; },
    get walkFigure() { const f = walkRig.figure; return f && { ...f, open: walkOpen.open, outline: lampLine.shown }; },
    get walking() { return !!walkState; },
    get walkMouse() { return { ...lastMouse }; },
    setWindowViews(list) { windowViews.setViews(list); requestRender(); },
    get windowViews() { return windowViews.stats; },
    orbitForTests({ distance, polar, azimuth }) {
      const s0 = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
      controls.maxDistance = Math.max(controls.maxDistance, distance);
      endTween();
      camera.position.setFromSpherical(new THREE.Spherical(distance, polar, azimuth ?? s0.theta)).add(controls.target);
      controls.update();
      anchorsDirty = true;
      requestRender();
    },
    paceForTests(level) { light.pace.fix(level); },
    placeForTests(pos, yaw, pitch) {
      if (!walkState) return;
      poseTween = null;
      walkState.yaw = yaw;
      walkState.pitch = clampPitch(pitch);
      const { out } = walkState, world = out ? out.place.near(pos).walk : walkState.world;
      walkRig.enter(model.layout, world, pushOut(world, pos), yaw, walkState.pitch, camera.aspect, false, out?.place ?? null);
      if (out) walkState.world = out.place.near(walkRig.pos).walk;
      else walkState.roomId = roomOfWalk(model.layout, walkRig.pos, walkState.yaw) ?? walkState.roomId;
      walkState.stood = OPEN.still;
      anchorsDirty = walkNews = true; // the page hears of it with the picture: its marks never stand in the new view over the old one
      requestRender();
    },
    tour: {
      start: tourStart,
      setMask: tourSetMask,
      show: tourShow,
      end: tourEnd,
      get running() { return !!tourRun; },
      get shot() { return tourRun?.shot ?? null; },
      viewOf: (shot) => shotView(shot),
    },
    get walkSpot() {
      if (!walkState) return null;
      const at = { pos: [...walkRig.pos] as [number, number], yaw: walkState.yaw, pitch: walkState.pitch };
      return walkState.out ? { ...at, roomId: null, outside: true } : { ...at, roomId: walkState.roomId };
    },
    on(event, fn) {
      const set = (listeners[event] ??= new Set() as never) as Set<typeof fn>;
      set.add(fn);
      return () => set.delete(fn);
    },
    get frames() { return frames; },
    get playing() { return flame.playing; },
    get simple() { return simple; },
    get refining() { return !!light.still?.running && !asked; },
    get drawing() { return raf !== 0 || !!tourRun?.warming || holding() || roomsLoading() || street.stats.making || (view === 'building' && !tourRun && !!building?.picturesComing) || prewarming || !!walkWaits || walkRig.onTheWay || light.baking; },
    get light() {
      const { still, pace } = light;
      return { still: !still ? 'none' as const : still.running ? 'working' as const : still.done ? 'done' as const : still.resigned ? 'none' as const : 'waiting' as const, pictures: still?.n ?? 0, level: pace.level, exposure: renderer.toneMappingExposure, aside: light.aside };
    },
    get groundGrid() {
      return { shown: !!groundGrid?.visible, opacity: groundGrid ? (groundGrid.material as THREE.LineBasicMaterial).opacity : 0 };
    },
    dispose() {
      disposed = true;
      walkState = null; // nobody is left to hear of it
      if (prewarmTimer) clearTimeout(prewarmTimer);
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      dprQuery?.removeEventListener('change', onDprChange);
      controls.dispose();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearKeys);
      document.removeEventListener('pointerlockchange', onLockChange);
      document.removeEventListener('pointerlockerror', onLockError);
      stopLockTimer();
      if (document.pointerLockElement === canvas) { try { document.exitPointerLock(); } catch { /* already free */ } }
      canvas.removeEventListener('pointerdown', onDown, { capture: true });
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      stopRooms(rooms);
      flame.dispose();
      light.dispose();
      mirrors.free();
      model.dispose();
      if (groundGrid) disposeObject(groundGrid);
      if (ring) disposeObject(ring);
      building?.dispose();
      street.dispose();
      windowViews.dispose();
      if (warmTimer) clearTimeout(warmTimer);
      for (const e of TOUCHES) window.removeEventListener(e, touched, { capture: true });
      walkOpen.dispose();
      figureShadow.dispose();
      lampLine.dispose();
      walkRig.dispose();
      disposeObject(scene);
      renderer.dispose();
      canvas.remove();
    },
  };
  return house;
}

/**
 * One photo out of a window as a texture (docs/WINDOW-VIEWS.md "In 3D"): fetched with CORS (WebGL needs it; the
 * bucket allows GET from Lumen's origin), made at most `maxSide` px on its long side, never flipped (the shader
 * reads it top down). Its bitmap is freed with the texture.
 */
async function loadViewTexture(slot: ViewSlot, maxSide: number): Promise<THREE.Texture> {
  const res = await fetch(slot.url, { mode: 'cors', credentials: 'omit' });
  if (!res.ok) throw new Error(`The photo did not load (${res.status}).`);
  const blob = await res.blob();
  const [w, h] = slot.size;
  const k = Math.min(1, maxSide / Math.max(w, h, 1));
  const bitmap = await createImageBitmap(blob, k < 1 ? { resizeWidth: Math.round(w * k), resizeHeight: Math.round(h * k), resizeQuality: 'high' } : {});
  const texture = new THREE.Texture(bitmap);
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  texture.addEventListener('dispose', () => bitmap.close());
  return texture;
}
