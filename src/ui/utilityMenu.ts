import { type BuildingKind, isUtility, KINDS, previewSize } from '../world/buildings';
import { fmt } from '../world/economy';
import { SUPPLY, supplyMult, UTILITIES, type Utility } from '../world/living';
import { modelName, ONE_SIZE_KINDS, sizeCost, sizesOf, type SizeId } from '../world/sizes';

/**
 * The Build menu's Utilities, by service: Power, Water, Wastewater and Trash first, and under each every plant
 * for it at every size as its own entry (a small power station, a power station, a big power station...), so a
 * plant is picked once, size and all, with what it makes beside it. One list for both menus: the shared world's
 * (buildMenu.ts) and single player's (hud.ts). A plant that makes two things (waste-to-energy) goes under the
 * one it is built for.
 */
export type ServiceId = 'power' | 'water' | 'wastewater' | 'trash';
export interface UtilityService { id: ServiceId; name: string; utility: Utility; blurb: string; icon: string; kinds: BuildingKind[] }
export const UTILITY_SERVICES: UtilityService[] = [
  { id: 'power', name: 'Power', utility: 'power', blurb: 'Power stations, wind, sun, dams and nuclear', icon: '<path d="M11.5 2 4.5 11h5l-1 7 7-9h-5z"/>', kinds: ['power', 'wind', 'solar', 'hydro', 'nuclear'] },
  { id: 'water', name: 'Water', utility: 'water', blurb: 'Water works and treatment plants', icon: '<path d="M10 2.5C7 6.5 5 9.5 5 12a5 5 0 0 0 10 0c0-2.5-2-5.5-5-9.5z"/>', kinds: ['waterworks', 'watertreatment'] },
  { id: 'wastewater', name: 'Wastewater', utility: 'sewage', blurb: 'Sewage works and treatment plants', icon: '<path d="M3 6h14M3 6v3a7 7 0 0 0 14 0V6"/><path d="M7 16.5c1-.8 2-.8 3 0s2 .8 3 0"/>', kinds: ['sewage', 'sewageplant'] },
  { id: 'trash', name: 'Trash', utility: 'waste', blurb: 'Landfills, recycling and waste-to-energy', icon: '<path d="M4 5.5h12M8 5.5V3.5h4v2M5.5 5.5l1 11.5h7l1-11.5"/><path d="M8.5 8.5v6M11.5 8.5v6"/>', kinds: ['landfill', 'recycling', 'incinerator', 'wastepark'] },
];

/** The service a utility kind is listed under (null: not a utility). */
export const serviceOf = (kind: BuildingKind): UtilityService | null => (isUtility(kind) ? UTILITY_SERVICES.find((s) => s.kinds.includes(kind)) ?? null : null);

/** One entry: a plant at a size. `key` is kind@size, the id both menus use for it. */
export interface UtilityModel {
  key: string; kind: BuildingKind; size: SizeId; name: string;
  /** What it makes of its service, and of anything else (households' worth). */
  makes: number; also: { u: Utility; n: number }[];
  /** Its price to build, and to run each game day. */
  price: number; upkeep: number;
}
export const modelKey = (kind: BuildingKind, size: SizeId) => `${kind}@${size}`;
/** A model key back into kind and size (null: not one). */
export function parseModelKey(key: string): { kind: BuildingKind; size: SizeId } | null {
  const m = /^(\w+)@(small|medium|large|tall)$/.exec(key);
  return m && m[1] in KINDS ? { kind: m[1] as BuildingKind, size: m[2] as SizeId } : null;
}

const models = new Map<ServiceId, UtilityModel[]>();
/** Every entry under a service: each of its plants, small to large. */
export function utilityModels(s: UtilityService, rates: Partial<Record<BuildingKind, number>> = {}): UtilityModel[] {
  let list = models.get(s.id);
  if (list) return list;
  list = s.kinds.flatMap((kind) => sizesOf(kind).filter((z) => z !== 'tall').map((size): UtilityModel => {
    const b = previewSize(kind, size, 1), m = supplyMult(b), c = sizeCost(b);
    const give = SUPPLY[kind] ?? {};
    return {
      key: modelKey(kind, size), kind, size,
      name: ONE_SIZE_KINDS.includes(kind) ? KINDS[kind].name : modelName(kind, size),
      makes: Math.round((give[s.utility] ?? 0) * m),
      also: (Object.entries(give) as [Utility, number][]).filter(([u]) => u !== s.utility).map(([u, n]) => ({ u, n: Math.round(n * m) })),
      price: Math.round(KINDS[kind].cost * c), upkeep: Math.round((rates[kind] ?? 0) * c),
    };
  }));
  models.set(s.id, list);
  return list;
}

/** What an entry makes, in words: "Power for 31,410 homes" (and "+ power for 1,500" where it makes something else too). */
export function makesText(s: UtilityService, m: UtilityModel): string {
  const n = (v: number) => v.toLocaleString('en-US');
  return `${UTILITIES[s.utility].name} for ${n(m.makes)} homes${m.also.map((a) => ` + ${UTILITIES[a.u].name.toLowerCase()} for ${n(a.n)}`).join('')}`;
}
/** Its price, to build and to run. */
export const priceText = (m: UtilityModel) => `$${fmt(m.price)}${m.upkeep ? `, $${fmt(m.upkeep)} a day` : ''}`;
