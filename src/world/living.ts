import { bez, cubicLength, type V2 } from '../net/geometry';
import { type Building, type BuildingKind, centreOf, isHome, isUtility } from './buildings';
import { Field } from './field';
import { sizeMult, sizeOf, sizeReach } from './sizes';
import type { Census } from './growth';
import { hillHeight, hillStamps } from './hills';
import type { World } from './world';

/**
 * What makes a place good or bad to live in, worked out once a game hour:
 *
 * - pollution: a coarse field over the map, fed by industry, power plants,
 *   landfills and busy highways, and carried downwind (the wind blows east).
 *   Hills are in its way: there is less of it in their lee;
 * - ground pollution: what soaks into the soil round factories, landfills,
 *   sewage works and gas stations, and round homes whose sewage has nowhere
 *   to go. It seeps a little way and doesn't blow about. Farms hate it;
 * - noise: highways and busy stroads, industry, plants and wind turbines.
 *   A hill in between muffles it;
 * - utilities: power, water, sewage and waste capacity against what the city
 *   needs (only in the shared region; elsewhere they are taken as given).
 *   Power comes from coal, wind, sun or a dammed river; waste goes to a
 *   landfill, a recycling centre or an incinerator (which makes some power);
 * - education: seats in elementary schools, high schools and colleges against
 *   the households that need them. Offices want educated workers;
 * - desirability of every home, from all of the above, traffic on its street,
 *   the commute, shops and schools nearby, and services and leisure in reach
 *   (police, fire, a hospital; parks, sport, entertainment);
 * - income: each home is low, middle or high income, and drifts towards the
 *   band its desirability supports. Richer homes pay more property tax;
 * - farms: how good a harvest each farm has, from water and clean soil.
 */
export const POLL_CELL = 100;

/** How far the wind carries a plume east of its source, as a share of its radius. */
const DRIFT = 0.45;
/** Pollution sources: strength at the source, and reach in metres. */
const SOURCES: Partial<Record<BuildingKind, [number, number]>> = { factory: [1, 700], warehouse: [0.3, 380], power: [1.2, 900], wastepark: [0.9, 750], landfill: [0.9, 600], incinerator: [0.8, 650], sewage: [0.25, 300], sewageplant: [0.3, 380], mine: [0.6, 500], seaport: [0.3, 450], airport: [0.4, 700] };
/** Ground pollution sources, the same way (it doesn't drift). */
const GROUND: Partial<Record<BuildingKind, [number, number]>> = { factory: [0.7, 420], datacenter: [0.15, 260], warehouse: [0.25, 260], landfill: [1, 480], sewage: [0.35, 260], sewageplant: [0.4, 340], wastepark: [0.35, 380], incinerator: [0.3, 320], power: [0.3, 300], gas: [0.35, 110], mine: [0.9, 420], railyard: [0.25, 260], seaport: [0.2, 260] };
/** Noise sources. */
const NOISE: Partial<Record<BuildingKind, [number, number]>> = { factory: [0.5, 260], datacenter: [0.35, 240], warehouse: [0.35, 220], power: [0.4, 250], nuclear: [0.35, 300], wastepark: [0.45, 300], incinerator: [0.4, 250], recycling: [0.3, 200], wind: [0.3, 260], amusement: [0.3, 250], mine: [0.55, 320], forestry: [0.35, 240], seaport: [0.4, 320], railyard: [0.5, 340], airport: [0.8, 1100] };

/**
 * Hills stand in the way of smoke and noise. How much of what spreads from (x, y) gets to (px, py): 1 with
 * nothing in between, less the higher the ground rises above the straight line from the source (a few metres
 * up) to the place (head height), down to `floor` behind a hill `full` metres above that line. Ground
 * pollution soaks through the soil, so hills don't stop it.
 */
const AIR_SHADOW = { up: 8, full: 20, floor: 0.2 }, NOISE_SHADOW = { up: 3, full: 8, floor: 0.08 };
function past(x: number, y: number, px: number, py: number, s: { up: number; full: number; floor: number }): number {
  const d = Math.hypot(px - x, py - y);
  if (d < 30) return 1;
  const h0 = hillHeight(x, y) + s.up, h1 = hillHeight(px, py) + 2, n = Math.ceil(d / 20);
  let over = 0;
  for (let k = 1; k < n; k++) {
    const t = k / n;
    over = Math.max(over, hillHeight(x + (px - x) * t, y + (py - y) * t) - (h0 + (h1 - h0) * t));
  }
  return over <= 0 ? 1 : Math.max(s.floor, 1 - over / s.full);
}

export type Utility = 'power' | 'water' | 'sewage' | 'waste';
/** Each utility, and the plant that first comes to mind for it (others supply it too: see SUPPLY). */
export const UTILITIES: Record<Utility, { name: string; kind: BuildingKind; capacity: number }> = {
  power: { name: 'Power', kind: 'power', capacity: 6000 },
  water: { name: 'Water', kind: 'waterworks', capacity: 6000 },
  sewage: { name: 'Sewage', kind: 'sewage', capacity: 6000 },
  waste: { name: 'Waste', kind: 'landfill', capacity: 5000 },
};
/** What each plant supplies, in household units. Wind and sun are clean but small; a dam needs a river. */
export const SUPPLY: Partial<Record<BuildingKind, Partial<Record<Utility, number>>>> = {
  power: { power: 6000 }, wind: { power: 1600 }, solar: { power: 1200 }, hydro: { power: 5000 },
  waterworks: { water: 6000 }, sewage: { sewage: 6000 },
  landfill: { waste: 5000 }, recycling: { waste: 3000 }, incinerator: { waste: 6000, power: 1500 },
  // The big ones, for a city: a plant each of these replaces six or more of the ordinary kind.
  nuclear: { power: 40000 }, watertreatment: { water: 36000 }, sewageplant: { sewage: 36000 }, wastepark: { waste: 30000, power: 3000 },
};
/**
 * A large utility makes this much more than its footprint alone would say (on top of sizeMult): a big plant's
 * bigger units and its economies of scale, so building big is the way to keep up with a growing city.
 */
