import { clamp, dist, mul, right, tangent, type V2 } from '../net/geometry';
import type { RSeg } from '../net/network';
import { hasAccess, ROAD_TYPES } from '../net/roadTypes';
import { MAP_HALF } from '../config';
import { blocked, DEEP, brandName, deepenYard, lotAt, lotCorners, lotOf, brandOf, type Building, type BuildingKind, centreOf, curveSamples, isHome, isIndustry, KINDS, planBuilding, setTowerScale, FARM_SIZES, farmScale } from './buildings';
import { FARM_GROUND_MAX, FARM_NEEDS_WATER } from './living';
import type { World } from './world';
import { BuildingIndex } from './buildingIndex';
import { isCommercial, isTowerZone, TOWER_ZONES, ZONE_ORDER, ZONES, zoneAllows, zoneDensities, zoneFits, zoneOf, type ZoneId } from './zoning';
import { layPod } from './suburb';
import { deepLot, depthFor, fillGap, fitSize, GAP_FILLER, HOUSE_DEPTH_MAX, slotFree, wedgeFit } from './infill';
import { buildPacked, frontRuns, packs, packSite, PARTY_WALL, rangeOf, type PackSite } from './packing';
import { houseLots } from './regions';
import type { Wedge } from './wedge';
import { densityOf, heightOf, isMass, sizeOf, sizesOf, type Density, type SizeId } from './sizes';
import { indexNet } from '../net/shape';
import { PLOT } from './plots';

/** The size of building that fits a site (see fitSize), and on a wedge lot its wedge (see wedgeFit). */
type Fit = NonNullable<ReturnType<typeof fitSize>> & { wedge?: Wedge };
/** A site growth has chosen, and the size of building that fits it. */
interface Site { kind: BuildingKind; seg: RSeg; t: number; side: 1 | -1; seed: number; fit: Fit; near: Building[] }

/** What the growth model needs from the simulation and the treasury each hour. */
export interface GrowthInput {
  drivers: number;
  employed: number;
  approval: number;
  /** Cars per segment (both directions), for retail site choice. */
  segVolume: Map<number, number>;
}

export interface Deal {
  id: number;
  kind: BuildingKind;
  /** Where the corporation wants to build. */
  at: V2;
  need: { type: 'ramp'; within: number } | { type: 'lanes'; lanes: number };
  bonus: number;
  /** Game time the offer lapses. */
  expires: number;
  accepted: boolean;
  text: string;
  /** In the shared region: the player whose land the site is on (the offer is theirs alone). */
  for?: string;
  /** Which chain is asking: the seed its store will be built from (so the one that offered is the one that opens). */
  seed?: number;
}

/** Who a deal is with, by name. */
export const dealBrand = (d: { kind: BuildingKind; seed?: number }) => (d.seed !== undefined ? brandName(d.kind, d.seed) : null) ?? BRAND[d.kind];

const SUBDIVISION_NAMES = [
  'Whispering Pines Estates', 'Eagle Crest', 'Meadowbrook Commons', 'Fox Run', 'Willow Creek Reserve', 'Stonegate',
  'Heritage Oaks', 'Sunset Ridge', 'The Preserve at Quail Hollow', 'Brookfield Glen', 'Autumn Chase', 'Copper Canyon Villas',
];
const BRAND: Record<BuildingKind, string> = { house: 'A developer', rowhouse: 'A developer', apartments: 'A developer', police: 'The city', fire: 'The city', hospital: 'The hospital board', cemetery: 'The parish', park: 'The parks board', sportsfield: 'The parks board', stadium: 'The team', cinema: 'A cinema chain', amusement: 'A showman', parking: 'A parking company', parkinglarge: 'A parking company', garage: 'A parking company', megamart: 'A supercenter chain', office: 'SYNERGY PARK', tower: 'A developer', strip: 'A mall developer', shops: 'Main Street', burger: 'A fast-food chain', gas: 'Gulp Gas', school: 'The school district', warehouse: 'A logistics firm', factory: 'A manufacturer', datacenter: 'A tech company', power: 'The power company', waterworks: 'The water board', landfill: 'The county', sewage: 'The water board', wind: 'The power company', solar: 'The power company', hydro: 'The power company', recycling: 'The county', incinerator: 'The county', nuclear: 'The power company', watertreatment: 'The water board', sewageplant: 'The water board', wastepark: 'The county', primary: 'The school district', college: 'The college board', farm: 'A farmer', mine: 'A mining company', forestry: 'A timber company', seaport: 'The port authority', railyard: 'The railroad', airport: 'The airport authority', smalloffice: 'A local firm', storefront: 'Main Street', walkup: 'A developer' };

/** The news of a new farm: how big, and how many jobs. */
const farmNews = (b: Building) => `A farmer bought ${Math.round((b.w * b.d) / 10000)} hectares and planted crops: ${b.jobs} jobs, and fresh food for the town.`;
/** Households per store before another one opens. */
const RETAIL_PER: Partial<Record<BuildingKind, number>> = { gas: 90, burger: 120, shops: 110, storefront: 140, strip: 170, megamart: 450 };

/** Lots keep this far from the ends of a road (the junction and its corner). */
const EDGE = 10;

/** The narrowest frontage each zone builds on (an avenue or stroad's commercial lots run wider). */
const smallestLots = (big: boolean): Record<ZoneId, number> => ({ 'res-low': 18, 'res-med': 18, 'res-high': 46, 'res-tower': lotOf('apartments', 'tall').w, 'com-low': 20, 'com-med': big ? 44 : 40, 'com-high': KINDS.tower.w, 'com-tower': lotOf('tower', 'tall').w, office: 40, industrial: 116, farm: KINDS.farm.w });

/** Upzoned land is bought out only while its new zone is wanted more than this (see densify). */
const UPZONE_WANT = 0.05;
const DENSITY_RANK: Record<Density, number> = { low: 0, medium: 1, high: 2, tower: 3 };
/** Whether a building is of a zone's family but less dense than every model the zone builds (houses on high-density residential). */
const belowZone = (zone: ZoneId, b: Building) => {
  if (!zoneFits(zone, b.kind)) return false;
  const want = zoneDensities(zone), d = densityOf(b.kind, sizeOf(b));
  return !!want && !!d && DENSITY_RANK[d] < Math.min(...want.map((x) => DENSITY_RANK[x]));
};

/** Water coverage a farmer needs before settling (when FARM_NEEDS_WATER). */
const FARM_WATER = 0.8;

/** Households per warehouse or factory: the city's shops need stocking, and not everyone works in an office. */
const INDUSTRY_PER: Partial<Record<BuildingKind, number>> = { warehouse: 260, factory: 420 };

/** A road type's name with its article, for the news: "an avenue", "a street". */
const aRoad = (name: string) => `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name.toLowerCase()}`;
/** What a zone builds, in a word or two that reads after "more" or "to build": housing, shops, offices, industry. */
export const zoneWord = (z: ZoneId) => (z.startsWith('res-') ? 'housing' : z === 'com-low' || z === 'com-med' ? 'shops' : z === 'com-high' ? 'downtown offices' : ZONES[z].name.toLowerCase());

/**
 * The shared world (Growth.boom) is a sandbox: every zone is wanted all the time, and each pulse builds this
 * much faster than its share. The caps keep a pulse's work bounded (each lot searched for scans the city's
 * buildings), so the server stays light however much is zoned.
 */
export const BOOM = { speed: 2, homes: 10, shops: 2 };

/**
 * A pulse that builds an apartment block, a tower or a big employer on a zone with plenty of free frontage goes on
 * to build another there, and another, while each finds a site: one more for every `per` metres free, at most
 * `most` in all, and none once the pulse has taken `ms`. A street or two zoned still fills a lot at a time, but a
 * district zoned at once (tens of kilometres of frontage) no longer waits for one block a pulse, which took hours.
 * A site that no longer fits ends the run at once, so a city whose "free" frontage is all odd gaps (New York's)
 * pays one search, as before.
 */
export const BURST = { per: 2000, most: 6, ms: 40 };

/**
 * Farms on farmland. Land is zoned for farms because a player wants farms, but a farmer used to come along on one
 * growth pulse in twelve online (one about every two and a half real minutes) and a quarter of the daytime hours
 * offline, one farm at a time, however much was zoned. Now farmland is tried on most pulses (`odds` times a pulse's
 * share of an hour) and on every daytime hour, and a try goes on to the next farm while sites fit: one more for every
 * `per` metres of free farm frontage (a big spread takes up to 420), at most `most`. Under `need` metres free, no
 * farm fits anywhere and the search is skipped. How many farms the town supports (and so what they earn) is as before.
 */
export const FARMS = { odds: 2, hourly: 0.8, per: 600, most: 4, need: KINDS.farm.w };
/**
 * A pulse goes on placing homes only while the next, at what the dearest so far has cost, would be done before the
 * pulse has taken `ms`: the rest of the pulse's homes wait for the next pulse (the backlog is capped, see pulse).
 */
export const HOMES = { ms: 120 };
/**
 * A building that grew on zoned land and has had no road for this many game hours (a day) is torn down; one placed
 * by hand stands until bulldozed. The zoning stays with its road, so the lot fills again if that road comes back.
 */
export const CUT_OFF_HOURS = 24;

const wantHomes = (jobs: number, workers: number, region: boolean) => {
  const want = Math.max(0, (jobs - workers) / 1.6) + 2;
  return region ? Math.max(want, 16) : want;
};

/**
 * The demand meters and what is behind them (the interface explains them with this): households and
 * jobs, the workers among the drivers, households wanting to move in, and the shops and industry that
 * the number of households calls for but that are not there yet. `educated`: how well schooled the
 * workforce is (Living.education.workforce): employers only open offices for workers they can hire.
 */
/** What demand is worked out from: the homes, the jobs and how many there are of each kind (online, the server sends the region's). */
export interface Census { houses: number; jobs: number; kinds: Partial<Record<BuildingKind, number>> }
export function census(buildings: Iterable<Building>): Census {
  const t: Census = { houses: 0, jobs: 0, kinds: {} };
  for (const b of buildings) { t.houses += b.households; t.jobs += b.jobs; t.kinds[b.kind] = (t.kinds[b.kind] ?? 0) + 1; }
  return t;
}

