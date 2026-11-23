import { BRIDGES, TUNNEL_COST, approachLength, autoBridge, type BridgeChoice } from '../net/bridges';
import { waterSpans } from './water';
import { bez, clamp, cubicLength, dist, type Cubic, type V2 } from '../net/geometry';
import type { RoadNetwork } from '../net/network';
import { ROAD_TYPES, roadWidth, type RoadTypeId } from '../net/roadTypes';
import type { SimStats } from '../sim/traffic';
import { type Building, type BuildingKind, centreOf, isHome, farmScale } from './buildings';
import { BAND_TAX, type DesireParts } from './living';
import { sizeCost } from './sizes';

/** Money is per game day unless noted. Tuned so a kilometre of avenue is about ten days of a small town's income. */
export const RATES = {
  houseTax: 45,
  jobTax: 9,
  /** What a farm's crops sell for, per day at a full harvest. */
  farm: 2400,
  /** Sales tax per customer visit. */
  sales: { house: 0, datacenter: 0, rowhouse: 0, apartments: 0, office: 0, tower: 0, megamart: 22, strip: 12, shops: 8, burger: 5, gas: 9, school: 0, warehouse: 0, factory: 0, power: 0, waterworks: 0, landfill: 0, smalloffice: 0, storefront: 6, walkup: 0, police: 0, fire: 0, hospital: 0, cemetery: 0, park: 0, sportsfield: 2, stadium: 10, cinema: 6, amusement: 12, parking: 2, parkinglarge: 2, garage: 3, sewage: 0, wind: 0, solar: 0, hydro: 0, recycling: 0, incinerator: 0, nuclear: 0, watertreatment: 0, sewageplant: 0, wastepark: 0, primary: 0, college: 0, farm: 0, mine: 0, forestry: 0, seaport: 0, railyard: 0, airport: 0 } as Record<BuildingKind, number>,
  /** Running cost of utilities, per day each. */
  utility: { power: 6000, waterworks: 4000, landfill: 2500, sewage: 3500, wind: 1200, solar: 900, hydro: 3000, recycling: 2800, incinerator: 5000, nuclear: 22000, watertreatment: 15000, sewageplant: 13000, wastepark: 18000, seaport: 5000, railyard: 3000, airport: 12000 } as Partial<Record<BuildingKind, number>>,
  fuelPerKm: 0.5,
  /** Upkeep per lane-metre at ground level; elevated roads cost more. */
  upkeep: 0.12,
  buyout: { house: 60_000, datacenter: 1_800_000, rowhouse: 90_000, apartments: 2_500_000, office: 1_200_000, tower: 2_000_000, megamart: 900_000, strip: 400_000, shops: 150_000, burger: 250_000, gas: 300_000, school: 4_000_000, warehouse: 700_000, factory: 1_500_000, power: 450_000, waterworks: 280_000, landfill: 160_000, smalloffice: 220_000, storefront: 110_000, walkup: 400_000, police: 400_000, fire: 400_000, hospital: 3_000_000, cemetery: 500_000, park: 200_000, sportsfield: 300_000, stadium: 4_000_000, cinema: 500_000, amusement: 1_500_000, parking: 120_000, parkinglarge: 250_000, garage: 900_000, sewage: 220_000, wind: 260_000, solar: 200_000, hydro: 520_000, recycling: 180_000, incinerator: 380_000, nuclear: 2_600_000, watertreatment: 1_500_000, sewageplant: 1_300_000, wastepark: 1_800_000, primary: 1_500_000, college: 5_000_000, farm: 300_000, mine: 900_000, forestry: 400_000, seaport: 9_000_000, railyard: 6_000_000, airport: 25_000_000 } as Record<BuildingKind, number>,
  signals: 25_000,
  fare: 2,
  // (a first route of three or four buses used to cost more than the Suburb reward, and earned back almost nothing)
  bus: 150_000,
  /** Operating cost per bus per day (drivers, fuel, the works). */
  busPerDay: 1_200,
  /** A two-car tram set (see world/trams.ts), what one costs a day to run, and track laid in the road per metre of line. */
  tram: 600_000,
  tramPerDay: 2_600,
  tramTrack: 900,
  /** Subway (see world/trams.ts): a station, a metre of tunnel between stations, a train, and what a train costs a day to run. */
  metroStation: 600_000,
  metroTunnel: 700,
  metroTrain: 1_400_000,
  metroPerDay: 6_500,
  /** Railway (a subway line above ground): a station, a metre of track, a train, and what a train costs a day to run. */
  railStation: 250_000,
  railTrack: 250,
  railTrain: 900_000,
  railPerDay: 3_500,
  /** What the city takes on each truckload through its terminals (duty and harbour dues): going out, and coming in. */
  exportLoad: 700,
  importLoad: 250,
  /** Below this the bond market stops lending: no more construction. */
  debtLimit: -1_000_000,
  /** Approval below this and the council blocks highways and interchanges. */
  vetoApproval: 25,
};

