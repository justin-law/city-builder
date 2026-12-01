import { bez, cubicLength, tangent, type Cubic, type V2 } from '../net/geometry';
import { BRIDGES } from '../net/bridges';
import { hasAccess, ROAD_TYPES, type RoadTypeId } from '../net/roadTypes';
import type { RSeg } from '../net/network';
import { joinsRoads } from '../net/tieEnds';
import { blocked, centreOf, handPlacedInWay, isHome, KINDS, lotCorners, portFill, reattach, ROADLESS, type Building, type BuildingKind } from '../world/buildings';
import { reachOf, roadsUnder, surface } from '../world/overlaps';
import { MODES, modeOf, openLine, outAndBack, shapeNote, stationSite, transitRoad, vehicleWord, type Mode } from '../world/trams';
import type { RoadNetwork } from '../net/network';
import { ROUTE_COLORS, type BusRoute, type World } from '../world/world';
import { setZone, zoneable, zoneNote, zoneOf, ZONE_ORDER, ZONES, zoneStretch, type ZoneId } from '../world/zoning';
import { SIZES, sizesOf, type SizeId } from '../world/sizes';
import { nearOf, plantUse, SUPPLY, supplyMult, wealthyNeeds, type PlantUtility, type Utility } from '../world/living';
import { HILLS, hillStamps, setHills, type HillStamp } from '../world/hills';
import { asIfFilled, setTerrain, terrainStamps, type Stamp } from '../world/water';
import { strengthOf } from '../world/brush';
import { FOLIAGE, foliageStamps, isFoliageKind, removeFoliage, type FoliageStamp } from '../world/foliage';
import { applyBlueprint } from './blueprint';
import { applyConnect, applyJunction, highwayWithRamps, undoBuilt } from './junctions';
import { NetWatch, undoNet, type NetEdit } from '../net/netWatch';
import { badName } from './moderation';
import { clearTunnels } from './tunnelClear';
import { watchUpgrade } from './roadUndo';
import type { Command, Result, SculptMode } from './commands';
import { LEVEL_NAMES, MAX_LEVEL } from '../config';
import { alongCurve } from '../world/metroLock';
import { WorkNear, workIn } from '../world/ownWork';
import { commandFootprint } from './metroFootprint';
import { applyMove, grabAt, moveText, planMove, type MoveGrab } from '../world/moveRoad';

/**
 * The shared world: one map, built by everyone, with nobody holding land.
 *
 * Until moderation has been tried for a while, nobody may change what someone else has made: you build on
 * empty land and bulldoze only your own work (docs/SHARED_WORLD.md). Nothing costs money; each player has an
 * energy bar that fills up again over time (see ENERGY), so nobody can draw anything large quickly.
 *
 * Everything a player makes is marked with who made it and when (RSeg.owner and made, Building.owner and made,
 * RSeg.zoneBy), which is what lets a moderator undo an account's work or roll an area back (rollback.ts).
 */

/**
 * The energy bar: its size for a guest and for a signed-in account, what a player starts with (and has again after
 * the server restarts: the bars live in its memory), and how fast it fills (one point a minute).
 */
export const ENERGY = { guest: 50, account: 100, start: { guest: 50, account: 100 }, refillMs: 60_000 };
/** The most a player's bar holds. */
export const energyMax = (guest: boolean) => (guest ? ENERGY.guest : ENERGY.account);
/** What a player's bar holds when the server first sees them. */
export const energyStart = (guest: boolean) => Math.min(energyMax(guest), guest ? ENERGY.start.guest : ENERGY.start.account);

/** The roads the shared world builds, on the ground, raised (overpasses, up to MAX_LEVEL) or in a tunnel (-1). */
export const SHARED_ROADS: RoadTypeId[] = ['street', 'avenue', 'stroad', 'highway'];
/** The zones it paints: every density of homes, shops and offices, industry and farms. */
export const SHARED_ZONES: ZoneId[] = [...ZONE_ORDER];
/**
 * What may be placed by hand, and the energy each takes: the bigger the place, the more. Services, utilities,
 * leisure and parking, single homes, shops, offices and industry (which also grow by themselves on zoned
 * streets), and the ports, rail yards and airport. One list for the Build menu (ui/buildMenu.ts) and the server.
 */
export const SHARED_PLACE_COST: Partial<Record<BuildingKind, number>> = {
  police: 4, fire: 4, primary: 4, cemetery: 4, school: 6, hospital: 8, college: 10,
  wind: 4, solar: 6, waterworks: 6, sewage: 6, landfill: 6, recycling: 6, hydro: 8, incinerator: 8, power: 10, watertreatment: 14, sewageplant: 14, wastepark: 16, nuclear: 20,
  park: 2, sportsfield: 3, cinema: 5, amusement: 12, stadium: 15,
  parking: 2, parkinglarge: 3, garage: 5,
  house: 2, rowhouse: 3, walkup: 4, apartments: 6,
  storefront: 2, shops: 3, burger: 3, gas: 3, strip: 5, megamart: 8,
  smalloffice: 3, office: 6, tower: 8,
  mine: 5, forestry: 5, factory: 6, warehouse: 6, datacenter: 8,
  seaport: 15, railyard: 15, airport: 20,
};
/** What joining roads to a highway with the Connect tool takes, however many ramps it works out. */
export const SHARED_CONNECT_COST = 10;
/** Rebuilding a junction as a roundabout: a one-lane ring, or a large two-lane one. */
export const SHARED_ROUNDABOUT_COST = { small: 4, large: 8 };
/** Lining a street with houses (Subdivision: both sides, or the sides you may zone). */
export const SHARED_SUBDIVIDE_COST = 3;
/** Rebuilding a bridge in another style, the whole crossing (a flat amount: the command names only a piece of it). */
export const SHARED_RESTYLE_COST = 2;
/** What opening a line takes: a bus route or a tram line a flat amount, a subway or railway so much a station. */
export const SHARED_LINE_COST = { bus: 3, tram: 3, perStation: 2 };
/** What may be placed by hand (SHARED_PLACE_COST's kinds). */
export const SHARED_PLACE = Object.keys(SHARED_PLACE_COST) as BuildingKind[];
/** The longest road one action builds: a big drawing takes many actions, and many energy points. */
export const SHARED_MAX_ROAD = 400;
/** Lines (bus, tram, subway and railway) one player may run. */
export const SHARED_MAX_ROUTES = 12;
/** The most vehicles a line runs in the shared world. */
export const SHARED_MAX_VEHICLES = 8;
/** The vehicles a new line through these stops starts with: what the draft says, and what the server opens it with. */
export const lineVehicles = (stops: V2[], mode: Mode, net?: RoadNetwork, shuttle = false) => Math.min(SHARED_MAX_VEHICLES, openLine(stops, mode, net, shuttle).vehicles);

/**
 * The terrain brushes (a 'sculpt' command): each brush's sizes, radius in metres (the Build menu's S, M and L;
 * anything sent is held between S and L), the most dabs one command carries (a stroke goes as several), and
 * how many dabs a player may make a minute (DabBudget), and how many one stroke goes to before the brush stops
 * (Tools.spendDab). The largest sizes count for more than one dab each (dabWeight), as they cover more ground.
 */
export const SCULPT = {
  hill: { S: 24, M: 48, L: 80 },
  water: { S: 16, M: 32, L: 56 },
  plant: { S: 16, M: 32, L: 64 },
  maxPts: 16,
  perMinute: 360,
  perStroke: 120,
};
export const SCULPT_MODES: readonly SculptMode[] = ['raise', 'lower', 'flatten', 'smooth', 'fill', 'dig'];
/** A brush's sizes: hills are shaped wider than water is dug. */
export const sculptSizes = (mode: SculptMode) => (mode === 'fill' || mode === 'dig' ? SCULPT.water : SCULPT.hill);
/** What a stroke says when it ran over someone else's work (the ground there is left as it was). */
export const SCULPT_SKIPPED = 'Part of that stroke was skipped: someone else\'s road or building is there, and the ground under it stays as it is.';
/** The same, for planting: what someone else planted (or the map's own parks) stays as it is. */
export const PLANTS_SKIPPED = 'Part of that stroke was skipped: someone else planted there, and their trees stay as they are.';
/** What a brush says when a stroke has gone as far as one goes. */
export const STROKE_FULL = 'That stroke has gone as far as one stroke goes: lift, and start another.';
/** How many dabs of the budgets one dab of this radius counts for, on a brush whose middle size is M. */
export const dabWeight = (r: number, M: number) => Math.max(1, (r / M) ** 2);
/** How many dabs a brush command counts for (null: it isn't one), with its radius held to the brush's sizes. */
/**
 * A home's happiness for its place card: its desirability, and what that is made of (in DESIRE_KEYS order, to a tenth
 * of a point) once the hour has scored it. Nothing for a building nobody lives in.
 */
export function homeHappiness(w: World, b: Building): { happy?: { score: number; why: number[] | null; wealthy: { band: 0 | 1 | 2; needs: { label: string; ok: boolean }[] } } } {
  if (!isHome(b.kind) || !(b.households > 0)) return {};
  const q = w.living.homeParts.get(b.id);
  // (what the last hour scored against, so the card agrees with who moved; the whole map's list only before the first hour)
  const needs = wealthyNeeds(centreOf(b), w.living.near ?? nearOf(w.buildings.values())).map(({ label, ok }) => ({ label, ok }));
  return { happy: { score: b.desire ?? 60, why: q ? Array.from(q, (v) => v / 10) : null, wealthy: { band: b.wealth ?? 1, needs } } };
}

/**
 * A utility plant's card: for each utility it supplies, what it makes (households' worth, its size counted), whose
 * town it serves first (see living.ts allocate), that town's supply against its need, and the whole region's.
 * Plants feed a pool, not particular homes, so "capacity used" is the town's and the region's. Nothing for other buildings.
 */
