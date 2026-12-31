/**
 * The light of the 3D home (docs/LIVE-SUN.md): what engine/index.ts turns to for everything that shines. It keeps the
 * mood (moods.ts), the sky (sky.ts), the rooms' own light (rooms.ts), the building and the ground (surfaces.ts) and the still view
 * (still.ts), and works out once a frame how the picture is taken: exposure and white balance for where the camera is.
 * Numbers only on every frame; the graphics card is asked for more only when the sky or the plan changes.
 *
 * For the tour's blueprint look (docs/TOUR.md) all of it steps aside: every number goes back to "as three.js draws it".
 */
import * as THREE from 'three';
import type { HomeLayout, TimeOfDay } from '../../../../shared/contract';
import type { GroundPhoto } from '../../lib/aerial';
import type { BuildingView } from '../building';
import { M } from '../build';
import { capTint } from '../materials/palette';
import type { LayoutView } from '../layout-view';
import type { StreetSky } from '../street';
import type { ResolvedSky } from '../sun';
import { SHADOW_CELL } from '../lod';
import { BouncedLight, bounceLamps } from './bounce';
import { HomeCaster } from './caster';
import { FloorContact } from './contact';
import { smoothstep } from './ease';
import { clearGlass, glassThings, realRoom, reflect, reflectYou, type Thing } from './glass';
import { adaptTo, balance, EXPOSURE, lampLight, litFrom, liveMood, lum, whiteOf, mix3, moodStep, MOODS, PRESET_SUN, SUN_LEAST, type Mood, type Rgb } from './moods';
import { drawPlain, noCard } from './no-card';
import { Pace, PACE, smallScreen, softRatio, type PaceLevel } from './pace';
import { LEAN, lightRooms, NO_ROOMS, roomShapes, sunInto, sunPatches, sunShare, windowKey, windowLight, type RoomShape, type Rooms, type RoomsLight } from './rooms';
import { installLight, installPlain } from './shaders';
import { BOUNCE, joinEngine, lt, MAX_PATCHES, MAX_ROOMS, MAX_WINDOWS, put, roomLamps, sky as state, skyChanged } from './shared';
import { SkyView } from './sky';
import { StillView, type Place } from './still';
import { Surfaces } from './surfaces';
import { QuickLook } from './quick';
import { Warmer } from './warm';

export type LightHost = {
  renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera;
  /** What the sun, the soft light and the ground of the old look are: they rest while this light is on. */
  sun: THREE.DirectionalLight; hemi: THREE.HemisphereLight; ground: THREE.Mesh;
  world: THREE.Object3D; model: LayoutView; high: boolean;
  building(): BuildingView | null;
  /** 1: the whole building stands .. 0: its home lies open. */
  standing(): number;
  /** The room you stand in while walking (null: in none), and undefined when you do not walk. */
  walkRoom(): string | null | undefined;
  /** The camera is on its way in to you, or out again. */
  gliding(): boolean;
  /** The ceilings and doors that close the home while you walk. */
  shutIn(): THREE.Object3D | null;
  /** The figure you walk as. */
  figure: THREE.Object3D;
  /** Where that figure stands on the plan while it is seen; null: you look through your own eyes. */
  stands?(): readonly [number, number] | null;
  /** Which way the home faces you when it has no building round it, radians round the up axis. */
  facing(): number;
  /** The lamps' strength changed: each takes it. */
  relight(): void;
  /** The sun's shadow box, and its map's side. */
  refit(): void;
  requestRender(): void;
  /** Fewer points: the picture's size changes. */
  resize(): void;
  reducedMotion(): boolean;
  /** Another sky: what the street outside is lit by (engine/street). */
  skyMade?(sky: StreetSky): void;
  /** The room this walk began in; null when nobody walks. */
  walkedInto?(): string | null;
  /** What has faded away for the camera behind you (engine/walk-open.ts). */
  gone?(): Iterable<THREE.Mesh | string>;
  /** What ends at a height, m, where the home is cut open (engine/home-cut.ts). */
  low?(): Iterable<readonly [THREE.Mesh, number]>;
  /** The finished picture once more in another light: it stays until the new one is ready. */
  quietly?(): void;
  /** Just before each of the still view's pictures is drawn (engine/mirrors.ts). */
  beforeStill?(i: number): void;
};

/** Nearly straight up: the sky's colour overhead. */
const OVERHEAD = new THREE.Vector3(0, 0.95, 0.3).normalize();
const NEUTRAL: Readonly<Rgb> = [1, 1, 1];
const shone = new THREE.Color();
/** Live's sun moves all the time: less than this and there is nothing new to see (degrees, share of the light). */
const CREEP = { turn: 0.5, light: 0.012 } as const;
/** Up to this the new picture comes in quietly over the old one. */
const QUIET = { turn: 1.5, light: 0.05 } as const;
/** How fast the picture's exposure follows a door opened or a lamp lit, per second. */
const EYE = 9;
/** By a fire the eye gets used to its colour only so much of the way. */
const GLOW_ADAPT = 0.3;
/** And standing beside it the picture's own white balance counts this much. */
const GLOW_WHITE = 0.35;
/** What the fire does not reach is dark: so much is left of the least light a room is seen with. */
const GLOW_LEAST = 0.25;
/**
 * The least light a room is seen with, in the picture: at night as moonlight leaves it, by day as the light that finds its
 * way through the home into a hall with no window. And the colour of that light at night.
 */
