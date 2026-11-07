import type { BuildingKind } from '../world/buildings';
import type { SimBuilding } from './traffic';

/**
 * The supply chain: what is in stock where, and what the trucks carry.
 *
 * Raw materials come out of the ground: crops from farms, ore from mines, timber from logging camps. Factories
 * make goods out of them (slowly, out of whatever they can buy locally, when nothing comes in). Warehouses hold
 * goods, and shops sell them, one customer at a time: a shop with empty shelves turns its customers away and
 * makes no sales. Every load between them goes by truck, through the traffic: a truck based at one end of the
 * trip fetches or delivers one load at a time, picking whichever trip is most needed and nearest.
 *
 * Ports, freight rail yards and airports are the ways in and out of the map (see world/outside.ts), and the town's
 * busiest freight. Their own trucks go round collecting what the town has spare to export, and other trucks bring
 * them more; ships, trains and planes call at them, take the exports away, and bring in what the town is short
 * of, and always some cargo besides, for the terminal's trucks to haul inland. A rail yard trades through its rail
 * line: with the edge of the map if the line runs out there, and with the other yards on the line in any case.
 *
 * Amounts are truckloads. The simulation owns this; nothing here is saved (stock starts afresh on loading, as
 * the drivers do), but it survives the world being rebuilt after an edit, by building id.
 */
export const GOODS = ['crops', 'ore', 'timber', 'goods'] as const;
export type Good = (typeof GOODS)[number];
export const G = GOODS.length;
export const CROPS = 0, ORE = 1, TIMBER = 2, WARES = 3;
export const RAW = [CROPS, ORE, TIMBER];
export const GOOD_NAMES: Record<Good, string> = { crops: 'Crops', ore: 'Ore', timber: 'Timber', goods: 'Goods' };

export type Gate = 'sea' | 'rail' | 'air';
/**
 * What a kind of building does in the chain. `cap`: how many loads it holds of each good it keeps (a factory:
 * of raw materials together, and of goods). `rate`: loads made an hour at full strength.
 */
interface Role { makes?: number; factory?: true; store?: true; shop?: true; gate?: Gate; cap: number; rate?: number; /** hours between calls (ships, trains, planes) */ every?: number; /** goods only (planes carry no ore) */ light?: true }
export const ROLES: Partial<Record<BuildingKind, Role>> = {
  farm: { makes: CROPS, rate: 0.35, cap: 6 },
  mine: { makes: ORE, rate: 0.8, cap: 10 },
  forestry: { makes: TIMBER, rate: 0.6, cap: 8 },
  factory: { factory: true, rate: 1, cap: 10 },
  warehouse: { store: true, cap: 24 },
  megamart: { shop: true, cap: 12 }, strip: { shop: true, cap: 8 }, shops: { shop: true, cap: 3 }, storefront: { shop: true, cap: 1.5 }, burger: { shop: true, cap: 2 }, gas: { shop: true, cap: 2 },
  seaport: { gate: 'sea', cap: 60, every: 6 },
  railyard: { gate: 'rail', cap: 40, every: 3 },
  airport: { gate: 'air', cap: 12, every: 2.5, light: true },
};
export const isTerminalKind = (k: BuildingKind) => ROLES[k]?.gate !== undefined;
/** What a customer's visit takes off the shelves (loads), and how much a factory makes without raw materials (share of its rate). */
export const PER_VISIT = 0.015, LOCAL_SUPPLY = 0.5;
/** Shelves are restocked below this share full; warehouses refill below this; factories order raw below this. */
const SHOP_LOW = 0.75, STORE_LOW = 0.8, RAW_LOW = 0.7;
/**
 * A share of its holding that every ship, train or plane brings a terminal whether or not the town is short of
 * anything (shared between the goods it carries), up to the terminal's import line (IMPORT_LINE of what it holds).
 */
const BASELINE: Record<Gate, number> = { sea: 0.3, rail: 0.25, air: 0.15 }, IMPORT_LINE = 0.6;
/**
 * How full a place has to be for a load to go away from it (to a terminal): a producer or factory, and a warehouse
 * (above its restocking line, so it never sends off what it would then want back).
 */
const SPARE = 0.4, STORE_SPARE = 0.9;
/** How keenly a terminal's trucks take imported raw materials to a factory with room for them (see inland). */
const INLAND = 0.15;
/** A truck is on the road from 05:00 to 22:00. */
export const TRUCK_HOURS = [5, 22] as const;

/** One truck's trip: a load of good g from building src to building dst (ids). */
export interface Job { src: number; dst: number; g: number; n: number; loaded: boolean }