export function plantInfo(w: World, b: Building, me: string): { plant?: PlantUtility[] } {
  const gives = SUPPLY[b.kind];
  if (!gives) return {};
  const owner = w.plots ? w.plots.ownerAt(centreOf(b)) ?? '' : undefined, L = w.living, m = supplyMult(b);
  const round = (t: { supply: number; demand: number }) => ({ supply: Math.round(t.supply), demand: Math.round(t.demand) });
  return {
    plant: (Object.entries(gives) as [Utility, number][]).map(([u, n]) => {
      const t = owner !== undefined ? L.townUtilities.get(owner)?.[u] : undefined, makes = n * m;
      const towns = owner === undefined ? [] : [...L.townUtilities.values()].map((r) => r[u]).filter(Boolean);
      return {
        u, makes: Math.round(makes), used: Math.round(plantUse(makes, owner, towns, L.utilities[u], t)),
        serves: !owner ? 'nobody' : owner === me ? 'you' : 'other',
        town: t && owner ? { ...round(t), served: Math.round(t.served), own: Math.round(t.own) } : null,
        region: round(L.utilities[u]),
      };
    }),
  };
}

export function brushDabs(cmd: Command): number | null {
  if (cmd.t !== 'sculpt' && cmd.t !== 'plants') return null;
  const size = cmd.t === 'plants' ? SCULPT.plant : sculptSizes(cmd.mode), r = Math.max(size.S, Math.min(size.L, Number(cmd.r) || size.M));
  return (Array.isArray(cmd.pts) ? cmd.pts.length : 1) * dabWeight(r, size.M);
}

/**
 * How many terrain dabs each player has left to make: SCULPT.perMinute, filling back up steadily, so a stroke
 * of any length goes through but nobody can reshape the map faster than that.
 */
export class DabBudget {
  private left = new Map<string, { n: number; at: number }>();
  /** May `who` make n more dabs now? They are counted if so. */
  take(who: string, n: number, now = Date.now()): boolean {
    const was = this.left.get(who), cap = SCULPT.perMinute;
    const have = was ? Math.min(cap, was.n + ((now - was.at) * cap) / 60_000) : cap;
    const ok = have >= n;
    this.left.set(who, { n: ok ? have - n : have, at: now });
    return ok;
  }
}

/** Would a brush at p touch work that `who` may not change (someone else's road or building, or the map's own)? */
export function sculptBlocked(w: World, p: V2, r: number, who: string): boolean {
  return !!w.firstUnder(p, r, (b) => !mayClearBuilding(w, b, who), (s) => !mayClear(w, s.owner, who));
}

/**
 * Shape the ground for `who` along a stroke: each dab that would touch someone else's work is skipped (see
 * sculptBlocked: your own work, and, signed in, a guest's, doesn't stop it), and the rest are checked as in single
 * player (World.hillPlan, levelPlan, terraformPlan: no hill under a road, no flooding a lot). One undo for the lot.
 */
function sculpt(w: World, cmd: Extract<Command, { t: 'sculpt' }>, who: string): Result {
  if (!SCULPT_MODES.includes(cmd.mode)) return no('No such brush.');
  if (!Array.isArray(cmd.pts) || !cmd.pts.length || cmd.pts.length > SCULPT.maxPts || !cmd.pts.every(finite)) return no(`A stroke is sent ${SCULPT.maxPts} dabs at a time.`);
  const size = sculptSizes(cmd.mode), r = Math.max(size.S, Math.min(size.L, Number(cmd.r) || size.M));
  const mode = cmd.mode, hill = mode !== 'fill' && mode !== 'dig', to = Number.isFinite(cmd.h) ? cmd.h! : 0, k = strengthOf(cmd.k);
  const made: (HillStamp | Stamp)[] = [];
  let skipped = 0, why: string | null = null, room = hill ? HILLS.perPlayer - hillStamps().filter((s) => s.by === who).length : Infinity;
  for (const p of cmd.pts) {
    if (room <= 0) { why ??= `You have shaped as much ground as one player may (${HILLS.perPlayer} dabs).`; break; }
    if (sculptBlocked(w, p, r, who)) { skipped++; continue; }
    const plan = mode === 'raise' || mode === 'lower' ? w.hillPlan(p, r, mode === 'raise', k)
      : mode === 'flatten' || mode === 'smooth' ? w.levelPlan(p, r, mode === 'flatten' ? 'flat' : 'smooth', to, k)
      : w.terraformPlan(p, r, mode === 'fill');
    if ('error' in plan) { why ??= plan.error; continue; }
    made.push(mode === 'raise' || mode === 'lower' ? w.shapeHill(p, r, mode === 'raise', k, who)
      : mode === 'flatten' || mode === 'smooth' ? w.levelHill(p, r, mode === 'flatten' ? 'flat' : 'smooth', to, k, who)
      : w.terraform(p, r, mode === 'fill'));
    if (hill) room--;
  }
  if (!made.length) return no(skipped ? SCULPT_SKIPPED : why ?? 'Nothing to change there.');
  // Taking back a dab that took ground (or water) away brings it back: not under anything built there since.
  const bringsBack = mode !== 'raise' && mode !== 'dig';
  return { ok: true, terrain: true, ...(hill ? { hills: true as const } : {}), text: skipped ? SCULPT_SKIPPED : why ?? '', undo: () => {
    const list: readonly (HillStamp | Stamp)[] = hill ? hillStamps() : terrainStamps();
    if (made.some((s) => !list.includes(s))) return 'That has been changed since.';
    if (bringsBack && made.some((s) => w.firstUnder(s, s.r, () => true, (sg) => !sg.tunnel && !sg.bridge))) return 'Something has been built there since, so the ground stays as it is.';
    const gone = new Set<HillStamp | Stamp>(made);
    if (hill) setHills(hillStamps().filter((s) => !gone.has(s))); else setTerrain(terrainStamps().filter((s) => !gone.has(s)));
    return null;
  } };
}

/**
 * Would planting (or clearing) a disc go over what someone else planted, which `who` may not change (as for bulldozing:
 * see mayClear)? The map's own parks are nobody's to change. Wild trees are anyone's to clear, and cleared ground is no one's.
 */
export function plantBlocked(w: World, p: V2, r: number, who: string): boolean {
  for (const s of foliageStamps()) {
    if (s.kind === 'clear') continue;
    const dx = s.x - p.x, dy = s.y - p.y, reach = s.r + r;
    if (dx * dx + dy * dy < reach * reach && !mayClear(w, s.by, who)) return true;
  }
  return false;
}

/**
 * Plant (or clear) for `who` along a stroke: a dab over someone else's planting is skipped (plantBlocked), as is one
 * where nothing could grow (World.plantRoom). The brush may sweep over roads, lots and water: what it plants keeps
 * off them where it is drawn (render/trees.ts), and clearing never touches them. One undo for the lot.
 */
function plants(w: World, cmd: Extract<Command, { t: 'plants' }>, who: string): Result {
  const kind = cmd.kind;
  if (!isFoliageKind(kind)) return no('Pick what to plant.');
  if (!Array.isArray(cmd.pts) || !cmd.pts.length || cmd.pts.length > SCULPT.maxPts || !cmd.pts.every(finite)) return no(`A stroke is sent ${SCULPT.maxPts} dabs at a time.`);
  const size = SCULPT.plant, r = Math.max(size.S, Math.min(size.L, Number(cmd.r) || size.M)), d = strengthOf(cmd.k);
  let room = FOLIAGE.perPlayer - foliageStamps().filter((s) => s.by === who).length;
  const made: FoliageStamp[] = [];
  let skipped = 0, why: string | null = null;
  for (const p of cmd.pts) {
    if (room <= 0) { why ??= `You have planted as much as one player may (${FOLIAGE.perPlayer} dabs).`; break; }
    if (plantBlocked(w, p, r, who)) { skipped++; continue; }
    const plan = w.foliagePlan(p, r, kind, d);
    if ('error' in plan) { why ??= plan.error; continue; }
    if (kind !== 'clear' && !w.plantRoom(p, r)) { why ??= 'Nothing can grow there: it is all road, building or water.'; continue; }
    made.push(w.plantFoliage(p, r, kind, d, who));
    room--;
  }
  if (!made.length) return no(skipped ? PLANTS_SKIPPED : why ?? 'Nothing to change there.');
  return { ok: true, terrain: true, foliage: true, text: skipped ? PLANTS_SKIPPED : why ?? '', undo: () => {
    if (made.some((s) => !foliageStamps().includes(s))) return 'That has been changed since.';
    for (const s of made) removeFoliage(s);
    return null;
  } };
}

const no = (text: string): Result => ({ ok: false, text });
const yes = (text: string, undo?: () => string | null): Result => ({ ok: true, text, undo });
const finite = (p: V2 | undefined): p is V2 => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
const known = <T extends object>(table: T, k: unknown): k is keyof T => typeof k === 'string' && Object.hasOwn(table, k);

/** The longest name a player may give what they made (in letters). */
export const NAME_MAX = 32;
/** A name as typed, fit to keep: no control characters, spaces squeezed, trimmed ('' for none). Null if it isn't text. */
export function cleanName(name: unknown): string | null {
  return typeof name === 'string' ? name.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim() : null;
}

/**
 * The most pieces one stroke of road is sent as (a road command's `then`, and its first piece): 10.8 km of road,
 * about the most that can be drawn across the screen at the furthest zoom the build tools work at (input/buildZoom.ts).
 * The client puts its tools away further out than that; this is the server's own check, for a client that doesn't.
 */
export const STROKE_MAX = 27;
/** What a road stroke too long for one edit is told. */
export const STROKE_TOO_LONG = `Too long: draw it in stretches of up to ${(STROKE_MAX * SHARED_MAX_ROAD) / 1000} km.`;

/** The most pieces (roads, zoning, buildings) one blueprint holds. */
export const BLUEPRINT_MAX = 100;
/** What may go in a blueprint: the building tools, not bus routes or bulldozing (placing it clears the ground itself). */
export const blueprintPiece = (cmd: Command): boolean => cmd.t === 'road' || (cmd.t === 'zone' && !!cmd.zone) || cmd.t === 'place';

/** What a blueprint costs: its pieces added up (clearing the ground is free, as bulldozing your own work is). Null if it can't be built. */
export function blueprintCost(items: unknown): number | null {
  if (!Array.isArray(items) || !items.length || items.length > BLUEPRINT_MAX) return null;
  let sum = 0;
  for (const it of items) {
    const c = it && typeof it === 'object' && blueprintPiece(it as Command) ? energyCost(it as Command) : null;
    if (c === null) return null;
    sum += c;
  }
  return sum;
}

