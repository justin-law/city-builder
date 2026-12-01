import { ZONING_RULES, type ZoningRules } from './rules';
import { bez, closest, curveIntersections, dist, offsetCubic, reverse, splitByTurn, tangent, right, type Cubic, type V2 } from '../net/geometry';
import { atGrade, RoadNetwork, type RNode, type RSeg } from '../net/network';
import { hasAccess, MAX_DECKS, ROAD_TYPES, highwaySpacing, type RoadTypeId } from '../net/roadTypes';
import { indexNet, sampleShape, segShape } from '../net/shape';
import type { WorldData } from '../sim/traffic';
import { buildInterchange, fitInterchange, planInterchange, RAMP_LEFT_LOOSE, withRampLanes, type Fit, type InterchangeKind, type Plan } from './interchange';
import { NetWatch, undoNet } from '../net/netWatch';
import { planConnection } from './autoInterchange';
import { bridgeCost, Economy, RATES } from './economy';
import { CAREER, type Career } from './career';
import { Growth } from './growth';
import { Plots } from './plots';
import { Living } from './living';
import { Goals } from './goals';
import { EventBus } from './events';
import { CityStats } from './stats';
import { lockReason, UNLOCKS, type UnlockTable } from './unlocks';
import type { ScenarioState } from './scenarios';
import { Districts, type PolicyId } from './districts';
import { centreOf, curveSamples, roadOverLot } from './buildings';
import { convertAlong, convertShare, offRoads, reachOf, surface } from './overlaps';
import { linkStacks, unlinkStale } from './stackLinks';
import { mergeEnds, unmergeAt } from './stackEnds';
import { attachRamps } from '../net/auxLanes';
import { tieEnds } from '../net/tieEnds';
import { gateBuildings } from './gates';
import { roadWidth } from '../net/roadTypes';
import { BULB_R, LEVEL_H } from '../config';
import { TUNNEL_RAMP, approachLength, autoBridge, type BridgeChoice, type BridgeStyle } from '../net/bridges';
import { arcTable, cubicLength, subCurve, tAtLength } from '../net/geometry';
import { addStamp, asIfFilled, brushShare, setTerrain, TERRAIN, terrainStamps, waterDepth, waterGuessed, waterSpans, wetShare, type Stamp } from './water';
import { MAP_HALF } from '../config';
import { addHill, hillHeight, hillOnRoad, HILLS, hillStamps, peakIn, setHills, type HillStamp } from './hills';
import { addFoliage, FOLIAGE, foliageStamps, setFoliage, type FoliageKind, type FoliageStamp } from './foliage';
import { strengthOf } from './brush';
import { planBuildingFacing } from './buildings';
import { isMass, sizeMult, type SizeId } from './sizes';
import { wedgeFit } from './infill';
import { mayShuttle, outAndBack, stationSite, tramSegs } from './trams';
import { KINDS, blocked, handPlacedInWay, isParking, lotCorners, lotGap, lotOf, padBetween, PARKING_REACH, planBuilding, portalSamples, reattach, ROADLESS, siteError, damSiteNear, farmScale, portFill, portRoute, SHIPS_CANT_REACH, type Building, type BuildingKind } from './buildings';
import { customOutsideLinks, outsideLinks, setOutsideLinks, type OutsideLink } from './outside';
import type { MetroLock } from './metroLock';

/** Building one deck of a stacked road (see World.addStacked): which deck, and the pieces of the decks built so far. */
export interface StackDeck {
  index: number;
  siblings: Set<number>;
}

export interface BusRoute {
  id: number;
  name: string;
  color: string;
  stops: V2[];
  /** Vehicles on the line: buses, or trams on a tram line. */
  buses: number;
  /** A tram line (see trams.ts). */
  tram?: boolean;
  /** A subway line (see trams.ts): stations anywhere, trains underground. `buses` is its trains. */
  metro?: boolean;
  /** A railway: a metro line above ground on its own track (stations anywhere). Its trains carry freight too. */
  rail?: boolean;
  /**
   * A subway line set to Line rather than Loop: its first and last stations are its two ends, and its trains run back
   * and forth between them (no tunnel from the last back to the first). Missing, as in every save from before: a loop.
   */
  shuttle?: boolean;
  /** A railway's legs that run in tunnel (leg k: stop k to the next), not drawn above ground (the full Manhattan's: see nycTransit.ts). */
  under?: number[];
  /** Online: the player who opened it (and pays for it). */
  owner?: string;
  /**
   * The shared world: this is one piece of a line that goes across cell borders (online/lineSpan.ts). Every piece has the same
   * key; `part` is its place along the line, of `parts`. `stops`: the stops the player chose, all of them, in this cell's metres
   * (some are in other cells), and `shuttle`, whether the whole line is a Line or a loop (each piece runs end to end and back).
   * A railway's piece runs as a loop, out and back: its first `run` stops are the way out.
   */
  span?: { key: string; part: number; parts: number; stops: V2[]; shuttle?: boolean; run?: number };
}

/** Buildings placed by hand snap flush to a neighbour along the same road when an edge comes within this many metres. */
const SNAP = 6;
export const ROUTE_COLORS = ['#2f63b8', '#2f9e5a', '#e8742a', '#8a63c9', '#d63a2f', '#1fa3a3'];

/** Everything the player builds: roads and buildings (main thread). */
/** The most road (metres) one click of the bulldozer removes, and the shortest stub it will leave beside it. */
export const BULLDOZE_MAX = 100, BULLDOZE_STUB = 25;
/** How far one carriageway of a highway may end short of the other and still count as one open end (m). */
export const HIGHWAY_STAGGER = 260;

export class World {
  net = new RoadNetwork();
  buildings = new Map<number, Building>();
  version = 0;
  onChange: (() => void) | null = null;
  private seed = 1;
  readonly economy = new Economy();
  readonly growth = new Growth(this);
  /** Pollution, utilities, desirability and income bands. */
  readonly living = new Living(this);
  /** Town tiers and residents' requests (the shared region). */
  readonly goals = new Goals(this);
  /** Each town's figures: households, jobs, happiness, zoning, traffic flow. */
  readonly stats = new CityStats(this);
  /** Tiers reached, objectives and requests met (see events.ts). */
  readonly events = new EventBus();
  /** Which zoning rules this game plays by (rules.ts): solo games start with ZONING_RULES.solo; the server sets online's. */
  zoningRules: ZoningRules = ZONING_RULES.solo;
  /** What each tier unlocks (see unlocks.ts). */
  unlocks: UnlockTable = UNLOCKS;
  /** Set in the Master Builder scenario. */
  career: Career | null = null;
  /** The scenario being played, if any (scenarios.ts). */
  scenario: ScenarioState | null = null;
  /** Land ownership, in the shared region only (elsewhere you may build anywhere). */
  plots: Plots | null = null;
  /** Which design of downtown this region has (the shared region only; see region.ts). */
  downtownDesign = 0;
  /** Which Manhattan this New York world has (see region.ts: 0 the first, 1 street by street, 2 the first again). */
  manhattanDesign = 0;
  routes: BusRoute[] = [];
  private nextRoute = 1;
  /** Named areas with their own policies (see districts.ts). */
  readonly districts = new Districts();

  /** Why this player may not use a tool or command yet (its unlock key: see unlocks.ts), or null. */
  lockedFor(player: string, key: string | null): string | null {
    if (!this.plots || this.economy.unlimited || this.goals.isVeteran(player)) return null;
    return lockReason(key, this.goals.tierOf(player), this.unlocks);
  }

  /**
   * A nudge towards the Connect tool after a road is built: a highway that passes roads it has no ramps to, or a
   * road that comes up to a highway without joining it. Empty when there is nothing to connect, or the player
   * can't use Connect yet.
   */
  connectHint(c: Cubic, type: RoadTypeId, player = this.plots?.me ?? ''): string {
    if (type === 'ramp' || this.lockedFor(player, 'connect')) return '';
    const hw = type === 'highway', isHw = (s: RSeg) => s.type === 'highway';
    const other = (s: RSeg) => (hw ? !isHw(s) && s.type !== 'ramp' : isHw(s));
    const n = Math.max(2, Math.ceil(cubicLength(c) / 40));
    const near = (p: V2, r: number) => this.net.nearestSeg(p, r, other);
    // (a highway passing a road, or a road whose end stops short of a highway, or that crosses one)
    const hit = hw ? Array.from({ length: n + 1 }, (_, k) => bez(c, k / n)).some((p) => near(p, 40))
      : [c.p0, c.p3].some((p) => near(p, 400)) || Array.from({ length: n + 1 }, (_, k) => bez(c, k / n)).some((p) => near(p, 10));
    if (!hit) return '';
    // (a road: only if Connect would find ramps that fit, or the hint sends the player to a tool that says no)
    if (!hw) {
      const mid = bez(c, 0.5), h = [c.p0, c.p3, mid].map((p) => near(p, 400)).filter((x) => !!x).sort((a, b) => a!.d - b!.d)[0];
      try { if (!h || typeof planConnection(this.net, [h.pt, mid]) === 'string') return ''; } catch { return ''; }
    }
    return hw ? ' Give it ramps to the roads it meets with Connect (Roads, then Connect): click the highway, then the roads.'
      : ' To join it to the highway, use Connect (Roads, then Connect): click the highway, then this road.';
  }

  /**
   * Which buildings stand, in brief: their count and the newest id (ids only ever grow). It changes when any
   * are added or removed, even as many as were knocked down go up elsewhere in the same hour.
   */
  buildingsKey(): string {
    let top = 0;
    for (const id of this.buildings.keys()) if (id > top) top = id;
    return `${this.buildings.size}:${top}`;
  }

  /**
   * The same in O(1), for an index over the buildings to know it is out of date: the count catches removals, the
   * placement count (`seed`, up by one at every place()) additions, together a building knocked down for another.
   */
  get buildingsStamp(): string {
    return `${this.buildings.size}:${this.seed}`;
  }

  /** Call after any edit: re-attach buildings to roads and notify listeners. */
  commit(): void {
    reattach(this.net, this.buildings.values());
    this.version++;
    this.onChange?.();
  }

  /** The car parks next door to b that its visitors may use when its own spaces are full (ids). */
  private sharedParking(b: Building): number[] | undefined {
    if (isParking(b.kind)) return undefined;
    const lots = this.lots ??= [...this.buildings.values()].filter((o) => isParking(o.kind));
    const near = lots.filter((o) => Math.hypot(o.ox - b.ox, o.oy - b.oy) < Math.max(o.w, o.d) + Math.max(b.w, b.d) + PARKING_REACH && lotGap(b, o) <= PARKING_REACH);
    return near.length ? near.map((o) => o.id) : undefined;
  }
  private lots: Building[] | null = null;

  simData(): WorldData {
    this.lots = null;
    const d = this.districts, net = this.net.snapshot();
    // District policies the simulation has to know about: calmed and truck-free roads, and free fares.
    if (d.list.some((x) => x.policies.includes('calming') || x.policies.includes('noTrucks'))) {
      for (const s of net.segs) {
        if (s.type === 'highway' || s.type === 'ramp') continue;
        const m = this.net.pointAt(s, 0.5), at = d.at(m.x, m.y);
        if (at?.policies.includes('calming')) s.calm = true;
        if (at?.policies.includes('noTrucks')) s.noTrucks = true;
      }
    }
    const free = d.list.some((x) => x.policies.includes('freeTransit'));
    return {
      net,
      buildings: [...[...this.buildings.values()].map((b) => {
        const x = b.ox + b.vx * b.d / 2, y = b.oy + b.vy * b.d / 2;
        return {
          id: b.id, kind: b.kind, x, y,
          households: b.households, jobs: b.jobs, spaces: b.spaces, access: b.access, queue: b.queue, cars: b.cars, shares: this.sharedParking(b),
          ...(free && d.has(x, y, 'freeTransit') ? { freeFare: true } : {}),
          // (the supply chain: how much a farm grows, and whether ships can reach a port)
          ...(b.kind === 'farm' ? { output: (b.harvest ?? 1) * farmScale(b) } : b.size ? { output: sizeMult(b) } : {}),
          ...(b.kind === 'seaport' ? { linked: !!portRoute(b) } : {}),
        };
      }), ...gateBuildings(this.net)],
      routes: this.routes.map((r) => ({ id: r.id, stops: r.stops, buses: r.buses, tram: r.tram, metro: r.metro, ...(r.rail ? { rail: true } : {}), ...(r.shuttle ? { shuttle: true } : {}), ...(r.tram && !r.metro ? { track: tramSegs(this.net, r.shuttle ? outAndBack(r.stops) : r.stops) } : {}) })),
      outside: outsideLinks().map((l) => ({ mode: l.mode, x: l.x, y: l.y })),
      netVersion: this.net.version,
    };
  }

