/**
 * Bot mayors. Each plays a style a real player might, through the same
 * commands a browser sends (Host.command → applyCommand), so whatever they run
 * into, a person could too. They only act while "online" (their schedule), a
 * few commands per ten game minutes, like someone clicking around.
 */
import { straight } from '../../src/net/geometry';
import type { Command, Result } from '../../src/online/commands';
import type { ZoneId } from '../../src/world/zoning';
import type { BuildingKind } from '../../src/world/buildings';
import { PLOT } from '../../src/world/plots';
import type { Host } from './host';

type V2 = { x: number; y: number };

/** A session: start (real hours from the run's start) and length (real minutes). */
export interface Session { at: number; minutes: number }

export interface Style {
  /** How many commands per ten game minutes (40 real seconds) while online. */
  pace: number;
  /** Does what the residents' request and the objectives ask. */
  followsRequests: boolean;
  /** Zones by the demand meters (R C O I) instead of homes first. */
  balances: boolean;
  /** Builds parks, schools, police and utilities when they are short. */
  services: boolean;
  /** Lines streets with houses (Subdivision) instead of zoning and waiting. */
  subdivides: boolean;
  /** Claims more land when its plots fill. */
  expands: boolean;
  /** Passes on every request. */
  skips: boolean;
  /** Opens bus routes. */
  transit: boolean;
  /** Keeps this much cash back. */
  reserve: number;
  /** Prefers an inner-ring plot (closer to downtown) to a suburban one. */
  inner: boolean;
}

export interface BotSpec { id: string; persona: string; blurb: string; style: Style; sessions: Session[]; chaos?: boolean }

const NORMAL: Style = { pace: 2, followsRequests: true, balances: false, services: false, subdivides: false, expands: true, skips: false, transit: false, reserve: 150_000, inner: false };

/** Every day at the same time, for `days` days, starting on day `from`. */
export function daily(from: number, days: number, hour: number, minutes: number, everyOther = false): Session[] {
  const out: Session[] = [];
  for (let d = from; d < from + days; d += everyOther ? 2 : 1) out.push({ at: d * 24 + hour, minutes });
  return out;
}

/** The cast. `start` shifts each bot's first day (players don't all join at once). */
export function personas(start: (persona: string) => number = () => 0, days = 7): BotSpec[] {
  const s = start;
  return [
    { id: 'casual', persona: 'Casual', blurb: 'One 30-minute session every evening. Zones homes, does what the residents ask now and then.',
      style: { ...NORMAL, pace: 1 }, sessions: daily(s('Casual'), days - s('Casual'), 20, 30) },
    { id: 'commuter', persona: 'Commuter', blurb: 'Two 15-minute sessions a day (morning and evening). Follows the goals card.',
      style: { ...NORMAL, pace: 2 }, sessions: [...daily(s('Commuter'), days - s('Commuter'), 8, 15), ...daily(s('Commuter'), days - s('Commuter'), 18, 15)].sort((a, b) => a.at - b.at) },
    { id: 'planner', persona: 'Planner', blurb: 'An hour a day. Zones by the demand meters, keeps utilities and services ahead, runs buses.',
      style: { ...NORMAL, pace: 3, balances: true, services: true, transit: true, inner: true }, sessions: daily(s('Planner'), days - s('Planner'), 19, 60) },
    { id: 'weekender', persona: 'Weekender', blurb: 'Two short weekday visits, then three-hour sessions at the weekend.',
      style: { ...NORMAL, pace: 2, services: true }, sessions: weekender(s('Weekender'), days) },
    { id: 'builder', persona: 'Builder', blurb: 'Lines streets with houses (Subdivision) rather than zoning and waiting. 45 minutes a day.',
      style: { ...NORMAL, pace: 3, subdivides: true }, sessions: daily(s('Builder'), days - s('Builder'), 13, 45) },
    { id: 'sprawler', persona: 'Sprawler', blurb: 'Only houses and roads, ignores the residents. 40 minutes a day.',
      style: { ...NORMAL, pace: 3, followsRequests: false, skips: true }, sessions: daily(s('Sprawler'), days - s('Sprawler'), 21, 40) },
    { id: 'optimiser', persona: 'Optimiser', blurb: 'Rushes tiers: subdivides, buys jobs and parks for the thresholds, 90 minutes a day.',
      style: { ...NORMAL, pace: 5, subdivides: true, services: true, reserve: 0 }, sessions: daily(s('Optimiser'), days - s('Optimiser'), 18, 90) },
    { id: 'idler', persona: 'Idler', blurb: 'Builds a starter town in 20 minutes, comes back on day 3 and day 6 for 10 minutes.',
      style: { ...NORMAL, pace: 2 }, sessions: [{ at: s('Idler') * 24 + 12, minutes: 20 }, { at: (s('Idler') + 3) * 24 + 12, minutes: 10 }, { at: (s('Idler') + 6) * 24 + 12, minutes: 10 }].filter((x) => x.at < days * 24) },
    { id: 'chaos', persona: 'Chaos', blurb: 'Random and malformed commands, undo spam, other people\'s land, locked tools.',
      style: { ...NORMAL, pace: 6, reserve: 0 }, sessions: daily(s('Chaos'), days - s('Chaos'), 10, 30), chaos: true },
  ];
}