/** What a command costs in energy (0: free; null: not something the shared world does). */
export function energyCost(cmd: Command): number | null {
  switch (cmd.t) {
    case 'blueprint': return blueprintCost(cmd.items);
    case 'road': {
      // (a long stroke: what its pieces would cost one at a time; raised or in a tunnel, twice as much, as an
      // overpass or a tunnel costs more than a road on the ground in single player)
      const off = (cmd.level | 0) !== 0 ? 2 : 1;
      const piece = (c: Cubic | undefined) => off * Math.max(1, Math.ceil((finite(c?.p0) && finite(c?.p3) ? cubicLength(c!) : 100) / 100));
      return piece(cmd.c) + (Array.isArray(cmd.then) ? cmd.then.reduce((m, c) => m + piece(c), 0) : 0);
    }
    case 'zone': return cmd.zone ? 1 : 0;
    case 'place': return known(SHARED_PLACE_COST, cmd.kind) ? Math.max(1, Math.round(SHARED_PLACE_COST[cmd.kind]! * SIZE_ENERGY[placeSize(cmd) ?? 'medium'])) : null;
    case 'route': {
      // (changing a line already open: as a stop added to it, or taken away)
      if (cmd.relink !== undefined) return Array.isArray(cmd.stops) && cmd.stops.length ? 1 : 0;
      const mode = modeOf(cmd), n = Array.isArray(cmd.stops) ? cmd.stops.length : 0;
      return mode === 'bus' || mode === 'tram' ? SHARED_LINE_COST[mode] : Math.max(2, n) * SHARED_LINE_COST.perStation;
    }
    case 'subdivide': return SHARED_SUBDIVIDE_COST;
    case 'restyle': return SHARED_RESTYLE_COST;
    case 'stop': return cmd.add ? 1 : 0;
    case 'bus': return cmd.act === 'add' ? 1 : 0;
    case 'lanes': case 'oneway': return 1;
    case 'move': return 2;
    case 'junction': return cmd.style === 'bridge' ? 0 : 2;
    case 'connect': return SHARED_CONNECT_COST;
    case 'roundabout': return cmd.lanes === 2 ? SHARED_ROUNDABOUT_COST.large : SHARED_ROUNDABOUT_COST.small;
    case 'bulldoze': case 'rename': return 0;
    case 'sculpt': case 'plants': return Math.max(1, Math.ceil((Array.isArray(cmd.pts) ? cmd.pts.length : 0) / 8));
    default: return null;
  }
}

/**
 * Whose a building is: whoever placed it, or else whoever zoned its side of the street (RSeg.zoneBy: a map road a
 * player zoned grows their buildings), or else whoever built the street (undefined: the map's own).
 */
export function buildingOwner(w: World, b: Building): string | undefined {
  if (b.owner) return b.owner;
  const s = b.access ? w.net.segs.get(b.access.seg) : undefined;
  return s ? s.zoneBy?.[sideKey(b.access!.side)]?.[0] ?? s.owner : undefined;
}

/**
 * A building cut off from every road with nobody's name on it: grown along a road that has since gone, from before
 * bulldozing a road credited what grew along it (creditFrontage). The map's own all face the map's roads, which
 * nobody may remove, so this is someone's whose name was lost; a park, wind farm or solar farm needs no road.
 */
export const stranded = (b: Building): boolean => !b.owner && !b.access && !ROADLESS.includes(b.kind);

/**
 * May `who` bulldoze this building? As mayClear has it for whoever's it is (buildingOwner); and one stranded, with
 * no owner left to ask, a signed-in player may clear, as they may a guest's.
 */
export function mayClearBuilding(w: World, b: Building, who: string): boolean {
  return mayClear(w, buildingOwner(w, b), who) || (stranded(b) && !(w.plots ?? clientRules).actorGuest);
}

/**
 * Before the road `segId` goes: what grew along it goes on being whoever's it was. Its owner came from the road
 * (buildingOwner), so once the road is gone it would be nobody's, and nobody could bulldoze it. Call `after` once the
 * road is gone: those now cut off, or on another road that would make them someone else's, get their owner written
 * on them (grown, not placed: no `made`, no handPlaced). Returns the ones credited.
 */
export function creditFrontage(w: World, segId: number): { after: () => Building[] } {
  const was = new Map<Building, string>();
  for (const b of w.buildings.values()) {
    if (b.owner || b.access?.seg !== segId) continue;
    const o = buildingOwner(w, b);
    if (o) was.set(b, o);
  }
  return {
    after: () => {
      reattach(w.net, was.keys());
      const credited: Building[] = [];
      for (const [b, o] of was) if (buildingOwner(w, b) !== o) { b.owner = o; credited.push(b); }
      return credited;
    },
  };
}

/** Does a road on the ground along c bring a tunnel up, from its open end at either end of c? */
/** Does this run along a tunnel already there, most of the way? (Crossing one, or carrying on from its end, is fine.) */
function tunnelAlong(net: RoadNetwork, c: Cubic): boolean {
  const SAMPLES = 9;
  let along = 0;
  for (let k = 1; k <= SAMPLES; k++) if (net.nearestSeg(bez(c, k / (SAMPLES + 1)), 16, (s) => !!s.tunnel)) along++;
  return along >= SAMPLES - 1;
}

/** Does this run along a highway already there at this height, most of the way? (Crossing one, or carrying on from its end, is fine.) */
function highwayAlong(net: RoadNetwork, c: Cubic, level: number): boolean {
  const SAMPLES = 9;
  let along = 0;
  for (let k = 1; k <= SAMPLES; k++) if (net.nearestSeg(bez(c, k / (SAMPLES + 1)), 16, (s) => s.type === 'highway' && !s.tunnel && Math.abs(net.levelAt(s, 0.5, false) - level) < 0.6)) along++;
  return along >= SAMPLES - 1;
}

/** What a player is told when a tunnel couldn't come up where it starts. */
export const STAYS_DOWN = 'No room for it to come up where it starts, so it starts underground.';

function comesUp(net: RoadNetwork, c: Cubic): boolean {
  return [c.p0, c.p3].some((p) => !!net.nearestNode(p, 40, undefined, (n) => net.segsAt(n.id).length === 1 && net.tunnelNode(n)));
}

/**
 * May `who` bulldoze what `owner` made? Their own work; and a signed-in player may clear away a guest's (guests
 * come and go, and nobody can sign back in as one). A guest may clear only their own. The map's own, never.
 */
export function mayClear(w: World, owner: string | undefined, who: string): boolean {
  if (!owner) return false;
  if (ownWork(w, owner, who)) return true;
  const p = w.plots ?? clientRules;
  return !p.actorGuest && p.isGuest(owner);
}

/**
 * Is what `owner` made as good as `who`'s own: theirs, or a friend's in their group (server/groups.ts)? A group builds together:
 * each may bulldoze, change and build on what the others made, as on their own. (What they make still has their own name on it.)
 * Every "is it theirs" in the shared rules asks this, never `owner === who`.
 */
export function ownWork(w: World, owner: string | undefined, who: string): boolean {
  if (!owner) return false;
  return owner === who || (w.plots ?? clientRules).mates(who).has(owner);
}

/**
 * May `who` bulldoze, upgrade or change a road `owner` built? As mayClear; and a road the map started with goes as a
 * guest's does: anyone signed in may, a guest may not (the map's roads are nobody's to keep).
 */
export function mayClearRoad(w: World, owner: string | undefined, who: string): boolean {
  return owner ? mayClear(w, owner, who) : !(w.plots ?? clientRules).actorGuest;
}

/** What a guest is told about a road the map started with. */
export const MAP_ROAD_GUEST = 'That road came with the map: sign in to bulldoze or change it. A guest bulldozes only their own work.';

/**
 * Why `who` may not bulldoze the road `s` (from up here, not a tunnel), or null if they may: the server's answer to a
 * bulldozer, and what the browser's box asks before lighting a road, so that what is lit is what goes. `metro`: what a
 * metro says (given whether the road is `who`'s own work): metroKeeps on the server, the plane's metros in the browser.
 * `othersAlong`, when known: the roads with someone else's buildings along them (othersAlong), worked out once for many.
 */
export function roadClearRefusal(w: World, s: RSeg, who: string, metro: (ownWork: boolean) => string | null, others?: ReadonlySet<number>): string | null {
  if (!mayClearRoad(w, s.owner, who)) return s.owner ? 'Someone else built that road. In the shared world you bulldoze only your own work (and, signed in, a guest\'s).' : MAP_ROAD_GUEST;
  const locked = metro(ownWork(w, s.owner, who));
  if (locked) return locked;
  // (a road with somebody else's buildings along it stays: taking it away would cut them off)
  if (others ? others.has(s.id) : othersAlong(w, who, [s.id]).size) return 'Someone else has built along that road, so it stays.';
  return null;
}

/** Of these roads, those with a building along them that `who` may not bulldoze (one pass over the buildings, for any number of roads). */
export function othersAlong(w: World, who: string, segs: Iterable<number>): Set<number> {
  const want = new Set(segs), out = new Set<number>();
  if (!want.size) return out;
  for (const b of w.buildings.values()) if (b.access && want.has(b.access.seg) && !out.has(b.access.seg) && !mayClearBuilding(w, b, who)) out.add(b.access.seg);
  return out;
}

/** Is `s` the road whose ends a box bulldozing named (Command bulldoze `whole`), within a couple of metres and on the same decks? */
export function isWholeRoad(net: RoadNetwork, s: RSeg, whole: { a: V2; b: V2; la?: number; lb?: number }): boolean {
  const na = net.nodes.get(s.a), nb = net.nodes.get(s.b);
  if (!na || !nb) return false;
  const near = (n: { x: number; y: number }, q: V2) => Math.hypot(n.x - q.x, n.y - q.y) <= WHOLE_TOLERANCE;
  const lv = (n: { level: number }, l: number | undefined) => l === undefined || n.level === l;
  return (near(na, whole.a) && near(nb, whole.b) && lv(na, whole.la) && lv(nb, whole.lb)) || (near(na, whole.b) && near(nb, whole.a) && lv(na, whole.lb) && lv(nb, whole.la));
}
/** How far (m) the ends of a road named by a box may be from where the browser saw them (rounding through the plane's window). */
export const WHOLE_TOLERANCE = 2;
/** A bulldoze command's `whole`, if it is a well-formed one. */
export function wholeOf(cmd: { whole?: unknown }): { a: V2; b: V2; la?: number; lb?: number } | null {
  const x = cmd.whole as { a?: V2; b?: V2; la?: unknown; lb?: unknown } | undefined;
  if (!x || typeof x !== 'object' || !finite(x.a) || !finite(x.b)) return null;
  const lvl = (l: unknown) => (typeof l === 'number' && Number.isInteger(l) ? l : undefined);
  return { a: x.a!, b: x.b!, la: lvl(x.la), lb: lvl(x.lb) };
}

