import { bigRoad, type ZoningRules } from './rules';
import { MAP_HALF } from '../config';
import { bez, cubicLength, tangent, type Cubic, type V2 } from '../net/geometry';
import type { RoadNetwork } from '../net/network';
import { hasAccess, type RoadTypeId } from '../net/roadTypes';
import { setZone, zoneOf, type ZoneId } from './zoning';
import { waterDepth } from './water';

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
/** Plots along each side of the map (it depends on the map: see maps.ts). */
const cols = () => Math.round((MAP_HALF * 2) / PLOT);
/** The middle of downtown. It sits on a corner where four plots meet. (Set by the map: see maps.ts.) */
export const DOWNTOWN: V2 = { x: -500, y: 0 };
/**
 * Shared roads nobody owns, as polylines: in the region, avenues east-west and north-south through downtown
 * along plot edges, and the highway; in New York, the regional avenues (nyc.ts). Set by the map (maps.ts).
 */
export const SHARED: { lines: V2[][] } = { lines: [] };
/** How far either side of a shared road's line still counts as the road (see Plots.shared). */
export const SHARED_CORRIDOR = 30;
/** What the shared roads are, for players: only these lines, never a road a player builds (even an avenue or a highway). */
export const SHARED_ROADS_ARE = 'the long avenues (and, in the region, the highway) that the map starts with';
/** Why a shared road can't be bulldozed. */
export const SHARED_ROAD_LOCKED = `That is a shared road, one of ${SHARED_ROADS_ARE}: nobody owns it, so nobody may remove it. Anyone may still change its lanes, make it one-way or set its junctions.`;
let sharedPlots: { key: string; plots: Set<number> } | null = null;
/** The region's shared roads: lines right across the map. */
export const regionSharedRoads = (): V2[][] => [
  [{ x: -MAP_HALF, y: 0 }, { x: MAP_HALF, y: 0 }],
  [{ x: DOWNTOWN.x, y: -MAP_HALF }, { x: DOWNTOWN.x, y: MAP_HALF }],
  [{ x: -2000, y: -MAP_HALF }, { x: -2000, y: MAP_HALF }],
];
SHARED.lines = regionSharedRoads();
/** Downtown and the inner ring reach this far from the middle of downtown (set by the map). */
export const RINGS = { core: 700, inner: 2000 };

/** How far p is from the nearest shared road. */
function sharedDistance(p: V2): number {
  let d = Infinity;
  for (const line of SHARED.lines) for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1], dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
    const t = L > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
    d = Math.min(d, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return d;
}

/** The plots a shared road touches (a road along a plot's edge touches the plots on both sides): where a new player may start. */
export function plotsOnSharedRoads(): Set<number> {
  const key = `${MAP_HALF}:${JSON.stringify(SHARED.lines)}`;
  if (sharedPlots?.key === key) return sharedPlots.plots;
  const n = cols(), plots = new Set<number>();
  for (const line of SHARED.lines) for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1], steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 20));
    for (let k = 0; k <= steps; k++) {
      const x = a.x + ((b.x - a.x) * k) / steps, y = a.y + ((b.y - a.y) * k) / steps;
      for (const dx of [-1, 1]) for (const dy of [-1, 1]) {
        const ci = Math.floor((x + dx + MAP_HALF) / PLOT), cj = Math.floor((y + dy + MAP_HALF) / PLOT);
        if (ci >= 0 && cj >= 0 && ci < n && cj < n) plots.add(cj * n + ci);
      }
    }
  }
  sharedPlots = { key, plots };
  return plots;
}

export type PlotClass = 'core' | 'inner' | 'suburb';
export const PLOT_CLASSES: Record<PlotClass, { name: string; blurb: string }> = {
  core: { name: 'Downtown', blurb: 'Any zone. Every change here costs influence.' },
  inner: { name: 'Inner ring', blurb: 'Any zone, on any road. Land here costs twice the influence of the suburbs.' },
  suburb: { name: 'Suburb', blurb: 'Any zone, on any road. The cheapest land.' },
};

/**
 * Cut every road with frontage where it crosses a plot border, so each piece
 * fronts one plot on each side. Zoning is per piece and side: without this, a
 * long shared avenue would be zoned (and built on) as one, past the land of
 * whoever zoned it. Safe to run again: pieces already cut are left alone.
 * Returns the number of cuts made.
 */