/** A rail line as far as freight cares: its stations, its length, and whether it runs off the map. */
export interface RailLine { stops: { x: number; y: number }[]; length: number; outside: boolean }

/** Totals since the world was first set: loads delivered by truck, and through the terminals. */
export interface SupplyTotals { delivered: number; imports: number; exports: number; sold: number; missed: number; travellers: number; rail: number }

export class Supply {
  private B: SimBuilding[] = [];
  private role: (Role | undefined)[] = [];
  /** Per building and good (b * G + g): in stock, waiting at a terminal to go out, promised to a truck, on its way in. */
  stock = new Float32Array(0);
  out = new Float32Array(0);
  private held = new Float32Array(0);
  private due = new Float32Array(0);
  /** Buildings with a part in the chain (indices), and the terminals among them. */
  private members: number[] = [];
  private gates: number[] = [];
  /** Each terminal's link to the outside, and when its next ship, train or plane calls (game seconds). */
  private linked = new Uint8Array(0);
  private nextCall = new Float64Array(0);
  /** Per rail yard: the other yards along its line (indices), and whether its line runs off the map. */
  private yardPeers: number[][] = [];
  /** Stock by building id, carried over when the world is rebuilt. */
  private kept = new Map<number, { stock: number[]; out: number[]; call: number }>();
  totals: SupplyTotals = { delivered: 0, imports: 0, exports: 0, sold: 0, missed: 0, travellers: 0, rail: 0 };
  /** Calls at terminals so far (ships, trains, planes) by gate. */
  calls = { sea: 0, rail: 0, air: 0 };

  /**
   * The world changed: rebuild the tables, keeping what each building had. `reachable`: whether a building has a
   * road (trucks go nowhere else). `rail`: the rail lines, for the yards. `time`: the game clock.
   */
  reset(B: SimBuilding[], reachable: (b: number) => boolean, rail: RailLine[], time: number): void {
    this.keep();
    this.B = B;
    const n = B.length;
    this.role = B.map((b) => ROLES[b.kind]);
    this.stock = new Float32Array(n * G);
    this.out = new Float32Array(n * G);
    this.held = new Float32Array(n * G);
    this.due = new Float32Array(n * G);
    this.linked = new Uint8Array(n);
    this.nextCall = new Float64Array(n);
    this.yardPeers = B.map(() => []);
    this.members = [];
    this.gates = [];
    const yards: { b: number; lines: number[] }[] = [];
    B.forEach((b, i) => {
      const r = this.role[i];
      if (!r || !reachable(i)) return;
      this.members.push(i);
      const was = this.kept.get(b.id);
      if (was) { for (let g = 0; g < G; g++) { this.stock[i * G + g] = was.stock[g]; this.out[i * G + g] = was.out[g]; } }
      else this.opening(i, r);
      if (!r.gate) return;
      this.gates.push(i);
      this.nextCall[i] = was ? was.call : time + (0.5 + ((b.id * 7) % 10) / 10) * (r.every ?? 4) * 3600;
      if (r.gate === 'air') this.linked[i] = 1;
      else if (r.gate === 'sea') this.linked[i] = b.linked ? 1 : 0;
      else {
        // A yard is on a line if one of its stations is within reach of the yard.
        const on = rail.map((l, k) => (l.stops.some((s) => Math.hypot(s.x - b.x, s.y - b.y) < YARD_REACH) ? k : -1)).filter((k) => k >= 0);
        yards.push({ b: i, lines: on });
        if (on.some((k) => rail[k].outside)) this.linked[i] = 1;
      }
    });
    for (const y of yards) this.yardPeers[y.b] = yards.filter((o) => o.b !== y.b && o.lines.some((k) => y.lines.includes(k))).map((o) => o.b);
    this.kept.clear();
  }

  /** What a building has on the day it opens: shops and warehouses half stocked, the rest empty. */
  private opening(i: number, r: Role): void {
    if (r.shop || r.store) this.stock[i * G + WARES] = r.cap * 0.5;
    if (r.factory) this.stock[i * G + WARES] = r.cap * 0.3;
  }

  private keep(): void {
    for (const i of this.members) {
      const b = this.B[i];
      this.kept.set(b.id, { stock: Array.from(this.stock.subarray(i * G, i * G + G)), out: Array.from(this.out.subarray(i * G, i * G + G)), call: this.nextCall[i] });
    }
  }

