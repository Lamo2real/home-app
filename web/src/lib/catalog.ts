/** The light types and furniture catalogue (docs/LIGHT-TYPES.md "The types", docs/LAYOUT-EDITOR.md). */
import type { Fixture, FixtureKind, Furniture, LayoutRoom, RoomArchetype, Shade, ShadeStyle } from '../../../shared/contract';

/** Groups the catalogue is shown in. */
export type FurnitureCategory = 'living' | 'dining' | 'kitchen' | 'bedroom' | 'office' | 'bathroom' | 'storage' | 'decor';

export type CatalogItem = {
  /** Furniture `kind` the engine builds (web/src/engine/build.ts, FURNITURE). */
  kind: string;
  label: string;
  category: FurnitureCategory;
  /** Default size in metres: width (x), height (y), depth (z) before rotation. */
  size: [number, number, number];
  /** Default height of the underside above the floor, in metres (0 when it stands on the floor). */
  elevation?: number;
};

export const FURNITURE_CATEGORIES: { id: FurnitureCategory; label: string }[] = [
  { id: 'living', label: 'Living' },
  { id: 'dining', label: 'Dining' },
  { id: 'kitchen', label: 'Kitchen' },
  { id: 'bedroom', label: 'Bedroom' },
  { id: 'office', label: 'Office' },
  { id: 'bathroom', label: 'Bathroom' },
  { id: 'storage', label: 'Storage' },
  { id: 'decor', label: 'Decor' },
];

/** Every furniture kind the engine draws, with the size it is placed at. */
export const FURNITURE_CATALOG: CatalogItem[] = [
  { kind: 'sofa', label: 'Sofa', category: 'living', size: [2.3, 0.8, 0.95] },
  { kind: 'armchair', label: 'Armchair', category: 'living', size: [0.85, 0.8, 0.85] },
  { kind: 'coffee_table', label: 'Coffee table', category: 'living', size: [1.1, 0.38, 0.6] },
  { kind: 'tv_console', label: 'TV console', category: 'living', size: [2.0, 0.45, 0.42] },
  { kind: 'tv', label: 'TV', category: 'living', size: [1.4, 0.8, 0.05], elevation: 1.25 },
  { kind: 'bookshelf', label: 'Bookshelf', category: 'living', size: [1.6, 1.9, 0.35] },
  { kind: 'dining_table', label: 'Dining table', category: 'dining', size: [1.7, 0.75, 0.9] },
  { kind: 'chair', label: 'Chair', category: 'dining', size: [0.55, 0.9, 0.55] },
  { kind: 'bench', label: 'Bench', category: 'dining', size: [1.2, 0.45, 0.38] },
  { kind: 'counter', label: 'Counter', category: 'kitchen', size: [2.0, 0.9, 0.62] },
  { kind: 'island', label: 'Kitchen island', category: 'kitchen', size: [1.3, 0.92, 0.75] },
  { kind: 'fridge', label: 'Fridge', category: 'kitchen', size: [0.65, 1.95, 0.66] },
  { kind: 'bed', label: 'Bed', category: 'bedroom', size: [1.8, 0.55, 2.1] },
  { kind: 'nightstand', label: 'Nightstand', category: 'bedroom', size: [0.45, 0.5, 0.4] },
  { kind: 'wardrobe', label: 'Wardrobe', category: 'bedroom', size: [1.4, 2.1, 0.6] },
  { kind: 'desk', label: 'Desk', category: 'office', size: [1.5, 0.75, 0.7] },
  { kind: 'bathtub', label: 'Bathtub', category: 'bathroom', size: [1.7, 0.55, 0.75] },
  { kind: 'sink', label: 'Sink', category: 'bathroom', size: [0.6, 0.85, 0.45] },
  { kind: 'toilet', label: 'Toilet', category: 'bathroom', size: [0.4, 0.42, 0.65] },
  // A wall mirror, or a full-length one on a wall or a wardrobe door.
  { kind: 'mirror', label: 'Mirror', category: 'bathroom', size: [0.6, 0.8, 0.03], elevation: 1.1 },
  // Shower tray with its glass screen or doors.
  { kind: 'shower', label: 'Shower', category: 'bathroom', size: [0.9, 2.0, 0.9] },
  // Low or half-height storage: hall cabinet, sideboard, vanity unit.
  { kind: 'cabinet', label: 'Cabinet', category: 'storage', size: [1.0, 1.0, 0.4] },
  // Wall shelf, key shelf, or a stone top on a low cabinet.
  { kind: 'shelf', label: 'Shelf', category: 'storage', size: [0.8, 0.04, 0.3], elevation: 1.0 },
  { kind: 'washing_machine', label: 'Washing machine', category: 'bathroom', size: [0.6, 0.85, 0.6] },
  { kind: 'rug', label: 'Rug', category: 'decor', size: [2.0, 0.01, 1.4] },
  { kind: 'plant', label: 'Plant', category: 'decor', size: [0.45, 1.0, 0.45] },
];

