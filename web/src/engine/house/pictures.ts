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

export class HousePictures {
  readonly tone: THREE.DataArrayTexture;
  readonly relief: THREE.DataArrayTexture;
  /** 1 for every layer whose two pictures are in the graphics card. */
  readonly ready: number[];
  readonly kinds: HouseKind[];
  /** Called when a picture has arrived and the house should be drawn again. */
  onReady: (() => void) | null = null;
  private readonly waiting: { layer: number; tone: HTMLImageElement; relief: HTMLImageElement }[] = [];
  /** What is in the graphics card, kept to put it in again: a phone that slept may have thrown everything out. */
  private readonly inside: typeof this.waiting = [];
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
        this.waiting.push({ layer, tone: tone!, relief: relief! });
        this.onReady?.();
      }, () => { /* it stays plain */ });
    });
  }

  /** Puts what has arrived into the graphics card (from a mesh's onBeforeRender: only there is the renderer at hand). */
  upload(renderer: THREE.WebGLRenderer) {
    if (typeof renderer.copyTextureToTexture !== 'function') return;
    if (this.inside.length && !renderer.properties.has(this.tone)) this.waiting.push(...this.inside.splice(0));
    if (!this.waiting.length) return;
    // Room for the smaller copies is only made with the texture itself: make it while they are still asked for.
    for (const t of [this.tone, this.relief]) renderer.initTexture(t);
    const all = this.waiting.splice(0);
    all.forEach(({ layer, tone, relief }, i) => {
      for (const [img, to] of [[tone, this.tone], [relief, this.relief]] as const) {
        const from = new THREE.Texture(img);
        // The smaller copies are made once, after the last picture.
        to.generateMipmaps = i === all.length - 1;
        renderer.copyTextureToTexture(from, to, null, new THREE.Vector3(0, 0, layer));
        to.generateMipmaps = true;
      }
      this.ready[layer] = 1;
    });
    this.inside.push(...all);
  }

  dispose() {
    this.gone = true;
    this.waiting.length = this.inside.length = 0;
    this.tone.dispose();
    this.relief.dispose();
  }
}
