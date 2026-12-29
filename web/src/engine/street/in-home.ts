/**
 * The street in the home's own scene (docs/STREET.md "In the app"). The engine tells it which street there is, where
 * the home stands in it, the sky and whether it would be seen; it does the rest: nothing is loaded or built before the
 * first time it would show, then it is made a piece at a time and put in once its shaders are ready. When something
 * fails there is simply no street, and the building stands on its own ground as before.
 */
import * as THREE from 'three';
import { noCard, STREET_KEY } from '../light/no-card';
import type { GroundPhoto } from '../../lib/aerial';
import { enuToPlan, planToEnu, type P2 } from '../../lib/building';
import { readItem } from '../../lib/storage';
import { groundAt, type GroundWeather, type Season, type StreetCar, type StreetSpec, type StreetThing } from '../../lib/street-spec';
import { lt } from '../light/shared';
import type { Quality, Street, StreetSky } from './index';
import { KeepOut, type HomeSpace } from './keep';
import type { RoomPoint } from './clear';
import { bySector } from '../sectors';

export type StreetWeather = { ground: GroundWeather; season: Season };
/** Where the street's own zero lies in the scene, and which way its north looks. */
export type StreetSpot = { origin: P2; northDeg: number; ground: number };
type Needs = {
  quality: Quality; renderer: Partial<Pick<THREE.WebGLRenderer, 'getContext' | 'capabilities'>>;
  /** Asks for a picture. */
  wake: () => void;
  /** Builds the shaders of something before it is drawn. */
  compile: (o: THREE.Object3D) => Promise<unknown>;
  /** The street has come or gone. */
  changed: () => void;
};

export { STREET_KEY };
/** Drawn by the processor alone a street takes about a second a picture: then there is none. */
const drawnBySoftware = (r: Needs['renderer']) => noCard(r.getContext?.() as WebGL2RenderingContext | null | undefined);
/** Phones get the small set, however fast they are. */
const isPhone = () => typeof matchMedia === 'function' && matchMedia('(max-width: 767px), (max-height: 499px)').matches;

const stillWished = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const rest = () => new Promise<void>((go) => { if (typeof requestIdleCallback === 'function') requestIdleCallback(() => go(), { timeout: 120 }); else setTimeout(go, 12); });

/** How high in the rooms is looked for what stands before them, metres over the floor, and how far in from their corners. */
const SEEN_M = 1.2, IN = 0.85;
/** By day the houses outside are brighter than the room, as from inside while you walk. */
const DAY_LIFT = 2.2;
/** The street in the photograph of a scene: every one of them is taken at night, in the light of the night you walk in (light/moods.ts). */
const NIGHT: StreetSky = {
  direction: { x: 0.35, y: 0.8, z: 0.45 }, sunColor: '#c4c8d2', sunIntensity: 0.035, hemiSky: '#7f92bd', hemiGround: '#2a2620', hemiIntensity: 0.036,
  lampGain: 1, exposure: 9.6, haze: [0.0036, 0.004, 0.0062], zenith: [0.0012, 0.0019, 0.0044], air: 0,
};
/** How much of that night's light a window lets you see, a little blue to an eye that is used to lamps. */
const NIGHT_SEEN = [3.1, 3.45, 4.1, 1];

export class StreetHost {
  readonly root = new THREE.Group();
  private spec: StreetSpec | null = null;
  private street: Street | null = null;
  private spot: StreetSpot | null = null;
  private sky: StreetSky | null = null;
  private weather: StreetWeather | null = null;
  private photos: readonly GroundPhoto[] = [];
  /** Goes up with every other street: what is still being made for the one before is thrown away. */
  private turn = 0;
  private making = false;
  private clear = false;
  /** The home's rooms on the plan, and the same as points in the street's axes; null without a building. */
  private rooms: P2[][] | null = null;
  private open: RoomPoint[] | null = null;
  /** Your rooms and building: nothing of the street shows there (keep.ts). */
  private readonly keep = new KeepOut();
  private wanted = false;
  /** This one could not be made: it is not tried again on every picture. */
  private failed = false;
  private readonly quality: Quality;
  private readonly anisotropy: number;
  private readonly never: boolean;

  constructor(private readonly o: Needs) {
    this.root.name = 'street-host';
    this.root.visible = false;
    this.quality = o.quality === 'low' || isPhone() ? 'low' : 'high';
    this.anisotropy = Math.min(this.quality === 'high' ? 8 : 2, o.renderer.capabilities?.getMaxAnisotropy?.() ?? 1);
    const wish = readItem(STREET_KEY);
    this.never = wish === 'off' || (wish !== 'on' && drawnBySoftware(o.renderer));
  }

