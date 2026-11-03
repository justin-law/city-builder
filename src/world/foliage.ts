/**
 * Planted foliage: woods, pines, bushes and flower beds the player paints on
 * with a brush, and patches they clear (of planted and wild trees alike).
 * Kept as the list of brush stamps in the order they were made, so it is saved
 * and sent online as a short list; the renderer works out where each tree
 * stands from it (see render/trees.ts). Purely scenery: nothing in the
 * simulation reads it.
 */
export type FoliageKind = 'woods' | 'pines' | 'bushes' | 'flowers';
/** One dab of the brush: plant `kind` over a disc of radius r, or clear it (kind 'clear'). */
export interface FoliageStamp {
  x: number; y: number; r: number; kind: FoliageKind | 'clear';
  /** How thickly it is planted (a step of brush.ts; absent: as thick as that kind grows). */
  d?: number;
  /** The shared world: who planted it (absent: the map's own, or from before planting was marked). */
  by?: string;
}

/** Metres: the grid planted foliage is kept on, a cell taking what the last stamp over it planted (render/trees.ts). */
export const FOLIAGE_CELL = 7;

export const FOLIAGE = {
  minR: 8, maxR: 80,
  maxStamps: 6000,
  /** The shared world: the most of them one player may have made, so nobody uses up the region's share alone. */
  perPlayer: 800,
  /** Dollars per square metre planted, and per square metre cleared. */
  plantCost: 0.4, clearCost: 0.25,
};

export const FOLIAGE_KINDS: { id: FoliageKind; name: string; blurb: string }[] = [
  { id: 'woods', name: 'Woods', blurb: 'Broadleaf trees, a few of them turning.' },
  { id: 'pines', name: 'Pines', blurb: 'A stand of conifers.' },
  { id: 'bushes', name: 'Bushes', blurb: 'Low shrubs and hedges.' },
  { id: 'flowers', name: 'Flowers', blurb: 'Beds of wildflowers.' },
];

export const isFoliageKind = (k: unknown): k is FoliageKind | 'clear' => k === 'clear' || FOLIAGE_KINDS.some((f) => f.id === k);

let stamps: FoliageStamp[] = [];
/** Goes up whenever the foliage changes (the trees watch it). */
export let foliageVersion = 0;

export const foliageStamps = (): readonly FoliageStamp[] => stamps;

/** The ground has been renumbered by this much (world/plane.ts). */
export function shiftFoliage(dx: number, dy: number): void {
  stamps = stamps.map((s) => ({ ...s, x: s.x - dx, y: s.y - dy }));
  foliageVersion++;
}

/** Replace it all (a world being loaded, or arriving from the server). */
export function setFoliage(list: readonly FoliageStamp[]): void {
  if (!list.length && !stamps.length) return;
  const key = (s: FoliageStamp) => `${s.x},${s.y},${s.r},${s.kind},${s.d ?? ''},${s.by ?? ''}`;
  if (list.length === stamps.length && list.every((s, k) => key(s) === key(stamps[k]))) return;
  stamps = list.filter((s) => isFoliageKind(s.kind) && Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.r)).map((s) => ({ ...s }));
  foliageVersion++;
}

/** Replace it with what compact.ts left of it: the same objects, as an undo still waiting looks for them there. */
export function keepFoliage(list: readonly FoliageStamp[]): void {
  stamps = [...list];
  foliageVersion++;
}

/** One more dab. */
export function addFoliage(s: FoliageStamp): void {
  stamps.push(s);
  foliageVersion++;
}

/** Take one dab out again (undo online); false if it is gone already. */
export function removeFoliage(s: FoliageStamp): boolean {
  const i = stamps.lastIndexOf(s);
  if (i < 0) return false;
  stamps = stamps.filter((_, k) => k !== i);
  foliageVersion++;
  return true;
}
