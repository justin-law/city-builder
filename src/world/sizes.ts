import type { Block, Building, BuildingKind } from './buildings';

/**
 * Sizes a building placed by hand comes in (the Build menu's drop-down under each picture). Medium is the
 * standard building, as growth builds it. Small and large are other buildings of the same kind, drawn for
 * their own lot (each layout reads sizeOf(b): a clinic instead of a hospital, a campus instead of one block,
 * a tower instead of a slab), and what they hold is measured from what was drawn (see capacityScale).
 * - span: how much narrower or wider, and shallower or deeper, the lot is than the standard one.
 */
export type SizeId = 'small' | 'medium' | 'large';
export const SIZES: Record<SizeId, { name: string; span: number }> = {
  small: { name: 'Small', span: 0.75 },
  medium: { name: 'Medium', span: 1 },
  large: { name: 'Large', span: 1.35 },
};
export const SIZE_ORDER: SizeId[] = ['small', 'medium', 'large'];
/** Kinds that come in other sizes than the usual three (none yet: the table is here for the ones that will). */
const SIZE_SETS: Partial<Record<BuildingKind, SizeId[]>> = {};
/** The sizes the Build menu offers for a kind. */
export const sizesOf = (kind: BuildingKind): SizeId[] => SIZE_SETS[kind] ?? SIZE_ORDER;

export const sizeOf = (b: { size?: SizeId }): SizeId => b.size ?? 'medium';
/** Lot width and depth at a size, from the standard ones. */
export const sizedLot = (w: number, d: number, size: SizeId) => ({ w: w * SIZES[size].span, d: d * SIZES[size].span });

/**
 * How a kind's capacity is measured from its model:
 * - 'floors' (the default): usable floor area, each building's footprint times its storeys (height / STOREY);
 * - 'shed': the same, but a shed, a hall or a plant is one storey however tall it is (a warehouse's height is
 *   racking, not floors);
 * - 'land': the land itself (a park, a cemetery, a solar farm, a car park, the basins of a water works: what they hold is ground, not floors).
 */
const MEASURE: Partial<Record<BuildingKind, 'shed' | 'land'>> = {
  park: 'land', cemetery: 'land', sportsfield: 'land', wind: 'land', solar: 'land', parking: 'land', parkinglarge: 'land', farm: 'land', landfill: 'land', amusement: 'land',
  waterworks: 'land', sewage: 'land', railyard: 'land', seaport: 'land', // (their work is done in the open: basins, sidings, container yards)
  warehouse: 'shed', factory: 'shed', megamart: 'shed', strip: 'shed', datacenter: 'shed', cinema: 'shed', gas: 'shed', burger: 'shed', mine: 'shed', forestry: 'shed',
  airport: 'shed', power: 'shed', recycling: 'shed', incinerator: 'shed', hydro: 'shed',
};
export const measureOf = (kind: BuildingKind) => MEASURE[kind] ?? 'floors';
/** Height of a storey, metres. */
export const STOREY = 3.5;

/**
 * Whether a block is a mass people work or live in: at least a storey tall, bigger than a shed in a yard, and
 * not a fitting on a roof (plain blocks standing on something: plant rooms, tanks, signs, garage decks).
 */
export const isMass = (k: Block) => k.h >= 2.5 && k.w * k.d >= 30 && !(k.plain && (k.y0 ?? 0) > 0);
/** Storeys in a mass. */
export const storeys = (k: Block) => Math.max(1, Math.round(k.h / STOREY));

/** Usable floor area of a building (m²): each mass's footprint times its storeys (one storey for a shed). */
export function floorArea(b: Building): number {
  const shed = measureOf(b.kind) === 'shed';
  let a = 0;
  for (const k of b.blocks) if (isMass(k)) a += k.w * k.d * (shed ? 1 : storeys(k));
  return a;
}

/** What a kind's capacity is measured in, for a building: floor area, or for the land kinds the lot. */
export function capacityMeasure(b: Building): number {
  return measureOf(b.kind) === 'land' ? b.w * b.d : floorArea(b);
}

/** A kind's standard building on average (over many looks): its measure, and the jobs and homes it holds. */
export interface Standard { measure: number; jobs: number; households: number; w: number; d: number }

/** Average a kind's standard buildings (laid out at medium, one per look) into its Standard. */
export function averageOf(list: Building[]): Standard {
  const n = list.length, sum = (f: (b: Building) => number) => list.reduce((m, b) => m + f(b), 0) / n;
  return { measure: sum(capacityMeasure), jobs: sum((b) => b.jobs), households: sum((b) => b.households), w: list[0].w, d: list[0].d };
}

/**
 * How much a building holds against its kind's standard building on average (`std`): its measure over the
 * standard one's. So each kind has one density (floor area per job or home, per household of power, per
 * school place), the standard buildings' own: a bigger building holds what its floors hold, and a sprawling
 * low complex can hold less than a compact tall one on a smaller lot. (On average, not against the standard
 * building with the same look: some looks of a downtown lot are a parking garage, with 15 jobs.)
 */
export function capacityScale(b: Building, std: Standard): number {
  return std.measure > 0 ? capacityMeasure(b) / std.measure : (b.w * b.d) / (std.w * std.d);
}

/** Give a sized building what its floors hold (see capacityScale), and remember the scale for what it supplies. */
export function applyCapacity(b: Building, std: Standard): void {
  const s = capacityScale(b, std);
  b.jobs = std.jobs && Math.max(1, Math.round(std.jobs * s));
  b.households = std.households && Math.max(1, Math.round(std.households * s));
  b.scale = Math.round(s * 1000) / 1000;
}

/** How much more a building holds or supplies than the standard one of its kind (power, school places, goods). */
export const sizeMult = (b: { scale?: number }) => b.scale ?? 1;
/** What a building costs to build and run against the standard one: with its capacity, a little cheaper per unit when bigger. */
export const sizeCost = (b: { scale?: number }) => (b.scale ?? 1) ** 0.9;
/** How far a building's good reaches against the standard one: with the square root of its capacity, within reason. */
export const sizeReach = (b: { scale?: number }) => Math.max(0.7, Math.min(1.5, Math.sqrt(b.scale ?? 1)));