/**
 * The same two answers for the browser, which has no Plots in the shared world (and draws its previews on scratch
 * worlds): filled in from the server's welcome and 'guests' messages, so a preview shows what the server will allow.
 * Empty, as in single player, nobody is a guest. The server still decides.
 */
export const clientRules = {
  actorGuest: false,
  guests: new Set<string>(),
  isGuest(id: string): boolean { return this.guests.has(id); },
  /** This player's friend group (the 'group' message), themselves too; the browser asks only about its own player. */
  friends: new Set<string>() as ReadonlySet<string>,
  mates(_id: string): ReadonlySet<string> { return this.friends; },
};

/**
 * Why `who` can't build through these lots: one of them was placed by hand (it stands until bulldozed). A guest's,
 * for a signed-in player, gives way as it would to their bulldozer (see mayClear); their own does not.
 */
export function keptInWay(w: World, bs: Building[], who: string): string | null {
  return handPlacedInWay(bs.filter((b) => { const o = buildingOwner(w, b); return ownWork(w, o, who) || !mayClear(w, o, who); }));
}

/**
 * Buildings placed by hand before they were marked so (Building.handPlaced): those with a player and a time of
 * their own. A subdivision's houses also have both, but went up together, many with the same time. Returns how many.
 */
export function markHandPlaced(w: World): number {
  const batch = new Map<string, number>();
  for (const b of w.buildings.values()) if (b.owner && b.made) batch.set(`${b.owner}@${b.made}`, (batch.get(`${b.owner}@${b.made}`) ?? 0) + 1);
  let n = 0;
  for (const b of w.buildings.values()) {
    if (b.handPlaced || !b.owner || !b.made || (b.kind === 'house' && batch.get(`${b.owner}@${b.made}`)! > 1)) continue;
    b.handPlaced = true;
    n++;
  }
  return n;
}

/**
 * Is this building `who`'s to bulldoze? Placed by them, or grown on frontage they zoned (or on their own road); or the same by a
 * friend in their group (ownWork).
 */
export function ownsBuilding(w: World, b: Building, who: string): boolean {
  return ownWork(w, buildingOwner(w, b), who);
}

/** How far along a border a line looks for a street across it, from where it was drawn across (metres). */
export const BORDER_REACH = 2000;

/**
 * Where a line crossing a border at p (in this cell's metres, on its edge: `edge` is the coordinate that is the border's) stops on
 * this side: the end of a street across the border nearest p (a road cut at the border ends at the same point of the plane on both
 * sides, so both sides find the same one). A subway or a railway crosses where it was drawn.
 */
function borderStop(net: RoadNetwork, p: V2, edge: 'x' | 'y', metro: boolean): V2 | null {
  if (metro) return p;
  let best: V2 | null = null, bd = BORDER_REACH;
  for (const n of net.nodes.values()) {
    if (Math.abs(n[edge] - p[edge]) > 2 || n.level !== 0) continue;
    const d = Math.hypot(n.x - p.x, n.y - p.y);
    if (d < bd && net.segsAt(n.id).some(transitRoad)) { bd = d; best = { x: n.x, y: n.y }; }
  }
  return best;
}

/** A line's name and colour, if it is one a line could have (a browser sends them back when it changes a line). */
function goodLabel(l: { name?: unknown; color?: unknown } | undefined): { name: string; color: string } | null {
  return l && typeof l.name === 'string' && /^(Route|Tram|Subway|Railway) \d{1,6}$/.test(l.name) && typeof l.color === 'string' && ROUTE_COLORS.includes(l.color) ? { name: l.name, color: l.color } : null;
}

/**
 * Open a line, or (from the front, `drop`) change one by putting a new one in its place: across a border, as this cell's pieces of
 * it (`runs`: online/lineSpan.ts). Every piece is a Line, end to end and back, but a railway's, which runs out and back as a loop.
 */
function applyRoute(w: World, cmd: Extract<Command, { t: 'route' }>, who: string): Result {
  const net = w.net, mode = modeOf(cmd), what = MODES[mode].line, rail = mode === 'rail', metro = rail || mode === 'metro';
  // The line being replaced: its pieces here that this player may change. (Another's piece with the same key is left alone.)
  const d = cmd.drop && typeof cmd.drop === 'object' ? cmd.drop : null;
  const matched = d ? w.routes.filter((r) => (typeof d.key === 'string' ? r.span?.key === d.key : !r.span && r.id === d.id)) : [];
  const gone = matched.filter((r) => !lineLock(w, r, who));
  if (matched.length && !gone.length) return no(lineLock(w, matched[0], who)!);
  const label = goodLabel(cmd.label) ?? (gone[0] ? { name: gone[0].name, color: gone[0].color } : null);
  const was = w.routes.slice(), made: BusRoute[] = [];
  // (undone: the new pieces go, and the old ones come back, whatever else has opened since)
  const restore = () => {
    if (made.some((r) => !w.routes.includes(r))) return 'That line has changed since.';
    w.routes = [...w.routes.filter((r) => !made.includes(r)), ...gone.filter((r) => !w.routes.includes(r))];
    return null;
  };
  const runs = Array.isArray(cmd.runs) ? cmd.runs : null;
  if (!runs && d && Array.isArray(cmd.stops) && !cmd.stops.length) {
    // (discontinued: this cell's pieces of it go)
    w.routes = w.routes.filter((r) => !gone.includes(r));
    return yes(gone.length ? `${gone[0].name} discontinued.` : '', restore);
  }
  const lines = new Set(w.routes.filter((r) => r.owner === who && !gone.includes(r)).map((r) => r.span?.key ?? r.id));
  if (lines.size >= SHARED_MAX_ROUTES) return no(`You already run ${SHARED_MAX_ROUTES} lines.`);
  /** A stop the player chose, on this side: on a street, or for a station beside one. */
  const stopAt = (p: V2, near: V2[]): V2 | string => {
    if (metro) {
      const q = stationSite(net, p);
      if (!q) return 'Stations go beside the road, not on it: there is no room there.';
      if (near.some((s) => Math.hypot(s.x - q.x, s.y - q.y) < 150)) return 'Stations have to be 150 m apart or more.';
      return q;
    }
    const hit = net.nearestSeg(p, 12, transitRoad);
    return hit ? hit.pt : `${mode === 'tram' ? 'Tram' : 'Bus'} stops go on streets, avenues and stroads`;
  };
  const fail = (text: string) => { w.routes = was; return no(text); };
  if (runs) {
    const span = cmd.span;
    if (!span || typeof span.key !== 'string' || !Array.isArray(span.stops) || span.stops.length > 24 || !span.stops.every(finite) || runs.length > 24) return no('That did not work.');
    for (const run of runs) {
      if (!run || !Array.isArray(run.stops) || run.stops.length < 2 || run.stops.length > 26 || !run.stops.every(finite) || !Array.isArray(run.edges)) return fail(`A ${what} needs between 2 and 24 stops.`);
      const stops: V2[] = [];
      for (let k = 0; k < run.stops.length; k++) {
        const edge = run.edges[k], p = run.stops[k];
        const q = edge === 'x' || edge === 'y' ? borderStop(net, p, edge, metro) : stopAt(p, stops);
        if (!q) return fail(`No street goes across the border within ${BORDER_REACH / 1000} km of where this ${what} does. Build one across first.`);
        if (typeof q === 'string') return fail(q);
        if (!stops.length || Math.hypot(stops[stops.length - 1].x - q.x, stops[stops.length - 1].y - q.y) > 1) stops.push(q);
      }
      if (stops.length < 2) continue;
      // (a railway can't be a Line: it runs out and back as a loop, calling at every station both ways)
      const r = w.addRoute(rail ? outAndBack(stops) : stops, lineVehicles(stops, mode, net, !rail), mode === 'tram', metro, rail, !rail);
      r.owner = who;
      r.span = { key: span.key, part: Number(run.part) | 0, parts: Math.max(1, Number(span.parts) | 0), stops: span.stops, ...(span.shuttle ? { shuttle: true } : {}), ...(rail ? { run: stops.length } : {}) };
      made.push(r);
    }
    if (!made.length) return fail(`A ${what} needs between 2 and 24 stops.`);
  } else {
    if (!Array.isArray(cmd.stops) || cmd.stops.length < 2 || cmd.stops.length > 24 || !cmd.stops.every(finite)) return no(`A ${what} needs between 2 and 24 stops.`);
    const stops: V2[] = [];
    for (const p of cmd.stops) {
      const q = stopAt(p, stops);
      if (typeof q === 'string') return no(q);
      stops.push(q);
    }
    const shuttle = mode !== 'rail' && !!cmd.shuttle;
    const r = w.addRoute(stops, lineVehicles(stops, mode, net, shuttle), mode === 'tram', metro, rail, shuttle);
    r.owner = who;
    made.push(r);
  }
  // (one name and colour for every piece: the line's, if it had one, or the first piece's)
  const first = made[0], named = label ?? { name: first.name, color: first.color };
  for (const r of made) { r.name = named.name; r.color = named.color; }
  w.routes = w.routes.filter((r) => !gone.includes(r));
  const n = made.reduce((m, r) => m + r.buses, 0), count = cmd.span?.stops.length ?? first.stops.length;
  const text = gone.length ? `${named.name}: ${count} ${MODES[mode].stop}s now.`
    : `${named.name} opened: ${count} ${MODES[mode].stop}s, ${n} ${vehicleWord(mode, n)}${runs ? ' on this side of the border' : cmd.shuttle && mode !== 'rail' ? ', running end to end and back' : ''}.`;
  return { ok: true, text, undo: restore, line: named };
}

/**
 * Why `who` can't change this line (stops, vehicles, discontinuing it), or null if they may: as for bulldozing
 * (mayClear), their own, and signed in, a guest's.
 */
export function lineLock(w: World, r: BusRoute, who: string): string | null {
  if (mayClear(w, r.owner, who)) return null;
  if (!r.owner) return 'This line was here from the start: nobody may change it.';
  return w.plots?.isGuest(r.owner) ? "A guest opened this line. Sign in to change a guest's line." : 'Only the player who opened this line (or a friend in their group) can change it.';
}