export function demandWhy(from: Iterable<Building> | Census, drivers: number, region: boolean, educated = 1) {
  const { houses, jobs, kinds } = 'kinds' in from ? from : census(from);
  const short = (per: Partial<Record<BuildingKind, number>>) => (Object.entries(per) as [BuildingKind, number][])
    .map(([kind, each]) => ({ kind, short: Math.max(0, Math.floor(houses / each) - (kinds[kind] ?? 0)), each })).filter((x) => x.short > 0);
  const workers = drivers * 0.85, want = wantHomes(jobs, workers, region), retail = short(RETAIL_PER), industry = short(INDUSTRY_PER);
  const sum = (l: { short: number }[]) => l.reduce((n, x) => n + x.short, 0);
  const demand = { r: Math.min(1, 0.2 + (want - 2) / 8), c: Math.min(1, sum(retail) / 4), o: Math.min(1, Math.max(0, workers - jobs) / 300) * educated, i: Math.min(1, sum(industry) / 3) };
  return { demand, houses, jobs, workers, want, retail, industry, educated };
}

/**
 * Sprawl: developers and corporations build where there is demand. Congestion
 * and low approval only slow growth; they never stop it or knock anything down.
 */
export class Growth {
  deals: Deal[] = [];
  private nextDeal = 1;
  private rng = 777;
  private namesUsed = 0;
  private lastSubdivision = -99;

  /** No corporate offers (towns saved from the old tutorial: one thing at a time). */
  noDeals = false;

  /**
   * The shared world (set by the server): every zone is wanted all the time, so zoned lots fill as fast as
   * players zone them, whatever the city's books say (see BOOM). Single player works demand out from the city.
   */
  boom = false;

  /**
   * Where the news from the last hour() or pulse() happened, by its text, for news about one building: online,
   * the server tells only the player whose land it is on (another town's new apartments are not your news).
   */
  newsAt = new Map<string, V2>();
  private told(b: Building, text: string): string {
    this.newsAt.set(text, centreOf(b));
    return text;
  }

  constructor(private readonly world: World) {}

  /** The buildings by cell (see nearby), made when first asked. */
  private index: BuildingIndex | null = null;
  /** Metres of frontage in use, by road side (see usedFrontage), kept while the buildings stay as they were. */
  private frontageUsed: { stamp: string; used: Map<number, number> } | null = null;
  /** The start of an hour or a pulse: whatever changed in between (a building replaced in place, say), look afresh. */
  private freshen(): void {
    this.index?.invalidate();
    this.frontageUsed = null;
  }

  save() {
    return { noDeals: this.noDeals, deals: this.deals, nextDeal: this.nextDeal, rng: this.rng, namesUsed: this.namesUsed, lastSubdivision: this.lastSubdivision };
  }

  load(o: ReturnType<Growth['save']>): void {
    Object.assign(this, o);
  }

  private rnd(): number {
    this.rng = (this.rng * 1664525 + 1013904223) >>> 0;
    return this.rng / 4294967296;
  }

  /**
   * Growth speed: 1 is a healthy town; unhappy voters slow it down. (Congestion counts once, through
   * approval's commuters part: it used to be multiplied in again here.)
   */
  rate(inp: GrowthInput): number {
    const mood = clamp(inp.approval / 60, 0.3, 1.3);
    // Nobody builds where the lights go out: short utilities slow everything down.
    const m = mood * (0.35 + 0.65 * this.world.living.coverage());
    return this.boom ? Math.max(1, m) : m;
  }

  /** Whether the city wants another of a shop or industry kind (one per `per` households; always, in a boom, but big boxes still negotiate). */
  private lacks(kind: BuildingKind, per: number, houses: number, have: number): boolean {
    return (this.boom && kind !== 'megamart') || have < Math.floor(houses / per);
  }

  /** One game hour. Returns news for the player. */
  hour(h: number, inp: GrowthInput): string[] {
    const w = this.world, news: string[] = [];
    this.newsAt.clear();
    this.freshen();
    this.segVolume = inp.segVolume;
    let houses = 0;
    for (const b of w.buildings.values()) houses += b.households;
    let jobs = 0;
    for (const b of w.buildings.values()) jobs += b.jobs;
    const workers = inp.drivers * 0.85;
    const m = this.rate(inp);
    const hod = h % 24;

    // ---- homes: people move in while there are jobs (and a little cheap-land sprawl anyway)
    const want = this.wantHomes(jobs, workers);
    // Builders keep up with demand: a handful of homes an hour when it's quiet, a few dozen when people are queueing to move in.
    let n = Math.round(Math.min(want, 40) * 0.6 * m + this.rnd() * 0.5);
    let placed = 0, misses = 0;
    while (n-- > 0 && misses < 4) { if (this.placeHome()) placed++; else misses++; }
    // Where land is held in plots, developers don't lay streets of their own: the plot's owner plans the roads.
    if (!w.plots && placed < Math.min(want, 20) * 0.5 * m && h - this.lastSubdivision >= (want > 10 ? 2 : 4)) {
      const name = this.newSubdivision();
      if (name) { this.lastSubdivision = h; news.push(`New subdivision: ${name}. The developer built the street; you maintain it forever.`); }
    }

    // ---- jobs: offices follow workers; once there is a downtown, it grows upward
    const towers = [...w.buildings.values()].filter((b) => b.kind === 'tower');
    const downtown = towers.length ? { x: towers.reduce((m2, b) => m2 + b.ox, 0) / towers.length, y: towers.reduce((m2, b) => m2 + b.oy, 0) / towers.length } : null;
    setTowerScale(0.8 + houses / 2500);
    if ((this.boom || workers - jobs > 40) && this.rnd() < 0.3 * m * this.world.living.education.workforce) {
      // Office zoning decides where: towers near downtown, office parks out by the highway, a new downtown on office-zoned streets.
      // Small practices and low-rises open anywhere that is zoned for it; the big employers follow below.
      const b = (this.rnd() < 0.4 ? this.placeCommercial('smalloffice') : null)
        ?? (downtown && this.rnd() < 0.7 ? this.placeCommercial('tower', downtown, 600) : null) ?? this.placeCommercial('office') ?? this.placeCommercial('tower') ?? this.placeCommercial('smalloffice');
      if (b) news.push(b.kind === 'tower' && b.jobs < 50 ? 'A downtown lot becomes parking.' : b.kind === 'tower' ? `A ${Math.round(Math.max(...b.blocks.map((k) => (k.y0 ?? 0) + k.h)))} m tower rises downtown: ${b.jobs} jobs.` : this.told(b, `${b.sign?.text ?? KINDS[b.kind].name} opened: ${b.jobs} jobs, ${b.spaces.length} parking spaces.`));
    }
    // ---- apartments on high-density residential frontage when housing is short (clustering near downtown)
    for (let k = 0; k < (want > 10 ? 3 : 1); k++) {
      if (this.rnd() > (want > 3 ? 0.4 : 0.1) * m) continue;
      const b = this.placeCommercial('apartments');
      if (b) news.push(this.told(b, `New apartments: ${b.households} households.`));
    }

    // ---- demand meters, and a nudge when demand has nowhere to go
    this.refreshDemand(inp.drivers);
    this.growTowers(0.5 * m, news);
    if (hod === 12) {
      const zoned = (z: (x: ZoneId | undefined) => boolean) => !this.frontage(new Set(['street', 'avenue', 'stroad']), 1, undefined, Infinity, z).next().done;
      if (this.demand.r > 0.5 && !zoned((z) => z === 'res-low' || z === 'res-med' || z === 'res-high' || z === 'res-tower')) news.push('People want to move here, but no frontage is zoned residential.');
      if (this.demand.o > 0.5 && !zoned((z) => z === 'office')) news.push('Employers are looking for office space: zone some office frontage.');
      if (this.demand.c > 0.5 && !zoned((z) => isCommercial(z))) news.push('Shops want to open near the new rooftops: zone some commercial frontage.');
      if (this.demand.i > 0.5 && !zoned((z) => z === 'industrial')) news.push(`Warehouses and factories are looking for land: zone some industrial frontage${this.world.zoningRules === 'classic' ? ' on an avenue or stroad' : ''}.`);
      news.push(...this.noonNews(houses, workers - jobs));
    }

    // ---- rezoned land changes hands: developers buy out what stood there before, when the new zone is wanted
    const redone = this.redevelop(m);
    if (redone) news.push(redone);
    // ---- upzoned land fills in denser: a few older, lower buildings at a time make way for what it is zoned for now
    this.noticeUpzoning();
    const denser = this.densify(m);
    if (denser) news.push(denser);
    // ---- and what grew there and has been cut off from the roads for a day comes down
    const torn = this.tearDownCutOff();
    if (torn) news.push(torn);

    // ---- industry follows the city too: warehouses to stock its shops, factories for the jobs
    if (hod >= 7 && hod <= 18) {
      for (const [kind, per] of Object.entries(INDUSTRY_PER) as [BuildingKind, number][]) {
        const have = [...w.buildings.values()].filter((b) => b.kind === kind).length;
        if (!this.lacks(kind, per, houses, have) || this.rnd() > 0.3 * m) continue;
        const b = this.placeCommercial(kind);
        if (b) news.push(this.told(b, `${b.sign?.text ?? KINDS[kind].name} opened: ${b.jobs} jobs, and trucks at all hours.`));
      }
    }

    // ---- a high school for every ~700 homes, somewhere among them; outside the region, an elementary school for every ~1000
    if (hod === 9 && this.rnd() < 0.3 * m && this.addSchool(houses)) news.push('The school district opened a new high school. Every student arrives by car.');
    if (hod === 10 && !w.plots && this.rnd() < 0.3 * m && this.addSchool(houses, 'primary')) news.push('A new elementary school opened. The drop-off line reaches the avenue.');

    // ---- farms on farmland, while the soil is clean (and there is water, when FARM_NEEDS_WATER)
    if (hod >= 6 && hod <= 18 && this.rnd() < FARMS.hourly * m) {
      this.pulseStart = performance.now();
      this.freeByZone = null;
      this.burst(['farm'], () => this.addFarm(houses), (b) => news.push(this.told(b, farmNews(b))), FARMS);
    }

    // ---- gaps in built-up streets fill in, and gardens reach back into the blocks
    if (hod >= 8 && hod <= 18) { this.infill(); this.deepenGardens(); }

    // ---- retail follows rooftops (sooner when the city is short of shops)
    if (hod >= 8 && hod <= 18) {
      for (const [kind, per] of Object.entries(RETAIL_PER) as [BuildingKind, number][]) {
        const have = [...w.buildings.values()].filter((b) => b.kind === kind).length;
        if (!this.lacks(kind, per, houses, have) || this.rnd() > (0.3 + 0.4 * this.demand.c) * m) continue;
        if (kind === 'megamart') { this.offerDeal(h, 'megamart'); continue; } // big boxes negotiate
        const b = this.placeCommercial(kind);
        if (b) news.push(this.told(b, `${b.sign?.text ?? KINDS[kind].name} opened on ${aRoad(ROAD_TYPES[w.net.segs.get(b.access?.seg ?? -1)?.type ?? 'avenue'].name)}.`));
      }
      // Downtown grows from the commercial meter too (as well as from the hunt for office space above): an office
      // high-rise on downtown frontage (only towers: see DENSE_ONLY in zoning.ts), while the city wants more commerce.
      if (this.demand.c > 0.2 && this.rnd() < (0.15 + 0.35 * this.demand.c) * m) {
        const b = (downtown ? this.placeCommercial('tower', downtown, 1500, undefined, 'com-high') : null)
          ?? this.placeCommercial('tower', undefined, 500, undefined, 'com-high');
        if (b) news.push(`${b.sign?.text ?? KINDS[b.kind].name} rose downtown: ${b.jobs} jobs.`);
      }
    }

    // ---- a corporation comes calling most mornings
    if (hod === 10 && (w.plots ? this.deals.filter((d) => !d.accepted).length < 6 : !this.deals.some((d) => !d.accepted)) && this.rnd() < 0.7) {
      const kind: BuildingKind = this.rnd() < 0.6 ? 'megamart' : 'office';
      if (this.offerDeal(h, kind)) news.push(`${dealBrand(this.deals[this.deals.length - 1])} has an offer for you.`);
    }

    // ---- deals
    news.push(...this.checkDeals(h, inp));
    return news;
  }

