import { MAP_HALF } from '../config';
import { bez, cubicLength, type V2 } from '../net/geometry';
import { type Building, type BuildingKind, centreOf, isHome, isUtility } from './buildings';
import type { World } from './world';

/**
 * What makes a place good or bad to live in, worked out once a game hour:
 *
 * - pollution: a coarse field over the map, fed by industry, power plants,
 *   landfills and busy highways, and carried downwind (the wind blows east);
 * - utilities: power, water and waste capacity against what the city needs
 *   (only in the shared region; elsewhere they are taken as given);
 * - desirability of every home, from pollution, traffic on its street, the
 *   commute, shops and schools nearby, services and leisure in reach
 *   (police, fire, a hospital; parks, sport, entertainment), and utilities;
 * - income: each home is low, middle or high income, and drifts towards the
 *   band its desirability supports. Richer homes pay more property tax.
 */
export const POLL_CELL = 100;
const GN = Math.ceil((MAP_HALF * 2) / POLL_CELL);

/** How far the wind carries a plume east of its source, as a share of its radius. */
const DRIFT = 0.45;
/** Pollution sources: strength at the source, and reach in metres. */
const SOURCES: Partial<Record<BuildingKind, [number, number]>> = { factory: [1, 700], warehouse: [0.3, 380], power: [1.2, 900], landfill: [0.9, 600] };

export type Utility = 'power' | 'water' | 'waste';
export const UTILITIES: Record<Utility, { name: string; kind: BuildingKind; capacity: number }> = {
  power: { name: 'Power', kind: 'power', capacity: 6000 },
  water: { name: 'Water', kind: 'waterworks', capacity: 6000 },
  waste: { name: 'Waste', kind: 'landfill', capacity: 5000 },
};
/** What a building draws on each utility: a household is one unit, four jobs are one. */
const units = (b: Building) => (isUtility(b.kind) ? 0 : b.households + b.jobs / 4);

export const BANDS = ['Low income', 'Middle income', 'High income'] as const;
/** Property tax multiplier by income band. */
export const BAND_TAX = [0.6, 1, 1.9];
/** Desirability a home needs to hold the middle and the high band. */
const BAND_AT = [42, 68];

/** How a survey apportions blame for pollution: how many groups there are (0 = nobody's), and which one a place or a road belongs to. */
export interface Blame { groups: number; ofPoint(p: V2): number; ofSeg?(seg: number): number }

export interface DesireParts { base: number; pollution: number; traffic: number; commute: number; amenities: number; services: number; leisure: number; utilities: number }

/**
 * What a home gains from having something within reach: points of desirability, and how near it has to be
 * (metres). One of each kind counts, and each group has a ceiling, so a town wants a bit of everything, not
 * five parks. A stadium is good to have in town and bad to have next door.
 */
export type Perk = 'services' | 'leisure';
export const PERKS: Partial<Record<BuildingKind, { group: Perk; points: number; within: number; label: string; beside?: { points: number; within: number } }>> = {
  police: { group: 'services', points: 3, within: 1500, label: 'Police station' },
  fire: { group: 'services', points: 3, within: 1500, label: 'Fire station' },
  hospital: { group: 'services', points: 5, within: 2500, label: 'Hospital' },
  cemetery: { group: 'services', points: 1, within: 500, label: 'Cemetery (quiet neighbours)' },
  park: { group: 'leisure', points: 5, within: 400, label: 'Park' },
  sportsfield: { group: 'leisure', points: 4, within: 900, label: 'Sports fields' },
  cinema: { group: 'leisure', points: 3, within: 1200, label: 'Cinema' },
  amusement: { group: 'leisure', points: 4, within: 2000, label: 'Amusement park' },
  stadium: { group: 'leisure', points: 4, within: 2500, label: 'Stadium', beside: { points: -6, within: 300 } },
};
export const PERK_CAP: Record<Perk, number> = { services: 10, leisure: 12 };
export type Near = { shops: V2[]; schools: V2[]; perks?: Map<BuildingKind, V2[]> };

