/**
 * The rooms' pictures (wood, plaster, tiles, cloth, metal) and the queue that brings them in (docs/MATERIALS.md
 * "Loading"). Nothing here is fetched before the first picture of the home is on screen: until then, and for good when
 * a file does not come, every surface shows its plain colour from palette.ts, as it always did.
 *
 * A picture's texture exists from the start with one pixel of its own mean colour, so its material's shader is built
 * once and a picture coming in changes no program.
 */
import * as THREE from 'three';
import { noCard } from '../light/no-card';
import { bare as bareTexture, squeeze, wear } from '../pictures/squeeze';
import { SURFACE_FILES } from './files';
import type { Grain } from './uv';

export type SurfaceId = keyof typeof SURFACE_FILES;
type Slot = 'color' | 'normal' | 'orm';

/** What the engine lends the queue once its first frame is drawn. */
export type RoomHost = {
  /** The small set, for phones (docs/MATERIALS.md "Two sizes"). */
  small: boolean;
  /** How sharp pictures seen at a slant are drawn (1: as quick as can be). */
  anisotropy: number;
  /** Nothing comes in: a machine without a graphics card keeps the plain look (docs/MATERIALS.md "Two sizes"). */
  plain?: boolean;
  /** Whether the scene has surroundings of its own (`scene.environment`): shiny things show those then. */
  lit(): boolean;
  /** Hands one picture to the GPU, outside a frame. */
  upload(t: THREE.Texture): void;
  /** A flight of the tour is on its way: what came in waits for its end, or one of its frames would take many times as long. */
  moving?(): boolean;
  /** Something new to show; `rebuild` when furniture models came in and their pieces must be built again. */
  changed(rebuild: boolean): void;
};