const LEAST = { night: 0.95, day: 1.4 } as const;
/** Seen from above, with lit rooms beside them, less of it, and as good as grey (white tiles would turn it bright blue): a dark room is as much in the night as the street is, and what comes in by an open door shows. */
const LEAST_ABOVE = 0.24, MOON_IN = 0.24, ABOVE: Readonly<Rgb> = [0.91, 1.0, 1.12], MOON_ABOVE: Readonly<Rgb> = [1.22, 1.0, 0.8];
/** Seen from above the moon's patches on the floors of the dark rooms are this much plainer: they and the open doors show which room is which. */
const MOON_ROOMS = 1.9;
/** And a lit room sends this much more through its open doors: a hall and a bathroom beside it have a warm side and a shape, and are still plainly dark. */
const DOORS_ABOVE = 3.6;
/** So much of the night sky falls in from above: more, and every dark room is one even pale grey. */
const SKY_ABOVE = 0.8;
/** Then the night comes in at the windows of the rooms that have no lamp on: this bright in the picture for a square metre of glass right before it, fading into the room. A cool grey, whatever the eye is used to. */
const NIGHT_PANE = 1.7, NIGHT_COOL: Readonly<Rgb> = [0.93, 0.99, 1.1];
/** By day, standing in a room with windows, so much of the light that comes round stays: the windows themselves are the light, strong near them and less across the room. White tiles pass it on from wall to wall: a bathroom is not grey. */
const ROUND_DAY = 0.42, ROUND_TILED = 1.9;
/** In the evening each lamp is a pool of light, and the wall between two of them darker: so much of what comes round stays; more in a room that only gets light through its door. */
const ROUND_NIGHT = 0.34, ROUND_DIM = 0.36, ROUND_ADOOR = 1.05;
/** What comes round has been on white paint again and again and the eye is used to it: so much of the lamps' yellow is gone from it. A lamp's own pool stays warm; a coloured lamp keeps its colour everywhere. */
const ROUND_WHITE = 0.3;
/** A room with a window needs less of that by day: the window lights it. White tiles need more. */
const WINDOWED = 0.12, WHITE_TILES = 1.35;
/** How bright the sun's patch on a floor may be in the picture, as its light times the exposure. */
const PATCH_MOST = 34;
/** And how bright it may be for what it sends back up: more, and the ceiling over it is a pink cloud. */
const PATCH_BACK = 15;
/** What a wooden floor sends back of the sun on it: half way to grey, as the eye takes a white ceiling for white. */
const FLOOR_BACK: Readonly<Rgb> = [0.45, 0.4, 0.34];
/** So much of the windows' sheen a floor shows by day, and at night with the lamps on. */
const SHEEN = { day: 0.15, lamps: 0.06 } as const;
/** So much of the moon is left on a floor with the lamps on, standing in the room: next to lamplight nobody sees it. */
const MOON_LAMPS = 0.02;
const MOONLIT: Readonly<Rgb> = [0.9, 1, 1.13];
/** By day the eye takes a room lit by a blue sky for white, this much of the way (a sunset stays warm); and white walls are seen as white, not grey: so much wider it opens. */
const DAY_WHITE = 0.7, DAY_WIDE = 0;
/** The sun comes in by a side window only, and the wall across stands in it: that wall sends its warm light in, and no sunny floor makes the eye close. */
const ACROSS_WIDE = 0.16, ACROSS_WARM: Readonly<Rgb> = [0.035, 0, -0.05];
/** With a high sun behind you the houses across stand in it, four times as bright as in the shade: the view is held back by so much. */
const SUN_ACROSS = 0.55;
/** With the sun over the houses across you look at their shady side: the eye opens for it, so the yard is a good stop brighter than the room (shaders.ts ltAgainst holds the sunny roofs). */
const SHADE_ACROSS = 1.6;
/** Out of a room by day the air over the yard shows a little: haze per metre, on top of the mood's own. */
const YARD_AIR = 0.0005;
/** White tiles all round are seen as white: wider still. */
const TILED_WIDE = 1.2;
/** The outside at night from a room: a breath cooler than the lamps in it (a ledge over there is grey, never icy), and the eye wide enough to see the yard. The sky keeps its blue (sky.ts). */
const NIGHT_OUT: Readonly<Rgb> = [1.62, 1.7, 1.8];
/** What a photographer takes out of lamplight on top of its warmth: a little green. */
const LAMP_GREEN: Readonly<Rgb> = [0.015, -0.042, 0.03];
/** Pictures in the still view; with fewer than `least` every light's shadow is a patch of its own. */
const STILL = { high: 128, low: 48, least: 28 } as const;

/** How thick the walls' stand-ins are for the light, as a share of the wall. */
const THIN = 0.12;
/** How far the lids over the rooms come down over the walls, metres. */
const LID_M = 0.03;
const LID = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
LID.shadowSide = THREE.DoubleSide;


/** So far out of your room the ceiling over the camera is all in your room's light, m. */
const OVER_M = 0.5;
/** 0 at night .. 1 by day. */
const daylight = (m: Mood) => smoothstep(0.1, 0.55, m.skyE);

type Mode = { kind: 'preset'; time: TimeOfDay } | { kind: 'live'; sky: ResolvedSky; morning: boolean };

export class HomeLight {
  /** The white balance the rooms' light was worked out with. */
  private lightFor: Rgb = [1, 1, 1];
  mood: Mood = MOODS.night;
  /** Toward the sun (or the moon) of this light. */
  readonly toSun = new THREE.Vector3(0.3, 0.8, 0.5).normalize();
  /** Toward the sun that comes in at the windows: the same one, but in a corner room you walked into under a fixed mood (rooms.ts sunInto). */
  readonly sunIn = this.toSun.clone();
  readonly sky: SkyView;
  readonly surfaces: Surfaces;
  readonly still: StillView | null;
  readonly pace: Pace;
  /** Gets new shaders ready without a freeze. */
  readonly warmer: Warmer;
  /** The simple first picture (quick.ts), until the full look's shaders are built. */
  readonly quick: QuickLook | null;
  /** The old look is on (the tour's): nothing of this shows. */
  aside = false;
  private level: PaceLevel;
  /** The browser draws without a graphics card: three's own shaders and the sky's plain numbers, as on the tour (docs/LIVE-SUN.md "Without a graphics card"). */
  readonly software: boolean;
  /** What stands behind everything then. */
  readonly backdrop = new THREE.Color();
  private rooms: Rooms = NO_ROOMS;
  private light: RoomsLight | null = null;
  /** What the window glass can mirror of the plan (glass.ts), and the space it was last written for. */
  private things: Thing[] = [];
  /** Whether the room you stand in has no lamp on, 0..1: then the window is its light. */
  private dark = 0;
  private glassFor = -2;
  private points: THREE.PointLight[] | null = null;
  private readonly caster: HomeCaster;
  private readonly contact: FloorContact | null;
  /** What bounces off walls, floors and things (null without a graphics card). */
  private readonly bounced: BouncedLight | null;
  private mode: Mode = { kind: 'preset', time: 'night' };
  /** How shut the home is round you: 0 seen from above .. 1 standing in it. */
  private shut = 0;
  /** The eye: white balance and how far it has opened, on their way to what the light asks for. */
  private eye: Rgb | null = null;
  private wide = 1;
  private at = 0;
  private lampK = 1;
  /** The balance the coloured lamps' light was last made for, and whether any such lamp is on. */
  private balanced: Readonly<Rgb> = NEUTRAL;
  private coloured = false;
  private creep = false;
  private readonly leave: () => void;
  private readonly open = new THREE.Color();
  private readonly flat = new THREE.Color();

