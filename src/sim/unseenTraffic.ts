import type { LaneGraph } from '../net/lanes';

// Traffic nobody is looking at (see TrafficSim.setLookers). Nobody can see a car more than a few km from every
// player, so it needn't be worked out ten times a second: it is stepped every UNSEEN.every ticks, over all the time
// since its last step, so a far trip takes as long as a near one and its metres, fuel and fares add up the same.
//
// The world is divided up by junction: a road belongs to the junction at its far end, and everything that has to
// agree (the cars coming up to a junction, those in it, its signals, who gives way) steps on the same tick. Junctions
// take turns, so each tick has about the same work in it instead of every eighth having all of it.

export const UNSEEN = {
  /** Ticks between steps of a car nobody is near (a power of two: see the phases). */
  every: 8,
  /** How far beyond a player's view traffic is still worked out in full (metres). */
  reach: 1500,
  /** Cells the near area is marked in (metres): it changes when a player crosses into another one. */
  cell: 500,
  /** Parked vehicles are looked through this many ticks' worth at a time (a departure can wait a third of a second). */
  scanTicks: 4,
  /** Route search per tick: junctions looked at. The rest of the departures wait their turn. */
  searchWork: 4000,
  /** How long a route found is good for (simulated seconds): the jams it went round will have moved. (Two minutes
   * was too long: far cars drove into jams that had formed since, and a day's trips fell 4%.) */
  routeLife: 30,
} as const;

export interface Looker {
  x: number;
  y: number;
  /** How far the view reaches from there (metres). */
  r?: number;
}

/** A route found recently: from one road to another, it is the same whichever building on them the trip is between. */
export interface CachedRoute {
  route: Int32Array;
  start: number;
  goal: number;
}

const hash = (x: number) => {
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  return (x ^ (x >>> 13)) >>> 0;
};

export class UnseenTraffic {
  /** Whether anyone has said who is looking. Until then (a game on one machine, the tests) everything steps every tick. */
  active = false;
  /** Per lane piece: someone is near it, and the tick (of `every`) it steps on if not. */
  near = new Uint8Array(0);
  phase = new Uint8Array(0);
  /** Per vehicle: when it last stepped (simulated seconds). Per junction: when its signals last did. */
  last = new Float64Array(0);
  signalLast = new Float64Array(0);
  /** Junctions someone is near, and the others by the tick they step on. */
  nearJunctions = new Int32Array(0);
  farJunctions: Int32Array[] = [];
  routeHits = 0;
  routeMisses = 0;

  private g: LaneGraph | null = null;
  private vehicles: readonly string[] | null = null;
  private lookers: Looker[] = [];
  private lookersKey = '';
  private stale = true;
  /** Per piece: where it starts and ends. Per junction: where it is. */
  private pieceEnds = new Float32Array(0);
  private routes = new Map<number, CachedRoute>();
  private routesBorn = 0;
  /** The time of the step before the one now being taken (what a vehicle new to the numbering last stepped at). */
  private lastPrepared = 0;

  /** Who is looking (null: nobody has said, so everything is worked out in full; empty: nobody is). */
  setLookers(lookers: Looker[] | null): void {
    this.active = !!lookers;
    if (!lookers) return;
    // (the near area is marked in cells, so it needs doing again only when someone crosses into another cell)
    const c = UNSEEN.cell;
    let key = '';
    for (const l of lookers) key += `${Math.floor(l.x / c)},${Math.floor(l.y / c)},${Math.ceil((l.r ?? 0) / c)};`;
    if (key === this.lookersKey) return;
    this.lookersKey = key;
    this.lookers = lookers;
    this.stale = true;
  }