/** What suits this machine: a phone or low quality takes the small set, and without a graphics card nothing comes in at all. */
export function roomsFit(renderer: THREE.WebGLRenderer, low: boolean): Pick<RoomHost, 'small' | 'anisotropy' | 'plain'> {
  const plain = noCard(renderer.getContext?.() as WebGL2RenderingContext | undefined), phone = !!window.matchMedia?.('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
  const small = low || plain || phone;
  return { small, anisotropy: plain ? 1 : Math.min(small ? 4 : 8, renderer.capabilities?.getMaxAnisotropy?.() ?? 1), plain };
}

/** One picture file (large, small) and its texture. */
export type Picture = {
  readonly tex: THREE.Texture;
  readonly files: readonly [string, string];
  /** What shows until the file is here. */
  readonly stand: unknown;
  state: 'blank' | 'coming' | 'here' | 'failed';
  /** Something drawn uses it. */
  wanted: boolean;
  /** Only a frame nobody sees has used it so far (`rehearse`): its coming changes nothing on the screen. */
  unseen: boolean;
  wait: Promise<boolean> | null;
};

const ROOT = `${(import.meta.env?.BASE_URL as string | undefined) ?? '/'}assets/`;

let host: RoomHost | null = null;
/** Lets go of the files on their way: their engine has gone, or the page. */
let gone = new AbortController();

/** A file of the rooms' own. It fails when it is let go of, and then nothing of it may be used. */
export async function ask(path: string): Promise<Response> {
  const res = await fetch(ROOT + path, { signal: gone.signal });
  if (!res.ok) throw new Error(String(res.status));
  return res;
}

// ---------- the queue ----------

/** Answers whether furniture must be built again, or that nothing on the screen has changed. */
type Job = () => Promise<boolean | 'unseen'>;
const jobs: Job[] = [];
/** Files on their way at once. */
const LANES = 4;
/** Something new is shown at most this often while files come in, ms: a few pictures of the home, not one per file. */
const SHOW_EVERY = 350;
let running = 0, rebuild = false, news = false, shown = 0;

/** Whether files are still on their way (the engine says it is still drawing then). */
export const roomsLoading = () => !!host && (running > 0 || jobs.length > 0);

/** Puts a job in the queue; it answers whether furniture must be built again. */
export function queue(job: Job) {
  jobs.push(job);
  pump();
}

function pump() {
  if (!host) return;
  while (running < LANES && jobs.length) {
    const job = jobs.shift()!;
    running++;
    job().catch(() => false as const).then((again) => {
      running--;
      if (again !== 'unseen') { news = true; rebuild ||= again; }
      pump();
      show(!running && !jobs.length);
    });
  }
}

function show(now: boolean) {
  if (!host || !news || (!now && performance.now() - shown < SHOW_EVERY)) return;
  shown = performance.now();
  const again = rebuild;
  news = rebuild = false;
  host.changed(again);
}

/** The next quiet moment: a picture goes to the GPU then, and a model is made ready, never in the middle of a flight of the tour. */
export async function quiet(): Promise<void> {
  do {
    await new Promise<void>((done) => {
      if (typeof requestIdleCallback === 'function') requestIdleCallback(() => done(), { timeout: 250 });
      else setTimeout(done, 8);
    });
  } while (host?.moving?.() && await new Promise<boolean>((go) => { setTimeout(() => go(true), 60); }));
}

/** Others that bring things in through the queue (furniture/models.ts): told when an engine comes and when it goes. */
type Follower = { start(): void; stop(): void };
const followers: Follower[] = [];
export const follow = (f: Follower) => { followers.push(f); };

/** Starts bringing in what the drawn home uses, and shiny things get their sky. Called once its first frame is on screen. */
export function startRooms(h: RoomHost) {
  if (h.plain) return;
  roomSkyOn(h);
  host = h;
  gone = new AbortController();
  addEventListener('beforeunload', leave);
  addEventListener('pageshow', back);
  for (const p of pictures.values()) if (p.wanted) void want(p);
  for (const f of followers) f.start();
  pump();
}

/**
 * The engine is gone, and what it held on the GPU with it. Everything goes back to its plain colour, so the next
 * engine's first frame is as quick as this one's was; the files then come out of the browser's own store.
 */
export function stopRooms(h: RoomHost) {
  if (host !== h) return;
  host = null;
  jobs.length = 0;
  gone.abort();
  removeEventListener('beforeunload', leave);
  removeEventListener('pageshow', back);
  for (const p of pictures.values()) blank(p);
  for (const f of followers) f.stop();
}

/**
 * You leave the page while files are on their way: they are let go of, or Safari would write down an error for each. When
 * the page is still there a moment later (the link was a download), or comes back, they are asked for again.
 */
function leave() {
  if (!roomsLoading()) return;
  gone.abort();
  setTimeout(back, 3000);
}
function back() {
  const h = host;
  if (h && gone.signal.aborted) { stopRooms(h); startRooms(h); }
}

// ---------- pictures ----------

const pictures = new Map<string, Picture>();

/** One pixel (or a small made pattern) that stands in for a picture. */
function still(px: Uint8ClampedArray, n: number): unknown {
  return typeof ImageData === 'function' ? new ImageData(px as Uint8ClampedArray<ArrayBuffer>, n, n) : { data: px, width: n, height: n };
}
const dot = (r: number, g: number, b: number) => still(new Uint8ClampedArray([r, g, b, 255]), 1);

function blank(p: Picture) {
  p.tex.dispose();
  bareTexture(p.tex);
  p.tex.image = p.stand;
  p.tex.needsUpdate = true;
  p.state = 'blank';
  p.wait = null;
}

/** The texture for a picture file; the same files always give the same texture. `stand`: what shows until it is here. */
export function picture(files: readonly [string, string], colour: boolean, stand: unknown = dot(128, 128, 255)): Picture {
  let p = pictures.get(files[0]);
  if (p) return p;
  const tex = new THREE.Texture();
  // The files' first row is v = 0 for the furniture (as glTF has it) and does not matter for the surfaces: nothing is
  // flipped, and the reliefs' up and down is turned in `normalScale` instead (`RELIEF`).
  tex.flipY = false;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  p = { tex, files, stand, state: 'blank', wanted: false, unseen: false, wait: null };
  pictures.set(files[0], p);
  blank(p);
  return p;
}

/** Asks for a picture; answers whether it is here. Asking again costs nothing. */
export function want(p: Picture): Promise<boolean> {
  p.wanted = true;
  p.wait ??= new Promise((done) => queue(async () => {
    try { await bring(p); } catch { p.state = 'failed'; }
    done(p.state === 'here');
    return p.unseen ? 'unseen' : false;
  }));
  return p.wait;
}

async function bring(p: Picture) {
  p.state = 'coming';
  const small = !!host?.small, { signal } = gone;
  const file = await (await ask(p.files[small ? 1 : 0])).blob(), tight = await squeeze(file, p.tex.colorSpace === THREE.SRGBColorSpace);
  const image = tight ? null : await decode(file);
  await quiet();
  signal.throwIfAborted();
  p.tex.dispose(); // its one pixel: a texture's size cannot change on the GPU
  if (tight) wear(p.tex, tight); else p.tex.image = image;
  p.tex.anisotropy = host?.anisotropy ?? 1;
  p.tex.needsUpdate = true;
  p.state = 'here';
  host?.upload(p.tex);
  // A phone keeps one copy, the GPU's.
  if (small && host && image && 'close' in image) image.close();
}

async function decode(blob: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); } catch { /* an older browser: below */ }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally { URL.revokeObjectURL(url); }
}

