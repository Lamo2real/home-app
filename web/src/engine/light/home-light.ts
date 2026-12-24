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
import type { LayoutView } from '../layout-view';
import type { StreetSky } from '../street';
import type { ResolvedSky } from '../sun';
import { HomeCaster } from './caster';
import { FloorContact } from './contact';
import { smoothstep } from './ease';
import { adaptTo, balance, EXPOSURE, lampLight, liveMood, lum, whiteOf, moodStep, MOODS, PRESET_SUN, type Mood, type Rgb } from './moods';
import { drawPlain, noCard } from './no-card';
import { Pace, PACE, type PaceLevel } from './pace';
import { CELLS } from './plan-map';
import { LEAN, lightRooms, NO_ROOMS, roomShapes, windowKey, windowLight, type Rooms, type RoomsLight } from './rooms';
import { installLight, installPlain } from './shaders';
import { joinEngine, lt, MAX_ROOMS, MAX_WINDOWS, put, sky as state, skyChanged } from './shared';
import { SkyView } from './sky';
import { StillView, type Place } from './still';
import { Surfaces } from './surfaces';
import { Warmer } from './warm';

/** The most points a picture has without a graphics card: a big screen's three million took four seconds and more. */
const SOFT_POINTS = 1e6;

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
/**
 * The least light a room is seen with, in the picture: at night as moonlight leaves it, by day as the light that finds its
 * way through the home into a hall with no window. And the colour of that light at night.
 */
const LEAST = { night: 0.28, day: 1.4 } as const;
/** A room with a window needs less of that by day: the window lights it. White tiles need more. */
const WINDOWED = 0.3, WHITE_TILES = 1.35;
/** How bright the sun's patch on a floor may be in the picture, as its light times the exposure. */
const PATCH_MOST = 9.5;
const MOONLIT: Readonly<Rgb> = [0.9, 1, 1.13];
/** By day the eye takes a room lit by a blue sky for white, this much of the way (a sunset stays warm); and white walls are seen as white, not grey: so much wider it opens. */
const DAY_WHITE = 0.7, DAY_WIDE = 0.2;
/** The outside at night from a lit room: bluer. */
const NIGHT_OUT: Readonly<Rgb> = [0.72, 0.94, 1.38];
/** Pictures in the still view. */
const STILL = { high: 128, low: 48 } as const;

/** How thick the walls' stand-ins are for the light, as a share of the wall. */
const THIN = 0.12;
/** How far the lids over the rooms come down over the walls, metres. */
const LID_M = 0.03;
const LID = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
LID.shadowSide = THREE.DoubleSide;

/** A cut wall's top: what is inside a wall, in the light of the room. */
const CUT_WALL = new THREE.Color('#8b857b');
let capColour: THREE.Color | null = null;

/**
 * Clean glass has no colour of its own: the outside comes through it as it is, and over it lies what it mirrors of the lit
 * room you stand in (one look into the room's box for each point: its walls, floor and ceiling in the light they have, and
 * its lamps as soft lights), little of it straight on and more at a slant. By day the outside outshines nearly all of that.
 * It lies over the picture by "one, and what is left" (see `M.glass`'s blending below): the same for the moving view, whose
 * picture is finished already, and the still view, which adds up light. Switched by a number: the tour keeps its own panes.
 */