  /** Index of a building id now (or -1). */
  private index = new Map<number, number>();
  private idx(id: number): number {
    if (this.index.size !== this.B.length || this.indexOf !== this.B) { this.index = new Map(this.B.map((b, k) => [b.id, k])); this.indexOf = this.B; }
    return this.index.get(id) ?? -1;
  }
  private indexOf: SimBuilding[] | null = null;

  /** Count what trucks have promised (loads not yet picked up) and what is on its way in, from their jobs. */
  recount(jobs: (Job | null)[]): void {
    this.held.fill(0);
    this.due.fill(0);
    for (const j of jobs) {
      if (!j) continue;
      const s = this.idx(j.src), d = this.idx(j.dst);
      if (!j.loaded && s >= 0) this.held[s * G + j.g] += j.n;
      if (d >= 0) this.due[d * G + j.g] += j.n;
    }
  }

  // ---------------------------------------------------------------- time

  /** `hours` of game time pass: farms, mines and logging camps produce; factories make goods; ships, trains and planes call. */
  tick(hours: number, time: number): void {
    for (const i of this.members) {
      const r = this.role[i]!, b = this.B[i];
      if (r.makes !== undefined) {
        const k = i * G + r.makes;
        this.stock[k] = Math.min(r.cap, this.stock[k] + (r.rate ?? 0) * (b.output ?? 1) * hours);
      } else if (r.factory) {
        const goods = i * G + WARES;
        let room = Math.max(0, r.cap - this.stock[goods]), want = Math.min(room, (r.rate ?? 0) * (b.output ?? 1) * hours), made = 0;
        const raw = RAW.reduce((m, g) => m + this.stock[i * G + g], 0);
        if (raw > 0) for (const g of RAW) { const take = Math.min(this.stock[i * G + g], (want * this.stock[i * G + g]) / raw); this.stock[i * G + g] -= take; made += take; }
        // (with nothing coming in, it gets by on what local suppliers have)
        if (made < want * LOCAL_SUPPLY) made = Math.min(room, want * LOCAL_SUPPLY);
        this.stock[goods] += made;
        room -= made;
      }
    }
    for (const i of this.gates) if (time >= this.nextCall[i]) { this.call(i); this.nextCall[i] = time + (this.role[i]!.every ?? 4) * 3600; }
  }

  /**
   * A ship, train or plane calls at terminal i: it takes the loads waiting to go out, and brings in what the town
   * is short of, or its baseline cargo if that is more (never past the import line). A yard whose line doesn't leave the map passes its loads on to the other yards on the line.
   */
  private call(i: number): void {
    const r = this.role[i]!;
    if (r.gate === 'rail' && !this.linked[i]) {
      const peers = this.yardPeers[i];
      if (!peers.length) return; // (on no line: nothing calls)
      this.calls.rail++;
      for (let g = 0; g < G; g++) {
        const k = i * G + g, n = this.out[k];
        if (n <= 0) continue;
        // To the yard on the line with the least of it (it carries on by truck from there).
        const to = peers.reduce((a, p) => (this.stock[p * G + g] < this.stock[a * G + g] ? p : a), peers[0]);
        const room = Math.max(0, this.role[to]!.cap - this.stock[to * G + g]), moved = Math.min(n, room);
        this.stock[to * G + g] += moved;
        this.out[k] -= moved;
        this.totals.rail += moved;
      }
      return;
    }
    if (!this.linked[i]) return;
    this.calls[r.gate!]++;
    for (let g = 0; g < G; g++) {
      const k = i * G + g;
      if (this.out[k] > 0) { this.totals.exports += this.out[k]; if (r.gate === 'rail') this.totals.rail += this.out[k]; this.out[k] = 0; }
      if (r.light && g !== WARES) continue;
      const base = (r.cap * BASELINE[r.gate!]) / (r.light ? 1 : G);
      const short = this.shortage(g), room = Math.max(0, r.cap * IMPORT_LINE - this.stock[k]);
      const n = Math.min(Math.max(short, base), room);
      if (n >= 0.5) { this.stock[k] += n; this.totals.imports += n; if (r.gate === 'rail') this.totals.rail += n; }
    }
  }

  /**
   * How many loads of g the town wants and has nowhere local to get: room below the restocking line at the
   * places that use it, less what the producers, factories, warehouses and terminals have on hand.
   */
  shortage(g: number): number {
    let want = 0, have = 0;
    for (const i of this.members) {
      const k = i * G + g, r = this.role[i]!;
      have += Math.max(0, this.stock[k] - this.held[k]) * (this.source(i, g) ? 1 : 0);
      if (r.gate) continue; // (room to send things away is not a want)
      const [need, room] = this.need(i, g);
      // (a factory's room is for crops, ore and timber together: a share of it each)
      if (need > 0) want += r.factory ? room / RAW.length : room;
    }
    return Math.max(0, want - have);
  }