  /**
   * Households that want to move in this hour: more jobs than workers draws
   * people, and there is always a trickle. A shared region is a metropolis
   * people are moving to: its suburbs fill steadily whatever downtown's books
   * say (and offices then follow the new workers).
   */
  private wantHomes(jobs: number, workers: number): number {
    return this.boom ? 40 : wantHomes(jobs, workers, !!this.world.plots);
  }

  /** Work out the demand meters from what stands in the city now (also done every hour and every pulse); in a boom, every meter is full. */
  refreshDemand(drivers: number): void {
    if (this.boom) { this.demand = { r: 1, c: 1, o: 1, i: 1 }; return; }
    this.demand = demandWhy(this.world.buildings.values(), drivers, !!this.world.plots, this.world.living.education.workforce).demand;
  }

  private homeCarry = 0;
  /** The last pulse's homes all missed (see pulse). */
  private homesStuck = false;
  /** For the server's /debug page. */
  lastPulse = { homes: 0, news: 0 };

  /**
   * A share of an hour's building, for a world that runs in real time (online):
   * called every few game minutes, so zoned land fills steadily instead of in
   * one batch an hour. Homes, shops and industry only; everything else stays hourly.
   */
  pulse(inp: GrowthInput, share: number): string[] {
    const w = this.world, news: string[] = [];
    this.newsAt.clear();
    this.freshen();
    this.pulseStart = performance.now();
    this.freeByZone = null;
    if (this.boom) share *= BOOM.speed;
    let houses = 0, jobs = 0;
    const kinds = new Map<BuildingKind, number>();
    for (const b of w.buildings.values()) { houses += b.households; jobs += b.jobs; kinds.set(b.kind, (kinds.get(b.kind) ?? 0) + 1); }
    const m = Math.max(0.5, this.rate(inp));
    this.segVolume = inp.segVolume;
    this.refreshDemand(inp.drivers);
    this.homeCarry = Math.min(this.boom ? BOOM.homes : 12, this.homeCarry + Math.min(this.wantHomes(jobs, inp.drivers * 0.85), 40) * 0.6 * m * share * 2);
    // (a lot that doesn't fit is no reason to give up the pulse: a few misses, as in hour(), and what is left waits for the next;
    // after a pulse that built none, one try a pulse until one does, so a town that is full costs no more than it did)
    let misses = 0, placed = 0;
    const tries = this.homesStuck ? 1 : 4;
    // (in a boom up to ten homes a pulse, and on a big map each can take tens of milliseconds: after the first try,
    // another only while, at what the dearest so far cost, it would be done inside HOMES.ms; the rest wait their turn)
    let dearest = 0;
    while (this.homeCarry >= 1 && misses < tries) {
      const t = performance.now();
      if ((placed || misses) && t - this.pulseStart + dearest > HOMES.ms) break;
      const b = this.placeHome();
      dearest = Math.max(dearest, performance.now() - t);
      if (b) { this.homeCarry--; placed++; } else misses++;
    }
    if (misses >= tries) {
      this.homesStuck = !placed;
      if (!this.homeFrontage()) this.homeCarry = 0; // nowhere zoned for them: no backlog to flood in when someone zones
    } else if (placed) this.homesStuck = false;
    const count = (kind: BuildingKind) => kinds.get(kind) ?? 0; // (homes went up since, not shops or industry)
    // At most one shop a pulse (BOOM.shops in a boom): about one every minute or two while the city is short of them. Try
    // the kinds the city lacks in a random order, and take the first that finds a site (most kinds need an avenue or stroad).
    if (this.rnd() < (0.3 + 0.6 * this.demand.c) * m) {
      const short = (Object.entries(RETAIL_PER) as [BuildingKind, number][]).filter(([kind, per]) => kind !== 'megamart' && this.lacks(kind, per, houses, count(kind))).map(([kind]) => kind);
      for (let k = short.length - 1; k > 0; k--) { const j = Math.floor(this.rnd() * (k + 1)); [short[k], short[j]] = [short[j], short[k]]; }
      let opened = 0;
      for (const kind of short) {
        const b = this.placeCommercial(kind);
        if (!b) continue;
        news.push(this.told(b, `${b.sign?.text ?? KINDS[kind].name} opened on ${aRoad(ROAD_TYPES[w.net.segs.get(b.access?.seg ?? -1)?.type ?? 'avenue'].name)}.`));
        if (++opened >= (this.boom ? BOOM.shops : 1)) break;
      }
    }
    // In a boom the bigger employers come every pulse too, not only on the hour: offices on office frontage, towers downtown.
    if (this.boom && this.rnd() < 0.5 * m * share * 3) {
      this.burst(['office', 'com-high'], () => this.placeCommercial('office') ?? this.placeCommercial('tower', undefined, 500, undefined, 'com-high'),
        (b) => news.push(this.told(b, `${b.sign?.text ?? KINDS[b.kind].name} opened: ${b.jobs} jobs.`)));
    }
    for (const [kind, per] of Object.entries(INDUSTRY_PER) as [BuildingKind, number][]) {
      if (!this.lacks(kind, per, houses, count(kind)) || this.rnd() > (0.3 + 0.6 * this.demand.i) * m * share * 2) continue;
      const b = this.placeCommercial(kind);
      if (b) news.push(this.told(b, `${b.sign?.text ?? KINDS[kind].name} opened: ${b.jobs} jobs, and trucks at all hours.`));
    }
    // Small offices while there are more workers than jobs.
    if (this.demand.o > 0.05 && this.rnd() < (0.3 + 0.6 * this.demand.o) * m * share * 3) {
      const b = this.placeCommercial('smalloffice');
      if (b) news.push(this.told(b, `${b.sign?.text ?? KINDS.smalloffice.name} opened: ${b.jobs} jobs.`));
    }
    // In the shared region downtown's jobs keep the region's office meter at nothing, yet each town's goals ask for
    // jobs on its own land: a town with many more homes than jobs draws small offices to its own zoned frontage.
    if (w.plots) for (const b of this.townOffices(m * share)) news.push(this.told(b, `${b.sign?.text ?? KINDS.smalloffice.name} opened: ${b.jobs} jobs, for the people next door.`));
    if (this.rnd() < FARMS.odds * m * share * 2) this.burst(['farm'], () => this.addFarm(houses), (b) => news.push(this.told(b, farmNews(b))), FARMS);
    // Gaps: where a street's standard lots have left a strip too narrow for another, something narrower goes in.
    if (this.rnd() < 0.7 * m) { this.infill(); this.deepenGardens(); }
    // Apartments on high-density frontage, about one block a game hour while people are queueing to move in.
    if (this.rnd() < m * share * 2) this.burst(['res-high', 'res-med'], () => this.placeCommercial('apartments'), (b) => news.push(this.told(b, `New apartments: ${b.households} households.`)));
    this.growTowers(0.5 * m * share * 3, news, true);
    this.lastPulse = { homes: w.buildings.size, news: news.length };
    return news;
  }