const MIRROR = /* glsl */ `
vec3 ltGlass(vec3 toEye, vec3 n, out float share) {
  vec3 V = normalize(toEye), N = n * mat3(viewMatrix), D = -V * mat3(viewMatrix), R = reflect(D, N);
  float slant = 1.0 - clamp(dot(V, n), 0.0, 1.0), f = 0.035 + 0.965 * slant * slant * slant * slant * slant;
  // Two faces of the glass; by day the eye is set for the outside, and hardly sees it.
  share = 2.0 * f / (1.0 + f) * mix(1.0, 0.45, ltHaze.w);
  vec3 P = cameraPosition - toEye * mat3(viewMatrix), at = P + N * 0.45;
  vec4 t = floor(texelFetch(ltPlanMap, ivec2(clamp((at.xz - ltMapBox.xy) * ltMapBox.zw, 0.001, 0.999) * ${CELLS}.0), 0) * 255.0 + 0.5);
  if (t.r > 249.0 || ltHome.w < 0.02) { share *= 0.3; return vec3(0.0); }
  int room = int(t.r); vec4 b = ltRoomBox[room];
  vec3 lo = vec3(b.x, 0.0, b.y), hi = vec3(b.z, 2.55, b.w), inv = 1.0 / (abs(R) + 1e-4) * sign(R + 1e-6), far = max((lo - P) * inv, (hi - P) * inv);
  float run = max(0.0, min(far.x, min(far.y, far.z)));
  vec3 q = P + R * run;
  float level = step(far.y, min(far.x, far.z)), low = level * step(R.y, 0.0), across = far.x < far.z ? q.z : q.x;
  // Furniture stands dark against the walls; the floor is dark wood; it is darker in the corners.
  float piece = floor(across / 1.3), tall = 0.45 + 1.3 * fract(sin(piece * 12.9 + t.r * 7.1) * 437.5), thing = (1.0 - level) * smoothstep(tall + 0.12, tall - 0.12, q.y) * smoothstep(0.5, 0.3, abs(across / 1.3 - piece - 0.5));
  vec3 own = mix(vec3(0.7), vec3(0.24, 0.15, 0.09), max(low, thing * 0.7));
  vec3 e = min(q - lo, hi - q); float corner = min(max(e.x, 3.0 * step(far.x, min(far.y, far.z))), max(e.z, 3.0 * step(far.z, min(far.x, far.y))));
  vec3 light = max(ltRoomAmb[room].rgb, vec3(0.0)) * RECIPROCAL_PI * 0.6 * (0.55 + 0.45 * smoothstep(0.0, 0.8, corner)), lamps = vec3(0.0);
  #if NUM_POINT_LIGHTS > 0
  for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
    if (ltLampRoom[i].x != float(room + 1)) continue;
    vec3 L = cameraPosition + pointLights[i].position * mat3(viewMatrix), v = L - q, c = pointLights[i].color * RECIPROCAL_PI;
    light += c * 0.5 / (0.5 + dot(v, v));
    float off = length(P + R * clamp(dot(L - P, R), 0.0, run + 0.3) - L);
    // The shade itself, soft at its edge, and the glow round it.
    lamps += c * (3.0 * smoothstep(0.26, 0.05, off) + 0.08 / (0.06 + off * off));
  }
  #endif
  return light * own + lamps * 0.6;
}`;
function clearGlass(m: THREE.MeshStandardMaterial) {
  if (m.userData.clear) return;
  m.userData.clear = true;
  // What the shader gives is laid over what is left of the outside: exactly as see-through things are drawn else.
  m.blending = THREE.CustomBlending;
  m.blendSrc = THREE.OneFactor;
  m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <lights_pars_begin>', '#include <lights_pars_begin>\nuniform vec4 ltBack;\n#ifdef LT_LIT\nfloat ltShare = -1.0;\n#endif')
      .replace('void main() {', `#ifdef LT_LIT\n${MIRROR}\n#endif\nvoid main() {`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
      #ifdef LT_LIT
      if (ltHome.z > 0.5) ltFar = 0.0, gl_FragColor.rgb = ltGlass(vViewPosition, normal, ltShare) * ltShare;
      #endif`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
      #ifdef LT_LIT
      if (ltShare >= 0.0) gl_FragColor.a = ltBack.w > 0.5 ? ltShare : max(0.5 * ltShare, max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b)) * 0.9);
      else gl_FragColor.rgb *= gl_FragColor.a;
      #else
      gl_FragColor.rgb *= gl_FragColor.a;
      #endif`);
  };
  m.customProgramCacheKey = () => 'lumen-glass';
}

/** 0 at night .. 1 by day. */
const daylight = (m: Mood) => smoothstep(0.1, 0.55, m.skyE);

type Mode = { kind: 'preset'; time: TimeOfDay } | { kind: 'live'; sky: ResolvedSky; morning: boolean };