/** Where the things homes care about are (for scoring many homes against the same map). */
export function nearOf(buildings: Iterable<Building>): Near {
  const near: Required<Near> = { shops: [], schools: [], perks: new Map() };
  for (const b of buildings) {
    if (b.kind === 'megamart' || b.kind === 'strip' || b.kind === 'shops' || b.kind === 'storefront') near.shops.push(centreOf(b));
    else if (b.kind === 'school') near.schools.push(centreOf(b));
    else if (PERKS[b.kind]) (near.perks.get(b.kind) ?? near.perks.set(b.kind, []).get(b.kind)!).push(centreOf(b));
  }
  return near;
}

/** The services and leisure a home at p has in reach: each one's label and points, and the two totals (capped). */
export function perksAt(p: V2, near: Near): { list: { label: string; points: number }[]; services: number; leisure: number } {
  const list: { label: string; points: number }[] = [], sum = { services: 0, leisure: 0 };
  let beside = 0;
  for (const [kind, at] of near.perks ?? []) {
    const perk = PERKS[kind]!;
    let d = Infinity;
    for (const q of at) d = Math.min(d, Math.hypot(q.x - p.x, q.y - p.y));
    if (d < perk.within) { sum[perk.group] += perk.points; list.push({ label: perk.label, points: perk.points }); }
    if (perk.beside && d < perk.beside.within) { beside += perk.beside.points; list.push({ label: `${perk.label} next door (noise, crowds)`, points: perk.beside.points }); }
  }
  return { list, services: Math.min(PERK_CAP.services, sum.services), leisure: Math.min(PERK_CAP.leisure, sum.leisure) + beside };
}

export class Living {
  readonly pollution = new Float32Array(GN * GN);
  /** Supply and demand per utility, in household units. */
  utilities: Record<Utility, { supply: number; demand: number }> = { power: { supply: 0, demand: 0 }, water: { supply: 0, demand: 0 }, waste: { supply: 0, demand: 0 } };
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

  constructor(private readonly world: World) {}

  private rnd(): number {
    this.rng = (this.rng * 1664525 + 1013904223) >>> 0;
    return this.rng / 4294967296;
  }

  /** Pollution at a point, 0 (clean) to about 1 (next to a factory) and beyond. */
  pollutionAt(p: V2): number {
    const i = Math.floor((p.x + MAP_HALF) / POLL_CELL), j = Math.floor((p.y + MAP_HALF) / POLL_CELL);
    return i < 0 || j < 0 || i >= GN || j >= GN ? 0 : this.pollution[j * GN + i];
  }

  /** Share of demand met, 0 to 1, for one utility or the worst of the three. Outside the shared region utilities are taken as given. */
  coverage(u?: Utility): number {
    if (!this.world.plots) return 1;
    const one = (k: Utility) => (this.utilities[k].demand > 0 ? Math.min(1, this.utilities[k].supply / this.utilities[k].demand) : 1);
    return u ? one(u) : Math.min(one('power'), one('water'), one('waste'));
  }