export const LARGE_UTILITY_BONUS = 2.5;
/** What a plant makes against its kind's standard one (SUPPLY): its size, and the bonus for a large one. */
export const supplyMult = (b: { kind: BuildingKind; scale?: number; size?: Building['size'] }) => sizeMult(b) * (isUtility(b.kind) && sizeOf(b) === 'large' ? LARGE_UTILITY_BONUS : 1);
/** The utilities a town can't do without: short of any of them, the lights go out and growth slows. Sewage is a nuisance, not a blackout. */
const ESSENTIAL: Utility[] = ['power', 'water', 'waste'];
/** What a building draws on each utility: a household is one unit, four jobs are one. */
const units = (b: Building) => (isUtility(b.kind) ? 0 : b.households + b.jobs / 4);
/** Buildings that draw far more than their staff would: a data center's servers and cooling (in household units). */
export const DRAW: Partial<Record<BuildingKind, Partial<Record<Utility, number>>>> = { datacenter: { power: 2500, water: 1200 } };

/**
 * One town's share of a utility: what its own plants make (`supply`), what its buildings need, how much of
 * that reaches them, and how much of it came from its own plants (`own`). The rest of what it was served came
 * from the region's pool; the rest of what its plants make (supply - own) went into it.
 */
export interface TownUtility { supply: number; demand: number; served: number; own: number }

/** One utility a plant supplies, for its card (online/shared.ts plantInfo): what it makes, whose town it serves first, that town's figures, and the region's. */
export interface PlantUtility {
  u: Utility;
  /** What it makes, and how much of that is in use (its share of its town's own use, and of what the region's pool hands out), households' worth. */
  makes: number; used: number;
  serves: 'you' | 'other' | 'nobody';
  /** The town it serves first (null: land nobody holds, or outside the shared region). */
  town: TownUtility | null;
  region: { supply: number; demand: number };
}
/**
 * How much of a plant's output is in use: plants serve their own town first and put the rest in the region's pool,
 * so its share of what its town uses of its own plants, plus its share of the pool that went to towns still short.
 * `towns`: one utility, every town's (allocate's result); `owner`: its land's ('' = nobody's; undefined = no towns).
 */
export function plantUse(makes: number, owner: string | undefined, towns: Iterable<TownUtility>, region: { supply: number; demand: number }, mine?: TownUtility): number {
  if (makes <= 0) return 0;
  if (owner === undefined) return region.supply > 0 ? makes * Math.min(1, region.demand / region.supply) : 0;
  let own = 0, served = 0, supply = 0;
  for (const t of towns) { own += t.own; served += t.served; supply += t.supply; }
  const pool = supply - own, poolUse = pool > 0 ? Math.max(0, Math.min(1, (served - own) / pool)) : 0;
  if (!mine || !(mine.supply > 0)) return makes * poolUse;
  return makes * Math.min(1, (mine.own + (mine.supply - mine.own) * poolUse) / mine.supply);
}

/** In words, for the player: what their plants make, what their town needs, and what goes to or comes from the region. */
export function townUtilityText(t: TownUtility): string {
  const n = (v: number) => Math.round(v).toLocaleString(), spare = t.supply - t.own, pooled = t.served - t.own, short = t.demand - t.served;
  const plants = t.supply > 0 ? `your plants make ${n(t.supply)}, your town uses ${n(t.own)} of it` : 'you have no plants';
  const rest = [spare >= 1 ? `${n(spare)} spare goes to the region` : '', pooled >= 1 ? `${n(pooled)} comes from the region's pool` : '', short >= 1 ? `${n(short)} short` : ''].filter(Boolean);
  return `your town needs ${n(t.demand)}; ${plants}${rest.length ? '; ' + rest.join(', ') : ''}`;
}
/**
 * Who gets a utility in the shared region. A plant serves the town of whoever holds the land it stands on
 * first; only what that town doesn't need goes into the region's pool, and the towns still short share the
 * pool in proportion to their shortfall. Plants on land nobody holds feed the pool directly, and buildings on
 * land nobody holds draw on it like any town that is short. So with plenty to go round everyone is served, and
 * in a shortage the player who built a plant isn't left in the dark by it.
 * `towns`: one utility's supply and demand by owner ('' = land nobody holds).
 */
export function allocate(towns: Map<string, { supply: number; demand: number }>): Map<string, TownUtility> {
  let pool = 0, short = 0;
  const own = new Map<string, number>();
  for (const [who, t] of towns) {
    const mine = who ? Math.min(t.supply, t.demand) : 0;
    own.set(who, mine);
    pool += t.supply - mine;
    short += t.demand - mine;
  }
  const share = short > 0 ? Math.min(1, pool / short) : 0;
  return new Map([...towns].map(([who, t]) => {
    const mine = own.get(who)!;
    return [who, { supply: t.supply, demand: t.demand, served: mine + (t.demand - mine) * share, own: mine }];
  }));
}

