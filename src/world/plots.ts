import { MAP_HALF } from '../config';
import { bez, cubicLength, type Cubic, type V2 } from '../net/geometry';
import type { RoadTypeId } from '../net/roadTypes';
import { waterDepth } from './water';
import type { ZoneId } from './zoning';

/**
 * Land in the shared region. The map is a grid of square plots. A player may
 * only build on plots they hold; what may be zoned on a plot depends on how far
 * it is from downtown; and anything done downtown costs influence, which is
 * earned by playing.
 *
 * Several players can hold land. The rules are always asked on behalf of one of
 * them (`me`): alone that is the only player; on the server it is whoever sent
 * the command being checked (see `as`).
 */
export const PLOT = 500;
const COLS = Math.round((MAP_HALF * 2) / PLOT);
/** The middle of downtown. It sits on a corner where four plots meet. */
export const DOWNTOWN: V2 = { x: -500, y: 0 };
/** Shared roads nobody owns run along these plot edges: avenues east-west and north-south through downtown, and the highway. */
export const SHARED = { ys: [0], xs: [DOWNTOWN.x, -2000] };

export type PlotClass = 'core' | 'inner' | 'suburb';
export const PLOT_CLASSES: Record<PlotClass, { name: string; blurb: string }> = {
  core: { name: 'Downtown', blurb: 'Any zone. Every change here costs influence.' },
  inner: { name: 'Inner ring', blurb: 'Up to medium density: houses, rowhouses, shops, offices, industry.' },
  suburb: { name: 'Suburb', blurb: 'Single-family homes; shops and industry on avenues and stroads only.' },
};
const CORE_R = 700, INNER_R = 2000;

/** Influence: what you start with, what an hour of play earns, and what things cost. */
export const INFLUENCE = { start: 30, perHour: 3, plot: 25, classFactor: { core: 3, inner: 2, suburb: 1 } as Record<PlotClass, number>, downtownChange: 2 };

export class Plots {
  /** The player the rules are being asked for. */
  me = 'local';
  /** Who holds each plot, and each player's influence. */
  owner = new Map<number, string>();
  private influences = new Map<string, number>();
  /** Plots `me` holds. */
  owned = new Set<number>();

  get influence(): number {
    return this.influences.get(this.me) ?? INFLUENCE.start;
  }
  set influence(v: number) {
    this.influences.set(this.me, v);
  }

  /** Ask the rules on behalf of this player from now on. */
  as(player: string): this {
    this.me = player;
    this.owned = new Set();
    for (const [k, who] of this.owner) if (who === player) this.owned.add(k);
    return this;
  }

  save() {
    for (const k of this.owned) this.owner.set(k, this.me); // (plots added to `owned` directly)
    return { me: this.me, owner: [...this.owner], influences: [...this.influences] };
  }

  load(o: ReturnType<Plots['save']> | { owned: number[]; influence: number }): void {
    if ('owned' in o) { // saves from before there were several players
      this.owner = new Map(o.owned.map((k) => [k, this.me]));
      this.influences = new Map([[this.me, o.influence]]);
    } else {
      this.owner = new Map(o.owner);
      this.influences = new Map(o.influences);
      this.me = o.me;
    }
    this.as(this.me);
  }

  /** The plot containing p, or -1 off the map. */
  at(p: V2): number {
    const i = Math.floor((p.x + MAP_HALF) / PLOT), j = Math.floor((p.y + MAP_HALF) / PLOT);
    return i < 0 || j < 0 || i >= COLS || j >= COLS ? -1 : j * COLS + i;
  }

  /** South-west corner of a plot. */
  corner(k: number): V2 {
    return { x: -MAP_HALF + (k % COLS) * PLOT, y: -MAP_HALF + Math.floor(k / COLS) * PLOT };
  }

  classOf(k: number): PlotClass {
    const c = this.corner(k), d = Math.hypot(c.x + PLOT / 2 - DOWNTOWN.x, c.y + PLOT / 2 - DOWNTOWN.y);
    return d < CORE_R ? 'core' : d < INNER_R ? 'inner' : 'suburb';
  }

  /** Is p on land this player holds? `pad` lets roads reach the shared road on the plot's edge. */
  owns(p: V2, pad = 0): boolean {
    if (!pad) return this.owned.has(this.at(p));
    for (const dx of [-pad, 0, pad]) for (const dy of [-pad, 0, pad]) if (this.owned.has(this.at({ x: p.x + dx, y: p.y + dy }))) return true;
    return false;
  }