function weekender(from: number, days: number): Session[] {
  const out: Session[] = [];
  for (let d = from; d < days; d++) {
    const dow = d % 7; // the run starts on a Monday
    if (dow === 5 || dow === 6) out.push({ at: d * 24 + 10, minutes: 180 });
    else if (dow === 1 || dow === 3) out.push({ at: d * 24 + 21, minutes: 15 });
  }
  return out;
}

/** Simple seeded random numbers, so a run can be repeated. */
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 2 ** 32; };
}

/** Streets each way at these offsets into the plot, besides the spines at 250: blocks of about 150 m. */
const RIBS = [100, 400];
const XS = [50, 170, 330, 450];

interface PlotPlan { k: number; roads: { c: [V2, V2]; done: boolean; kind: 'spine' | 'rib'; avenue?: boolean }[]; zoned: Map<string, ZoneId> }

export class Bot {
  plots: PlotPlan[] = [];
  /** What it tried and what came of it (for the report). */
  readonly stats = { commands: 0, ok: 0, refused: new Map<string, number>(), spent: 0 };
  private readonly rand: () => number;
  private tierWas = 0;
  private lastBuilt = -1;
  private stalled = 0;
  constructor(readonly spec: BotSpec, readonly host: Host, seed: number) { this.rand = rng(seed); }

  get id() { return this.spec.id; }
  get style() { return this.spec.style; }
  private get w() { return this.host.world; }

  private run(cmd: Command): Result {
    const p = this.host.plots, before = p.cashOf(this.id);
    const r = this.host.command(this.id, cmd);
    this.stats.commands++;
    if (r.ok) { this.stats.ok++; this.stats.spent += Math.max(0, before - p.cashOf(this.id)); } else {
      const key = `${cmd.t}: ${r.text.replace(/\$[\d,.]+[km]?/g, '$X').replace(/\d+/g, 'N')}`;
      this.stats.refused.set(key, (this.stats.refused.get(key) ?? 0) + 1);
    }
    return r;
  }

  /** One window of play (ten game minutes). */
  act(): void {
    if (this.spec.chaos) { for (let i = 0; i < this.style.pace; i++) this.chaos(); return; }
    let budget = this.style.pace;
    if (!this.plots.length) { if (this.claimFirst()) budget--; else return; }
    const tier = this.w.goals.tierOf(this.id);
    if (tier !== this.tierWas) { this.tierWas = tier; this.onTier(tier); }
    const tasks = this.tasks();
    for (const t of tasks) { if (budget <= 0) break; if (t()) budget--; }
  }