export const BANDS = ['Low income', 'Middle income', 'High income'] as const;
/** Property tax multiplier by income band. */
export const BAND_TAX = [0.6, 1, 1.9];
/** Desirability a home needs to hold the middle and the high band. */
export const BAND_AT = [42, 68];
/** How likely a home is to change hands in an hour, a band at a time towards what its desirability supports. */
const MOVE = 0.15;

/**
 * What high-income households insist on having close by, beyond a desirable home: each one counts when a home is
 * well inside its reach (at least WEALTHY_COVER of its full effect; see fade). They only move in where they have
 * all of them, and once in, put up with one going missing; short of two or more they drift away, slowly
 * (WEALTHY_LEAVE an hour, against MOVE for a home that has simply got worse), so a town that falls behind on its
 * services loses its rich households over a few days, not overnight.
 */
export const WEALTHY_NEEDS: readonly { key: string; label: string; perks?: BuildingKind[]; schools?: true }[] = [
  { key: 'police', label: 'Police', perks: ['police'] },
  { key: 'fire', label: 'Fire', perks: ['fire'] },
  { key: 'hospital', label: 'Hospital', perks: ['hospital'] },
  { key: 'school', label: 'School', schools: true },
  { key: 'park', label: 'Park', perks: ['park', 'sportsfield'] },
];
export const WEALTHY_COVER = 0.5;
/** How many of WEALTHY_NEEDS a high-income home must keep to stay high income. */
export const WEALTHY_KEEP = WEALTHY_NEEDS.length - 1;
/** The chance an hour that a high-income home short of its services moves down a band. */
export const WEALTHY_LEAVE = 0.03;

/** Households each school serves: an elementary school its neighbourhood, a high school a district, a college a town. */
export const SEATS: Record<'primary' | 'school' | 'college', number> = { primary: 1500, school: 2500, college: 8000 };
/** The rest of the whole map's figures a player's browser can't count from the buildings near its view (sent hourly; see sendRegion). */
export interface RegionSummary { bands: number[]; desirability: number; density: number[]; census: Census }
/** The utilities and schooling of the whole map, as the server sends them to each player, and the utilities that reach the player's own town (see allocate). */
export interface RegionBooks { utilities: Record<Utility, { supply: number; demand: number }>; education: Education; mine?: Record<Utility, TownUtility> }
export interface Education {
  /** Share of households with a place at each level, 0 to 1. */
  primary: number; high: number; college: number;
  /** How well educated the workforce is, 0.3 (nobody went to school here) to 1. Offices hire educated workers. Only counts in the shared region. */
  workforce: number;
}

/** How a survey apportions blame for pollution: how many groups there are (0 = nobody's), and which one a place or a road belongs to. */
export interface Blame { groups: number; ofPoint(p: V2): number; ofSeg?(seg: number): number }

export interface DesireParts { base: number; pollution: number; ground: number; noise: number; traffic: number; commute: number; amenities: number; services: number; leisure: number; utilities: number }
/** The parts of desirability in a fixed order, for packing them into arrays (Living.homeParts, Figures.why). */
export const DESIRE_KEYS = ['base', 'pollution', 'ground', 'noise', 'traffic', 'commute', 'amenities', 'services', 'leisure', 'utilities'] as const satisfies readonly (keyof DesireParts)[];
/** Parts packed in DESIRE_KEYS order back into their names. */
/**
 * After the parts, Living.homeParts and Figures.why carry how short each utility ran in the home's town: percent of
 * what that town needs that didn't reach it (0 = fully served). "Power, water, waste" is one part of desirability (the
 * worst of the three counts), so this is what says which of them it is.
 */
export const SHORT_KEYS = ['power', 'water', 'waste', 'sewage'] as const satisfies readonly Utility[];
/** The utility shortfalls packed after the parts (see SHORT_KEYS), or null where they aren't there (older reports). */
export function unpackShorts(a: ArrayLike<number> | null | undefined, scale = 1): Record<Utility, number> | null {
  if (!a || a.length < DESIRE_KEYS.length + SHORT_KEYS.length) return null;
  return Object.fromEntries(SHORT_KEYS.map((u, i) => [u, a[DESIRE_KEYS.length + i] * scale])) as Record<Utility, number>;
}
export const unpackParts = (a: ArrayLike<number>, scale = 1): DesireParts => Object.fromEntries(DESIRE_KEYS.map((k, i) => [k, a[i] * scale])) as unknown as DesireParts;

/**
 * What a home gains from having something within reach: points of desirability, and how near it has to be
 * (metres). One of each kind counts, and each group has a ceiling, so a town wants a bit of everything, not
 * five parks. A stadium is good to have in town and bad to have next door.
 */