  /**
   * Tower zones are there because a player asked for towers, so they don't wait their turn with the rest of the
   * high-density land: while what a zone builds is wanted, one more goes up on it at these odds, wherever it is zoned.
   */
  private growTowers(odds: number, news: string[], burst = false): void {
    const zoned = new Set<string>();
    for (const s of this.world.net.segs.values()) { if (s.zones?.l) zoned.add(s.zones.l); if (s.zones?.r) zoned.add(s.zones.r); }
    for (const [zone, kind] of Object.entries(TOWER_ZONES) as [ZoneId, BuildingKind][]) {
      if (!zoned.has(zone) || this.wants(zone) <= 0.05 || this.rnd() > odds) continue;
      const place = () => this.placeCommercial(kind, undefined, 500, undefined, zone);
      const told = (b: Building) => news.push(this.told(b, `A ${Math.round(heightOf(b))} m ${kind === 'tower' ? `tower rose downtown: ${b.jobs} jobs` : `residential tower rose: ${b.households} households`}.`));
      if (burst) this.burst([zone], place, told);
      else { const b = place(); if (b) told(b); }
    }
  }

  /** When this pulse began (see BURST). */
  private pulseStart = 0;
  /** Metres of frontage free on each zone this pulse (see BURST), worked out when first asked. */
  private freeByZone: Map<ZoneId, number> | null = null;

  /**
   * Build with `place` once, then again while it keeps finding sites, as many times as the zones' free frontage
   * allows (see BURST; farms pass FARMS for their own lot sizes). Returns how many were built.
   */
  private burst(zones: ZoneId[], place: () => Building | null, built: (b: Building) => void, size: { per: number; most: number; need?: number } = BURST): number {
    if (!this.freeByZone) {
      const net = this.world.net, used = this.usedFrontage(), free = (this.freeByZone = new Map());
      for (const s of net.segs.values()) {
        if (!s.zones) continue;
        const len = dist(net.cubic(s).p0, net.cubic(s).p3);
        for (const side of [1, -1] as const) {
          const z = zoneOf(s, side);
          if (z) free.set(z, (free.get(z) ?? 0) + Math.max(0, len - (used.get(s.id * 2 + (side === 1 ? 1 : 0)) ?? 0)));
        }
      }
    }
    const free = zones.reduce((a, z) => a + (this.freeByZone!.get(z) ?? 0), 0);
    if (free < (size.need ?? 0)) return 0; // (nothing would fit: spare the search)
    const most = clamp(Math.floor(free / size.per), 1, size.most);
    // (the first always goes ahead, as before there were bursts; another only if, at what the dearest so far cost, it
    // would be done before the pulse has taken BURST.ms: on a big map one search and build can take 100 ms or more,
    // and checking only that the time wasn't up yet let a pulse run on past it by that much again)
    let n = 0, dearest = 0;
    for (let k = 0; k < most; k++) {
      const t = performance.now();
      if (k > 0 && t - this.pulseStart + dearest > BURST.ms) break;
      const b = place();
      dearest = Math.max(dearest, performance.now() - t);
      if (!b) break;
      built(b);
      n++;
    }
    return n;
  }

  /** Small offices for the towns (shared region) with fewer than half as many jobs as homes, on their own land. */
  private townOffices(share: number): Building[] {
    const w = this.world, plots = w.plots!, out: Building[] = [];
    const land = new Map<string, number[]>();
    for (const [k, who] of plots.owner) (land.get(who) ?? land.set(who, []).get(who)!).push(k);
    for (const [who, t] of w.stats.towns(land.keys())) {
      if (t.households < 50 || t.jobs >= t.households * 0.5) continue;
      const lack = Math.min(1, (t.households * 0.5 - t.jobs) / 150);
      if (this.rnd() > (0.3 + 0.6 * lack) * share * 3 * w.living.education.workforce) continue;
      const mine = land.get(who)!, c = plots.corner(mine[Math.floor(this.rnd() * mine.length)]);
      const b = this.placeCommercial('smalloffice', { x: c.x + PLOT / 2, y: c.y + PLOT / 2 }, PLOT * 0.71);
      if (!b) continue;
      if (plots.ownerAt(centreOf(b)) !== who) { w.buildings.delete(b.id); continue; } // (it went next door)
      out.push(b);
    }
    return out;
  }

  // ------------------------------------------------------------ placement

  /**
   * Random frontage candidates on roads of the given types, on sides whose zone passes `zone` (if given).
   * With `even`, the frontage is shared out in equal slots (as many lots of `pitch` as fit, and the leftover
   * spread between them, not left at the end), and `slot` is each one's width: city lots that take the whole
   * slot meet their neighbours wall to wall.
   */
  private *frontage(types: Set<string>, tries: number, near?: V2, radius = Infinity, zone?: (z: ZoneId | undefined) => boolean, need = 0, pitch?: (z: ZoneId | undefined, seg: RSeg, side: 1 | -1) => number, even = false): Generator<{ seg: RSeg; t: number; side: 1 | -1; zone?: ZoneId; slot: number }> {
    const net = this.world.net, sides = this.frontageSides(types, near, radius, zone, need);
    if (!sides.length) return;
    const total = sides.reduce((a, b) => a + b.len, 0);
    for (let k = 0; k < tries; k++) {
      let r = this.rnd() * total, i = 0;
      while (r > sides[i].len && i < sides.length - 1) r -= sides[i++].len;
      const { seg, side } = sides[i];
      const z = zoneOf(seg, side), w = pitch?.(z, seg, side) ?? 0, full = dist(net.cubic(seg).p0, net.cubic(seg).p3);
      // With a lot width, lots sit on a grid along the road, side by side: dropped at random they leave gaps
      // a little too small for anything, and a street is "full" at two thirds of what it could hold.
      const slots = w > 0 ? Math.floor((full - 2 * EDGE) / w) : 0, sw = even && slots > 0 ? (full - 2 * EDGE) / slots : w;
      const t = slots > 0 ? (EDGE + (Math.floor(this.rnd() * slots) + 0.5) * sw) / full : 0.08 + this.rnd() * 0.84;
      yield { seg, t, side, zone: z, slot: sw };
    }
  }

  /** The road sides `frontage` picks from, and the frontage each has free (see `need` there). */
  private frontageSides(types: Set<string>, near?: V2, radius = Infinity, zone?: (z: ZoneId | undefined) => boolean, need = 0): { seg: RSeg; side: 1 | -1; len: number }[] {
    const net = this.world.net;
    const sides: { seg: RSeg; side: 1 | -1; len: number }[] = [];
    // With `need` (the width of what is to be built), sides are picked by how much frontage is still free,
    // and sides without room are skipped: otherwise a city of full streets wastes every try on them.
    const used = need > 0 ? this.usedFrontage() : null;
    for (const s of net.segs.values()) {
      if (!types.has(s.type) || (near && dist(net.pointAt(s, 0.5), near) > radius + 150)) continue;
      const len = dist(net.cubic(s).p0, net.cubic(s).p3);
      for (const side of [1, -1] as const) {
        if (zone && !zone(zoneOf(s, side))) continue;
        const free = used ? len - (used.get(s.id * 2 + (side === 1 ? 1 : 0)) ?? 0) : len;
        if (free >= need) sides.push({ seg: s, side, len: free });
      }
    }
    return sides;
  }

  /**
   * Finish off a zoned street: one building in a gap that a standard lot no
   * longer fits (a narrow house, a walk-up, a shopfront: see infill.ts). Only
   * on sides that already have buildings, and only while there is demand for
   * that kind of thing. Returns what was built, if anything.
   */
  /** Road sides found to have no gap, and how much was built on them at the time (so they aren't searched again until that changes). */
  private noGap = new Map<number, number>();

  infill(): Building | null {
    const w = this.world, net = w.net, used = this.usedFrontage();
    const sides: { seg: RSeg; side: 1 | -1; zone: ZoneId; key: number; built: number }[] = [];
    for (const s of net.segs.values()) {
      if (!s.zones || !hasAccess(s)) continue;
      for (const side of [1, -1] as const) {
        const zone = zoneOf(s, side);
        if (!zone || !GAP_FILLER[zone]) continue;
        if ((isCommercial(zone) ? this.demand.c : this.demand.r) <= 0.05) continue;
        if (isCommercial(zone) && s.type === 'stroad') continue; // shopfronts want a walkable street
        const key = s.id * 2 + (side === 1 ? 1 : 0), built = used.get(key) ?? 0;
        if (built < 30 && !packs(GAP_FILLER[zone]!.filler)) continue; // an empty street has no gaps yet, only room (packing measures the frontage itself: see packGap)
        if (this.noGap.get(key) === built) continue; // looked already, and nothing has been built there since
        sides.push({ seg: s, side, zone, key, built });
      }
    }
    // (roads gone are forgotten: every edit gives the roads it touches new ids)
    if (this.noGap.size > 2 * net.segs.size + 1000) for (const key of this.noGap.keys()) if (!net.segs.has(key >> 1)) this.noGap.delete(key);
    if (!sides.length) return null;
    const idx = indexNet(net.snapshot());
    for (let tries = Math.min(3, sides.length); tries > 0; tries--) {
      const { seg, side, zone, key, built } = sides.splice(Math.floor(this.rnd() * sides.length), 1)[0];
      const c = net.cubic(seg), reach = dist(c.p0, c.p3) / 2 + 90;
      const filler = GAP_FILLER[zone]!, seed = (this.rnd() * 1e9) | 0;
      const b = packs(filler.filler) ? this.packGap(seg, side, filler.standard, filler.filler, seed) : fillGap(net, seg, side, zone, seed, this.nearby(net.pointAt(seg, 0.5), reach), idx);
      if (!b || !inMap({ x: b.ox, y: b.oy }) || !this.landOk(b)) { this.noGap.set(key, built); continue; }
      w.place(b);
      return b;
    }
    return null;
  }

  /**
   * A gap on this side of a road too narrow for the zone's standard building but wide enough for its filler (a
   * walk-up, a storefront), filled exactly: packed against its neighbours, as wide as the gap (see packing.ts).
   */
  private packGap(seg: RSeg, side: 1 | -1, standard: BuildingKind, filler: BuildingKind, seed: number): Building | null {
    const net = this.world.net, along = this.alongside(seg), full = rangeOf(standard).minW, small = rangeOf(filler).minW;
    const m = net.cubic(seg), len = dist(m.p0, m.p3);
    for (const r of frontRuns(net, seg, side, along)) { // (measured afresh: a side is asked about only when something was built on it)
      if (r.len < small - 0.01 || (r.len >= full && standard !== filler)) continue;
      const p = packSite(net, filler, seg, Math.max(0.01, Math.min(0.99, (r.s0 + r.len / 2) / len)), side, along, true, undefined, this.onOneHolding);
      const b = p && buildPacked(net, p, along, seed, this.onOneHolding);
      if (b) return b;
    }
    return null;
  }