  private cash() { return this.host.plots.cashOf(this.id); }
  private canSpend(amount: number) { return this.cash() - amount >= this.style.reserve; }
  private corner(k: number) { return this.host.plots.corner(k); }
  private cls(k: number) { return this.host.plots.classOf(k); }

  /** The first plot: one that touches a shared avenue, suburban or inner ring, not taken. */
  private claimFirst(): boolean {
    const p = this.host.plots;
    const cands: number[] = [];
    // Along the east-west avenue (both sides) and the north-south avenue, outwards from downtown.
    for (let d = 1; d < 9; d++) for (const x of [-500 - d * 500, -500 + d * 500]) for (const y of [250, -250]) cands.push(p.at({ x: x + 250, y }));
    for (let d = 1; d < 9; d++) for (const y of [d * 500 + 250, -d * 500 - 250]) for (const x of [-250, -750]) cands.push(p.at({ x, y }));
    const want = this.style.inner ? 'inner' : 'suburb';
    const order = [...cands.filter((k) => p.classOf(k) === want), ...cands.filter((k) => p.classOf(k) !== want && p.classOf(k) !== 'core')];
    // Spread the bots out a little: start at a different place in the list for each.
    const off = Math.floor(this.rand() * Math.min(8, order.length));
    for (let i = 0; i < order.length; i++) {
      const k = order[(i + off) % order.length];
      if (p.owner.has(k) || !this.touchesRoad(k)) continue;
      const r = this.run({ t: 'claim', plot: k });
      if (r.ok) { this.addPlot(k); return true; }
    }
    return false;
  }

  /** Is there a road (not a highway) along this plot's edge or through it? */
  private touchesRoad(k: number): boolean {
    const c = this.corner(k);
    for (const s of this.w.net.segs.values()) {
      if (s.type === 'highway' || s.type === 'ramp') continue;
      for (const t of [0.1, 0.5, 0.9]) {
        const q = this.w.net.pointAt(s, t);
        if (q.x >= c.x - 5 && q.x <= c.x + PLOT + 5 && q.y >= c.y - 5 && q.y <= c.y + PLOT + 5) return true;
      }
    }
    return false;
  }

  private addPlot(k: number): void {
    const c = this.corner(k), P = (dx: number, dy: number): V2 => ({ x: c.x + dx, y: c.y + dy });
    const roads: PlotPlan['roads'] = [
      { c: [P(250, 0), P(250, PLOT)], done: false, kind: 'spine' },
      { c: [P(0, 250), P(PLOT, 250)], done: false, kind: 'spine' },
      ...RIBS.map((y) => ({ c: [P(20, y), P(PLOT - 20, y)] as [V2, V2], done: false, kind: 'rib' as const })),
      ...RIBS.map((x) => ({ c: [P(x, 20), P(x, PLOT - 20)] as [V2, V2], done: false, kind: 'rib' as const })),
    ];
    // The spine that reaches the shared road (or land already held) goes first.
    const reach = (r: PlotPlan['roads'][number]) => r.c.some((q) => this.w.net.nearestSeg(q, 12) !== null);
    roads.sort((a, b) => Number(reach(b)) - Number(reach(a)));
    this.plots.push({ k, roads, zoned: new Map() });
  }

  private tasks(): (() => boolean)[] {
    const st = this.style, out: (() => boolean)[] = [];
    if (st.services) out.push(() => this.utilities());
    if (st.skips) out.push(() => this.skip());
    if (st.followsRequests && (st.pace > 1 || this.rand() < 0.5)) out.push(() => this.request());
    out.push(() => this.zone());
    out.push(() => this.road());
    if (st.services) out.push(() => this.amenities());
    if (st.transit) out.push(() => this.bus());
    if (st.expands) out.push(() => this.expand());
    return out;
  }