export type Perk = 'services' | 'leisure';
export const PERKS: Partial<Record<BuildingKind, { group: Perk; points: number; within: number; label: string; beside?: { points: number; within: number } }>> = {
  police: { group: 'services', points: 3, within: 1000, label: 'Police station' },
  fire: { group: 'services', points: 3, within: 1000, label: 'Fire station' },
  hospital: { group: 'services', points: 5, within: 1800, label: 'Hospital' },
  cemetery: { group: 'services', points: 1, within: 400, label: 'Cemetery (quiet neighbours)' },
  park: { group: 'leisure', points: 5, within: 350, label: 'Park' },
  sportsfield: { group: 'leisure', points: 4, within: 700, label: 'Sports fields' },
  cinema: { group: 'leisure', points: 3, within: 900, label: 'Cinema' },
  amusement: { group: 'leisure', points: 4, within: 1500, label: 'Amusement park' },
  stadium: { group: 'leisure', points: 4, within: 2000, label: 'Stadium', beside: { points: -6, within: 300 } },
};
/**
 * Nearer is better: a home gets all of a building's points within FULL_SHARE of its reach, and from there
 * fewer and fewer, down to none at the edge. (Distance is as the crow flies.)
 */
export const FULL_SHARE = 0.5;
export function fade(d: number, within: number): number {
  return d <= within * FULL_SHARE ? 1 : Math.max(0, (within - d) / (within * (1 - FULL_SHARE)));
}
/** Points rounded to a tenth (fading makes fractions; nobody needs more digits). */
const tenth = (x: number) => Math.round(x * 10) / 10;
/**
 * Desirability points for an average trip of this many seconds: +10 up to 3 minutes, nothing at 400 s,
 * at worst -15 (from about 12 minutes). (It used to bottom out at 500 s, which a town of a few hundred
 * households 2 km from downtown reached with ordinary traffic, and then nothing a mayor did showed.)
 */
/** How much of each hour's average trip goes into the smoothed one a town's commute is scored on. */
const TRIP_EMA = 0.25;
export const commutePoints = (trip: number) => Math.max(-15, Math.min(10, 10 - (trip - 180) / 22));
/**
 * Desirability points for the traffic past a home's door: 2 per car per 100 m of its street (both ways),
 * at worst -14. (Counted per length, so a long street isn't marked down for carrying more cars in all.
 * Streets shorter than 50 m count as 50, so a stub by a junction doesn't read as a jam.)
 */
export const streetTrafficPoints = (cars: number, len: number) => -Math.min(14, (cars / Math.max(50, len)) * 100 * 2);
export const PERK_CAP: Record<Perk, number> = { services: 10, leisure: 12 };
/** Amenities: how near a home a shop or school has to be (metres, as the crow flies), and the points it adds. */
export const AMENITIES = { shop: { within: 600, points: 6 }, school: { within: 1200, points: 6 }, primary: { within: 700, points: 4 }, college: { within: 3000, points: 3 } } as const;
export const SHOP_KINDS: BuildingKind[] = ['megamart', 'strip', 'shops', 'storefront'];
/** How far a building's good reaches homes (metres, straight-line), or null if homes don't count it. A bigger park or hospital reaches further (sizes.ts). */
export function reachOf(kind: BuildingKind, scale?: number): number | null {
  if (PERKS[kind]) return PERKS[kind]!.within * sizeReach({ scale });
  if (SHOP_KINDS.includes(kind)) return AMENITIES.shop.within;
  return kind === 'school' || kind === 'primary' || kind === 'college' ? AMENITIES[kind].within : null;
}
export type Near = { shops: V2[]; schools: V2[]; primaries?: V2[]; colleges?: V2[]; perks?: Map<BuildingKind, (V2 & { r?: number })[]> };

/** Where the things homes care about are (for scoring many homes against the same map). */
/** A list of places filed in squares r wide, kept for as long as the list is (a home looks only in the squares round it). */
const filed = new WeakMap<V2[], Map<number, Map<number, V2[]>>>();
const squareKey = (i: number, j: number) => (i + 32768) * 65536 + (j + 32768);
function squares(list: V2[], r: number): Map<number, V2[]> {
  const byR = filed.get(list) ?? filed.set(list, new Map()).get(list)!;
  let sq = byR.get(r);
  if (!sq) {
    byR.set(r, (sq = new Map()));
    for (const q of list) { const k = squareKey(Math.floor(q.x / r), Math.floor(q.y / r)); (sq.get(k) ?? sq.set(k, []).get(k)!).push(q); }
  }
  return sq;
}

export function nearOf(buildings: Iterable<Building>): Near {
  const near: Required<Near> = { shops: [], schools: [], primaries: [], colleges: [], perks: new Map() };
  for (const b of buildings) {
    if (SHOP_KINDS.includes(b.kind)) near.shops.push(centreOf(b));
    else if (b.kind === 'school') near.schools.push(centreOf(b));
    else if (b.kind === 'primary') near.primaries.push(centreOf(b));
    else if (b.kind === 'college') near.colleges.push(centreOf(b));
    else if (PERKS[b.kind]) (near.perks.get(b.kind) ?? near.perks.set(b.kind, []).get(b.kind)!).push(b.scale ? { ...centreOf(b), r: sizeReach(b) } : centreOf(b));
  }
  return near;
}