/** What a utility costs the city to run each day (a small plant less, a large one more: see sizes.ts). */
export const upkeep = (b: Building) => (RATES.utility[b.kind] ?? 0) * sizeCost(b);

/** How many farms' crops a city of this many households buys at full price: a couple, and one more for every ~120 households. */
export const farmsSupported = (households: number) => 2 + Math.floor(households / 120);

/**
 * The share of the full price a city's farms get for their crops (0–1): all of it while there are no more farms than
 * the town eats from (farmsSupported), and beyond that the same takings shared among them all. Farmland fills as far as
 * it is zoned; more farms than the town needs bring jobs, not more crop money.
 */
export function cropMarket(buildings: Iterable<Building>): number {
  let households = 0, farms = 0;
  for (const b of buildings) { households += b.households; if (b.kind === 'farm') farms++; }
  return farms ? Math.min(1, farmsSupported(households) / farms) : 1;
}

/**
 * What a building pays each day: property tax on its households (richer ones pay more), tax on its jobs, and a farm's
 * crops (at `market` of the full price: see cropMarket).
 */
export function buildingTax(b: Building, market = 1): number {
  return b.households * RATES.houseTax * BAND_TAX[b.wealth ?? 1] + b.jobs * RATES.jobTax + (b.kind === 'farm' ? RATES.farm * (b.harvest ?? 1) * farmScale(b) * market : 0);
}

/** Extra cost of the bridges a road along c would need. */
export function bridgeCost(c: Cubic, type: RoadTypeId, lanes = ROAD_TYPES[type].lanes, pref: BridgeChoice = 'auto'): number {
  const width = roadWidth(ROAD_TYPES[type], lanes) * (type === 'highway' ? 2 : 1);
  let cost = 0;
  for (const w of waterSpans(c)) {
    const style = pref === 'auto' ? autoBridge(type, w.len) : pref;
    cost += (w.len + approachLength(style)) * width * BRIDGES[style].cost;
  }
  return cost;
}

/** Extra cost of boring a road along c as a tunnel (portal ramps included). */
export function tunnelCost(c: Cubic, type: RoadTypeId, lanes = ROAD_TYPES[type].lanes): number {
  const width = roadWidth(ROAD_TYPES[type], lanes) * (type === 'highway' ? 2 : 1);
  return cubicLength(c) * width * TUNNEL_COST;
}

/** Construction cost of a road along c (both directions for two-way roads; air costs extra). */
export function roadCost(c: Cubic, type: RoadTypeId, level: number, lanes = ROAD_TYPES[type].lanes, single = false): number {
  const t = ROAD_TYPES[type];
  const dirs = type === 'highway' && !single ? 2 : t.oneWay ? 1 : 2;
  return cubicLength(c) * lanes * dirs * t.cost * (1 + Math.max(0, level) * 0.75);
}

export interface Ledger {
  property: number;
  tolls: number;
  fares: number;
  transit: number;
  sales: number;
  fuel: number;
  deals: number;
  upkeep: number;
  construction: number;
  buyouts: number;
  /** Duty on freight through the terminals (see sim/supply.ts). */
  trade?: number;
}

const emptyLedger = (): Ledger => ({ property: 0, tolls: 0, fares: 0, transit: 0, sales: 0, fuel: 0, deals: 0, upkeep: 0, construction: 0, buyouts: 0, trade: 0 });
export const net = (l: Ledger) => l.property + l.tolls + l.fares + l.sales + l.fuel + l.deals + (l.trade ?? 0) - l.upkeep - l.transit - l.construction - l.buyouts;