  /** Lay the next road on the plan, once what's zoned has filled up (or there's nothing to zone yet). */
  private road(): boolean {
    for (const plan of this.plots) {
      const next = plan.roads.find((r) => !r.done);
      if (!next) continue;
      if (plan.roads.some((r) => r.done) && !this.filling()) return false;
      if (!this.canSpend(40_000)) return false;
      const r = this.run({ t: 'road', c: straight(next.c[0], next.c[1]), type: 'street', level: 0, bridge: 'auto' });
      next.done = true; // (refused or not, move on: the refusal is in the log)
      if (r.ok && this.style.subdivides && next.kind === 'rib' && this.canSpend(80_000)) this.run({ t: 'subdivide', p: mid(next.c) });
      return r.ok;
    }
    return false;
  }

  /** Has the zoned land mostly been built on? */
  private filling(): boolean {
    const t = this.w.stats.town(this.id);
    const zoned = t.zoned.r + t.zoned.c + t.zoned.o + t.zoned.i;
    if (!zoned) return true;
    // A house takes up roughly 18 m of frontage, a shop or workplace more like 45.
    const used = t.built.r * 18 + (t.built.c + t.built.o + t.built.i) * 45;
    if (used >= zoned * 0.6) return true;
    // Or nothing new has gone up for an hour of play: whatever is zoned isn't filling.
    const n = t.built.r + t.built.c + t.built.o + t.built.i;
    if (n !== this.lastBuilt) { this.lastBuilt = n; this.stalled = 0; } else this.stalled++;
    return this.stalled >= 6;
  }

  /** Zone the next stretch of frontage that hasn't been zoned. */
  private zone(want?: ZoneId): boolean {
    for (const plan of this.plots) {
      for (const road of plan.roads) {
        if (!road.done) continue;
        const [a, b] = road.c, horiz = Math.abs(a.y - b.y) < 1;
        for (const dx of XS) {
          const p = horiz ? { x: this.corner(plan.k).x + dx, y: a.y } : { x: a.x, y: this.corner(plan.k).y + dx };
          const key = `${Math.round(p.x)},${Math.round(p.y)}`;
          const zone = want ?? this.zoneFor(plan, road);
          // (only frontage not zoned yet: rezoning to follow the meters every few minutes would churn forever)
          if (!zone || plan.zoned.has(key)) continue;
          if (this.w.lockedFor(this.id, `zone:${zone}`)) continue;
          const r = this.run({ t: 'zone', p, zone });
          plan.zoned.set(key, r.ok ? zone : plan.zoned.get(key) ?? 'res-low');
          if (r.ok) return true;
        }
      }
    }
    return false;
  }

  /** What a road of this plan should be zoned as. */
  private zoneFor(plan: PlotPlan, road: PlotPlan['roads'][number]): ZoneId | null {
    const tier = this.w.goals.tierOf(this.id), cls = this.cls(plan.k), d = this.w.growth.demand;
    const big = !!road.avenue;
    if (cls === 'suburb') {
      if (big) return d.i > d.c ? 'industrial' : 'com-med';
      // The cross street is kept for services until it can become an avenue.
      if (road.kind === 'spine' && Math.abs(road.c[0].y - road.c[1].y) < 1) return null;
      return 'res-low';
    }
    // Inner ring: medium density from Village; shops and industry anywhere; offices from Suburb.
    if (this.style.balances) {
      // Homes first: a town needs residents before shops and jobs mean anything to it.
      const t = this.w.stats.town(this.id);
      if (road.kind === 'rib' && t.households <= t.jobs) return tier >= 2 ? 'res-med' : 'res-low';
      const best = (['r', 'c', 'o', 'i'] as const).filter((z) => z !== 'o' || tier >= 3).sort((x, y) => d[y] - d[x])[0];
      if (best === 'c') return 'com-med';
      if (best === 'i') return 'industrial';
      if (best === 'o') return 'office';
    }
    if (road.kind === 'spine') return tier >= 3 ? 'office' : 'com-med';
    return tier >= 2 ? 'res-med' : 'res-low';
  }

