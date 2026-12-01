import { bez, closest, cubicLength, tangent, type Cubic, type V2 } from '../net/geometry';
import { BRIDGES, type BridgeChoice, type BridgeStyle } from '../net/bridges';
import { hasAccess, ROAD_TYPES, stackError, type RoadTypeId } from '../net/roadTypes';
import { joinsRoads } from '../net/tieEnds';
import { MIN_SEG } from '../net/network';
import { stackBlocked } from '../world/stackLinks';
import { blocked, type BuildingKind, centreOf, handPlacedInWay, isTerminal, isUtility, KINDS } from '../world/buildings';
import { bridgeCost, fmt, roadCost, tunnelCost } from '../world/economy';
import { INTERCHANGES, type InterchangeKind, type Plan } from '../world/interchange';
import { planConnection } from '../world/autoInterchange';
import { MAX_LEVEL } from '../config';
import { INFLUENCE, PLOT_CLASSES, SHARED_ROAD_LOCKED } from '../world/plots';
import { perRealHour } from '../world/treasury';
import { loopBackCost, MODES, shapeNote, modeOf, openLine, stationSite, transitRoad, vehiclePerDay, vehiclePrice, vehicleWord } from '../world/trams';
import { setTerrain, terrainStamps } from '../world/water';
import { commandKey } from '../world/unlocks';
import { hillStamps, setHills } from '../world/hills';
import { isFoliageKind, removeFoliage, type FoliageKind } from '../world/foliage';
import { Districts, POLICIES, type PolicyId } from '../world/districts';
import type { World } from '../world/world';
import { modelName, sizeCost, SIZES, sizesOf, type SizeId } from '../world/sizes';
import { applyShared, isWholeRoad, wholeOf } from './shared';
import { clearTunnels } from './tunnelClear';
import { watchUpgrade } from './roadUndo';
import { surface } from '../world/overlaps';
import type { JunctionStyle, RampChoice } from './junctions';
import { isCommercial, setZone, zoneable, zoneNote, zoneOf, ZONES, zoneStretch, type ZoneId } from '../world/zoning';

/**
 * Online play: every edit a player makes travels to the server as one of these
 * commands. The server checks it against the land rules and the player's
 * treasury, applies it to the one shared world, and sends everyone the result.
 */
/** A line's name and colour, the same in every cell it goes through (lineSpan.ts). */
export interface LineLabel { name: string; color: string }
/**
 * A line across cell borders (online/lineSpan.ts). From a browser: `relink`, the line this edit replaces (its span key, or for a
 * line in one cell `<cell>#<number>`), with `was`, its stops as they were and `wasShuttle`, so the front knows the cells it is
 * in; no stops at all discontinues it. From the front to one cell (windowEdit.ts routeEdit, which makes these and only these):
 * `runs`, the pieces of the line in this cell, each with the points on a border (`edges`: which coordinate is the border's);
 * `span`, what ties them to the rest; `drop`, the pieces of the old line here, to go; `label`, the line's name and colour.
 */
export interface RouteAcross {
  relink?: string; was?: V2[]; wasShuttle?: boolean; label?: LineLabel;
  runs?: { stops: V2[]; edges: ('x' | 'y' | null)[]; part: number }[];
  span?: { key: string; parts: number; shuttle?: boolean; stops: V2[] };
  drop?: { key?: string; id?: number };
}

export type Command =
  | { t: 'claim'; plot: number }
  | { t: 'unclaim'; plot: number }
  | { t: 'road'; c: Cubic; type: RoadTypeId; level: number; bridge: BridgeChoice; /** one-way: a highway's single carriageway, any other road all its lanes one way */ single?: boolean; /** a stacked road: 2 or 3 decks (see World.addStacked) */ decks?: number; /** carrying on a road widened or narrowed from its kind's usual: the lanes it has */ lanes?: number;
    /** The shared world: the rest of a long stroke, end to end after `c`, built with it as one edit (one undo step: shared.ts) */ then?: Cubic[];
    /** The shared world, a highway: ramps where it crosses roads and highways, or bridge only (online/junctions.ts) */ ramps?: RampChoice }
  | { t: 'bulldoze'; p: V2;
    /** The bulldozer underground: only tunnels, whatever stands above them (online/tunnelClear.ts) */ under?: boolean;
    /** With `under`: the parts of tunnels inside this outline on the map, not all of the one at `p` */ area?: V2[];
    /** A box dragged over roads: the road at `p` with these ends (and decks) goes, all of it, not a stretch of whatever is nearest (shared.ts isWholeRoad) */
    whole?: { a: V2; b: V2; la?: number; lb?: number } }
  | { t: 'zone'; p: V2; zone: ZoneId | null }
  | { t: 'place'; kind: BuildingKind; p: V2; seed?: number; size?: SizeId }
  | { t: 'subdivide'; p: V2 }
  | { t: 'lanes'; p: V2; d: 1 | -1 }
  | { t: 'oneway'; p: V2 }
  /** Move the road at p (or, with `node`, the junction or end there) by d, with what joins it and stands along it (world/moveRoad.ts). */
  | { t: 'move'; p: V2; d: V2; node?: boolean }
  | { t: 'roundabout'; p: V2; lanes?: 1 | 2 }
  | { t: 'interchange'; kind: InterchangeKind; p: V2; flip: boolean; scale: number; lanes?: 1 | 2 }
  /** Ramps worked out between the roads at these points (an experiment: world/autoInterchange.ts). */
  | { t: 'connect'; picks: V2[]; loops: boolean; scale: number; lanes?: 1 | 2 }
  /** Open a line through these stops (`shuttle`: a subway Line, from the first station to the last and back, not a loop). */
  | { t: 'route'; stops: V2[]; tram?: boolean; metro?: boolean; rail?: boolean; shuttle?: boolean } & RouteAcross
  /** One more or one fewer vehicle on a line, discontinue it, or set a subway line to Loop or to Line (`shuttle`). */
  | { t: 'bus'; route: number; act: 'add' | 'remove' | 'delete' | 'loop' | 'shuttle' }
  /** Add a stop to a route at p, or remove the stop there. */
  | { t: 'stop'; route: number; p: V2; add: boolean }
  | { t: 'restyle'; seg: number; style: BridgeStyle }
  | { t: 'deal'; id: number; act: 'accept' | 'decline' }
  | { t: 'terrain'; p: V2; r: number; fill: boolean }
  | { t: 'hill'; p: V2; r: number; raise: boolean; k?: number }
  /** Plant foliage over a disc, or clear it. */
  | { t: 'foliage'; p: V2; r: number; kind: FoliageKind | 'clear'; k?: number }
  | { t: 'district'; act: 'new' }
  | { t: 'district'; act: 'paint'; id: number | null; p: V2; r: number }
  | { t: 'district'; act: 'policy'; id: number; policy: PolicyId }
  | { t: 'district'; act: 'delete'; id: number }
  /** Pass on the residents' current request. */
  | { t: 'skip' }
  /** The shared world: a blueprint of roads, zoning and parks, built all at once over what stands there (blueprint.ts). */
  | { t: 'blueprint'; items: Command[] }
  /** The shared world: ramps at the highway junction nearest p, of this style, or none (online/junctions.ts). */
  | { t: 'junction'; p: V2; style: JunctionStyle; lanes?: 1 | 2 }
  /** The shared world: give the building you made at p a name of your own ('' for its usual name again). */
  | { t: 'rename'; p: V2; name: string }
  /**
   * The shared world: a run of terrain-brush dabs, one stroke (or part of one) sent together (shared.ts SCULPT).
   * `h` is the height Flatten levels to, taken where the stroke began; `k` how hard the brush works (world/brush.ts).
   */
  | { t: 'sculpt'; mode: SculptMode; r: number; pts: V2[]; h?: number; k?: number }
  /** The shared world: a run of planting (or clearing) dabs, sent as a terrain stroke is; `k` is how thickly. */
  | { t: 'plants'; kind: FoliageKind | 'clear'; r: number; pts: V2[]; k?: number };