// ---------- plain things, drawn together ----------

/** How rough and how metal each plain thing is, one dot each: a thing's place on this picture says which it is. */
const KINDS = 32, kinds: string[] = [], kindDots = new Uint8Array(KINDS * 4).fill(255);
let kindMap: THREE.DataTexture | null = null;
/** The place of a roughness and a metalness on that picture. A 33rd kind takes the last one's. */
export function kindAt(rough: number, metal: number): number {
  const key = `${rough.toFixed(3)} ${metal.toFixed(3)}`;
  let i = kinds.indexOf(key);
  if (i < 0 && kinds.length < KINDS) {
    i = kinds.push(key) - 1;
    kindDots.set([255, Math.round(rough * 255), Math.round(metal * 255), 255], i * 4);
    if (kindMap) kindMap.needsUpdate = true;
  }
  return ((i < 0 ? KINDS - 1 : i) + 0.5) / KINDS;
}

export type Plain = { colour: string; at: number; shiny: boolean };
const plains = new WeakMap<THREE.Material, Plain>();
/**
 * Says that a material without a picture may be drawn together with the others of its kind: `Kit` then makes one mesh of
 * a piece's paint, handles, taps and glaze, with their colours on its corners (docs/MATERIALS.md "Made by code").
 */
export function plain<T extends THREE.MeshStandardMaterial>(m: T, colour: string, rough: number, metal = 0, shiny = false): T {
  plains.set(m, { colour, at: kindAt(rough, metal), shiny });
  return m;
}
export const plainOf = (m: THREE.Material) => plains.get(m);
/** A material for such a mesh. Drawn without `Kit` it is white paint: the first dot. */
export function together(): THREE.MeshStandardMaterial {
  kindAt(0.42, 0);
  const m = whole(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.42, metalness: 0 }));
  if (!kindMap) { kindMap = new THREE.DataTexture(kindDots, KINDS, 1); kindMap.needsUpdate = true; }
  m.aoMap = m.roughnessMap = m.metalnessMap = kindMap;
  m.roughness = m.metalness = 1;
  return m;
}

// ---------- surfaces on materials ----------

const neutral = (r: number, g: number, b: number, colour: boolean) => {
  const t = new THREE.Texture(dot(r, g, b) as HTMLImageElement);
  t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
};
const WHITE = neutral(255, 255, 255, true), FLAT = neutral(128, 128, 255, false), EVEN = neutral(255, 255, 255, false);

/**
 * Gives a material what it has no picture for as one dot that changes nothing. Nearly everything solid in the home then
 * runs on one shader, and a machine that sees the home for the first time has few to build (docs/MATERIALS.md "One
 * shader"). What is made of it needs colours on its corners: `mesh` and `Kit` see to that.
 */
export function whole<T extends THREE.MeshStandardMaterial>(m: T): T {
  m.vertexColors = true;
  if (!without.has(m)) without.set(m, { map: m.map, color: m.color.clone(), roughness: m.roughness, metalness: m.metalness });
  if (bare) { undress(m); return m; }
  made?.add(m);
  m.map ??= WHITE;
  if (!m.normalMap) { m.normalMap = FLAT; m.normalScale.set(0, 0); }
  m.aoMap ??= EVEN; m.roughnessMap ??= EVEN; m.metalnessMap ??= EVEN;
  return m;
}

/** What a material is without any picture: its colour, its gloss and, for tiles, their made pattern. */
const without = new WeakMap<THREE.MeshStandardMaterial, Pick<THREE.MeshStandardMaterial, 'map' | 'color' | 'roughness' | 'metalness'>>();
/** The materials made before the engine knew its machine; null once it does. */
let made: Set<THREE.MeshStandardMaterial> | null = new Set();
let bare = false;

/**
 * The engine tells its machine, before it draws anything. Where the processor does the drawing (`plain`) looking a picture
 * up is dear, even one dot, so there the materials have none: they all change alike, and still share a shader.
 */