  /** At the start of a step: catch up with a change of roads, of vehicles, or of who is looking. */
  prepare(g: LaneGraph, vehicles: readonly string[], now: number, dt: number): void {
    if (g !== this.g) {
      this.g = g;
      this.phasesOf(g);
      this.signalLast = new Float64Array(g.junctions.length).fill(now - dt);
      this.routes.clear();
      this.stale = true;
    }
    if (vehicles !== this.vehicles) {
      // (renumbered: one step's worth at most of a far car's time is lost, each time the world changes)
      this.vehicles = vehicles;
      this.last = new Float64Array(vehicles.length).fill(now - dt);
      this.routes.clear();
    }
    if (this.stale) this.markNear(g);
    this.lastPrepared = now - dt;
    if (now - this.routesBorn >= UNSEEN.routeLife) { this.routes.clear(); this.routesBorn = now; }
  }

  private phasesOf(g: LaneGraph): void {
    const P = g.pieces, every = UNSEEN.every;
    this.near = new Uint8Array(P.length);
    this.phase = new Uint8Array(P.length);
    this.pieceEnds = new Float32Array(P.length * 4);
    // (by the junction's node, so a junction keeps its turn when the roads are rebuilt elsewhere)
    const turn = g.junctions.map((J) => hash(J.node) % every);
    P.forEach((p, k) => {
      const j = p.kind === 1 ? p.junction : p.out.length ? P[p.out[0]].junction : -1;
      this.phase[k] = j >= 0 ? turn[j] : hash(p.edge) % every;
      const e = p.x.length - 1;
      this.pieceEnds.set([p.x[0], p.y[0], p.x[e], p.y[e]], k * 4);
    });
    this.farJunctions = Array.from({ length: every }, () => new Int32Array(0));
  }

  /** The vehicles were put in a new order (TrafficSim.renumber): each keeps the time of its last step. */
  renumber(vehicles: readonly string[], oldOf: Int32Array): void {
    if (!this.active || !this.vehicles) return;
    const was = this.last, now = new Float64Array(vehicles.length).fill(this.lastPrepared);
    for (let i = 0; i < oldOf.length; i++) if (oldOf[i] >= 0 && oldOf[i] < was.length) now[i] = was[oldOf[i]];
    this.last = now;
    this.vehicles = vehicles;
  }

  private markNear(g: LaneGraph): void {
    this.stale = false;
    const c = UNSEEN.cell, cells = new Set<number>();
    const cellKey = (x: number, y: number) => Math.floor(x / c) * 1_000_000 + Math.floor(y / c);
    for (const l of this.lookers) {
      const r = (l.r ?? 0) + UNSEEN.reach, cx = Math.floor(l.x / c), cy = Math.floor(l.y / c), n = Math.ceil(r / c);
      for (let dx = -n; dx <= n; dx++) for (let dy = -n; dy <= n; dy++) if (dx * dx + dy * dy <= (n + 1) * (n + 1)) cells.add((cx + dx) * 1_000_000 + cy + dy);
    }
    const P = g.pieces, E = this.pieceEnds, near = this.near;
    const jNear = new Uint8Array(g.junctions.length), nearList: number[] = [], far: number[][] = Array.from({ length: UNSEEN.every }, () => []);
    g.junctions.forEach((J, j) => {
      if (cells.has(cellKey(J.x, J.y))) { jNear[j] = 1; nearList.push(j); }
      else far[hash(J.node) % UNSEEN.every].push(j);
    });
    for (let k = 0; k < P.length; k++) {
      const p = P[k], j = p.kind === 1 ? p.junction : p.out.length ? P[p.out[0]].junction : -1;
      // (a road counts by its junction, or by either end if someone is near that: a long one can reach well past its junction's cell)
      near[k] = (j >= 0 && jNear[j]) || cells.has(cellKey(E[k * 4], E[k * 4 + 1])) || cells.has(cellKey(E[k * 4 + 2], E[k * 4 + 3])) ? 1 : 0;
    }
    this.nearJunctions = Int32Array.from(nearList);
    this.farJunctions = far.map((l) => Int32Array.from(l));
  }

  /** The route between two roads, if one was found recently. */
  route(key: number): CachedRoute | undefined {
    const r = this.routes.get(key);
    if (r) this.routeHits++; else this.routeMisses++;
    return r;
  }

  keepRoute(key: number, r: CachedRoute): void {
    this.routes.set(key, r);
  }
}