/** The shared world's terrain brushes: hills raised, lowered, flattened and smoothed, and land filled or dug into water. */
export type SculptMode = 'raise' | 'lower' | 'flatten' | 'smooth' | 'fill' | 'dig';

/**
 * What came of a command. `undo` takes it back and returns the money (or says
 * why it no longer can); it is called for the same player, a little later.
 */
export type Result = { ok: true; text: string; undo?: () => string | null; terrain?: true; hills?: true; foliage?: true; /** buildings changed in a way their ids don't show: players need them again */ resend?: number[]; /** a line opened across a border: its name and colour, for its pieces in the other cells */ line?: LineLabel } | { ok: false; text: string };
const no = (text: string): Result => ({ ok: false, text });
const yes = (text: string, undo?: () => string | null): Result => ({ ok: true, text, undo });

/** Kinds a player may place by hand, and the zone each counts as (which decides how far from downtown it may go). */
const PLACE_ZONE: Partial<Record<BuildingKind, ZoneId | null>> = {
  power: null, waterworks: null, landfill: null, sewage: null, wind: null, solar: null, hydro: null, recycling: null, incinerator: null, nuclear: null, watertreatment: null, sewageplant: null, wastepark: null, primary: null, college: null,
  police: null, fire: null, hospital: null, cemetery: null, park: null, sportsfield: null, stadium: null, cinema: null, amusement: null, parking: null, parkinglarge: null, garage: null,
  house: 'res-low', rowhouse: 'res-med', walkup: 'res-med', apartments: 'res-high', tower: 'office', school: null,
  megamart: 'com-med', strip: 'com-med', shops: 'com-low', storefront: 'com-low', burger: 'com-low', gas: 'com-low',
  office: 'office', smalloffice: 'office', warehouse: 'industrial', factory: 'industrial', datacenter: 'industrial', mine: 'industrial', forestry: 'industrial',
  seaport: null, railyard: null, airport: null,
};
/** A kind only ever placed by hand (services, utilities, leisure, parking...), never grown on zoned land. */
export const handPlacedOnly = (kind: BuildingKind) => PLACE_ZONE[kind] === null;
/** What placing a building by hand costs: utilities their price, a business the incentive that brings it in ahead of demand (either with its size: `scale` from sizes.ts). */
export const placeCost = (kind: BuildingKind, scale = 1) => Math.round((isUtility(kind) || isTerminal(kind) ? KINDS[kind].cost : Math.max(50_000, KINDS[kind].cost * 5)) * sizeCost({ scale }));
export const ROUNDABOUT_COST = 150_000;
/** What + Lane / − Lane says it did. */
export const laneNote = (type: RoadTypeId, lanes: number, adding: boolean, cost = '') =>
  type === 'ramp' ? `Ramp ${adding ? 'widened' : 'narrowed'} to ${lanes} lane${lanes > 1 ? 's' : ''}, all along${cost}.`
    : adding ? `One more lane${cost}! ${lanes} lane${lanes > 1 ? 's' : ''} ${ROAD_TYPES[type].oneWay ? 'one way' : 'each way'} now. Traffic is fixed (for now).` : `Lane removed: ${lanes} lane${lanes > 1 ? 's' : ''} ${ROAD_TYPES[type].oneWay ? 'one way' : 'each way'}.`;
