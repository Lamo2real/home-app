import type { FixtureKind, LayoutRoom, RoomArchetype } from '../../../shared/contract';

/** Groups the catalogue is shown in. */
export type FurnitureCategory = 'living' | 'dining' | 'kitchen' | 'bedroom' | 'office' | 'bathroom' | 'decor';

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
  { kind: 'rug', label: 'Rug', category: 'decor', size: [2.0, 0.01, 1.4] },
  { kind: 'plant', label: 'Plant', category: 'decor', size: [0.45, 1.0, 0.45] },
];

const BY_KIND = new Map(FURNITURE_CATALOG.map((c) => [c.kind, c]));

/** Size used for a kind the catalogue does not know (the engine draws it as a plain block). */
export const UNKNOWN_FURNITURE_SIZE: [number, number, number] = [0.6, 0.6, 0.6];

export function catalogItem(kind: string): CatalogItem | undefined {
  return BY_KIND.get(kind);
}

/** Label for any furniture kind, including ones outside the catalogue. */
export function furnitureLabel(kind: string): string {
  const known = BY_KIND.get(kind);
  if (known) return known.label;
  const words = kind.replace(/[_-]+/g, ' ').trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : 'Furniture';
}

export type LampKind = {
  kind: FixtureKind;
  label: string;
  /** Default height of the fixture's position above the floor, in metres. */
  height: number;
};

/** Every fixture kind, with the height a newly placed lamp gets (matches lib/placement.ts). */
export const LAMP_KINDS: LampKind[] = [
  { kind: 'ceiling', label: 'Ceiling light', height: 2.45 },
  { kind: 'pendant', label: 'Pendant', height: 1.7 },
  { kind: 'spot', label: 'Spot', height: 2.45 },
  { kind: 'floor_lamp', label: 'Floor lamp', height: 0 },
  { kind: 'table_lamp', label: 'Table lamp', height: 0.75 },
  { kind: 'strip', label: 'Light strip', height: 0.9 },
  { kind: 'bulb', label: 'Bulb', height: 2.2 },
];

const LAMP_BY_KIND = new Map(LAMP_KINDS.map((l) => [l.kind, l]));

export function lampKind(kind: FixtureKind): LampKind {
  return LAMP_BY_KIND.get(kind) ?? { kind, label: 'Lamp', height: 2.2 };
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