  // ------------------------------------------------------------ roads

  /** Add a road; highways become two one-way carriageways either side of the drawn line. */
  /** Add a road. Level -1 means a tunnel: a ground-level road that dips underground between portals. */
  addRoad(c: Cubic, type: RoadTypeId, level: number, bridge: BridgeChoice = 'auto', single = false, deck?: StackDeck, lanes = ROAD_TYPES[type].lanes): number[] {
    // Drawn along a road that is already there: the two are merged. Where the road there is a smaller kind it
    // becomes the kind drawn; only the parts off it are built new, joined to it where they meet it (two roads in
    // one place looked like one and drove like two).
    if (!this.alongChecked) this.lastMerged = 0;
    if (surface(type) && level >= 0 && !this.alongChecked) {
      const reach = reachOf(type), parts = offRoads(this.net, c, level, reach);
      if (parts) {
        this.lastMerged = convertAlong(this.net, c, level, type, reach);
        // (a part leaves the road it ran along, or comes onto one, from wherever on it the drag was: it starts, or ends, on its middle line)
        const onto = (p: V2): V2 => this.net.nearestSeg(p, Math.max(reach, reachOf('stroad')), (o) => surface(o.type) && !o.tunnel)?.pt ?? p;
        const ids: number[] = [];
        this.alongChecked = true;
        try {
          for (const [a, b] of parts) {
            const sub = subCurve(c, a, b);
            if (a > 0) { const q = onto(sub.p0), dx = q.x - sub.p0.x, dy = q.y - sub.p0.y; sub.p0 = q; sub.p1 = { x: sub.p1.x + dx, y: sub.p1.y + dy }; }
            if (b < 1) { const q = onto(sub.p3), dx = q.x - sub.p3.x, dy = q.y - sub.p3.y; sub.p3 = q; sub.p2 = { x: sub.p2.x + dx, y: sub.p2.y + dy }; }
            ids.push(...this.addRoad(sub, type, level, bridge, single, deck, lanes));
          }
        } finally { this.alongChecked = false; }
        return ids;
      }
    }
    const before = new Set(this.net.segs.keys()), nodesBefore = new Set(this.net.nodes.keys());
    const tunnel = level < 0, lv = Math.max(0, level);
    // (a stacked road's decks never meet each other, wherever a bridge's climb brings them close)
    const strict = !!deck, noJunction = (o: RSeg) => gradeSeparated(type, o.type) || !!deck?.siblings.has(o.id);
    const netOpts = { tunnel, noJunction, strict, deck: deck?.index || undefined };
    // Where the road joins something at another height it climbs (or drops) to its own over a fitting distance,
    // not over however long its first piece happens to be.
    const run = (type === 'highway' ? 160 : 100), total = cubicLength(c);
    const profile = (from: number, to: number) => {
      const dIn = from === lv ? 0 : Math.min(total * (to === lv ? 1 : 0.5), run * Math.abs(from - lv));
      const dOut = to === lv ? 0 : Math.min(total - dIn, run * Math.abs(to - lv));
      return { cuts: [dIn, total - dOut].filter((d) => d > 15 && d < total - 15), at: (d: number) => Math.round((dIn > 0 && d < dIn ? from + ((lv - from) * d) / dIn : dOut > 0 && d > total - dOut ? to + ((lv - to) * Math.max(0, total - d)) / dOut : lv) * 1000) / 1000 };
    };
    if (type !== 'highway' || single) { // (single: one carriageway of highway, the way it was drawn)
      const p = tunnel ? profile(lv, lv) : profile(this.net.levelNear(c.p0, lv, undefined, strict, type), this.net.levelNear(c.p3, lv, undefined, strict, type));
      const table = arcTable(c), ts = [0, ...p.cuts.map((d) => tAtLength(table, d)), 1], ds = [0, ...p.cuts, total];
      // (a tunnel may come up where it starts, from a road; where it ends it stays down until a road is drawn from there)
      for (let k = 0; k < ts.length - 1; k++) this.net.addRoad(subCurve(c, ts[k], ts[k + 1]), type, tunnel ? lv : p.at(ds[k]), lanes, { ...netOpts, levelEnd: tunnel ? lv : p.at(ds[k + 1]), underEnd: tunnel, underStart: tunnel && this.tunnelStaysDown });
      // (ending, or crossing another, a few metres off a road's end: one T junction, not a gap or a stub)
      if (!tunnel && !deck) tieEnds(this.net, type, before, nodesBefore, this.mayChangeRoad ?? undefined);
      // (and any piece a few metres long round it, an older version's or left just now, is tidied away: see MIN_SEG)
      if (!tunnel && !deck && atGrade(type)) {
        const fresh = [...this.net.segs.values()].filter((s) => !before.has(s.id)), at = new Set(fresh.flatMap((s) => [s.a, s.b]));
        for (const n of [...at]) for (const s of this.net.segsAt(n)) at.add(s.a).add(s.b);
        this.net.tidyShort(at, new Set(fresh.map((s) => s.id)));
      }
    } else {
      // Each carriageway goes in as a chain of short pieces: offsetting one long bend in a single curve is inaccurate.
      const s = this.highwayEnd(c.p0, deck && lv), e = this.highwayEnd(c.p3, deck && lv);
      const p = tunnel ? profile(lv, lv) : profile(s ? s.arrive.level : lv, e ? e.depart.level : lv);
      const [fwd, back, cum] = this.highwayCarriageways(c, p.cuts, deck && lv, tunnel), n = fwd.length;
      const scale = total / (cum[n] || 1); // (the centreline may have been bent to meet an open end: measure along what was built)
      // Each carriageway joins something only at an end the player chose: the rest, joints and all, stays at its own height and joins nothing it comes near.
      const free = !tunnel && !deck, joinStart = !!s || (!this.strokeJoint.start && this.drawnOnto(c.p0)), joinEnd = !!e || (!this.strokeJoint.end && this.drawnOnto(c.p3));
      // (a tunnel may come up only where the drawn road starts: the first of `fwd` and the end of the last of `back`)
      fwd.forEach((piece, i) => this.net.addRoad(piece, type, p.at(cum[i] * scale), lanes, { ...netOpts, levelEnd: p.at(cum[i + 1] * scale), underStart: tunnel && (i > 0 || this.tunnelStaysDown), underEnd: tunnel, freeStart: free && !(i === 0 && joinStart), freeEnd: free && !(i === n - 1 && joinEnd) }));
      back.forEach((piece, j) => this.net.addRoad(piece, type, p.at(cum[n - j] * scale), lanes, { ...netOpts, levelEnd: p.at(cum[n - 1 - j] * scale), underStart: tunnel, underEnd: tunnel && (j < n - 1 || this.tunnelStaysDown), freeStart: free && !(j === 0 && joinEnd), freeEnd: free && !(j === n - 1 && joinStart) }));
    }
    if (!tunnel) this.spanWater([...this.net.segs.keys()].filter((id) => !before.has(id)), bridge);
    // A ramp drawn by hand onto a highway: its ends there become a speed-change lane and a gore (net/auxLanes).
    if (type === 'ramp') attachRamps(this.net, [...this.net.segs.keys()].filter((id) => !before.has(id)));
    // Any other road drawn one-way: its new pieces carry traffic the way it was drawn (not the halves of roads it cut).
    if (single && type !== 'highway' && canOneWay(type)) {
      for (const id of this.net.segs.keys()) {
        if (before.has(id)) continue;
        const s = this.net.segs.get(id)!, m = this.net.pointAt(s, 0.5), hit = closest(c, m);
        if (hit.d > 3) continue;
        const a = tangent(this.net.cubic(s), 0.5), b = tangent(c, hit.t);
        s.oneWay = a.x * b.x + a.y * b.y >= 0 ? 1 : -1;
      }
      this.net.version++;
    }
    return [...this.net.segs.keys()].filter((id) => !before.has(id));
  }

  /** Which ends of the next road built are only joints in a long stroke: nobody chose to join anything there. */
  strokeJoint = { start: false, end: false };

  /**
   * Did the player draw this end of a highway onto something? The carriageways run either side of what was drawn, so where one of them happens to come
   * down is no choice of theirs: only the point drawn counts (the road tool puts it on a road, if it was meant to go there).
   */
  private drawnOnto(p: V2): boolean {
    const net = this.net, across = highwaySpacing(ROAD_TYPES.highway.lanes);
    // (the road tool puts a point meant for a road on its middle line: anywhere on its surface is only passing by)
    const on = net.nearestSeg(p, 2, (s) => !s.tunnel);
    return !!net.nearestNode(p, 2) || (!!on && Math.hypot(on.pt.x - p.x, on.pt.y - p.y) < 1.5) || !!net.nearestSeg(p, across, (s) => !s.tunnel && (s.type === 'highway' || s.type === 'ramp'));
  }

  /**
   * A stacked road: the same road on `decks` levels one above another from `level` up (2: a double-decker,
   * 3: a triple-decker). Each deck is a road of its own, at its own height: it joins only roads at that height,
   * at its ends and where it crosses them, so traffic on one deck stays on it until a ramp takes it to another
   * (or to the ground). The decks above the bottom one are marked (RSeg.deck) so they stand on bents within it.
   * With more than two lanes each way, links between the decks let traffic change deck along the way (see
   * stackLinks). Returns the ids of the segments it made (or split).
   */
  /** The next tunnel built stays below ground where it starts too, with no way up there yet (no room for a cutting). */
  tunnelStaysDown = false;
  /** The shared world's metros, which only their owners build in (metroLock.ts): set by the server. */
  metroLock: MetroLock | null = null;
  /** While a player builds a road in the shared world: the roads that were there which it may change to tidy round it (see tieEnds). */
  mayChangeRoad: ((s: RSeg) => boolean) | null = null;
  /**
   * Whose work stands just over this cell's borders (in this world's metres), while an edit the front sent is tried: the metro check counts
   * it with the work here (shared.ts workNear). Empty otherwise.
   */
  borderWork: { x: number; y: number; owner: string }[] = [];