export function dressFor({ plain }: Pick<RoomHost, 'plain'>) {
  bare ||= !!plain;
  if (bare) for (const m of made ?? []) undress(m);
  made = null;
}
function undress(m: THREE.MeshStandardMaterial) {
  const p = without.get(m)!;
  m.color.copy(p.color);
  m.map = p.map; m.roughness = p.roughness; m.metalness = p.metalness;
  m.normalMap = m.aoMap = m.roughnessMap = m.metalnessMap = null;
  m.needsUpdate = true;
}

/** Which way up the reliefs are: their pictures are not flipped, so up and down are. */
export const RELIEF = (strength = 1) => new THREE.Vector2(strength, -strength);

export type Skin = {
  /** The colour wanted; without one the picture's own colours show. */
  tint?: string;
  /** Lighter or darker than the picture (1 as it is). */
  gain?: number;
  /** How strong the relief is. */
  relief?: number;
  /** Metres one repeat covers, when not the picture's own size. */
  metres?: number;
  /** The colour a tile floor's stand-in pattern has. */
  stand?: unknown;
};

const GRAIN: Partial<Record<SurfaceId, Grain>> = { oak_veneer: 'v', walnut_veneer: 'v' };
const worn = new WeakMap<THREE.Material, Picture[]>();

/** Puts a surface's pictures on a material. They are fetched when something made of it is first drawn (`use`). */
export function skin(m: THREE.MeshStandardMaterial, id: SurfaceId, how: Skin = {}): THREE.MeshStandardMaterial {
  const s = SURFACE_FILES[id] as { size: number; mean: string; tint?: number; large: Partial<Record<Slot, string>>; small: Partial<Record<Slot, string>> };
  const pics: Picture[] = [], { roughness, metalness } = m;
  const of = (slot: Slot, stand: unknown) => {
    const large = s.large[slot], small = s.small[slot];
    if (!large || !small) return null;
    const p = picture([`room/${large}`, `room/${small}`], slot === 'color', stand);
    pics.push(p);
    return p.tex;
  };
  const mean = new THREE.Color(s.mean);
  // A grey picture is there to be coloured: it holds light and dark round a middle grey (`tint`).
  const grey = s.tint ? Math.round(255 * new THREE.Color(s.tint, s.tint, s.tint).convertLinearToSRGB().r) : 0;
  const bytes = new THREE.Color(s.mean).convertLinearToSRGB();
  m.map = of('color', how.stand ?? (s.tint ? dot(grey, grey, grey) : dot(bytes.r * 255, bytes.g * 255, bytes.b * 255)));
  m.normalMap = of('normal', dot(128, 128, 255));
  if (m.normalMap) m.normalScale.copy(RELIEF(how.relief));
  const orm = of('orm', dot(255, Math.round(m.roughness * 255), Math.round(m.metalness * 255)));
  if (orm) {
    m.aoMap = orm; m.roughnessMap = orm; m.roughness = 1;
    if (m.metalness > 0) { m.metalnessMap = orm; m.metalness = 1; }
  }
  if (m.map) {
    if (how.tint && s.tint) m.color.set(how.tint).multiplyScalar(1 / s.tint);
    else if (how.tint) { const t = new THREE.Color(how.tint); m.color.setRGB(t.r / mean.r, t.g / mean.g, t.b / mean.b); }
    else m.color.setScalar(1);
    m.color.multiplyScalar(how.gain ?? 1);
  } else if (how.tint) m.color.set(how.tint);
  m.userData.metres = how.metres ?? s.size;
  if (GRAIN[id]) m.userData.grain = GRAIN[id];
  worn.set(m, pics);
  // Without pictures: the colour that shows until they are here. A tile floor keeps its made pattern, a relief its own colour.
  const shown = how.stand || !m.map ? m.color.clone() : (how.tint ? new THREE.Color(how.tint) : mean).multiplyScalar(how.gain ?? 1);
  without.set(m, { map: how.stand ? m.map : null, color: shown, roughness, metalness });
  return whole(m);
}

let rehearsing = false;
/**
 * Builds or draws what is not on the screen: a walk being made ready, a photograph for a card. What it is first to use
 * is fetched, but the home at rest is not drawn again for it.
 */
export function rehearse<T>(go: () => T): T {
  const was = rehearsing;
  rehearsing = true;
  try { return go(); } finally { rehearsing = was; }
}

/** Something made of this material is drawn: its pictures are wanted. */
export function use(m: THREE.Material) {
  const pics = worn.get(m);
  if (pics) for (const p of pics) {
    if (!rehearsing) p.unseen = false;
    else if (!p.wanted) p.unseen = true;
    if (!p.wait) void want(p);
  }
}