  /** Metres of frontage taken up by lots on each side of each road (key: segment id x 2, +1 for the right side). */
  private usedFrontage(): Map<number, number> {
    // (asked for every lot a pulse looks for: worked out once, until a building comes or goes)
    const stamp = this.world.buildingsStamp;
    if (this.frontageUsed?.stamp === stamp) return this.frontageUsed.used;
    const used = new Map<number, number>();
    for (const b of this.world.buildings.values()) {
      if (!b.access) continue;
      const k = b.access.seg * 2 + (b.access.side === 1 ? 1 : 0);
      used.set(k, (used.get(k) ?? 0) + b.w);
    }
    this.frontageUsed = { stamp, used };
    return used;
  }

  /**
   * What is zoned on each side of a road, how much frontage is free, and what (if anything) is holding it up.
   * For the road inspector: the answer to "why is nothing building here?".
   */
  frontageReport(s: RSeg): { side: 1 | -1; zone: ZoneId | undefined; free: number; note: string }[] {
    const net = this.world.net, used = this.usedFrontage();
    const len = dist(net.cubic(s).p0, net.cubic(s).p3);
    const big = s.type === 'avenue' || s.type === 'stroad', classic = this.world.zoningRules === 'classic';
    const smallest = smallestLots(big);
    // (buildings on this road from before it was rezoned, on each side)
    const misfits = (side: 1 | -1) => { let n = 0; for (const b of this.world.buildings.values()) if (b.access?.seg === s.id && b.access.side === side && this.misfit(b)) n++; return n; };
    const lower = (side: 1 | -1) => { let n = 0; for (const b of this.world.buildings.values()) if (b.access?.seg === s.id && b.access.side === side && this.underbuilt(b)) n++; return n; };
    return ([1, -1] as const).map((side) => {
      const zone = zoneOf(s, side), free = Math.max(0, len - (used.get(s.id * 2 + (side === 1 ? 1 : 0)) ?? 0));
      const d = this.demand;
      let note: string;
      if (!hasAccess(s)) note = 'No frontage: this road has no driveways.';
      else if (!zone) note = 'Not zoned: nothing will build.';
      else if (classic && zone === 'industrial' && !big) note = 'Industry needs an avenue or stroad.';
      else if (zone === 'farm' && this.world.living.groundAt(net.pointAt(s, 0.5)) > FARM_GROUND_MAX) note = 'The soil here is too polluted to farm.';
      else if (misfits(side) && free < smallest[zone] + 2 * EDGE) note = `Built up before it was rezoned: ${misfits(side)} older building${misfits(side) === 1 ? '' : 's'} still stand${misfits(side) === 1 ? 's' : ''} here. ${this.wants(zone) > 0.05 ? 'Developers are buying them out to build' : 'Developers will buy them out to build'} ${zoneWord(zone)} ${this.wants(zone) > 0.05 ? 'now' : 'once it is wanted'}, or bulldoze them yourself.`;
      else if (lower(side) && free < smallest[zone] + 2 * EDGE) note = `Upzoned: ${lower(side)} older, lower building${lower(side) === 1 ? '' : 's'} still stand${lower(side) === 1 ? 's' : ''} here. ${this.wants(zone) > UPZONE_WANT ? 'Developers are buying them out a lot or two at a time to build' : 'Developers will buy them out to build'} ${ZONES[zone].name.toLowerCase()} ${this.wants(zone) > UPZONE_WANT ? 'now' : 'once it is wanted'}, or bulldoze them yourself.`;
      else if (free < smallest[zone] + 2 * EDGE) note = 'Full: no room for another lot.';
      else if (zone === 'com-high' || zone === 'com-tower') note = d.c > 0.05 || d.o > 0.05 ? 'Developers are looking at it for a tower.' : 'No demand for offices or shops just now.';
      else if (isCommercial(zone)) note = d.c > 0.05 ? (big || !classic ? 'Shops are looking: one should open soon.' : 'Only small shop rows open on a street.') : 'The city has all the shops it needs for now.';
      else if (zone === 'office') note = d.o > 0.05 ? (big || !classic ? 'Employers are looking.' : 'Small offices open on a street.') : 'No demand: there are more jobs than workers.';
      else if (zone === 'industrial') note = d.i > 0.05 ? 'Industry is looking for land.' : 'The city has the industry it needs for now.';
      else if (zone === 'farm') note = FARM_NEEDS_WATER && this.world.living.coverage('water') < FARM_WATER ? 'Farmers want water first: build a water works.' : 'Farmers are looking for land.';
      else if (zone === 'res-high') note = 'Apartments go up when housing is short.';
      else if (zone === 'res-tower') note = 'Residential towers go up while people want homes.';
      else note = 'Homes are going up.';
      return { side, zone, free, note };
    });
  }

  /** How much the city wants each kind of zone (0–1), for the demand meters. */
  demand = { r: 0, c: 0, o: 0, i: 0 };

  /**
   * The zone a building's frontage has been rezoned to, if that zone doesn't allow it (houses on what is now
   * commercial frontage, say); null if it fits, or isn't the kind of building zones decide (nor one placed by hand,
   * which stays until a player bulldozes it).
   */
  misfit(b: Building): ZoneId | null {
    if (b.handPlaced) return null;
    const s = b.access ? this.world.net.segs.get(b.access.seg) : undefined, zone = s ? zoneOf(s, b.access!.side) : undefined;
    if (!zone || zoneFits(zone, b.kind) || !ZONE_ORDER.some((z) => zoneFits(z, b.kind))) return null;
    return zone;
  }

  /**
   * The zone a building's frontage has been upzoned to, if that zone is of the same family but builds denser
   * than it (houses on what is now high-density residential, a corner shop in the CBD); null otherwise. Downzoned
   * land keeps what stands on it, and a building placed by hand (or online, by a player) stays until bulldozed.
   */
  underbuilt(b: Building): ZoneId | null {
    if (!b.upzoned || b.owner || b.handPlaced) return null;
    const zone = this.zoneUnder(b);
    return zone && belowZone(zone, b) ? zone : null;
  }

  private zoneUnder(b: Building): ZoneId | undefined {
    const s = b.access ? this.world.net.segs.get(b.access.seg) : undefined;
    return s ? zoneOf(s, b.access!.side) : undefined;
  }

  /** The zone each building stood on when last looked at (see noticeUpzoning). */
  private zoneSeen = new Map<number, ZoneId | undefined>();

  /**
   * Marks the buildings whose frontage has been upzoned since they were last looked at (so a map's own older
   * buildings, which stood on their zones from the start, are left as they are). Done every hour; returns how
   * many it marked.
   */
  noticeUpzoning(): number {
    const seen = new Map<number, ZoneId | undefined>();
    let n = 0;
    for (const b of this.world.buildings.values()) {
      const zone = this.zoneUnder(b);
      if (zone && this.zoneSeen.has(b.id) && this.zoneSeen.get(b.id) !== zone && !b.upzoned && belowZone(zone, b)) { b.upzoned = true; n++; }
      seen.set(b.id, zone);
    }
    this.zoneSeen = seen;
    return n;
  }

  /** How much the city wants what a zone builds (0–1). */
  private wants(zone: ZoneId): number {
    const d = this.demand;
    return zone === 'com-high' || zone === 'com-tower' ? Math.max(d.c, d.o) : isCommercial(zone) ? d.c : zone === 'office' ? d.o : zone === 'industrial' ? d.i : zone === 'farm' ? 0.3 : d.r;
  }

  /**
   * Rezoned frontage: while the new zone is wanted, developers buy out a few of the buildings left over from
   * the old one each hour (willing sellers: no hard feelings), and the land is built up again as zoned.
   * Returns the news, if anything was bought.
   */
  private redevelop(m: number): string | null {
    const by = new Map<ZoneId, Building[]>();
    for (const b of this.world.buildings.values()) { const z = this.misfit(b); if (z) (by.get(z) ?? by.set(z, []).get(z)!).push(b); }
    let homes = 0, others = 0, to: ZoneId | null = null, at: V2 | null = null;
    for (const [zone, list] of by) {
      const want = this.wants(zone);
      if (want <= 0.05) continue;
      for (let n = Math.min(list.length, Math.max(1, Math.round(4 * want * m))); n > 0; n--) {
        const b = list[n - 1];
        if (b.households) homes += b.households; else others++;
        this.world.buildings.delete(b.id);
        to = zone; at = centreOf(b);
      }
    }
    if (!to) return null;
    const what = homes ? `${homes} household${homes === 1 ? '' : 's'}` : `${others} building${others === 1 ? '' : 's'}`;
    const text = `Developers bought out ${what} on land rezoned for ${zoneWord(to)}, to build what it is zoned for now.`;
    if (at) this.newsAt.set(text, at);
    return text;
  }

  /**
   * An hour on for every building with no road: one that grew on zoned land (not placed by hand) and has gone
   * CUT_OFF_HOURS without one is torn down; one whose road is back starts again from nothing. Returns the news.
   */
  private tearDownCutOff(): string | null {
    const w = this.world;
    let n = 0, at: V2 | null = null;
    for (const b of [...w.buildings.values()]) {
      const grew = !b.handPlaced && ZONE_ORDER.some((z) => zoneFits(z, b.kind));
      if (!grew || (b.access && w.net.segs.has(b.access.seg))) { if (b.cutOff) delete b.cutOff; continue; }
      b.cutOff = (b.cutOff ?? 0) + 1;
      if (b.cutOff < CUT_OFF_HOURS) continue;
      w.buildings.delete(b.id);
      n++; at = centreOf(b);
    }
    if (!n) return null;
    const text = `${n} building${n === 1 ? '' : 's'} with no road for a day ${n === 1 ? 'was' : 'were'} torn down.`;
    if (at) this.newsAt.set(text, at);
    return text;
  }