const BY_KIND = new Map(FURNITURE_CATALOG.map((c) => [c.kind, c]));

/** Size used for a kind the catalogue does not know (the engine draws it as a plain block). */
export const UNKNOWN_FURNITURE_SIZE: [number, number, number] = [0.6, 0.6, 0.6];

export function catalogItem(kind: string): CatalogItem | undefined {
  return BY_KIND.get(kind);
}

/** A piece's size in metres: its own, else its kind's, else the plain block's. */
export const furnitureSize = (f: Pick<Furniture, 'kind' | 'size'>): [number, number, number] =>
  f.size ?? catalogItem(f.kind)?.size ?? UNKNOWN_FURNITURE_SIZE;

/**
 * Kinds with a flat top things stand on: a table lamp stands on one (docs/LAYOUT-EDITOR.md "On the table"), and a TV
 * in front of a window has its foot on one. The top is the piece's underside plus its height (web/test/furniture-parts.test.ts
 * holds that against the drawing).
 */
export const TOPS: ReadonlySet<string> = new Set(['coffee_table', 'tv_console', 'nightstand', 'dining_table', 'desk', 'cabinet', 'counter', 'island', 'shelf', 'bookshelf']);

/** A box of a piece of furniture, in its own frame: its middle, half its width and depth, and from how high up to how high over the piece's position, m. */
export type FurniturePart = { x: number; z: number; hw: number; hd: number; y0: number; y1: number };

/**
 * A piece of furniture as it is drawn (engine/build.ts), in boxes: its own size, and what stands out of it (the chairs of a
 * dining table, the cupboard over a counter, a bed's headboard, a desk's screen). A TV hangs round its middle; everything
 * else stands on its position. What you walk into (lib/walk.ts) and what the camera behind you keeps clear of
 * (lib/third-person.ts) is what you see; web/test/furniture-parts.test.ts holds this against the drawing. A table keeps
 * the room for its chairs free also when chairs of the plan stand there and it draws none of its own (`hasChairs`).
 */
export function furnitureParts(f: Pick<Furniture, 'kind' | 'size'>): FurniturePart[] {
  const [w, h, d] = furnitureSize(f).map(Math.abs) as [number, number, number];
  const own: FurniturePart = { x: 0, z: 0, hw: w / 2, hd: d / 2, y0: 0, y1: h };
  switch (f.kind) {
    case 'tv': return [{ ...own, y0: -h / 2, y1: h / 2 }];
    case 'dining_table': {
      const chairs = Math.max(2, Math.round(w / 0.6)), hw = w / 2 - w / chairs / 2 + 0.22;
      return [own, ...[-1, 1].map((s) => ({ x: 0, z: s * (d / 2 + 0.22), hw, hd: 0.23, y0: 0, y1: 0.82 }))];
    }
    case 'counter': return [own, { ...own, z: -d / 2 + 0.17, hd: 0.17, y0: 1.5, y1: 2.2 }];
    case 'bed': return [own, { ...own, z: d / 2 + 0.02, hw: w / 2 + 0.04, hd: 0.04, y1: 1.02 }];
    case 'desk': return [own, { x: -0.15, z: d / 2 - 0.15, hw: 0.31, hd: 0.01, y0: h + 0.12, y1: h + 0.48 }];
    case 'toilet': return [own, { ...own, z: -d / 2 + 0.08, hd: 0.08, y0: h - 0.05, y1: h + 0.25 }];
    case 'plant': return [{ ...own, y1: 0.94 * h + 0.39 * w }];
    default: return [own];
  }
}