/** How much each part of approval counts. */
export const APPROVAL_WEIGHTS = { commuters: 0.4, neighbourhoods: 0.25, business: 0.2, surroundings: 0.15 } as const;
/** Approval: where a commuter's speed scores nothing and full marks (km/h), and how near a highway bothers a home (m). */
export const APPROVAL = { slowKmh: 12, fastKmh: 40, highwayNear: 80, highwayWeight: 160 } as const;

/** Approval and the figures behind each part of it (what the approval panel shows). */
export interface Mood {
  approval: number;
  parts: { commuters: number; neighbourhoods: number; business: number; surroundings: number };
  speedKmh: number;
  /** The average household's desirability, and what it is made of (living.ts): null before any homes are scored. */
  homes?: { desire: number; parts: DesireParts } | null;
  /** Share of homes within APPROVAL.highwayNear of a highway or ramp, 0-1. */
  nearHighway: number;
  /** Points lost to homes demolished lately. */
  grief: number;
  /** Businesses with customer parking, and how many had nobody in it, or no space left (last counted in opening hours). */
  shops: number; shopsEmpty: number; shopsFull: number;
}

/** Treasury, daily ledger and approval rating (main thread). */
export class Economy {
  cash = 4_000_000;
  /** Sandbox option: building costs nothing (it is still listed in the ledger) and the bond market never says no. */
  unlimited = false;
  approval = 60;
  /** Approval parts, 0–100. */
  parts = { commuters: 60, neighbourhoods: 70, business: 60, surroundings: 60 };
  /** Homes' surroundings on average (set each game hour by living.ts): what the surroundings part follows. */
  homes: { desire: number; parts: DesireParts } | null = null;
  today = emptyLedger();
  yesterday: Ledger | null = null;
  /** Called once per game hour (growth hooks in here). */
  onHour: ((hour: number) => void) | null = null;
  /** Called when a game day ends, with that day's ledger. */
  onDay: ((l: Ledger) => void) | null = null;

  private lastClock = -1;
  private lastMetres = 0;
  private lastRides = -1;
  /** Freight counts at the last stats message (duty is paid on the difference). */
  private lastTrade: { exports: number; imports: number } | null = null;
  private lastVisits = new Map<number, number>();
  /** Smoothed speed of moving cars (m/s). */
  speedEma = 30 / 3.6;
  /** Resentment from demolished homes; fades over time. */
  private grief = 0;
  private upkeepCache = { version: -1, perDay: 0 };
  private nearHighwayCache = { version: -1, share: 0 };
  private shops = { n: 0, empty: 0, full: 0 };

  mood(): Mood {
    return { approval: this.approval, parts: { ...this.parts }, speedKmh: this.speedEma * 3.6, nearHighway: this.nearHighwayCache.share, grief: this.grief,
      shops: this.shops.n, shopsEmpty: this.shops.empty, shopsFull: this.shops.full, homes: this.homes };
  }

  save() {
    return { cash: this.cash, unlimited: this.unlimited, approval: this.approval, parts: { ...this.parts }, today: this.today, yesterday: this.yesterday, speedEma: this.speedEma, grief: this.grief };
  }

  load(o: ReturnType<Economy['save']>): void {
    Object.assign(this, { cash: o.cash, unlimited: !!o.unlimited, approval: o.approval, parts: { ...o.parts, surroundings: o.parts.surroundings ?? 60 } /* (saved before surroundings counted) */, today: o.today, yesterday: o.yesterday, speedEma: o.speedEma, grief: o.grief });
  }

  /** Current game time (seconds). */
  get clock(): number {
    return Math.max(0, this.lastClock);
  }

  /** Why this spending isn't allowed, or null. `highway` spending needs council approval too. */
  canSpend(amount: number, highway = false): string | null {
    if (highway && this.approval < RATES.vetoApproval) return `The council blocked it: approval is ${Math.round(this.approval)}%. Make commuters happier first.`;
    if (!this.unlimited && this.cash - amount < RATES.debtLimit) return `Can't afford $${fmt(amount)}: the bond market has stopped lending.`;
    return null;
  }

  /** Spend money, or explain why not. */
  trySpend(amount: number, kind: 'construction' | 'buyouts', highway = false): string | null {
    const err = this.canSpend(amount, highway);
    if (err) return err;
    if (!this.unlimited) this.cash -= amount;
    this.today[kind] += amount;
    return null;
  }