  /**
   * Upzoned frontage: while the denser zone is wanted, now and then (about once an hour at full demand) a
   * developer buys out a run of neighbouring older, lower buildings on one side of a road, enough of them side
   * by side to make one lot of the new density (several houses for an apartment block), and builds it up as
   * zoned. Slower than a rezoning, so a neighbourhood turns over a lot at a time. Returns the news, if any.
   */
  private densify(m: number): string | null {
    const by = new Map<ZoneId, Map<number, Building[]>>();
    for (const b of this.world.buildings.values()) {
      const z = this.underbuilt(b);
      if (!z) continue;
      const sides = by.get(z) ?? by.set(z, new Map()).get(z)!, k = b.access!.seg * 2 + (b.access!.side === 1 ? 1 : 0);
      (sides.get(k) ?? sides.set(k, []).get(k)!).push(b);
    }
    let homes = 0, others = 0, to: ZoneId | null = null, at: V2 | null = null;
    for (const [zone, sides] of by) {
      const want = this.wants(zone);
      if (want <= UPZONE_WANT || this.rnd() > want * m) continue;
      const runs = [...sides.values()], run = runs[(this.rnd() * runs.length) | 0].sort((a, b) => a.access!.t - b.access!.t);
      const seg = this.world.net.segs.get(run[0].access!.seg)!, need = smallestLots(seg.type === 'avenue' || seg.type === 'stroad')[zone];
      // (neighbours along from a random one, then back from it near the end of the road: enough frontage between them for one lot of the new density)
      const start = (this.rnd() * run.length) | 0, order = [...run.slice(start), ...run.slice(0, start).reverse()];
      let width = 0;
      for (const b of order) {
        if (width >= need) break;
        width += b.w;
        if (b.households) homes += b.households; else others++;
        this.world.buildings.delete(b.id);
        to = zone; at = centreOf(b);
      }
    }
    if (!to) return null;
    const what = homes ? `${homes} household${homes === 1 ? '' : 's'}` : `${others} building${others === 1 ? '' : 's'}`;
    const text = `Developers bought out ${what} on land upzoned to ${ZONES[to].name.toLowerCase()}, to build denser.`;
    if (at) this.newsAt.set(text, at);
    return text;
  }


  /** Where land is held in plots, a lot packed to the block's middle must not reach past its own holder's land (its front's). */
  private onOneHolding = (b: Building): boolean => {
    const plots = this.world.plots;
    if (!plots) return true;
    const owner = plots.ownerAt({ x: b.ox, y: b.oy });
    return lotCorners(b).every((c) => plots.ownerAt(c) === owner);
  };

  /** The buildings along the whole of a road (both sides, and the corner lots of its cross streets): what packing measures its frontage against. */
  private alongside(seg: RSeg): Building[] {
    const c = this.world.net.cubic(seg);
    return this.nearby(this.world.net.pointAt(seg, 0.5), dist(c.p0, c.p3) / 2 + 100);
  }

  private nearby(p: V2, r: number): Building[] {
    // (asked many times a pulse: from the buildings by cell, not a scan of the whole city each time)
    return (this.index ??= new BuildingIndex(this.world)).near(p, r);
  }

  private rampNodes(): V2[] {
    const out: V2[] = [];
    for (const s of this.world.net.segs.values()) if (s.type === 'ramp') out.push(this.world.net.nodes.get(s.a)!);
    return out;
  }

  /** 1 within 80 m of a highway or ramp, else 0. */
  private loudness(p: V2): number {
    // (asked for every lot a home looks at: only the roads near it, not every highway on the map, which was over a
    // third of a pulse's time in New York and more on a map crossed by long motorways)
    const net = this.world.net;
    for (const s of net.segsIn(p.x - 80, p.y - 80, p.x + 80, p.y + 80)) {
      if (s.type !== 'highway' && s.type !== 'ramp') continue;
      for (const q of curveSamples(net.cubic(s))) if (dist(q, p) < 80) return 1;
    }
    return 0;
  }

  /**
   * A home on the best of a handful of random lots: on low-density land a house, on medium rowhouses, walk-ups
   * and now and then a low apartment block, each in the model of its density that fits the land (see fitSize).
   * (A house's garden reaches back into the block later: see deepenGardens.)
   */
  placeHome(): Building | null {
    const w = this.world;
    const ramps = this.rampNodes();
    let best: { site: Site | null; packed: PackSite | null; near: Building[]; seed: number; score: number } | null = null;
    for (const { seg, t, side, zone } of this.frontage(new Set(['street', 'avenue', 'stroad']), 24, undefined, Infinity, (z) => z === 'res-low' || z === 'res-med', 12, (z) => (z === 'res-med' ? KINDS.rowhouse.w : houseLots()?.minW ?? KINDS.house.w))) {
      const r = zone === 'res-med' ? this.rnd() : 1, kind: BuildingKind = r < 0.3 ? 'walkup' : r < 0.42 ? 'apartments' : zone === 'res-med' ? 'rowhouse' : 'house'; // (medium density: terraces, now and then a walk-up or a low block)
      const seed = (this.rnd() * 1e9) | 0, c = planFront(w.net, seg, t, side);
      if (!inMap(c)) continue;
      const near = this.nearby(c, 160), models = this.modelsFor(zone, kind);
      // Terraces and walk-ups build wall to wall, packed against their neighbours and round the corners (see packing.ts).
      // (a zone that builds only another size of it, as medium density's small apartment blocks: that size's lot, packed all the same)
      const variant = models.includes('medium') ? undefined : models.find((z) => z !== 'tall');
      const sideNear = packs(kind) && (!models.length ? false : models.includes('medium') || !!variant) ? this.alongside(seg) : null;
      const packed = sideNear && packSite(w.net, kind, seg, t, side, sideNear, true, variant, this.onOneHolding, true);
      if (sideNear && packed === undefined) continue; // (the side is full)
      // (nowhere to pack it, as between two roads meeting at a sharp angle: the model that fits, or a wedge lot, as before)
      const fit: Fit | null = packed ? null : fitSize(w.net, kind, seg, t, side, near, models, kind !== 'house') ?? this.wedgeSite(kind, seg, t, side, near, models);
      if (packed ? !this.landOk(lotAt(w.net, kind, seg, packed.t, side, packed.w, packed.d)) : !fit || !this.landOk(lotAt(w.net, kind, seg, t, side, fit.w, fit.wedge?.d ?? fit.d))) continue;
      let score = seg.type === 'street' ? 1 : seg.type === 'avenue' ? 0.5 : 0.3;
      score += Math.min(1, near.filter((o) => o.households > 0).length * 0.1);
      if (ramps.some((r) => dist(r, c) < 1500)) score += 0.6; // sprawl follows the fast road
      score -= this.loudness(c) * 0.4; // highway noise lowers the price, it doesn't stop the builder
      if (near.some((o) => isIndustry(o.kind))) score -= 0.8; // nobody pays extra to live beside the truck yard
      score += this.rnd() * 0.3;
      if (!best || score > best.score) best = { site: fit && { kind, seg, t, side, seed, fit, near }, packed: packed ?? null, near: sideNear ?? near, seed, score };
    }
    const b = best && (best.packed ? buildPacked(w.net, best.packed, best.near, best.seed, this.onOneHolding) : best.site && this.planFitted(best.site));
    if (!b) return null;
    w.place(b);
    return b;
  }

  /** Whether any frontage zoned for homes (low or medium density) still has room for a lot. */
  private homeFrontage(): boolean {
    return this.frontageSides(new Set(['street', 'avenue', 'stroad']), undefined, Infinity, (z) => z === 'res-low' || z === 'res-med', 12).length > 0;
  }

  /** The building chosen for a site (see fitSize), laid out. */
  private planFitted({ kind, seg, t, side, seed, fit, near }: Site): Building | null {
    const b = planBuilding(this.world.net, kind, seg, t, side, seed, undefined, fit.size === 'medium' ? undefined : fit.size, fit.wedge);
    if (fit.wedge && !b.blocks.some(isMass)) return null; // (a wedge too tight for any of the building: see World.wedgeIfNeeded)
    return blocked(this.world.net, b, near) ? null : b;
  }

  /**
   * Where no rectangular lot fits a site because another road runs beside it (two roads meeting at a sharp
   * angle), a wedge lot of the standard model (or the zone's smallest) narrowing to clear it: see wedgeFit.
   */
  private wedgeSite(kind: BuildingKind, seg: RSeg, t: number, side: 1 | -1, near: Building[], models: SizeId[]): Fit | null {
    const size = models.includes('medium') ? 'medium' : models.find((z) => z !== 'tall');
    if (!size) return null;
    const lot = lotOf(kind, size), wedge = wedgeFit(this.world.net, kind, seg, t, side, near, lot.w, lot.d);
    return wedge ? { size, ...lot, wedge } : null;
  }

  /** The models of a kind a zone builds (its density's: see zoneAllows). */
  private modelsFor(zone: ZoneId | undefined, kind: BuildingKind): SizeId[] {
    return sizesOf(kind).filter((z) => zoneAllows(zone, kind, z));
  }

  /** Houses whose garden has been looked at, and how deep it was then. */
  private gardens = new Map<number, number>();
  /** Buildings changed where they stand since takeChanged was last called (a garden reaching back): the same building, the same number. */
  private changedIds = new Set<number>();
  /**
   * The buildings changed where they stand since this was last called. A server sends those again to the browsers that
   * hold them: a building is otherwise sent once, and they would go on showing it, and judging what fits beside it, as it was.
   */
  takeChanged(): number[] {
    const ids = [...this.changedIds];
    this.changedIds.clear();
    return ids;
  }