  /** A new tier: suburban towns turn their cross street into an avenue for shops and industry (from Village). */
  private onTier(tier: number): void {
    if (tier < 2) return;
    for (const plan of this.plots) {
      const spine = plan.roads.find((r) => r.kind === 'spine' && r.done && Math.abs(r.c[0].y - r.c[1].y) < 1 && !r.avenue);
      if (!spine || !this.canSpend(150_000)) continue;
      const r = this.run({ t: 'road', c: straight(spine.c[0], spine.c[1]), type: 'avenue', level: 0, bridge: 'auto' });
      if (r.ok) { spine.avenue = true; for (const k of [...plan.zoned.keys()]) if (k.endsWith(`,${Math.round(spine.c[0].y)}`)) plan.zoned.delete(k); }
    }
  }

  /** Do what the residents are asking for, when it's something this bot knows how to do. */
  private request(): boolean {
    const view = this.w.goals.view(this.id, this.host.now());
    const r = view.request;
    if (!r) return false;
    switch (r.kind) {
      case 'homes': return this.zone('res-low') || this.road();
      case 'shops': return this.zoneSome('com-med') || this.placeOne(['storefront', 'shops']);
      case 'jobs': return this.zoneSome('industrial') || this.zoneSome('office') || this.placeOne(['smalloffice', 'warehouse', 'storefront', 'police']);
      case 'desire': case 'wealth': return this.placeOne(['park', 'primary', 'police', 'sportsfield']);
      case 'bus': return this.bus(true);
      default: return false;
    }
  }

  private zoneSome(zone: ZoneId): boolean {
    if (this.w.lockedFor(this.id, `zone:${zone}`)) return false;
    // Rezone one stretch of a spine (or of an avenue in the suburbs) for it.
    for (const plan of this.plots) {
      // (suburban streets take shops since the Village fix; industry still needs an avenue)
      const roads = plan.roads.filter((r) => r.done && (this.cls(plan.k) === 'suburb' ? r.avenue || (zone === 'com-med' && r.kind === 'spine') : r.kind === 'spine'));
      for (const road of roads) {
        const [a, b] = road.c, horiz = Math.abs(a.y - b.y) < 1;
        for (const dx of XS) {
          const p = horiz ? { x: this.corner(plan.k).x + dx, y: a.y } : { x: a.x, y: this.corner(plan.k).y + dx };
          const key = `${Math.round(p.x)},${Math.round(p.y)}`;
          if (plan.zoned.get(key) === zone) continue;
          const r = this.run({ t: 'zone', p, zone });
          if (r.ok) { plan.zoned.set(key, zone); return true; }
        }
      }
    }
    return false;
  }

  /** Place one of these kinds somewhere along this bot's roads. */
  private placeOne(kinds: BuildingKind[]): boolean {
    for (const kind of kinds) {
      if (this.w.lockedFor(this.id, `place:${kind}`)) continue;
      // Spines first (the suburbs keep the cross street free until it becomes an avenue), then the ribs.
      const cands: V2[] = [];
      for (const plan of this.plots) for (const road of [...plan.roads].sort((a, b) => Number(b.kind === 'spine') - Number(a.kind === 'spine'))) {
        if (!road.done) continue;
        const [a, b] = road.c, horiz = Math.abs(a.y - b.y) < 1;
        for (let t = 0.06; t < 0.95; t += 0.11) for (const side of [-1, 1]) cands.push({ x: a.x + (b.x - a.x) * t + (horiz ? 0 : side * 35), y: a.y + (b.y - a.y) * t + (horiz ? side * 35 : 0) });
      }
      let last = '';
      for (const p of cands.slice(0, 60)) {
        const r = this.host.command(this.id, { t: 'place', kind, p });
        if (r.ok) { this.stats.commands++; this.stats.ok++; return true; }
        last = r.text;
        if (/costs/.test(r.text) || /Not yet/.test(r.text)) break;
      }
      this.stats.commands++;
      this.note(`place ${kind}: ${/costs|Not yet/.test(last) ? last.replace(/\$[\d,.]+[km]?/g, '$X') : `no spot along ${cands.length / 2} road points (last: ${last})`}`);
    }
    return false;
  }