/** The shortest road that can be built, in metres: the shortest piece drawing leaves between two nodes (net/network MIN_SEG). */
export const MIN_ROAD = MIN_SEG;
/** A large (two-lane) roundabout costs more, before buying out what is in its way. */
export const roundaboutCost = (lanes: 1 | 2) => (lanes === 2 ? 2.5 * ROUNDABOUT_COST : ROUNDABOUT_COST);
const MAX_ROUTES = 8;
const MAX_DISTRICTS = 6;

const finite = (p: V2 | undefined): p is V2 => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
/** Is `k` one of the table's own keys? (Commands come from the wire: "constructor" is in every object's prototype.) */
const known = <T extends object>(table: T, k: unknown): k is keyof T => typeof k === 'string' && Object.hasOwn(table, k);

/**
 * Apply a command for the player the world's plots are currently speaking for
 * (`world.plots.as(player)`). Does not commit: the caller does, once.
 */
export function applyCommand(w: World, cmd: Command): Result {
  const plots = w.plots;
  if (!plots) return no('This world has no plots.');
  if (plots.sharedWorld) return applyShared(w, cmd, plots.me); // (the shared world has rules of its own: shared.ts)
  const net = w.net;
  /** Why this can't be paid for, or null. */
  const short = (amount: number) => (amount > plots.cash ? `That costs $${fmt(amount)}; you have $${fmt(Math.max(0, plots.cash))} in the treasury.` : null);
  const price = (amount: number) => (amount ? ` ($${fmt(amount)})` : '');
  if ('p' in cmd && !finite(cmd.p)) return no('Nowhere to do that.');
  const locked = w.lockedFor(plots.me, commandKey(cmd));
  if (locked) return no(locked);
  switch (cmd.t) {
    case 'claim': {
      const cost = plots.claimCost(cmd.plot), err = plots.claim(cmd.plot);
      if (err) return no(err);
      const cls = PLOT_CLASSES[plots.classOf(cmd.plot)];
      return yes(`${cls.name} plot claimed${cost ? ` for ${cost} influence` : ' (your first is free)'}. ${cls.blurb}`);
    }
    case 'unclaim': {
      const refund = plots.giveUpRefund(cmd.plot), err = plots.giveUp(cmd.plot);
      if (err) return no(err);
      plots.clearUnheldZones(net); // (nobody's land is not zoned)
      const k = cmd.plot;
      return yes(`Plot given up${refund ? `: ${refund} influence back` : ''}. What stands on it stays, but it is nobody's now.`, () => plots.takeBack(k, refund));
    }
    case 'road': {
      const t = known(ROAD_TYPES, cmd.type) ? ROAD_TYPES[cmd.type] : undefined;
      if (!t || t.hidden) return no('No such road.');
      const lanes = cmd.lanes ?? t.lanes;
      if (!Number.isInteger(lanes) || lanes < t.minLanes || lanes > t.maxLanes) return no('No such road.');
      if (cmd.then !== undefined) return no('Send a long road as a road for each piece.'); // (a stroke of pieces is the shared world's: shared.ts)
      if (cmd.bridge !== 'auto' && !known(BRIDGES, cmd.bridge)) return no('No such bridge.');
      if (![cmd.c?.p0, cmd.c?.p1, cmd.c?.p2, cmd.c?.p3].every(finite)) return no('That road could not be built there.');
      const len = cubicLength(cmd.c);
      // (shorter only to close a gap between two roads)
      if (!((len >= MIN_ROAD || joinsRoads(net, cmd.c)) && len < 3000)) return no(len < MIN_ROAD ? `Too short: a road has to be at least ${MIN_ROAD} m long` : 'Too long: build it in pieces of under 3 km');
      const level = Math.max(-1, Math.min(MAX_LEVEL, cmd.level | 0));
      const hill = w.hillError(cmd.c, level);
      if (hill) return no(hill);
      const decks = cmd.decks ?? 1;
      if (!Number.isInteger(decks) || decks < 1) return no('No such road.');
      const stacked = stackError(level, decks, cmd.type);
      if (stacked) return no(stacked);
      const mid = bez(cmd.c, 0.5);
      const land = plots.roadPlan(cmd.c, !!net.nearestSeg(cmd.c.p0, 2) || !!net.nearestSeg(cmd.c.p3, 2), cmd.type === 'highway' || cmd.type === 'ramp');
      if ('error' in land) return no(land.error);
      const err = land.influence ? null : plots.downtownFee(mid, true);
      if (err) return no(err);
      const single = cmd.type === 'highway' && !!cmd.single;
      // (each deck of a stacked road is paid for as a road of its own at its height, less what is already there)
      const shares = Array.from({ length: decks }, (_, k) => w.newRoadShare(cmd.c, cmd.type, level + k)), share = Math.max(...shares);
      const half = (single ? 0.5 : 1) * shares.reduce((m, x) => m + x, 0);
      if (share <= 0) return no(`There's already ${t.name === 'Avenue' ? 'an avenue' : `a ${t.name.toLowerCase()}`} there.`);
      const victims = w.roadVictims(cmd.c, cmd.type, level < 0, single);
      // (adding decks never knocks anything down)
      const inWay = decks > 1 ? stackBlocked(victims.length) : null;
      if (inWay) return no(inWay);
      if (victims.some((b) => !plots.owns(centreOf(b)))) return no('That road would knock down a building on land you do not hold.');
      const kept = handPlacedInWay(victims);
      if (kept) return no(kept);
      const cost = (level < 0 ? roadCost(cmd.c, cmd.type, 0, lanes, single) * share + tunnelCost(cmd.c, cmd.type, lanes) * half : shares.reduce((m, x, k) => m + roadCost(cmd.c, cmd.type, level + k, lanes, single) * x, 0) + bridgeCost(cmd.c, cmd.type, lanes, cmd.bridge) * half) + w.buyoutCost(victims);
      const money = short(cost);
      if (money) return no(money);
      for (const b of victims) w.removeBuilding(b.id);
      // The roads near the new one as they were, to tell its own pieces from the halves of roads it splits.
      const xs = [cmd.c.p0.x, cmd.c.p1.x, cmd.c.p2.x, cmd.c.p3.x], ys = [cmd.c.p0.y, cmd.c.p1.y, cmd.c.p2.y, cmd.c.p3.y], M = 80;
      const was = new Map<number, { k: Cubic; lv: number }>();
      for (const sg of net.segs.values()) {
        const k = net.cubic(sg), kx = [k.p0.x, k.p1.x, k.p2.x, k.p3.x], ky = [k.p0.y, k.p1.y, k.p2.y, k.p3.y];
        if (Math.max(...kx) >= Math.min(...xs) - M && Math.min(...kx) <= Math.max(...xs) + M && Math.max(...ky) >= Math.min(...ys) - M && Math.min(...ky) <= Math.max(...ys) + M) was.set(sg.id, { k, lv: net.levelAt(sg, 0.5, false) });
      }
      const upgrade = level >= 0 && decks === 1 && surface(cmd.type) ? watchUpgrade(w, cmd.c, cmd.type, level) : null;
      const made = w.addStacked(cmd.c, cmd.type, level, decks, cmd.bridge, single || (cmd.type !== 'highway' && !!cmd.single), lanes); // (any other road: one-way)
      const unUpgrade = upgrade?.() ?? null;
      if (!made.length && !w.lastMerged) { for (const b of victims) w.buildings.set(b.id, b); return no('That road could not be built there.'); }
      // What undo takes away again: the new road only. `made` also holds the halves of any road the new one
      // split where it joined or crossed it, and those were there before (undo used to take them too: a highway
      // could be lost by drawing a road onto it and undoing).
      // (by what was there: not by distance from the line drawn, since a highway's carriageways bend well away from it
      // to meet another highway's end, and undo used to leave one of them behind)
      const split = [...was.keys()].filter((id) => !net.segs.has(id));
      const ids = made.filter((id) => {
        const sg = net.segs.get(id);
        if (!sg || was.has(id) || (sg.type !== cmd.type && !sg.link)) return false; // (a stacked road's links between decks are its own)
        const m = net.pointAt(sg, 0.5), lv = net.levelAt(sg, 0.5, false);
        // (a deck stacked over a road that was split is not one of its halves)
        return !split.some((old) => closest(was.get(old)!.k, m).d < 2 && Math.abs(was.get(old)!.lv - lv) < 0.5);
      });
      for (const id of ids) net.segs.get(id)!.owner = plots.me; // (theirs to remove again, wherever it runs)
      const fee = plots.influence;
      if (land.influence) plots.influence -= land.influence; else plots.downtownFee(mid);
      const paid = fee - plots.influence;
      plots.cash -= cost;
      const over = level < 0 ? 0 : bridgeCost(cmd.c, cmd.type, lanes, cmd.bridge) * half;
      return yes(`${t.name}${level < 0 ? ' tunnel' : ''}${decks > 1 ? `, ${decks} decks,` : ''} built: ${Math.round(len)} m${price(cost)}${over >= 1000 ? ` (a bridge over water: $${fmt(over)} of it)` : ''}${victims.length ? `. ${victims.length} building${victims.length > 1 ? 's' : ''} bought out.` : '.'}${land.influence ? ` ${land.influence} influence spent crossing land you do not hold. That stretch is on nobody's land (no upkeep), but it is not a shared road: whoever claims the land may remove it.` : ''}${w.connectHint(cmd.c, cmd.type, plots.me)}`, () => {
        // (a road it upgraded goes back to what it was, as well as its new pieces going: see roadUndo.ts)
        if (unUpgrade) { const err = unUpgrade(); if (err) return err; } else {
          if (ids.some((id) => !net.segs.has(id))) return 'That road has been changed since. Bulldoze it instead.';
          const mine = new Set(ids);
          for (const b of w.buildings.values()) if (b.access && mine.has(b.access.seg)) return 'Buildings have gone up along that road. Bulldoze it instead.';
          for (const id of ids) net.removeSeg(id);
        }
        for (const b of victims) if (!blocked(net, b, w.buildings.values())) w.buildings.set(b.id, b);
        plots.cash += cost; plots.influence += paid;
        return null;
      });
    }
    case 'bulldoze': {
      if (cmd.under) {
        const r = clearTunnels(w, cmd.p, cmd.area, (s) => s.owner === plots.me);
        return 'refused' in r ? no(r.refused) : yes(r.text, r.undo);
      }
      // (a box names the road it lit by its ends, and takes all of it: see shared.ts isWholeRoad)
      const whole = cmd.whole === undefined ? null : wholeOf(cmd);
      if (cmd.whole !== undefined && !whole) return no('Nothing to bulldoze there.');
      const b = whole ? null : w.buildingAt(cmd.p);
      const hit = b ? null : net.nearestSeg(cmd.p, 4, (s) => !s.tunnel && (!whole || isWholeRoad(net, s, whole)));
      const span: [number, number] | null = hit ? (whole ? [0, 1] : w.bulldozeSpan(hit.seg, hit.t)) : null;
      const at = b ? centreOf(b) : hit && span ? net.pointAt(hit.seg, (span[0] + span[1]) / 2) : null;
      if (!at) return no('Nothing to bulldoze there.');
      // (what may be placed by hand never costs more to clear than to build: a park you put down is not bought back at a developer's price)
      const cost = !b ? 0 : known(PLACE_ZONE, b.kind) ? Math.min(w.buyoutCost([b]), placeCost(b.kind, b.scale)) : w.buyoutCost([b]);
      // A highway or ramp you built is yours to remove wherever it runs (it may cross land you do not hold).
      const mine = !!hit && hit.seg.owner === plots.me && (hit.seg.type === 'highway' || hit.seg.type === 'ramp');
      const err = mine ? null : (hit && plots.shared(at) ? SHARED_ROAD_LOCKED : null) ?? plots.landError(at) ?? short(cost) ?? plots.downtownFee(at);
      if (err) return no(err);
      if (!b) {
        const piece = whole ? hit!.seg : w.bulldozePiece(hit!.seg, hit!.t), len = cubicLength(net.cubic(piece));
        net.removeSeg(piece.id);
        return yes(span![0] > 0 || span![1] < 1 ? `${Math.round(len)} m of road removed. Click again for more.` : 'Road removed.');
      }
      w.removeBuilding(b.id);
      plots.cash -= cost;
      return yes(`${KINDS[b.kind].name} bought out for $${fmt(cost)} and bulldozed. The neighbours noticed.`, () => {
        if (blocked(net, b, w.buildings.values())) return 'Something else stands there now.';
        w.buildings.set(b.id, b);
        plots.cash += cost;
        return null;
      });
    }
    case 'zone': {
      const hit = net.nearestSeg(cmd.p, 30, zoneable);
      if (!hit) return no('Zones go along streets, avenues and stroads.');
      const seg = hit.seg, tg = tangent(net.cubic(seg), hit.t);
      const d = (cmd.p.x - hit.pt.x) * tg.y - (cmd.p.y - hit.pt.y) * tg.x; // + to the right of travel
      const side: 1 | -1 | 0 = Math.abs(d) < net.halfWidth(seg) ? 0 : d > 0 ? 1 : -1;
      const sides = side === 0 ? ([1, -1] as const) : ([side] as const);
      if (sides.every((s) => (zoneOf(seg, s) ?? null) === cmd.zone)) return yes('');
      if (cmd.zone && !known(ZONES, cmd.zone)) return no('No such zone.');
      const off = net.halfWidth(seg) + 15, fee = plots.influence;
      const checks = sides.map((s) => ({ x: hit.pt.x + tg.y * s * off, y: hit.pt.y - tg.x * s * off }));
      for (const q of checks) {
        const err = plots.landError(q) ?? (cmd.zone ? plots.zoneError(q, cmd.zone, seg.type, w.zoningRules) : null) ?? plots.downtownFee(q, true);
        if (err) return no(err);
      }
      for (const q of checks) plots.downtownFee(q);
      const paid = fee - plots.influence, was = { r: zoneOf(seg, 1) ?? null, l: zoneOf(seg, -1) ?? null };
      const part = zoneStretch(net, seg, hit.t); // (a long road is zoned a stretch at a time)
      setZone(part, side, cmd.zone);
      return yes(cmd.zone ? zoneNote(cmd.zone, seg.type, w.zoningRules) : 'Zoning cleared.', () => {
        if (net.segs.get(part.id) !== part) return 'That road has been changed since.';
        setZone(part, 1, was.r); setZone(part, -1, was.l);
        plots.influence += paid;
        return null;
      });
    }
    case 'place': {
      const zone = known(PLACE_ZONE, cmd.kind) ? PLACE_ZONE[cmd.kind] : undefined;
      if (zone === undefined) return no('Developers build that on zoned land; it cannot be placed by hand.');
      const size = cmd.size === undefined ? 'medium' : known(SIZES, cmd.size) && sizesOf(cmd.kind).includes(cmd.size) ? cmd.size : null;
      if (!size) return no(`${KINDS[cmd.kind].name} does not come in that size.`);
      const plan = w.planAt(cmd.kind, cmd.p, Number.isFinite(cmd.seed) ? Math.abs(cmd.seed! | 0) : undefined, true, size); // (the look the player was shown, snapped as they were shown)
      if (!plan) return no('Must face a street, avenue or stroad');
      if (!plan.ok) return no(plan.why ?? 'Blocked by a road or another lot');
      const centre = centreOf(plan.b), road = net.segs.get(plan.b.access?.seg ?? -1)?.type ?? 'street', cost = placeCost(cmd.kind, plan.b.scale) + (plan.fill?.cost ?? 0); // (and a port's ground filled in, on a road along the shore)
      // ('classic' rules: suburban streets take small shops only; big stores, fast food and gas need an avenue or stroad)
      const small = w.zoningRules !== 'classic' || !isCommercial(zone) || road !== 'street' || plots.classOf(plots.at(centre)) !== 'suburb' || cmd.kind === 'storefront' || cmd.kind === 'shops'
        ? null : 'In the suburbs, only small shops go on streets. Big stores, fast food and gas need avenues and stroads.';
      const err = plots.landError(centre) ?? (zone ? plots.zoneError(centre, zone, road, w.zoningRules) : null) ?? small ?? short(cost) ?? plots.downtownFee(centre);
      if (err) return no(err);
      plan.b.handPlaced = true;
      const filled = w.place(plan.b, plan.fill);
      plots.cash -= cost;
      const b = plan.b;
      return yes(`${b.sign?.text ?? KINDS[cmd.kind].name}${size === 'medium' ? '' : ` (${modelName(cmd.kind, size).toLowerCase()})`} built${price(cost)}.`, () => {
        if (!w.buildings.has(b.id)) return 'It is already gone.';
        w.buildings.delete(b.id);
        w.unfill(filled); // (and the water back where a port filled it in)
        plots.cash += cost;
        return null;
      });
    }
    case 'subdivide': {
      const hit = net.nearestSeg(cmd.p, 6, (s) => hasAccess(s));
      if (!hit) return no('Click a street, avenue or stroad to line it with houses');
      const seg = hit.seg, tg = tangent(net.cubic(seg), hit.t), off = net.halfWidth(seg) + 15;
      // A street along the edge of your land: houses on your side only (the other side is someone else's).
      const errs = ([1, -1] as const).map((s) => plots.landError({ x: hit.pt.x + tg.y * s * off, y: hit.pt.y - tg.x * s * off }));
      const sides = ([1, -1] as const).filter((_, k) => !errs[k]);
      const err = (sides.length ? null : errs[0] ?? errs[1]) ?? plots.downtownFee(hit.pt);
      if (err) return no(err);
      const before = new Set(w.buildings.keys()), was = { r: zoneOf(seg, 1) ?? null, l: zoneOf(seg, -1) ?? null };
      const n = w.subdivide(seg, sides);
      if (!n) return no('No room for houses here');
      for (const s of sides) setZone(seg, s, 'res-low');
      const built = [...w.buildings.keys()].filter((id) => !before.has(id));
      return yes(`${n} houses built. Every one comes with a two-car driveway.`, () => {
        for (const id of built) w.buildings.delete(id);
        if (net.segs.get(seg.id) === seg) { setZone(seg, 1, was.r); setZone(seg, -1, was.l); }
        return null;
      });
    }
    case 'lanes': {
      const hit = net.nearestSeg(cmd.p, 6);
      if (!hit) return no('Click a road.');
      const seg = hit.seg, at = net.pointAt(seg, 0.5), adding = cmd.d > 0;
      const ch = w.laneChange(seg.id, adding ? 1 : -1);
      if ('error' in ch) return no(ch.error);
      const err = (plots.shared(at) ? null : plots.landError(at)) ?? short(ch.cost); // anyone may widen a shared road
      if (err) return no(err);
      ch.apply();
      plots.cash -= ch.cost;
      return yes(laneNote(seg.type, ch.lanes, adding, price(ch.cost)), () => {
        const e = ch.undo();
        if (!e) plots.cash += ch.cost;
        return e;
      });
    }
    case 'oneway': {
      const hit = net.nearestSeg(cmd.p, 6);
      if (!hit) return no('Click a road.');
      const at = net.pointAt(hit.seg, 0.5);
      const err = plots.shared(at) ? null : plots.landError(at);
      if (err) return no(err);
      const r = w.cycleOneWay(hit.seg.id);
      if ('error' in r) return no(r.error);
      return yes(r.text, r.undo);
    }
    case 'roundabout': {
      const j = w.junctionAt(cmd.p);
      if (!j) return no('Click a junction where three or more roads meet');
      const lanes = cmd.lanes === 2 ? 2 : 1, victims = w.roundaboutVictims(j.id, lanes), cost = roundaboutCost(lanes) + w.buyoutCost(victims);
      const err = (plots.owns(j, w.roundaboutRadius(j.id, lanes) + 6) ? null : plots.landError(j))
        ?? (victims.some((b) => !plots.owns(centreOf(b))) ? 'That roundabout would knock down a building on land you do not hold.' : null)
        ?? short(cost) ?? plots.downtownFee(j, true) ?? w.makeRoundabout(j.id, lanes);
      if (err) return no(err);
      plots.downtownFee(j);
      plots.cash -= cost;
      return yes(`${lanes === 2 ? 'Large roundabout' : 'Roundabout'} built${price(cost)}${victims.length ? `, ${victims.length} building${victims.length > 1 ? 's' : ''} bought out` : ''}. Yield to traffic already on the ring.`);
    }
    case 'interchange': case 'connect': {
      const scale = Math.max(0.7, Math.min(1.6, Number(cmd.scale) || 1));
      let plan: Plan, name: string;
      if (cmd.t === 'connect') {
        if (!Array.isArray(cmd.picks) || cmd.picks.length > 8 || !cmd.picks.every((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y))) return no('Pick the roads to connect.');
        const c = planConnection(w.net, cmd.picks, !!cmd.loops, scale, cmd.lanes === 2 ? 2 : 1);
        if (typeof c === 'string') return no(c);
        plan = c.plan; name = `${plan.ramps.length} ramps`;
      } else {
        if (!known(INTERCHANGES, cmd.kind)) return no('No such interchange.');
        const fit = w.fitInterchange(cmd.kind, cmd.p, !!cmd.flip, scale, cmd.lanes === 2 ? 2 : 1);
        if (!('plan' in fit)) return no(fit.error);
        plan = fit.plan; name = INTERCHANGES[cmd.kind].name;
      }
      const X = plan.site.X;
      // Ramps may run off your land: over land nobody holds, or another player's plot, for influence (as a highway may).
      if (!plots.owned.size) return no('You have no land yet. Claim a plot first (Land).');
      const influence = plots.offLandInfluence(plan.ramps.flatMap((r) => r.pieces.map((pc) => pc.c)));
      if (influence > plots.influence) return no(`Ramps on land you do not hold take influence: ${influence} for these (${INFLUENCE.connector} per 100 m, ${INFLUENCE.through} over another player's plot); you have ${Math.floor(plots.influence)}.`);
      const cost = w.interchangePrice(plan);
      if (cost.victims.some((b) => !plots.owns(centreOf(b)))) return no('That would knock down a building on land you do not hold.');
      const err = handPlacedInWay(cost.victims) ?? short(cost.build + cost.buyouts) ?? plots.downtownFee(X);
      if (err) return no(err);
      const before = new Set(net.segs.keys());
      // (a template replaces the ramps already at its crossing, but only on your own land: elsewhere they may be somebody else's)
      const gone = w.buildInterchange(plan, cmd.t === 'interchange' && plots.owns(X, 60));
      if (typeof gone === 'string') return no(gone);
      for (const sg of net.segs.values()) if (!before.has(sg.id) && sg.type === 'ramp') sg.owner = plots.me; // (yours to remove again)
      plots.cash -= cost.build + cost.buyouts;
      plots.influence -= influence;
      return yes(`${name} built for $${fmt(cost.build)}${influence ? ` and ${influence} influence` : ''}${gone ? `, ${gone} building${gone > 1 ? 's' : ''} bought out ($${fmt(cost.buyouts)})` : ''}.`);
    }
    case 'route': {
      const rail = !!cmd.rail, metro = rail || !!cmd.metro, tram = !metro && !!cmd.tram, mode = rail ? 'rail' : metro ? 'metro' : tram ? 'tram' : 'bus', what = MODES[mode].line;
      if (!Array.isArray(cmd.stops) || cmd.stops.length < 2 || cmd.stops.length > 24 || !cmd.stops.every(finite)) return no(`A ${what} needs between 2 and 24 stops.`);
      if (w.routes.filter((r) => r.owner === plots.me).length >= MAX_ROUTES) return no(`You already run ${MAX_ROUTES} bus routes and tram lines.`);
      if (!plots.owned.size) return no('You have no land yet. Claim a plot first (Land).');
      const stops: V2[] = [];
      for (const p of cmd.stops) {
        if (metro) { // (stations need no road, and stand beside one rather than on it)
          const q = stationSite(net, p);
          if (!q) return no('Stations go beside the road, not on it: there is no room there.');
          if (stops.some((s) => Math.hypot(s.x - q.x, s.y - q.y) < 150)) return no('Stations have to be 150 m apart or more.');
          stops.push(q);
          continue;
        }
        const hit = net.nearestSeg(p, 12, transitRoad);
        if (!hit) return no(`${tram ? 'Tram' : 'Bus'} stops go on streets, avenues and stroads`);
        stops.push(hit.pt);
      }
      if (!stops.some((s) => plots.owns(s, 30))) return no(`A ${what} has to stop on your own land somewhere.`);
      const shuttle = mode !== 'rail' && !!cmd.shuttle;
      const { vehicles: buses, cost } = openLine(stops, mode, net, shuttle);
      const money = short(cost);
      if (money) return no(money);
      const r = w.addRoute(stops, buses, tram, metro, rail, shuttle);
      r.owner = plots.me;
      plots.cash -= cost;
      return yes(`${r.name} opened: ${stops.length} ${MODES[mode].stop}s, ${buses} ${vehicleWord(mode, buses)} ($${fmt(cost)}${rail ? ' with the track' : metro ? ' with the tunnels' : tram ? ' with the track' : ''}, then $${fmt(perRealHour(buses * vehiclePerDay(mode)))} an hour to run). ${rail ? 'All aboard.' : metro ? 'Down it goes.' : tram ? 'The streetcar is back.' : "The car dealers' association is concerned."}`, () => {
        if (!w.routes.includes(r)) return 'That route is already gone.';
        w.removeRoute(r.id);
        plots.cash += cost;
        return null;
      });
    }
    case 'stop': {
      const r = w.routes.find((x) => x.id === cmd.route);
      if (!r) return no('No such route.');
      if (r.owner !== plots.me) return no('That route belongs to another player.');
      if (!finite(cmd.p)) return no('Click a road.');
      const was = r.stops, err = w.editStop(r, cmd.p, !!cmd.add);
      if (err) return no(err);
      return yes(`${r.name}: ${r.stops.length} stops now.`, () => {
        if (!w.routes.includes(r)) return 'That route is already gone.';
        r.stops = was;
        return null;
      });
    }
    case 'bus': {
      const r = w.routes.find((x) => x.id === cmd.route);
      if (!r) return no('No such route.');
      if (r.owner !== plots.me) return no('That route belongs to another player.');
      if (cmd.act === 'loop' || cmd.act === 'shuttle') {
        // (back to a loop: the tunnel or track from the last stop to the first is laid, and paid for; a Line leaves it unused)
        const on = cmd.act === 'shuttle', cost = on ? 0 : loopBackCost(r.stops, modeOf(r), net), money = short(cost);
        if (money) return no(money);
        const err = w.setShuttle(r, on);
        if (err) return no(err);
        plots.cash -= cost;
        return yes(shapeNote(r.name, modeOf(r), on, cost), () => {
          if (!w.routes.includes(r)) return 'That route is already gone.';
          w.setShuttle(r, !on);
          plots.cash += cost;
          return null;
        });
      }
      const price = vehiclePrice(modeOf(r));
      if (cmd.act === 'add') {
        const money = short(price);
        if (money) return no(money);
        r.buses++;
        plots.cash -= price;
        return yes(`${r.name}: ${r.buses} ${vehicleWord(modeOf(r), r.buses)} now ($${fmt(price)}).`, () => {
          if (!w.routes.includes(r) || r.buses <= 1) return 'That route has changed since.';
          r.buses--;
          plots.cash += price;
          return null;
        });
      }
      if (cmd.act === 'remove') {
        if (r.buses <= 1) return no(`A ${MODES[modeOf(r)].line} needs at least one ${MODES[modeOf(r)].one}.`);
        r.buses--;
        return yes(`${r.name}: ${r.buses} ${vehicleWord(modeOf(r), r.buses)} now.`);
      }
      w.removeRoute(r.id);
      return yes(`${r.name} discontinued. The highway lobby sends its regards.`);
    }
    case 'restyle': {
      const s = net.segs.get(cmd.seg);
      if (!s || !s.bridge || !known(BRIDGES, cmd.style) || s.bridge === cmd.style) return no('No bridge to rebuild there.');
      // (the whole crossing, every piece of it)
      const pieces = w.bridgeCrossing(s.id), at = net.pointAt(s, 0.5);
      const cost = w.crossingCost(pieces, cmd.style);
      const err = (plots.shared(at) ? null : plots.owns(at, 40) ? null : plots.landError(at)) ?? short(cost);
      if (err) return no(err);
      const was = w.restyleCrossing(pieces, cmd.style);
      plots.cash -= cost;
      return yes(`Rebuilt as a ${BRIDGES[cmd.style].name.toLowerCase()} bridge for $${fmt(cost)}.`, () => {
        if (pieces.some((p) => net.segs.get(p.id) !== p || p.bridge !== cmd.style)) return 'That bridge has been changed since.';
        for (const x of was) w.restyleBridge(x.id, x.was);
        plots.cash += cost;
        return null;
      });
    }
    case 'terrain': {
      const r = Number(cmd.r) || 0, fill = !!cmd.fill;
      const plan = w.terraformPlan(cmd.p, r, fill);
      if ('error' in plan) return no(plan.error);
      // The whole disc has to be on your own land.
      const rim = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]].map(([a, b]) => ({ x: cmd.p.x + a * r, y: cmd.p.y + b * r }));
      const err = rim.map((q) => plots.landError(q)).find((e) => e) ?? short(plan.cost) ?? plots.downtownFee(cmd.p);
      if (err) return no(err);
      const s = w.terraform(cmd.p, r, fill);
      plots.cash -= plan.cost;
      return { ok: true, terrain: true, text: '', undo: () => {
        if (!terrainStamps().includes(s)) return 'That has been changed since.';
        setTerrain(terrainStamps().filter((x) => x !== s));
        plots.cash += plan.cost;
        return null;
      } };
    }
    case 'hill': {
      const r = Number(cmd.r) || 0, raise = !!cmd.raise;
      if (!finite(cmd.p)) return no('Click the ground.');
      const plan = w.hillPlan(cmd.p, r, raise, cmd.k);
      if ('error' in plan) return no(plan.error);
      const rim = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]].map(([a, b]) => ({ x: cmd.p.x + a * r, y: cmd.p.y + b * r }));
      const err = rim.map((q) => plots.landError(q)).find((e) => e) ?? short(plan.cost) ?? plots.downtownFee(cmd.p);
      if (err) return no(err);
      const s = w.shapeHill(cmd.p, r, raise, cmd.k);
      plots.cash -= plan.cost;
      return { ok: true, terrain: true, hills: true, text: '', undo: () => {
        if (!hillStamps().includes(s)) return 'That has been changed since.';
        setHills(hillStamps().filter((x) => x !== s));
        plots.cash += plan.cost;
        return null;
      } };
    }
    case 'foliage': {
      const r = Number(cmd.r) || 0, kind = cmd.kind;
      if (!finite(cmd.p)) return no('Click the ground.');
      if (!isFoliageKind(kind)) return no('Pick what to plant.');
      const plan = w.foliagePlan(cmd.p, r, kind, cmd.k);
      if ('error' in plan) return no(plan.error);
      const rim = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]].map(([a, b]) => ({ x: cmd.p.x + a * r, y: cmd.p.y + b * r }));
      const err = rim.map((q) => plots.landError(q)).find((e) => e) ?? short(plan.cost);
      if (err) return no(err);
      const s = w.plantFoliage(cmd.p, r, kind, cmd.k);
      plots.cash -= plan.cost;
      return { ok: true, terrain: true, foliage: true, text: '', undo: () => {
        if (!removeFoliage(s)) return 'That has been changed since.';
        plots.cash += plan.cost;
        return null;
      } };
    }
    case 'district': {
      const ds = w.districts;
      if (cmd.act === 'new') {
        if (!plots.owned.size) return no('You have no land yet. Claim a plot first (Land).');
        if (ds.list.filter((d) => d.owner === plots.me).length >= MAX_DISTRICTS) return no(`You already have ${MAX_DISTRICTS} districts.`);
        const d = ds.create(plots.me);
        return yes(`${d.name} founded. Paint it over your land, then pick its policies.`);
      }
      if (cmd.act === 'paint') {
        if (!finite(cmd.p)) return no('Click the map.');
        const d = cmd.id === null ? null : ds.get(cmd.id);
        if (cmd.id !== null && !d) return no('No such district.');
        if (d && d.owner !== plots.me) return no('That district belongs to another player.');
        // Only your own land, and never into or out of somebody else's district.
        const may = (cell: number) => {
          const other = ds.cellDistrict(cell);
          if (other !== undefined && ds.get(other)?.owner !== plots.me) return false;
          return !plots.landError(Districts.centre(cell));
        };
        const n = w.paintDistrict(cmd.p, Math.max(25, Math.min(200, Number(cmd.r) || 0)), cmd.id, may);
        return n ? yes('') : no(d ? 'Districts go on your own land.' : 'No district of yours there.');
      }
      const d = ds.get(cmd.id);
      if (!d) return no('No such district.');
      if (d.owner !== plots.me) return no('That district belongs to another player.');
      if (cmd.act === 'policy') {
        if (!known(POLICIES, cmd.policy)) return no('No such policy.');
        const on = w.togglePolicy(d.id, cmd.policy);
        return yes(`${d.name}: ${POLICIES[cmd.policy].name.toLowerCase()} ${on ? 'on' : 'off'}.`);
      }
      if (cmd.act === 'delete') {
        const calm = d.policies.includes('calming');
        ds.remove(d.id);
        w.districtsChanged(calm);
        return yes(`${d.name} is no longer a district.`);
      }
      return no('That did not work.');
    }
    case 'move': return no('Moving roads is for single player and the shared world.');
    case 'skip': {
      w.goals.skip(plots.me);
      return yes('Request set aside. The residents will think of something else within the hour.');
    }
    case 'deal': {
      const d = w.growth.deals.find((x) => x.id === cmd.id && x.for === plots.me);
      if (!d) return no('That offer has lapsed.');
      if (cmd.act === 'accept') { w.growth.accept(d.id); return yes('Deal signed. Now hold up your end.'); }
      w.growth.decline(d.id);
      return yes('Offer declined.');
    }
  }
  return no('The server does not know how to do that.');
}
