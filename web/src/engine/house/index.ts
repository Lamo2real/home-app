/**
 * One house, ready to draw (docs/BUILDING.md "How it is built"): its four pieces as meshes, seven draw calls in all, one more at night, and the home's own front,
 * with two materials that share one set of numbers. `setCut` opens it for the fly-in, `setNight` turns the lamps on
 * indoors and in the street.
 */
import * as THREE from 'three';
import { housePoint, type HousePlace, type HousePoint, type HouseSpec } from '../../lib/house-spec';
import { buildHouse, lowRoof, materialList, onRoofs, PIECES, windowList, type HouseMesh, type Piece, type HouseWay } from './build';
import { drawsPlain } from '../light/no-card';
import { houseMaterials, shopGlows } from './shops';
import { groundMaterial, houseUniforms, LAMPS, nightLightMaterial, nightLights, seeThrough, STACKS, paneMaterial, shadowMaterial, wallMaterial, windowGlow, windowGlowMaterial, type HouseUniforms } from './material';
import { TOPS, frontTops, homeFront, type HomeFront } from './front';
import { clearRooms } from './clear-rooms';
import { HousePictures } from './pictures';
import { sectionGeometry } from './section';
import { bySector } from '../sectors';
import { SunMap } from './sun-map';

/** The pieces' names in the scene. */
export const PIECE_NAMES: Record<Piece, string> = { below: 'below', home: 'home-floor', above: 'above', roof: 'roof' };

/** How high the rooms are taken to be when the layout has no wall that says, metres. */
const ROOM_HIGH = 2.5;

/** The piece that lifts off is drawn after everything it is seen through. */
const VEIL = 20;

/** Where the home's house has its first floor over the ground floor, over the ground, and how high a floor is (material.ts hsFloors). */
function storeys(spec: HouseSpec): [number, number] {
  const f = spec.bodies[spec.home.body]!.floors, up = f.length > 2 ? (f.at(-1)! - f[1]!) / (f.length - 2) : 3;
  return [(f[1] ?? 4) - (spec.ground ?? 0), up > 2 ? up : 3];
}