  earn(amount: number, kind: 'deals' | 'tolls'): void {
    this.cash += amount;
    this.today[kind] += amount;
  }

  /** Neighbourhoods remember every household you displace (and, a little, every shop). */
  demolished(b: Building): void {
    this.grief += b.households > 0 ? b.households * 0.9 : 0.5;
  }

  upkeepPerDay(net: RoadNetwork): number {
    if (this.upkeepCache.version === net.version) return this.upkeepCache.perDay;
    let total = 0;
    for (const s of net.segs.values()) {
      const t = ROAD_TYPES[s.type];
      const lvl = (net.nodes.get(s.a)!.level + net.nodes.get(s.b)!.level) / 2;
      total += cubicLength(net.cubic(s)) * s.lanes * (t.oneWay ? 1 : 2) * RATES.upkeep * (1 + lvl * 1.5);
    }
    this.upkeepCache = { version: net.version, perDay: total };
    return total;
  }

  propertyPerDay(buildings: Iterable<Building>): number {
    let t = 0;
    // Richer households pay more (see living.ts); utilities cost money to run.
    const all = [...buildings], market = cropMarket(all);
    for (const b of all) t += buildingTax(b, market);
    return t;
  }

  utilitiesPerDay(buildings: Iterable<Building>): number {
    let t = 0;
    for (const b of buildings) t += upkeep(b);
    return t;
  }

  /** Called with every stats message from the simulation. */
  update(
    stats: SimStats, visits: Int32Array, buildingIds: Int32Array, occupancy: Int32Array,
    net: RoadNetwork, buildings: Map<number, Building>, version: number,
  ): void {
    const clock = stats.clock;
    if (this.lastClock < 0 || clock < this.lastClock || clock - this.lastClock > 6 * 3600) {
      this.lastClock = clock;
      this.lastMetres = stats.metres;
      return;
    }
    const dt = clock - this.lastClock;
    if (dt <= 0) return;
    const frac = dt / 86400;

    // ---- income and upkeep
    const prop = this.propertyPerDay(buildings.values()) * frac;
    const fuel = (Math.max(0, stats.metres - this.lastMetres) / 1000) * RATES.fuelPerKm;
    let sales = 0;
    for (let k = 0; k < buildingIds.length; k++) {
      const id = buildingIds[k], v = visits[k];
      const last = this.lastVisits.get(id) ?? 0;
      const d = v >= last ? v - last : v; // counts restart when the world is re-sent
      this.lastVisits.set(id, v);
      const b = buildings.get(id);
      if (b) sales += d * RATES.sales[b.kind];
    }
    // (buildings gone are forgotten: a city that keeps rebuilding would otherwise keep every id it ever had)
    if (this.lastVisits.size > 2 * buildingIds.length + 1000) for (const id of this.lastVisits.keys()) if (!buildings.has(id)) this.lastVisits.delete(id);
    const upkeep = (this.upkeepPerDay(net) + this.utilitiesPerDay(buildings.values())) * frac;
    const transit = (stats.buses * RATES.busPerDay + (stats.trams ?? 0) * RATES.tramPerDay + (stats.trains ?? 0) * RATES.metroPerDay) * frac;
    // (free rides, in districts with free transit, pay no fare)
    const paid = stats.rides - (stats.freeRides ?? 0);
    const fares = this.lastRides < 0 || paid < this.lastRides ? 0 : (paid - this.lastRides) * RATES.fare;
    this.lastRides = paid;
    // Duty on freight through the terminals.
    const fr = stats.freight, was = this.lastTrade;
    const trade = fr && was && fr.exports >= was.exports && fr.imports >= was.imports ? (fr.exports - was.exports) * RATES.exportLoad + (fr.imports - was.imports) * RATES.importLoad : 0;
    this.lastTrade = fr ? { exports: fr.exports, imports: fr.imports } : null;
    this.today.trade = (this.today.trade ?? 0) + trade;
    this.cash += trade;
    this.today.transit += transit;
    this.today.fares += fares;
    this.cash += fares - transit;
    this.today.property += prop;
    this.today.fuel += fuel;
    this.today.sales += sales;
    this.today.upkeep += upkeep;
    this.cash += prop + fuel + sales - upkeep;
    this.lastMetres = stats.metres;

    // ---- approval
    const hours = dt / 3600;
    if (stats.driving > 20) this.speedEma += (stats.avgSpeed - this.speedEma) * Math.min(1, hours * 0.6);
    this.parts.commuters = clamp(((this.speedEma * 3.6 - APPROVAL.slowKmh) / (APPROVAL.fastKmh - APPROVAL.slowKmh)) * 100, 0, 100);
    this.grief *= Math.pow(0.97, hours);
    this.parts.neighbourhoods = clamp(100 - APPROVAL.highwayWeight * this.nearHighwayShare(net, buildings, version) - this.grief, 0, 100);
    const hod = (clock % 86400) / 3600;
    if (hod > 9 && hod < 21) {
      let ok = 0, n = 0, empty = 0, full = 0;
      for (let k = 0; k < buildingIds.length; k++) {
        const b = buildings.get(buildingIds[k]);
        if (!b || isHome(b.kind) || b.kind === 'office' || b.kind === 'tower' || b.kind === 'smalloffice') continue;
        const used = occupancy[k * 2], total = occupancy[k * 2 + 1];
        if (!total) continue;
        n++;
        const f = used / total;
        if (f > 0.04 && f < 0.95) ok++; else if (f <= 0.04) empty++; else full++;
      }
      this.shops = { n, empty, full };
      if (n) this.parts.business += ((ok / n) * 100 - this.parts.business) * Math.min(1, hours * 0.5);
    }
    // Surroundings: how desirable the average home is (pollution, noise, parks, services... as the map views show it).
    if (this.homes) this.parts.surroundings += (clamp(this.homes.desire, 0, 100) - this.parts.surroundings) * Math.min(1, hours * 0.5);
    const W = APPROVAL_WEIGHTS, target = W.commuters * this.parts.commuters + W.neighbourhoods * this.parts.neighbourhoods + W.business * this.parts.business + W.surroundings * this.parts.surroundings;
    this.approval += (target - this.approval) * Math.min(1, hours * 0.25);

    // ---- calendar
    const h0 = Math.floor(this.lastClock / 3600), h1 = Math.floor(clock / 3600);
    this.lastClock = clock;
    for (let h = h0 + 1; h <= h1; h++) {
      if (h % 24 === 0) {
        this.yesterday = this.today;
        this.today = emptyLedger();
        this.onDay?.(this.yesterday);
      }
      this.onHour?.(h);
    }
  }