/** How far from a table's edge a chair of the plan still belongs to it, m. */
const AT_TABLE = 0.75;

/** Whether chairs of the plan stand at this table: it then draws none of its own (no chair stands in another). */
export function hasChairs(table: Partial<Furniture> & Pick<Furniture, 'kind' | 'size'>, others: readonly Furniture[]): boolean {
  if (!table.position) return false;
  const [w, , d] = furnitureSize(table), t = ((table.rotation ?? 0) * Math.PI) / 180, [tx, , tz] = table.position;
  return others.some((c) => {
    if ((c.kind !== 'chair' && c.kind !== 'bench') || !c.position) return false;
    const dx = c.position[0] - tx, dz = c.position[2] - tz;
    return Math.abs(dx * Math.cos(t) - dz * Math.sin(t)) < w / 2 + AT_TABLE && Math.abs(dx * Math.sin(t) + dz * Math.cos(t)) < d / 2 + AT_TABLE;
  });
}

/** Label for any furniture kind, including ones outside the catalogue. */
export function furnitureLabel(kind: string): string {
  const known = BY_KIND.get(kind);
  if (known) return known.label;
  const words = kind.replace(/[_-]+/g, ' ').trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : 'Furniture';
}

// ---------- light types (docs/LIGHT-TYPES.md, CONTRACT v1.5) ----------

/** Groups the Lamp tool's picker shows. */
export type LampGroup = 'ceiling' | 'wall' | 'standing' | 'accent';

export const LAMP_GROUPS: { id: LampGroup; label: string }[] = [
  { id: 'ceiling', label: 'Ceiling' },
  { id: 'wall', label: 'Wall' },
  { id: 'standing', label: 'Standing' },
  { id: 'accent', label: 'Accent' },
];

/** The optional v1.5 fields of a Fixture. */
export type FixtureField = 'rotation' | 'tilt' | 'length' | 'arms' | 'heads' | 'shade';
export const FIXTURE_FIELDS: readonly FixtureField[] = ['rotation', 'tilt', 'length', 'arms', 'heads', 'shade'];

/** Default values of the numeric fields (only the ones a kind uses are set). */
export type FixtureDefaults = { rotation?: number; tilt?: number; length?: number; arms?: number; heads?: number };

export type LampKind = {
  kind: FixtureKind;
  label: string;
  group: LampGroup;
  /** Default height of the fixture's position above the floor, in metres. */
  height: number;
  /** Which optional fields this kind uses (the API refuses the others). */
  fields: readonly FixtureField[];
  /** Defaults of the numeric fields it uses. */
  defaults: FixtureDefaults;
  /** Built-in shade for a kind that carries one (`fields` has 'shade'); null for the others. */
  shade: Shade | null;
};

/** Ranges every edit and the API keep to (inclusive). Lengths in metres, angles in degrees. */
export const FIXTURE_RANGES = {
  rotation: [-360, 360],
  tilt: [0, 90],
  length: { track: [0.3, 8], strip: [0.1, 20] },
  arms: [3, 16],
  heads: [1, 8],
  shadeDiameter: [0.05, 1.5],
  shadeHeight: [0.03, 1.0],
} as const satisfies {
  rotation: readonly [number, number]; tilt: readonly [number, number];
  length: Record<'track' | 'strip', readonly [number, number]>;
  arms: readonly [number, number]; heads: readonly [number, number];
  shadeDiameter: readonly [number, number]; shadeHeight: readonly [number, number];
};

/** How far a chandelier's arms reach from its stem, metres: wider with more arms. The 3D model and the Plan both use it. */
export function chandelierRadius(arms: number): number {
  return Math.min(0.5, 0.2 + 0.025 * arms);
}