  private note(key: string) { this.stats.refused.set(key, (this.stats.refused.get(key) ?? 0) + 1); }

  /** Keep the region's utilities ahead of demand. */
  private utilities(): boolean {
    const u = this.w.living.utilities;
    const short = (['power', 'water', 'sewage', 'waste'] as const).find((k) => u[k].demand > 0 && u[k].supply < u[k].demand * 1.05);
    if (!short) return false;
    const kind: BuildingKind = short === 'power' ? 'power' : short === 'water' ? 'waterworks' : short === 'sewage' ? 'sewage' : 'landfill';
    if (!this.canSpend(300_000)) return false;
    return this.placeOne([kind]);
  }

  /** Parks and schools as the town grows. */
  private amenities(): boolean {
    const t = this.w.stats.town(this.id);
    const have = [...this.w.buildings.values()].filter((b) => (b.kind === 'park' || b.kind === 'primary' || b.kind === 'police') && this.host.plots.ownerAt({ x: b.ox, y: b.oy }) === this.id).length;
    if (t.households < 40 * (have + 1) || !this.canSpend(100_000)) return false;
    return this.placeOne(['park', 'primary', 'police']);
  }

  private busTried = false;
  /** A bus route from the town to downtown. */
  private bus(asked = false): boolean {
    if (this.w.routes.some((r) => r.owner === this.id)) return false;
    if (!asked && this.w.stats.town(this.id).households < 150) return false;
    if (this.busTried && !asked) return false;
    if (this.w.lockedFor(this.id, 'transit:bus') || !this.canSpend(300_000)) return false;
    this.busTried = true;
    const plan = this.plots[0], c = this.corner(plan.k);
    const stops: V2[] = [{ x: c.x + 250, y: c.y + 420 }, { x: c.x + 250, y: c.y + 165 }];
    // A stop on the shared avenue nearest downtown, and one at the edge of downtown.
    const gate = { x: c.x + 250 > -500 ? -100 : -900, y: 0 };
    if (Math.abs(c.y) < 600) stops.push({ x: c.x + 250, y: 0 });
    stops.push(gate);
    return this.run({ t: 'route', stops }).ok;
  }

  private skip(): boolean {
    if (!this.w.goals.view(this.id, this.host.now()).request) return false;
    return this.run({ t: 'skip' }).ok;
  }