export class HomeLight {
  mood: Mood = MOODS.night;
  /** Toward the sun (or the moon) of this light. */
  readonly toSun = new THREE.Vector3(0.3, 0.8, 0.5).normalize();
  readonly sky: SkyView;
  readonly surfaces: Surfaces;
  readonly still: StillView | null;
  readonly pace: Pace;
  /** Gets new shaders ready without a freeze. */
  readonly warmer: Warmer;
  /** The old look is on (the tour's): nothing of this shows. */
  aside = false;
  private level: PaceLevel;
  /** The browser draws without a graphics card: three's own shaders and the sky's plain numbers, as on the tour (docs/LIVE-SUN.md "Without a graphics card"). */
  readonly software: boolean;
  /** What stands behind everything then. */
  readonly backdrop = new THREE.Color();
  private rooms: Rooms = NO_ROOMS;
  private light: RoomsLight | null = null;
  private points: THREE.PointLight[] | null = null;
  private readonly caster: HomeCaster;
  private readonly contact: FloorContact | null;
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
  /** The tops of the walls in the old look. */
  private readonly cap: THREE.Color;

  constructor(private readonly h: LightHost, layout: HomeLayout) {
    const gl = this.gl();
    this.software = noCard(gl);
    drawPlain(this.software);
    if (this.software) installPlain();
    else { installLight(); clearGlass(M.glass); M.curtain.defines = { ...M.curtain.defines, LT_SHEER: '' }; }
    this.cap = capColour ??= M.wallCap.color.clone();
    const { renderer, scene } = h;
    this.pace = new Pace((l) => { this.level = l; this.stepped(); }, this.software ? PACE.length - 1 : 0);
    this.level = PACE[this.pace.level]!;
    this.warmer = new Warmer(renderer);
    this.sky = new SkyView(renderer, scene, !h.high, () => { this.lightSky(); h.requestRender(); });
    scene.add(this.sky.dome);
    this.surfaces = new Surfaces(scene, () => { this.lightSky(); h.requestRender(); });
    this.caster = new HomeCaster(h.world);
    this.contact = gl && !this.software ? new FloorContact(renderer) : null;
    this.still = gl && !this.software ? new StillView({
      renderer, scene, camera: h.camera, sun: h.sun, sky: this.sky,
      mood: () => this.mood, toSun: () => this.toSun, place: () => this.place(), boxes: () => this.boxes(), fixtures: () => h.model.fixtures.values(),
      windows: () => this.seenWindows(), lid: () => h.model.roof,
      things: () => [this.caster.things, h.figure], restWalls: (on) => { this.caster.wallsRest = on; }, reducedMotion: h.reducedMotion, warmer: this.warmer,
    }, this.stillCount(), () => { this.pace.worst(); h.requestRender(); }) : null;
    // (Lamps said before there was an engine come at once, before it can draw.)
    let begun = false;
    this.leave = joinEngine({ requestRender: () => h.requestRender(), streetLamps: (at) => { this.surfaces.setLamps(at); if (begun) h.requestRender(); } });
    begun = true;
    this.rooms = roomShapes(layout);
    this.old(false);
  }

  /** A real graphics card (tests draw with a stand-in). */
  private gl(): WebGL2RenderingContext | null {
    const { renderer } = this.h;
    if (typeof renderer.getContext !== 'function' || typeof WebGL2RenderingContext === 'undefined') return null;
    const gl = renderer.getContext();
    return gl instanceof WebGL2RenderingContext ? gl : null;
  }
  get real() { return !!this.gl(); }
  /** Its shaders are built ahead, out of sight. The plain ones are few and quick: drawn with at once. */
  get warms() { return this.real && !this.software; }
  /** The sun and the soft light are the sky's plain numbers. */
  get plain() { return this.aside || this.software; }

  private stillCount() { return Math.round((this.h.high ? STILL.high : STILL.low) * this.level.still); }

  private stepped() {
    if (this.still) this.still.total = this.stillCount();
    this.h.resize();
    this.h.refit();
    this.h.requestRender();
  }