/** Kinds that take a `length`, with its range. */
export function lengthRange(kind: FixtureKind): readonly [number, number] | null {
  return kind === 'track' || kind === 'strip' ? FIXTURE_RANGES.length[kind] : null;
}

export const SHADE_STYLES: { id: ShadeStyle; label: string }[] = [
  { id: 'drum', label: 'Drum' },
  { id: 'cone', label: 'Cone' },
  { id: 'empire', label: 'Empire' },
  { id: 'dome', label: 'Dome' },
  { id: 'globe', label: 'Globe' },
  { id: 'bell', label: 'Bell' },
  { id: 'cylinder', label: 'Cylinder' },
];

/** Warm linen, the colour every built-in shade starts with. */
export const SHADE_COLOR = '#efe6d6';

/**
 * Every light type, in the order and groups the Lamp tool shows them, with the height a newly
 * placed lamp gets (the Plan and lib/placement.ts both use it).
 */
export const LAMP_KINDS: LampKind[] = [
  { kind: 'ceiling', label: 'Ceiling light', group: 'ceiling', height: 2.45, fields: [], defaults: {}, shade: null },
  {
    kind: 'pendant', label: 'Pendant light', group: 'ceiling', height: 1.7, fields: ['shade'], defaults: {},
    shade: { style: 'dome', color: SHADE_COLOR, diameter: 0.35, height: 0.22 },
  },
  {
    kind: 'chandelier', label: 'Chandelier', group: 'ceiling', height: 1.9, fields: ['arms', 'shade'], defaults: { arms: 6 },
    shade: { style: 'empire', color: SHADE_COLOR, diameter: 0.12, height: 0.1 },
  },
  { kind: 'recessed', label: 'Recessed spotlight / downlight', group: 'ceiling', height: 2.5, fields: [], defaults: {}, shade: null },
  {
    kind: 'spot', label: 'Spotlight', group: 'ceiling', height: 2.45, fields: ['rotation', 'tilt'],
    defaults: { rotation: 0, tilt: 90 }, shade: null,
  },
  {
    kind: 'track', label: 'Track lighting', group: 'ceiling', height: 2.45, fields: ['rotation', 'tilt', 'length', 'heads'],
    defaults: { rotation: 0, tilt: 90, length: 1.5, heads: 3 }, shade: null,
  },
  {
    kind: 'wall', label: 'Wall light', group: 'wall', height: 1.8, fields: ['rotation', 'shade'], defaults: { rotation: 0 },
    shade: { style: 'cylinder', color: SHADE_COLOR, diameter: 0.14, height: 0.18 },
  },
  {
    kind: 'floor_lamp', label: 'Floor lamp', group: 'standing', height: 0, fields: ['shade'], defaults: {},
    shade: { style: 'drum', color: SHADE_COLOR, diameter: 0.45, height: 0.3 },
  },
  {
    kind: 'table_lamp', label: 'Table lamp', group: 'standing', height: 0.75, fields: ['shade'], defaults: {},
    shade: { style: 'empire', color: SHADE_COLOR, diameter: 0.3, height: 0.22 },
  },
  {
    kind: 'strip', label: 'LED strip', group: 'accent', height: 0.9, fields: ['rotation', 'length'],
    defaults: { rotation: 0, length: 1.0 }, shade: null,
  },
  { kind: 'bulb', label: 'Bulb', group: 'accent', height: 2.2, fields: [], defaults: {}, shade: null },
];

const LAMP_BY_KIND = new Map(LAMP_KINDS.map((l) => [l.kind, l]));

export function lampKind(kind: FixtureKind): LampKind {
  return LAMP_BY_KIND.get(kind) ?? { kind, label: 'Lamp', group: 'accent', height: 2.2, fields: [], defaults: {}, shade: null };
}

export const isFixtureKind = (v: unknown): v is FixtureKind => typeof v === 'string' && LAMP_BY_KIND.has(v as FixtureKind);

/** True when `kind` uses `field` (docs/LIGHT-TYPES.md "Fields"). */
export function fieldApplies(kind: FixtureKind, field: FixtureField): boolean {
  return lampKind(kind).fields.includes(field);
}

/** True for the kinds that can carry a lamp shade. */
export const carriesShade = (kind: FixtureKind) => fieldApplies(kind, 'shade');

