/**
 * The materials' pictures (docs/BUILDING.md "Materials"): two for each material the house uses, one of its tone and one
 * of its relief, from /assets/facade. They come in after the first view, one by one, each into its own layer of one
 * texture. Until a picture is there, and if it never comes, that material is its plain colour.
 */
import * as THREE from 'three';
import type { HouseKind } from '../../lib/house-spec';
import { roomFor, setLayer, squeezeFile, type Squeezed } from '../pictures/squeeze';

/** Changes when a picture changes: the files are kept for a year. */
const FOLDER = '/assets/facade/v1';
/** Kinds that have pictures; `plain` has none. */
export const PICTURED: readonly HouseKind[] = ['plaster', 'render', 'brick', 'blocks', 'ashlar', 'rustic', 'granite', 'tiles', 'seam', 'felt'];

export const pictureUrl = (kind: HouseKind, what: 'c' | 'd', small: boolean): string => `${FOLDER}/${small ? 's/' : ''}${kind}-${what}.webp`;

const pictured = (kinds: Iterable<HouseKind>): HouseKind[] => { const used = new Set(kinds); return PICTURED.filter((k) => used.has(k)); };

/** At half its size: each point the mean of four. Where that cannot be, the material stays plain. */
function halved(img: HTMLImageElement): HTMLCanvasElement {
  const c = document.createElement('canvas'), g = (c.width = img.naturalWidth / 2, c.height = img.naturalHeight / 2, c.getContext('2d'));
  if (!g) throw new Error('no canvas');
  g.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

/** One picture on its way into its layer of the tones or the reliefs. */
type Picture = { layer: number; to: 'tone' | 'relief'; img: HTMLImageElement | HTMLCanvasElement | Squeezed };

export class HousePictures {
  readonly tone: THREE.DataArrayTexture | THREE.CompressedArrayTexture;
  readonly relief: THREE.DataArrayTexture;
  /** 1 for every layer whose two pictures are in the graphics card. */
  readonly ready: number[];
  readonly kinds: HouseKind[];
  /** Called when a picture has arrived, or is still waiting, and the house should be drawn again. */
  onReady: (() => void) | null = null;
  private readonly waiting: Picture[] = [];
  /** What is in the graphics card, kept to put it in again: a phone that slept may have thrown everything out. */
  private readonly inside: Picture[] = [];
  private frame = -1;
  private gone = false;
  private asked = false;
  /** Kinds whose two pictures are still being fetched. */
  private fetching = 0;
  /** How many houses use them: the next one takes them over from the one before (`share`). */
  private users = 1;

  constructor(kinds: Iterable<HouseKind>, private readonly small: boolean, anisotropy: number) {
    this.kinds = pictured(kinds);
    const n = Math.max(1, this.kinds.length), full = small ? 512 : 1024;
    this.ready = Array.from({ length: n }, () => 0);
    const make = (colour: boolean) => {
      // The bumps are soft: at half the size of the colours they look the same and take a quarter of the memory.
      const size = colour ? full : full / 2;
      const t = new THREE.DataArrayTexture(null, size, size, n);
      t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.magFilter = THREE.LinearFilter;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.generateMipmaps = true;
      t.anisotropy = anisotropy;
      // Only make room: the pictures come later.
      t.source.dataReady = false;
      t.needsUpdate = true;
      return t;
    };
    const tight = roomFor(full, n);
    if (tight) { tight.colorSpace = THREE.SRGBColorSpace; tight.anisotropy = anisotropy; tight.needsUpdate = true; }
    this.tone = tight ?? make(true);
    this.relief = make(false);
  }

  /** Pictures are on their way, or wait for a drawn frame to go into the graphics card: until then the house is paler than it will be. */
  get coming(): boolean { return !this.gone && (this.fetching > 0 || this.waiting.length > 0); }

  /** The kind's layer, or -1 for one without pictures. */
  layer(kind: HouseKind): number { return this.kinds.indexOf(kind); }

  /**
   * For another house of the same materials: the same pictures, or null when it needs others. A house is built anew for
   * every change to its rooms or its place; its pictures need not be fetched and put in again each time.
   */
  share(kinds: Iterable<HouseKind>, small: boolean): HousePictures | null {
    if (this.gone || small !== this.small || pictured(kinds).join() !== this.kinds.join()) return null;
    this.users++;
    return this;
  }

  /** Starts fetching, once. A picture that does not come leaves its material plain. */
  load() {
    if (this.asked) return;
    this.asked = true;
    this.kinds.forEach((kind, layer) => {
      this.fetching++;
      void Promise.all((['c', 'd'] as const).map(async (what) => {
        const url = pictureUrl(kind, what, this.small || what === 'd'), img = new Image();
        if (what === 'c' && 'isCompressedArrayTexture' in this.tone) {
          const tight = await squeezeFile(url, true, { size: this.small ? 512 : 1024 });
          if (!tight) throw new Error(kind);
          return tight;
        }
        img.decoding = 'async';
        img.src = url;
        await img.decode();
        return what === 'd' && this.small ? halved(img) : img;
      })).finally(() => { this.fetching--; }).then(([tone, relief]) => {
        if (this.gone) return;
        this.waiting.push({ layer, to: 'tone', img: tone! }, { layer, to: 'relief', img: relief! });
        this.onReady?.();
      }, () => { /* it stays plain */ });
    });
  }

  /**
   * Puts the next picture that has arrived into the graphics card, one for every frame drawn: all at once they would
   * hold a flight up for a quarter of a second. From a mesh's onBeforeRender: only there is the renderer at hand.
   */
  upload(renderer: THREE.WebGLRenderer) {
    if (typeof renderer.copyTextureToTexture !== 'function' || renderer.info.render.frame === this.frame) return;
    this.frame = renderer.info.render.frame;
    if (this.inside.length && !renderer.properties.has(this.tone)) {
      this.ready.fill(0);
      this.waiting.unshift(...this.inside.splice(0));
    }
    const next = this.waiting.shift();
    if (!next) return;
    // Room for the smaller copies is only made with the texture itself, before the first picture goes in.
    for (const t of [this.tone, this.relief]) renderer.initTexture(t);
    if ('levels' in next.img) setLayer(this.tone as THREE.CompressedArrayTexture, next.layer, next.img);
    else renderer.copyTextureToTexture(new THREE.Texture(next.img), this[next.to], null, new THREE.Vector3(0, 0, next.layer));
    this.inside.push(next);
    if (this.inside.filter((p) => p.layer === next.layer).length === 2) this.ready[next.layer] = 1;
    // Once more after the last one too: what was drawn earlier in this very frame was still without it.
    this.onReady?.();
  }

  /** One house less uses them; with the last one they go. */
  dispose() {
    if (--this.users > 0) return;
    this.gone = true;
    this.waiting.length = this.inside.length = 0;
    this.tone.dispose();
    this.relief.dispose();
  }
}