  constructor(private readonly h: LightHost, layout: HomeLayout) {
    const gl = this.gl();
    this.software = noCard(gl);
    drawPlain(this.software);
    if (this.software) installPlain();
    else { installLight(); clearGlass(M.glass); M.curtain.defines = { ...M.curtain.defines, LT_SHEER: '' }; }
    const { renderer, scene } = h;
    this.pace = new Pace((l) => { this.level = l; this.stepped(); }, this.software ? PACE.length - 1 : 0);
    this.level = PACE[this.pace.level]!;
    this.warmer = new Warmer(renderer);
    this.sky = new SkyView(renderer, scene, !h.high, () => { this.lightSky(); h.requestRender(); });
    scene.add(this.sky.dome);
    this.quick = this.warms ? new QuickLook(renderer, scene, this.sky) : null;
    this.surfaces = new Surfaces(scene, () => { this.lightSky(); h.requestRender(); });
    this.caster = new HomeCaster(h.world, () => h.sun.intensity > 0, h.high && !smallScreen() ? SHADOW_CELL.big : SHADOW_CELL.small);
    this.contact = gl && !this.software ? new FloorContact(renderer) : null;
    this.still = gl && !this.software ? new StillView({
      renderer, scene, camera: h.camera, sun: h.sun, sky: this.sky,
      mood: () => this.mood, toSun: () => this.sunIn, place: () => this.place(), boxes: () => this.boxes(), fixtures: () => h.model.fixtures.values(),
      windows: () => this.seenWindows(), tiled: () => !!this.here()?.tiled, lid: () => h.model.roof,
      things: () => [this.caster.things, h.figure], restWalls: (on) => { this.caster.wallsRest = on; }, dark: () => this.dark, reducedMotion: h.reducedMotion, warmer: this.warmer, before: h.beforeStill, finished: (easily) => this.pace.finished(easily),
    }, this.stillCount(), () => { this.pace.worst(); h.requestRender(); }) : null;
    this.bounced = BOUNCE && this.still ? new BouncedLight({ running: () => !!this.still?.running, news: () => (h.quietly ?? h.requestRender)() }) : null;
    // (Lamps said before there was an engine come at once, before it can draw.)
    let begun = false;
    this.leave = joinEngine({ requestRender: () => h.requestRender(), streetLamps: (at) => { this.surfaces.setLamps(at); if (begun) h.requestRender(); } });
    begun = true;
    this.rooms = roomShapes(layout);
    this.bounced?.home(layout, this.rooms);
    if (!this.software) this.things = glassThings(layout, this.rooms);
    this.old(false);
  }

  /** A real graphics card (tests draw with a stand-in). */
  private gl(): WebGL2RenderingContext | null {
    const { renderer } = this.h;
    if (typeof renderer.getContext !== 'function' || typeof WebGL2RenderingContext === 'undefined') return null;
    const gl = renderer.getContext();
    return gl instanceof WebGL2RenderingContext ? gl : null;
  }
  /** Light that bounces is still being worked out: the picture will change once more. */
  get baking() { return !!this.bounced?.busy; }
  get real() { return !!this.gl(); }
  /** Its shaders are built ahead, out of sight. The plain ones are few and quick: drawn with at once. */
  get warms() { return this.real && !this.software; }
  /** The sun and the soft light are the sky's plain numbers. */
  get plain() { return this.aside || this.software; }

  private stillCount() { return Math.max(STILL.least, Math.round((this.h.high ? STILL.high : STILL.low) * this.level.still)); }

  private stepped() {
    if (this.still) this.still.total = this.stillCount();
    this.h.resize();
    this.h.refit();
    this.h.requestRender();
  }

  /** The picture's points and the shadow map's side for how fast this device is. The tour keeps all of them. */
  /** `area`: the canvas's, in CSS px. A processor alone draws fewer still, and fewest on the move (softRatio; unless a test fixed the step). */
  pixelRatio(full: number, area = 0) {
    const soft = this.software && area > 0 && this.pace.level === PACE.length - 1;
    const pr = this.aside ? full : Math.max(Math.min(full, 1), full * (soft ? this.level.points : this.pace.points));
    return soft ? softRatio(pr, area, !this.aside && !this.pace.sharp) : pr;
  }
  shadowSize(full: number) { return this.aside ? full : full * this.level.shadow; }

  // ---------- the sky ----------

  /** A fixed mood: its sun is free to stand where it lights one of the two walls you see. */
  preset(time: TimeOfDay) {
    this.mode = { kind: 'preset', time };
    this.creep = false;
    this.resky();
  }

  /** Live: the real sun and clouds. False: too little changed to see, so nothing is drawn at all. */
  live(sky: ResolvedSky, northDeg: number): boolean {
    const was = this.mode;
    const compass = (Math.atan2(sky.direction.x, -sky.direction.z) * 180) / Math.PI - northDeg;
    const next: Mode = { kind: 'live', sky, morning: ((compass % 360) + 360) % 360 < 180 };
    this.creep = false;
    if (was.kind === 'live' && !this.aside) {
      const turn = (sky.direction.angleTo(was.sky.direction) * 180) / Math.PI;
      const step = Math.max(moodStep(this.mood, liveMood(sky, next.morning)), Math.abs(sky.shadowSoftness - was.sky.shadowSoftness));
      if (turn < CREEP.turn && step < CREEP.light) return false;
      this.creep = turn < QUIET.turn && step < QUIET.light;
    }
    this.mode = next;
    this.resky();
    return true;
  }

  /** Only the sun crept on since the last picture: no shaders to get ready, nothing to start afresh. */
  get creeping() { return this.creep; }

  /** The light of the mood as it stands, all of it again (a sky, a building, the tour's end). */
  resky() {
    const { mode } = this;
    let inside: THREE.Vector3 | undefined;
    // A still view half made has the lights set up its own way: it would put the old sun back over the new one.
    if (this.still?.running) { this.still.stop(); this.h.requestRender(); }
    if (mode.kind === 'live') {
      this.mood = liveMood(mode.sky, mode.morning);
      this.toSun.copy(mode.sky.direction).normalize();
    } else {
      this.mood = MOODS[mode.time];
      // (Without a graphics card it stands where the plain numbers say: engine/index.ts tourSky.)
      if (!this.software) {
        const [turn, up] = PRESET_SUN[mode.time], a = this.azimuth(mode.time === 'afternoon') + (turn * Math.PI) / 180, e = (up * Math.PI) / 180;
        this.toSun.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
        const room = this.sunFor ? this.rooms.list.find((r) => r.ids.includes(this.sunFor!)) : undefined;
        if (room && this.mood.sunE > 0.05) { inside = this.toSun.clone(); sunInto(room, inside); sunInto(room, this.toSun, this.mood.sunE > 3); }
      }
    }
    // Nobody in a room can tell the one from the other: the sun lies on the floor, and the house across stands in it too.
    this.sunIn.copy(inside ?? this.toSun);
    put('ltSunOut', this.toSun.x, this.toSun.y, this.toSun.z, this.sunIn.distanceTo(this.toSun) > 1e-4 ? 1 : 0);
    if (this.aside) return;
    // Another mood is a cut, for the eye too; Live's sun creeping on is not.
    if (!this.creep) this.eye = null;
    const m = this.mood, { sun, hemi } = this.h;
    if (!this.software) {
      hemi.intensity = 0;
      sun.color.setRGB(...m.sun);
      // Below this the finished picture counts no sun either (light/still.ts): none at all, so its shadow need not be drawn.
      sun.intensity = m.sunE > SUN_LEAST ? m.sunE : 0;
    }
    // It counts as a light with a shadow even when it is down: day and night share one set of shaders.
    sun.castShadow = true;
    this.lightSky();
    this.surfaces.light(m.street, m.lit, this.software ? 1 : m.out.exposure * EXPOSURE);
  }