/** A copy of the kind's built-in shade (null for a kind that carries none). */
export function defaultShade(kind: FixtureKind): Shade | null {
  const s = lampKind(kind).shade;
  return s ? { ...s } : null;
}

/** Every field value as the engine should draw it, defaults filled in. Fields a kind does not use read as neutral values. */
export type ResolvedFixture = {
  rotation: number; tilt: number; length: number; arms: number; heads: number; shade: Shade | null;
};

/**
 * The fixture's fields with defaults applied: rotation 0, tilt 90, length/arms/heads 0 and shade
 * null where the kind does not use them; a shade-carrying kind with `shade` absent gets its
 * built-in shade, `null` means no shade.
 */
export function resolveFixture(f: Fixture): ResolvedFixture {
  const k = lampKind(f.kind);
  const use = (field: FixtureField) => k.fields.includes(field);
  return {
    rotation: use('rotation') ? f.rotation ?? k.defaults.rotation ?? 0 : 0,
    tilt: use('tilt') ? f.tilt ?? k.defaults.tilt ?? 90 : 90,
    length: use('length') ? f.length ?? k.defaults.length ?? 0 : 0,
    arms: use('arms') ? f.arms ?? k.defaults.arms ?? 0 : 0,
    heads: use('heads') ? f.heads ?? k.defaults.heads ?? 0 : 0,
    shade: use('shade') ? (f.shade === undefined ? defaultShade(f.kind) : f.shade && { ...f.shade }) : null,
  };
}

/**
 * Starting kind for a Hue light from its archetype (docs/LIGHT-TYPES.md "Hue"); the first rule
 * that matches wins, anything else is a bulb.
 */
export function fixtureKindForArchetype(archetype: string): FixtureKind {
  const a = archetype.toLowerCase();
  if (a.startsWith('pendant_')) return 'pendant';
  if (a.startsWith('ceiling_')) return 'ceiling';
  if (a.startsWith('recessed_')) return 'recessed';
  if (a.startsWith('wall_')) return 'wall';
  if (a.includes('lightstrip') || a.includes('strip')) return 'strip';
  if (a.startsWith('floor_')) return 'floor_lamp';
  if (a.startsWith('table_')) return 'table_lamp';
  if (a.includes('spot')) return 'spot';
  if (a === 'chandelier') return 'chandelier';
  return 'bulb';
}

/** Room types (CONTRACT §1 RoomArchetype), in the order the picker shows them. */
export const ARCHETYPES: { id: RoomArchetype; label: string }[] = [
  { id: 'living_room', label: 'Living room' },
  { id: 'kitchen', label: 'Kitchen' },
  { id: 'dining', label: 'Dining room' },
  { id: 'bedroom', label: 'Bedroom' },
  { id: 'kids_bedroom', label: "Kids' bedroom" },
  { id: 'bathroom', label: 'Bathroom' },
  { id: 'toilet', label: 'Toilet' },
  { id: 'office', label: 'Office' },
  { id: 'hallway', label: 'Hallway' },
  { id: 'balcony', label: 'Balcony' },
  { id: 'closet', label: 'Closet' },
  { id: 'storage', label: 'Storage' },
  { id: 'other', label: 'Other' },
];

export type FloorKind = NonNullable<LayoutRoom['floor']>;

export const FLOORS: { id: FloorKind; label: string }[] = [
  { id: 'wood', label: 'Wood' },
  { id: 'tile', label: 'Tile' },
  { id: 'carpet', label: 'Carpet' },
  { id: 'stone', label: 'Stone' },
];

/** Floor a new room of this type gets. */
export function defaultFloor(archetype: RoomArchetype): FloorKind {
  switch (archetype) {
    case 'kitchen': case 'bathroom': case 'toilet': return 'tile';
    case 'balcony': return 'stone';
    case 'bedroom': case 'kids_bedroom': return 'carpet';
    default: return 'wood';
  }
}

export function archetypeLabel(id: RoomArchetype): string {
  return ARCHETYPES.find((a) => a.id === id)?.label ?? 'Room';
}