/**
 * The line a tap at p is about: one with a stop within 20 m (a finger's width), or else a railway whose track (a
 * straight leg from station to station, above ground) runs within 12 m.
 */
export function lineAt(w: World, p: V2): BusRoute | undefined {
  const near = (a: V2, b: V2) => {
    const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y);
  };
  return w.routes.find((r) => r.stops.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < 20))
    ?? w.routes.find((r) => r.rail && r.stops.some((s, k) => !r.under?.includes(k) && (!r.shuttle || k < r.stops.length - 1) && near(s, r.stops[(k + 1) % r.stops.length]) < 12));
}

/** A line as its place card shows it (protocol.ts LineInfo). */
export function lineInfo(w: World, r: BusRoute, who: string) {
  const why = lineLock(w, r, who);
  // (a piece of a line across a border: the line's stops and shape; the browser adds up its vehicles from every piece it has)
  const shuttle = r.span ? !!r.span.shuttle : !!r.shuttle;
  return { id: r.id, name: r.name, color: r.color, mode: modeOf(r), stops: r.span ? r.span.stops.length : r.stops.length, vehicles: r.buses, max: SHARED_MAX_VEHICLES, edit: !why, ...(shuttle ? { shuttle: true } : {}), ...(why ? { why } : {}) };
}

/** The side key (l / r) of a zoning side (1 = right of a→b, -1 = left). */
const sideKey = (side: 1 | -1) => (side === 1 ? 'r' : 'l');

/**
 * May `who` change the zoning on this side of this road? Their own road (or, signed in, a guest's), or a side they
 * zoned (or a guest did), or (to zone it) an empty side of a road the map started with. A road a signed-in player
 * built is theirs to zone: zoning it would decide what grows along their street.
 */
export function mayZone(w: World, s: RSeg, side: 1 | -1, who: string, zone: ZoneId | null): boolean {
  if (mayClear(w, s.owner, who)) return true;
  const by = s.zoneBy?.[sideKey(side)];
  if (by && mayClear(w, by[0], who)) return true;
  return !s.owner && !zoneOf(s, side) && zone !== null;
}

/**
 * A building's lot for a tap at p: as World.planAt has it, or, when that lot runs into a road or another lot
 * (a big lot near a junction: a stadium's is 170 m across), the nearest spot along the same street where it fits.
 */
/** A bigger building takes more energy, a smaller one less. */
const SIZE_ENERGY: Record<SizeId, number> = { small: 0.6, medium: 1, large: 1.6, tall: 1.6 };
/** The size a place command asks for, if that building comes in it (absent: the standard one); null if it doesn't. */
export const placeSize = (cmd: Extract<Command, { t: 'place' }>): SizeId | null =>
  cmd.size === undefined ? 'medium' : known(SIZES, cmd.size) && sizesOf(cmd.kind).includes(cmd.size) ? cmd.size : null;

function planNear(w: World, kind: BuildingKind, p: V2, seed?: number, size: SizeId = 'medium'): ReturnType<World['planAt']> {
  const plan = w.planAt(kind, p, seed, true, size);
  if (!plan || plan.ok || plan.why) return plan;
  const hit = w.net.nearestSeg(p, Math.max(plan.b.d, 40), hasAccess);
  if (!hit) return plan;
  const tg = tangent(w.net.cubic(hit.seg), hit.t), step = Math.max(8, plan.b.w / 6);
  for (let k = 1; k <= 6; k++) {
    for (const s of [1, -1]) {
      const q = { x: p.x + tg.x * s * k * step, y: p.y + tg.y * s * k * step }, next = w.planAt(kind, q, seed, true, size);
      if (next?.ok && next.b.access?.seg === plan.b.access?.seg) return next;
    }
  }
  return plan;
}

/**
 * Taking back a bulldozed road: the piece comes back as it was (the same road, with its zoning, its owner and its bridge), and
 * the road it was cut out of is one piece again. Not once anything has been built where it ran, or the rest of the road has
 * been changed or built onto: then it is refused whole. (Made out here, so that it holds only what it needs: see undoBuilt.)
 * `box`: round the piece that went. `credited`: the buildings given their builder's name when it went (creditFrontage).
 */
function undoBulldozed(w: World, edit: NetEdit, c: Cubic, type: RoadTypeId, box: [number, number, number, number], credited: Building[]): () => string | null {
  // (the roads there once it had gone, and the rest of the road it was cut from, as it was left)
  const net = w.net, had = new Set(net.segsIn(...box).map((s) => s.id)), sig = edit.added.map((s) => JSON.stringify(s));
  return () => {
    if (edit.added.some((s, k) => net.segs.get(s.id) !== s || JSON.stringify(s) !== sig[k])) return 'The rest of that road has been changed since, so it stays as it is.';
    if (net.segsIn(...box).some((s) => !had.has(s.id)) || w.roadVictims(c, type, false, type === 'highway').length) return 'Something has been built there since, so the road stays gone.';
    const err = undoNet(net, edit);
    if (err) return err;
    // (what was given its builder's name when the road went goes by the road again)
    for (const b of credited) if (w.buildings.get(b.id) === b) delete b.owner;
    return null;
  };
}

/**
 * Apply a command in the shared world for player `who`, at real time `now`. Does not commit: the caller does.
 */
/** Commands under way (a stroke's pieces, a blueprint's): only the outermost looks at what was built, once it all stands. */
let depth = 0;

/**
 * A command in the shared world. Inside another player's metro (world/metroLock.ts) it is refused whole: what it names is looked at
 * first, and what it built (ramps, a roundabout's ring, a lot) once it stands, and taken back if any of it is in someone else's metro.
 * Round a player's own work it isn't someone else's (world/ownWork.ts): what stood before the edit says so, never what it built.
 */
export function applyShared(w: World, cmd: Command, who: string, now = Date.now()): Result {
  const lock = w.metroLock;
  if (!lock?.binds(who) || !cmd || typeof cmd !== 'object') return applyHere(w, cmd, who, now);
  // (whose work is where, as it stood before: asked only where someone else's metro is in the way, and kept for the look afterwards)
  const foot = commandFootprint(cmd, w);
  let work: WorkNear | null = null;
  const barred = lock.refusal(foot, who, () => (work = workNear(w, null, foot)));
  if (barred) return no(barred);
  // (a bulldozer only takes away: what is left of a road it cut is the road as it was)
  if (depth > 0 || cmd.t === 'bulldoze') return applyHere(w, cmd, who, now);
  const segs = new Set(w.net.segs.keys()), buildings = new Set(w.buildings.keys());
  // A road of their own that was in the metro already may be cut where this joins it, or redone along its stretch: the pieces of it
  // are new, and still where it was. Those near the edit, where they are in the metro, every few metres.
  const near = boxAround(foot, METRO_REACH), was: V2[] = [];
  for (const s of w.net.segs.values()) {
    if (s.owner !== who) continue;
    const c = w.net.cubic(s);
    if (near && !inBox(near, c)) continue;
    const pts = alongCurve(c, 4);
    if (lock.barring(pts, who)) was.push(...pts);
  }
  let r: Result;
  depth++;
  try { r = applyHere(w, cmd, who, now); } finally { depth--; }
  if (!r.ok) return r;
  const made: V2[] = [];
  const before = (p: V2) => was.some((q) => Math.abs(q.x - p.x) < 4 && Math.abs(q.y - p.y) < 4);
  for (const [id, s] of w.net.segs) if (!segs.has(id) && s.owner === who) made.push(...alongCurve(w.net.cubic(s)).filter((p) => !was.length || !before(p)));
  for (const [id, b] of w.buildings) if (!buildings.has(id) && b.owner === who) made.push(...lotCorners(b), centreOf(b));
  // (what stood before the edit, near it; else what is left of that now, without what the edit built: it can't make way for itself)
  const after = lock.refusal(made, who, () => work ?? workNear(w, { segs, buildings }, made));
  if (!after) return r;
  const err = r.undo?.();
  if (err || !r.undo) console.warn(`An edit inside someone else's metro could not be taken back (${cmd.t}): ${err ?? 'no undo'}`);
  return no(after);
}

/** How far from what a command names it may build: a junction's ramps (junctions.ts watches 1200 m round one). */
const METRO_REACH = 1500;
type Box = [number, number, number, number];
const boxAround = (pts: V2[], m: number): Box | null => {
  const ok = pts.filter(finite);
  return ok.length ? [Math.min(...ok.map((p) => p.x)) - m, Math.min(...ok.map((p) => p.y)) - m, Math.max(...ok.map((p) => p.x)) + m, Math.max(...ok.map((p) => p.y)) + m] : null;
};
const inBox = (b: Box, c: Cubic) => [c.p0, c.p1, c.p2, c.p3].some((p) => p.x >= b[0] && p.y >= b[1] && p.x <= b[2] && p.y <= b[3]);

/**
 * Whose work is near these points: this world's, and what the front sent of the cells next door (World.borderWork), so that a player's own
 * work just over a border opens the land round it here as it does there, and as the browser, which sees both sides, says it does.
 */
function workNear(w: World, keep: Parameters<typeof workIn>[1], pts: V2[]): WorkNear {
  return new WorkNear(w.borderWork?.length ? [...workIn(w, keep, pts), ...w.borderWork] : workIn(w, keep, pts));
}

/** Inside a metro that isn't theirs, a player may still clear their own work: why not this, or null. */
function metroKeeps(w: World, pts: V2[], who: string, theirs: boolean): string | null {
  return theirs ? null : w.metroLock?.refusal(pts, who, () => workNear(w, null, pts)) ?? null;
}

/**
 * The Move tool in the shared world (world/moveRoad.ts): only roads `who` may change, the one moved and every one bent to
 * follow it, with nobody else's buildings along them, and landing on nothing of anyone else's. One undo puts it all back.
 */
