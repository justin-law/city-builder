import type { Block, Building, BuildingKind } from './buildings';
import { blockArea } from './wedge';

/**
 * Sizes a building placed by hand comes in (the Build menu's drop-down under each picture). Medium is the
 * standard building, as growth builds it. Small and large are other buildings of the same kind, drawn for
 * their own lot (each layout reads sizeOf(b): a clinic instead of a hospital, a campus instead of one block,
 * a tower instead of a slab), and what they hold is measured from what was drawn (see capacityScale).
 * Tall is a fourth, for the services that reach a neighbourhood: the standard building's floors stacked on a lot
 * smaller than the small one's, for downtown (a ward tower, a multi-storey police HQ, a vertical school).
 * Apartments and downtown towers come tall as well: a skyscraper on that small lot, what the tower zones build.
 * - span: how much narrower or wider, and shallower or deeper, the lot is than the standard one.
 */
export type SizeId = 'small' | 'medium' | 'large' | 'tall';
export const SIZES: Record<SizeId, { name: string; span: number }> = {
  small: { name: 'Small', span: 0.75 },
  medium: { name: 'Medium', span: 1 },
  large: { name: 'Large', span: 1.35 },
  tall: { name: 'Tall', span: 0.7 },
};
/** The usual three, by footprint. */
export const SIZE_ORDER: SizeId[] = ['small', 'medium', 'large'];
/** The kinds that also come tall (see SIZES): services whose reach would otherwise want a suburban lot. */
export const TALL_KINDS: BuildingKind[] = ['police', 'fire', 'hospital', 'primary', 'school', 'college'];
/** Kinds that come in other sizes than the usual three. */
/** Apartments and downtown towers come tall too: skyscrapers, what the tower zones build (see residentialTower, sizedTower). */
export const SKYSCRAPER_KINDS: BuildingKind[] = ['apartments', 'tower'];
/** How tall any building may stand on land that is not a tower zone (m, by heightOf): a little past forty storeys. */
export const TOWER_CAP = 150;
/** The city-sized utilities come in one size: they are already the big one. */
export const ONE_SIZE_KINDS: BuildingKind[] = ['nuclear', 'watertreatment', 'sewageplant', 'wastepark'];
const SIZE_SETS: Partial<Record<BuildingKind, SizeId[]>> = { ...Object.fromEntries([...TALL_KINDS, ...SKYSCRAPER_KINDS].map((k) => [k, [...SIZE_ORDER, 'tall']])), ...Object.fromEntries(ONE_SIZE_KINDS.map((k) => [k, ['medium']])) };
/** The sizes the Build menu offers for a kind. */
export const sizesOf = (kind: BuildingKind): SizeId[] => SIZE_SETS[kind] ?? SIZE_ORDER;

/**
 * Each kind's three models: [small, standard, large]. Two things tell them apart: their footprint (the lot:
 * SIZES' span) and, for the kinds a zone builds, their density, which is what decides which zone builds them
 * (a residential or commercial zone of a density builds only models of that density: see zoning.ts). The
 * standard building keeps the density its zone always had.
 */
export type Density = 'low' | 'medium' | 'high' | 'tower';
export const DENSITY_NAMES: Record<Density, string> = { low: 'Low density', medium: 'Medium density', high: 'High density', tower: 'Towers' };
const DENSITY: Partial<Record<BuildingKind, [Density, Density, Density]>> = {
  house: ['low', 'low', 'low'], rowhouse: ['medium', 'medium', 'medium'], walkup: ['medium', 'medium', 'high'], apartments: ['medium', 'high', 'high'],
  storefront: ['low', 'low', 'medium'], shops: ['low', 'medium', 'medium'], burger: ['low', 'low', 'medium'], gas: ['low', 'low', 'medium'],
  strip: ['medium', 'medium', 'medium'], megamart: ['medium', 'medium', 'medium'], smalloffice: ['low', 'medium', 'medium'],
  office: ['medium', 'medium', 'high'], tower: ['medium', 'high', 'high'],
};
/** A model's density, for the kinds zones build, the tall services (high) and the skyscrapers (tower); null for the rest (services' other models, utilities, industry...). */
export const densityOf = (kind: BuildingKind, size: SizeId): Density | null => (size === 'tall' ? (SKYSCRAPER_KINDS.includes(kind) ? 'tower' : 'high') : DENSITY[kind]?.[SIZE_ORDER.indexOf(size)] ?? null);