  addStacked(c: Cubic, type: RoadTypeId, level: number, decks: number, bridge: BridgeChoice = 'auto', single = false, lanes = ROAD_TYPES[type].lanes): number[] {
    if (decks <= 1) return this.addRoad(c, type, level, bridge, single, undefined, lanes);
    // (drawn on from the end of a stack: its decks go back up to carry straight on into this one's)
    unmergeAt(this.net, c.p0, type);
    unmergeAt(this.net, c.p3, type);
    const before = new Set(this.net.segs.keys()), siblings = new Set<number>();
    let merged = 0;
    for (let k = 0; k < decks; k++) {
      for (const id of this.addRoad(c, type, level + k, bridge, single, { index: k, siblings }, lanes)) siblings.add(id);
      merged += this.lastMerged;
    }
    this.lastMerged = merged;
    // Each deck has the lanes of the one under it: decks added along a road widened to three lanes each way
    // are three lanes each way too (bottom up, so the top deck follows the middle one).
    const levelOf = (s: RSeg) => this.net.nodes.get(s.a)!.level;
    for (const s of [...siblings].map((id) => this.net.segs.get(id)).filter((s): s is RSeg => !!s?.deck).sort((p, q) => levelOf(p) - levelOf(q))) {
      const lv = levelOf(s), under = this.net.nearestSeg(this.net.pointAt(s, 0.5), 0.5, (o) => o.type === s.type && !o.link && levelOf(o) === lv - 1 && this.net.nodes.get(o.b)!.level === lv - 1);
      if (under && under.d === 0) this.net.setLanes(s.id, under.seg.lanes);
    }
    // Where the stack ends, its upper decks come down onto the bottom one (stackEnds); then links between decks.
    mergeEnds(this.net, [...this.net.segs.keys()].filter((id) => !before.has(id)));
    linkStacks(this.net, [...this.net.segs.keys()].filter((id) => !before.has(id)));
    return [...this.net.segs.keys()].filter((id) => !before.has(id));
  }

  /**
   * The road piece s is part of, from junction to junction, at its height: through the nodes where only it carries
   * on, and through the nodes where links between decks join it (they are not junctions of the road).
   */
  deckStretch(s: RSeg): RSeg[] {
    const lvA = this.net.nodes.get(s.a)!.level, lvB = this.net.nodes.get(s.b)!.level, lv = Math.max(lvA, lvB);
    const out = [s], seen = new Set([s.id]);
    // (out of a merge piece only from its top: its foot is on the bottom deck)
    for (const start of s.merge ? [lvA > lvB ? s.a : s.b] : [s.a, s.b]) {
      let node = start;
      for (let guard = 0; guard < 500; guard++) {
        const on = this.net.segsAt(node).filter((o) => !o.link);
        if (on.length !== 2) break;
        const next = on.find((o) => !seen.has(o.id));
        if (next?.merge && next.type === s.type) { seen.add(next.id); out.push(next); break; } // (and down onto the bottom deck at an end)
        if (!next || next.type !== s.type || this.net.nodes.get(next.a)!.level !== lv || this.net.nodes.get(next.b)!.level !== lv) break;
        seen.add(next.id);
        out.push(next);
        node = next.a === node ? next.b : next.a;
      }
    }
    return out;
  }

  /** The other decks of the stacked road piece s is part of (the pieces right above and below it, and so on up and down). */
  stackOf(s: RSeg): RSeg[] {
    const out: RSeg[] = [], m = this.net.pointAt(s, 0.5), lv0 = this.net.nodes.get(s.a)!.level;
    for (const dir of [1, -1]) {
      let prev = s;
      for (let lv = lv0 + dir; lv >= 0 && Math.abs(lv - lv0) <= MAX_DECKS; lv += dir) {
        // (a deck above is marked as one; going down, the deck we are on is)
        const hit = this.net.nearestSeg(m, 0.5, (o) => o.id !== s.id && o.type === s.type && !o.link && this.net.nodes.get(o.a)!.level === lv && this.net.nodes.get(o.b)!.level === lv);
        if (!hit || (dir > 0 ? !hit.seg.deck : !prev.deck)) break;
        out.push((prev = hit.seg));
      }
    }
    return out;
  }

  /**
   * An open end of an existing highway near p: the node where one carriageway
   * arrives and the node where the other departs.
   */
  highwayEnd(p: V2, level?: number): { arrive: RNode; depart: RNode; mid: V2; dir: V2 } | null {
    const gap = highwaySpacing(ROAD_TYPES.highway.lanes);
    const ends: { n: RNode; s: RSeg; arrive: boolean }[] = [];
    for (const n of this.net.nodes.values()) {
      if (Math.hypot(n.x - p.x, n.y - p.y) > gap * 2.2 + HIGHWAY_STAGGER) continue;
      if (level !== undefined && Math.abs(n.level - level) > 0.4) continue; // (only ends at this height: a stacked road's decks)
      // (the end of a carriageway: one piece of highway, whatever ramps leave or join there)
      // (a stack's upper decks coming down onto it there don't count: it is still the end of the road)
      const at = this.net.segsAt(n.id), segs = at.filter((s) => s.type === 'highway' && !s.merge);
      if (segs.length !== 1 || at.some((s) => s.type !== 'highway' && s.type !== 'ramp')) continue;
      ends.push({ n, s: segs[0], arrive: segs[0].b === n.id });
    }
    let best: { arrive: RNode; depart: RNode; mid: V2; dir: V2 } | null = null, bestD = Infinity;
    for (const a of ends) for (const d of ends) {
      if (!a.arrive || d.arrive) continue;
      const t = tangent(this.net.cubic(a.s), 1), l = Math.hypot(t.x, t.y) || 1, dir = { x: t.x / l, y: t.y / l };
      // The other carriageway runs back the other way, beside this one. Its end may stop short of this one's, or
      // run on past it (one side cut back, or drawn on its own): across the road they are a carriageway apart.
      const u = tangent(this.net.cubic(d.s), 0), ul = Math.hypot(u.x, u.y) || 1;
      if ((u.x * dir.x + u.y * dir.y) / ul > -0.7) continue;
      const vx = d.n.x - a.n.x, vy = d.n.y - a.n.y, along = vx * dir.x + vy * dir.y, across = Math.abs(vx * dir.y - vy * dir.x);
      if (across < gap * 0.6 || across > gap * 1.5 || Math.abs(along) > HIGHWAY_STAGGER) continue;
      // The end of the road is where its longer carriageway ends: the middle of the road there.
      const lead = Math.max(0, along), lag = Math.max(0, -along);
      const mid = { x: (a.n.x + dir.x * lead + d.n.x + dir.x * lag) / 2, y: (a.n.y + dir.y * lead + d.n.y + dir.y * lag) / 2 };
      const dd = Math.hypot(mid.x - p.x, mid.y - p.y);
      if (dd >= bestD || dd > gap * 1.4 + Math.abs(along)) continue; // (anywhere on the end of the road will do: either carriageway, or the gap between)
      bestD = dd;
      best = { arrive: a.n, depart: d.n, mid, dir };
    }
    return best;
  }

  /**
   * The two one-way carriageways for a highway drawn along c. Where c starts or
   * ends at an existing highway's open end, each carriageway joins its own
   * direction there and the road carries straight on.
   */
  highwayCarriageways(c: Cubic, cuts: number[] = [], level?: number, tunnel = false): [Cubic[], Cubic[], number[]] {
    const gap = highwaySpacing(ROAD_TYPES.highway.lanes) / 2;
    const L = Math.max(10, Math.hypot(c.p3.x - c.p0.x, c.p3.y - c.p0.y) / 3);
    const s = this.highwayEnd(c.p0, level);
    // (a tunnel stays down where it ends: it meets only the end of another tunnel there)
    const found = this.highwayEnd(c.p3, level), e = tunnel && found && !this.net.tunnelNode(found.arrive) ? null : found;
    const k = { ...c };
    // Start at an end: carry on in the old road's direction (traffic arriving there continues into the new road).
    if (s) { k.p0 = s.mid; k.p1 = { x: s.mid.x + s.dir.x * L, y: s.mid.y + s.dir.y * L }; }
    // Finish at an end: arrive heading the way that road's departing carriageway leaves (i.e. against its arriving one).
    if (e) { k.p3 = e.mid; k.p2 = { x: e.mid.x + e.dir.x * L, y: e.mid.y + e.dir.y * L }; }
    // Which side the forward carriageway goes: whichever lines up with the ends found.
    let g = gap;
    const near = (p: V2, q: V2) => Math.hypot(p.x - q.x, p.y - q.y);
    if (s) g = near(offsetCubic(k, gap).p0, s.arrive) <= near(offsetCubic(k, -gap).p0, s.arrive) ? gap : -gap;
    else if (e) g = near(offsetCubic(k, gap).p3, e.depart) <= near(offsetCubic(k, -gap).p3, e.depart) ? gap : -gap; // (only the ends matter here)
    // Offset piece by piece (each turning at most 30 deg): one offset curve for a long bend folds over itself.
    // (also cut at the given distances along it, where the road's grade changes; `cum` is the distance at each joint)
    const table = arcTable(k), ts = [0, ...cuts.map((d) => tAtLength(table, d)), 1];
    const pieces = ts.slice(1).flatMap((t1, i) => splitByTurn(subCurve(k, ts[i], t1)));
    const cum = [0];
    for (const p of pieces) cum.push(cum[cum.length - 1] + cubicLength(p));
    const fwd = pieces.map((p) => offsetCubic(p, g));
    const back = pieces.map((p) => reverse(offsetCubic(p, -g))).reverse();
    if (s) { fwd[0].p0 = { x: s.arrive.x, y: s.arrive.y }; back[back.length - 1].p3 = { x: s.depart.x, y: s.depart.y }; }
    if (e) { fwd[fwd.length - 1].p3 = { x: e.depart.x, y: e.depart.y }; back[0].p0 = { x: e.arrive.x, y: e.arrive.y }; }
    return [fwd, back, cum];
  }