function moveShared(w: World, cmd: Extract<Command, { t: 'move' }>, who: string): Result {
  const net = w.net;
  if (!finite(cmd.d)) return no('Nowhere to move it to.');
  let grab: MoveGrab | null;
  if (cmd.node) { const n = net.nearestNode(cmd.p, 3); grab = n ? { node: n.id } : null; } else {
    const g = grabAt(w, cmd.p, 4);
    grab = g && 'seg' in g ? g : (() => { const h = net.nearestSeg(cmd.p, 4, (s) => !s.tunnel); return h ? { seg: h.seg.id } : null; })();
  }
  if (!grab) return no('That road has changed since: grab it again.');
  const plan = planMove(w, grab, cmd.d);
  if (typeof plan === 'string') return no(plan);
  const roads = [...plan.pieces.map((p) => p.seg), ...plan.bent.map((b) => b.seg)], others = othersAlong(w, who, roads.map((s) => s.id));
  for (const s of roads) {
    if (!mayClearRoad(w, s.owner, who)) return no(s.owner ? "Someone else built that road, or one joined to it there. You move only your own roads (and, signed in, a guest's)." : MAP_ROAD_GUEST.replace('bulldoze or change', 'move'));
    if (others.has(s.id)) return no('Someone else has built along that road, or one joined to it there, so it stays where it is.');
    const locked = metroKeeps(w, alongCurve(net.cubic(s), 20), who, ownWork(w, s.owner, who));
    if (locked) return no(locked);
  }
  if (plan.victims.some((b) => !mayClearBuilding(w, b, who))) return no('It would land on a building someone else made. Move it somewhere clear.');
  // (put down along another road, it would be merged into that one: its own piece gone, and the houses that went with it on that road, whoever's
  // it is, theirs no more. As for drawing a road: docs/permissions-audit.md 14)
  const moving = new Set(roads.map((s) => s.id));
  for (const p of plan.pieces) {
    if (roadsUnder(net, p.c, 0, surface(p.seg.type) ? reachOf(p.seg.type) : 0).some((s) => !moving.has(s.id) && !mayClearRoad(w, s.owner, who))) return no('It would land along a road someone else built. Move it somewhere clear, or across that road.');
  }
  const kept = keptInWay(w, plan.victims, who);
  if (kept) return no(kept);
  for (const p of plan.pieces) { const hill = w.hillError(p.c, 0); if (hill) return no(hill); }
  // (watched round where it was, where it goes and what bends with it: one undo takes it all back)
  const pts = [...plan.pieces.flatMap((p) => [p.c.p0, p.c.p1, p.c.p2, p.c.p3, ...Object.values(net.cubic(p.seg))]), ...plan.bent.flatMap((b) => Object.values(net.cubic(b.seg)))];
  for (const id of plan.moves.keys()) { const n = net.nodes.get(id)!; pts.push(n, plan.moves.get(id)!); }
  const M = 150, watch = new NetWatch(net, [Math.min(...pts.map((p) => p.x)) - M, Math.min(...pts.map((p) => p.y)) - M, Math.max(...pts.map((p) => p.x)) + M, Math.max(...pts.map((p) => p.y)) + M]);
  w.mayChangeRoad = (s) => mayClearRoad(w, s.owner, who);
  let r: ReturnType<typeof applyMove>;
  try { r = applyMove(w, plan); } finally { w.mayChangeRoad = null; }
  const edit = watch.done(), movedIds = new Set(r.moved.map(([nb]) => nb.id));
  const undo = (): string | null => {
    if (r.moved.some(([nb]) => w.buildings.get(nb.id) !== nb)) return 'What went with it has changed since, so it stays where it is.';
    const ids = new Set(edit.added.map((s) => s.id));
    for (const b of w.buildings.values()) if (b.access && ids.has(b.access.seg) && !movedIds.has(b.id)) return 'Buildings have gone up along it since. Move it back by hand instead.';
    const err = undoNet(net, edit);
    if (err) return err;
    for (const [, b] of r.moved) w.buildings.set(b.id, b);
    for (const b of r.cleared) if (!w.buildings.has(b.id) && !blocked(net, b, w.buildings.values())) w.buildings.set(b.id, b);
    return null;
  };
  return { ...yes(moveText(plan, r), undo), ...(r.moved.length ? { resend: r.moved.map(([nb]) => nb.id) } : {}) };
}