/** A made tile pattern (light squares, thin darker joints) that stands in for a tile picture. */
export function tilesStand(colour: string, across: number): unknown {
  const N = 128, px = new Uint8ClampedArray(N * N * 4), cell = N / across, c = new THREE.Color(colour).convertLinearToSRGB();
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const line = x % cell < 1.5 || y % cell < 1.5;
    const k = line ? 0.72 : (Math.floor(x / cell) + Math.floor(y / cell)) % 2 ? 0.965 : 1;
    px.set([c.r * 255 * k, c.g * 255 * k, c.b * 255 * k, 255], (y * N + x) * 4);
  }
  return still(px, N);
}

// ---------- the sky in shiny things ----------

/**
 * A soft made-up room to reflect (docs/MATERIALS.md "The sky in shiny things"): light from above and from two broad
 * windows, darker below. Without it steel, chrome and glaze are black where no lamp stands in them. Made of numbers.
 * It is gentle, and gives way to the scene's own surroundings once there are any (`RoomHost.lit`).
 */
export const ROOM_SKY = { day: 0.3, night: 0.15 };
const shiny = new Map<THREE.MeshStandardMaterial, number>();
let sky: THREE.DataTexture | null = null;
let level = ROOM_SKY.night, on = false, off = false;

function makeSky(): THREE.DataTexture {
  const W = 128, H = 64, data = new Uint16Array(W * H * 4), half = THREE.DataUtils.toHalfFloat;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const up = (j + 0.5) / H * 2 - 1, a = ((i + 0.5) / W) * Math.PI * 2; // the first row is straight down
    const smooth = (e0: number, e1: number, x: number) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
    const base = 0.34 + 0.76 * smooth(-0.5, 0.9, up);
    const pane = (at: number, wide: number) => smooth(wide + 0.25, wide - 0.1, Math.abs(Math.atan2(Math.sin(a - at), Math.cos(a - at)))) * smooth(-0.15, 0.02, up) * smooth(0.72, 0.5, up);
    const win = 3.4 * (pane(0.9, 0.5) + 0.8 * pane(3.7, 0.6));
    const k = (j * W + i) * 4;
    data[k] = half(base * 1.02 + win * 0.98); data[k + 1] = half(base + win); data[k + 2] = half(base * 0.95 + win * 1.04); data[k + 3] = half(1);
  }
  // Half-size numbers: a phone cannot smooth pictures of 32-bit ones.
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.colorSpace = THREE.LinearSRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Lets a material reflect the made room, `weight` times as strong as most. */
export function shine<T extends THREE.MeshStandardMaterial>(m: T, weight = 1): T {
  shiny.set(m, weight);
  if (on && !off) wearSky(m, weight);
  return m;
}
function wearSky(m: THREE.MeshStandardMaterial, weight: number) {
  m.envMap = sky ??= makeSky();
  m.envMapIntensity = level * weight;
  m.needsUpdate = true;
}

/** Turned on after the first frame: its one-time work must not hold that up. */
export function roomSkyOn(h: RoomHost) {
  if (h.plain || off) return;
  if (h.lit()) return sceneSky();
  if (on) return;
  on = true;
  for (const [m, w] of shiny) wearSky(m, w);
}

/** How dark it is outside: 0 by day, 1 at night. */
export function setRoomSky(dark: number) {
  level = ROOM_SKY.day + (ROOM_SKY.night - ROOM_SKY.day) * Math.min(1, Math.max(0, dark));
  if (on && !off) for (const [m, w] of shiny) m.envMapIntensity = level * w;
}

/** These materials take the scene's surroundings, as every other does. */
function sceneSky() {
  off = true;
  for (const m of shiny.keys()) if (m.envMap) { m.envMap = null; m.envMapIntensity = 1; m.needsUpdate = true; }
}

/** Tests only: as a fresh page has it. */
export function resetRoomsForTests() {
  host = null; jobs.length = 0; running = 0; rebuild = news = false; shown = 0; on = off = false; level = ROOM_SKY.night;
  for (const m of shiny.keys()) { m.envMap = null; m.envMapIntensity = 1; }
  for (const p of pictures.values()) { blank(p); p.wanted = false; }
  for (const f of followers) f.stop();
}

/** Tests and the pictures in docs/MATERIALS.md: what came and what did not. */
export const roomPictures = () => [...pictures.values()].map((p) => ({ file: p.files[0], state: p.state }));