  /**
   * Where new road crosses water, split it at the banks (plus room for the
   * approach ramps) and make that piece a bridge. Where it crosses a road it
   * mustn't meet at grade (a highway, or a ramp), it lifts over it on a short
   * overpass the same way.
   */
  private spanWater(ids: number[], pref: BridgeChoice): void {
    for (const id of ids) {
      const s = this.net.segs.get(id);
      if (!s || s.bridge || s.tunnel || s.type === 'ring') continue;
      const c = this.net.cubic(s), L = cubicLength(c);
      const spans: { ta: number; tb: number; style: BridgeStyle }[] = [];
      // (not over water that is only a guess: see waterGuessed)
      const gaps: { ta: number; tb: number; len: number; over: boolean }[] = waterGuessed() ? [] : waterSpans(c).map((w) => ({ ...w, over: false }));
      const xs = [c.p0.x, c.p1.x, c.p2.x, c.p3.x], ys = [c.p0.y, c.p1.y, c.p2.y, c.p3.y];
      // (only the roads round it: see RoadNetwork.segsIn)
      for (const o of this.net.segsIn(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys))) {
        if (o.id === s.id || o.tunnel || o.a === s.a || o.a === s.b || o.b === s.a || o.b === s.b || !gradeSeparated(s.type, o.type)) continue;
        for (const [tn, to] of curveIntersections(c, this.net.cubic(o))) {
          if (Math.abs(this.net.levelAt(s, tn) - this.net.levelAt(o, to)) > 0.5) continue; // already passes over or under
          const half = (this.net.halfWidth(o) + 3) / L;
          gaps.push({ ta: tn - half, tb: tn + half, len: half * 2 * L, over: true });
        }
      }
      gaps.sort((a, b) => a.ta - b.ta);
      for (const w of gaps) {
        const style = pref !== 'auto' ? pref : w.over ? 'beam' : autoBridge(s.type, w.len);
        const ap = approachLength(style) / L;
        const ta = Math.max(0, w.ta - ap), tb = Math.min(1, w.tb + ap);
        const last = spans[spans.length - 1];
        if (last && ta <= last.tb) last.tb = Math.max(last.tb, tb); else spans.push({ ta, tb, style });
      }
      // Split from the far end back: the piece left of a split keeps [0, t] of the old curve, rescaled.
      let cur = id, scale = 1;
      for (const sp of spans.reverse()) {
        if (sp.tb < 0.995) { const r = this.net.splitAt(cur, sp.tb / scale); if (r) { cur = r[0]; scale = sp.tb; } }
        let mid = cur;
        if (sp.ta > 0.005) { const r = this.net.splitAt(cur, sp.ta / scale); if (r) { mid = r[1]; cur = r[0]; scale = sp.ta; } }
        this.net.setBridge(mid, sp.style);
        if (mid === cur) break;
      }
    }
  }

  /**
   * Bridges for roads already built, where water has come to them (a new New York, moved to its true place). Those
   * roads and the bridges they run into are one crossing, in one style: the longest bridge's there, or else what suits
   * all the water it spans. Lots on the pieces that were split find their roads again.
   */
  bridgeCrossings(ids: number[]): void {
    const wanted = new Set(ids), seen = new Set<number>();
    for (const id of ids) {
      if (seen.has(id) || !this.net.segs.has(id)) continue;
      seen.add(id);
      const crossing = [id];
      for (let i = 0; i < crossing.length; i++) {
        const s = this.net.segs.get(crossing[i])!;
        for (const n of [s.a, s.b]) for (const o of this.net.segsAt(n)) if (!seen.has(o.id) && (wanted.has(o.id) || o.bridge)) { seen.add(o.id); crossing.push(o.id); }
      }
      const segs = crossing.map((k) => this.net.segs.get(k)!), length = (s: RSeg) => cubicLength(this.net.cubic(s));
      const old = segs.filter((s) => s.bridge), built = segs.filter((s) => !s.bridge);
      const longest = old.reduce<RSeg | null>((m, s) => (!m || length(s) > length(m) ? s : m), null);
      const span = built.reduce((m, s) => m + waterSpans(this.net.cubic(s)).reduce((n, w) => n + w.len, 0), 0);
      const style = longest?.bridge ?? autoBridge(built[0].type, span);
      this.spanWater(built.map((s) => s.id), style);
      for (const s of old) this.net.setBridge(s.id, style);
    }
    reattach(this.net, this.buildings.values());
  }

  /** Rebuild a bridge in another style. */
  restyleBridge(segId: number, style: BridgeStyle): void {
    this.net.setBridge(segId, style);
  }

  /**
   * The pieces of the crossing a bridge piece is part of: the bridge pieces of its style joined end to end, through
   * nodes where two meet, and on through a junction along the one piece of the same road type that carries straight on
   * (where a road is joined mid-span). Empty if it isn't a bridge.
   */
  bridgeCrossing(segId: number): RSeg[] {
    const first = this.net.segs.get(segId);
    if (!first?.bridge) return [];
    const style = first.bridge, out = [first], seen = new Set([first.id]);
    // (the way out of a node along a piece)
    const away = (s: RSeg, n: number) => { const c = this.net.cubic(s), d = s.a === n ? tangent(c, 0) : tangent(c, 1), k = Math.hypot(d.x, d.y) || 1, f = s.a === n ? 1 : -1; return { x: (d.x / k) * f, y: (d.y / k) * f }; };
    for (let i = 0; i < out.length; i++) {
      const s = out[i];
      for (const n of [s.a, s.b]) {
        const at = this.net.segsAt(n).filter((o) => o.id !== s.id);
        let next = at;
        if (at.length > 1) {
          const d = away(s, n);
          next = at.filter((o) => { const e = away(o, n); return o.type === s.type && d.x * e.x + d.y * e.y < -0.95; });
        }
        if (next.length === 1 && next[0].bridge === style && !seen.has(next[0].id)) { seen.add(next[0].id); out.push(next[0]); }
      }
    }
    return out;
  }

  /** What rebuilding a whole crossing in a style would cost (each piece's deck over the water, a highway's at half), before the construction share. */
  crossingCost(pieces: RSeg[], style: BridgeStyle): number {
    return pieces.reduce((m, s) => m + bridgeCost(this.net.cubic(s), s.type, s.lanes, style) * (s.type === 'highway' ? 0.5 : 1), 0);
  }

  /** Rebuild every piece in a style; what each was, to put back. */
  restyleCrossing(pieces: RSeg[], style: BridgeStyle): { id: number; was: BridgeStyle }[] {
    const was = pieces.filter((s) => s.bridge).map((s) => ({ id: s.id, was: s.bridge! }));
    for (const s of pieces) this.net.setBridge(s.id, style);
    return was;
  }

  // ------------------------------------------------------------ terraforming

  /**
   * What filling in (or digging out) a disc of radius r at p would cost, or why it can't be done.
   * You pay for the part that actually changes: filling dry land is free and pointless.
   */
  terraformPlan(p: V2, rIn: number, fill: boolean): { cost: number } | { error: string } {
    const r = Math.max(TERRAIN.minR, Math.min(TERRAIN.maxR, rIn));
    if (!(Math.abs(p.x) < MAP_HALF - r && Math.abs(p.y) < MAP_HALF - r)) return { error: 'That is off the map.' };
    if (terrainStamps().length >= TERRAIN.maxStamps) return { error: 'The region has been dug and filled as much as it can be.' };
    // Every cell under the brush is worked: a sandy bank filled turns to grass, water dug goes deeper.
    if (brushShare(p.x, p.y, r, fill) < 0.02) return { error: fill ? 'That is dry land already.' : 'That is as deep as water goes.' };
    // (water filled in, or land dug out, at the full price; water dug deeper at half)
    const wet = wetShare(p.x, p.y, r), share = fill ? wet : 1 - wet * 0.5;
    if (!fill) {
      // Nothing may be flooded: lots, and roads that aren't already bridges or tunnels.
      const err = this.inTheWay(p, r, (s) => !!(s.bridge || s.tunnel));
      if (err) return { error: err };
    }
    return { cost: Math.round(Math.PI * r * r * share * (fill ? TERRAIN.fillCost : TERRAIN.digCost)) };
  }

  /** Why the ground in a disc can't be changed: a building or a road (other than the ones `spared`) on it. */
  private inTheWay(p: V2, r: number, spared: (s: RSeg) => boolean): string | null {
    const hit = this.firstUnder(p, r, () => true, (s) => !spared(s));
    return hit === 'building' ? 'A building is in the way.' : hit === 'road' ? 'A road is in the way.' : null;
  }

  /**
   * The first building (that `building` picks out) or road (that `road` does) a brush of radius r at p would
   * touch, or null for none: the same reach the terrain brushes keep from what is built.
   */
  firstUnder(p: V2, r: number, building: (b: Building) => boolean, road: (s: RSeg) => boolean): 'building' | 'road' | null {
    for (const b of this.buildings.values()) {
      const c = lotCorners(b), reach = r + 4 + Math.hypot(b.w, b.d) / 2;
      if (Math.hypot(b.ox + b.vx * b.d / 2 - p.x, b.oy + b.vy * b.d / 2 - p.y) > reach) continue;
      if ((c.some((q) => dist(q, p) < r + 4) || dist(centreOf(b), p) < r + 4) && building(b)) return 'building';
    }
    for (const s of this.net.segs.values()) {
      const c = this.net.cubic(s);
      if (Math.min(c.p0.x, c.p1.x, c.p2.x, c.p3.x) > p.x + r + 30 || Math.max(c.p0.x, c.p1.x, c.p2.x, c.p3.x) < p.x - r - 30 || Math.min(c.p0.y, c.p1.y, c.p2.y, c.p3.y) > p.y + r + 30 || Math.max(c.p0.y, c.p1.y, c.p2.y, c.p3.y) < p.y - r - 30) continue;
      if (!road(s)) continue;
      const n = Math.max(2, Math.ceil(cubicLength(c) / 4)), reach = r + this.net.halfWidth(s) + 4;
      for (let k = 0; k <= n; k++) if (dist(bez(c, k / n), p) < reach) return 'road';
    }
    return null;
  }

  /**
   * What raising (or lowering) the ground under a disc of radius r at p would cost, or why it can't be done.
   * Hills go up on open dry land; a tunnel may already run under it. Lowering only takes away hill: the plain stays.
   */
  hillPlan(p: V2, rIn: number, raise: boolean, kIn = 1): { cost: number } | { error: string } {
    const r = Math.max(HILLS.minR, Math.min(HILLS.maxR, rIn));
    if (!(Math.abs(p.x) < MAP_HALF - r && Math.abs(p.y) < MAP_HALF - r)) return { error: 'That is off the map.' };
    if (hillStamps().length >= HILLS.maxStamps) return { error: 'The region has been shaped as much as it can be.' };
    const peak = peakIn(p.x, p.y, r);
    if (raise) {
      // (near the water is fine: a hill slopes down to the beach, see hills.ts)
      if (waterDepth(p.x, p.y) > -8) return { error: 'Hills go on dry land: fill the water in first.' };
      if (hillHeight(p.x, p.y) >= HILLS.maxH - 0.5) return { error: `That hill is as high as hills go (${HILLS.maxH} m).` };
      const err = this.inTheWay(p, r, (s) => !!s.tunnel);
      if (err) return { error: err };
    } else if (peak < 0.3) return { error: 'That is flat already.' };
    // (a dome's volume is about a third of its cylinder; lowering moves only what is there)
    const step = HILLS.step * strengthOf(kIn), h = raise ? Math.min(step, HILLS.maxH - hillHeight(p.x, p.y)) : Math.min(step, peak);
    return { cost: Math.round((Math.PI * r * r * h) / 3 * HILLS.cost) };
  }

  /**
   * What flattening (towards height `to`) or smoothing the ground under a disc would cost, or why it can't be done.
   * Either may raise some of the ground (a hollow filled, the foot of a slope eased out), so what raising keeps
   * off has to be clear of the disc too; flattening right down only takes hill away, as lowering does.
   */
  levelPlan(p: V2, rIn: number, op: 'flat' | 'smooth', to = 0, kIn = 1): { cost: number } | { error: string } {
    const r = Math.max(HILLS.minR, Math.min(HILLS.maxR, rIn)), h = Math.max(0, Math.min(HILLS.maxH, to));
    if (!(Math.abs(p.x) < MAP_HALF - r && Math.abs(p.y) < MAP_HALF - r)) return { error: 'That is off the map.' };
    if (hillStamps().length >= HILLS.maxStamps) return { error: 'The region has been shaped as much as it can be.' };
    const peak = peakIn(p.x, p.y, r);
    if (peak < 0.3 && (op === 'smooth' || h < 0.3)) return { error: 'That is flat already.' };
    if (op === 'smooth' || h >= HILLS.flat) {
      if (op === 'flat' && waterDepth(p.x, p.y) > -8) return { error: 'Hills go on dry land: fill the water in first.' };
      const err = this.inTheWay(p, r, (s) => !!s.tunnel);
      if (err) return { error: err };
    }
    const moved = op === 'flat' ? Math.abs(hillHeight(p.x, p.y) - h) : peak * 0.25;
    return { cost: Math.round((Math.PI * r * r * Math.max(0.5, moved * HILLS.blend * strengthOf(kIn))) / 3 * HILLS.cost) };
  }

  /** Flatten or smooth the ground under a disc (check `levelPlan` first). Returns the stamp, for undoing. */
  levelHill(p: V2, r: number, op: 'flat' | 'smooth', to = 0, kIn = 1, by?: string): HillStamp {
    const k = strengthOf(kIn);
    const s: HillStamp = { x: Math.round(p.x), y: Math.round(p.y), r: Math.round(Math.max(HILLS.minR, Math.min(HILLS.maxR, r))), h: op === 'flat' ? Math.round(Math.max(0, Math.min(HILLS.maxH, to)) * 10) / 10 : 0, op, ...(k < 1 ? { k } : {}), ...(by ? { by } : {}) };
    addHill(s);
    return s;
  }

  /** Why a road along c at this level can't be built for a hill in the way (tunnels go under, bridges high enough over), or null. */
  hillError(c: Cubic, level: number): string | null {
    if (level < 0) return null;
    return hillOnRoad(c, level * LEVEL_H) ? 'A hill is in the way: tunnel under it, bridge high over it, or lower it first.' : null;
  }

  /** Raise or lower the ground under a disc (check `hillPlan` first). Returns the stamp, for undoing. */
  shapeHill(p: V2, r: number, raise: boolean, k = 1, by?: string): HillStamp {
    const s: HillStamp = { x: Math.round(p.x), y: Math.round(p.y), r: Math.round(Math.max(HILLS.minR, Math.min(HILLS.maxR, r))), h: (raise ? HILLS.step : -HILLS.step) * strengthOf(k), ...(by ? { by } : {}) };
    addHill(s);
    return s;
  }

  /**
   * What planting `kind` over a disc (or clearing it, with 'clear') would cost, or why it can't be done.
   * Trees only take where nothing is built: the brush may sweep over roads and lots, which stay bare.
   */
  foliagePlan(p: V2, rIn: number, kind: FoliageKind | 'clear', d = 1): { cost: number } | { error: string } {
    const r = Math.max(FOLIAGE.minR, Math.min(FOLIAGE.maxR, rIn));
    if (!(Math.abs(p.x) < MAP_HALF - r && Math.abs(p.y) < MAP_HALF - r)) return { error: 'That is off the map.' };
    if (foliageStamps().length >= FOLIAGE.maxStamps) return { error: 'The region has been planted as much as it can be.' };
    const wet = wetShare(p.x, p.y, r);
    if (kind !== 'clear' && wet > 0.6) return { error: 'Trees grow on land: fill the water in first.' };
    return { cost: Math.round(Math.PI * r * r * (1 - wet) * (kind === 'clear' ? FOLIAGE.clearCost : FOLIAGE.plantCost * strengthOf(d))) };
  }

  /**
   * Is there anywhere in a disc for a plant to grow: open ground, not water, a lot or a road (from a dozen or so spots)?
   * What is planted stays off all of those anyway (render/trees.ts); this spares a stamp that would plant nothing.
   */
  plantRoom(p: V2, r: number): boolean {
    const near: Building[] = [];
    for (const b of this.buildings.values()) if (Math.hypot(b.ox + b.vx * b.d / 2 - p.x, b.oy + b.vy * b.d / 2 - p.y) < r + Math.hypot(b.w, b.d)) near.push(b);
    const spots: V2[] = [p];
    for (const [k, ring] of [[6, 0.5], [8, 0.9]]) for (let a = 0; a < k; a++) spots.push({ x: p.x + Math.cos((a / k) * Math.PI * 2) * r * ring, y: p.y + Math.sin((a / k) * Math.PI * 2) * r * ring });
    return spots.some((q) => waterDepth(q.x, q.y) < -3 && !near.some((b) => pointInQuad(q, lotCorners(b))) && !this.net.nearestSeg(q, 4, (s) => !s.tunnel));
  }

  /** Plant (or clear) a disc (check `foliagePlan` first). Returns the stamp, for undoing. */
  plantFoliage(p: V2, r: number, kind: FoliageKind | 'clear', dIn = 1, by?: string): FoliageStamp {
    const d = kind === 'clear' ? 1 : strengthOf(dIn);
    const s: FoliageStamp = { x: Math.round(p.x), y: Math.round(p.y), r: Math.round(Math.max(FOLIAGE.minR, Math.min(FOLIAGE.maxR, r))), kind, ...(d < 1 ? { d } : {}), ...(by ? { by } : {}) };
    addFoliage(s);
    return s;
  }

  /** Fill in or dig out a disc (check `terraformPlan` first). Returns the stamp, for undoing. */
  terraform(p: V2, r: number, fill: boolean): Stamp {
    const s: Stamp = { x: Math.round(p.x), y: Math.round(p.y), r: Math.round(Math.max(TERRAIN.minR, Math.min(TERRAIN.maxR, r))), fill };
    addStamp(s);
    return s;
  }

  /**
   * A district was painted or a policy changed. Calmed roads change the lane graph's speeds, so the
   * simulation has to rebuild it (the road network counts as edited); the rest it picks up from the world.
   */
  districtsChanged(roads: boolean): void {
    if (roads) this.net.version++;
  }

  /** Paint a district (null: clear) under a brush. Returns how many 50 m cells changed. */
  paintDistrict(p: V2, r: number, id: number | null, may?: (cell: number) => boolean): number {
    const n = this.districts.paint(p, r, id, may);
    if (n) this.districtsChanged(this.districts.list.some((x) => x.policies.includes('calming')));
    return n;
  }

  /** Turn a district's policy on or off. Returns whether it is on now. */
  togglePolicy(id: number, policy: PolicyId): boolean {
    const on = this.districts.toggle(id, policy);
    this.districtsChanged(policy === 'calming');
    return on;
  }

  saveState() {
    return { seed: this.seed, nextRoute: this.nextRoute, plots: this.plots?.save() ?? null, terrain: [...terrainStamps()] as Stamp[] | undefined, hills: [...hillStamps()] as HillStamp[] | undefined, foliage: [...foliageStamps()] as FoliageStamp[] | undefined, goals: this.goals.save() as ReturnType<Goals['save']> | undefined, downtown: this.downtownDesign as number | undefined, manhattan: (this.manhattanDesign || undefined) as number | undefined, districts: this.districts.save() as ReturnType<Districts['save']> | undefined, unlocks: 1 as number | undefined, scenario: this.scenario ?? undefined,
      // (only a map that names its own ways off the map keeps them: the rest are worked out from the water again)
      outside: (customOutsideLinks() ?? undefined) as OutsideLink[] | undefined };
  }

  loadState(o: ReturnType<World['saveState']>): void {
    this.seed = o.seed;
    this.nextRoute = o.nextRoute;
    if (o.plots) (this.plots ??= new Plots()).load(o.plots);
    setTerrain(o.terrain ?? []);
    setHills(o.hills ?? []);
    setFoliage(o.foliage ?? []);
    setOutsideLinks(o.outside ?? null);
    this.districts.load(o.districts);
    this.goals.load(o.goals);
    // A save from before tools were locked by tier: every town already founded keeps every tool.
    if (this.plots && !o.unlocks) for (const who of new Set(this.plots.owner.values())) this.goals.grandfather(who);
    this.downtownDesign = o.downtown ?? (o.plots ? 1 : 0);
    this.manhattanDesign = o.manhattan ?? 0;
    this.scenario = o.scenario ?? null;
  }

  // ------------------------------------------------------------ transit

  addRoute(stops: V2[], buses: number, tram = false, metro = false, rail = false, shuttle = false): BusRoute {
    const k = this.nextRoute++;
    // (a railway is a metro line above ground: see trams.ts)
    const r: BusRoute = { id: k, name: rail ? `Railway ${k}` : metro ? `Subway ${k}` : tram ? `Tram ${k}` : `Route ${k}`, color: ROUTE_COLORS[(k - 1) % ROUTE_COLORS.length], stops, buses, ...(rail ? { metro: true, rail } : metro ? { metro } : tram ? { tram } : {}) };
    if (shuttle && mayShuttle(r)) r.shuttle = true;
    this.routes.push(r);
    return r;
  }

  removeRoute(id: number): void {
    this.routes = this.routes.filter((r) => r.id !== id);
  }

  /**
   * Add a stop at p to a route (where it lengthens the loop least), or take
   * away the stop nearest p. Returns why not, or null.
   */
  editStop(r: BusRoute, p: V2, add: boolean): string | null {
    if (add) {
      const site = r.metro ? stationSite(this.net, p) : null;
      if (r.metro && !site) return 'Stations go beside the road, not on it: there is no room here.';
      const hit = site ? { pt: site } : this.net.nearestSeg(p, 12, (s) => s.type !== 'highway' && s.type !== 'ramp');
      if (!hit) return `${r.tram ? 'Tram' : 'Bus'} stops go on streets, avenues and stroads`;
      if (r.stops.length >= 24) return 'A route can have 24 stops at most.';
      if (r.stops.some((s) => dist(s, hit.pt) < (r.metro ? 150 : 20))) return r.metro ? 'There is already a station of this line here.' : 'There is already a stop of this route here.';
      // (a Line has no leg from its last station back to its first: a new station goes between two, or beyond either end)
      const n = r.stops.length, legs = r.shuttle ? n - 1 : n;
      let best = 0, bd = Infinity;
      for (let k = 0; k < legs; k++) { const a = r.stops[k], b = r.stops[(k + 1) % n], d = dist(a, hit.pt) + dist(hit.pt, b) - dist(a, b); if (d < bd) { bd = d; best = k; } }
      if (r.shuttle && dist(hit.pt, r.stops[0]) < bd) { r.stops = [hit.pt, ...r.stops]; return null; }
      if (r.shuttle && dist(r.stops[n - 1], hit.pt) < bd) { r.stops = [...r.stops, hit.pt]; return null; }
      r.stops = [...r.stops.slice(0, best + 1), hit.pt, ...r.stops.slice(best + 1)];
      return null;
    }
    const k = r.stops.reduce((b, s, i) => (dist(s, p) < dist(r.stops[b], p) ? i : b), 0);
    if (dist(r.stops[k], p) > 25) return `Click one of ${r.name}'s stops to remove it`;
    if (r.stops.length <= 2) return 'A route needs two stops. Discontinue it instead.';
    r.stops = r.stops.filter((_, i) => i !== k);
    return null;
  }

  /** Set a subway line to Line (two end stations, trains back and forth) or back to Loop. Returns why not, or null. */
  setShuttle(r: BusRoute, on: boolean): string | null {
    if (!mayShuttle(r)) return 'A railway runs as a loop.';
    if (!!r.shuttle === on) return `${r.name} is a ${on ? 'Line' : 'Loop'} already.`;
    if (on) r.shuttle = true; else delete r.shuttle;
    return null;
  }

  /** The route with a stop near p. */
  routeAt(p: V2): BusRoute | null {
    for (const r of this.routes) for (const s of r.stops) if (dist(s, p) < 14) return r;
    return null;
  }

  // ------------------------------------------------------------ junctions

  /** The junction (a node joining three or more roads) under point p. */
  junctionAt(p: V2): RNode | null {
    let best: RNode | null = null, bd = Infinity;
    for (const n of this.net.nodes.values()) {
      const d = dist(n, p);
      if (d >= bd || d > 16) continue;
      if (this.net.segsAt(n.id).length < 3) continue;
      best = n; bd = d;
    }
    return best;
  }

  /**
   * Click a road with the One-way tool: two-way, then one-way the way it was drawn, then turned round,
   * then two-way again. The whole road from junction to junction changes together. Returns what
   * happened (and how to put it back), or an error.
   */
  cycleOneWay(segId: number, keep?: (s: RSeg) => boolean): { text: string; undo: () => string | null } | { error: string } {
    const net = this.net, s = net.segs.get(segId);
    if (!s) return { error: 'Click a road.' };
    if (ROAD_TYPES[s.type].oneWay) return { error: 'Highways, ramps and roundabouts are one-way already.' };
    const stretch = net.stretch(segId, keep), next = !s.oneWay ? 1 : s.oneWay === 1 ? -1 : undefined;
    if (next) {
      const first = stretch[0], last = stretch[stretch.length - 1];
      const ends = [first.flip ? first.seg.b : first.seg.a, last.flip ? last.seg.a : last.seg.b];
      if (ends.some((n) => net.segsAt(n).length < 2)) return { error: 'A one-way road needs a way in and a way out: this one is a dead end.' };
    }
    const was = stretch.map(({ seg }) => [seg, seg.oneWay] as const);
    for (const { seg, flip } of stretch) {
      if (next) seg.oneWay = flip ? (-next as 1 | -1) : next; else delete seg.oneWay;
    }
    net.version++;
    const text = next === 1 ? 'One-way now: traffic follows the arrows. Click it again to turn it round.' : next === -1 ? 'Turned round. Click it again to make it two-way.' : 'Two-way again.';
    return {
      text,
      undo: () => {
        if (was.some(([seg]) => net.segs.get(seg.id) !== seg)) return 'That road has been changed since.';
        for (const [seg, o] of was) { if (o) seg.oneWay = o; else delete seg.oneWay; }
        net.version++;
        return null;
      },
    };
  }

  /** (set while addRoad builds the parts of a road that run off the roads already there) */
  private alongChecked = false;

  /** How much of a road drawn along c (0 to 1) lies on smaller roads, which it would upgrade to its kind. */
  mergeShare(c: Cubic, type: RoadTypeId, level: number): number {
    return surface(type) && level >= 0 ? convertShare(this.net, c, level, type, reachOf(type)) : 0;
  }

  /** Metres of road the last addRoad merged into the kind drawn (a street drawn over turned into an avenue, say). */
  lastMerged = 0;

  /**
   * How much of a road drawn along c is paid for (0 to 1): what is new, and what upgrades a smaller road to this
   * kind. Running along a road of the same kind, or a bigger one, changes nothing and costs nothing.
   */
  newRoadShare(c: Cubic, type: RoadTypeId, level: number): number {
    if (!surface(type) || level < 0) return 1;
    const reach = reachOf(type), parts = offRoads(this.net, c, level, reach);
    return parts ? parts.reduce((m, [a, b]) => m + (b - a), 0) + convertShare(this.net, c, level, type, reach) : 1;
  }

  /** Radius of the ring a roundabout here would have: a two-lane one is wider, and its island bigger. */
  roundaboutRadius(nodeId: number, lanes: 1 | 2 = 1): number {
    const segs = this.net.segsAt(nodeId);
    return Math.max(0, ...segs.map((s) => this.net.halfWidth(s))) + (lanes === 2 ? 30 : 14);
  }

  /** Buildings a roundabout here would run over, or that stand where its island would be. */
  roundaboutVictims(nodeId: number, lanes: 1 | 2 = 1): Building[] {
    const node = this.net.nodes.get(nodeId);
    if (!node) return [];
    const R = this.roundaboutRadius(nodeId, lanes), hw = roadWidth(ROAD_TYPES.ring, lanes) / 2;
    const ring = Array.from({ length: 49 }, (_, k) => ({ x: node.x + Math.cos((k / 48) * Math.PI * 2) * R, y: node.y + Math.sin((k / 48) * Math.PI * 2) * R }));
    const out: Building[] = [];
    for (const b of this.buildings.values()) {
      if (Math.hypot(b.ox - node.x, b.oy - node.y) > R + 150) continue;
      const corners = lotCorners(b);
      if (corners.some((c) => dist(c, node) < R) || roadOverLot(corners, ring, hw)) out.push(b);
    }
    return out;
  }

  /**
   * What a roundabout here would cut: where each road crosses the ring, and the nodes left inside it (whose roads
   * go). An error message if it can't be built. Nothing is changed: makeRoundabout builds it, and the shared world
   * looks first at whose roads these are (online/shared.ts). `ramps` as for makeRoundabout.
   */
  roundaboutPlan(nodeId: number, lanes: 1 | 2 = 1, ramps = false): { R: number; cuts: { seg: RSeg; t: number }[]; inside: Set<number> } | string {
    const net = this.net, node = net.nodes.get(nodeId);
    if (!node) return 'No junction there';
    const segs = net.segsAt(nodeId);
    if (segs.length < 3) return 'A roundabout needs three or more roads meeting';
    if (segs.some((s) => s.type === 'highway' || (s.type === 'ramp' && !ramps) || s.type === 'ring')) return 'Highways and ramps need interchanges, not roundabouts';
    const kept = handPlacedInWay(this.roundaboutVictims(nodeId, lanes));
    if (kept) return kept;
    const R = this.roundaboutRadius(nodeId, lanes);
    // Where each road crosses the ring.
    const cuts: { seg: RSeg; t: number }[] = [];
    // Nodes that end up inside the ring: the centre, and any bend or split along a road short of it
    // (a road is often in pieces near a junction: where an earlier roundabout was, or a driveway).
    const inside = new Set([nodeId]);
    const short = `Roads are too short here for a${lanes === 2 ? ' large' : ''} roundabout: each needs ${Math.ceil(R + 10)} m to the next junction`;
    for (const first of segs) {
      // Follow the road out, through points where only it carries on, to the piece that crosses the ring.
      let s = first, from = nodeId;
      for (let guard = 0; ; guard++) {
        const atA = s.a === from, far = net.nodes.get(atA ? s.b : s.a)!;
        const on = net.segsAt(far.id).filter((o) => o.id !== s.id);
        const carries = on.length === 1 && on[0].type !== 'highway' && (on[0].type !== 'ramp' || ramps) && on[0].type !== 'ring' && !inside.has(on[0].a === far.id ? on[0].b : on[0].a);
        if (dist(far, node) < R + (carries ? 2 : 10)) {
          // (say which road is too short, and by how much: the junction may look roomy from above)
          const name = ROAD_TYPES[s.type].name.toLowerCase(), d = Math.round(dist(far, node));
          if (!carries) return `${short}, but the ${name} ${on.length ? `meets another road ${d} m out` : `ends ${d} m out`}`;
          if (guard > 20) return short;
          inside.add(far.id);
          s = on[0];
          from = far.id;
          continue;
        }
        const c = net.cubic(s);
        let lo = atA ? 0 : 1, hi = atA ? 1 : 0;
        for (let k = 0; k < 30; k++) {
          const mid = (lo + hi) / 2;
          if (dist(bez(c, mid), node) < R) lo = mid; else hi = mid;
        }
        cuts.push({ seg: s, t: (lo + hi) / 2 });
        break;
      }
    }
    return { R, cuts, inside };
  }

  /**
   * Replace a junction with a one-way ring: every road is cut back to the ring,
   * and ring arcs join them counter-clockwise (traffic keeps right). Entering
   * traffic yields to the ring. Two lanes make a bigger ring: the inner lane goes
   * round, and drivers move out to the outer one to leave. Anything in the way is
   * bought out (see roundaboutVictims). Returns an error message, or null on success.
   * `ramps`: a diamond's junction on the road, where two ramps meet it, may have one too (a roundabout interchange).
   */
  makeRoundabout(nodeId: number, lanes: 1 | 2 = 1, ramps = false): string | null {
    const plan = this.roundaboutPlan(nodeId, lanes, ramps);
    if (typeof plan === 'string') return plan;
    const net = this.net, node = net.nodes.get(nodeId)!, { R, cuts, inside } = plan;
    for (const b of this.roundaboutVictims(nodeId, lanes)) this.removeBuilding(b.id);
    const ringNodes = cuts.map(({ seg, t }) => net.splitSeg(seg.id, t));
    for (const n of ringNodes) inside.delete(n.id); // (a cut right at a split point keeps that node, on the ring)
    for (const n of inside) for (const s of net.segsAt(n)) net.removeSeg(s.id);
    const ang = (n: RNode) => Math.atan2(n.y - node.y, n.x - node.x);
    const ring = ringNodes.map((n) => ({ n, a: ang(n) })).sort((p, q) => p.a - q.a);
    const at = (a: number): V2 => ({ x: node.x + Math.cos(a) * R, y: node.y + Math.sin(a) * R });
    for (let i = 0; i < ring.length; i++) {
      const next = ring[(i + 1) % ring.length];
      const a0 = ring[i].a;
      let a1 = next.a;
      if (a1 <= a0) a1 += Math.PI * 2;
      const pieces = Math.ceil((a1 - a0) / (Math.PI / 2 + 0.1));
      for (let k = 0; k < pieces; k++) {
        const t0 = a0 + ((a1 - a0) * k) / pieces, t1 = a0 + ((a1 - a0) * (k + 1)) / pieces;
        const h = (4 / 3) * Math.tan((t1 - t0) / 4) * R;
        const p0 = k === 0 ? { x: ring[i].n.x, y: ring[i].n.y } : at(t0);
        const p3 = k === pieces - 1 ? { x: next.n.x, y: next.n.y } : at(t1);
        const c: Cubic = {
          p0, p1: { x: p0.x - Math.sin(t0) * h, y: p0.y + Math.cos(t0) * h },
          p2: { x: p3.x + Math.sin(t1) * h, y: p3.y - Math.cos(t1) * h }, p3,
        };
        net.addRoad(c, 'ring', node.level, lanes);
      }
    }
    return null;
  }

  // ------------------------------------------------------------ interchanges

  fitInterchange(kind: InterchangeKind, p: V2, flip: boolean, scale = 1, rampLanes = 1): Fit {
    const fit = fitInterchange(this.net, kind, p, flip, scale, rampLanes);
    return 'plan' in fit ? { ...fit, plan: withRampLanes(fit.plan, rampLanes) } : fit;
  }

  planInterchange(kind: InterchangeKind, p: V2, flip: boolean, scale = 1, rampLanes = 1): Plan | string {
    const plan = planInterchange(this.net, kind, p, flip, scale, rampLanes);
    return typeof plan === 'string' ? plan : withRampLanes(plan, rampLanes);
  }

  /**
   * The stretch of a segment that one click of the bulldozer at t takes, as [t0, t1]: all of a short one,
   * about BULLDOZE_MAX metres of a long one, centred where it was clicked (and on to the end where that would
   * leave only a stub), so a long road can be shortened a bit at a time instead of vanishing at once.
   */
  bulldozeSpan(seg: RSeg, t: number): [number, number] {
    const c = this.net.cubic(seg), table = arcTable(c), L = table[table.length - 1];
    if (L <= BULLDOZE_MAX * 1.25) return [0, 1];
    const at = (() => { // (metres along it at t)
      const k = Math.min(table.length - 2, Math.floor(t * (table.length - 1))), f = t * (table.length - 1) - k;
      return table[k] + (table[k + 1] - table[k]) * f;
    })();
    let d0 = Math.max(0, at - BULLDOZE_MAX / 2), d1 = Math.min(L, d0 + BULLDOZE_MAX);
    d0 = Math.max(0, d1 - BULLDOZE_MAX);
    if (d0 < BULLDOZE_STUB) d0 = 0;
    if (L - d1 < BULLDOZE_STUB) d1 = L;
    return [d0 > 0 ? tAtLength(table, d0) : 0, d1 < L ? tAtLength(table, d1) : 1];
  }

  /** Cut out the stretch bulldozeSpan picks (splitting the road around it) and return it, ready to remove. */
  bulldozePiece(seg: RSeg, t: number): RSeg {
    const [t0, t1] = this.bulldozeSpan(seg, t);
    let id = seg.id;
    if (t1 < 1) id = this.net.splitAt(id, t1)?.[0] ?? id;
    if (t0 > 0) id = this.net.splitAt(id, t0 / t1)?.[1] ?? id;
    return this.net.segs.get(id)!;
  }

  /**
   * One more lane (d = 1) or one fewer (-1) on the road at segId: a ramp all along, from where it leaves to
   * where it joins (it is in many pieces), any other road just the piece clicked. Returns what it costs and
   * how to do it and undo it, or why not.
   */
  laneChange(segId: number, d: 1 | -1): { error: string } | { segs: RSeg[]; lanes: number; cost: number; apply: () => void; undo: () => string | null } {
    const s = this.net.segs.get(segId);
    if (!s) return { error: 'Click a road.' };
    if (s.type === 'ring') return { error: 'A roundabout keeps the lanes it was built with: build a large one for two lanes.' };
    const t = ROAD_TYPES[s.type], lanes = s.lanes + d;
    if (lanes > t.maxLanes || lanes < t.minLanes) {
      const have = `${s.lanes} lane${s.lanes > 1 ? 's' : ''}${t.oneWay ? '' : ' each way'}`;
      const wider = s.type === 'street' ? ': draw an avenue or a stroad over it for more' : s.type === 'avenue' ? ': draw a stroad over it for more' : '';
      return { error: d > 0 ? `${t.name} already has ${have}, the most it can take${wider}` : `${t.name} already has ${have}, the fewest it can have` };
    }
    if (s.link) return { error: 'A link between decks keeps its one lane.' };
    // (a stacked road is one road: every deck of it is widened together, and gets links between decks with
    // more than two lanes each way, or loses them below that: see stackLinks)
    // (a stacked road: every deck, all along the road between junctions, so the decks always match)
    const stack = s.type !== 'ramp' && (!!s.deck || this.stackOf(s).length > 0);
    const segs = s.type === 'ramp' ? this.net.stretch(segId).map((x) => x.seg) : stack ? [...new Map(this.deckStretch(s).flatMap((p) => [p, ...this.stackOf(p)]).flatMap((p) => this.deckStretch(p)).map((p) => [p.id, p])).values()] : [s];
    const stacked = stack;
    const before = segs.map((x) => ({ lanes: x.lanes, lv: this.net.nodes.get(x.a)!.level, c: this.net.cubic(x) }));
    const cost = d > 0 ? segs.reduce((m, x) => m + cubicLength(this.net.cubic(x)) * (t.oneWay ? 1 : 2) * t.cost * Math.max(1, lanes - x.lanes), 0) : 0;
    // The pieces the decks are in after the change (linking splits them).
    let pieces: RSeg[] = segs;
    const relink = () => {
      const was = new Set(this.net.segs.keys());
      unlinkStale(this.net);
      linkStacks(this.net, pieces.map((x) => x.id));
      pieces = [...pieces.filter((x) => this.net.segs.get(x.id) === x), ...[...this.net.segs.values()].filter((x) => !was.has(x.id) && !x.link)];
    };
    return {
      segs, lanes, cost,
      apply: () => { for (const x of segs) this.net.setLanes(x.id, lanes); if (stacked) relink(); },
      undo: () => {
        if (pieces.some((x) => this.net.segs.get(x.id) !== x)) return 'That road has been changed since.';
        for (const x of pieces) {
          const lv = this.net.nodes.get(x.a)!.level, m = this.net.pointAt(x, 0.5);
          const was = before.find((b) => b.lv === lv && closest(b.c, m).d < 1);
          if (was) this.net.setLanes(x.id, was.lanes);
        }
        if (stacked) relink();
        return null;
      },
    };
  }

  /** Buildings a new road along c would run over (both carriageways for a highway). */
  roadVictims(c: Cubic, type: RoadTypeId, tunnel = false, single = false): Building[] {
    const ribbons: { pts: V2[]; hw: number }[] = [];
    const wide = type === 'highway' && !single, net = this.net, reach = wide ? highwaySpacing(ROAD_TYPES.highway.lanes) * 1.5 : 6;
    // A tunnel only clears land for its portal cutting: where it starts on a road in daylight (it ends out of sight).
    const up = tunnel && !net.nearestNode(c.p0, wide ? reach : 1, undefined, (n) => net.tunnelNode(n)) && !!(net.nearestNode(c.p0, reach, undefined, (n) => !net.tunnelNode(n)) ?? net.nearestSeg(c.p0, wide ? reach : 1, (s) => !s.tunnel));
    const keep = (pts: V2[]) => {
      if (!tunnel) return pts;
      if (!up) return [];
      return pts.slice(0, Math.ceil(Math.min(pts.length / 2, (TUNNEL_RAMP * 0.8) / Math.max(0.5, cubicLength(c) / pts.length))));
    };
    if (wide) {
      const gap = highwaySpacing(ROAD_TYPES.highway.lanes) / 2, hw = roadWidth(ROAD_TYPES.highway, ROAD_TYPES.highway.lanes) / 2;
      ribbons.push({ pts: keep(curveSamples(offsetCubic(c, gap))), hw }, { pts: keep(curveSamples(offsetCubic(c, -gap))), hw });
    } else ribbons.push({ pts: keep(curveSamples(c)), hw: roadWidth(ROAD_TYPES[type], ROAD_TYPES[type].lanes) / 2 });
    // A road in daylight from a tunnel's open end brings it up there: its cutting needs the land too.
    if (!tunnel) for (const p of [c.p0, c.p3]) for (const s of net.segsIn(p.x - reach, p.y - reach, p.x + reach, p.y + reach)) {
      if (!s.tunnel) continue;
      const open = (id: number) => { const n = net.nodes.get(id)!; return Math.hypot(n.x - p.x, n.y - p.y) <= reach && net.segsAt(id).length === 1; };
      if (open(s.a) || open(s.b)) ribbons.push({ pts: portalSamples(net.cubic(s), open(s.a), open(s.b)), hw: net.halfWidth(s) });
    }
    const minX = Math.min(c.p0.x, c.p1.x, c.p2.x, c.p3.x) - 200, maxX = Math.max(c.p0.x, c.p1.x, c.p2.x, c.p3.x) + 200;
    const minY = Math.min(c.p0.y, c.p1.y, c.p2.y, c.p3.y) - 200, maxY = Math.max(c.p0.y, c.p1.y, c.p2.y, c.p3.y) + 200;
    const out: Building[] = [];
    for (const b of this.buildings.values()) {
      if (b.ox < minX || b.ox > maxX || b.oy < minY || b.oy > maxY) continue;
      const corners = lotCorners(b);
      if (ribbons.some((r) => roadOverLot(corners, r.pts, r.hw))) out.push(b);
    }
    return out;
  }

  /** What condemning these buildings costs the city (federal money pays most of it in the Master Builder career). */
  buyoutCost(victims: Building[]): number {
    const share = this.career ? CAREER.buyoutShare : 1;
    return victims.reduce((m, b) => m + RATES.buyout[b.kind], 0) * share;
  }

  /** The city's share of construction (federal aid covers most highway work in a career). */
  constructionShare(type: RoadTypeId): number {
    return this.career && (type === 'highway' || type === 'ramp') ? CAREER.highwayShare : 1;
  }

  /** Buildings an interchange would run over. */
  interchangeVictims(plan: Plan): Building[] {
    const out: Building[] = [];
    for (const b of this.buildings.values()) {
      if (Math.hypot(b.ox - plan.site.X.x, b.oy - plan.site.X.y) > 800) continue;
      const corners = lotCorners(b);
      if (plan.ramps.some((r) => r.pieces.some((pc) => roadOverLot(corners, curveSamples(pc.c), roadWidth(ROAD_TYPES[r.type], r.lanes) / 2)))) out.push(b);
    }
    return out;
  }

  /** Total price of an interchange: construction plus buying out everything in the way. */
  interchangePrice(plan: Plan): { build: number; buyouts: number; victims: Building[] } {
    const victims = this.interchangeVictims(plan);
    return { build: plan.cost * this.constructionShare('ramp'), buyouts: this.buyoutCost(victims), victims };
  }

  /**
   * Build an interchange; buildings in the way are taken by eminent domain. Returns how many were demolished, or why
   * nothing was built: every ramp has to meet its roads, and if one doesn't the roads are as they were.
   */
  buildInterchange(plan: Plan, replace = true): number | string {
    const victims = this.interchangeVictims(plan);
    const err = this.layRamps(plan, replace);
    if (err) return err;
    for (const b of victims) this.removeBuilding(b.id);
    return victims.length;
  }

  /** Why this interchange couldn't be built as planned, found by building it and taking it back. Null if it can. */
  interchangeProblem(plan: Plan, replace = true): string | null {
    const watch = this.rampWatch(plan), err = this.layRamps(plan, replace);
    if (!err) undoNet(this.net, watch.done(), true);
    return err;
  }

  /** Watches the roads an interchange can change: round its ramps, as far as a speed-change lane or a highway's stub reaches. */
  private rampWatch(plan: Plan): NetWatch {
    const pts = [plan.site.X, ...plan.ramps.flatMap((r) => r.pieces.flatMap((pc) => [pc.c.p0, pc.c.p3]))], M = 1000;
    return new NetWatch(this.net, [Math.min(...pts.map((p) => p.x)) - M, Math.min(...pts.map((p) => p.y)) - M, Math.max(...pts.map((p) => p.x)) + M, Math.max(...pts.map((p) => p.y)) + M]);
  }

  private layRamps(plan: Plan, replace: boolean): string | null {
    const watch = this.rampWatch(plan);
    // Replace any ramps already at this crossing.
    const X = plan.site.X;
    for (const s of [...this.net.segs.values()]) {
      if (!replace || s.type !== 'ramp') continue;
      const mid = this.net.pointAt(s, 0.5);
      if (Math.hypot(mid.x - X.x, mid.y - X.y) < 330) this.net.removeSeg(s.id);
    }
    const before = new Set(this.net.segs.keys());
    if (buildInterchange(this.net, plan).loose) { undoNet(this.net, watch.done(), true); return RAMP_LEFT_LOOSE; }
    // Each ramp end on a highway becomes a speed-change lane and a gore (see net/auxLanes).
    attachRamps(this.net, [...this.net.segs.values()].filter((s) => s.type === 'ramp' && !before.has(s.id)).map((s) => s.id));
    return null;
  }

  // ------------------------------------------------------------ buildings

  /** Plan a building near point p, facing the nearest road that allows access. */
  /** `why`: what is wrong with the site itself, beyond something being in the way. `size`: placed smaller or bigger than the standard one (sizes.ts). */
  /** `fill`: a cargo port on a road along the shore, standing on ground it fills in (portFill): place() fills it. */
  planAt(kind: BuildingKind, p: V2, seed = this.seed, snap = false, size?: SizeId): { b: Building; ok: boolean; why?: string; fill?: { stamps: Stamp[]; cost: number } } | null {
    const plan = this.planPlain(kind, p, seed, snap, size);
    if (kind !== 'seaport' || !plan || plan.ok) return plan;
    // A port on a road right along the shore: its yard would be in the water, so it fills it in, as real ones are
    // built out over the water. (Not where the water doesn't reach the sea, nor onto a hill or another lot.)
    const fill = portFill(plan.b);
    if (!fill.stamps.length) return plan;
    if (terrainStamps().length + fill.stamps.length > TERRAIN.maxStamps) return { ...plan, why: 'The region has been dug and filled as much as it can be: no more of the water can be filled in for a port.' };
    const why = asIfFilled(fill.stamps, () => siteError(plan.b) ?? (blocked(this.net, plan.b, this.buildings.values()) ? '' : null));
    if (why === null) return { b: plan.b, ok: true, fill };
    // (filled in, only a road, another lot or a hill is in the way: not the water's doing, so not "too close to the
    // water"; online, the port then slides along the street to where it fits, see planNear in online/shared.ts)
    if (why === '') return { b: plan.b, ok: false };
    // (water the ships can't reach: no road further in would help either. Otherwise the water is too narrow for a
    // yard over it with the quay still on water: a road further in, or a smaller port, as siteError says.)
    return why === SHIPS_CANT_REACH ? { ...plan, why } : plan;
  }

  private planPlain(kind: BuildingKind, p: V2, seed = this.seed, snap = false, size?: SizeId): { b: Building; ok: boolean; why?: string } | null {
    const variant = size === 'medium' ? undefined : size, info = { ...KINDS[kind], ...lotOf(kind, size) };
    const hit = this.net.nearestSeg(p, Math.max(info.d, 40), (s) => hasAccess(s));
    if (kind === 'hydro' && this.zoningRules === 'open') {
      // ('open' rules: a dam on a road along the bank if one fits there; if not, the nearest bank within 200 m,
      // turned to back onto the water, with no road needed)
      let viaRoad: Building | null = null;
      if (hit) {
        const c = this.net.cubic(hit.seg), r = right(tangent(c, hit.t));
        viaRoad = planBuilding(this.net, kind, hit.seg, hit.t, r.x * (p.x - hit.pt.x) + r.y * (p.y - hit.pt.y) >= 0 ? 1 : -1, seed, undefined, variant);
        if (!siteError(viaRoad, 'open') && !blocked(this.net, viaRoad, this.buildings.values())) return { b: viaRoad, ok: true };
      }
      const snap = damSiteNear(this.net, this.buildings.values(), p, seed, undefined, variant);
      if (snap) return { b: snap, ok: true };
      return { b: viaRoad ?? planBuildingFacing(kind, { x: p.x, y: p.y - info.d / 2 }, { x: 0, y: 1 }, null, seed, undefined, variant), ok: false, why: 'A hydro dam has to back onto a river or lake: there is no clear bank within 200 m of here.' };
    }
    if (!hit) {
      // ('open' rules: a wind farm, a solar farm or a park may stand away from any road, centred where it is put)
      if (this.zoningRules !== 'open' || !ROADLESS.includes(kind)) return null;
      const b = planBuildingFacing(kind, { x: p.x, y: p.y - info.d / 2 }, { x: 0, y: 1 }, null, seed, undefined, variant);
      return { b, ok: !blocked(this.net, b, this.buildings.values()) };
    }
    const c = this.net.cubic(hit.seg);
    const r = right(tangent(c, hit.t));
    const side: 1 | -1 = r.x * (p.x - hit.pt.x) + r.y * (p.y - hit.pt.y) >= 0 ? 1 : -1;
    const judge = (b: Building) => { const why = siteError(b) ?? undefined; return { b, ok: !why && !blocked(this.net, b, this.buildings.values()), why }; };
    // Past the end of a dead-end road, or over its turning circle: the lots at the end, facing back down it.
    for (const b of this.endCapLots(kind, hit.seg, p, seed, variant)) { const j = judge(b); if (j.ok) return j; }
    const free = this.wedgeIfNeeded(judge, kind, hit.seg, hit.t, side, seed, variant);
    // Snap flush against a neighbour along the same side of the road, when it is close (and the snapped lot fits).
    const shift = snap ? this.snapShift(free.b, hit.seg.id, side) : 0;
    if (!snap || !shift) return free;
    const t = hit.t + (shift * (side === 1 ? -1 : 1)) / Math.max(1, cubicLength(c));
    if (t <= 0.001 || t >= 0.999) return free;
    const snapped = this.wedgeIfNeeded(judge, kind, hit.seg, t, side, seed, variant);
    return snapped.ok || !free.ok ? snapped : free;
  }

  /**
   * The building at t on this side of seg, on its usual rectangular lot, or where that runs into another road
   * beside it (two roads meeting at a sharp angle) on a wedge lot narrowing to clear it, as growth builds them
   * (see wedgeFit in infill.ts and wedge.ts).
   */
  private wedgeIfNeeded(judge: (b: Building) => { b: Building; ok: boolean; why?: string }, kind: BuildingKind, seg: RSeg, t: number, side: 1 | -1, seed: number, variant?: SizeId): { b: Building; ok: boolean; why?: string } {
    const plain = judge(planBuilding(this.net, kind, seg, t, side, seed, undefined, variant));
    if (plain.ok || plain.why) return plain;
    const b = plain.b, R = Math.hypot(b.w, b.d) + 150, cx = b.ox + b.vx * b.d / 2, cy = b.oy + b.vy * b.d / 2;
    const near = [...this.buildings.values()].filter((o) => Math.abs(o.ox - cx) < R && Math.abs(o.oy - cy) < R);
    const wedge = wedgeFit(this.net, kind, seg, t, side, near, b.w, b.d);
    if (!wedge) return plain;
    const wedged = judge(planBuilding(this.net, kind, seg, t, side, seed, undefined, variant, wedge));
    // (a wedge so tight clipToWedge cut every wall away is no building: refused, as the plain lot was)
    return wedged.ok && wedged.b.blocks.some(isMass) ? wedged : plain;
  }

  /**
   * The lots at the closed end of a dead-end road for a small building placed by hand near it (p past the
   * road's last stretch or over its turning circle): straight on, facing back down the road, and on a
   * street's turning circle the angled pie lots a subdivision lays there too. Nearest to p first; empty
   * when p isn't at a dead end. The road end is the lot's frontage, as for a subdivision's pie lots.
   */
  private endCapLots(kind: BuildingKind, seg: RSeg, p: V2, seed: number, variant?: SizeId): Building[] {
    const info = lotOf(kind, variant);
    if (info.w > 24) return [];
    const out: Building[] = [];
    for (const end of [0, 1] as const) {
      const nodeId = end === 0 ? seg.a : seg.b;
      if (this.net.segsAt(nodeId).length !== 1) continue;
      const node = this.net.nodes.get(nodeId)!, tg = tangent(this.net.cubic(seg), end);
      const d = end === 1 ? tg : { x: -tg.x, y: -tg.y }; // (pointing out of the dead end)
      const dx = p.x - node.x, dy = p.y - node.y, along = dx * d.x + dy * d.y;
      if (Math.hypot(dx, dy) > BULB_R + info.d + 10 || (along < -4 && Math.hypot(dx, dy) > BULB_R + 4)) continue;
      const bulb = seg.type === 'street' || seg.type === 'avenue', reach = bulb ? BULB_R + 3 : this.net.halfWidth(seg) + 2;
      const angles = bulb && info.w <= 18 ? [0, -55, 55, -110, 110] : [0];
      for (const deg of angles) {
        const a = (deg * Math.PI) / 180;
        const o = { x: d.x * Math.cos(a) - d.y * Math.sin(a), y: d.x * Math.sin(a) + d.y * Math.cos(a) };
        const front = { x: node.x + o.x * reach, y: node.y + o.y * reach };
        out.push(planBuildingFacing(kind, front, o, { seg: seg.id, t: end, side: 1, x: node.x, y: node.y }, seed, kind === 'house' ? 14 : undefined, variant));
      }
    }
    const far = (b: Building) => { const q = centreOf(b); return Math.hypot(q.x - p.x, q.y - p.y); };
    return out.sort((a, b) => far(a) - far(b));
  }

  /**
   * How far (metres, along the lot's width) to slide a lot so its edge sits flush against the nearest
   * neighbour on the same side of the same road, if one is within SNAP metres (either a gap or an overlap).
   */
  private snapShift(b: Building, seg: number, side: 1 | -1): number {
    let best = 0;
    for (const o of this.buildings.values()) {
      if (o.access?.seg !== seg || o.access.side !== side) continue;
      if (Math.hypot(o.ox - b.ox, o.oy - b.oy) > (o.w + b.w) / 2 + SNAP + 5) continue;
      const us = lotCorners(o).map((q) => (q.x - b.ox) * b.ux + (q.y - b.oy) * b.uy);
      const u0 = Math.min(...us), u1 = Math.max(...us);
      const s = u0 > 0 ? u0 - b.w / 2 : u1 < 0 ? u1 + b.w / 2 : NaN; // to its right, or to its left
      if (Number.isFinite(s) && Math.abs(s) < SNAP && Math.abs(s) > 0.05 && (!best || Math.abs(s) < Math.abs(best))) best = s;
    }
    return best;
  }

  /** Returns the ground filled in for it (a port's, see planAt), for unfill to take back on an undo. */
  place(b: Building, fill?: { stamps: readonly Stamp[] }): Stamp[] {
    const filled = (fill?.stamps ?? []).map((s) => ({ ...s }));
    for (const s of filled) addStamp(s); // (a port's ground, filled in first)
    // Tarmac across to the neighbours, where a car park is on one side or the other, so cars can get to it.
    if (isParking(b.kind) || [...this.buildings.values()].some((o) => isParking(o.kind))) {
      for (const o of this.buildings.values()) {
        if (!isParking(b.kind) && !isParking(o.kind)) continue;
        if (Math.hypot(o.ox - b.ox, o.oy - b.oy) > Math.max(o.w, o.d) + Math.max(b.w, b.d) + PARKING_REACH) continue;
        const pad = padBetween(b, o);
        if (pad) b.paved.push(pad);
      }
    }
    this.buildings.set(b.id, b);
    this.seed++;
    return filled;
  }

  /** Take back ground place() filled in (an undo): the water as it was, unless it has been dug or filled since. */
  unfill(filled: readonly Stamp[]): void {
    if (filled.length) setTerrain(terrainStamps().filter((s) => !filled.includes(s)));
  }

  /** Line both sides of an access road with houses. Returns how many were placed. */
  subdivide(seg: RSeg, sides: readonly (1 | -1)[] = [1, -1]): number {
    if (!hasAccess(seg)) return 0;
    const idx = indexNet(this.net.snapshot());
    const sh = segShape(idx, seg);
    const total = sampleShape(sh, 1).length;
    const len = total; // ~1 m samples
    let placed = 0;
    // Wall-to-wall lots: where one won't fit (the inside of a bend), slide along a little and try again.
    for (const side of sides) {
      for (let s = 13; s < len - 13;) {
        const t = sh.t0 + (sh.t1 - sh.t0) * (s / len);
        const b = planBuilding(this.net, 'house', seg, t, side, this.seed++);
        if (!blocked(this.net, b, this.buildings.values())) {
          this.buildings.set(b.id, b);
          placed++;
          s += 19.5;
        } else s += 3;
      }
    }
    // Cul-de-sac bulbs: pie lots fanned around the turning circle.
    if (seg.type === 'street' && sides.length === 2) {
      for (const end of [0, 1] as const) {
        const nodeId = end === 0 ? seg.a : seg.b;
        if (this.net.segsAt(nodeId).length !== 1) continue;
        const node = this.net.nodes.get(nodeId)!;
        const c = this.net.cubic(seg);
        const tg = tangent(c, end);
        const d = end === 1 ? tg : { x: -tg.x, y: -tg.y }; // pointing into the dead end
        for (const deg of [-110, -55, 0, 55, 110]) {
          const a = (deg * Math.PI) / 180;
          const out = { x: d.x * Math.cos(a) - d.y * Math.sin(a), y: d.x * Math.sin(a) + d.y * Math.cos(a) };
          const front = { x: node.x + out.x * (BULB_R + 3), y: node.y + out.y * (BULB_R + 3) };
          const access = { seg: seg.id, t: end, side: 1 as const, x: node.x, y: node.y };
          const b = planBuildingFacing('house', front, out, access, this.seed++, 12);
          if (!blocked(this.net, b, this.buildings.values())) { this.buildings.set(b.id, b); placed++; }
        }
      }
    }
    return placed;
  }

  buildingAt(p: V2): Building | null {
    for (const b of this.buildings.values()) {
      const c = lotCorners(b);
      if (pointInQuad(p, c)) return b;
    }
    return null;
  }

  removeBuilding(id: number): void {
    const b = this.buildings.get(id);
    if (b) this.economy.demolished(b);
    this.buildings.delete(id);
  }

  /** Houses and drivers: rough population figures for the HUD. */
  census(): { houses: number; jobs: number } {
    let houses = 0, jobs = 0;
    for (const b of this.buildings.values()) { houses += b.households; jobs += b.jobs; }
    return { houses, jobs };
  }
}

function pointInQuad(p: V2, q: V2[]): boolean {
  let inside = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    if ((q[i].y > p.y) !== (q[j].y > p.y) && p.x < ((q[j].x - q[i].x) * (p.y - q[i].y)) / (q[j].y - q[i].y) + q[i].x) inside = !inside;
  }
  return inside;
}


/** Roads that can be made one-way, all their lanes the same way (the rest are one-way already: highways' carriageways, ramps, rings). */
export const canOneWay = (t: RoadTypeId) => !ROAD_TYPES[t].oneWay;

/**
 * Road types that never meet at grade where they cross: highways cross nothing
 * at grade, and ramps only join other roads at their ends.
 */
export function gradeSeparated(a: RoadTypeId, b: RoadTypeId): boolean {
  if (a === 'ring' || b === 'ring') return false;
  return a === 'highway' || b === 'highway' || (a === 'ramp') !== (b === 'ramp');
}