  /** Walked in, or out again: a fixed mood's sun comes in at the windows of the room you walked into, and stays there for the whole walk. */
  private sunWalk(room: string | null | undefined) {
    const next = room === undefined ? null : (this.h.walkedInto?.() ?? this.sunFor ?? room);
    if (next === this.sunFor) return;
    this.sunFor = next;
    if (this.software || this.mode.kind !== 'preset') return;
    const was = this.toSun.clone(), wasIn = this.sunIn.clone(), eye = this.eye;
    this.resky();
    this.eye = eye;
    if (was.distanceTo(this.toSun) > 1e-4 || wasIn.distanceTo(this.sunIn) > 1e-4) this.h.refit();
  }
  private sunFor: string | null = null;
  /** How much the picture outside the windows is held back, 1: not at all. */
  private held = 1;

  /**
   * The way the building faces you: from its middle to the home's. A house that says from which side it is seen may
   * have its home elsewhere: then Afternoon's sun (`day`) is turned to that side's flank (moods.ts litFrom). The low
   * suns and the moon stay: they are warmer and brighter where they were.
   */
  private azimuth(day = false) {
    const b = this.h.building();
    if (!b) return this.h.facing();
    const c = b.bounds.getCenter(new THREE.Vector3()), [x, z] = b.homeMiddle;
    const home = Math.hypot(x - c.x, z - c.z) > 1 ? Math.atan2(x - c.x, z - c.z) : this.h.facing();
    return day && b.seenFrom ? litFrom(home, Math.atan2(b.seenFrom[0], b.seenFrom[1])) : home;
  }

  /** Makes the sky's light, and everything that follows from it. */
  private lightSky() {
    if (this.aside) return;
    const m = this.mood, s = this.sky;
    // What the ground sends back up is nearly grey: a lawn never turns the walls green (the eye is used to it).
    const { r, g, b } = this.surfaces.albedo, grey = lum([r, g, b]);
    s.ground.setRGB(grey, grey, grey).lerp(this.surfaces.albedo, 0.35);
    s.set(m, this.toSun);
    put('ltHaze', m.haze, 0, 0);
    // What the sunlit town sends back into the shade; none under a grey sky, where all the light is the sky's already.
    const fill = daylight(m) * smoothstep(0.2, 1.8, m.sunE);
    put('ltFill', -0.04 * fill, -0.02 * fill, 0.06 * fill, 0.6 * fill);
    Object.assign(state, { sunStrength: m.sunE, night: m.lit });
    state.direction.copy(this.toSun);
    state.sunColor.setRGB(...m.sun);
    state.sun.copy(state.sunColor).multiplyScalar(m.sunE);
    state.sky.copy(s.flatSky);
    state.haze.copy(s.horizon);
    this.light = null;
    skyChanged();
    this.h.skyMade?.(this.streetSky());
  }

  /** Where the town's sky is paler while no moon is up: the side it stands on in the fixed Night, seen from where you look. From street lamps half on, where it counts for nothing yet. */
  private paler(): THREE.Vector3 | undefined {
    if (this.mood.sunE > SUN_LEAST || this.mood.street <= 0.5) return undefined;
    const [turn, up] = PRESET_SUN.night, a = this.azimuth() + (turn * Math.PI) / 180, e = (up * Math.PI) / 180;
    return new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
  }

  /** The same light, in the street's own words (engine/street/light.ts): it works out shade, lamps and what its windows mirror from it. */
  private streetSky(): StreetSky {
    const m = this.mood, f = this.sky.flatSky, max = Math.max(f.r, f.g, f.b, 1e-4), top = this.sky.toward(OVERHEAD, new THREE.Color()), css = (c: THREE.Color) => `#${c.getHexString()}`;
    return {
      direction: this.toSun, side: this.paler(), sunColor: css(new THREE.Color().setRGB(...m.sun)), sunIntensity: m.sunE,
      hemiSky: css(new THREE.Color().setRGB(f.r / max, f.g / max, f.b / max)), hemiGround: css(this.surfaces.albedo), hemiIntensity: max,
      lampGain: 0.55 + 0.45 * m.street, exposure: m.out.exposure * EXPOSURE, haze: this.sky.horizon.toArray() as Rgb, zenith: top.toArray() as Rgb, air: 0,
    };
  }

  // ---------- where the camera is ----------

  private place(): Place { return this.h.walkRoom() !== undefined ? 'inside' : this.h.building() && this.h.standing() > 0.55 ? 'outside' : 'open'; }

  /** What the shadows are drawn for: standing inside only the home counts (sharp edges on its floors), else the building with it. */
  boxes(): { sky: THREE.Box3; sun: THREE.Box3 } {
    const home = this.h.model.bounds, b = this.h.building(), place = this.place();
    const all = b ? b.bounds.clone().union(home) : home;
    this.near = place === 'inside' && !this.h.gliding();
    return { sky: place === 'outside' ? all : home, sun: this.near ? home : all };
  }
  private near = false;

  /** The windows of the space you stand in, and of those you see through its doorways. */
  private seenWindows() {
    const { list } = this.rooms, here = this.here();
    if (!here) return list.flatMap((r) => r.windows);
    const near = new Set([here, ...here.doors.map((d) => list[d.to]!)]);
    return [...near].flatMap((r) => r.windows);
  }
  /** What comes in at the windows, `k` of the way to the same cool grey in the picture, whatever the eye is used to. */
  private greyed(wb: Readonly<Rgb>, k: number): THREE.Color {
    const { r, g, b } = this.sky.wallSky, c = NIGHT_COOL.map((v, i) => v / Math.max(0.05, wb[i]!)) as Rgb, n = lum([r, g, b]) / lum(c);
    return new THREE.Color(...mix3([r, g, b], [c[0] * n, c[1] * n, c[2] * n], k));
  }
  /** The windows of the rooms that have no lamp on, the largest first. */
  private darkWindows() {
    const { own } = this.light!, most = Math.max(...own.map(lum));
    return this.rooms.list.flatMap((r, i) => (lum(own[i]!) < 0.2 * most || most < 1e-6 ? r.windows : [])).sort((a, b) => b.w * b.h - a.w * a.h).slice(0, MAX_WINDOWS);
  }
  /** The space you stand in while walking. */
  private here() { const id = this.h.walkRoom(); return id ? this.rooms.list.find((r) => r.ids.includes(id)) : undefined; }