/** The services and leisure a home at p has in reach: each one's label and points, and the two totals (capped). */
export function perksAt(p: V2, near: Near): { list: { label: string; points: number }[]; services: number; leisure: number; cover: Map<BuildingKind, number> } {
  const list: { label: string; points: number }[] = [], sum = { services: 0, leisure: 0 }, cover = new Map<BuildingKind, number>();
  let beside = 0;
  for (const [kind, at] of near.perks ?? []) {
    const perk = PERKS[kind]!;
    let d = Infinity, f = 0;
    for (const q of at) { const dq = Math.hypot(q.x - p.x, q.y - p.y); d = Math.min(d, dq); f = Math.max(f, fade(dq, perk.within * (q.r ?? 1))); }
    cover.set(kind, f);
    const pts = tenth(perk.points * f);
    if (pts > 0) { sum[perk.group] += pts; list.push({ label: perk.label, points: pts }); }
    if (perk.beside && d < perk.beside.within) { beside += perk.beside.points; list.push({ label: `${perk.label} next door (noise, crowds)`, points: perk.beside.points }); }
  }
  return { list, services: tenth(Math.min(PERK_CAP.services, sum.services)), leisure: tenth(Math.min(PERK_CAP.leisure, sum.leisure) + beside), cover };
}

/** How fully the nearest of these places reaches p, 0 to 1 (see fade), looking only in the squares round it. */
function nearest(list: V2[] | undefined, r: number, p: V2): number {
  let best = 0;
  if (!list?.length) return best;
  // (only the squares round the home: every home against every shop took half a second an hour on Manhattan)
  const sq = squares(list, r), i = Math.floor(p.x / r), j = Math.floor(p.y / r);
  for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
    for (const q of sq.get(squareKey(i + di, j + dj)) ?? []) if (Math.abs(q.x - p.x) < r && Math.abs(q.y - p.y) < r) best = Math.max(best, fade(Math.hypot(q.x - p.x, q.y - p.y), r));
  }
  return best;
}

/**
 * Which of WEALTHY_NEEDS a home at p has well in reach. `cover`: what perksAt found for it, if that has been
 * worked out already. (A school is a high school or an elementary school.)
 */
export function wealthyNeeds(p: V2, near: Near, cover = perksAt(p, near).cover): { key: string; label: string; ok: boolean }[] {
  return WEALTHY_NEEDS.map((n) => ({
    key: n.key, label: n.label,
    ok: n.schools
      ? Math.max(nearest(near.schools, AMENITIES.school.within, p), nearest(near.primaries, AMENITIES.primary.within, p)) >= WEALTHY_COVER
      : n.perks!.some((k) => (cover.get(k) ?? 0) >= WEALTHY_COVER),
  }));
}

/** A farm's harvest, 0 to 1: it needs water, and clean soil. */
export function harvest(water: number, ground: number): number {
  return Math.round(water * Math.max(0, 1 - ground * 1.6) * 100) / 100;
}
/** Ground pollution above which no farmer will plant. */
export const FARM_GROUND_MAX = 0.3;
/** Whether farms need the town's water works (online regions). Off for now; set true to bring the rule back. */
export const FARM_NEEDS_WATER = false;
/** The water a farm at c gets for its harvest: what the water works cover there, or all it needs while the rule is off. */
export function farmWater(living: Living, c: V2): number { return FARM_NEEDS_WATER ? living.coverageAt(c, 'water') : 1; }

export class Living {
  readonly pollutionField = new Field(POLL_CELL);
  /** The pollution field's cells (for the overlay). */
  get pollution(): Float32Array { return this.pollutionField.data; }
  /** Ground pollution: what has soaked into the soil. */
  readonly groundField = new Field(POLL_CELL);
  get ground(): Float32Array { return this.groundField.data; }
  /** Noise. */
  readonly noiseField = new Field(POLL_CELL);
  get noise(): Float32Array { return this.noiseField.data; }
  /** Supply and demand per utility, in household units. */
  utilities: Record<Utility, { supply: number; demand: number }> = { power: { supply: 0, demand: 0 }, water: { supply: 0, demand: 0 }, sewage: { supply: 0, demand: 0 }, waste: { supply: 0, demand: 0 } };
  /**
   * In the shared region, what reaches each town (keyed by owner; '' = land nobody holds), each plant serving
   * its owner's town first (see allocate). A browser online has only its own player's, from the server.
   */
  townUtilities = new Map<string, Record<Utility, TownUtility>>();
  education: Education = { primary: 1, high: 1, college: 0, workforce: 1 };
  /**
   * Online, the region's utilities and schooling as the server counts them: a browser only has the buildings
   * near its view (see sendWorld), so its own count would change as the player zooms or pans. A survey keeps these.
   */
  held: RegionBooks | null = null;
  /** Online, the region's other figures (see RegionSummary). */
  summary: RegionSummary | null = null;
  /** Take the server's books (see held). */
  hold(books: RegionBooks): void {
    this.held = books;
    for (const k of Object.keys(this.utilities) as Utility[]) Object.assign(this.utilities[k], books.utilities[k]);
    this.education = { ...books.education };
    this.townUtilities = books.mine && this.world.plots ? new Map([[this.world.plots.me, books.mine]]) : new Map();
  }
  /** Households in each income band, and the average desirability of homes. */
  bands = [0, 0, 0];
  desirability = 60;
  /**
   * Per cell, whose pollution it mostly is: a group number from the last survey
   * that was asked to apportion blame (0 = nobody's: downtown, shared roads), or null.
   */
  whose: Uint8Array | null = null;
  private shares: Float32Array[] | null = null;
  /** Bumped whenever the pollution field is recomputed (the overlay redraws). */
  version = 0;
  private rng = 4242;
  /**
   * Each town's average household desirability and its parts, from the last hour (keyed by the player
   * whose land the homes are on; '' outside the shared region, and for homes on land nobody holds).
   */
  towns = new Map<string, { households: number; desire: number; parts: DesireParts }>();
  /**
   * Each home's parts of desirability from the last hour, by building id, in tenths of a point in DESIRE_KEYS
   * order (unpackParts(a, 0.1)): what its card shows, and what a town's happiness is broken into. Not saved:
   * it is back within the hour.
   */
  homeParts = new Map<number, Int16Array>();
  /** Segment lengths for the street-traffic part, kept while the network is unchanged. */
  private segLen = new Map<number, number>();
  private segLenOf = -1;