  /**
   * A few houses' back gardens reach back to meet the lots behind (half way to the road behind, as city lots
   * do) where nothing stands in the way, so a low-density block is gardens to its middle rather than a ring of
   * houses round an empty field. Not near a corner: the cross street's lots go there. Returns how many grew.
   */
  deepenGardens(): number {
    const w = this.world, net = w.net, edge = KINDS.house.d + 2;
    if (houseLots()) return 0; // (where houses fill their plots, the gardens stay as small as they were drawn)
    // (houses gone are forgotten)
    if (this.gardens.size > 2 * w.buildings.size + 1000) for (const id of this.gardens.keys()) if (!w.buildings.has(id)) this.gardens.delete(id);
    const houses = [...w.buildings.values()].filter((b) => b.kind === 'house' && b.access && !b.taper && this.gardens.get(b.id) !== b.d); // (not on a wedge lot: its garden is the wedge)
    let n = 0;
    for (let k = 0; k < 6 && houses.length; k++) {
      const b = houses.splice((this.rnd() * houses.length) | 0, 1)[0], a = b.access!, seg = net.segs.get(a.seg);
      this.gardens.set(b.id, b.d);
      if (!seg) continue;
      const depth = depthFor(net, seg, a.side, a.t, b.w, 2 * HOUSE_DEPTH_MAX + 4);
      if (depth === null || depth < b.d + 4) continue;
      const near = this.nearby(centreOf(b), 120 + HOUSE_DEPTH_MAX).filter((o) => o.id !== b.id);
      // (free of the neighbours, and of any other road by a house lot's depth to either side: a cross street's lots)
      const free = (d: number) => !blocked(net, { ...b, d }, near) && !blocked(net, { ...b, w: b.w + 2 * edge, d }, []);
      let d = b.d;
      const most = Math.min(depth, HOUSE_DEPTH_MAX);
      if (free(most)) d = most;
      else for (let lo = b.d, hi = most, i = 0; i < 5 && hi - lo > 2; i++) { const mid = (lo + hi) / 2; if (free(mid)) d = lo = mid; else hi = mid; }
      if (d < b.d + 4) continue;
      deepenYard(b, Math.floor(d));
      this.gardens.set(b.id, b.d);
      // (nobody asking, in single player: it is not left to grow for ever)
      if (this.changedIds.size > 5000) this.changedIds.clear();
      this.changedIds.add(b.id);
      n++;
    }
    return n;
  }

  /** Build a school among the houses if the district is short of one (a high school every ~700 homes, an elementary school every ~1000). */
  addSchool(houses: number, kind: 'school' | 'primary' = 'school'): Building | null {
    const all = [...this.world.buildings.values()];
    if (all.filter((b) => b.kind === kind).length >= Math.floor(houses / (kind === 'school' ? 700 : 1000))) return null;
    const homes = all.filter((b) => b.kind === 'house');
    for (let k = 0; k < 4 && homes.length; k++) {
      const h = homes[(this.rnd() * homes.length) | 0];
      const b = this.placeCommercial(kind, { x: h.ox, y: h.oy }, kind === 'school' ? 700 : 450);
      if (b) return b;
    }
    return null;
  }

  placeCommercial(kind: BuildingKind, near?: V2, radius = 500, seed?: number, only?: ZoneId): Building | null {
    const w = this.world;
    const dense = kind === 'tower' || kind === 'apartments';
    // (any zoned frontage will do under 'open' rules, busier roads scoring higher below; 'classic' keeps the big employers off streets)
    const classicStreet = dense || kind === 'shops' || kind === 'storefront' || kind === 'smalloffice' || kind === 'school' || kind === 'primary';
    const types = this.world.zoningRules === 'open' || classicStreet ? new Set(['stroad', 'avenue', 'street']) : new Set(['stroad', 'avenue']);
    const ramps = this.rampNodes();
    let best: { score: number; lot: { seg: RSeg; t: number; side: 1 | -1; slot: number; seed: number; nb: Building[]; fit: Fit | null }; packed?: PackSite } | null = null;
    const civic = kind === 'school' || kind === 'primary';
    const allowed = civic ? undefined : (z: ZoneId | undefined) => (!only || z === only) && zoneAllows(z, kind);
    // City kinds share the frontage out in equal lots, wall to wall, each as deep as the block allows (see deepLot);
    // the rest come in the size that best fits the land (see fitSize), a couple of metres from the next.
    const city = !!DEEP[kind];
    for (const { seg, t, side, slot, zone } of this.frontage(types, 40, near, radius, allowed, civic ? 0 : (city ? KINDS[kind].w : lotOf(kind, 'small').w) * 0.9, civic ? undefined : (z) => (isTowerZone(z) ? lotOf(kind, 'tall').w : KINDS[kind].w + (city ? 0 : 2)), city)) {
      if ((kind === 'shops' || kind === 'storefront') && seg.type === 'stroad') continue; // shop rows want a walkable street
      const sd = seed ?? (this.rnd() * 1e9) | 0;
      const front = planFront(w.net, seg, t, side);
      if (!inMap(front) || (near && dist(front, near) > radius)) continue;
      if (dense && w.districts.has(front.x, front.y, 'noHighrise')) continue; // (a district's high-rise ban)
      const nb = this.nearby(front, 300);
      // (a lot is only laid out once the best site is chosen: here the quick test of whether one fits, and of which
      // model: a city building's standard lot is shared out wall to wall and as deep as the block, see deepLot)
      const models = civic ? (['small', 'medium'] as SizeId[]) : this.modelsFor(zone, kind), sizes = models.filter((z) => z !== 'tall');
      // Shop rows, storefronts and apartment blocks build wall to wall, packed against their neighbours and round the corners (see packing.ts).
      if (PARTY_WALL.has(kind) && sizes.length && !models.includes('tall')) {
        // (a zone that builds only another size of it, as storefronts on medium-density land: that size's lot, packed all the same)
        const along = this.alongside(seg), p = packSite(w.net, kind, seg, t, side, along, true, sizes.includes('medium') ? undefined : sizes[0], this.onOneHolding, true);
        if (p === undefined) continue; // (the side is full)
        if (p && this.landOk(lotAt(w.net, kind, seg, p.t, side, p.w, p.d))) {
        const score = (seg.type === 'stroad' ? 1 : 0.5) + Math.min(1, (this.segVolume.get(seg.id) ?? 0) / 6)
          + (dense ? Math.min(1.5, nb.filter((o) => o.kind === 'tower' || o.kind === 'apartments').length * 0.25) : nb.some((o) => o.kind === kind) ? -1.2 : 0) + this.rnd() * 0.3;
        if (!best || score > best.score) best = { score, lot: { seg, t, side, slot, seed: sd, nb: along, fit: null }, packed: p };
        continue;
        }
        // (nowhere to pack it, as between two roads meeting at a sharp angle: the lot that fits, or a wedge lot, as before)
      }
      const standardCity = city && sizes.includes('medium') && slotFree(w.net, kind, seg, t, side, slot, nb);
      let fit: Fit | null = standardCity ? null : fitSize(w.net, kind, seg, t, side, nb, sizes);
      // (the large model only where it covers more of the land than the standard one stretched to the slot and the
      // block would: a high-rise in its plaza is no better fit for a block an apartment block already fills)
      const L = lotOf(kind, 'large');
      if (standardCity && sizes.includes('large') && slot >= L.w - 0.5 && L.w * L.d > Math.min(slot - 0.2, DEEP[kind]!.maxW) * Math.min(DEEP[kind]!.maxD, depthFor(w.net, seg, side, t, L.w, 2 * L.d) ?? DEEP[kind]!.maxD)) {
        const big = fitSize(w.net, kind, seg, t, side, nb, ['large', 'medium']);
        if (big?.size === 'large') fit = big;
      }
      // (a tower zone: a skyscraper on a lot of its own, and only that)
      if (dense && models.includes('tall')) fit = fitSize(w.net, kind, seg, t, side, nb, ['tall']);
      if (!standardCity && !fit && !civic) fit = this.wedgeSite(kind, seg, t, side, nb, sizes);
      if (!standardCity && !fit) continue;
      const b = lotAt(w.net, kind, seg, t, side, fit?.w ?? KINDS[kind].w, fit?.wedge?.d ?? fit?.d ?? KINDS[kind].d);
      if (!this.landOk(b)) continue;
      const c = { x: b.ox, y: b.oy };
      let score = seg.type === 'stroad' ? 1 : 0.5;
      score += Math.min(1, (this.segVolume.get(seg.id) ?? 0) / 6);
      if (dense) score += Math.min(1.5, nb.filter((o) => o.kind === 'tower' || o.kind === 'apartments').length * 0.25); // downtowns cluster
      else if (isIndustry(kind)) {
        // Industrial parks cluster, want the highway close and keep away from homes when they can.
        score += Math.min(1, nb.filter((o) => isIndustry(o.kind)).length * 0.4);
        if (ramps.some((r) => dist(r, c) < 900)) score += 0.8;
        score -= Math.min(1, nb.filter((o) => o.households > 0 && Math.hypot(o.ox - c.x, o.oy - c.y) < 200).length * 0.1);
      } else if (nb.some((o) => o.kind === kind)) score -= 1.2;
      if (kind === 'office' && ramps.some((r) => dist(r, c) < 900)) score += 0.8;
      score += this.rnd() * 0.3;
      if (!best || score > best.score) best = { score, lot: { seg, t, side, slot, seed: sd, nb, fit } };
    }
    if (!best) return null;
    const l = best.lot, b = best.packed ? buildPacked(w.net, best.packed, l.nb, l.seed, this.onOneHolding) : (l.fit ? this.planFitted({ kind, seg: l.seg, t: l.t, side: l.side, seed: l.seed, fit: l.fit, near: l.nb }) : deepLot(w.net, kind, l.seg, l.t, l.side, l.slot, l.seed, l.nb));
    if (!b) return null;
    w.place(b);
    return b;
  }