  /** The street stands in the scene. */
  get on(): boolean { return !!this.street; }
  get reach(): number { return this.street?.reach ?? 0; }
  /** `able`: this device draws streets, so it is worth looking for one. The rest is for tests: the last picture's triangles, and the weather. */
  get stats(): { able: boolean; on: boolean; shown: boolean; making: boolean; triangles: number; weather: StreetWeather | null } {
    return { able: !this.never, on: this.on, shown: this.on && this.root.visible, making: this.making, triangles: this.street?.triangles() ?? 0, weather: this.weather };
  }

  set(spec: StreetSpec | null): void {
    if (spec === this.spec) return;
    this.spec = spec;
    this.turn++;
    this.making = this.failed = false;
    const had = this.on;
    this.street?.dispose();
    this.street = null;
    if (had) this.o.changed();
    this.start();
  }

  /** Null: the home has no building, so it stands in no street. */
  place(spot: StreetSpot | null, rooms: P2[][] | null = null, building: Omit<HomeSpace, 'rooms'> | null = null): void {
    this.spot = spot;
    this.keep.set(spot && building ? { rooms: rooms ?? [], ...building } : null);
    this.rooms = rooms;
    this.open = this.points();
    this.street?.clearView(this.clear, true, this.open);
    this.put();
    this.start();
  }

  /** The home's own light, in the street's words (engine/light/home-light.ts `streetSky`). */
  setSky(s: StreetSky): void {
    this.sky = s;
    this.light();
    this.start();
  }

  /** Where the heads of this street's lamps are, in the scene (x, y up, z), without those left out of your home; null without a street or a place for it. */
  lampHeads(): [number, number, number][] | null {
    const s = this.spot;
    if (this.never || !s || !this.spec?.lamps.length) return null;
    const spec = this.spec;
    return spec.lamps.flatMap((l): [number, number, number][] => {
      const [e, n] = l.at, w = (l.angle * Math.PI) / 180, [x, z] = enuToPlan(l.at, s.northDeg, s.origin), y = s.ground + l.height;
      // As crowd.ts leaves it out: its glass, or a post's pole, stands in your home. What is not there lights no wall.
      const feet = l.kind === 'post' ? [[x, z] as P2, enuToPlan([e - Math.sin(w) * 0.9, n - Math.cos(w) * 0.9], s.northDeg, s.origin)] : [[x, z] as P2];
      return feet.some(([u, v]) => this.keep.hits(u, v, 0.3, y + groundAt(spec.ground, e, n) + 0.4)) ? [] : [[x, y, z]];
    });
  }

  setWeather(w: StreetWeather): void {
    if (this.weather?.ground === w.ground && this.weather.season === w.season) return;
    this.weather = w;
    this.light();
    if (this.root.visible) this.o.wake();
  }

  /** The photo from above, in layers: only for a street that brings none itself. A drawn ground is no photo. */
  setPhotos(photos: readonly GroundPhoto[]): void {
    this.photos = photos.filter((p) => p.roof !== false);
    if (this.spec && !this.spec.photos.length) this.street?.setPhotos(this.photos);
  }

  /** What is there to walk among (lib/street-walk.ts); null unless the street stands, is shown and has its place. */
  walkable(): { spec: StreetSpec; cars: readonly StreetCar[]; things: readonly StreetThing[]; spot: StreetSpot; hidden: (x: number, z: number, r: number, up: number) => boolean; small: boolean } | null {
    const { street, spec, spot } = this;
    if (!street || !spec || !spot || !this.root.visible) return null;
    const { cars, things } = street.walked;
    return { spec, cars, things, spot, hidden: this.hidden, small: this.quality === 'low' };
  }

  private readonly hidden = (x: number, z: number, r: number, up: number): boolean => this.keep.hits(x, z, r, up);

  /** The building is looked at from outside: houses in the way of it go (street/clear.ts). `now`: at once, without coming back over time. */
  clearView(on: boolean, now = false): void {
    if (on === this.clear && !now) return;
    this.clear = on;
    this.keep.open(on);
    this.street?.clearView(on, now || stillWished(), this.open);
    if (this.root.visible) this.o.wake();
  }

  /** A photograph out of a window wants it (engine/photo): it is made now, seen or not. */
  want(): void { this.wanted = true; this.start(); }
  /** It is wanted, and still being made or loading its pictures. */
  get coming(): boolean { return this.wanted && this.making; }