  /** Share of houses within earshot of a highway or ramp. */
  private nearHighwayShare(net: RoadNetwork, buildings: Map<number, Building>, version: number): number {
    if (this.nearHighwayCache.version === version) return this.nearHighwayCache.share;
    // The points along every highway and ramp, filed in squares as wide as "near": a home need only look in the
    // squares round its own (every home against every point took over a second on Manhattan, at every change).
    const R = APPROVAL.highwayNear, cells = new Map<number, V2[]>();
    const cellOf = (i: number, j: number) => (i + 32768) * 65536 + (j + 32768);
    for (const s of net.segs.values()) {
      if (s.type !== 'highway' && s.type !== 'ramp') continue;
      const c = net.cubic(s);
      for (let i = 0; i <= 16; i++) {
        const q = bez(c, i / 16), k = cellOf(Math.floor(q.x / R), Math.floor(q.y / R));
        (cells.get(k) ?? cells.set(k, []).get(k)!).push(q);
      }
    }
    let houses = 0, near = 0;
    for (const b of buildings.values()) {
      if (!isHome(b.kind)) continue;
      houses++;
      const p = centreOf(b), ci = Math.floor(p.x / R), cj = Math.floor(p.y / R);
      search: for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
        for (const q of cells.get(cellOf(ci + di, cj + dj)) ?? []) if (dist(q, p) < R) { near++; break search; }
      }
    }
    const share = houses ? near / houses : 0;
    this.nearHighwayCache = { version, share };
    return share;
  }
}


export function fmt(n: number): string {
  const a = Math.abs(n);
  const s = a >= 1e6 ? `${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M` : a >= 1e4 ? `${Math.round(a / 1000)}k` : Math.round(a).toLocaleString();
  return (n < 0 ? '-' : '') + s;
}
