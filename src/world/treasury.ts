import { centreOf } from './buildings';
import { cubicLength } from '../net/geometry';
import { ROAD_TYPES } from '../net/roadTypes';
import { buildingTax, cropMarket, RATES, upkeep } from './economy';
import { MONEY } from './plots';
import type { World } from './world';

/** A player's money coming in and going out, in dollars per game day at single-player rates. */
export interface Flow { property: number; sales: number; fares: number; upkeep: number; utilities: number; transit: number }
const noFlow = (): Flow => ({ property: 0, sales: 0, fares: 0, upkeep: 0, utilities: 0, transit: 0 });
export const flowNet = (f: Flow) => f.property + f.sales + f.fares - f.upkeep - f.utilities - f.transit;
/** One real hour of a flow, in the dollars a player sees (a game day is 96 real minutes; see MONEY.pace). */
export const perRealHour = (perDay: number) => perDay * (3600 * 15 / 86400) * MONEY.pace;

/**
 * The books of the shared region: who earns and pays what.
 *
 * - Property tax comes from the buildings on your plots, sales tax from the
 *   customers of the shops on them.
 * - You keep up the roads on your plots (the shared roads are free) and run
 *   the utilities on them, whoever they serve.
 * - A bus route is paid for, and its fares collected, by whoever opened it.
 *
 * A town goes on earning for MONEY.idleSeconds after its mayor leaves; then
 * its books freeze (no income, no costs) until they come back.
 */
export class Treasury {
  flows = new Map<string, Flow>();
  private sinceSteady = Infinity;
  private lastVisits = new Map<number, number>();
  private lastRides = new Map<number, number>();

  constructor(private readonly world: World) {}

  /** The steady part of everyone's flow: taxes, upkeep, running costs. */
  private steady(): void {
    const w = this.world, plots = w.plots!;
    const next = new Map<string, Flow>();
    const of = (who: string) => next.get(who) ?? next.set(who, noFlow()).get(who)!;
    for (const who of new Set(plots.owner.values())) of(who);
    const market = cropMarket(w.buildings.values());
    for (const b of w.buildings.values()) {
      const who = plots.ownerAt(centreOf(b));
      if (!who) continue;
      const f = of(who);
      f.property += buildingTax(b, market);
      f.utilities += upkeep(b);
    }
    for (const s of w.net.segs.values()) {
      const mid = w.net.pointAt(s, 0.5);
      const holder = plots.shared(mid) ? undefined : plots.ownerAt(mid);
      if (!holder) continue;
      // (a highway another mayor ran across this land is theirs to keep up, not the holder's)
      const who = s.owner && s.owner !== holder && (s.type === 'highway' || s.type === 'ramp') ? s.owner : holder;
      const lvl = (w.net.nodes.get(s.a)!.level + w.net.nodes.get(s.b)!.level) / 2;
      of(who).upkeep += cubicLength(w.net.cubic(s)) * s.lanes * (ROAD_TYPES[s.type].oneWay ? 1 : 2) * RATES.upkeep * (1 + lvl * 1.5);
    }
    for (const r of w.routes) if (r.owner) of(r.owner).transit += r.buses * (r.metro ? RATES.metroPerDay : r.tram ? RATES.tramPerDay : RATES.busPerDay);
    // Sales and fares are measured as they happen: carry the running estimates over.
    for (const [who, f] of next) { const old = this.flows.get(who); if (old) { f.sales = old.sales; f.fares = old.fares; } }
    this.flows = next;
  }

  /**
   * Move the books on: `dtGame` game seconds and `dtReal` real seconds have passed.
   * `visits` are customer counts per building so far, `rides` bus rides per route so far.
   */
  step(dtGame: number, dtReal: number, online: Set<string>, visits: Iterable<[number, number]> = [], rides: Iterable<[number, number]> = []): void {
    const w = this.world, plots = w.plots;
    if (!plots || dtGame <= 0) return;
    this.sinceSteady += dtGame;
    if (this.sinceSteady > 600 || this.steadyVersion !== w.version) { this.steady(); this.sinceSteady = 0; this.steadyVersion = w.version; }
    const days = dtGame / 86400;
    // What happened since last time: customers and bus rides.
    const sales = new Map<string, number>(), fares = new Map<string, number>();
    for (const [id, v] of visits) {
      const last = this.lastVisits.get(id) ?? v; // (the first count we see is where we start from)
      this.lastVisits.set(id, v);
      const d = v >= last ? v - last : v; // counts restart when the simulation is given a new world
      const b = d ? w.buildings.get(id) : undefined;
      const who = b && RATES.sales[b.kind] ? plots.ownerAt(centreOf(b)) : undefined;
      if (who) sales.set(who, (sales.get(who) ?? 0) + d * RATES.sales[b!.kind]);
    }
    for (const [id, v] of rides) {
      const last = this.lastRides.get(id) ?? v;
      this.lastRides.set(id, v);
      const who = w.routes.find((r) => r.id === id)?.owner;
      if (who && v > last) fares.set(who, (fares.get(who) ?? 0) + (v - last) * RATES.fare);
    }
    // (buildings and lines gone are forgotten: a city that keeps rebuilding would otherwise keep every id it ever had)
    if (this.lastVisits.size > 2 * w.buildings.size + 1000) for (const id of this.lastVisits.keys()) if (!w.buildings.has(id)) this.lastVisits.delete(id);
    if (this.lastRides.size > 2 * w.routes.length + 100) for (const id of this.lastRides.keys()) if (!w.routes.some((r) => r.id === id)) this.lastRides.delete(id);
    const blend = Math.min(1, dtGame / 7200); // the estimates settle over a couple of game hours
    for (const [who, f] of this.flows) {
      const s = sales.get(who) ?? 0, fa = fares.get(who) ?? 0;
      f.sales += (s / days - f.sales) * blend;
      f.fares += (fa / days - f.fares) * blend;
      const gain = ((f.property - f.upkeep - f.utilities - f.transit) * days + s + fa) * MONEY.pace;
      if (online.has(who)) { plots.pay(who, gain); continue; }
      const a = plots.away.get(who) ?? plots.away.set(who, { seconds: 0, earned: 0 }).get(who)!;
      if (a.seconds >= MONEY.idleSeconds) continue;
      const share = Math.min(1, (MONEY.idleSeconds - a.seconds) / Math.max(dtReal, 1e-6));
      a.seconds += dtReal;
      a.earned += gain * share;
      plots.pay(who, gain * share);
    }
  }
  private steadyVersion = -1;

  /** A player is back: what their town made while they were away (and the count starts again). */
  returned(player: string): number {
    const a = this.world.plots?.away.get(player);
    this.world.plots?.away.delete(player);
    return a?.earned ?? 0;
  }

  flowOf(player: string): Flow {
    return this.flows.get(player) ?? noFlow();
  }
}