  // ---------------------------------------------------------------- shops

  /** A customer at building b: true if it had something to sell them (a shop takes a little off its shelves). */
  sell(b: number): boolean {
    const r = this.role[b];
    if (!r?.shop) return true;
    const k = b * G + WARES;
    if (this.stock[k] < PER_VISIT) { this.totals.missed++; return false; }
    this.stock[k] -= PER_VISIT;
    this.totals.sold++;
    return true;
  }

  /** Someone set off from (or arrived at) a terminal: a passenger. */
  travel(b: number): void {
    if (this.role[b]?.gate) this.totals.travellers++;
  }

  // ---------------------------------------------------------------- trucks

  /**
   * How much building b wants of good g: [urgency 0 to 1, loads of room]. Shops and warehouses want goods,
   * factories raw materials, terminals (linked to the outside, or to other yards) anything to send away.
   */
  private need(b: number, g: number): [number, number] {
    const r = this.role[b];
    if (!r) return [0, 0];
    const k = b * G + g, have = this.stock[k] + this.due[k];
    if (r.shop || r.store) {
      if (g !== WARES) return [0, 0];
      const f = have / r.cap, low = r.shop ? SHOP_LOW : STORE_LOW;
      return f < low ? [(1 - f) * (r.shop ? 1 : 0.8), r.cap - have] : [0, 0];
    }
    if (r.factory) {
      if (g === WARES) return [0, 0];
      const raw = RAW.reduce((m, q) => m + this.stock[b * G + q] + this.due[b * G + q], 0), f = raw / r.cap;
      return f < RAW_LOW ? [(1 - f) * 0.9, r.cap - raw] : [0, 0];
    }
    if (r.gate) {
      if (r.light && g !== WARES) return [0, 0];
      if (!this.linked[b] && !(r.gate === 'rail' && this.yardPeers[b].length)) return [0, 0];
      const queued = this.out[k] + this.due[k];
      return queued < r.cap ? [0.2, r.cap - queued] : [0, 0];
    }
    return [0, 0];
  }

  /**
   * What a terminal's trucks may haul inland to building b beyond its wants: a factory takes imported raw materials
   * as long as it has room for them (it works through them all day). [urgency, loads of room], as need.
   */
  private inland(b: number, g: number): [number, number] {
    const r = this.role[b];
    if (!r?.factory || g === WARES) return [0, 0];
    const raw = RAW.reduce((m, q) => m + this.stock[b * G + q] + this.due[b * G + q], 0);
    return raw < r.cap - 0.5 ? [INLAND, r.cap - raw] : [0, 0];
  }

  /** Can building b send out good g (what it makes, or holds to pass on)? */
  private source(b: number, g: number): boolean {
    const r = this.role[b];
    if (!r) return false;
    if (r.makes !== undefined) return g === r.makes;
    if (r.factory || r.store) return g === WARES;
    return !!r.gate; // (what came in)
  }

  /** Is building b full enough of g to let a load of it go away to a terminal (see SPARE)? */
  private spare(b: number, g: number): boolean {
    const r = this.role[b]!;
    return !r.gate && this.stock[b * G + g] / (r.cap || 1) > (r.store ? STORE_SPARE : SPARE);
  }

  /** Loads of g building b can let a truck have now. */
  private avail(b: number, g: number): number {
    if (!this.source(b, g)) return 0;
    const k = b * G + g;
    return Math.max(0, this.stock[k] - this.held[k]);
  }