  constructor(private readonly world: World) {}

  private rnd(): number {
    this.rng = (this.rng * 1664525 + 1013904223) >>> 0;
    return this.rng / 4294967296;
  }

  /** Pollution at a point, 0 (clean) to about 1 (next to a factory) and beyond. */
  pollutionAt(p: V2): number {
    return this.pollutionField.at(p);
  }

  /** Ground pollution at a point, 0 (clean soil) to about 1 (beside a landfill). */
  groundAt(p: V2): number {
    return this.groundField.at(p);
  }

  /** Noise at a point, 0 (quiet) to about 1 (beside a busy highway). */
  noiseAt(p: V2): number {
    return this.noiseField.at(p);
  }

  /**
   * Share of demand met, 0 to 1, for one utility or the worst of the essential ones: across the region, or in
   * `who`'s town ('' = land nobody holds; the region's figure when that town isn't known here). Outside the
   * shared region utilities are taken as given.
   */
  coverage(u?: Utility, who?: string): number {
    if (!this.world.plots) return 1;
    const town = who === undefined ? undefined : this.townUtilities.get(who);
    const one = (k: Utility) => {
      const t = town?.[k];
      if (t) return t.demand > 0 ? Math.min(1, t.served / t.demand) : 1;
      return this.utilities[k].demand > 0 ? Math.min(1, this.utilities[k].supply / this.utilities[k].demand) : 1;
    };
    return u ? one(u) : Math.min(...ESSENTIAL.map(one));
  }

  /** coverage() for the town whose land p is on. */
  coverageAt(p: V2, u?: Utility): number {
    const plots = this.world.plots;
    return plots ? this.coverage(u, plots.ownerAt(p) ?? '') : 1;
  }

  /** Hills on the map this survey (when there are none, nothing is in anything's way). */
  private hilly = false;

  private stamp(x: number, y: number, strength: number, radius: number, group = 0): void {
    const part = this.shares?.[group];
    const hilly = this.hilly;
    // The plume leans east: its centre sits downwind of the source.
    const cx = x + radius * DRIFT, r = radius * 1.15;
    this.pollutionField.forCells(cx, y, r, (k, px, py) => {
      // Distance to the nearer of the source and the plume centre, so the air is foul at the gate too.
      const d = Math.min(Math.hypot(px - x, py - y), Math.hypot(px - cx, py - y) * 0.85);
      if (d >= r) return;
      const add = strength * (1 - d / r) ** 2 * (hilly ? past(x, y, px, py, AIR_SHADOW) : 1);
      this.pollution[k] += add;
      if (part) part[k] += add;
    });
  }