  /** Is p on one of the shared roads' corridors? */
  shared(p: V2, within = 30): boolean {
    return SHARED.ys.some((y) => Math.abs(p.y - y) < within) || SHARED.xs.some((x) => Math.abs(p.x - x) < within);
  }

  // ------------------------------------------------------------ claiming

  /** Influence needed to claim plot k (the first plot is free). */
  claimCost(k: number): number {
    return this.owned.size ? INFLUENCE.plot * this.owned.size * INFLUENCE.classFactor[this.classOf(k)] : 0;
  }

  /** Why plot k can't be claimed, or null. */
  claimError(k: number): string | null {
    if (k < 0) return 'That is off the map.';
    if (this.owned.has(k)) return 'You already hold this plot.';
    if (this.owner.has(k)) return 'Another player holds this plot.';
    const c = this.corner(k);
    if (waterDepth(c.x + PLOT / 2, c.y + PLOT / 2) > 0) return 'That plot is under water.';
    // New land must touch land you hold, or a shared road.
    const i = k % COLS, j = Math.floor(k / COLS);
    const touches = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([di, dj]) => i + di >= 0 && i + di < COLS && j + dj >= 0 && j + dj < COLS && this.owned.has((j + dj) * COLS + i + di));
    const onRoad = SHARED.ys.some((y) => y >= c.y - 1 && y <= c.y + PLOT + 1) || SHARED.xs.some((x) => x >= c.x - 1 && x <= c.x + PLOT + 1);
    if (!touches && !onRoad) return 'A new plot has to touch one you hold, or one of the shared roads.';
    const cost = this.claimCost(k);
    if (cost > this.influence) return `Claiming this plot takes ${cost} influence; you have ${Math.floor(this.influence)}.`;
    return null;
  }

  claim(k: number): string | null {
    const err = this.claimError(k);
    if (err) return err;
    this.influence -= this.claimCost(k);
    this.owned.add(k);
    this.owner.set(k, this.me);
    return null;
  }

  // ------------------------------------------------------------ building rules

  /** Why a road along c can't be built by this player, or null. */
  roadError(c: Cubic): string | null {
    const n = Math.max(2, Math.ceil(cubicLength(c) / 10));
    for (let k = 0; k <= n; k++) if (!this.owns(bez(c, k / n), 15)) return this.owned.size ? 'That road leaves your land. Claim the plot first (Plots).' : 'You have no land yet. Claim a plot first (Plots).';
    return null;
  }

  /** Why something at p (a lot, a zone's frontage, a thing to bulldoze) is off limits, or null. */
  landError(p: V2): string | null {
    return this.owns(p) ? null : this.owned.size ? 'That is not your land. Claim the plot first (Plots).' : 'You have no land yet. Claim a plot first (Plots).';
  }

  /** Why this zone can't go on frontage at p, facing a road of this type, or null. */
  zoneError(p: V2, zone: ZoneId, road: RoadTypeId): string | null {
    const cls = this.classOf(this.at(p));
    if (cls === 'core') return null;
    const big = road === 'avenue' || road === 'stroad';
    const ok = cls === 'inner'
      ? zone !== 'res-high'
      : zone === 'res-low' || ((zone === 'commercial' || zone === 'industrial') && big);
    if (ok) return null;
    return cls === 'inner'
      ? 'The inner ring is zoned for medium density at most. Apartments belong downtown.'
      : zone === 'commercial' || zone === 'industrial'
        ? 'In the suburbs, shops and industry go on avenues and stroads.'
        : 'This far out it is single-family homes only.';
  }

  /** Pay for a change at p if it is downtown; returns why not, or null. `dry` only checks. */
  downtownFee(p: V2, dry = false): string | null {
    if (this.classOf(this.at(p)) !== 'core') return null;
    if (this.influence < INFLUENCE.downtownChange) return `Changing anything downtown takes ${INFLUENCE.downtownChange} influence; you have ${Math.floor(this.influence)}.`;
    if (!dry) this.influence -= INFLUENCE.downtownChange;
    return null;
  }

  /** May the city build by itself at p? On land somebody holds, and downtown (which fills itself in). */
  growOk(p: V2): boolean {
    const k = this.at(p);
    return k >= 0 && (this.owned.has(k) || this.owner.has(k) || this.classOf(k) === 'core');
  }

  /** One game hour of play, for the players who are playing. */
  hour(players: Iterable<string> = [this.me]): void {
    for (const p of players) this.influences.set(p, (this.influences.get(p) ?? INFLUENCE.start) + INFLUENCE.perHour);
  }

  /** Every plot index (for drawing the grid). */
  get count(): number {
    return COLS * COLS;
  }
}