  /** The picture's points and the shadow map's side for how fast this device is. The tour keeps all of them. */
  /** `area`: the canvas's, in CSS px. A processor alone never draws more than SOFT_POINTS (unless a test fixed the step). */
  pixelRatio(full: number, area = 0) {
    const pr = this.aside ? full : Math.max(Math.min(full, 1), full * this.pace.points);
    return this.software && area && this.pace.level === PACE.length - 1 ? Math.min(pr, Math.sqrt(SOFT_POINTS / area)) : pr;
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
    // A still view half made has the lights set up its own way: it would put the old sun back over the new one.
    if (this.still?.running) { this.still.stop(); this.h.requestRender(); }
    if (mode.kind === 'live') {
      this.mood = liveMood(mode.sky, mode.morning);
      this.toSun.copy(mode.sky.direction).normalize();
    } else {
      this.mood = MOODS[mode.time];
      // (Without a graphics card it stands where the plain numbers say: engine/index.ts tourSky.)
      if (!this.software) {
        const [turn, up] = PRESET_SUN[mode.time], a = this.azimuth() + (turn * Math.PI) / 180, e = (up * Math.PI) / 180;
        this.toSun.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
      }
    }
    if (this.aside) return;
    // Another mood is a cut, for the eye too; Live's sun creeping on is not.
    if (!this.creep) this.eye = null;
    const m = this.mood, { sun, hemi } = this.h;
    if (!this.software) {
      hemi.intensity = 0;
      sun.color.setRGB(...m.sun);
      sun.intensity = m.sunE;
    }
    // It counts as a light with a shadow even when it is down: day and night share one set of shaders.
    sun.castShadow = true;
    this.lightSky();
    this.surfaces.light(m.street, m.lit, this.software ? 1 : m.out.exposure * EXPOSURE);
  }