  /** What `overhead` said for this frame. */
  over = 0;
  /**
   * How far your room's light goes on along the ceiling over the camera, 0 .. 1 (shaders.ts `ltAbove`): the camera stands this far out of your
   * room, and the room it stands in is no brighter.
   */
  private overhead(here: number): number {
    const { x, z } = this.h.camera.position, home = this.rooms.home, there = here < 0 || this.shut < 1 ? -1 : home.at(x, z);
    if (there < 0 || there === here || lum(this.light!.round[there]!) > lum(this.light!.round[here]!)) return 0;
    const near = (r: number) => [0, 1, 2, 3, 4, 5, 6, 7].some((i) => home.at(x + r * Math.cos((i * Math.PI) / 4), z + r * Math.sin((i * Math.PI) / 4)) === here);
    // It grows over half a metre from the wall, so walking along it nothing jumps.
    let r = 0.05;
    while (r < OVER_M && !near(r)) r += 0.05;
    return smoothstep(0, OVER_M, r);
  }

  // ---------- the plan and the building ----------

  /** The windows of the room you walk in (engine/mirrors.ts: is there an outside to see in this mirror?). */
  windowsHere() { return this.here()?.windows ?? []; }

  /** The plan changed. `structure`: walls or rooms, not only a lamp. */
  layoutChanged(layout: HomeLayout, structure: boolean) {
    if (!this.software) this.glassFor = -2;
    if (structure) { this.rooms = roomShapes(layout); this.fitWalls(this.aside); this.surfaces.ceiling = this.h.model.bounds.max.y; }
    if (!this.software) this.things = glassThings(layout, this.rooms);
    this.points = null;
    this.light = null;
    this.bounced?.home(layout, this.rooms);
    this.caster.clear();
  }

  /** A lamp got another colour or strength. */
  lampsChanged() { this.light = null; }
  /** Only a candle or a fire sank (light/flame.ts): the eye stays as wide and as used to the light as it is, or nothing would be seen of it. */
  steady = false;
  /** A lamp plays a candle or a fire: the eye takes its glow for what it is, and hardly makes white of it. */
  glowing = false;

  /** The building or the photo under it changed. */
  dress(photos: GroundPhoto | readonly GroundPhoto[] | null, northDeg: number) {
    this.surfaces.ceiling = this.h.model.bounds.max.y;
    this.surfaces.dress(this.h.building(), photos, northDeg, this.h.ground.position.y);
    this.resky();
  }

  /** The strength lamps are drawn with now, and of what glows by itself (a shade, a bulb). */
  lamp(old: number) { return this.plain ? { light: old, shade: 1, bulb: 1 } : { light: this.lampK, shade: this.lampK, bulb: 2 * this.lampK }; }

  /** The light a lamp of this colour throws: a coloured one makes up for the white balance, so it looks like its own colour. */
  shine(own: THREE.Color): THREE.Color {
    if (this.plain) return own;
    const c = own.toArray() as Rgb, l = lampLight(c, this.balanced);
    this.coloured ||= whiteOf(c).share < 0.99;
    return shone.setRGB(...l);
  }

  /** Where the light on who stands here on the plan comes from: the middle of the room's windows by day, its strongest `lamp` there in the evening; null: no light of its own. */
  comesFrom(x: number, z: number): readonly [x: number, y: number, z: number, lamp?: boolean] | null {
    if (this.plain) return null;
    const i = this.rooms.at(x, z), f = lt.ltRoomFrom.value;
    // In the evening it is the one lamp of this room that shines on them most: a body has one shadow you see, not the middle of four.
    let best: readonly [number, number, number, boolean] | null = null, most = 0;
    if (i >= 0 && daylight(this.mood) < 0.5) for (const l of this.points ??= this.findPoints()) {
      const [px, py, pz] = l.getWorldPosition(this.bulb).toArray(), much = (l.intensity * lum(l.color.toArray())) / ((px - x) ** 2 + (pz - z) ** 2 + (py - 0.9) ** 2 + 0.3);
      if (much > most && this.rooms.at(px, pz) === i) { most = much; best = [px, py, pz, true]; }
    }
    return best ?? (i >= 0 && i < MAX_ROOMS && f[i * 4 + 3]! > 0 ? [f[i * 4]!, f[i * 4 + 1]!, f[i * 4 + 2]!] : null);
  }
  private readonly bulb = new THREE.Vector3();

  /** Toward the sun when it shines (the figure's shadow follows it), else null. */
  get sunlit(): THREE.Vector3 | null { return this.h.sun.intensity > 0.05 ? this.sunIn : null; }
  /** The same for the house across the yard. */
  get sunOutside(): THREE.Vector3 | null { return this.h.sun.intensity > 0.05 ? this.toSun : null; }

  // ---------- the tour's old look ----------

  /** On: the light steps aside for the blueprint look, or comes back. */
  setAside(on: boolean) {
    if (on === this.aside) return;
    this.aside = on;
    this.still?.drop();
    this.caster.clear();
    this.old(on);
    if (this.level !== PACE[0]) this.h.resize();
    if (!on) { this.eye = null; this.resky(); }
  }

  /** Everything this light changes in the home's own things, there and back. */
  private old(on: boolean) {
    const { renderer, scene, ground } = this.h;
    this.fitWalls(on);
    // Where nothing is switched off by a zero (no graphics card: every line of a shader is worked out), everything gets
    // three's own shaders: no map of the sky, and its own curve. There it is so on Home too, with one colour for the sky.
    const plain = this.software;
    this.sky.setAside(plain);
    renderer.toneMapping = plain ? THREE.ACESFilmicToneMapping : THREE.CustomToneMapping;
    scene.environmentIntensity = on ? 0 : 1;
    if (plain) scene.background = on ? null : this.backdrop;
    this.sky.dome.visible = !on && !plain;
    this.surfaces.far.visible = !on;
    ground.visible = on;
    if (on) for (const k of ['ltMode', 'ltShade', 'ltHaze', 'ltOut', 'ltWb', 'ltSkyIn', 'ltHome', 'ltInside', 'ltSunOut', 'ltPatchIn', 'ltOver', 'ltDay', 'ltStreetTint', 'ltFill'] as const) put(k, 0, 0, 0, 0);
    else put('ltShade', 0, 1, 0);
  }