function applyHere(w: World, cmd: Command, who: string, now: number): Result {
  const net = w.net;
  if ('p' in cmd && !finite(cmd.p)) return no('Nowhere to do that.');
  switch (cmd.t) {
    case 'blueprint': return blueprintCost(cmd.items) === null ? no(`A blueprint holds roads, zoning and buildings: up to ${BLUEPRINT_MAX} pieces.`) : applyBlueprint(w, cmd.items, who, { now }).result;
    case 'sculpt': return sculpt(w, cmd, who);
    case 'plants': return plants(w, cmd, who);
    case 'road': {
      // (a highway with its at-crossings choice: built, and then its ramps, as one edit)
      if (cmd.ramps !== undefined && cmd.type === 'highway') return highwayWithRamps(w, cmd, who, now);
      // A long stroke: its pieces end to end, each a road as below (up to SHARED_MAX_ROAD), all built or none, and
      // taken back together by one undo.
      if (cmd.then !== undefined) {
        if (!Array.isArray(cmd.then) || cmd.then.length >= STROKE_MAX) return no(STROKE_TOO_LONG);
        const undos: (() => string | null)[] = [];
        let len = 0, passed: Result | null = null;
        const strokes = [cmd.c, ...cmd.then], lv = cmd.level | 0;
        for (const [k, c] of strokes.entries()) {
          // (a piece wholly along a road of its kind already, say the stretch made avenue by the last stroke, is passed over:
          // it used to refuse the whole stroke, "There's already an avenue there", for a drag carrying on from it)
          if (surface(cmd.type) && lv >= 0 && [c?.p0, c?.p1, c?.p2, c?.p3].every(finite) && w.newRoadShare(c, cmd.type, lv) <= 0) {
            passed ??= no(`There's already ${ROAD_TYPES[cmd.type].name === 'Avenue' ? 'an avenue' : `a ${ROAD_TYPES[cmd.type].name.toLowerCase()}`} there.`);
            continue;
          }
          w.strokeJoint = { start: k > 0, end: k < strokes.length - 1 };
          const r = applyShared(w, { ...cmd, c, then: undefined }, who, now);
          w.strokeJoint = { start: false, end: false };
          if (!r.ok) { for (const u of undos.reverse()) u(); return r; }
          undos.push(r.undo!);
          len += cubicLength(c);
        }
        if (!undos.length && passed) return passed;
        return yes(`${ROAD_TYPES[cmd.type].name} built: ${Math.round(len)} m.`, () => {
          // (the last piece first; if one can't go, the ones before it stay, to be bulldozed)
          for (const u of [...undos].reverse()) { const err = u(); if (err) return err; }
          return null;
        });
      }
      if (!SHARED_ROADS.includes(cmd.type)) return no('The shared world does not build that kind of road.');
      const lanes = cmd.lanes ?? ROAD_TYPES[cmd.type].lanes;
      if (!Number.isInteger(lanes) || lanes < ROAD_TYPES[cmd.type].minLanes || lanes > ROAD_TYPES[cmd.type].maxLanes) return no('No such road.');
      if (cmd.bridge !== 'auto' && !known(BRIDGES, cmd.bridge)) return no('No such bridge.');
      if (![cmd.c?.p0, cmd.c?.p1, cmd.c?.p2, cmd.c?.p3].every(finite)) return no('That road could not be built there.');
      // Any height a road takes in single player: a tunnel (-1), the ground, or raised up to MAX_LEVEL. One deck.
      const lv = cmd.level | 0;
      if (lv < -1 || lv > MAX_LEVEL) return no(`Roads go from a tunnel up to ${LEVEL_NAMES[MAX_LEVEL].toLowerCase()}.`);
      if ((cmd.decks ?? 1) !== 1) return no('Stacked roads are for single player: draw one deck at a time.');
      const len = cubicLength(cmd.c), t = ROAD_TYPES[cmd.type];
      if (len < 8 && !joinsRoads(w.net, cmd.c)) return no('Too short: a road has to be at least 8 m long.');
      if (len > SHARED_MAX_ROAD) return no(`Too long: build it in pieces of up to ${SHARED_MAX_ROAD} m.`);
      const hill = w.hillError(cmd.c, lv);
      if (hill) return no(hill);
      if (w.newRoadShare(cmd.c, cmd.type, lv) <= 0) return no(`There's already ${t.name === 'Avenue' ? 'an avenue' : `a ${t.name.toLowerCase()}`} there.`);
      // Running along someone else's road would turn it into this one (a street drawn over with an avenue): only your own.
      // (a tunnel runs under everything and turns nothing into itself)
      // (as far off its middle line as an avenue or stroad drawn over it would still turn it into one: see reachOf)
      const reach = surface(cmd.type) ? reachOf(cmd.type) : 0;
      // (the roads it would really run along, by direction too: the nearest road to the middle of a stretch along your own street was
      // whichever came first where a stranger's road crossed it there, and the avenue was refused: docs/permissions-audit.md 12)
      if (lv >= 0 && roadsUnder(net, cmd.c, lv, reach).some((s) => !mayClearRoad(w, s.owner, who))) return no('That runs along a road someone else built. Cross it or join it, but leave it as it is.');
      // Under a downtown there is nearly always a road to start from and no room beside it: a tunnel then starts out of sight, to come up further on.
      if (lv < 0 && tunnelAlong(net, cmd.c)) return no('There is already a tunnel there.');
      // (the same road drawn twice, say, when a slow connection hid the first: both were built, one on top of the other)
      if (lv >= 0 && cmd.type === 'highway' && !cmd.single && highwayAlong(net, cmd.c, lv)) return no('There is already a highway there.');
      let victims = w.roadVictims(cmd.c, cmd.type, lv < 0, !!cmd.single);
      const staysDown = lv < 0 && victims.some((b) => !mayClearBuilding(w, b, who));
      if (staysDown) victims = [];
      // (where a tunnel comes up, say so: the road drawn is short or below ground, and it's the cutting that needs the land)
      if (victims.some((b) => !mayClearBuilding(w, b, who))) return no(lv < 0 || comesUp(net, cmd.c) ? 'A tunnel comes up here, and its cutting would go through a building someone else made. Carry on underground to open ground, or to a road with room beside it.' : 'That road would go through a building someone else made. Build round it.');
      const kept = keptInWay(w, victims, who);
      if (kept) return no(kept);
      for (const b of victims) w.removeBuilding(b.id);
      const before = new Set(net.segs.keys());
      w.tunnelStaysDown = staysDown;
      net.halves = new Map();
      const upgrade = lv >= 0 && surface(cmd.type) ? watchUpgrade(w, cmd.c, cmd.type, lv) : null;
      // (tidying round it touches only roads this player may change: see tieEnds)
      w.mayChangeRoad = (s) => mayClearRoad(w, s.owner, who);
      let made: number[];
      try { made = w.addStacked(cmd.c, cmd.type, lv, 1, cmd.bridge, !!cmd.single, lanes); } finally { w.mayChangeRoad = null; }
      const halves = net.halves;
      const unUpgrade = upgrade?.() ?? null;
      net.halves = null;
      w.tunnelStaysDown = false;
      if (!made.length && !w.lastMerged) { for (const b of victims) w.buildings.set(b.id, b); return no('That road could not be built there.'); }
      // Its own pieces, not the halves of the roads it split where it joined or crossed them. (By what was really cut: going by what lay within a
      // couple of metres of a road that had been cut took new pieces for its halves, so they had no owner and nobody could ever bulldoze them.)
      const ids = made.filter((id) => {
        const sg = net.segs.get(id), root = halves.get(id);
        return !!sg && !before.has(id) && sg.type === cmd.type && !(root !== undefined && before.has(root));
      });
      for (const id of ids) { const sg = net.segs.get(id)!; sg.owner = who; sg.made = now; }
      return yes(`${t.name}${lv < 0 ? ' tunnel' : lv > 0 ? ' overpass' : ''} built: ${Math.round(len)} m.${victims.length ? ` ${victims.length} building${victims.length > 1 ? 's' : ''} made way.` : ''}${staysDown ? ` ${STAYS_DOWN}` : ''}`, () => {
        // (a road it upgraded goes back to what it was, as well as its new pieces going: see roadUndo.ts)
        if (unUpgrade) { const err = unUpgrade(); if (err) return err; } else {
          if (ids.some((id) => !net.segs.has(id))) return 'That road has been changed since. Bulldoze it instead.';
          const mine = new Set(ids);
          for (const b of w.buildings.values()) if (b.access && mine.has(b.access.seg)) return 'Buildings have gone up along that road. Bulldoze it instead.';
          for (const id of ids) net.removeSeg(id);
        }
        for (const b of victims) if (!blocked(net, b, w.buildings.values())) w.buildings.set(b.id, b);
        return null;
      });
    }
    case 'bulldoze': {
      if (cmd.under) {
        const locked = metroKeeps(w, [cmd.p, ...(Array.isArray(cmd.area) ? cmd.area : [])], who, false);
        if (locked) return no(locked);
        const r = clearTunnels(w, cmd.p, cmd.area, (s) => mayClearRoad(w, s.owner, who));
        return 'refused' in r ? no(r.refused) : yes(r.text, r.undo);
      }
      const b = w.buildingAt(cmd.p);
      if (b) {
        if (!mayClearBuilding(w, b, who)) return no('Someone else made that. In the shared world you bulldoze only your own work (and, signed in, a guest\'s). See something that breaks the rules? Report it.');
        const locked = metroKeeps(w, [cmd.p], who, ownsBuilding(w, b, who));
        if (locked) return no(locked);
        w.removeBuilding(b.id);
        return yes(`${KINDS[b.kind].name} bulldozed.`, () => {
          if (blocked(net, b, w.buildings.values())) return 'Something else stands there now.';
          w.buildings.set(b.id, b);
          return null;
        });
      }
      // (a tunnel is out of reach from up here, or a tap on the ground could take one nobody can see)
      // A box (`whole`): the very road the box lit, by its ends, all of it, not a stretch of whatever is nearest the point.
      const whole = cmd.whole === undefined ? null : wholeOf(cmd);
      if (cmd.whole !== undefined && !whole) return no('Nothing to bulldoze there.');
      const hit = net.nearestSeg(cmd.p, 4, (s) => !s.tunnel && (!whole || isWholeRoad(net, s, whole)));
      if (!hit) return no(whole ? 'That road has changed since: box it again.' : net.nearestSeg(cmd.p, 4) ? 'That is a tunnel, below the ground: tap Lower to take the bulldozer underground.' : 'Nothing to bulldoze there.');
      const refusal = roadClearRefusal(w, hit.seg, who, (own) => metroKeeps(w, [cmd.p], who, own));
      if (refusal) return no(refusal);
      const frontage = creditFrontage(w, hit.seg.id);
      // (watched from before it is cut: taking it back makes the road one piece again, as it was)
      const all = net.cubic(hit.seg), M = 120, xs = [all.p0.x, all.p1.x, all.p2.x, all.p3.x], ys = [all.p0.y, all.p1.y, all.p2.y, all.p3.y];
      const watch = new NetWatch(net, [Math.min(...xs) - M, Math.min(...ys) - M, Math.max(...xs) + M, Math.max(...ys) + M]);
      const span: [number, number] = whole ? [0, 1] : w.bulldozeSpan(hit.seg, hit.t), piece = whole ? hit.seg : w.bulldozePiece(hit.seg, hit.t), c = net.cubic(piece), len = cubicLength(c), R = net.halfWidth(piece) + 4;
      net.removeSeg(piece.id);
      const credited = frontage.after();
      const px = [c.p0.x, c.p1.x, c.p2.x, c.p3.x], py = [c.p0.y, c.p1.y, c.p2.y, c.p3.y];
      const undo = undoBulldozed(w, watch.done(), c, piece.type, [Math.min(...px) - R, Math.min(...py) - R, Math.max(...px) + R, Math.max(...py) + R], credited);
      return { ...yes(span[0] > 0 || span[1] < 1 ? `${Math.round(len)} m of road removed. Tap again for more.` : 'Road removed.', undo), ...(credited.length ? { resend: credited.map((b) => b.id) } : {}) };
    }
    case 'zone': {
      const hit = net.nearestSeg(cmd.p, 30, zoneable);
      if (!hit) return no('Zones go along streets, avenues and stroads.');
      if (cmd.zone && !(known(ZONES, cmd.zone) && SHARED_ZONES.includes(cmd.zone))) return no('No such zone.');
      const seg = hit.seg, tg = tangent(net.cubic(seg), hit.t);
      const d = (cmd.p.x - hit.pt.x) * tg.y - (cmd.p.y - hit.pt.y) * tg.x;
      const side: 1 | -1 | 0 = Math.abs(d) < net.halfWidth(seg) ? 0 : d > 0 ? 1 : -1;
      // (on the road itself: both sides, or those this player may zone)
      const sides = (side === 0 ? ([1, -1] as const) : ([side] as const)).filter((s) => (zoneOf(seg, s) ?? null) !== cmd.zone);
      // (nothing to change: said, so a click that does nothing still hears back)
      if (!sides.length) return yes(cmd.zone ? 'That side is zoned that way already.' : 'There is no zoning there to clear.');
      const ok = sides.filter((s) => mayZone(w, seg, s, who, cmd.zone));
      if (!ok.length) return no(seg.owner ? 'Someone else built that road, so zoning it is up to them. Zone your own streets, or an empty side of the roads the map started with.' : 'Someone else zoned that side of the road. Find an empty one.');
      const part = zoneStretch(net, seg, hit.t);
      // (what grows along it would be in the metro: the whole stretch, not only where it was tapped)
      const locked = metroKeeps(w, alongCurve(net.cubic(part), 20), who, !cmd.zone);
      if (locked) return no(locked);
      const was = { r: zoneOf(part, 1) ?? null, l: zoneOf(part, -1) ?? null, by: part.zoneBy ? { ...part.zoneBy } : undefined };
      // (what grew on a side stays whoever zoned it's when the zoning goes: with no owner of its own and no zoning to
      // go by, it would be nobody's, and nobody could bulldoze it. Grown, not placed: no `made`, no handPlaced.)
      const credited: Building[] = [];
      for (const s of ok) {
        setZone(part, s, cmd.zone);
        const by = (part.zoneBy ??= {}), zoner = by[sideKey(s)]?.[0];
        if (cmd.zone) by[sideKey(s)] = [who, now];
        else {
          if (zoner) for (const b of w.buildings.values()) if (!b.owner && b.access?.seg === part.id && b.access.side === s) { b.owner = zoner; credited.push(b); }
          delete by[sideKey(s)];
        }
      }
      return { ...yes(cmd.zone ? zoneNote(cmd.zone, seg.type, w.zoningRules) : 'Zoning cleared.', () => {
        if (net.segs.get(part.id) !== part) return 'That road has been changed since.';
        setZone(part, 1, was.r); setZone(part, -1, was.l);
        if (was.by) part.zoneBy = was.by; else delete part.zoneBy;
        for (const b of credited) delete b.owner;
        return null;
      }), ...(credited.length ? { resend: credited.map((b) => b.id) } : {}) };
    }
    case 'place': {
      if (!SHARED_PLACE.includes(cmd.kind)) return no('The shared world does not place that by hand.');
      const size = placeSize(cmd);
      if (!size) return no(`${KINDS[cmd.kind].name} does not come in that size.`);
      const seed = Number.isFinite(cmd.seed) ? Math.abs(cmd.seed! | 0) : undefined;
      let plan = planNear(w, cmd.kind, cmd.p, seed, size);
      // Only buildings in the way, and all of them yours (or, signed in, a guest's): they make way, as a road through them would.
      // (but not one placed by hand: that goes only when bulldozed)
      let cleared: Building[] = [], kept: string | null = null;
      // (a port on a road along the shore is judged on the ground it would fill in: see World.planAt)
      const ground = plan && !plan.ok && !plan.why && plan.b.kind === 'seaport' ? portFill(plan.b).stamps : [];
      if (plan && !plan.ok && asIfFilled(ground, () => !blocked(w.net, plan!.b, []))) {
        const c = centreOf(plan.b), reach = Math.hypot(plan.b.w, plan.b.d);
        const inWay = asIfFilled(ground, () => [...w.buildings.values()].filter((o) => Math.hypot(o.ox - c.x, o.oy - c.y) < reach + Math.hypot(o.w, o.d) && blocked(w.net, plan!.b, [o])));
        kept = keptInWay(w, inWay, who);
        if (inWay.length && !kept && inWay.every((o) => mayClearBuilding(w, o, who))) {
          for (const o of inWay) w.removeBuilding(o.id);
          cleared = inWay;
          plan = planNear(w, cmd.kind, cmd.p, seed, size);
        }
      }
      const giveBack = () => { for (const o of cleared) if (!blocked(net, o, w.buildings.values())) w.buildings.set(o.id, o); };
      if (!plan) { giveBack(); return no('Must face a street, avenue or stroad'); }
      if (!plan.ok) { giveBack(); return no(plan.why ?? kept ?? 'Blocked by a road or another lot'); }
      plan.b.owner = who;
      plan.b.made = now;
      plan.b.handPlaced = true;
      const filled = w.place(plan.b, plan.fill); // (a port on a road along the shore fills in its ground: the server sends it on)
      const b = plan.b;
      return yes(`${KINDS[cmd.kind].name} made.${cleared.length ? ` ${cleared.length} building${cleared.length > 1 ? 's' : ''} made way.` : ''}`, () => {
        if (!w.buildings.has(b.id)) return 'It is already gone.';
        w.buildings.delete(b.id);
        w.unfill(filled); // (and the water back where a port filled it in)
        giveBack();
        return null;
      });
    }
    case 'subdivide': {
      const hit = net.nearestSeg(cmd.p, 6, hasAccess);
      if (!hit) return no('Tap a street, avenue or stroad to line it with houses.');
      const seg = hit.seg, sides = ([1, -1] as const).filter((s) => mayZone(w, seg, s, who, 'res-low'));
      if (!sides.length) return no('Someone else zoned both sides of that road. Find an empty one.');
      const before = new Set(w.buildings.keys()), was = { r: zoneOf(seg, 1) ?? null, l: zoneOf(seg, -1) ?? null, by: seg.zoneBy ? { ...seg.zoneBy } : undefined };
      const n = w.subdivide(seg, sides);
      if (!n) return no('No room for houses here.');
      const built = [...w.buildings.values()].filter((b) => !before.has(b.id));
      for (const b of built) { b.owner = who; b.made = now; }
      for (const s of sides) { setZone(seg, s, 'res-low'); (seg.zoneBy ??= {})[sideKey(s)] = [who, now]; }
      return yes(`${n} houses built.`, () => {
        for (const b of built) w.buildings.delete(b.id);
        if (net.segs.get(seg.id) === seg) { setZone(seg, 1, was.r); setZone(seg, -1, was.l); if (was.by) seg.zoneBy = was.by; else delete seg.zoneBy; }
        return null;
      });
    }
    case 'route': return applyRoute(w, cmd, who);
    case 'stop': case 'bus': {
      const r = w.routes.find((x) => x.id === cmd.route);
      if (!r) return no('No such route.');
      const lock = lineLock(w, r, who);
      if (lock) return no(lock);
      const mode = modeOf(r), m = MODES[mode];
      // (a piece of a line across a border changes as the whole line does: the browser sends that as a new route, relinked)
      if (r.span && (cmd.t === 'stop' || cmd.act === 'loop' || cmd.act === 'shuttle')) return no(`${r.name} goes across a border: reload the page to change it.`);
      if (cmd.t === 'stop') {
        if (!finite(cmd.p)) return no('Tap a road.');
        const was = r.stops, err = w.editStop(r, cmd.p, !!cmd.add);
        if (err) return no(err);
        return yes(`${r.name}: ${r.stops.length} ${m.stop}s now.`, () => { if (!w.routes.includes(r)) return 'That route is already gone.'; r.stops = was; return null; });
      }
      if (cmd.act === 'loop' || cmd.act === 'shuttle') {
        const on = cmd.act === 'shuttle', err = w.setShuttle(r, on);
        if (err) return no(err);
        return yes(shapeNote(r.name, mode, on), () => { if (!w.routes.includes(r)) return 'That route is already gone.'; w.setShuttle(r, !on); return null; });
      }
      if (cmd.act === 'add') {
        if (r.buses >= SHARED_MAX_VEHICLES) return no(`${r.name} has ${SHARED_MAX_VEHICLES} ${m.many}, the most a line runs here.`);
        r.buses++;
        return yes(`${r.name}: ${r.buses} ${vehicleWord(mode, r.buses)} now.`, () => { if (!w.routes.includes(r) || r.buses <= 1) return 'That route has changed since.'; r.buses--; return null; });
      }
      if (cmd.act === 'remove') {
        if (r.buses <= 1) return no(`A ${m.line} needs at least one ${m.one}. Discontinue it instead.`);
        r.buses--;
        return yes(`${r.name}: ${r.buses} ${vehicleWord(mode, r.buses)} now.`, () => { if (!w.routes.includes(r) || r.buses >= SHARED_MAX_VEHICLES) return 'That route has changed since.'; r.buses++; return null; });
      }
      if (cmd.act !== 'delete') return no('No such change.');
      const k = w.routes.indexOf(r);
      w.removeRoute(r.id);
      return yes(`${r.name} discontinued.`, () => {
        if (w.routes.includes(r)) return null;
        w.routes.splice(Math.min(k, w.routes.length), 0, r);
        return null;
      });
    }
    case 'lanes': case 'oneway': {
      const hit = net.nearestSeg(cmd.p, 6);
      if (!hit) return no('Tap a road.');
      if (!mayClearRoad(w, hit.seg.owner, who)) return no(hit.seg.owner ? 'Only the player who built a road can change it.' : MAP_ROAD_GUEST);
      if (cmd.t === 'oneway') {
        // (as far along it as it is theirs to change: a street drawn on from the end of someone else's used to be refused whole, "Part of that
        // road is someone else's", docs/permissions-audit.md 9)
        const r = w.cycleOneWay(hit.seg.id, (s) => mayClearRoad(w, s.owner, who));
        return 'error' in r ? no(r.error) : yes(r.text, r.undo);
      }
      const ch = w.laneChange(hit.seg.id, cmd.d > 0 ? 1 : -1);
      if ('error' in ch) return no(ch.error);
      if (ch.segs.some((s) => !mayClearRoad(w, s.owner, who))) return no('Part of that road is someone else\'s, so it stays as it is.');
      ch.apply();
      return yes(`${ch.lanes} lane${ch.lanes > 1 ? 's' : ''} ${ROAD_TYPES[hit.seg.type].oneWay ? 'one way' : 'each way'} now.`, () => ch.undo());
    }
    case 'move': return moveShared(w, cmd, who);
    case 'junction': return applyJunction(w, cmd, who, now);
    case 'connect': return applyConnect(w, cmd, who, now);
    case 'restyle': {
      // A bridge you built, all of it: every piece of the crossing has to be yours.
      const s = net.segs.get(cmd.seg);
      if (!s?.bridge) return no('No bridge to rebuild there.');
      if (!known(BRIDGES, cmd.style)) return no('No such bridge.');
      // (the pieces of the crossing that are theirs: a bridge someone else's road carried on from the end of, over the last of the water, is
      // theirs and stays as it is. It used to refuse the whole of their own bridge: docs/permissions-audit.md 16)
      if (!ownWork(w, s.owner, who)) return no('Someone else built that bridge: only the player who built a bridge (or a friend in their group) can rebuild it.');
      const pieces = w.bridgeCrossing(s.id).filter((p) => ownWork(w, p.owner, who)), name = BRIDGES[cmd.style].name.toLowerCase();
      if (s.bridge === cmd.style) return no(`It is a ${name} bridge already.`);
      const was = w.restyleCrossing(pieces, cmd.style);
      return yes(`Rebuilt as a ${name} bridge.`, () => {
        if (pieces.some((p) => net.segs.get(p.id) !== p || p.bridge !== cmd.style)) return 'That bridge has been changed since.';
        for (const x of was) w.restyleBridge(x.id, x.was);
        return null;
      });
    }
    case 'rename': {
      const b = w.buildingAt(cmd.p);
      if (!b) return no('Nothing to name there.');
      if (!ownsBuilding(w, b, who)) return no('Someone else made that, so naming it is up to them.');
      const name = cleanName(cmd.name), was = b.name;
      if (name === null) return no('A name has to be text.');
      if ([...name].length > NAME_MAX) return no(`Too long: a name has up to ${NAME_MAX} letters.`);
      if (badName(name)) return no('Pick another name.');
      if (name === (was ?? '')) return yes(name ? `It is called ${name} already.` : 'It has its usual name already.');
      if (name) b.name = name; else delete b.name;
      return yes(name ? `Named ${name}.` : `${KINDS[b.kind].name}: its usual name again.`, () => {
        if (w.buildings.get(b.id) !== b) return 'It is already gone.';
        if (was) b.name = was; else delete b.name;
        return null;
      });
    }
    case 'roundabout': {
      // As in single player (World.makeRoundabout): the roads are cut back to a one-way ring. It changes every road
      // at the junction, so each has to be one you may change, as for lanes (above: mayClearRoad, your own, and signed
      // in, a guest's or the map's); and the buildings it goes through, ones you may bulldoze.
      const j = w.junctionAt(cmd.p);
      if (!j) return no('Tap a junction where three or more roads meet.');
      const lanes = cmd.lanes === 2 ? 2 : 1, name = lanes === 2 ? 'Large roundabout' : 'Roundabout';
      const plan = w.roundaboutPlan(j.id, lanes);
      if (typeof plan === 'string') return no(`${plan}.`);
      const touched = [...plan.cuts.map((c) => c.seg), ...[...plan.inside].flatMap((n) => net.segsAt(n))];
      const barred = touched.find((s) => !mayClearRoad(w, s.owner, who));
      if (barred) return no(barred.owner ? 'Someone else built one of these roads: a roundabout goes only where you may change every road meeting.' : MAP_ROAD_GUEST);
      const victims = w.roundaboutVictims(j.id, lanes);
      if (victims.some((b) => !mayClearBuilding(w, b, who))) return no(`That ${name.toLowerCase()} would go through a building someone else made. Try a smaller one, or another junction.`);
      const before = new Set(net.segs.keys());
      // (watched, for the undo: the roads as they met, and the buildings it goes through, come back)
      const reach = w.roundaboutRadius(j.id, lanes) + 150, watch = new NetWatch(net, [j.x - reach, j.y - reach, j.x + reach, j.y + reach]), b0 = new Map(w.buildings);
      const err = w.makeRoundabout(j.id, lanes);
      if (err) return no(`${err}.`);
      // The ring is theirs (the roads it was cut from keep their owners: RoadNetwork.splitSeg).
      for (const sg of net.segs.values()) if (!before.has(sg.id) && sg.type === 'ring') { sg.owner = who; sg.made = now; }
      return yes(`${name} built.${victims.length ? ` ${victims.length} building${victims.length > 1 ? 's' : ''} made way.` : ''} Traffic entering gives way to the ring.`, undoBuilt(w, watch, b0, 'Buildings have gone up along it since.'));
    }
  }
  return no('The shared world does not do that. Advanced mode (single player, on your own map) has every tool.');
}

