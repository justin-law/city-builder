import { bez, cubicLength } from '../net/geometry';
import { centreOf, isHome, isIndustry, isShop } from './buildings';
import type { World } from './world';
import { ZONE_ORDER, type ZoneId } from './zoning';

/** Residential, commercial, office, industrial. */
export type Rcio = { r: number; c: number; o: number; i: number };
const ZONE_GROUP: Record<ZoneId, keyof Rcio> = { 'res-low': 'r', 'res-med': 'r', 'res-high': 'r', 'res-tower': 'r', 'com-low': 'c', 'com-med': 'c', 'com-high': 'c', 'com-tower': 'c', office: 'o', industrial: 'i', farm: 'i' };

/** One player's town in figures (what goals, the interface and the server all read). */
export interface Town {
  plots: number;
  households: number;
  jobs: number;
  shops: number;
  /** Average desirability of its homes, 0 to 100: how happy the residents are with where they live. */
  desire: number;
  /** High-income households. */
  high: number;
  routes: number;
  /** How well traffic moves on its roads: average speed as a share of the limit, 0 to 100, weighted by traffic. Null until measured. */
  flow: number | null;
  /** Metres of road frontage zoned for each kind (both sides count). */
  zoned: Rcio;
  /** Buildings of each kind standing on its land. */
  built: Rcio;
}

/** One road direction's traffic: the segment, speed as a share of its limit (0 to 1), and how many cars use it. */
export interface EdgeFlow { seg: number; ratio: number; cars: number }

const empty = (): Town => ({ plots: 0, households: 0, jobs: 0, shops: 0, desire: 0, high: 0, routes: 0, flow: null, zoned: { r: 0, c: 0, o: 0, i: 0 }, built: { r: 0, c: 0, o: 0, i: 0 } });

/**
 * The figures for every town in the shared region. Buildings, zoning and bus
 * routes are counted from the world when asked; traffic flow comes from the
 * simulation, whichever side runs it (the server, or the browser's worker
 * alone), through `measureFlow` once a game hour.
 */
export class CityStats {
  /** Per town: traffic-weighted sum of speed ratios, and the weight (both fading with each measurement). */
  private flows = new Map<string, [number, number]>();
  /** Whose land each road segment's middle is on, for the network version and plot holdings it was worked out for. */
  private segOwner = new Map<number, string | undefined>();
  private segOwnerFor = '';

  constructor(private readonly world: World) {}

  private ownerOfSeg(seg: number): string | undefined {
    const w = this.world;
    const key = `${w.net.version}:${w.plots?.revision ?? 0}`;
    if (this.segOwnerFor !== key) { this.segOwner.clear(); this.segOwnerFor = key; }
    if (this.segOwner.has(seg)) return this.segOwner.get(seg);
    const s = w.net.segs.get(seg), who = s && w.plots ? w.plots.ownerAt(bez(w.net.cubic(s), 0.5)) : undefined;
    this.segOwner.set(seg, who);
    return who;
  }

  /**
   * Add a measurement of how traffic flows on each town's roads. Measurements
   * are weighted by the cars on the road, and older ones fade by `keep` each
   * time, so the figure is a running average in which rush hour counts and an
   * empty road at 3 a.m. hardly does. Roads nobody owns count for nobody.
   */
  measureFlow(edges: Iterable<EdgeFlow>, keep = 0.75): void {
    for (const a of this.flows.values()) { a[0] *= keep; a[1] *= keep; }
    for (const e of edges) {
      const who = this.ownerOfSeg(e.seg);
      if (!who) continue;
      const a = this.flows.get(who) ?? this.flows.set(who, [0, 0]).get(who)!;
      const cars = Math.max(0, e.cars);
      a[0] += Math.max(0, Math.min(1, e.ratio)) * cars; a[1] += cars;
    }
  }

  /** A town's traffic flow, 0 to 100 (100 if its roads have been empty), or null before its roads were measured. */
  flowOf(player: string): number | null {
    const a = this.flows.get(player);
    return !a ? null : a[1] > 0.05 ? Math.round((a[0] / a[1]) * 100) : 100;
  }

  /** One player's town. */
  town(player: string): Town {
    return this.towns([player]).get(player)!;
  }

  /** Several towns at once, in one pass over the map. */
  towns(players: Iterable<string>): Map<string, Town> {
    const out = new Map<string, Town>();
    for (const p of players) out.set(p, empty());
    const w = this.world, plots = w.plots;
    if (!plots) return out;
    for (const who of plots.owner.values()) { const t = out.get(who); if (t) t.plots++; }
    const homes = new Map<string, [number, number]>();
    for (const b of w.buildings.values()) {
      const who = plots.ownerAt(centreOf(b)), t = who !== undefined ? out.get(who) : undefined;
      if (!t) continue;
      t.households += b.households; t.jobs += b.jobs;
      if (isShop(b.kind)) { t.shops++; t.built.c++; }
      else if (isHome(b.kind)) {
        t.built.r++;
        const h = homes.get(who!) ?? homes.set(who!, [0, 0]).get(who!)!;
        // (weighted by households, like approval's surroundings part: a tower block counts for more than a cottage)
        const n = Math.max(b.households, 0.01);
        h[0] += (b.desire ?? 60) * n; h[1] += n;
        if (b.wealth === 2) t.high += b.households;
      } else if (isIndustry(b.kind)) t.built.i++;
      else if (b.kind === 'office' || b.kind === 'smalloffice' || b.kind === 'tower') t.built.o++;
    }
    for (const [who, [sum, n]] of homes) out.get(who)!.desire = n ? Math.round(sum / n) : 0;
    for (const s of w.net.segs.values()) {
      if (!s.zones) continue;
      const t = out.get(this.ownerOfSeg(s.id) ?? '');
      if (!t) continue;
      const len = cubicLength(w.net.cubic(s));
      for (const z of [s.zones.l, s.zones.r]) if (z && ZONE_ORDER.includes(z as ZoneId)) t.zoned[ZONE_GROUP[z as ZoneId]] += Math.round(len);
    }
    for (const r of w.routes) { const t = out.get(r.owner ?? 'local'); if (t) t.routes++; }
    for (const [who, t] of out) t.flow = this.flowOf(who);
    return out;
  }
}