  /**
   * The walls' tops are cuts: drawn in even light, never in the shadow of their own full height. The stand-ins that
   * throw the walls' shadows are thin, so a wall never shades the ends of those that meet it. The lids that keep the
   * sun out come down over the walls' tops, so no line of light gets in under them; they never keep a lamp's light off
   * the ceiling.
   */
  private fitWalls(old: boolean) {
    const { wallShadows, roof } = this.h.model;
    for (const wall of wallShadows?.children ?? []) for (const piece of wall.children) piece.scale.z = old ? 1 : THIN;
    for (const lid of (roof?.children ?? []) as THREE.Mesh[]) {
      const y = (lid.userData.y ??= lid.position.y) as number, g = lid.geometry;
      // Both its faces count: the nearer one to the sun is well over what lies right under it.
      lid.userData.shade ??= lid.material;
      lid.material = old ? (lid.userData.shade as THREE.Material) : LID;
      lid.position.y = y - (old ? 0 : LID_M);
      lid.scale.y = old ? 1 : 1 + LID_M / 0.06;
      lid.onBeforeShadow = old ? () => {} : (_r, _o, _c, from) => g.setDrawRange(0, (from as THREE.OrthographicCamera).isOrthographicCamera ? Infinity : 0);
      lid.onBeforeRender = old ? () => {} : () => g.setDrawRange(0, 0); // nothing of it shows
      g.setDrawRange(0, Infinity);
    }
  }

  // ---------- each frame ----------