  /**
   * A farm on farm-zoned frontage, if the town wants another (a couple, and one more for every ~120
   * households), has the water for it (when FARM_NEEDS_WATER), and there is a lot whose soil is clean enough. Farmers like room:
   * away from homes and industry.
   */
  addFarm(houses: number): Building | null {
    const w = this.world;
    let farms = 0;
    for (const b of w.buildings.values()) if (b.kind === 'farm') farms++;
    if (farms >= 2 + Math.floor(houses / 120) || (FARM_NEEDS_WATER && w.living.coverage('water') < FARM_WATER)) return null;
    let best: { b: Building; score: number } | null = null;
    for (const { seg, t, side } of this.frontage(new Set(['street', 'avenue', 'stroad']), 30, undefined, Infinity, (z) => z === 'farm', KINDS.farm.w * 0.9, () => KINDS.farm.w + 2)) {
      // The biggest farm the land takes here: open country gets a big spread, a tight corner a smallholding.
      const seed = (this.rnd() * 1e9) | 0;
      let b: Building | null = null;
      for (const size of FARM_SIZES) {
        const f = planBuilding(w.net, 'farm', seg, t, side, seed, size), fc = centreOf(f);
        if (!inMap(fc) || !this.landOk(f) || w.living.groundAt(fc) > FARM_GROUND_MAX) continue;
        if (!blocked(w.net, f, this.nearby(fc, 300 + Math.hypot(f.w, f.d) / 2))) { b = f; break; }
      }
      if (!b) continue;
      b.jobs = Math.round(KINDS.farm.jobs * farmScale(b)); // (more land, more hands)
      const c = centreOf(b), nb = this.nearby(c, 300);
      const score = 0.3 * Math.min(3, farmScale(b)) + 1 - w.living.groundAt(c) * 2 + Math.min(1, nb.filter((o) => o.kind === 'farm').length * 0.3) - Math.min(1, nb.filter((o) => isHome(o.kind) || isIndustry(o.kind)).length * 0.1) + this.rnd() * 0.3;
      if (!best || score > best.score) best = { b, score };
    }
    if (!best) return null;
    w.place(best.b);
    return best.b;
  }

  /** The midday word on what the town lacks underground and in its schools, and how the farms are doing. */
  private noonNews(houses: number, spareWorkers: number): string[] {
    const w = this.world, L = w.living, news: string[] = [];
    if (w.plots && houses > 50 && L.coverage('sewage') < 0.9) news.push('Sewage has nowhere to go, and it is soaking into the ground round the homes. Build a sewage works.');
    if (w.plots && spareWorkers > 100 && L.education.workforce < 0.6) news.push(`Employers want workers who went to school: only ${Math.round(L.education.high * 100)}% of households have a school place. Build elementary schools, and a college.`);
    let failing = 0;
    for (const b of w.buildings.values()) if (b.kind === 'farm' && (b.harvest ?? 1) < 0.5) failing++;
    if (failing) news.push(`Crops are failing on ${failing} farm${failing > 1 ? 's' : ''}: ${FARM_NEEDS_WATER && L.coverage('water') < FARM_WATER ? 'there is not enough water' : 'the soil is polluted'}.`);
    return news;
  }

  private segVolume = new Map<number, number>();

  /** In the shared region, developers only build on land the player holds (and downtown, which fills itself in). */
  private landOk(b: Building): boolean {
    const plots = this.world.plots;
    return !plots || plots.growOk(centreOf(b));
  }

  /** A developer lays a new pod of streets and cul-de-sacs off an avenue (or street) and fills it with houses. */
  newSubdivision(): string | null {
    const net = this.world.net;
    for (const { seg, t, side } of this.frontage(new Set(['avenue', 'street']), 30, undefined, Infinity, (z) => z === 'res-low')) {
      const tg = tangent(net.cubic(seg), t), dir = mul(right(tg), side);
      const houses = layPod(this.world, net.pointAt(seg, t), dir, { seed: (this.rnd() * 1e9) | 0, length: 160 + this.rnd() * 120 });
      if (houses > 0) return `${SUBDIVISION_NAMES[this.namesUsed++ % SUBDIVISION_NAMES.length]} (${houses} homes)`;
    }
    return null;
  }

  setVolumes(v: Map<number, number>): void {
    this.segVolume = v;
  }

  // ------------------------------------------------------------ corporate deals

  /** A corporation proposes a deal (public for tests and scenarios). */
  offerDeal(h: number, kind: 'megamart' | 'office'): boolean {
    const w = this.world, plots = w.plots;
    if (this.noDeals) return false;
    // One offer of each kind at a time (in the shared region: for each player).
    if (!plots && this.deals.some((d) => d.kind === kind)) return false;
    // Find a site, but don't build yet: ask for something first.
    const ramps = this.rampNodes();
    // Which chain: one that has no store in town yet, if there is one.
    const here = new Set([...w.buildings.values()].filter((o) => o.kind === 'megamart').map((o) => o.sign?.text));
    const fresh = [0, 1, 2, 3].filter((k) => !here.has(brandOf('megamart', k) ?? '')), pool = fresh.length ? fresh : [0, 1, 2, 3];
    const seed = kind === 'megamart' ? pool[(this.rnd() * pool.length) | 0] : undefined, chain = seed === undefined ? '' : brandName(kind, seed)!;
    for (const { seg, t, side } of this.frontage(new Set(['stroad', 'avenue']), 40, undefined, Infinity, (z) => (kind === 'megamart' ? z === 'com-med' : z === 'office'))) {
      const b = planBuilding(w.net, kind, seg, t, side, seed ?? 1);
      const c = { x: b.ox, y: b.oy };
      if (!inMap(c)) continue;
      const owner = plots?.ownerAt(centreOf(b));
      if (plots && (!owner || this.deals.some((d) => d.kind === kind && d.for === owner))) continue;
      const nb = this.nearby(c, 600);
      if (nb.some((o) => o.kind === kind) || blocked(w.net, b, nb)) continue;
      const hasRamp = ramps.some((r) => dist(r, c) < 900);
      const name = ROAD_TYPES[seg.type].name.toLowerCase();
      const need: Deal['need'] = hasRamp ? { type: 'lanes', lanes: seg.lanes + 1 } : { type: 'ramp', within: 900 };
      if (need.type === 'lanes' && need.lanes > ROAD_TYPES[seg.type].maxLanes) continue;
      const text = kind === 'megamart'
        ? need.type === 'lanes'
          ? `${chain} wants to open a store here if you widen the ${name} to ${need.lanes} lanes each way. "Our customers deserve one more lane."`
          : `${chain} will build a store here if there's a highway interchange within 900 m. "We go where the off-ramps go."`
        : need.type === 'lanes'
          ? `SYNERGY PARK will bring ${KINDS.office.jobs} jobs here if the ${name} gets ${need.lanes} lanes each way. "Our associates refuse to sit in traffic."`
          : `SYNERGY PARK will bring ${KINDS.office.jobs} jobs here if you build an interchange within 900 m. "Synergy requires on-ramps."`;
      this.deals.push({ id: this.nextDeal++, kind, at: c, need, bonus: kind === 'megamart' ? 450_000 : 600_000, expires: h * 3600 + 3 * 86400, accepted: false, text, for: owner, seed });
      return true;
    }
    return false;
  }

  /**
   * The road a deal wants widened: the segment by the site, carried on through
   * nodes where the same road simply continues (up to the next real junction).
   */
  dealRoad(d: Deal): RSeg[] {
    const net = this.world.net;
    const hit = net.nearestSeg(d.at, 30, (s) => hasAccess(s));
    if (!hit) return [];
    const road = [hit.seg], seen = new Set([hit.seg.id]);
    for (let k = 0; k < road.length && road.length < 40; k++) {
      for (const n of [road[k].a, road[k].b]) {
        const at = net.segsAt(n);
        if (at.length !== 2) continue; // a junction or a dead end: the road ends here
        const next = at.find((o) => !seen.has(o.id) && o.type === hit.seg.type);
        if (next) { seen.add(next.id); road.push(next); }
      }
    }
    return road;
  }

  private met(d: Deal): boolean {
    if (d.need.type === 'ramp') return this.rampNodes().some((r) => dist(r, d.at) < (d.need as { within: number }).within);
    const road = this.dealRoad(d), lanes = d.need.lanes;
    return road.length > 0 && road.every((s) => s.lanes >= lanes);
  }

  /** Accepted deals open once their condition is met; offers lapse after a few days. */
  private checkDeals(h: number, inp: GrowthInput): string[] {
    const news: string[] = [];
    const now = h * 3600;
    for (const d of [...this.deals]) {
      if (d.accepted && this.met(d)) {
        this.setVolumes(inp.segVolume);
        const b = this.placeCommercial(d.kind, d.at, 500, d.seed);
        this.deals.splice(this.deals.indexOf(d), 1);
        if (b) { this.onBonus?.(d.bonus, d); news.push(this.told(b, `${dealBrand(d)} kept its promise: a ${KINDS[d.kind].name.toLowerCase()} with ${b.spaces.length} parking spaces. Signing bonus $${Math.round(d.bonus / 1000)}k.`)); }
        else { const t = `${dealBrand(d)} couldn't find room for its store after all.`; this.newsAt.set(t, d.at); news.push(t); }
      } else if (now > d.expires) {
        this.deals.splice(this.deals.indexOf(d), 1);
        const t = `${dealBrand(d)} took its business to the next town over.`;
        this.newsAt.set(t, d.at);
        news.push(t);
      }
    }
    return news;
  }

  /** Paid when a deal completes. */
  onBonus: ((amount: number, deal: Deal) => void) | null = null;

  accept(id: number): void {
    const d = this.deals.find((x) => x.id === id);
    if (d) d.accepted = true;
  }

  decline(id: number): void {
    this.deals = this.deals.filter((x) => x.id !== id);
  }
}

/** Where planBuilding puts the front of a lot at t on this side of seg (its ox, oy). */
function planFront(net: World['net'], seg: RSeg, t: number, side: 1 | -1): V2 {
  const tg = tangent(net.cubic(seg), t), p = net.pointAt(seg, t), n = mul(right(tg), side), e = net.halfWidth(seg) + 2;
  return { x: p.x + n.x * e, y: p.y + n.y * e };
}

function inMap(p: V2): boolean {
  return Math.abs(p.x) < MAP_HALF - 60 && Math.abs(p.y) < MAP_HALF - 60;
}