  /** The way the building faces you: from its middle to the home's. */
  private azimuth() {
    const b = this.h.building();
    if (b) {
      const c = b.bounds.getCenter(new THREE.Vector3()), [x, z] = b.homeMiddle;
      if (Math.hypot(x - c.x, z - c.z) > 1) return Math.atan2(x - c.x, z - c.z);
    }
    return this.h.facing();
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
    put('ltFill', 1.05 * fill, 0.96 * fill, 0.86 * fill, 0.6 * fill);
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

  /** The same light, in the street's own words (engine/street/light.ts): it works out shade, lamps and what its windows mirror from it. */
  private streetSky(): StreetSky {
    const m = this.mood, f = this.sky.flatSky, max = Math.max(f.r, f.g, f.b, 1e-4), top = this.sky.toward(OVERHEAD, new THREE.Color()), css = (c: THREE.Color) => `#${c.getHexString()}`;
    return {
      direction: this.toSun, sunColor: css(new THREE.Color().setRGB(...m.sun)), sunIntensity: m.sunE,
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
  /** The space you stand in while walking. */
  private here() { const id = this.h.walkRoom(); return id ? this.rooms.list.find((r) => r.ids.includes(id)) : undefined; }

  // ---------- the plan and the building ----------

  /** The plan changed. `structure`: walls or rooms, not only a lamp. */
  layoutChanged(layout: HomeLayout, structure: boolean) {
    if (structure) { this.rooms = roomShapes(layout); this.fitWalls(this.aside); this.surfaces.ceiling = this.h.model.bounds.max.y; }
    this.points = null;
    this.light = null;
    this.caster.clear();
  }

  /** A lamp got another colour or strength. */
  lampsChanged() { this.light = null; }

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

  /** Toward the sun when it shines (the figure's shadow follows it), else null. */
  get sunlit(): THREE.Vector3 | null { return this.h.sun.intensity > 0.05 ? this.toSun : null; }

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
    M.wallCap.color.copy(on ? this.cap : CUT_WALL);
    if (on) for (const k of ['ltMode', 'ltShade', 'ltHaze', 'ltOut', 'ltWb', 'ltSkyIn', 'ltHome', 'ltInside', 'ltDay', 'ltStreetTint', 'ltFill'] as const) put(k, 0, 0, 0, 0);
    else put('ltShade', 0, 1, 0);
  }

  /**
   * The walls' tops are cuts: drawn in even light, never in the shadow of their own full height. The stand-ins that
   * throw the walls' shadows are thin, so a wall never shades the ends of those that meet it. The lids that keep the
   * sun out come down over the walls' tops, so no line of light gets in under them; they never keep a lamp's light off
   * the ceiling.
   */
  private fitWalls(old: boolean) {
    const { walls, wallShadows, roof } = this.h.model;
    walls?.traverse((o) => { if ((o as THREE.Mesh).material === M.wallCap) o.receiveShadow = old; });
    for (const wall of wallShadows?.children ?? []) for (const piece of wall.children) piece.scale.z = old ? 1 : THIN;
    for (const lid of (roof?.children ?? []) as THREE.Mesh[]) {
      const y = (lid.userData.y ??= lid.position.y) as number, g = lid.geometry;
      // Both its faces count: the nearer one to the sun is well over what lies right under it.
      lid.userData.shade ??= lid.material;
      lid.material = old ? (lid.userData.shade as THREE.Material) : LID;
      lid.position.y = y - (old ? 0 : LID_M);
      lid.scale.y = old ? 1 : 1 + LID_M / 0.06;
      lid.onBeforeShadow = old ? () => {} : (_r, _o, _c, from) => g.setDrawRange(0, (from as THREE.OrthographicCamera).isOrthographicCamera ? Infinity : 0);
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
    const k = this.shut, mix = (a: number, b: number) => a * Math.pow(b / a, k);
    const lamp = mix(m.home.lamp, m.walk.lamp);
    // A coloured lamp's light goes along with the balance, so its colour in the picture stays its own.
    const eyeNow = this.eye ?? NEUTRAL, moved = this.coloured && eyeNow.some((v, i) => Math.abs(v / this.balanced[i]! - 1) > 0.004);
    if (Math.abs(lamp / this.lampK - 1) > 1e-4 || moved) { this.lampK = lamp; this.balanced = eyeNow; this.coloured = false; this.h.relight(); }
    const b = model.bounds, top = b.max.y;
    put('ltHome', -0.4, top + 0.1, 1, k); // the walls' dark tops lie just over the rooms
    put('ltPlan', b.min.x, b.min.z, b.max.x, b.max.z);
    // The sky inside the open home, seen with the lamps' own white balance: it stays the sky's colour.
    const look: Rgb = [0, 1, 2].map((i) => mix(m.home.wb[i]!, m.walk.wb[i]!)) as Rgb;
    // With Live's roof on, less of it gets in, so the sun's patches on the floor stand out from the shade round them.
    const wb = this.eye ?? look, lid = model.roof?.visible ? 1 - 0.25 * smoothstep(0, 2, m.sunE) : 1;
    const inHome = [0, 1, 2].map((i) => Math.pow(lid * m.home.sky * Math.pow(wb[i]!, -0.95), 1 - k)) as Rgb;
    put('ltSkyIn', ...inHome, this.surfaces.far.position.y);
    // Walls outside get more of the sky from the sun's side of it, by day.
    const day = daylight(m), side = m.sunE > 0.05 ? day / (Math.hypot(this.toSun.x, this.toSun.z) || 1) : 0;
    put('ltHaze', m.haze, this.toSun.x * side, this.toSun.z * side, day);
    this.flat.copy(this.sky.flatSun).multiplyScalar(model.roof?.visible ? 0 : 0.55);
    this.open.copy(this.sky.flatSky).multiply(new THREE.Color(...inHome)).add(this.flat).multiplyScalar(1 - k);
    if (!this.light || k !== target || !cut) {
      this.points ??= this.findPoints();
      this.light = lightRooms(this.rooms, model.fixtures.values(), this.points, this.sky.wallSky, this.open, k > 0.5 && m.sunE > 0.05 ? { to: this.toSun, light: state.sun } : undefined);
    }
    if (this.caster.make([...model.fixtures.values()].map((v) => v.group), [model.roof, this.h.shutIn()])) this.contact?.draw(this.caster.things, this.rooms.home.map.box);
    // The light in the room you stand in, or in the whole open home: what comes round has its colour already.
    const sum: Rgb = [0, 0, 0], rooms = this.rooms.list, at = this.here();
    rooms.forEach((r, i) => { const w = r === at ? 1 : 1 - k; for (let q = 0; q < 3; q++) sum[q]! += w * this.light!.own[i]![q]!; });
    const adapted = adaptTo(sum, m.home.adapt + (m.walk.adapt - m.home.adapt) * k);
    const { r, g, b: blue } = this.sky.wallSky, clean = balance([r, g, blue].map((v) => v / Math.max(1e-6, lum([r, g, blue]))) as Rgb, DAY_WHITE * day * k * smoothstep(0, 0.2, 1 - r / Math.max(1e-6, blue)));
    const want = look.map((v, i) => v * adapted[i]! * clean[i]!) as Rgb;
    // In a dark room the eye opens up, never all the way: dark stays dark, but you see where you are.
    const here = at ? rooms.indexOf(at) : -1, round = here < 0 ? null : this.light.round[here]!;
    const open = round ? Math.pow(Math.min(3, Math.max(1 + DAY_WIDE * day, Math.pow((0.2 + 0.15 * day) / Math.max(1e-6, lum(round) * this.exposure(m, k)), 0.6))), k) : 1;
    const eye = wb.map((v, i) => v + (want[i]! - v) * ease) as Rgb;
    this.wide += (open - this.wide) * ease;
    // Settled only once the sky's light was worked out with this same white balance: else one more frame.
    const still = k === target && Math.max(...eye.map((v, i) => Math.abs(v - want[i]!))) < 0.004 && Math.max(...eye.map((v, i) => Math.abs(v / wb[i]! - 1))) < 0.01 && Math.abs(this.wide / open - 1) < 0.01;
    this.eye = still ? want : eye;
    if (still) this.wide = open;
    const e = this.exposure(m, k) * this.wide;
    renderer.toneMappingExposure = e * EXPOSURE;
    put('ltWb', ...this.eye);
    put('ltInside', Math.min(1, PATCH_MOST / Math.max(1e-3, m.sunE * e)), day * k, ((1.5 + day) * (1 - k)) / e);
    // The windows you see light their rooms: the same light as in the still view, without its shadows.
    const seenNow = k > 0 && at ? this.seenWindows().slice(0, MAX_WINDOWS) : [], glass = (k * windowKey(day)) / Math.PI, pane = windowLight([r, g, blue], this.eye, day);
    seenNow.forEach((w, i) => {
      put('ltWindow', w.at.x + w.normal.x * w.deep, w.at.y, w.at.z + w.normal.z * w.deep, w.w * w.h, i);
      put('ltWindowTo', w.normal.x, w.normal.z, rooms.findIndex((q) => q.windows.includes(w)) + 1, 0, i);
    });
    put('ltDay', pane[0] * glass, pane[1] * glass, pane[2] * glass, seenNow.length);
    this.lift((LEAST.night * Math.pow(LEAST.day / LEAST.night, day)) / e, day);
    const seen = (m.out.exposure * Math.pow(m.walk.view, k)) / e;
    // Used to the lamps' warm light, the eye sees a night outside as blue.
    const out = [0, 1, 2].map((i) => (seen * m.out.wb[i]! * Math.pow(NIGHT_OUT[i]!, k * (1 - day))) / this.eye![i]!) as Rgb;
    put('ltOut', ...out, 1);
    state.outside.setRGB(...out);
    this.sky.dome.material.uniforms.uHeight!.value = Math.max(1.5, camera.position.y - this.surfaces.far.position.y);
    if (k > 0.5) { this.sky.lookAt(); this.own(e * EXPOSURE); }
    // A cut is one picture: what follows from the eye's new white balance is worked out at once, not in a second frame.
    return !still && (!cut || again || this.frame(now, exposure, true));
  }

  /** No room is darker than `least`; one with light of its own hardly gets any more. */
  private lift(least: number, day: number) {
    const a = lt.ltRoomAmb.value, from = lt.ltRoomFrom.value;
    this.light!.round.slice(0, MAX_ROOMS).forEach((c, i) => {
      const r = this.rooms?.list[i], base = least * (r?.tiled ? WHITE_TILES : r?.windows.length ? 1 + (WINDOWED - 1) * day : 1);
      const l = lum(c), more = Math.hypot(l, base) - l;
      // What is added comes from everywhere: only the room's own light has a side.
      if (from[i * 4 + 3]! > 0) from[i * 4 + 3] = (LEAN * l) / Math.max(1e-6, l + more);
      for (let q = 0; q < 3; q++) a[i * 4 + q] = c[q]! + (more * (MOONLIT[q]! + (1 - MOONLIT[q]!) * day)) / Math.max(0.05, this.eye![q]!);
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
    this.h.figure.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (!m?.isMeshStandardMaterial) return;
      m.emissive.setRGB(m.color.r / Math.max(0.05, wb[0]), m.color.g / Math.max(0.05, wb[1]), m.color.b / Math.max(0.05, wb[2]));
      m.emissiveIntensity = e;
    });
  }

  // ---------- the graphics card ----------

  // What it held is thrown away while it is gone: afterwards the new one would be asked for things it never had.
  contextLost() { this.still?.lost(); this.sky.lost(); this.warmer.lost(); this.caster.clear(); }
  contextRestored() { if (!this.aside) this.lightSky(); }

  dispose() {
    this.leave();
    this.still?.dispose();
    this.old(true);
    this.caster.clear();
    this.contact?.dispose();
    this.sky.dispose();
    this.surfaces.dispose();
  }
}