  /** How the picture is taken, for where the camera is now. True while the eye is still getting used to it. `now`: ms. */
  frame(now: number, exposure: number, again = false): boolean {
    const { renderer, camera, model } = this.h;
    if (this.aside) { renderer.toneMappingExposure = this.software ? exposure : -exposure; return false; }
    if (this.software) {
      if (this.near !== (this.h.walkRoom() !== undefined && !this.h.gliding())) this.h.refit();
      renderer.toneMappingExposure = exposure;
      return false;
    }
    const m = this.mood, room = this.h.walkRoom(), cut = again || !this.at || this.h.reducedMotion();
    const dt = Math.min(0.1, Math.max(0, (now - this.at) / 1000)), slide = cut ? 1 : 1 - Math.exp(-dt * EYE), ease = this.eye ? slide : 1;
    this.at = now;
    if (this.near !== (room !== undefined && !this.h.gliding())) this.h.refit();
    // Stepping in, the picture goes over from the look from above to the look inside, and back.
    const target = room !== undefined ? 1 : 0;
    this.shut += (target - this.shut) * slide;
    if (Math.abs(this.shut - target) < 0.004) this.shut = target;
    if (this.shut > 0.5 === (room !== undefined)) this.sunWalk(room);
    const k = this.shut, mix = (a: number, b: number) => a * Math.pow(b / a, k);
    const lamp = mix(m.home.lamp, m.walk.lamp);
    // A coloured lamp's light goes along with the balance, so its colour in the picture stays its own.
    const eyeNow = this.eye ?? NEUTRAL, moved = this.coloured && eyeNow.some((v, i) => Math.abs(v / this.balanced[i]! - 1) > 0.004);
    if (Math.abs(lamp / this.lampK - 1) > 1e-4 || moved) { this.lampK = lamp; this.balanced = eyeNow; this.coloured = false; this.h.relight(); }
    const b = model.bounds, top = b.max.y;
    put('ltHome', -0.4, top + 0.1, 1, k); // the walls' dark tops lie just over the rooms
    put('ltPlan', b.min.x, b.min.z, b.max.x, b.max.z);
    // The sky inside the open home, seen with the lamps' own white balance: it stays the sky's colour.
    // (By a fire you stand in its own colour: the picture is not turned towards white for it.)
    const look: Rgb = [0, 1, 2].map((i) => Math.pow(mix(m.home.wb[i]!, m.walk.wb[i]!), this.glowing ? 1 - (1 - GLOW_WHITE) * k : 1)) as Rgb;
    // With Live's roof on, less of it gets in, so the sun's patches on the floor stand out from the shade round them.
    const wb = this.eye ?? look, lid = model.roof?.visible ? 1 - 0.25 * smoothstep(0, 2, m.sunE) : 1;
    // At night its own blue is taken out as well: beside warm lamps white tiles would be violet.
    const f = this.sky.flatSky, over = [f.r, f.g, f.b] as Rgb, dark = 1 - daylight(m);
    const inHome = [0, 1, 2].map((i) => Math.pow(lid * m.home.sky * SKY_ABOVE ** dark * Math.pow(wb[i]!, -0.95) * Math.pow(lum(over) / Math.max(1e-6, over[i]!), 0.85 * dark), 1 - k)) as Rgb;
    put('ltSkyIn', ...inHome, this.surfaces.far.position.y);
    // Walls outside get more of the sky from the sun's side of it, by day.
    const day = daylight(m), side = m.sunE > 0.05 ? day / (Math.hypot(this.toSun.x, this.toSun.z) || 1) : 0;
    put('ltHaze', m.haze + YARD_AIR * day * k, this.toSun.x * side, this.toSun.z * side, day);
    this.flat.copy(this.sky.flatSun).multiplyScalar(model.roof?.visible ? 0 : 0.55 * (m.moonIn ?? 1));
    this.open.copy(this.sky.flatSky).multiply(new THREE.Color(...inHome)).add(this.flat).multiplyScalar(1 - k);
    // (Worked out again when the eye has got used to other light since: what was right for the old balance would be a bright blue in the new one.)
    if (!this.light || k !== target || !cut || wb.some((v, i) => Math.abs(v / this.lightFor[i]! - 1) > 0.01)) {
      this.lightFor = [...wb] as Rgb;
      this.points ??= this.findPoints();
      this.light = lightRooms(this.rooms, model.fixtures.values(), this.points, this.sky.wallSky, this.open, k > 0.5 && m.sunE > 0.05 ? { to: this.sunIn, light: state.sun } : undefined, this.greyed(wb, (1 - day) * (1 - k)), 1 + DOORS_ABOVE * (1 - day) * (1 - k));
      this.glassFor = -2;
    }
    const made = this.caster.make([...model.fixtures.values()].map((v) => v.group), [model.roof, this.h.shutIn()]), left = this.caster.leaveOut(this.h.gone?.() ?? [], this.h.low?.());
    if (left) renderer.shadowMap.needsUpdate = true;
    if (made || left) this.contact?.draw(this.caster.things, this.rooms.home.map.box);
    // The light in the room you stand in, or in the whole open home: what comes round has its colour already.
    const sum: Rgb = [0, 0, 0], rooms = this.rooms.list, at = this.here();
    rooms.forEach((r, i) => { const w = r === at ? 1 : 1 - k; for (let q = 0; q < 3; q++) sum[q]! += w * this.light!.own[i]![q]!; });
    const adapted = adaptTo(sum, (m.home.adapt + (m.walk.adapt - m.home.adapt) * k) * (this.glowing ? GLOW_ADAPT : 1));
    const { r, g, b: blue } = this.sky.wallSky, clean = balance([r, g, blue].map((v) => v / Math.max(1e-6, lum([r, g, blue]))) as Rgb, DAY_WHITE * day * k * smoothstep(0, 0.2, 1 - r / Math.max(1e-6, blue)));
    // Used to lamplight, the eye takes its green for grey: skin and wool under a warm lamp are never olive.
    const lampy = k * (1 - day) * smoothstep(0, 0.12, adapted[2] / Math.max(1e-6, adapted[0]) - 1);
    const share = at ? smoothstep(0, 0.4, sunShare(at, this.toSun)) : 0, skims = at && !at.tiled ? 4 * share * (1 - share) * smoothstep(2, 6, m.sunE) * k : 0;
    const want = look.map((v, i) => v * adapted[i]! * clean[i]! * (1 + lampy * LAMP_GREEN[i]! + skims * ACROSS_WARM[i]!)) as Rgb;
    // In a dark room the eye opens up, never all the way: dark stays dark, but you see where you are.
    const here = at ? rooms.indexOf(at) : -1, round = here < 0 ? null : this.light.round[here]!;
    const open = round ? Math.pow(Math.min(3, Math.max(1 + (at?.tiled ? TILED_WIDE : DAY_WIDE) * day, Math.pow((0.2 + 0.15 * day) / Math.max(1e-6, lum(round) * this.exposure(m, k)), 0.6))), k) * (1 + ACROSS_WIDE * skims) : 1;
    const held = this.steady && !!this.eye, gives = held ? 0 : ease;
    const eye = wb.map((v, i) => v + (want[i]! - v) * gives) as Rgb;
    this.wide += (open - this.wide) * gives;
    const into = share, hold = at ? 1 + (SUN_ACROSS + (SHADE_ACROSS - SUN_ACROSS) * into - 1) * smoothstep(2, 6, m.sunE) : 1;
    this.held += (hold - this.held) * ease;
    // Settled only once the sky's light was worked out with this same white balance: else one more frame.
    const still = k === target && Math.max(...eye.map((v, i) => Math.abs(v - want[i]!))) < 0.004 && Math.max(...eye.map((v, i) => Math.abs(v / wb[i]! - 1))) < 0.01 && Math.abs(this.wide / open - 1) < 0.01 && Math.abs(this.held / hold - 1) < 0.01;
    this.eye = still && !held ? want : eye;
    if (still && !held) { this.wide = open; this.held = hold; }
    if (k > 0) {
      if (this.glassFor !== here) { this.glassFor = here; reflect(this.things, this.rooms, model.fixtures.values(), here, this.light.round); }
      reflectYou(this.h.stands?.() ?? [camera.position.x, camera.position.z]);
    }
    const e = this.exposure(m, k) * this.wide;
    renderer.toneMappingExposure = e * EXPOSURE;
    realRoom.lgEye.value = e / this.wide; // (in a dark room it opens wider, but what is lit next door is no lamp for that)
    put('ltWb', ...this.eye);
    this.over = this.overhead(here);
    put('ltOver', here + 1, this.over, 0);
    capTint.value.set(...([1.12, 1, 0.85].map((v, i) => (v * this.eye![1]) / Math.max(0.01, this.eye![i]!)) as Rgb));
    put('ltInside', Math.min(1, PATCH_MOST / Math.max(1e-3, m.sunE * e)), day * k, ((1.5 + day) * (1 - k)) / e);
    // The windows you see light their rooms: the same light as in the still view, without its shadows.
    // Seen from above by night, those of the dark rooms, the largest first.
    const inside = k >= 0.5 && !!at, above = inside || day > 0.99 ? 0 : (NIGHT_PANE * (1 - day) * Math.max(0, 1 - 2 * k)) / e;
    const seenNow = inside ? this.seenWindows().slice(0, MAX_WINDOWS) : above > 0 ? this.darkWindows() : [];
    this.dark = here < 0 ? 0 : 1 - smoothstep(0, 0.3, (lum([0, 1, 2].map((q) => roomLamps.value[here * 3 + q]!)) * e) / LEAST.night);
    const glass = inside ? (k * smoothstep(0.5, 0.75, k) * windowKey(day, this.dark)) / Math.PI : 1, pane = inside ? windowLight([r, g, blue], this.eye, day) : (NIGHT_COOL.map((v, i) => (above * v) / Math.max(0.05, this.eye![i]!)) as Rgb);
    seenNow.forEach((w, i) => {
      put('ltWindow', w.at.x + w.normal.x * w.deep, w.at.y, w.at.z + w.normal.z * w.deep, w.w * w.h, i);
      put('ltWindowTo', w.normal.x, w.normal.z, rooms.findIndex((q) => q.windows.includes(w)) + 1, w.w, i);
    });
    put('ltDay', pane[0] * glass, pane[1] * glass, pane[2] * glass, seenNow.length);
    const least = LEAST_ABOVE * Math.pow(LEAST.night / LEAST_ABOVE, k);
    this.lift((least * Math.pow(LEAST.day / least, day) * (this.glowing ? 1 - (1 - GLOW_LEAST) * k * (1 - day) : 1)) / e, day);
    const lampsOn = round ? smoothstep(0.3, 1, (lum(round) * e) / LEAST.night) : 0, moon = (m.moonIn ?? 1) * Math.pow(MOON_IN * Math.pow(MOON_ROOMS, 1 - k) * (1 + (MOON_LAMPS - 1) * lampsOn * k), 1 - day), sheen = SHEEN.day * day + (1 + (SHEEN.lamps - 1) * lampsOn) * (1 - day);
    put('ltMoonIn', ...(this.eye.map((v, i) => moon * Math.pow(Math.max(0.05, v), day - 1) * Math.pow(MOON_ABOVE[i]!, (1 - day) * (1 - k))) as Rgb), 1 + (sheen - 1) * k);
    this.patches(at, here, k * day * Math.min(m.sunE, PATCH_BACK / Math.max(1e-3, e)));
    if (still && !held && k === 1 && here >= 0) {
      // The windows at their true share: a dark room's are drawn stronger so near and far can be told apart (`WINDOW_KEY.dark`), and would hide what comes in by its door.
      // The sun's patches have their own light back up (`ltBounce`): not a second time here.
      const share = windowKey(day) / windowKey(day, this.dark);
      this.bounced?.light({ lamps: bounceLamps(model.fixtures.values()), panes: pane.map((v) => v * glass * share) as Rgb, sun: null });
    }
    const seen = (m.out.exposure * Math.pow(m.walk.view * this.held, k)) / e;
    // Used to the lamps' warm light, the eye sees a night outside as blue.
    const out = [0, 1, 2].map((i) => (seen * m.out.wb[i]! * Math.pow(NIGHT_OUT[i]!, k * (1 - day))) / this.eye![i]!) as Rgb;
    // Sun comes in by one window while another looks at a wall in the full sun (a corner room): the eye is open for the first, so that wall is held back by itself.
    put('ltOut', ...out, 1 + k * day * Math.max(0, 1 - (1.25 * SUN_ACROSS) / this.held) * into);
    state.outside.setRGB(...out);
    this.sky.dome.material.uniforms.uHeight!.value = Math.max(1.5, camera.position.y - this.surfaces.far.position.y);
    if (k > 0.5) { this.sky.lookAt(); this.own(e * EXPOSURE); } else M.screen.emissiveIntensity = 0;
    // A cut is one picture: what follows from the eye's new white balance is worked out at once, not in a second frame.
    return !still && (!cut || again || this.frame(now, exposure, true));
  }