  private stamp(x: number, y: number, strength: number, radius: number, group = 0): void {
    const part = this.shares?.[group];
    // The plume leans east: its centre sits downwind of the source.
    const cx = x + radius * DRIFT, r = radius * 1.15;
    const i0 = Math.max(0, Math.floor((cx - r + MAP_HALF) / POLL_CELL)), i1 = Math.min(GN - 1, Math.floor((cx + r + MAP_HALF) / POLL_CELL));
    const j0 = Math.max(0, Math.floor((y - r + MAP_HALF) / POLL_CELL)), j1 = Math.min(GN - 1, Math.floor((y + r + MAP_HALF) / POLL_CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = -MAP_HALF + (i + 0.5) * POLL_CELL, py = -MAP_HALF + (j + 0.5) * POLL_CELL;
      // Distance to the nearer of the source and the plume centre, so the air is foul at the gate too.
      const d = Math.min(Math.hypot(px - x, py - y), Math.hypot(px - cx, py - y) * 0.85);
      if (d >= r) continue;
      const add = strength * (1 - d / r) ** 2;
      this.pollution[j * GN + i] += add;
      if (part) part[j * GN + i] += add;
    }
  }

  /** Recompute pollution and utilities from what stands on the map. `segVolume`: cars on each road now. */
  survey(segVolume: Map<number, number>, who?: Blame): void {
    const w = this.world;
    this.pollution.fill(0);
    this.shares = who ? Array.from({ length: who.groups }, () => new Float32Array(GN * GN)) : null;
    for (const u of Object.values(this.utilities)) { u.supply = 0; u.demand = 0; }
    for (const b of w.buildings.values()) {
      const src = SOURCES[b.kind];
      if (src) this.stamp(b.ox + b.vx * b.d / 2, b.oy + b.vy * b.d / 2, src[0], src[1], who?.ofPoint(centreOf(b)) ?? 0);
      const n = units(b);
      for (const [k, u] of Object.entries(UTILITIES) as [Utility, (typeof UTILITIES)[Utility]][]) {
        this.utilities[k].demand += n;
        if (b.kind === u.kind) this.utilities[k].supply += u.capacity;
      }
    }
    // Highways and ramps: exhaust and noise along the road, worse with traffic.
    for (const s of w.net.segs.values()) {
      if (s.type !== 'highway' && s.type !== 'ramp') continue;
      const c = w.net.cubic(s), n = Math.max(1, Math.round(cubicLength(c) / 150));
      const strength = (s.type === 'highway' ? 0.16 : 0.08) + Math.min(0.3, (segVolume.get(s.id) ?? 0) * 0.02);
      const g = who?.ofSeg?.(s.id) ?? 0;
      for (let k = 0; k <= n; k++) { const p = bez(c, k / n); this.stamp(p.x, p.y, strength / 2, 260, g); }
    }
    // Whose it is: the group most of each cell's pollution comes from.
    if (this.shares) {
      const whose = (this.whose = new Uint8Array(GN * GN));
      for (let k = 0; k < whose.length; k++) {
        let best = 0;
        for (let g = 1; g < this.shares.length; g++) if (this.shares[g][k] > this.shares[best][k]) best = g;
        whose[k] = best;
      }
    } else this.whose = null;
    this.shares = null;
    this.version++;
  }

  /** What a home's desirability is made of (each part is points added to the total). */
  parts(b: Building, inp: { segVolume: Map<number, number>; avgTrip: number }, near: Near): DesireParts {
    const p = centreOf(b), perks = perksAt(p, near);
    const within = (list: V2[], r: number) => list.some((q) => Math.abs(q.x - p.x) < r && Math.abs(q.y - p.y) < r && Math.hypot(q.x - p.x, q.y - p.y) < r);
    return {
      base: b.kind === 'house' ? 62 : 58,
      pollution: -55 * Math.min(1, this.pollutionAt(p)),
      traffic: -Math.min(14, (inp.segVolume.get(b.access?.seg ?? -1) ?? 0) * 2),
      commute: Math.max(-15, Math.min(10, 10 - ((inp.avgTrip - 150) / 350) * 25)),
      amenities: (within(near.shops, 700) ? 6 : 0) + (within(near.schools, 1500) ? 6 : 0),
      services: perks.services,
      leisure: perks.leisure,
      utilities: -35 * (1 - this.coverage()),
    };
  }

  /** One game hour: survey the map, score every home, and let some households move up or down a band. */
  hour(inp: { segVolume: Map<number, number>; avgTrip: number }): void {
    this.survey(inp.segVolume);
    const all = [...this.world.buildings.values()];
    const near = nearOf(all);
    const bands = [0, 0, 0];
    let sum = 0, homes = 0;
    for (const b of all) {
      if (!isHome(b.kind)) continue;
      const parts = this.parts(b, inp, near);
      const d = Math.max(0, Math.min(100, parts.base + parts.pollution + parts.traffic + parts.commute + parts.amenities + parts.services + parts.leisure + parts.utilities));
      b.desire = Math.round(d);
      let band = b.wealth ?? 1;
      // Households don't all move at once: a few homes change hands each hour, one band at a time.
      if (this.rnd() < 0.15) {
        const target = d >= BAND_AT[1] ? 2 : d >= BAND_AT[0] ? 1 : 0;
        if (target !== band) band += target > band ? 1 : -1;
      }
      b.wealth = band as 0 | 1 | 2;
      bands[band] += b.households;
      sum += d; homes++;
    }
    this.bands = bands;
    this.desirability = homes ? sum / homes : 60;
  }
}
