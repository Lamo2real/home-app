/**
 * The materials' pictures (docs/BUILDING.md "Materials"): two for each material the house uses, one of its tone and one
 * of its relief, from /assets/facade. They come in after the first view, one by one, each into its own layer of one
 * texture. Until a picture is there, and if it never comes, that material is its plain colour.
 */
import * as THREE from 'three';
import type { HouseKind } from '../../lib/house-spec';

/** Changes when a picture changes: the files are kept for a year. */
const FOLDER = '/assets/facade/v1';
/** Kinds that have pictures; `plain` has none. */
export const PICTURED: readonly HouseKind[] = ['plaster', 'render', 'brick', 'blocks', 'ashlar', 'rustic', 'granite', 'tiles', 'seam', 'felt'];

export const pictureUrl = (kind: HouseKind, what: 'c' | 'd', small: boolean): string => `${FOLDER}/${small ? 's/' : ''}${kind}-${what}.webp`;

/** One picture on its way into its layer of the tones or the reliefs. */
type Picture = { layer: number; to: 'tone' | 'relief'; img: HTMLImageElement };

export class HousePictures {
  readonly tone: THREE.DataArrayTexture;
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

  constructor(kinds: Iterable<HouseKind>, private readonly small: boolean, anisotropy: number) {
    const used = new Set(kinds);
    this.kinds = PICTURED.filter((k) => used.has(k));
    const n = Math.max(1, this.kinds.length), size = small ? 512 : 1024;
    this.ready = Array.from({ length: n }, () => 0);
    const make = (colour: boolean) => {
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
    this.tone = make(true);
    this.relief = make(false);
  }

  /** The kind's layer, or -1 for one without pictures. */
  layer(kind: HouseKind): number { return this.kinds.indexOf(kind); }

  /** Starts fetching. A picture that does not come leaves its material plain. */
  load() {
    this.kinds.forEach((kind, layer) => {
      void Promise.all((['c', 'd'] as const).map(async (what) => {
        const img = new Image();
        img.decoding = 'async';
        img.src = pictureUrl(kind, what, this.small);
        await img.decode();
        return img;
      })).then(([tone, relief]) => {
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
    renderer.copyTextureToTexture(new THREE.Texture(next.img), this[next.to], null, new THREE.Vector3(0, 0, next.layer));
    this.inside.push(next);
    if (this.inside.filter((p) => p.layer === next.layer).length === 2) this.ready[next.layer] = 1;
    if (this.waiting.length) this.onReady?.();
  }

  dispose() {
    this.gone = true;
    this.waiting.length = this.inside.length = 0;
    this.tone.dispose();
    this.relief.dispose();
  }
}