  /** Recompute pollution, noise, utilities and schooling from what stands on the map. `segVolume`: cars on each road now. */
  survey(segVolume: Map<number, number>, who?: Blame): void {
    const w = this.world;
    this.hilly = hillStamps().some((s) => s.h > 0);
    const quiet = (p: V2) => (this.hilly ? (cx: number, cy: number) => past(p.x, p.y, cx, cy, NOISE_SHADOW) : undefined);
    this.pollution.fill(0);
    this.ground.fill(0);
    this.noise.fill(0);
    this.shares = who ? Array.from({ length: who.groups }, () => new Float32Array(this.pollution.length)) : null;
    for (const u of Object.values(this.utilities)) { u.supply = 0; u.demand = 0; }
    const seats = { primary: 0, school: 0, college: 0 };
    let households = 0;
    const kinds = Object.keys(this.utilities) as Utility[];
    // Each town's own supply and demand (in the shared region), to share out below.
    const byTown = new Map<string, Record<Utility, { supply: number; demand: number }>>();
    for (const b of w.buildings.values()) {
      const c = centreOf(b), src = SOURCES[b.kind], gr = GROUND[b.kind], no = NOISE[b.kind];
      if (src) this.stamp(c.x, c.y, src[0], src[1], who?.ofPoint(c) ?? 0);
      if (gr) this.groundField.stamp(c, gr[0], gr[1]);
      if (no) this.noiseField.stamp(c, no[0], no[1], quiet(c));
      const n = units(b), supply = SUPPLY[b.kind], m = sizeMult(b), sm = supplyMult(b);
      const owner = w.plots ? w.plots.ownerAt(c) ?? '' : undefined;
      const town = owner === undefined ? undefined
        : byTown.get(owner) ?? byTown.set(owner, Object.fromEntries(kinds.map((k) => [k, { supply: 0, demand: 0 }])) as Record<Utility, { supply: number; demand: number }>).get(owner)!;
      for (const k of kinds) {
        const need = n + (DRAW[b.kind]?.[k] ?? 0) * m, give = (supply?.[k] ?? 0) * sm;
        this.utilities[k].demand += need;
        this.utilities[k].supply += give;
        if (town) { town[k].demand += need; town[k].supply += give; }
      }
      if (b.kind === 'primary' || b.kind === 'school' || b.kind === 'college') seats[b.kind] += SEATS[b.kind] * m;
      if (isHome(b.kind)) households += b.households;
    }
    if (this.held) {
      for (const k of kinds) Object.assign(this.utilities[k], this.held.utilities[k]);
      this.townUtilities = this.held.mine && w.plots ? new Map([[w.plots.me, this.held.mine]]) : new Map();
    } else {
      // Each plant serves its owner's town first; the rest is shared (see allocate).
      const towns = new Map<string, Record<Utility, TownUtility>>();
      for (const k of kinds) {
        for (const [owner, t] of allocate(new Map([...byTown].map(([o, r]) => [o, r[k]])))) {
          (towns.get(owner) ?? towns.set(owner, {} as Record<Utility, TownUtility>).get(owner)!)[k] = t;
        }
      }
      this.townUtilities = towns;
    }
    // Homes whose sewage has nowhere to go: septic tanks, overflowing into the soil round them.
    for (const b of w.buildings.values()) {
      if (!isHome(b.kind)) continue;
      const c = centreOf(b), sewer = this.coverageAt(c, 'sewage');
      if (sewer < 1) this.groundField.stamp(c, 0.05 * Math.sqrt(b.households) * (1 - sewer), 160);
    }
    this.groundField.spread(2, 0.6);
    // Highways and ramps: exhaust and noise along the road, worse with traffic. Busy stroads are loud too.
    for (const s of w.net.segs.values()) {
      const fast = s.type === 'highway' || s.type === 'ramp';
      if (!fast && s.type !== 'stroad') continue;
      const vol = segVolume.get(s.id) ?? 0;
      const c = w.net.cubic(s), n = Math.max(1, Math.round(cubicLength(c) / 150));
      const g = who?.ofSeg?.(s.id) ?? 0;
      const strength = (s.type === 'highway' ? 0.16 : 0.08) + Math.min(0.3, vol * 0.02);
      const loud = fast ? 0.25 + Math.min(0.4, vol * 0.03) : 0.06 + Math.min(0.2, vol * 0.015);
      for (let k = 0; k <= n; k++) {
        const p = bez(c, k / n);
        if (fast) this.stamp(p.x, p.y, strength / 2, 260, g);
        this.noiseField.stamp(p, loud, fast ? 300 : 160, quiet(p));
      }
    }
    // Schooling: the share of households with a place at each level. Each level adds to the workforce on its own.
    // Like utilities, it only holds a town back in the shared region, where the mayor builds the schools.
    const share = (n: number) => (households > 0 ? Math.min(1, n / households) : 1);
    const primary = share(seats.primary), high = share(seats.school), college = households > 0 ? share(seats.college) : 0;
    this.education = this.held ? { ...this.held.education } : { primary, high, college, workforce: w.plots ? 0.3 + 0.15 * primary + 0.35 * high + 0.2 * college : 1 };
    // Whose it is: the group most of each cell's pollution comes from.
    if (this.shares) {
      const whose = (this.whose = new Uint8Array(this.pollution.length));
      for (let k = 0; k < whose.length; k++) {
        let best = 0;
        for (let g = 1; g < this.shares.length; g++) if (this.shares[g][k] > this.shares[best][k]) best = g;
        whose[k] = best;
      }
    } else this.whose = null;
    this.shares = null;
    this.version++;
  }

  private lengthOf(id: number): number {
    const net = this.world.net;
    if (this.segLenOf !== net.version) { this.segLen.clear(); this.segLenOf = net.version; }
    let len = this.segLen.get(id);
    if (len === undefined) {
      const s = net.segs.get(id);
      this.segLen.set(id, (len = s ? cubicLength(net.cubic(s)) : 100));
    }
    return len;
  }

  /** What a home's desirability is made of (each part is points added to the total). */
  parts(b: Building, inp: { segVolume: Map<number, number>; avgTrip: number }, near: Near, cover?: (c: Map<BuildingKind, number>) => void): DesireParts {
    const p = centreOf(b), perks = perksAt(p, near);
    cover?.(perks.cover);
    // (the nearest of each kind, faded by its distance)
    const within = (list: V2[] | undefined, r: number) => nearest(list, r, p);
    return {
      base: b.kind === 'house' ? 62 : 58,
      pollution: -55 * Math.min(1, this.pollutionAt(p)),
      ground: -20 * Math.min(1, this.groundAt(p)),
      noise: -14 * Math.min(1, this.noiseAt(p)),
      traffic: b.access ? streetTrafficPoints(inp.segVolume.get(b.access.seg) ?? 0, this.lengthOf(b.access.seg)) : 0,
      commute: commutePoints(inp.avgTrip),
      amenities: tenth(within(near.shops, AMENITIES.shop.within) * AMENITIES.shop.points + within(near.schools, AMENITIES.school.within) * AMENITIES.school.points
        + within(near.primaries, AMENITIES.primary.within) * AMENITIES.primary.points + within(near.colleges, AMENITIES.college.within) * AMENITIES.college.points),
      services: perks.services,
      leisure: perks.leisure,
      utilities: -35 * (1 - this.coverageAt(p)) - 12 * (1 - this.coverageAt(p, 'sewage')),
    };
  }