  /** Where the sun's patches lie on the floor of the room you stand in, and what they send back up (shaders.ts `ltBounce`). */
  private patches(at: RoomShape | undefined | null, here: number, sun: number) {
    const seen = at && sun > 0.01 ? sunPatches(at, this.sunIn).slice(0, MAX_PATCHES) : [];
    for (let i = 0; i < MAX_PATCHES; i++) { const q = seen[i]; put('ltPatch', q?.at[0] ?? 0, 0, q?.at[1] ?? 0, q?.size ?? 0, i); }
    // (`size` is what comes in by the window, square to the sun: the patch is longer, and as much dimmer.)
    const c = this.mood.sun;
    put('ltPatchIn', c[0]! * sun * FLOOR_BACK[0] / Math.PI, c[1]! * sun * FLOOR_BACK[1] / Math.PI, c[2]! * sun * FLOOR_BACK[2] / Math.PI, seen.length ? here + 1 : 0);
  }

  /** No room is darker than `least`; one with light of its own hardly gets any more. */
  private lift(least: number, day: number) {
    const evening = this.shut * (1 - day), cool = MOONLIT.map((v, q) => v + (ABOVE[q]! - v) * (1 - this.shut)) as Rgb;
    const a = lt.ltRoomAmb.value, from = lt.ltRoomFrom.value;
    this.light!.round.slice(0, MAX_ROOMS).forEach((round, i) => {
      // Seen from above, what only the night sky lights (it is not warm in the picture) is as grey as the night outside: the eye, used to warm lamps, would make it a bright blue.
      const only = (1 - day) * (1 - this.shut) * (1 - smoothstep(1.1, 1.6, (round[0] * this.eye![0]) / Math.max(1e-6, round[2] * this.eye![2]))), night = cool.map((v, q) => v / Math.max(0.05, this.eye![q]!)) as Rgb;
      const plain = this.eye!.map((v) => 1 / Math.max(0.05, v)) as Rgb, white = this.glowing ? 0 : ROUND_WHITE * evening * whiteOf(round).share;
      const c = mix3(mix3(round, night.map((v) => (v * lum(round)) / lum(night)) as Rgb, only), plain.map((v) => (v * lum(round)) / lum(plain)) as Rgb, white);
      const r = this.rooms?.list[i], floor = least * (r?.tiled ? WHITE_TILES : r?.windows.length ? 1 + (WINDOWED - 1) * day : 1);
      const own = r?.windows.length ? 1 + ((r.tiled ? ROUND_TILED : ROUND_DAY) - 1) * day * this.shut : 1, warm = [1 - 0.05 * day, 1, 1 + 0.09 * day];
      // With no lamp of its own on, all it has is what a lit room sends in by the door: that is kept, warm and strongest beside the door.
      const its = lum([0, 1, 2].map((q) => roomLamps.value[i * 3 + q]!)), dim = ROUND_DIM + (ROUND_ADOOR - ROUND_DIM) * (1 - smoothstep(0, 0.3 * floor, its));
      // With its lamps on a room needs none of the moon: that would be one flat grey over their pools.
      const lamps = smoothstep(1, 3, (own * lum(c)) / Math.max(1e-6, floor)), base = floor * (1 - 0.75 * evening * lamps), far = own * (1 + (dim + (ROUND_NIGHT - dim) * lamps - 1) * evening);
      const l = far * lum(c), more = Math.hypot(l, base) - l;
      // What is added comes from everywhere: only the room's own light has a side.
      if (from[i * 4 + 3]! > 0) from[i * 4 + 3] = (LEAN * l) / Math.max(1e-6, l + more);
      // Where a lamp is on, it has that lamp's colour and not the moon's.
      const lit = (1 - day) * Math.min(1, (1.5 * l) / Math.max(1e-6, base)), hue = 1 / Math.max(1e-6, lum(c));
      for (let q = 0; q < 3; q++) a[i * 4 + q] = far * c[q]! * warm[q]! + more * (((1 - lit) * (cool[q]! + (1 - cool[q]!) * day)) / Math.max(0.05, this.eye![q]!) + lit * c[q]! * hue);
    });
  }

  private exposure(m: Mood, k: number) { return m.home.exposure * Math.pow(m.walk.exposure / m.home.exposure, k); }

  /** The lamps in the order three.js counts them. */
  private findPoints() {
    const out: THREE.PointLight[] = [];
    this.h.model.root.traverseVisible((o) => { if ((o as THREE.PointLight).isPointLight) out.push(o as THREE.PointLight); });
    return out;
  }

  /** The figure keeps 5 % of its own colour in any light, as the picture shows it: never a black shape in a dark room. */
  private own(exposure: number) {
    const e = 0.05 / Math.max(0.05, exposure), wb = this.eye!;
    // Nor is a screen that is off ever a hole in the picture: some of the room always lies in it.
    M.screen.emissive.setRGB(1 / Math.max(0.05, wb[0]), 1.02 / Math.max(0.05, wb[1]), 1.1 / Math.max(0.05, wb[2]));
    M.screen.emissiveIntensity = 0.32 * e;
    this.h.figure.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (!m?.isMeshStandardMaterial) return;
      m.emissive.setRGB(m.color.r / Math.max(0.05, wb[0]), m.color.g / Math.max(0.05, wb[1]), m.color.b / Math.max(0.05, wb[2]));
      m.emissiveIntensity = e * ((m.userData.own as number | undefined) ?? 1); // dark hair needs more to be seen at all
    });
  }

  // ---------- the graphics card ----------

  // What it held is thrown away while it is gone: afterwards the new one would be asked for things it never had.
  /** Everything of its own that the full look needs, built in the background (docs/LIVE-SUN.md "A first visit"). */
  async prepare(): Promise<void> { await Promise.all([this.sky.prepare(), this.contact?.prepare()]); }
  contextLost() { this.still?.lost(); this.sky.lost(); this.warmer.lost(); this.caster.clear(); }
  contextRestored() { if (!this.aside) this.lightSky(); }

  dispose() {
    this.leave();
    this.bounced?.dispose();
    this.quick?.dispose();
    this.still?.dispose();
    this.old(true);
    this.caster.clear();
    this.contact?.dispose();
    this.sky.dispose();
    this.surfaces.dispose();
  }
}