export function splitAtPlotBorders(net: RoadNetwork): number {
  let cuts = 0;
  // (rounded to the centimetre: a road running exactly along a border must not flicker from one side to the other)
  const cell = (v: number) => Math.floor((Math.round(v * 100) / 100 + MAP_HALF) / PLOT);
  for (const s of [...net.segs.values()]) {
    if (!hasAccess(s) || s.bridge || s.tunnel) continue;
    const c = net.cubic(s), len = cubicLength(c), n = Math.max(2, Math.ceil(len / 4));
    const ts: number[] = [];
    let prev = bez(c, 0);
    for (let k = 1; k <= n; k++) {
      const p = bez(c, k / n);
      if (cell(p.x) !== cell(prev.x) || cell(p.y) !== cell(prev.y)) ts.push((k - 0.5) / n);
      prev = p;
    }
    // Cut from the far end back, so the piece still to be cut keeps its start.
    let cur = s.id, upTo = 1;
    for (const t of ts.reverse()) {
      if (t * len < 12 || (1 - t) * len < 12) continue; // a junction is (nearly) there already
      const pieces = net.splitAt(cur, t / upTo);
      if (!pieces) continue;
      cur = pieces[0]; upTo = t; cuts++;
    }
  }
  return cuts;
}

/** Influence: what you start with, what an hour of play earns, and what things cost. */
export const INFLUENCE = { start: 30, perHour: 3, plot: 25, classFactor: { core: 3, inner: 2, suburb: 1 } as Record<PlotClass, number>, downtownChange: 2,
  /** Per 100 m of road across land you do not hold. */
  connector: 3,
  /** Per 100 m of highway or ramp over a plot another player holds. */
  through: 6 };

/**
 * Money in the shared region. Each player has a treasury of their own.
 * `pace`: taxes and running costs come in this many times faster than the
 * single-player rates, since the shared clock can't be sped up (a game day is
 * 96 real minutes). `idleSeconds`: a town goes on earning (and paying) for
 * this long after its mayor leaves, then its books freeze until they return.
 */
export const MONEY = { start: 2_000_000, pace: 40, idleSeconds: 15 * 60 };

/** Nobody: the groupmates of a player in no friend group. */
export const NO_MATES: ReadonlySet<string> = new Set();

export class Plots {
  /** The player the rules are being asked for. */
  me = 'local';
  /**
   * The shared world (online/shared.ts): nobody holds land any more. Commands follow the shared rules, and the city
   * grows on any zoned land. Who held which plot is kept as it was (it is not lost, and nothing asks it).
   */
  sharedWorld = false;
  /**
   * The shared world: is the player the rules are asked for a guest, and is this player id a guest's? (The server
   * says, from the accounts.) A signed-in player may bulldoze a guest's builds; a guest only their own.
   */
  actorGuest = false;
  isGuest: (id: string) => boolean = () => false;
  /**
   * The shared world's friend groups (server/groups.ts): the players in this player's group, themselves too (empty if in none).
   * What a groupmate made is as good as their own to change (shared.ts ownWork). The front says, as it does for guests.
   */
  mates: (id: string) => ReadonlySet<string> = () => NO_MATES;
  /** Who holds each plot, and each player's influence. */
  owner = new Map<number, string>();
  /** Bumped whenever a plot changes hands (caches of who holds what key on it). */
  revision = 0;
  private influences = new Map<string, number>();
  /** Each player's treasury (online only; alone, the city's money is in Economy). */
  private cashes = new Map<string, number>();
  /** Real seconds each player has been away since they were last here, and what their town made in that time. */
  away = new Map<string, { seconds: number; earned: number }>();

  get cash(): number {
    return this.cashes.get(this.me) ?? MONEY.start;
  }
  set cash(v: number) {
    this.cashes.set(this.me, v);
  }

  cashOf(player: string): number {
    return this.cashes.get(player) ?? MONEY.start;
  }

  /** Add to (or take from) a player's treasury. */
  pay(player: string, amount: number): void {
    this.cashes.set(player, this.cashOf(player) + amount);
  }