  /** Claim a neighbouring plot once the land held is built out. */
  private expand(): boolean {
    if (this.plots.some((p) => p.roads.some((r) => !r.done)) || !this.filling()) return false;
    const p = this.host.plots;
    p.as(this.id);
    for (const plan of this.plots) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const c = this.corner(plan.k), k = p.at({ x: c.x + 250 + dx * PLOT, y: c.y + 250 + dy * PLOT });
        if (k < 0 || p.owner.has(k) || p.classOf(k) === 'core' || p.claimError(k)) continue;
        const r = this.run({ t: 'claim', plot: k });
        if (r.ok) { this.addPlot(k); return true; }
      }
    }
    return false;
  }

  // ------------------------------------------------------------ chaos

  private chaos(): void {
    const R = this.rand, pick = <T>(a: T[]) => a[Math.floor(R() * a.length)];
    const p = this.host.plots;
    if (!this.plots.length) { this.claimFirst(); return; }
    const mine = this.corner(this.plots[0].k);
    const anywhere = (): V2 => ({ x: (R() - 0.5) * 11000, y: (R() - 0.5) * 11000 });
    const near = (): V2 => ({ x: mine.x + R() * PLOT, y: mine.y + R() * PLOT });
    const weird = (): V2 => pick<V2>([{ x: NaN, y: 0 }, { x: Infinity, y: -Infinity }, { x: 1e12, y: 1e12 }, { x: -0, y: 0 }, near(), near(), anywhere()]);
    const pt = () => (R() < 0.6 ? near() : R() < 0.5 ? anywhere() : weird());
    const kinds: BuildingKind[] = ['house', 'park', 'police', 'power', 'megamart', 'tower', 'stadium', 'hydro', 'wind', 'factory', 'college', 'parking'];
    const zones: (ZoneId | null)[] = ['res-low', 'res-med', 'res-high', 'com-med', 'office', 'industrial', 'farm', null];
    const roadTypes = ['street', 'avenue', 'stroad', 'highway', 'ramp', 'bogus'];
    const roll = R();
    let cmd: Command;
    if (roll < 0.15) cmd = { t: 'road', c: straight(pt(), pt()), type: pick(roadTypes) as never, level: pick([0, 0, 1, -1, 4, 9]), bridge: 'auto' };
    else if (roll < 0.3) cmd = { t: 'zone', p: pt(), zone: pick(zones) };
    else if (roll < 0.42) cmd = { t: 'place', kind: pick(kinds), p: pt(), seed: pick([undefined, -5, 1e9, NaN]) };
    else if (roll < 0.5) cmd = { t: 'bulldoze', p: R() < 0.5 ? near() : { x: -500 + (R() - 0.5) * 1200, y: (R() - 0.5) * 1200 } };
    else if (roll < 0.56) cmd = { t: 'claim', plot: pick([-1, 0, 399, 400, 1e6, NaN, p.at(anywhere())]) };
    else if (roll < 0.6) cmd = { t: 'unclaim', plot: pick([this.plots[0].k, p.at(anywhere()), -1]) };
    else if (roll < 0.66) cmd = { t: 'terrain', p: pt(), r: pick([1, 30, 500, 1e6, -5]), fill: R() < 0.5 };
    else if (roll < 0.7) cmd = { t: 'hill', p: pt(), r: pick([10, 60, 1e5]), raise: R() < 0.5 };
    else if (roll < 0.75) cmd = { t: 'route', stops: Array.from({ length: pick([0, 1, 2, 3, 30]) }, pt) };
    else if (roll < 0.79) cmd = { t: 'lanes', p: pt(), d: pick([1, -1]) as 1 | -1 };
    else if (roll < 0.82) cmd = { t: 'roundabout', p: pt(), lanes: pick([1, 2]) as 1 | 2 };
    else if (roll < 0.85) cmd = { t: 'interchange', kind: pick(['diamond', 'stack', 'cloverleaf']) as never, p: pt(), flip: R() < 0.5, scale: pick([1, 0, 50, NaN]) };
    else if (roll < 0.88) cmd = { t: 'district', act: 'paint', id: pick([null, 1, 99]), p: pt(), r: pick([10, 300, 1e6]) };
    else if (roll < 0.9) cmd = { t: 'district', act: 'new' };
    else if (roll < 0.92) cmd = { t: 'subdivide', p: pt() };
    else if (roll < 0.94) cmd = { t: 'deal', id: pick([0, 1, -1, 9999]), act: pick(['accept', 'decline']) as never };
    else if (roll < 0.96) cmd = { t: 'skip' };
    else {
      // Undo spam, checking the money comes back to the dollar.
      const before = p.cashOf(this.id);
      const r = this.run({ t: 'road', c: straight(near(), near()), type: 'street', level: 0, bridge: 'auto' });
      if (r.ok) {
        const err = this.host.undo(this.id);
        const after = p.cashOf(this.id);
        if (!err && Math.abs(after - before) > 0.5) this.host.note('bug', this.id, `undo of a road left cash at ${Math.round(after)} (was ${Math.round(before)})`);
      }
      return;
    }
    const before = p.cashOf(this.id);
    const r = this.run(cmd);
    if (!r.ok && Math.abs(p.cashOf(this.id) - before) > 0.5) this.host.note('bug', this.id, `refused command changed cash by ${Math.round(p.cashOf(this.id) - before)}: ${JSON.stringify(cmd)}`);
  }
}

const mid = (c: [V2, V2]): V2 => ({ x: (c[0].x + c[1].x) / 2, y: (c[0].y + c[1].y) / 2 });