  /**
   * Lends the street to a photograph: `use` gets a scene with only the street in it, lit as it is now or as on any night,
   * and how much to lift the picture. The home's own scene has it back, as it was, right after. `own`: the home's own
   * building, that stands before it (without a street it is lent alone), and its sky by day. False: neither.
   */
  lend(night: boolean, use: (scene: THREE.Scene, lift: number) => void, own: { house?: THREE.Object3D; sky?: THREE.Object3D; alone?: boolean } = {}): boolean {
    const { house } = own, dome = night || own.alone ? undefined : own.sky, s = own.alone ? null : this.street, now = this.sky, home = this.root.parent;
    if (!(s || house) || !now || !home) return false;
    const sky = night ? NIGHT : now, scene = new THREE.Scene(), was = this.root.visible, out = lt.ltOut.value.slice(), sunOut = lt.ltSunOut.value[3]!, walking = lt.ltHome.value[3]!;
    const sun = new THREE.DirectionalLight(sky.sunColor, sky.sunIntensity), hemi = new THREE.HemisphereLight(sky.hemiSky, sky.hemiGround, sky.hemiIntensity);
    sun.position.set(sky.direction.x, sky.direction.y, sky.direction.z);
    try {
      // By day the very light of the home's own scene; at night that may be another hour's, so only its shaders are kept.
      const { environment, environmentIntensity } = home as THREE.Scene;
      scene.environment = environment ?? null;
      scene.environmentIntensity = night ? 0 : environmentIntensity ?? 1;
      if (environment && !night) hemi.intensity = 0;
      scene.add(sun, hemi);
      if (s) { scene.add(this.root); this.root.visible = true; s.dome.visible = !dome; if (dome) scene.add(dome); }
      if (house) scene.add(house);
      // A night outside looks the same in every photograph, whatever the home's own picture is set for now.
      if (night) { s?.setSky({ ...sky, ...this.weather }); lt.ltOut.value.set(NIGHT_SEEN); }
      lt.ltHome.value[3] = 1; // as you see it standing in a room
      lt.ltSunOut.value[3] = 0; // this scene has a sun of its own
      s?.clearView(false, true); // whatever steps aside in the building view or before the open home stands in a window
      use(scene, night ? 1 : (sky.exposure ?? 1) * DAY_LIFT);
    } finally {
      if (house) home.add(house);
      if (s && dome) home.add(dome);
      if (s) { home.add(this.root); this.root.visible = was; s.dome.visible = false; }
      if (night) this.light();
      s?.clearView(this.clear, true, this.open);
      lt.ltOut.value.set(out); lt.ltHome.value[3] = walking; lt.ltSunOut.value[3] = sunOut;
      sun.dispose(); hemi.dispose();
    }
    return true;
  }

  /** Whether it would be seen now. The first time it would, it is made. */
  show(on: boolean): void {
    this.root.visible = on && !!this.spot;
    this.start();
  }

  /** A few points in each room, a little in from its corners, so a wall shared with a neighbour counts as this side of it. */
  private points(): RoomPoint[] | null {
    const s = this.spot;
    if (!s || !this.rooms?.length) return null;
    return this.rooms.flatMap((r) => {
      const mid: P2 = [r.reduce((a, p) => a + p[0], 0) / r.length, r.reduce((a, p) => a + p[1], 0) / r.length];
      return [mid, ...r.map((p): P2 => [mid[0] + (p[0] - mid[0]) * IN, mid[1] + (p[1] - mid[1]) * IN])].map((p): RoomPoint => {
        const [e, n] = planToEnu(p, s.northDeg, s.origin);
        return [e, n, SEEN_M - s.ground];
      });
    });
  }

  dispose(): void { this.turn++; this.spec = null; this.street?.dispose(); this.street = null; this.keep.dispose(); }

  private put(): void {
    const g = this.street?.group, s = this.spot;
    if (!g || !s) return;
    g.position.set(s.origin[0], s.ground, s.origin[1]);
    g.rotation.y = (-s.northDeg * Math.PI) / 180;
    this.light();
  }

  private light(): void { if (this.street && this.sky) this.street.setSky({ ...this.sky, ...this.weather }); }

  private start(): void {
    if (this.never || this.failed || this.street || this.making || !this.spec || !this.spot || !this.sky || !(this.root.visible || this.wanted)) return;
    this.making = true;
    void this.make(this.spec, this.turn);
  }

  private async make(spec: StreetSpec, turn: number): Promise<void> {
    const current = () => turn === this.turn;
    let made: Street | null = null;
    try {
      await rest();
      const { createStreetSlowly } = await import('./index');
      if (!current()) return;
      made = await createStreetSlowly({ spec, sky: { ...this.sky!, ...this.weather }, quality: this.quality, anisotropy: this.anisotropy, keep: this.keep, wake: () => { if (current() && this.root.visible) this.o.wake(); } }, async () => { await rest(); return current(); });
      if (!made || !current()) { made?.dispose(); return; }
      await this.o.compile(made.group);
      if (!current()) { made.dispose(); return; }
      made.dome.visible = false; // the home's own sky stands behind it
      made.clearView(this.clear, true, this.open);
      this.street = made;
      this.root.add(made.group);
      this.put();
      // The home stands about where the plan begins.
      made.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.frustumCulled) bySector(m, 0, 0); });
      if (!spec.photos.length && this.photos.length) made.setPhotos(this.photos);
      this.o.changed();
      await made.load();
    } catch (e) {
      console.warn('Lumen: the street around the home could not be made', e);
      // It stands already and only a late picture failed: it stays, plainer.
      if (made && this.street === made) return;
      made?.dispose();
      if (current()) this.failed = true;
    } finally {
      if (current()) this.making = false;
    }
  }
}