export class HouseModel {
  readonly root = new THREE.Group();
  readonly uniforms: HouseUniforms;
  readonly pictures: HousePictures;
  readonly heights: HouseMesh['heights'];
  readonly rings: HouseMesh['rings'];
  /** What stands on the roofs: chimneys, the lift house, hatches, each as a box. */
  readonly onTop: HouseMesh['onTop'];
  readonly windows: number;
  readonly triangles: number;
  /** The top of the highest thing on the roof. */
  readonly tallest: number;
  /** The home's floor: its walls and its windows. */
  readonly homeFloor: THREE.Mesh[] = [];
  /** The home's own windows: their middles, and the way they face on the plan. */
  readonly ownWindows: { at: THREE.Vector3; n: HousePoint; wide: number; tall: number }[] = [];
  /** What the lit ones let out at night, and how much of it shows: none once the house opens. */
  private readonly glow: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  private readonly glowOn = { value: 1 };
  private readonly glowLift = { value: 0 };
  /** The spill round the neighbours' lit windows and the lamps over the doors: made the first time the lamps are on. */
  private nights: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  private nightsFrom: Parameters<typeof nightLights> | null = null;
  /** Where the lamp over each door hangs and how strong it is, the nearest to the home first. */
  readonly doors: { at: [number, number, number]; power: number }[] = [];
  /** The ways in at street level, on the plan (x, z): a place just out of the wall, the way out of it, and what is there. Where a walk outside begins (docs/WALK.md "Outside"). */
  readonly entrances: { at: [number, number]; n: [number, number]; kind: 'door' | 'gate' | 'garage' }[];
  private readonly meshes: { piece: Piece; mesh: THREE.Mesh }[] = [];
  private readonly walls: HouseMesh['walls'];
  /** The home's floor, the floors over it and the roof: the fly-in lifts them off as one piece. */
  private readonly upper: THREE.Mesh[] = [];
  /** The same again as depth alone, drawn just before while they fade: only their outside shows, never the walls behind. */
  private readonly veil: THREE.Mesh[] = [];
  private readonly veilMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 });
  /** What the upper piece's shaders read of their own: it is never cut. */
  private readonly upperOwn = { hsCut: { value: 1e6 }, hsShadowCut: { value: 1e6 }, hsLid: { value: 0 }, hsFade: { value: 1 }, hsShadowFade: { value: 1 } };
  /** The open house seen from above (section.ts). */
  readonly section: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | null;

  /** The house's own roof let down round the open home (low-roof.ts); null without a graphics card, or when it is flat. */
  readonly low: THREE.Mesh<THREE.BufferGeometry, THREE.Material> | null = null;
  private readonly lowOwn = { hsLow: { value: 1 }, hsCut: { value: 1e6 }, hsShadowCut: { value: 1e6 }, hsLid: { value: 0 }, hsFade: { value: 1 }, hsShadowFade: { value: 1 } };

  /** The home's own front, standing round its rooms once the house is open (front.ts); its walls, where they face, and what its shaders read. */
  private readonly front: THREE.Mesh[] = [];
  private readonly tops: Pick<HomeFront, 'ways'> = { ways: [] };
  private readonly frontOwn = { hsCut: { value: 1e6 }, hsLid: { value: 0 }, hsFade: { value: 1 }, hsFront: { value: 1 }, hsTops: { value: new Float32Array(TOPS).fill(1) } };

  /** `was`: the house this one takes the place of, not yet disposed of: its pictures are used again when they fit. */
  constructor(spec: HouseSpec, place: HousePlace, o: { anisotropy?: number; small?: boolean; mine?: (x: number, z: number) => boolean; was?: HouseModel; rooms?: HousePoint[][]; wall?: number; ways?: readonly HouseWay[] } = {}) {
    this.root.name = 'house';
    const built = buildHouse(spec, place, o.mine, o.ways), materials = materialList(spec);
    // The front is copied from the house as built, before what lies in the rooms is marked. Without a graphics card there is none.
    const front = o.rooms && o.wall && !drawsPlain() ? homeFront(built.solid.home, built.panes.home, built.walls, o.rooms) : null;
    if (o.rooms) clearRooms(built, o.rooms, o.wall || ROOM_HIGH);
    this.heights = built.heights;
    this.entrances = built.doors.map((d) => ({ at: [d.at[0], d.at[2]], n: [d.n[0], d.n[2]], kind: d.kind }));
    this.rings = built.rings;
    this.onTop = built.onTop;
    this.walls = built.walls;
    this.windows = built.windows;
    this.triangles = built.triangles;
    this.tallest = built.tallest;
    const kinds = materials.map((m) => m.kind), small = !!o.small;
    this.pictures = o.was?.pictures.share(kinds, small) ?? new HousePictures(kinds, small, o.anisotropy ?? 1);
    this.uniforms = houseUniforms(materials, windowList(spec), this.pictures, built.heights.ground, onRoofs(spec), storeys(spec), shopGlows(Object.keys(houseMaterials(spec))));
    this.uniforms.hsTop.value = built.tallest;
    spec.bodies.flatMap((b) => (b.things ?? []).filter((t) => t.kind === 'chimney')).slice(0, STACKS).forEach((t, i) => { const p = housePoint(place, t.at); this.uniforms.hsStacks.value[i]!.set(p[0], p[1], Math.max(t.size[0], t.size[1]) / 2, 1); });
    const walls = wallMaterial(this.uniforms), panes = paneMaterial(this.uniforms), shadow = { walls: shadowMaterial(this.uniforms, 'walls'), panes: shadowMaterial(this.uniforms, 'panes') };
    const own = { ...this.uniforms, ...this.upperOwn }, over = { walls: wallMaterial(own), panes: paneMaterial(own), shadow: { walls: shadowMaterial(own, 'walls'), panes: shadowMaterial(own, 'panes') } };
    const add = (piece: Piece, geometry: THREE.BufferGeometry, material: THREE.Material, name: string) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = name;
      mesh.castShadow = mesh.receiveShadow = true;
      // From the top down: while the fly-in fades it, the cut's lid hides what is under it.
      mesh.renderOrder = -1 - 0.1 * PIECES.indexOf(piece);
      mesh.customDepthMaterial = material === walls ? shadow.walls : material === panes ? shadow.panes : material === over.walls ? over.shadow.walls : over.shadow.panes;
      mesh.onBeforeRender = (renderer, _scene, camera) => {
        if (!drawsPlain()) this.pictures.upload(renderer as THREE.WebGLRenderer);
        if (this.uniforms.hsOut.value) this.lookFrom(camera.matrixWorld.elements[12]!, camera.matrixWorld.elements[14]!);
      };
      this.meshes.push({ piece, mesh });
      if (piece === 'home') this.homeFloor.push(mesh);
      this.root.add(mesh);
      if (piece === 'below') return;
      this.upper.push(mesh);
      const veil = new THREE.Mesh(geometry, this.veilMaterial);
      veil.name = 'veil';
      veil.renderOrder = VEIL;
      veil.visible = false;
      veil.raycast = () => {};
      this.veil.push(veil);
      this.root.add(veil);
    };
    for (const p of PIECES) if (built.solid[p].triangles) add(p, built.solid[p].geometry(), p === 'below' ? walls : over.walls, PIECE_NAMES[p]);
    for (const p of ['below', 'home', 'above'] as const) if (built.panes[p].triangles) add(p, built.panes[p].geometry(), p === 'below' ? panes : over.panes, `${PIECE_NAMES[p]}-windows`);
    if (!drawsPlain()) {
      const at = o.rooms?.flat() ?? [], mid = (k: 0 | 1) => at.reduce((a, p) => a + p[k], 0) / Math.max(1, at.length);
      for (const { mesh } of this.meshes) if (!/windows$/.test(mesh.name)) bySector(mesh, mid(0), mid(1));
    }
    const glass = built.panes.home;
    // The home's own openings: where the Your home mark may point.
    for (let t = 0, last = -1; t < glass.index.length; t += 3) {
      const k = glass.index[t]!;
      if (k === last) continue;
      last = k;
      const at = (i: number) => glass.pos.slice(i * 3, i * 3 + 3) as [number, number, number], [a, b] = [at(k), at(k + 1)];
      if (glass.info[k * 4 + 3]! & 1) this.ownWindows.push({ at: new THREE.Vector3((a[0] + b[0]) / 2, a[1] + glass.win[k * 4 + 3]! / 2, (a[2] + b[2]) / 2), n: [glass.nor[k * 3]!, glass.nor[k * 3 + 2]!], wide: Math.hypot(b[0] - a[0], b[2] - a[2]), tall: glass.win[k * 4 + 3]! });
    }
    if (this.ownWindows.length && !drawsPlain()) {
      this.glow = new THREE.Mesh(windowGlow(this.ownWindows), windowGlowMaterial(this.uniforms, this.glowOn));
      this.glow.name = 'window-glow';
      this.glow.renderOrder = 6;
      this.glow.visible = false;
      this.glow.raycast = () => {};
      this.root.add(this.glow);
    }
    if (!drawsPlain()) {
      const kinds_ = Object.values(spec.windows).map((w) => w.kind), own = this.ownWindows, mid = own.reduce((a, w) => a.add(w.at), new THREE.Vector3()).divideScalar(own.length || 1);
      const near = [...built.doors].sort((a, b) => Math.hypot(a.at[0] - mid.x, a.at[2] - mid.z) - Math.hypot(b.at[0] - mid.x, b.at[2] - mid.z));
      for (const d of near) this.doors.push({ at: d.at, power: d.wide > 1.8 ? 1.3 : 1 });
      const lit: Parameters<typeof nightLights>[0][number][] = [];
      for (const piece of ['below', 'home', 'above'] as const) {
        const g = built.panes[piece];
        for (let t = 0, last = -1; t < g.index.length; t += 3) {
          const k = g.index[t]!;
          if (k === last) continue;
          last = k;
          // The home's own have their glow already; doors, gates, shops and vents none.
          if (g.info[k * 4 + 3]! & 1 || kinds_[g.info[k * 4]!] !== 'window') continue;
          const at = (i: number) => g.pos.slice(i * 3, i * 3 + 3) as [number, number, number], [a, b] = [at(k), at(k + 1)];
          lit.push({ at: new THREE.Vector3((a[0] + b[0]) / 2, a[1] + g.win[k * 4 + 3]! / 2, (a[2] + b[2]) / 2), n: [g.nor[k * 3]!, g.nor[k * 3 + 2]!], wide: g.win[k * 4 + 2]!, tall: g.win[k * 4 + 3]!, rank: g.info[k * 4 + 2]! / 255, up: piece !== 'below' });
        }
      }
      if (lit.length || near.length) this.nightsFrom = [lit, near];
    }
    // Without a graphics card the flat roof of section.ts stays: nothing more is built or drawn.
    const lowered = o.rooms?.length && !drawsPlain() ? lowRoof(spec, place, o.rooms) : null;
    const cut = sectionGeometry(built.rings, o.rooms ?? [], lowered?.wears), corners = (o.rooms ?? []).flat();
    if (corners.length) {
      const [x0, x1, z0, z1] = [Math.min(...corners.map((p) => p[0])), Math.max(...corners.map((p) => p[0])), Math.min(...corners.map((p) => p[1])), Math.max(...corners.map((p) => p[1]))];
      this.uniforms.hsHomeAt.value.set((x0 + x1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, z1 - z0) / 2);
    }
    const line = built.rings[0]?.outline ?? [], sides = line.map((a, i): HousePoint => { const b = line[(i + 1) % line.length]!; return [b[0] - a[0], b[1] - a[1]]; }).sort((a, b) => Math.hypot(...b) - Math.hypot(...a))[0], l = sides && Math.hypot(...sides);
    if (sides && l) this.uniforms.hsHomeWay.value.set(sides[0] / l, sides[1] / l, -sides[1] / l, sides[0] / l);
    // The open house is closed in the tone of its own roof, a little paler: it belongs to the house you flew in to.
    const roof = spec.bodies[spec.home.body]?.roof, tone = spec.materials[roof?.material ?? roof?.slopes?.[0]?.material ?? ''];
    if (tone) this.uniforms.hsFarTone.value.set(tone.colour).lerp(new THREE.Color('#b9b5ad'), 0.3);
    this.section = cut && new THREE.Mesh(cut, groundMaterial(this.uniforms, { vertexColors: true, transparent: false, depthWrite: true }, 'section'));
    if (this.section) {
      this.section.name = 'section';
      this.section.renderOrder = -1.4;
      this.section.castShadow = this.section.receiveShadow = true;
      this.section.visible = false;
      this.root.add(this.section);
    }
    if (lowered) {
      const u = { ...this.uniforms, ...this.lowOwn };
      this.low = new THREE.Mesh(lowered.solid.geometry(), wallMaterial(u));
      this.low.name = 'low-roof';
      this.low.renderOrder = -1.4;
      this.low.castShadow = this.low.receiveShadow = true;
      this.low.customDepthMaterial = shadowMaterial(u, 'walls');
      this.low.visible = false;
      this.low.onBeforeRender = (renderer) => this.pictures.upload(renderer as THREE.WebGLRenderer);
      this.root.add(this.low);
    }
    // Without a graphics card the home keeps its plain walls: nothing more is built or drawn.
    if (!front) return;
    this.tops = front;
    const mine = { ...this.uniforms, ...this.frontOwn }, high = o.wall!;
    for (const [list, material] of [[front.solid, wallMaterial(mine)], [front.panes, paneMaterial(mine)]] as const) {
      const mesh = new THREE.Mesh(list.geometry(), material);
      mesh.name = 'home-front';
      mesh.receiveShadow = true; // its shadow is the home's own walls'
      mesh.visible = mesh.frustumCulled = false;
      mesh.raycast = () => {};
      mesh.onBeforeRender = (renderer, _scene, camera) => {
        this.pictures.upload(renderer as THREE.WebGLRenderer);
        const m = camera.matrixWorld.elements, l = Math.hypot(m[8]!, m[10]!);
        if (l > 1e-3) frontTops(this.tops, m[8]! / l, m[10]! / l, high, this.frontOwn.hsTops.value);
      };
      this.front.push(mesh);
      this.root.add(mesh);
    }
  }

  /** Its materials' pictures are not all on its walls yet: what is drawn now is not how it will look. */
  get coming(): boolean { return this.pictures.coming; }

  /** Fetches the materials' pictures; `changed` is called whenever the house should be drawn again. */
  load(changed: () => void) {
    if (drawsPlain()) return; // flat colours: no pictures to fetch
    this.pictures.onReady = changed;
    this.pictures.load();
  }

  /**
   * Opens the house on the home's floor line: all from there up, whole windows, balconies and roof, is one piece that goes
   * `lift` metres up and shows for `k` (1 it stands, 0 it is away). `y`: the line; what little of the floors below stands over it is pressed onto it.
   */
  setOpen(k: number, lift: number, y: number) {
    const open = k < 1 || lift > 0;
    this.uniforms.hsCut.value = this.uniforms.hsShadowCut.value = open ? y : 1e6;
    this.uniforms.hsLid.value = open ? 1 : 0;
    this.upperOwn.hsFade.value = k;
    this.upperOwn.hsShadowFade.value = Math.min(1, Math.max(0, (k - 0.3) / 0.3));
    if (this.section) this.section.visible = open;
    if (this.low) this.low.visible = open;
    for (const m of this.front) m.visible = open;
    this.glowOn.value = k * k;
    this.glowLift.value = lift;
    if (this.glow) this.glow.position.y = lift;
    this.showGlow();
    for (const m of this.upper) {
      m.visible = k > 0.004;
      m.position.y = lift;
      m.renderOrder = k < 1 ? VEIL + 1 : -1.1;
      this.fades(m.material as THREE.Material, k < 1);
    }
    for (const m of this.veil) { m.visible = k < 1 && k > 0.004; m.position.y = lift; }
  }

  private fades(m: THREE.Material, on: boolean) { if (drawsPlain()) m.transparent = on; else seeThrough(m, on); }

  /** For the view out of the home's windows: leaves out the wall right before its rooms and every wall you are behind, or puts them back. */
  setLookOut(on: boolean) { this.uniforms.hsOut.value = on ? 1 : 0; this.showGlow(); }

  private showGlow() {
    const lit = this.uniforms.hsLit.value > 0.02 && !this.uniforms.hsOut.value;
    if (this.glow) this.glow.visible = lit && this.glowOn.value > 0.004;
    if (lit && !this.nights && this.nightsFrom) {
      this.nights = new THREE.Mesh(nightLights(...this.nightsFrom), nightLightMaterial(this.uniforms, this.glowOn, this.glowLift));
      this.nights.name = 'night-lights';
      this.nights.renderOrder = 6;
      this.nights.raycast = () => {};
      this.root.add(this.nights);
    }
    if (this.nights) this.nights.visible = lit;
  }

  /** Marks the walls that an eye at x, z on the plan is behind. */
  private lookFrom(x: number, z: number) {
    const bits = this.uniforms.hsBehind.value.fill(0);
    this.walls.forEach(([nx, nz, c], i) => { if (nx * x + nz * z < c && i < 255) bits[(i + 1) >> 5]! |= 1 << ((i + 1) & 31); });
  }

  /** How much of it shows, 0..1: below 1 it is see-through, for the last moment of the fly-in. */
  setOpacity(k: number) {
    this.uniforms.hsFade.value = k;
    for (const { mesh, piece } of this.meshes) if (piece === 'below') this.fades(mesh.material as THREE.Material, k < 1);
    this.frontOwn.hsFade.value = this.lowOwn.hsFade.value = k;
    if (this.low) this.fades(this.low.material, k < 1);
    for (const m of this.front) this.fades(m.material as THREE.Material, k < 1);
    if (this.section) { this.fades(this.section.material, k < 1); this.section.material.opacity = k; }
  }

  /** `lit`: 0 by day .. 1 at night (how many lamps are on indoors); `gain`: how bright they look; `street`: the street lamps, 8 with all of them on (light/surfaces.ts). From blue hour (6.4) on the sky over the town counts on the roofs too, or dusk would be darker than night. */
  setNight(lit: number, gain: number, street: number) {
    this.uniforms.hsLit.value = lit;
    this.uniforms.hsGain.value = gain;
    this.showGlow();
    this.uniforms.hsMoon.value = THREE.MathUtils.smoothstep(street, 4, 6.4);
    for (const l of this.uniforms.hsLamps.value) l.w = l.y > -1e3 ? street * lampPower(l.y - this.uniforms.hsGround.value) : 0;
  }

  /** Where the street lamps' heads are (x, y, z in the engine), at most eight: the nearest ones count. */
  setLamps(at: readonly (readonly [number, number, number])[]) {
    this.uniforms.hsLamps.value.forEach((l, i) => { const p = i < LAMPS ? at[i] : undefined; if (p) l.set(p[0], p[1], p[2], l.w); else l.set(0, -1e4, 0, 0); });
  }

  /** The photo from above on the roof's flat top: plan x, z → u, v. Null takes it away. `material`: the roof's own. */
  setPhoto(tex: THREE.Texture | null, material: number, u?: [number, number, number], v?: [number, number, number]) {
    const k = this.uniforms;
    k.hsPhoto.value = tex;
    k.hsPhotoU.value.set(u?.[0] ?? 0, u?.[1] ?? 0, u?.[2] ?? 0, tex ? 1 : 0);
    k.hsPhotoV.value.set(v?.[0] ?? 0, v?.[1] ?? 0, v?.[2] ?? 0, 0);
    if (k.hsMatD.value[material]) k.hsMatD.value[material]!.z = tex ? 1 : 0;
  }

  /** Looking out: the shadows the sun throws on the house's own yard (sun-map.ts). `to`: toward the sun, null when it is down. Made at the first walk by day. */
  sunOn(renderer: THREE.WebGLRenderer, to: THREE.Vector3 | null, small: boolean) {
    if (drawsPlain() || (!to && !this.sunMap)) return;
    (this.sunMap ??= new SunMap(this.uniforms, this.meshes.map((m) => m.mesh), small ? 1024 : 2048)).draw(renderer, to);
  }
  private sunMap: SunMap | null = null;

  /** The materials' and openings' textures and triangles go with the house. */
  dispose() {
    this.pictures.dispose();
    this.sunMap?.dispose();
    const seen = new Set<THREE.Material>();
    for (const { mesh } of this.meshes) {
      mesh.geometry.dispose();
      seen.add(mesh.material as THREE.Material).add(mesh.customDepthMaterial!);
    }
    for (const m of this.front) { m.geometry.dispose(); seen.add(m.material as THREE.Material); }
    if (this.low) { this.low.geometry.dispose(); seen.add(this.low.material).add(this.low.customDepthMaterial!); }
    this.glow?.geometry.dispose();
    this.glow?.material.dispose();
    this.nights?.geometry.dispose();
    this.nights?.material.dispose();
    this.section?.geometry.dispose();
    this.section?.material.dispose();
    this.veilMaterial.dispose();
    for (const m of seen) m.dispose();
    this.root.clear();
  }
}

/** A low lamp in a yard is a weak one: what it lights is as bright as under a street lamp, not blown out. */
export const lampPower = (height: number) => Math.min(1, Math.max(0.1, (height / 7.5) ** 2));

/** Eight lamps along the pavement round the house, 7 m up and 5 m from its walls: what lights it until a real street does. */
export function lampsRound(outline: readonly HousePoint[], ground: number): [number, number, number][] {
  let round = 0;
  const edges = outline.map((a, i) => { const b = outline[(i + 1) % outline.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]); round += l; return { a, b, l }; });
  const step = round / LAMPS, out: [number, number, number][] = [];
  let at = step / 2, done = 0;
  for (const { a, b, l } of edges) {
    for (; at <= done + l && out.length < LAMPS; at += step) {
      const t = l ? (at - done) / l : 0, u: HousePoint = [(b[0] - a[0]) / (l || 1), (b[1] - a[1]) / (l || 1)];
      // The outside is on the left of a→b on the plan (x right, z down).
      out.push([a[0] + (b[0] - a[0]) * t - u[1] * 5, ground + 7, a[1] + (b[1] - a[1]) * t + u[0] * 5]);
    }
    done += l;
  }
  return out;
}