  influenceOf(player: string): number {
    return this.influences.get(player) ?? INFLUENCE.start;
  }

  /** Add to (or set) a player's influence. */
  grant(player: string, amount: number, set = false): void {
    this.influences.set(player, set ? amount : this.influenceOf(player) + amount);
  }

  /** Give all of a player's plots back to the map. Returns how many. */
  release(player: string): number {
    let n = 0;
    for (const [k, who] of [...this.owner]) if (who === player) { this.owner.delete(k); n++; }
    this.revision++;
    this.as(this.me);
    return n;
  }

  /** Who holds the land at p, if anyone. */
  ownerAt(p: V2): string | undefined {
    return this.owner.get(this.at(p));
  }

  /**
   * Everything `from` holds becomes `to`'s (a browser's player moving into an account). `keep`: `to` keeps its own influence,
   * cash and time away where it has them (a guest's land joining an account's). Returns how many plots moved.
   */
  rename(from: string, to: string, keep = false): number {
    if (from === to) return 0;
    let n = 0;
    for (const [k, who] of this.owner) if (who === from) { this.owner.set(k, to); n++; }
    this.revision++;
    for (const m of [this.influences, this.cashes, this.away] as Map<string, unknown>[]) {
      if (m.has(from) && !(keep && m.has(to))) m.set(to, m.get(from));
      m.delete(from);
    }
    this.as(this.me);
    return n;
  }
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
    for (const k of this.owned) if (this.owner.get(k) !== this.me) { this.owner.set(k, this.me); this.revision++; } // (plots added to `owned` directly)
    return { me: this.me, owner: [...this.owner], influences: [...this.influences], cashes: [...this.cashes], away: [...this.away] };
  }

  load(o: ReturnType<Plots['save']> | { owned: number[]; influence: number }): void {
    this.revision++;
    if ('owned' in o) { // saves from before there were several players
      this.owner = new Map(o.owned.map((k) => [k, this.me]));
      this.influences = new Map([[this.me, o.influence]]);
    } else {
      this.owner = new Map(o.owner);
      this.influences = new Map(o.influences);
      this.cashes = new Map(o.cashes ?? []); // (saves from before money was counted online have none)
      this.away = new Map(o.away ?? []);
      this.me = o.me;
    }
    this.as(this.me);
  }

  /** The plot containing p, or -1 off the map. */
  at(p: V2): number {
    const i = Math.floor((p.x + MAP_HALF) / PLOT), j = Math.floor((p.y + MAP_HALF) / PLOT), n = cols();
    return i < 0 || j < 0 || i >= n || j >= n ? -1 : j * n + i;
  }

  /** South-west corner of a plot. */
  corner(k: number): V2 {
    const n = cols();
    return { x: -MAP_HALF + (k % n) * PLOT, y: -MAP_HALF + Math.floor(k / n) * PLOT };
  }

  classOf(k: number): PlotClass {
    const c = this.corner(k), d = Math.hypot(c.x + PLOT / 2 - DOWNTOWN.x, c.y + PLOT / 2 - DOWNTOWN.y);
    return d < RINGS.core ? 'core' : d < RINGS.inner ? 'inner' : 'suburb';
  }

  /** Is p on land this player holds? `pad` lets roads reach the shared road on the plot's edge. */
  owns(p: V2, pad = 0): boolean {
    if (!pad) return this.owned.has(this.at(p));
    for (const dx of [-pad, 0, pad]) for (const dy of [-pad, 0, pad]) if (this.owned.has(this.at({ x: p.x + dx, y: p.y + dy }))) return true;
    return false;
  }

  /** Is p on one of the shared roads' corridors? */
  shared(p: V2, within = SHARED_CORRIDOR): boolean {
    return sharedDistance(p) < within;
  }

  // ------------------------------------------------------------ claiming

  /** Influence needed to claim plot k (the first plot is free). */
  claimCost(k: number): number {
    return this.owned.size ? INFLUENCE.plot * this.owned.size * INFLUENCE.classFactor[this.classOf(k)] : 0;
  }

  /** Why plot k can't be claimed, or null. */
  claimError(k: number): string | null {
    if (!Number.isInteger(k) || k < 0 || k >= cols() * cols()) return 'That is off the map.';
    if (this.owned.has(k)) return 'You already hold this plot.';
    if (this.owner.has(k)) return 'Another player holds this plot.';
    const c = this.corner(k);
    // Open water is no place for a town (fill some in from land you hold first).
    let wet = 0;
    for (let a = 0; a < 5; a++) for (let b = 0; b < 5; b++) if (waterDepth(c.x + (a + 0.5) * PLOT / 5, c.y + (b + 0.5) * PLOT / 5) > 0) wet++;
    if (wet >= 23) return 'That plot is open water.';
    // New land must touch land you hold, or a shared road.
    const n = cols(), i = k % n, j = Math.floor(k / n);
    const touches = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([di, dj]) => i + di >= 0 && i + di < n && j + dj >= 0 && j + dj < n && this.owned.has((j + dj) * n + i + di));
    const onRoad = plotsOnSharedRoads().has(k);
    if (!touches && !onRoad) return `A new plot has to border one you hold, or lie along a shared road (${SHARED_ROADS_ARE}; orange on the map while claiming; roads players build do not count).`;
    // (downtown comes built, taxes and all: a first plot there would be a fortune for nothing)
    if (!this.owned.size && this.classOf(k) === 'core') return 'Your first plot can\'t be downtown: found your town in the inner ring or the suburbs, and grow towards downtown from there.';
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
    this.revision++;
    return null;
  }

  /**
   * Influence back for giving plot k up: half of what the plot you claimed last cost (plots get dearer
   * the more you hold, so that is the price the next one falls by). Nothing for your only plot.
   */
  giveUpRefund(k: number): number {
    return this.owned.has(k) && this.owned.size > 1 ? Math.floor((INFLUENCE.plot * (this.owned.size - 1) * INFLUENCE.classFactor[this.classOf(k)]) / 2) : 0;
  }

  /**
   * Give plot k back to the map. Everything on it stays where it is, but it is nobody's: it pays you no tax and
   * costs you no upkeep, the city stops building there, and another mayor may claim it as it stands.
   */
  giveUp(k: number): string | null {
    if (!this.owned.has(k)) return 'You do not hold that plot.';
    this.influence += this.giveUpRefund(k);
    this.owned.delete(k);
    this.owner.delete(k);
    this.revision++;
    return null;
  }

  /** Put back a plot just given up (undo): null if it has been taken in the meantime. */
  takeBack(k: number, refund: number): string | null {
    if (this.owner.has(k)) return 'Somebody else has claimed that plot since.';
    this.influence -= refund;
    this.owned.add(k);
    this.owner.set(k, this.me);
    this.revision++;
    return null;
  }

  // ------------------------------------------------------------ building rules

  /** Why a road along c can't be built by this player, or null. */
  roadError(c: Cubic): string | null {
    const n = Math.max(2, Math.ceil(cubicLength(c) / 10));
    for (let k = 0; k <= n; k++) if (!this.owns(bez(c, k / n), 15)) return this.owned.size ? 'That road leaves your land. Claim the plot first (Land).' : 'You have no land yet. Claim a plot first (Land).';
    return null;
  }

  /**
   * What a road along c takes: nothing on your own land; influence where it
   * crosses land nobody holds or downtown (a connector: it joins towns up, and
   * once built it is nobody's to remove). Never across another player's land.
   * `joined`: does either end meet an existing road?
   */
  roadPlan(c: Cubic, joined: boolean, trunk = false): { error: string } | { influence: number } {
    const len = cubicLength(c), n = Math.max(2, Math.ceil(len / 10));
    let off = 0;
    for (let k = 0; k <= n; k++) {
      const p = bez(c, k / n), who = this.ownerAt(p);
      // (a road may reach a little past the edge of your land onto a shared road or open land, never into a neighbour's)
      if (this.owns(p, 15) && (!who || who === this.me)) continue;
      // A highway (or its ramp) may pass over another player's plot, at a price; ordinary roads may not.
      if (who && who !== this.me && !trunk) return { error: 'That road would cross land another player holds. (A highway may, for influence.)' };
      off += who && who !== this.me ? INFLUENCE.through / INFLUENCE.connector : 1;
    }
    if (!off) return { influence: 0 };
    if (!this.owned.size) return { error: 'You have no land yet. Claim a plot first (Land).' };
    if (!joined && !this.owns(c.p0, 15) && !this.owns(c.p3, 15)) return { error: 'A road across land you do not hold has to start from your land or from another road.' };
    const influence = Math.max(1, Math.ceil(((off / (n + 1)) * len / 100) * INFLUENCE.connector));
    if (influence > this.influence) return { error: `A road across land you do not hold takes influence: ${influence} for this one (${INFLUENCE.connector} per 100 m, ${INFLUENCE.through} over another player's plot); you have ${Math.floor(this.influence)}.` };
    return { influence };
  }

  /** What these lengths of highway ramp take in influence: nothing on your own land, the connector rate over land nobody holds, more over another player's plot. */
  offLandInfluence(curves: Cubic[]): number {
    let total = 0;
    for (const c of curves) {
      const len = cubicLength(c), n = Math.max(2, Math.ceil(len / 10));
      for (let k = 0; k < n; k++) {
        const q = bez(c, (k + 0.5) / n);
        if (this.owns(q, 15)) continue;
        const who = this.ownerAt(q);
        total += (len / n / 100) * (who && who !== this.me ? INFLUENCE.through : INFLUENCE.connector);
      }
    }
    return Math.ceil(total);
  }

  /** Why something at p (a lot, a zone's frontage, a thing to bulldoze) is off limits, or null. */
  landError(p: V2): string | null {
    return this.owns(p) ? null : this.owned.size ? 'That is not your land. Claim the plot first (Land).' : 'You have no land yet. Claim a plot first (Land).';
  }

  /**
   * Why this zone can't go on frontage at p, facing a road of this type, or null. Under the 'open' rules
   * nothing is banned anywhere; under 'classic' the old limits by plot class and road come back (see
   * rules.ts and docs/zoning-rules.md).
   */
  zoneError(p: V2, zone: ZoneId, road?: RoadTypeId, rules: ZoningRules = 'open'): string | null {
    if (rules === 'open') return null;
    const cls = this.classOf(this.at(p));
    if (zone === 'farm') return cls === 'suburb' ? null : 'Farms belong out in the country, past the inner ring.';
    if (cls === 'core') return null;
    // (classic: shops are allowed on suburban streets too, as small shop rows; industry needs an avenue or stroad)
    const ok = cls === 'inner'
      ? zone !== 'res-high' && zone !== 'com-high' && zone !== 'res-tower' && zone !== 'com-tower'
      : zone === 'res-low' || zone === 'com-low' || zone === 'com-med' || (zone === 'industrial' && bigRoad(road));
    if (ok) return null;
    return cls === 'inner'
      ? 'The inner ring is zoned for medium density at most. Apartments and office towers belong downtown.'
      : zone === 'industrial'
        ? 'In the suburbs, industry goes on avenues and stroads.'
        : 'This far out it is single-family homes and shops only.';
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
    if (this.sharedWorld) return k >= 0;
    return k >= 0 && (this.owned.has(k) || this.owner.has(k) || this.classOf(k) === 'core');
  }

  /**
   * Clear zoning from frontage nobody holds (outside downtown, which is zoned from the start).
   * Returns the number of sides cleared.
   */
  clearUnheldZones(net: RoadNetwork): number {
    let cleared = 0;
    for (const s of net.segs.values()) {
      if (!s.zones) continue;
      const c = net.cubic(s), p = bez(c, 0.5), tg = tangent(c, 0.5), off = net.halfWidth(s) + 15;
      for (const side of [1, -1] as const) {
        if (!zoneOf(s, side)) continue;
        const k = this.at({ x: p.x + tg.y * side * off, y: p.y - tg.x * side * off });
        if (k < 0 || (!this.owner.has(k) && this.classOf(k) !== 'core')) { setZone(s, side, null); cleared++; }
      }
    }
    if (cleared) net.version++;
    return cleared;
  }

  /** One game hour of play, for the players who are playing. */
  hour(players: Iterable<string> = [this.me]): void {
    for (const p of players) this.influences.set(p, (this.influences.get(p) ?? INFLUENCE.start) + INFLUENCE.perHour);
  }

  /** Every plot index (for drawing the grid). */
  get count(): number {
    return cols() * cols();
  }
}