  /**
   * In the shared region, each town's commute is its own residents' (from `homeTrips`, the sim's last trip
   * per home), so a town isn't scored on downtown's traffic or a neighbour's. Towns with too few trips
   * measured yet, and land nobody holds, use the region's average.
   */
  private townTrips(inp: { avgTrip: number; homeTrips?: Map<number, number> }): (b: Building) => number {
    const plots = this.world.plots, trips = inp.homeTrips;
    // (smoothed over the hours: the last trip from each home is the evening's errand at night and the commute in
    // the morning, and a town's desirability shouldn't swing ten points between the two)
    const smooth = (key: string, v: number) => { const was = this.tripEma.get(key), now = was === undefined ? v : was + TRIP_EMA * (v - was); this.tripEma.set(key, now); return now; };
    const region = smooth('', inp.avgTrip);
    if (!plots || !trips) return () => region;
    const by = new Map<string, [number, number]>();
    for (const b of this.world.buildings.values()) {
      const t = trips.get(b.id);
      if (t === undefined || !isHome(b.kind)) continue;
      const who = plots.ownerAt(centreOf(b));
      if (!who) continue;
      const a = by.get(who) ?? by.set(who, [0, 0]).get(who)!;
      a[0] += t; a[1]++;
    }
    const town = new Map([...by].filter(([, [, n]]) => n >= 10).map(([who, [t, n]]) => [who, smooth(`town:${who}`, t / n)]));
    return (b) => town.get(plots.ownerAt(centreOf(b)) ?? '') ?? region;
  }

  /** Where the things homes care about were at the last hour (for a home's card: see wealthyNeeds). */
  near: Near | null = null;

  /** Each town's average trip (and the region's, under ''), smoothed from hour to hour (see townTrips). */
  private tripEma = new Map<string, number>();

  /** One game hour: survey the map, score every home, let some households move up or down a band, and see how the farms are doing. */
  hour(inp: { segVolume: Map<number, number>; avgTrip: number; homeTrips?: Map<number, number> }): void {
    this.survey(inp.segVolume);
    const tripOf = this.townTrips(inp);
    const all = [...this.world.buildings.values()];
    const near = (this.near = nearOf(all));
    const bands = [0, 0, 0];
    let sum = 0, homes = 0, people = 0;
    const avg: Record<string, number> = {};
    const plots = this.world.plots, byTown = new Map<string, Record<string, number>>();
    const homeParts = new Map<number, Int16Array>();
    for (const b of all) {
      if (b.kind === 'farm') { const c = centreOf(b); b.harvest = harvest(farmWater(this, c), this.groundAt(c)); continue; }
      if (!isHome(b.kind)) continue;
      let cover: Map<BuildingKind, number> | undefined;
      const parts = this.parts(b, { segVolume: inp.segVolume, avgTrip: tripOf(b) }, near, (c) => { cover = c; });
      const d = Math.max(0, Math.min(100, Object.values(parts).reduce((a, x) => a + x, 0)));
      b.desire = Math.round(d);
      const at = centreOf(b);
      homeParts.set(b.id, Int16Array.from([...DESIRE_KEYS.map((k) => parts[k]), ...SHORT_KEYS.map((u) => 100 * (1 - this.coverageAt(at, u)))], (v) => Math.round(v * 10)));
      for (const [k, v] of Object.entries(parts)) avg[k] = (avg[k] ?? 0) + v * b.households;
      avg.total = (avg.total ?? 0) + d * b.households;
      const who = plots ? plots.ownerAt(centreOf(b)) ?? '' : '';
      const t = byTown.get(who) ?? byTown.set(who, { households: 0, total: 0 }).get(who)!;
      for (const [k, v] of Object.entries(parts)) t[k] = (t[k] ?? 0) + v * b.households;
      t.total += d * b.households; t.households += b.households;
      people += b.households;
      let band = b.wealth ?? 1;
      // Households don't all move at once: a few homes change hands each hour, one band at a time.
      const roll = this.rnd();
      let target = d >= BAND_AT[1] ? 2 : d >= BAND_AT[0] ? 1 : 0, chance = MOVE;
      if (target === 2) {
        // High income also wants its services: all of them to move in, all but one to stay (and leaves slowly).
        const met = wealthyNeeds(at, near, cover!).filter((n) => n.ok).length;
        if (met < (band === 2 ? WEALTHY_KEEP : WEALTHY_NEEDS.length)) { target = 1; if (band === 2) chance = WEALTHY_LEAVE; }
      }
      if (roll < chance && target !== band) band += target > band ? 1 : -1;
      b.wealth = band as 0 | 1 | 2;
      bands[band] += b.households;
      sum += d; homes++;
    }
    this.bands = bands;
    this.homeParts = homeParts;
    this.towns = new Map([...byTown].filter(([, t]) => t.households > 0).map(([who, { households, total, ...parts }]) =>
      [who, { households, desire: total / households, parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v / households])) as unknown as DesireParts }]));
    this.desirability = homes ? sum / homes : 60;
    // What the average household's surroundings come to (the desirability the map views show), for approval.
    if (people) {
      const parts = Object.fromEntries(Object.entries(avg).filter(([k]) => k !== 'total').map(([k, v]) => [k, v / people])) as unknown as DesireParts;
      this.world.economy.homes = { desire: avg.total / people, parts };
    } else this.world.economy.homes = null;
  }
}