  /**
   * The next trip for a truck based at building `home`: a load from home to wherever wants it most (nearest
   * first), or a load fetched home from wherever has it. Null when nothing needs moving. Books the load and the
   * room at both ends until the truck gets there.
   */
  job(home: number): Job | null {
    const B = this.B;
    if (!this.role[home]) return null;
    let best: { s: number; d: number; g: number; n: number } | null = null, bs = 0;
    const near = (a: number, c: number) => 1 / (1 + Math.hypot(B[a].x - B[c].x, B[a].y - B[c].y) / 1500);
    const gateHome = !!this.role[home]!.gate;
    for (let g = 0; g < G; g++) {
      // Out from home.
      const have = this.avail(home, g);
      if (have >= 0.5) {
        const surplus = this.spare(home, g);
        for (const d of this.members) {
          if (d === home) continue;
          let [u, room] = this.need(d, g);
          if (u <= 0 && gateHome) [u, room] = this.inland(d, g);
          if (u <= 0 || room < 0.5) continue;
          const toGate = !!this.role[d]!.gate;
          if (toGate && !surplus) continue; // (only a surplus goes away, and not from one terminal to another)
          if (this.role[d]!.store && this.role[home]!.store) continue;
          const sc = u * near(home, d);
          if (sc > bs) { bs = sc; best = { s: home, d, g, n: Math.min(1, have, room) }; }
        }
      }
      // Fetched home (a terminal's trucks collect exports: only what a place has spare).
      const [u, room] = this.need(home, g);
      if (u > 0 && room >= 0.5) {
        for (const s of this.members) {
          if (s === home) continue;
          const a = this.avail(s, g);
          if (a < 0.5 || (this.role[s]!.store && this.role[home]!.store) || (gateHome && !this.spare(s, g))) continue;
          const sc = u * near(home, s) * 0.9;
          if (sc > bs) { bs = sc; best = { s, d: home, g, n: Math.min(1, a, room) }; }
        }
      }
    }
    if (!best) return null;
    this.held[best.s * G + best.g] += best.n;
    this.due[best.d * G + best.g] += best.n;
    return { src: B[best.s].id, dst: B[best.d].id, g: best.g, n: best.n, loaded: false };
  }

  /** The truck on job j is at its source: it takes the load (what there is of it). Returns what it took. */
  pickUp(j: Job): number {
    const s = this.idx(j.src);
    j.loaded = true;
    if (s < 0) return 0;
    const k = s * G + j.g, took = Math.min(j.n, Math.max(0, this.stock[k]));
    this.held[k] = Math.max(0, this.held[k] - j.n);
    this.stock[k] -= took;
    return took;
  }

  /** The truck on job j is at its destination with `load`: it unloads (into stock, or a terminal's outgoing pile). */
  dropOff(j: Job, load: number): void {
    const d = this.idx(j.dst);
    if (d < 0) return;
    const k = d * G + j.g, r = this.role[d]!;
    this.due[k] = Math.max(0, this.due[k] - j.n);
    // (a terminal sends away what trucks bring it: it keeps no stock but what came in)
    if (r.gate) this.out[k] += load;
    else this.stock[k] = Math.min(Math.max(r.cap, this.stock[k]), this.stock[k] + load);
    this.totals.delivered += load;
  }

  /** A job given up (the truck couldn't get there): what it had booked is free again. */
  cancel(j: Job): void {
    const s = this.idx(j.src), d = this.idx(j.dst);
    if (!j.loaded && s >= 0) this.held[s * G + j.g] = Math.max(0, this.held[s * G + j.g] - j.n);
    if (d >= 0) this.due[d * G + j.g] = Math.max(0, this.due[d * G + j.g] - j.n);
  }

  /** Put a load back into building b's stock (a truck that couldn't deliver brings it home). */
  restock(b: number, g: number, load: number): void {
    const r = this.role[b];
    if (!r || load <= 0) return;
    const k = b * G + g;
    this.stock[k] = Math.min(Math.max(r.cap, this.stock[k]), this.stock[k] + load);
  }

  // ---------------------------------------------------------------- reporting

  /** Per building: crops, ore, timber, goods in stock, loads waiting to go out, capacity, and whether it reaches the outside (7 numbers each). */
  report(): Float32Array {
    const n = this.B.length, out = new Float32Array(n * REPORT);
    for (const i of this.members) {
      for (let g = 0; g < G; g++) out[i * REPORT + g] = this.stock[i * G + g];
      out[i * REPORT + 4] = this.out.subarray(i * G, i * G + G).reduce((m, v) => m + v, 0);
      out[i * REPORT + 5] = this.role[i]!.cap;
      out[i * REPORT + 6] = this.role[i]!.gate ? (this.linked[i] ? 1 : this.yardPeers[i].length ? 2 : 0) : 1;
    }
    return out;
  }

  /** Shops whose shelves are bare (stock below what one more customer takes), and how many shops there are. */
  shelves(): { bare: number; shops: number } {
    let bare = 0, shops = 0;
    for (const i of this.members) if (this.role[i]!.shop) { shops++; if (this.stock[i * G + WARES] < PER_VISIT * 5) bare++; }
    return { bare, shops };
  }
}

/** Numbers per building in Supply.report. */
export const REPORT = 7;
/** How near one of a rail line's stations a freight yard has to be to be on the line (m). */
export const YARD_REACH = 400;
/** How near the edge of the map (a rail outside link) a line's station has to be for the line to run off the map (m). */
export const EDGE_REACH = 700;