/** What each model is called in the Build menu: [small, standard, large]. */
const MODEL_NAMES: Partial<Record<BuildingKind, [string, string, string]>> = {
  police: ['Substation', 'Police station', 'Police HQ'], fire: ['One-bay station', 'Fire station', 'Fire HQ'], hospital: ['Community hospital', 'Hospital', 'Medical centre'],
  primary: ['Village school', 'Elementary school', 'Big elementary'], school: ['Small high school', 'High school', 'High school campus'], college: ['Branch campus', 'College', 'Big campus'],
  cemetery: ['Churchyard', 'Cemetery', 'Memorial park'],
  power: ['One-unit plant', 'Power station', 'Big power station'], wind: ['Two turbines', 'Wind farm', 'Big wind farm'], solar: ['Small array', 'Solar farm', 'Two fields'],
  hydro: ['Low dam', 'Hydro dam', 'High dam'], waterworks: ['Small works', 'Water works', 'Big works'], sewage: ['Small works', 'Sewage works', 'Big works'],
  landfill: ['Small tip', 'Landfill', 'Big landfill'], recycling: ['Depot', 'Recycling centre', 'Sorting centre'], incinerator: ['One line', 'Waste-to-energy', 'Two lines'],
  park: ['Pocket park', 'Park', 'Big park'], sportsfield: ['One pitch', 'Sports fields', 'Sports park'], cinema: ['Picture house', 'Cinema', 'Megaplex'],
  amusement: ['Funfair', 'Amusement park', 'Theme park'], stadium: ['Town ground', 'Stadium', 'Big bowl'],
  parking: ['Small lot', 'Parking lot', 'Big lot'], parkinglarge: ['Lot', 'Big lot', 'Huge lot'], garage: ['Low garage', 'Parking garage', 'Tall garage'],
  house: ['Cottage', 'House', 'Big house'], rowhouse: ['Pair', 'Rowhouses', 'Terrace of five'], walkup: ['Narrow walk-up', 'Walk-ups', 'Tall walk-ups'],
  apartments: ['Walk-up block', 'Apartment block', 'High-rise'],
  storefront: ['Two shops', 'Storefronts', 'Tall storefronts'], shops: ['Corner shops', 'Main Street shops', 'Shop row'], burger: ['Small drive-in', 'Fast food', 'Flagship'],
  gas: ['Corner pumps', 'Gas station', 'Travel centre'], strip: ['Small strip', 'Strip mall', 'Power centre'], megamart: ['Small box', 'Supercenter', 'Big box'],
  smalloffice: ['Practice', 'Small offices', 'Office building'], office: ['Office block', 'Office park', 'Office campus'], tower: ['Mid-rise', 'Downtown tower', 'High-rise'],
  mine: ['Quarry', 'Mine', 'Deep mine'], forestry: ['Camp', 'Logging camp', 'Big mill'], factory: ['Small works', 'Factory', 'Big factory'],
  warehouse: ['Depot', 'Warehouse', 'Distribution centre'], datacenter: ['One hall', 'Data center', 'Three halls'],
  seaport: ['Small port', 'Cargo port', 'Big port'],
  // (one size only: see ONE_SIZE_KINDS)
  nuclear: ['', 'Nuclear plant', ''], watertreatment: ['', 'Treatment plant', ''], sewageplant: ['', 'Treatment plant', ''], wastepark: ['', 'Recovery park', ''], railyard: ['Small yard', 'Rail yard', 'Big yard'], airport: ['Regional', 'Airport', 'International'],
};
const TALL_NAMES: Partial<Record<BuildingKind, string>> = {
  apartments: 'Residential tower', tower: 'Supertall', police: 'Police tower', fire: 'Firehouse tower', hospital: 'Hospital tower', primary: 'School tower', school: 'High school tower', college: 'College tower',
};
/** What a model is called (Small / Medium / Large / Tall where a kind has no names of its own). */
export const modelName = (kind: BuildingKind, size: SizeId): string => (size === 'tall' ? TALL_NAMES[kind] : MODEL_NAMES[kind]?.[SIZE_ORDER.indexOf(size)]) ?? SIZES[size].name;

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
  watertreatment: 'land', sewageplant: 'land', nuclear: 'shed', wastepark: 'shed',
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
/** How tall a building stands (m): the top of its highest mass, not counting masts and plant on the roof. */
export const heightOf = (b: Pick<Building, 'blocks'>) => b.blocks.reduce((m, k) => (isMass(k) ? Math.max(m, (k.y0 ?? 0) + k.h) : m), 0);
/** Storeys in a mass. */
export const storeys = (k: Block) => Math.max(1, Math.round(k.h / STOREY));

/** Usable floor area of a building (m²): each mass's footprint times its storeys (one storey for a shed). */
export function floorArea(b: Building): number {
  const shed = measureOf(b.kind) === 'shed';
  let a = 0;
  for (const k of b.blocks) if (isMass(k)) a += blockArea(k) * (shed ? 1 : storeys(k));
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
