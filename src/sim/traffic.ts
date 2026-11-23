import { CAR_LEN, CLOCK_SCALE, DAY_START, IDM, SIM_DT } from '../config';
import { buildLaneGraph, pieceAt, projectOnPiece, type LaneGraph, type Piece } from '../net/lanes';
import { clamp } from '../net/geometry';
import { BUS_FLEET, N_FLEETS, SERVICE as SERVICES, TRUCK_FLEET } from './fleets';
import { citizenAge, citizenName, type CitizenInfo } from './citizens';
import { EDGE_REACH, isTerminalKind, Supply, TRUCK_HOURS, type Job } from './supply';
import type { SimBuilding, SimKind, SimRoute, SimStats, WorldData } from './types';
import { APARTMENT_CARS, AWAY, BUS_CAP, BUS_LEN, BUS_SPEED, ERRAND_REACH, FREE_FARE, GAP, HOLD_MAX, isWeekend, LOW_FUEL_KM, LUNCH, MERGE_GAP, METRO, MIDDAY, PARK_MISS_HALF_LIFE, REF_TRIP, RING_GAP, SERVICE, SIG, TANK_KM, OFF_TRACK, THRU_SHARE, TRAM_BIAS, TRAM_REVERSE, TRAM_CAP, TRANSFER, TRAM_LEN, TRAM_SPEED, TRANSIT_BIAS, TRAVEL, TRUCK_BAN, TRUCK_DWELL, TRUCK_IDLE, TRUCK_LEN, WAIT_MAX, WALK, WALK_SPEED, WALK_TRIP_MAX, WALK_TRIP_MIN, WEEKEND, WEEKEND_WORK } from './tuning';
import { Heap } from './heap';
import { UNSEEN, UnseenTraffic, type Looker } from './unseenTraffic';
export type { SimBuilding, SimKind, SimRoute, SimStats, WorldData } from './types';
export { isWeekend, TRUCK_LEN } from './tuning';

const PARKED = 0, DRIVING = 1, QUEUED = 2, WAITING = 3, RIDING = 4;
const HOME = -1, WORK = -2;
/** In `work`: a driver who doesn't commute (as against -1, one still to be given a job). Every test of `work` is `>= 0`. */
const NO_JOB = -2;
/** How far away a workplace is weighed at all, in metres, when looking for a job (see assignJobs). */
const JOB_REACH = 12000;
/** gateOpen results */
const OPEN = 0, BUSY = 1, FULL = 2, HELD = 3;
/**
 * What a lane of a highway or ramp that leads on to the edge after next is worth over one that only reaches the next edge (see
 * onward). It outweighs any count of cars in it: a car bound for an exit keeps to the lane that takes it there however long the
 * queue in it, rather than ride alongside in the lane beside and stop at its end to cut in (which held up the cars going straight
 * on in that lane). On roads with driveways it is only worth a little more than an emptier lane (STREET_ONWARD): there the cars
 * spread over both lanes up to a junction and sort themselves out after it, as they always have.
 */
const ONWARD = 100, STREET_ONWARD = 2;
/** How far back from a lane's start a lane change near it looks for cars on their way into the lane (see behindAt). */
const LOOK_BACK = 120;
/** How near the end of a highway lane (metres, plus 1.5 s at its speed) a car that could not move over for its exit gives up and goes on. */
const MISS_AT = 20;
/** The hardest braking (m/s²) a lane change toward the route's lane may ask of the car changing, or of the car it pulls in front of. */
const LANE_BRAKE = 4;

interface Leg {
  /** Earliest departure (absolute game seconds); 0 = as soon as the previous dwell ends. */
  at: number;
  dest: number; // building index, HOME or WORK
  dwell: number; // game seconds spent at the destination
  /** A truck's job here: 1 picks the load up, 2 drops it off (see supply.ts). */
  op?: 1 | 2;
  /** Going away from a terminal (a passenger). */
  away?: true;
}

/** A way to go by transit: a line between two stops, the time door to door and to getting off it, and the line changed to after it, if any. */
interface TransitOption {
  line: number;
  s1: number;
  s2: number;
  time: number;
  first: number;
  next: { line: number; s1: number; s2: number; time: number } | null;
}

interface Line {
  id: number;
  stops: { x: number; y: number; goals: Goal[] }[];
  /** Distance along the loop to each stop from stop 0, and the loop length (for a Line, from end to end). */
  cum: number[];
  length: number;
  buses: number;
  tram: boolean;
  /** A tram line's roads (world/trams.ts tramSegs): its trams keep to its track, off it only if there is no other way. */
  track: Set<number> | null;
  metro: boolean;
  /**
   * A subway line set to Line: trains back and forth between its first and last stations, never from the last to the
   * first. (A bus or tram Line is not one of these: it runs as a loop out to its last stop and back, see makeLine.)
   */
  shuttle: boolean;
  /** People waiting at each stop. */
  waiting: number[][];
}

interface Goal {
  edge: number;
  lane: number;
  s: number;
  penalty: number;
}

/** Where a bus on the road was, kept across a rebuild of the world (see TrafficSim.driveOn). */
type BusDrive = { piece: number; s: number; v: number; route: Int32Array | null; ri: number; destLane: number; destS: number; want: number; dwell: number };

/**
 * Fresh routes worked out in one rebuild for cars whose route an edit broke (see carryOver); past the limit, a car arrives
 * where it was going. Each is a search of the network, most of a millisecond on New York: an edit to a busy road there broke
 * a thousand routes or more, and finding them all again held the server's tick for a second. So where players say what they
 * are looking at (the server), the cars near them get a hundred and fifty, the cars nobody can see fifty (the rest mostly arrive,
 * unseen), and none once `ms` have gone: a search that finds no way (the edit cut a road) goes through the whole network, and
 * a few hundred of those took a second. That limit goes by the clock, so it is only for the server; where nobody has said (a
 * game on one machine, the tests and playtests, which must come out the same each time) there is the one limit, as there always was.
 */
export const CARRY_ROUTES = { all: 3000, seen: 150, unseen: 50, ms: 120 };

export class TrafficSim {
  g!: LaneGraph;
  buildings: SimBuilding[] = [];
  gameTime = DAY_START;
  simTime = 0;
  speedMul = 1;
  private rngState = 12345;

  // buildings
  private bLane = new Int32Array(0);
  private bS = new Float32Array(0);
  private bAltLane = new Int32Array(0);
  private bAltS = new Float32Array(0);
  private bSpace0 = new Int32Array(0);
  private bSpaceN = new Int32Array(0);
  spaceX = new Float32Array(0);
  spaceY = new Float32Array(0);
  spaceA = new Float32Array(0);
  spaceOcc = new Int32Array(0);

  // vehicles: residents' cars first, then trucks (scheduled like people, based at a loading dock), then buses
  n = 0;
  /** Residents' cars and trucks: everything with a schedule and somewhere to park. */
  nPeople = 0;
  /** Of the vehicles after nPeople, how many are buses (the rest are trams). */
  nBuses = 0;
  /** Residents' cars alone: vehicles from here up to nPeople are trucks. */
  nCars = 0;
  /** People with a car: the first nDrivers of the nCars people (the rest have none, and go by transit). */
  nDrivers = 0;
  /** Whether each person has no car (see nDrivers). */
  private noCar = new Uint8Array(0);
  /** Vehicle length (cars 4.5 m, buses 12 m). */
  private vlen = new Float32Array(0);
  /** Building where each person's car is parked (-1 while it is moving). */
  private carAt = new Int32Array(0);
  // transit
  private lines: Line[] = [];
  private routesIn: SimRoute[] = [];
  private busLine = new Int32Array(0);
  private busStop = new Int32Array(0);
  private busDwell = new Float32Array(0);
  private busPax: number[][] = [];
  private rideLine = new Int32Array(0);
  /** 1 while a rider's trip is free (a district with free transit at either end). */
  private rideFree = new Uint8Array(0);
  /** Free rides completed. */
  freeRides = 0;
  /** Each person's trips today, and how long their last one took (for following a citizen). */
  private myTrips = new Uint16Array(0);
  private myLast = new Float32Array(0);
  private keyIndex: Map<string, number> | null = null;
  /** Edges a haulage truck avoids (a district's heavy traffic ban). */
  private banned = new Uint8Array(0);
  private rideFrom = new Int32Array(0);
  private rideTo = new Int32Array(0);
  /** The line a rider changes to when they get off this one (-1: none), the stops they ride it between, and how long that leg takes from getting off. */
  private nextLine = new Int32Array(0);
  private nextFrom = new Int32Array(0);
  private nextTo = new Int32Array(0);
  private nextTime = new Float32Array(0);
  private waitStart = new Float64Array(0);
  rides = 0;
  taxis = 0;
  /** Rides per line since the world was set. */
  lineRides = new Int32Array(0);
  /** Rides per line during the current game day. */
  lineRidesToday = new Int32Array(0);
  /** Rides per line during the last whole game day, or -1 before the line has run one. */
  lineRidesDay = new Int32Array(0);
  /** Rides per line during the whole game day before that one, or -1 (how a line is trending: see ui/lineStats.ts). */
  lineRidesPrev = new Int32Array(0);
  /** Whether each line has counted the current day from its start (a line added mid-day has not). */
  private lineWholeDay = new Uint8Array(0);
  /** Route ids of the lines the daily counts above belong to. */
  private lineDayIds: number[] = [];
  /**
   * People on board each line in its busiest hour (the average over the hour): of the last game day (-1: none yet),
   * and of today so far. A line's vehicles are as full as that at the rush, not at whatever moment one looks.
   */
  lineBusyDay = new Float32Array(0);
  lineBusyToday = new Float32Array(0);
  /** This hour so far: people on board each line, summed over the samples taken (see sampleLineHour). */
  private lineHourSum = new Float64Array(0);
  private lineHourN = 0;
  private lineHour = -1;
  private key: string[] = [];
  /** Where each fleet ends in the numbering of vehicles (see fleets.ts). */
  fleetEnds: number[] = new Array(N_FLEETS).fill(0);
  /** Each vehicle's fleet (0 for cars and buses: only the ones based at a dock need telling apart). */
  private cls = new Uint8Array(0);
  /** A stable name for each vehicle (it survives the world being rebuilt; indices don't). */
  get keys(): readonly string[] {
    return this.key;
  }
  home = new Int32Array(0);
  work = new Int32Array(0);
  state = new Uint8Array(0);
  at = new Int32Array(0);
  space = new Int32Array(0);
  private homeSpace = new Int32Array(0);
  piece = new Int32Array(0);
  s = new Float32Array(0);
  v = new Float32Array(0);
  private vf = new Float32Array(0);
  /** Km left in the tank. */
  fuel = new Float32Array(0);
  /** Gas stops made because a tank ran low (stats). */
  fuelStops = 0;
  private route: (Int32Array | null)[] = [];
  private ri = new Int32Array(0);
  private dest = new Int32Array(0);
  private destLane = new Int32Array(0);
  private destS = new Float32Array(0);
  private plan = new Int32Array(0);
  private want = new Int32Array(0);
  private laneCool = new Float32Array(0);
  private departT = new Float64Array(0);
  private attempts = new Uint8Array(0);
  private stuck = new Float32Array(0);
  private legs: Leg[][] = [];
  private leg = new Int32Array(0);
  nextT = new Float64Array(0);
  private pending: ({ route: Int32Array; lane: number; s: number; goal: Goal } | null)[] = [];

  // per-piece car lists (rebuilt each step)
  private occ = new Int32Array(0);
  private pStart = new Int32Array(0);
  private order = new Int32Array(0);
  private rank = new Int32Array(0);
  /** Cars that joined a lane during this step (not yet in the sorted lists). */
  private fresh: number[] = [];
  /** For each lane piece, the junction connections into it (see behindAt); made for the graph `intoOf`. */
  private into: number[][] = [];
  private intoOf: LaneGraph | null = null;
  /** Per connection: soonest arrival (s) of a car that intends to use it, this step and last step. */
  private reqNow = new Float32Array(0);
  private reqPrev = new Float32Array(0);

  // junctions: signal state and delay statistics
  sigPhase = new Int16Array(0);
  /** 0 green, 1 amber, 2 all red */
  sigStage = new Uint8Array(0);
  private sigT = new Float32Array(0);
  /** Seconds since a car last entered the junction on green. */
  private sigIdle = new Float32Array(0);
  private jWait = new Float32Array(0);
  private jPass = new Float32Array(0);
  /** Smoothed average delay per car (s) and current queue per junction. */
  jDelay = new Float32Array(0);
  jQueue = new Float32Array(0);
  private jQueueNow = new Int32Array(0);

  // per-edge speeds
  edgeSpeed = new Float32Array(0);
  edgeVol = new Float32Array(0);
  private edgeSum = new Float64Array(0);
  private edgeCnt = new Int32Array(0);

  // stats
  private tripsToday = 0;
  private tripEma = REF_TRIP;
  private induced = 1;
  private failedParking = 0;
  private spaceHidden = new Uint8Array(0);
  /** 0 = a car space, 1 = a dock for visiting trucks, 2 = the home dock of one of the building's trucks. */
  private spaceTruck = new Uint8Array(0);
  private lastDay = -1;
  private statAcc = 0;
  lastStepMs = 0;
  metres = 0;
  /** Steps taken (staggers per-car work across steps). */
  private tick = 0;
  /** Discretionary lane changes so far (for tests and stats). */
  laneChanges = 0;
  hwMetres = 0;
  /** 1 for lane pieces on highways and ramps. */
  private tollPiece = new Uint8Array(0);
  /** Drive-through queues per building (car indices, window first) and service timers. */
  private dq: number[][] = [];
  private dqTimer = new Float32Array(0);
  /** Per car: heading for a drive-through, and seconds spent waiting to join one. */
  private thru = new Uint8Array(0);
  private holdT = new Float32Array(0);
  /** Cars that blocked the road waiting for a drive-through (stats). */
  spills = 0;
  /** Customer visits per building since the world was last set (sales tax): a shop with bare shelves sells nothing. */
  visits = new Int32Array(0);
  /**
   * Cars that arrived to find no space, per building (by id): a tally that halves every PARK_MISS_HALF_LIFE
   * game seconds, and when it was last added to. Kept by id, so edits elsewhere in the city don't wipe it.
   */
  private parkMiss = new Map<number, { n: number; at: number }>();
  /** What is in stock where, and what the trucks are doing about it (see supply.ts). */
  readonly supply = new Supply();
  /** Per vehicle: the haulage job it is on, and the load on board (truckloads). */
  private jobs: (Job | null)[] = [];
  private cargo = new Float32Array(0);
  /** Game hours not yet handed to the supply chain. */
  private supplyHours = 0;
  /** Ports, rail yards and airports with a road (indices): somewhere to go away from. */
  private terminals: number[] | null = null;
  /** The traffic nobody is near (see unseenTraffic.ts). */
  private unseen = new UnseenTraffic();
  /** Where parked vehicles were last looked through to, when they are looked through a part at a time. */
  private scanFrom = 0;

  /**
   * Who is looking, and where: traffic far from all of them is worked out less often (see unseenTraffic.ts). Empty:
   * nobody is. Null, as it starts: nobody has said, and everything is worked out in full.
   */
  setLookers(lookers: Looker[] | null): void {
    this.unseen.setLookers(lookers);
  }

  /** How much of the traffic is near someone, and how often a route was already known (profiling). */
  unseenStats(): { driving: number; near: number; routeHits: number; routeMisses: number; searchWork: number } {
    const u = this.unseen;
    let driving = 0, near = 0;
    for (let i = 0; i < this.n; i++) if (this.state[i] === DRIVING) { driving++; if (!u.active || u.near[this.piece[i]]) near++; }
    return { driving, near, routeHits: u.routeHits, routeMisses: u.routeMisses, searchWork: this.searchWork };
  }

  private rnd(): number {
    this.rngState = (this.rngState * 1664525 + 1013904223) >>> 0;
    return this.rngState / 4294967296;
  }

  // ================================================================ world setup

  setWorld(w: WorldData): void {
    // Only buildings or bus routes changed (e.g. the city grew): keep the lane graph and the traffic on it.
    const sameNet = !!this.g && w.netVersion !== undefined && w.netVersion === this.netVersion;
    this.netVersion = w.netVersion ?? -1;
    this.keepTraffic = sameNet;
    this.oldG = sameNet ? null : this.g ?? null;
    if (!sameNet) {
      this.g = buildLaneGraph(w.net);
      this.edgeCells = null;
      if (this.oldG) this.mapGraph();
    }
    const prev = this.buildings, m = matchBuildings(prev, w.buildings);
    this.buildings = w.buildings;
    const g = this.g, B = w.buildings.length;

    // ---- edges
    const ne = g.edges.length;
    if (!sameNet) {
      this.edgeSpeed = new Float32Array(ne);
      this.invVmax = 1 / Math.max(5, ...g.edges.map((e) => e.speed));
      for (let e = 0; e < ne; e++) this.edgeSpeed[e] = g.edges[e].speed;
      this.edgeSum = new Float64Array(ne);
      this.edgeCnt = new Int32Array(ne);
      this.edgeVol = new Float32Array(ne);
      this.turn = this.turnCosts();
    }

    // ---- building access lanes & spaces
    const oldLane = this.bLane, oldS = this.bS, oldAlt = this.bAltLane, oldAltS = this.bAltS, oldSpace0 = this.bSpace0;
    this.bLane = new Int32Array(B).fill(-1);
    this.bS = new Float32Array(B);
    this.bAltLane = new Int32Array(B).fill(-1);
    this.bAltS = new Float32Array(B);
    // (every building where it was and as it was: the spaces, and who is in them, stay as they are)
    if (!m.inPlace) {
      this.bSpace0 = new Int32Array(B);
      this.bSpaceN = new Int32Array(B);
      let nSpaces = 0;
      for (let b = 0; b < B; b++) { this.bSpace0[b] = nSpaces; this.bSpaceN[b] = w.buildings[b].spaces.length; nSpaces += w.buildings[b].spaces.length; }
      this.spaceX = new Float32Array(nSpaces);
      this.spaceY = new Float32Array(nSpaces);
      this.spaceA = new Float32Array(nSpaces);
      this.spaceHidden = new Uint8Array(nSpaces);
      this.spaceTruck = new Uint8Array(nSpaces);
      this.truckDocks = new Int32Array(B);
      for (let b = 0; b < B; b++) {
        const spaces = w.buildings[b].spaces, s0 = this.bSpace0[b];
        for (let k = 0; k < spaces.length; k++) {
          const sp = spaces[k], i = s0 + k;
          this.spaceX[i] = sp.x; this.spaceY[i] = sp.y; this.spaceA[i] = sp.a; this.spaceHidden[i] = sp.hidden ? 1 : 0; this.spaceTruck[i] = sp.truck ?? 0;
          if (sp.truck === 1) this.truckDocks[b]++;
        }
      }
    }
    { const index = new Map(w.buildings.map((b, k) => [b.id, k])); this.shares = w.buildings.map((b) => b.shares?.map((id) => index.get(id)!).filter((k) => k !== undefined)); }
    for (let b = 0; b < B; b++) {
      const bd = w.buildings[b];
      const a = bd.access;
      if (!a) continue;
      // Where it was on a road that hasn't changed: the same place on it (working it out again is every building, every edit).
      const o = m.from[b];
      if (o >= 0 && oldLane[o] >= 0 && sameAccess(a, prev[o].access) && this.sameAccessLanes(b, oldLane[o], oldS[o], oldAlt[o], oldAltS[o], sameNet)) continue;
      const ids = g.segEdges.get(a.seg);
      if (!ids) continue;
      const [fwd, back] = ids;
      // (a road made one-way the other way round has only its back edge)
      const mainEdge = fwd < 0 ? back : a.side === 1 || back < 0 ? fwd : back;
      const altEdge = mainEdge === fwd ? back : fwd;
      const lanesOf = (e: number) => g.edges[e].lanes;
      const main = lanesOf(mainEdge);
      // building on the right of travel → outermost lane; on the left of a one-way → innermost
      const right = fwd >= 0 && back >= 0 ? true : (mainEdge === fwd) === (a.side === 1);
      const lane = right ? main[main.length - 1] : main[0];
      this.bLane[b] = lane;
      this.bS[b] = clamp(projectOnPiece(g.pieces[lane], a.x, a.y), 3, g.pieces[lane].len - 3);
      if (altEdge >= 0) {
        const alt = lanesOf(altEdge);
        const al = alt[alt.length - 1];
        this.bAltLane[b] = al;
        this.bAltS[b] = clamp(projectOnPiece(g.pieces[al], a.x, a.y), 3, g.pieces[al].len - 3);
      }
    }
    if (!sameNet || !m.inPlace) this.anywhere = this.homesList = this.leisure = null;

    if (!sameNet) this.segTypes = new Map(w.net.segs.map((s) => [s.id, s.type]));
    const noTrucks = new Set(w.net.segs.filter((s) => s.noTrucks).map((s) => s.id));
    this.banned = new Uint8Array(ne);
    if (noTrucks.size) for (const e of g.edges) if (noTrucks.has(e.seg)) this.banned[e.id] = 1;
    this.metroArrive(Infinity); // (anyone on a subway train gets there: the world is being rebuilt)
    // ---- transit lines: found again only if the roads or the routes changed, and left running if they come out the same
    const routes = w.routes ?? [], routeKey = JSON.stringify(routes);
    let linesSame = sameNet && routeKey === this.routeKey;
    this.routeKey = routeKey;
    this.routesIn = routes;
    if (!linesSame) {
      const made = this.routesIn.map((r) => this.makeLine(r)).filter((l): l is Line => !!l);
      // (bus lines first, then tram lines: their vehicles are numbered in that order, one fleet after the other)
      // (subway lines last: they have no vehicles on the road)
      const lines = [...made.filter((l) => !l.tram && !l.metro), ...made.filter((l) => l.tram && !l.metro), ...made.filter((l) => l.metro)];
      linesSame = sameLines(this.lines, lines);
      if (linesSame) {
        lines.forEach((l, k) => { l.waiting = this.lines[k].waiting; });
        this.lines = lines;
      } else {
        this.carry = this.transitSnapshot(prev);
        this.lines.forEach((l, k) => this.rideTotals.set(l.id, this.lineRides[k] ?? 0));
        this.lines = lines;
        // (rides so far, by line: kept when the world is re-sent, which happens whenever anything is built)
        this.lineRides = Int32Array.from(this.lines, (l) => this.rideTotals.get(l.id) ?? 0);
        this.indexStops();
        this.carryLineDays();
      }
    }
    if (!m.inPlace) this.nearStops = [];
    if (!sameNet || !m.inPlace) { this.kindLists.clear(); this.terminals = null; }
    // The supply chain: rail lines run off the map where a station is near a rail link at the edge.
    const edges = (w.outside ?? []).filter((o) => o.mode === 'rail');
    const rail = this.lines.filter((l) => l.metro).map((l) => ({ stops: l.stops, length: l.length, outside: l.stops.some((s) => edges.some((o) => Math.hypot(o.x - s.x, o.y - s.y) < EDGE_REACH)) }));
    this.supply.reset(w.buildings, (b) => this.bLane[b] >= 0, rail, this.gameTime);
    // (fresh routes for cars whose old route broke: see CARRY_ROUTES)
    const looked = this.unseen.active && this.oldG !== null && this.unseen.near.length === this.oldG.pieces.length;
    this.carryBudget = looked ? CARRY_ROUTES.unseen : CARRY_ROUTES.all;
    this.carrySeen = looked ? CARRY_ROUTES.seen : 0;
    this.carryUntil = looked ? performance.now() + CARRY_ROUTES.ms : Infinity;
    this.rebuildDrivers(prev, m, linesSame, oldSpace0);
    this.supply.recount(this.jobs);
    this.visits = new Int32Array(B);
    if (!sameNet) {
      this.tollPiece = new Uint8Array(g.pieces.length);
      for (const e of g.edges) {
        const t = this.segTypes.get(e.seg);
        if (t === 'highway' || t === 'ramp') for (const l of e.lanes) this.tollPiece[l] = 1;
      }
      this.occ = new Int32Array(g.pieces.length);
      this.pStart = new Int32Array(g.pieces.length + 1);
      this.reqNow = new Float32Array(g.pieces.length).fill(Infinity);
      this.reqPrev = new Float32Array(g.pieces.length).fill(Infinity);
    }
    this.keepTraffic = false;
    // Cars carried onto the new roads pick their lanes now that occupancy arrays exist.
    for (const i of this.carried) if (this.route[i]) this.chooseWant(i);
    this.carried = [];
    this.oldG = null;
    if (sameNet) return; // signal timing and junction stats carry on
    const nj = g.junctions.length;
    this.sigPhase = new Int16Array(nj);
    this.sigStage = new Uint8Array(nj);
    this.sigT = new Float32Array(nj);
    this.sigIdle = new Float32Array(nj);
    this.jWait = new Float32Array(nj);
    this.jPass = new Float32Array(nj);
    this.jDelay = new Float32Array(nj);
    this.jQueue = new Float32Array(nj);
    this.jQueueNow = new Int32Array(nj);
  }

  /**
   * How the old lane graph's pieces and edges number in the new one (same segment, direction and lane index), and
   * which edges an edit left alone: the very same lanes (a lane's points are kept from one build to the next, see
   * buildLaneGraph) with the very same ways on. A route over those needs no looking at.
   */
  private mapGraph(): void {
    const oldG = this.oldG!, g = this.g, was = oldG.pieces, now = g.pieces;
    const pieceMap = new Int32Array(was.length).fill(-1), edgeMap = new Int32Array(oldG.edges.length).fill(-1), edgeSame = new Uint8Array(oldG.edges.length);
    for (const e of oldG.edges) {
      const ne = g.segEdges.get(e.seg)?.[e.dir] ?? -1;
      if (ne < 0) continue;
      edgeMap[e.id] = ne;
      const lanes = g.edges[ne].lanes;
      for (let k = 0; k < e.lanes.length; k++) pieceMap[e.lanes[k]] = lanes[Math.min(k, lanes.length - 1)];
    }
    for (const e of oldG.edges) {
      const ne = edgeMap[e.id];
      if (ne < 0) continue;
      let same = g.edges[ne].lanes.length === e.lanes.length && g.edges[ne].speed === e.speed;
      for (const l of e.lanes) {
        const a = was[l], b = now[pieceMap[l]];
        if (a.x !== b.x || a.speed !== b.speed || a.out.length !== b.out.length) same = false;
        // (the same path between the same lanes is the same connection: a car half way through it stays there)
        for (const c of a.out) {
          const to = pieceMap[was[c].to];
          let found = -1;
          for (const d of b.out) if (now[d].to === to && now[d].x === was[c].x && now[d].speed === was[c].speed) { found = d; break; }
          if (found < 0) same = false; else pieceMap[c] = found;
        }
      }
      edgeSame[e.id] = same ? 1 : 0;
    }
    this.pieceMap = pieceMap; this.edgeMap = edgeMap; this.edgeSame = edgeSame;
  }
  /** Old pieces and edges in the new lane graph's numbers (-1: gone), and whether each old edge is as it was: only meaningful while oldG is set. */
  private pieceMap = new Int32Array(0);
  private edgeMap = new Int32Array(0);
  private edgeSame = new Uint8Array(0);

  /** A building whose road is as it was: the same lanes under their new numbers (false if they aren't). */
  private sameAccessLanes(b: number, lane: number, s: number, alt: number, altS: number, sameNet: boolean): boolean {
    const l = sameNet ? lane : this.sameLane(lane), a = alt < 0 ? -1 : sameNet ? alt : this.sameLane(alt);
    if (l < 0 || (alt >= 0 && a < 0)) return false;
    this.bLane[b] = l; this.bS[b] = s;
    this.bAltLane[b] = a; this.bAltS[b] = altS;
    return true;
  }

  /** The new graph's lane for an old lane, if it is the same lane in the same place (else -1). */
  private sameLane(l: number): number {
    const np = this.oldG ? this.pieceMap[l] : -1;
    return np >= 0 && this.g.pieces[np].x === this.oldG!.pieces[l].x ? np : -1;
  }

  /** Does the new graph connect edge a to edge b? */
  private connects(a: number, b: number): boolean {
    const g = this.g;
    for (const l of g.edges[a].lanes) for (const c of g.pieces[l].out) if (g.pieces[g.pieces[c].to].edge === b) return true;
    return false;
  }

  /**
   * Move a vehicle on the road from the old lane graph onto the new one after a road edit: same lane on the same
   * segment, rest of its route if that still connects, otherwise a fresh route (a limited number per edit). Only a
   * route over something the edit changed has to be looked at, and only one the edit broke has to be searched for.
   */
  private carryOver(i: number, goals: Goal[]): boolean {
    const oldG = this.oldG!, route = this.route[i];
    if (!route) return false;
    let pid = this.piece[i], s = this.s[i], ri = this.ri[i];
    const op = oldG.pieces[pid];
    if (!op) return false;
    let np = this.pieceMap[pid];
    if (op.kind === 1 && np < 0) { pid = op.to; s = 0; ri++; np = this.pieceMap[pid]; } // mid-junction, and the junction changed: continue from the lane it was entering
    if (np < 0) return false;
    let P = this.g.pieces[np], ns = s;
    if (P.x !== oldG.pieces[pid].x) {
      const pt = { x: 0, y: 0, h: 0, a: 0 };
      pieceAt(oldG.pieces[pid], s, pt);
      ns = clamp(projectOnPiece(P, pt.x, pt.y), 0, Math.max(0, P.len - 0.5));
      if (Math.hypot(pieceAtXY(P, ns).x - pt.x, pieceAtXY(P, ns).y - pt.y) > 6) return false; // the road moved
    }
    const em = this.edgeMap, same = this.edgeSame;
    let goal = ri < route.length ? goals.find((go) => go.edge === em[route[route.length - 1]]) : undefined;
    let ok = !!goal && (P.kind === 1 || em[route[ri]] === P.edge);
    for (let k = ri; ok && k < route.length; k++) {
      const e = em[route[k]];
      if (e < 0 || (k > ri && !same[route[k - 1]] && !this.connects(em[route[k - 1]], e))) ok = false;
    }
    if (ok) {
      // (only this vehicle has this route: put right where it stands, and nothing left behind it in the old numbers)
      for (let k = 0; k < route.length; k++) route[k] = k < ri ? -1 : em[route[k]];
      this.ri[i] = ri;
    } else {
      if (!this.mayCarry(this.piece[i])) return false;
      if (P.kind === 1) { np = P.to; P = this.g.pieces[np]; ns = 0; }
      const r = this.findRoute([{ lane: np, s: ns, penalty: 0 }], goals, i);
      if (!r) return false;
      this.route[i] = r.route; this.ri[i] = 0;
      goal = r.goal;
    }
    this.piece[i] = np; this.s[i] = ns;
    this.destLane[i] = goal!.lane; this.destS[i] = goal!.s;
    this.want[i] = np;
    this.carried.push(i);
    return true;
  }

  /**
   * Bring the vehicles up to date with the world. Nothing is built afresh for those it doesn't touch: when the same
   * vehicles are still there they stay in the same arrays, and otherwise they keep their state in new ones (vehicles
   * come in fleets, in order of their buildings: a new building moves those after it along, a block at a time). Only
   * vehicles whose home has gone, whose building or road has gone or changed, are put anywhere new; a new building's
   * people come along here, as growth adds them. What this costs follows from what changed, not from the size of the city.
   */
  private rebuildDrivers(prev: SimBuilding[], m: BuildingMatch, linesSame: boolean, oldSpace0: Int32Array): void {
    const nOld = this.n;
    this.newcomers = [];
    if (!m.inPlace || !linesSame) {
      const v = this.numberVehicles(m, linesSame, oldSpace0);
      const newOf = new Int32Array(nOld).fill(-1);
      for (let i = 0; i < v.oldOf.length; i++) if (v.oldOf[i] >= 0) newOf[v.oldOf[i]] = i;
      this.renumber(v);
      this.placeVehicles(v.oldOf, newOf, m, linesSame, oldSpace0);
      if (!linesSame) {
        this.setupBuses();
        this.restoreTransit(newOf);
      }
    }
    if (this.oldG) {
      // Roads changed: vehicles keep driving if their lane and route still exist (or a new route is found).
      this.plan.fill(-1);
      this.pending.fill(null);
      for (let i = 0; i < this.nPeople; i++) {
        if (this.state[i] !== DRIVING || this.carryOver(i, this.goalsFor(this.dest[i]))) continue;
        // (their car gets there with them: they are where they were going)
        this.state[i] = PARKED;
        this.at[i] = this.dest[i];
        this.carAt[i] = this.dest[i];
        this.takeSpace(i, this.dest[i]);
      }
      // A bus on the road drives on from where it is, bound for the same stop. Else it resumes from the stop it last left (or is at).
      if (linesSame) for (let b = 0; b < this.n - this.nPeople; b++) {
        const i = this.nPeople + b;
        if (this.state[i] !== DRIVING || this.carryOver(i, this.busGoals(i))) continue;
        this.state[i] = PARKED;
        const stops = this.lines[this.busLine[b]].stops.length;
        if (this.busDwell[b] < 0) this.busStop[b] = (this.busStop[b] - 1 + stops) % stops;
        this.busDwell[b] = -1;
      }
    }
    this.assignJobs();
    if (this.lastDay >= 0) for (const i of this.newcomers) if (!this.legs[i].length) this.makeSchedule(i);
    this.newcomers = [];
  }
  /** People who need a day planned once they have a job or not: new here, or just found work. */
  private newcomers: number[] = [];

  /**
   * The vehicles the world has now, in order, with each one's place in the old numbering (-1: new): by the block for
   * a building that hasn't changed, by name only for one that has. (A name for every vehicle, and looking every one of
   * them up, was a good part of what each edit cost.)
   */
  private numberVehicles(m: BuildingMatch, linesSame: boolean, oldSpace0: Int32Array) {
    const B = this.buildings, was = this.key, wasHomeSpace = this.homeSpace, wasDrivers = this.bDrivers, wasCarless = this.bCarless;
    const keys: string[] = [], oldOf: number[] = [], homes: number[] = [], homeSpaces: number[] = [];
    const drivers = new Int32Array(B.length + 1), carless = new Int32Array(B.length + 1);
    /** The vehicles of a building by name, as they were. */
    const named = (o: number) => {
      const of = new Map<string, number>();
      if (o < 0) return of;
      for (let j = wasDrivers[o]; j < wasDrivers[o + 1]; j++) of.set(was[j], j);
      for (let j = wasCarless[o]; j < wasCarless[o + 1]; j++) of.set(was[j], j);
      return of;
    };
    for (let bi = 0; bi < B.length; bi++) {
      const b = B[bi], o = m.from[bi];
      drivers[bi] = keys.length;
      if (b.households <= 0) continue;
      if (m.kept[bi]) {
        const shift = this.bSpace0[bi] - oldSpace0[o];
        for (let j = wasDrivers[o]; j < wasDrivers[o + 1]; j++) {
          keys.push(was[j]); oldOf.push(j); homes.push(bi);
          homeSpaces.push(wasHomeSpace[j] < 0 ? -1 : wasHomeSpace[j] + shift);
        }
        continue;
      }
      const of = named(o);
      for (let h = 0; h < b.households; h++) {
        const cars = carsOf(b, h);
        for (let k = 0; k < cars; k++) {
          const key = `${b.id}:${h}:${k}`, slot = h * 2 + k;
          keys.push(key); oldOf.push(of.get(key) ?? -1); homes.push(bi);
          homeSpaces.push(slot < b.spaces.length ? this.bSpace0[bi] + slot : -1);
        }
      }
    }
    const nDrivers = drivers[B.length] = keys.length;
    // A household with no car living within a walk of a stop or station goes about by transit (one person: the
    // one a household with a car would send out in it). Further from a line they aren't simulated: they would only
    // ever get lifts, and a lift doesn't touch the roads.
    for (let bi = 0; bi < B.length; bi++) {
      const b = B[bi], o = m.from[bi];
      carless[bi] = keys.length;
      if (b.households <= 0) continue;
      if (m.kept[bi] && linesSame) {
        for (let j = wasCarless[o]; j < wasCarless[o + 1]; j++) { keys.push(was[j]); oldOf.push(j); homes.push(bi); homeSpaces.push(-1); }
        continue;
      }
      if (!this.stopsNear(bi).length) continue;
      const of = named(o);
      for (let h = 0; h < b.households; h++) {
        if (carsOf(b, h)) continue;
        const key = `${b.id}:${h}:0`;
        keys.push(key); oldOf.push(of.get(key) ?? -1); homes.push(bi); homeSpaces.push(-1);
      }
    }
    const nCars = carless[B.length] = keys.length;
    // Trucks: one for each home dock, parked there overnight.
    // (haulage trucks, then each service's vehicles: one fleet after another, see fleets.ts)
    const oldTrucks = new Map<string, number>();
    for (let j = this.nCars; j < this.nPeople; j++) oldTrucks.set(was[j], j);
    const docks: number[][] = [];
    for (let f = TRUCK_FLEET; f < BUS_FLEET; f++) docks.push([]);
    for (let bi = 0; bi < B.length; bi++) {
      const spaces = B[bi].spaces;
      for (let k = 0; k < spaces.length; k++) if (spaces[k].truck === 2) docks[(SERVICES[B[bi].kind]?.fleet ?? TRUCK_FLEET) - TRUCK_FLEET].push(bi, k);
    }
    const ends = [nCars], fleet: number[] = [];
    for (let f = TRUCK_FLEET; f < BUS_FLEET; f++) {
      const list = docks[f - TRUCK_FLEET];
      for (let q = 0; q < list.length; q += 2) {
        const bi = list[q], k = list[q + 1], key = `truck:${B[bi].id}:${k}`;
        keys.push(key); oldOf.push(oldTrucks.get(key) ?? -1); homes.push(bi); homeSpaces.push(this.bSpace0[bi] + k); fleet.push(f);
      }
      ends.push(keys.length);
    }
    const nPeople = keys.length, oldBuses = new Map<string, number>();
    for (let j = this.nPeople; j < this.n; j++) oldBuses.set(was[j], j);
    for (const l of this.lines) for (let k = 0; k < (l.metro ? 0 : l.buses); k++) {
      const key = `${l.tram ? 'tram' : 'bus'}:${l.id}:${k}`;
      keys.push(key); oldOf.push(oldBuses.get(key) ?? -1); homes.push(-1); homeSpaces.push(-1);
    }
    return { keys, oldOf: Int32Array.from(oldOf), homes, homeSpaces, drivers, carless, nDrivers, nCars, nPeople, ends, fleet };
  }
  /** Per building, where its drivers and its people with no car start in the numbering of vehicles (one more entry than there are buildings). */
  private bDrivers = new Int32Array(1);
  private bCarless = new Int32Array(1);

  /** Put the vehicles in their new order, each keeping what it had. When that is the order they are in, nothing moves at all. */
  private renumber(v: ReturnType<TrafficSim['numberVehicles']>): void {
    const n = v.keys.length, oldOf = v.oldOf;
    let same = n === this.n;
    for (let i = 0; same && i < n; i++) same = oldOf[i] === i;
    const { nCars, nDrivers, nPeople } = v;
    this.nCars = nCars;
    this.nDrivers = nDrivers;
    this.nPeople = nPeople;
    this.n = n;
    this.nBuses = this.lines.reduce((m, l) => m + (l.tram ? 0 : l.buses), 0);
    this.fleetEnds = [...v.ends, nPeople + this.nBuses, n];
    this.bDrivers = v.drivers;
    this.bCarless = v.carless;
    this.home = Int32Array.from(v.homes);
    this.homeSpace = Int32Array.from(v.homeSpaces);
    this.cls = new Uint8Array(n);
    v.fleet.forEach((f, k) => { this.cls[nCars + k] = f; });
    this.noCar = new Uint8Array(n).fill(1, nDrivers, nCars);
    if (same) return;
    this.renumberedFrom = this.key;
    this.renumberedOldOf = oldOf;
    this.unseen.renumber(v.keys, oldOf);
    this.key = v.keys;
    this.keyIndex = null;
    this.order = new Int32Array(n);
    this.rank = new Int32Array(n);
    // (runs of vehicles whose order hasn't changed: most of them, in a few long runs)
    const runs: number[] = [];
    for (let i = 0; i < n;) {
      if (oldOf[i] < 0) { i++; continue; }
      let j = i + 1;
      while (j < n && oldOf[j] === oldOf[j - 1] + 1) j++;
      runs.push(i, oldOf[i], j - i);
      i = j;
    }
    const carry = <A extends Int32Array | Float32Array | Float64Array | Uint8Array | Uint16Array>(from: A, to: A): A => {
      for (let r = 0; r < runs.length; r += 3) to.set(from.subarray(runs[r + 1], runs[r + 1] + runs[r + 2]) as never, runs[r]);
      return to;
    };
    const carryList = <T,>(from: T[], blank: T): T[] => {
      const to = new Array<T>(n).fill(blank);
      for (let r = 0; r < runs.length; r += 3) for (let k = 0; k < runs[r + 2]; k++) to[runs[r] + k] = from[runs[r + 1] + k];
      return to;
    };
    this.work = carry(this.work, new Int32Array(n).fill(-1));
    this.state = carry(this.state, new Uint8Array(n));
    this.at = carry(this.at, new Int32Array(n));
    this.space = carry(this.space, new Int32Array(n).fill(-1));
    this.piece = carry(this.piece, new Int32Array(n).fill(-1));
    this.s = carry(this.s, new Float32Array(n));
    this.v = carry(this.v, new Float32Array(n));
    this.vf = carry(this.vf, new Float32Array(n));
    this.fuel = carry(this.fuel, new Float32Array(n));
    this.ri = carry(this.ri, new Int32Array(n));
    this.dest = carry(this.dest, new Int32Array(n).fill(-1));
    this.destLane = carry(this.destLane, new Int32Array(n).fill(-1));
    this.destS = carry(this.destS, new Float32Array(n));
    this.plan = carry(this.plan, new Int32Array(n).fill(-1));
    this.want = carry(this.want, new Int32Array(n).fill(-1));
    this.laneCool = carry(this.laneCool, new Float32Array(n));
    this.departT = carry(this.departT, new Float64Array(n));
    this.attempts = carry(this.attempts, new Uint8Array(n));
    this.stuck = carry(this.stuck, new Float32Array(n));
    this.leg = carry(this.leg, new Int32Array(n));
    this.nextT = carry(this.nextT, new Float64Array(n));
    this.thru = carry(this.thru, new Uint8Array(n));
    this.holdT = carry(this.holdT, new Float32Array(n));
    this.vlen = carry(this.vlen, new Float32Array(n).fill(CAR_LEN));
    this.carAt = carry(this.carAt, new Int32Array(n).fill(-1));
    this.rideLine = carry(this.rideLine, new Int32Array(n).fill(-1));
    this.rideFree = carry(this.rideFree, new Uint8Array(n));
    this.myTrips = carry(this.myTrips, new Uint16Array(n));
    this.myLast = carry(this.myLast, new Float32Array(n));
    this.rideFrom = carry(this.rideFrom, new Int32Array(n));
    this.rideTo = carry(this.rideTo, new Int32Array(n));
    this.nextLine = carry(this.nextLine, new Int32Array(n).fill(-1));
    this.nextFrom = carry(this.nextFrom, new Int32Array(n));
    this.nextTo = carry(this.nextTo, new Int32Array(n));
    this.nextTime = carry(this.nextTime, new Float32Array(n));
    this.waitStart = carry(this.waitStart, new Float64Array(n));
    this.cargo = carry(this.cargo, new Float32Array(n));
    this.route = carryList<Int32Array | null>(this.route, null);
    this.legs = carryList<Leg[]>(this.legs, []);
    this.pending = carryList<TrafficSim['pending'][number]>(this.pending, null);
    this.jobs = carryList<Job | null>(this.jobs, null);
  }
  /** The numbering before the last change of it, for carrying what was last drawn over to the new one (see writePositions). */
  private renumberedFrom: string[] = [];
  private renumberedOldOf = new Int32Array(0);

  /**
   * After the buildings or the vehicles changed: set the newcomers up, put each building number the others hold into
   * the new numbering, and find a place for anyone whose building has gone or changed (cars stay in the spaces they
   * had otherwise). Those who were on their way to a building that has gone are sent home.
   */
  private placeVehicles(oldOf: Int32Array, newOf: Int32Array, m: BuildingMatch, linesSame: boolean, oldSpace0: Int32Array): void {
    const B = this.buildings, to = m.to, nPeople = this.nPeople, nCars = this.nCars;
    // Each old space's number now (-1: its building has gone or changed), and who is in it.
    const oldOcc = this.spaceOcc, spaceTo = new Int32Array(oldOcc.length).fill(-1), occ = new Int32Array(this.spaceX.length).fill(-1);
    for (let b = 0; b < B.length; b++) {
      if (!m.kept[b]) continue;
      const o = m.from[b], from = oldSpace0[o], s0 = this.bSpace0[b];
      for (let k = 0; k < this.bSpaceN[b]; k++) {
        spaceTo[from + k] = s0 + k;
        const c = oldOcc[from + k];
        if (c >= 0) occ[s0 + k] = newOf[c];
      }
    }
    this.spaceOcc = occ;
    const seat: number[] = [];
    for (let i = 0; i < nPeople; i++) {
      if (i >= nCars) this.vlen[i] = this.cls[i] > TRUCK_FLEET ? SERVICES[B[this.home[i]].kind]!.len : TRUCK_LEN;
      if (oldOf[i] < 0) {
        this.vf[i] = i >= nCars ? 0.8 + this.rnd() * 0.1 : 0.9 + this.rnd() * 0.2; // trucks keep below the limit
        this.fuel[i] = LOW_FUEL_KM + this.rnd() * (TANK_KM - LOW_FUEL_KM);
        this.at[i] = this.home[i];
        this.legs[i] = [];
        this.nextT[i] = this.gameTime + this.rnd() * 600;
        this.newcomers.push(i);
        if (this.noCar[i]) continue;
        this.carAt[i] = this.home[i];
        seat.push(i);
        continue;
      }
      const gone = m.moved && this.at[i] >= 0 && to[this.at[i]] < 0;
      if (m.moved) {
        // (a driver with no workplace, or one who doesn't commute, stays as they are)
        if (this.work[i] >= 0) this.work[i] = to[this.work[i]];
        // (the rest of the day's plan names buildings by their place in the old list: move each to its place in the
        // new one, and send anyone bound for a building that has gone back home instead)
        // (a truck bound for a building that has gone drops that part of its job: see dispatch)
        const legs = this.legs[i];
        for (let k = 0; k < legs.length; k++) {
          const l = legs[k];
          if (l.dest < 0) continue;
          const d = to[l.dest];
          if (d >= 0) l.dest = d; else legs[k] = { at: l.at, dest: HOME, dwell: l.dwell };
        }
        this.dest[i] = this.dest[i] >= 0 ? to[this.dest[i]] : -1;
        this.carAt[i] = this.carAt[i] >= 0 ? to[this.carAt[i]] : -1;
        const where = this.at[i] >= 0 ? to[this.at[i]] : -1;
        this.at[i] = where >= 0 ? where : this.home[i];
      }
      const st = this.state[i];
      // Their lines have changed (restoreTransit puts those it can back), or the place they are going has gone.
      if (st === WAITING || st === RIDING) {
        if (!linesSame || this.dest[i] < 0) { this.state[i] = PARKED; this.rideLine[i] = -1; this.nextLine[i] = -1; this.rideFree[i] = 0; }
      } else if (st === DRIVING) {
        if (this.dest[i] >= 0) continue; // (it keeps driving)
        this.state[i] = PARKED;
        this.at[i] = this.home[i];
      } else if (st === QUEUED) {
        if (!gone) continue; // (it keeps its place in the queue)
        this.state[i] = PARKED;
        this.thru[i] = 0;
      }
      if (this.noCar[i]) { this.space[i] = -1; this.carAt[i] = -1; continue; }
      // The car stays where it was parked (bus riders left theirs behind).
      if (this.carAt[i] < 0) { this.carAt[i] = this.at[i]; this.space[i] = -1; seat.push(i); continue; }
      if (this.space[i] < 0) continue;
      const sp = spaceTo[this.space[i]];
      this.space[i] = sp;
      if (sp < 0) seat.push(i);
    }
    for (const i of seat) this.takeSpace(i, this.carAt[i]);
    // Drive-through queues, and everyone on transit (if the lines are the same), in the new numbers.
    const dq = this.dq, timers = this.dqTimer;
    this.dq = B.map(() => []);
    this.dqTimer = new Float32Array(B.length);
    for (let o = 0; o < dq.length; o++) {
      const b = to[o];
      if (b < 0) continue;
      this.dqTimer[b] = timers[o];
      for (const p of dq[o]) { const q = newOf[p]; if (q >= 0 && this.state[q] === QUEUED) this.dq[b].push(q); }
    }
    if (m.moved) this.pending.fill(null); // (a route out, maybe to somewhere that has gone: it looks again)
    if (!linesSame) return;
    const still = (list: number[], state: number) => {
      const out: number[] = [];
      for (const p of list) { const q = newOf[p]; if (q >= 0 && this.state[q] === state) out.push(q); }
      return out;
    };
    for (const l of this.lines) l.waiting = l.waiting.map((w) => still(w, WAITING));
    this.busPax = this.busPax.map((pax) => still(pax, RIDING));
  }
  private netVersion = -1;
  private keepTraffic = false;
  /** The lane graph before a road edit, while drivers are moved onto the new one. */
  private oldG: LaneGraph | null = null;
  private carried: number[] = [];
  private carryBudget = 0;
  /** Of the fresh routes, those left for cars near a player (see CARRY_ROUTES). */
  private carrySeen = 0;
  /** When the fresh routes stop, whatever is left of the limits (the server only: see CARRY_ROUTES). */
  private carryUntil = Infinity;
  /** May a car on this piece of the old roads have a fresh route now (or, past the limit, arrive)? */
  private mayCarry(oldPiece: number): boolean {
    if (performance.now() > this.carryUntil) return false;
    if (this.carrySeen > 0 && this.unseen.near[oldPiece]) { this.carrySeen--; return true; }
    return this.carryBudget-- > 0;
  }
  private segTypes = new Map<number, string>();
  /** What the routes were when the lines were last made from them (see setWorld). */
  private routeKey = '';

  /** The edges (their outside lanes, for stops: not highways or ramps) with points in each grid square, in order of edge. */
  private edgeCells: Map<number, number[]> | null = null;
  /** The edges a stop at (x, y) might snap to, in order of edge: every edge with a lane point within 25 m, and some further off. */
  private edgesNear(x: number, y: number): number[] {
    const g = this.g, C = 64;
    // (a lane's points are 2 m apart: every eighth is close enough, as a square is much wider than that and the reach)
    const cell = (cx: number, cy: number) => cx * 100_000 + cy;
    if (!this.edgeCells) {
      const cells = this.edgeCells = new Map<number, number[]>();
      for (const e of g.edges) {
        const t = this.segTypes.get(e.seg);
        if (t === 'highway' || t === 'ramp') continue;
        const p = g.pieces[e.lanes[e.lanes.length - 1]], last = p.x.length - 1;
        let was = NaN;
        for (let k = 0; k <= last + 7; k += 8) {
          const q = Math.min(k, last), c = cell(Math.floor(p.x[q] / C), Math.floor(p.y[q] / C));
          if (c === was) continue;
          was = c;
          const list = cells.get(c);
          if (!list) cells.set(c, [e.id]);
          else if (list[list.length - 1] !== e.id) list.push(e.id);
        }
      }
    }
    const cx = Math.floor(x / C), cy = Math.floor(y / C), near: number[] = [];
    for (let gx = -1; gx <= 1; gx++) for (let gy = -1; gy <= 1; gy++) {
      const list = this.edgeCells.get(cell(cx + gx, cy + gy));
      if (list) for (const e of list) near.push(e);
    }
    near.sort((a, b) => a - b);
    return near.filter((e, k) => k === 0 || e !== near[k - 1]);
  }

  /** Snap a line's stops onto the street network (either direction, outside lane). */
  private makeLine(r: SimRoute): Line | null {
    const g = this.g;
    const stops: Line['stops'] = [];
    // (a bus or tram Line: run as the loop out to its last stop and back, calling at those between both ways)
    for (const st of r.shuttle && !r.metro ? outAndBack(r.stops) : r.stops) {
      if (r.metro) { stops.push({ x: st.x, y: st.y, goals: [] }); continue; } // (a station needs no road: the trains run underground)
      let bestD = Infinity;
      const cands: { goal: Goal; d: number }[] = [];
      for (const id of this.edgesNear(st.x, st.y)) {
        const e = g.edges[id];
        const lane = e.lanes[e.lanes.length - 1], p = g.pieces[lane];
        const sAt = projectOnPiece(p, st.x, st.y);
        const k = Math.min(p.x.length - 1, Math.round(sAt / 2));
        const d = Math.hypot(p.x[k] - st.x, p.y[k] - st.y);
        if (d > 25) continue;
        cands.push({ goal: { edge: e.id, lane, s: clamp(sAt, 2, p.len - 2), penalty: 0 }, d });
        bestD = Math.min(bestD, d);
      }
      let goals = cands.filter((c) => c.d < bestD + 8).map((c) => c.goal);
      // (a tram stops on its track: not on a road across it, where a stop stands at a junction)
      const track = r.tram && !r.metro && r.track ? new Set(r.track) : null, on = track ? goals.filter((go) => track.has(g.edges[go.edge].seg)) : [];
      if (on.length) goals = on;
      if (goals.length) stops.push({ x: st.x, y: st.y, goals });
    }
    if (stops.length < 2) return null;
    const cum = [0];
    // (buses and trams follow the streets, about a quarter further than the crow flies; a subway's tunnels run nearly straight)
    const detour = r.metro ? 1.05 : 1.25;
    for (let k = 1; k <= stops.length; k++) cum.push(cum[k - 1] + Math.hypot(stops[k % stops.length].x - stops[k - 1].x, stops[k % stops.length].y - stops[k - 1].y) * detour);
    // (a Line ends at its last station: no leg back to the first, so its length is end to end)
    const shuttle = !!r.metro && !r.rail && !!r.shuttle;
    return { id: r.id, stops, cum, length: cum[shuttle ? stops.length - 1 : stops.length], buses: Math.max(1, r.buses), tram: !!r.tram, track: r.tram && !r.metro && r.track ? new Set(r.track) : null, metro: !!r.metro, shuttle, waiting: stops.map(() => []) };
  }

  /** Transit state keyed by stable ids, so buses and riders survive a world rebuild. */
  private carry: ReturnType<TrafficSim['transitSnapshot']> | null = null;

  private transitSnapshot(prev: SimBuilding[]) {
    // (people by their numbers as they stand now, and places by building id)
    const bus = new Map<string, { stop: number; stops: number; pax: number[]; drive: BusDrive | null }>();
    const riders = new Map<number, { line: number; stops: number; from: number; to: number; dest: number; riding: boolean; departT: number; waitStart: number; next: { line: number; stops: number; from: number; to: number; time: number } | null }>();
    for (let b = 0; b < this.n - this.nPeople; b++) {
      const l = this.lines[this.busLine[b]], i = this.nPeople + b;
      if (!l) continue;
      // (where a bus on the road is, so it drives on rather than going back to the stop it last left)
      const drive = this.state[i] === DRIVING ? { piece: this.piece[i], s: this.s[i], v: this.v[i], route: this.route[i], ri: this.ri[i], destLane: this.destLane[i], destS: this.destS[i], want: this.want[i], dwell: this.busDwell[b] } : null;
      bus.set(this.key[i], { stop: this.busStop[b], stops: l.stops.length, pax: this.busPax[b], drive });
    }
    for (let i = 0; i < this.nPeople; i++) {
      if (this.state[i] !== WAITING && this.state[i] !== RIDING) continue;
      if (this.lines[this.rideLine[i]]?.metro) continue;
      const l = this.lines[this.rideLine[i]];
      if (!l) continue;
      const nl = this.lines[this.nextLine[i]];
      riders.set(i, { line: l.id, stops: l.stops.length, from: this.rideFrom[i], to: this.rideTo[i], dest: prev[this.dest[i]]?.id ?? -1, riding: this.state[i] === RIDING, departT: this.departT[i], waitStart: this.waitStart[i], next: nl ? { line: nl.id, stops: nl.stops.length, from: this.nextFrom[i], to: this.nextTo[i], time: this.nextTime[i] } : null });
    }
    return { bus, riders };
  }

  private restoreTransit(newOf: Int32Array): void {
    const c = this.carry;
    this.carry = null;
    if (!c || !this.lines.length) return;
    const idToIndex = new Map(this.buildings.map((b, i) => [b.id, i]));
    const lineIndex = new Map(this.lines.map((l, k) => [l.id, k]));
    // (a line they meant to change to that has gone or changed: they get there anyway, as a subway rider does in a rebuild)
    const keepNext = (p: number, n: { line: number; stops: number; from: number; to: number; time: number } | null) => {
      const li = n ? lineIndex.get(n.line) : undefined;
      if (!n || li === undefined || this.lines[li].stops.length !== n.stops) return;
      this.nextLine[p] = li; this.nextFrom[p] = n.from; this.nextTo[p] = n.to; this.nextTime[p] = n.time;
    };
    for (let b = 0; b < this.n - this.nPeople; b++) {
      const was = c.bus.get(this.key[this.nPeople + b]);
      const l = this.lines[this.busLine[b]];
      if (!was || was.stops !== l.stops.length) continue;
      // A bus on the road drives on from where it is (the world is re-sent every few seconds online: sent back to
      // the stop it last left each time, it might never reach the next one). Else it resumes from the stop it last left.
      if (!this.driveOn(this.nPeople + b, was)) this.busStop[b] = (was.stop - 1 + l.stops.length) % l.stops.length;
      for (const wasP of was.pax) {
        const p = newOf[wasP], r = c.riders.get(wasP);
        const dest = r ? idToIndex.get(r.dest) : undefined;
        if (p < 0 || !r || dest === undefined) continue;
        this.state[p] = RIDING; this.rideLine[p] = this.busLine[b]; this.rideFrom[p] = r.from; this.rideTo[p] = r.to; this.dest[p] = dest;
        this.departT[p] = r.departT;
        keepNext(p, r.next);
        this.busPax[b].push(p);
      }
    }
    for (const [wasP, r] of c.riders) {
      if (r.riding) continue;
      const p = newOf[wasP], li = lineIndex.get(r.line), dest = idToIndex.get(r.dest);
      if (p < 0 || li === undefined || dest === undefined || this.lines[li].stops.length !== r.stops) continue;
      this.state[p] = WAITING; this.rideLine[p] = li; this.rideFrom[p] = r.from; this.rideTo[p] = r.to; this.dest[p] = dest;
      // (still waiting since they came to the stop: so they give up in time if no bus comes)
      this.departT[p] = r.departT; this.waitStart[p] = r.waitStart;
      keepNext(p, r.next);
      this.lines[li].waiting[r.from].push(p);
    }
  }

  /** Put a bus back on the road where it was, bound for the same stop: false if it wasn't driving or its lane has gone. */
  private driveOn(i: number, was: { stop: number; drive: BusDrive | null }): boolean {
    const d = was.drive, b = i - this.nPeople;
    if (!d || !d.route) return false;
    this.busStop[b] = was.stop;
    if (this.keepTraffic) {
      // Same roads: exactly where it was.
      this.piece[i] = d.piece; this.s[i] = d.s; this.v[i] = d.v;
      this.route[i] = d.route; this.ri[i] = d.ri; this.destLane[i] = d.destLane; this.destS[i] = d.destS; this.want[i] = d.want;
    } else {
      if (d.dwell >= 0) return true; // (at a stop when the roads changed: it pulls out from there)
      // Roads changed: the same lane on the new roads, and a fresh route to its stop (a limited number per edit).
      const oldG = this.oldG, op = oldG?.pieces[d.piece];
      if (!oldG || !op || this.carryBudget-- <= 0) return false;
      const np = this.pieceMap[op.kind === 1 ? op.to : d.piece];
      if (np < 0) return false;
      const pt = { x: 0, y: 0, h: 0, a: 0 };
      pieceAt(oldG.pieces[op.kind === 1 ? op.to : d.piece], op.kind === 1 ? 0 : d.s, pt);
      const P = this.g.pieces[np], ns = clamp(projectOnPiece(P, pt.x, pt.y), 0, Math.max(0, P.len - 0.5));
      const r = this.findRoute([{ lane: np, s: ns, penalty: 0 }], this.busGoals(i), i);
      if (!r) return false;
      this.piece[i] = np; this.s[i] = ns; this.v[i] = d.v;
      this.route[i] = r.route; this.ri[i] = 0; this.destLane[i] = r.goal.lane; this.destS[i] = r.goal.s; this.want[i] = np;
      this.carried.push(i); // (picks its lane once the new occupancy arrays exist)
    }
    this.state[i] = DRIVING;
    this.busDwell[b] = d.dwell;
    return true;
  }

  /** Buses start spread around their line, waiting to pull out. */
  private setupBuses(): void {
    const nBus = this.n - this.nPeople;
    this.busLine = new Int32Array(nBus);
    this.busStop = new Int32Array(nBus);
    this.busDwell = new Float32Array(nBus).fill(-1);
    this.busPax = Array.from({ length: nBus }, () => []);
    let b = 0;
    this.lines.forEach((l, li) => {
      for (let k = 0; k < (l.metro ? 0 : l.buses); k++, b++) {
        const i = this.nPeople + b;
        this.busLine[b] = li;
        this.busStop[b] = Math.floor((k * l.stops.length) / l.buses);
        this.state[i] = PARKED;
        this.vlen[i] = l.tram ? TRAM_LEN : BUS_LEN;
        this.vf[i] = 0.85;
        this.legs[i] = [];
        this.nextT[i] = Infinity;
        this.at[i] = -1;
      }
    });
  }

  /** Give job-less drivers a workplace, weighted by jobs and distance. */
  private assignJobs(): void {
    const B = this.buildings;
    const free = B.map((b) => b.jobs);
    for (let i = 0; i < this.nCars; i++) if (this.work[i] >= 0) free[this.work[i]]--;
    const workplaces = B.map((_, i) => i).filter((i) => B[i].jobs > 0 && this.bLane[i] >= 0);
    // Only the workplaces with jobs still free are weighed (a full one weighed nothing anyway): a short list in a city
    // short of jobs, where the drivers who found none last time ask again at every rebuild. (Every driver weighed
    // every workplace in the city, with an exp and a hypot each: most of a rebuild's time in a big city.)
    let open = workplaces.filter((j) => free[j] > 0);
    // Each driver weighs the workplaces as before (free jobs, less with distance), but the distances are worked out once for
    // each home, not once for each driver: a home's drivers come one after another, and the draws come out of a Fenwick tree
    // that is put right as each job is taken. (Each driver weighed every workplace, an exp and a hypot each: New York's first
    // rebuild after waking spent 10 s here, and Jeorjiya's, 433k vehicles, over three minutes, with players waiting to join.)
    let near = new Float64Array(0), tree = new Float64Array(0), n = 0, top = 1, home = -1, ox = new Float64Array(0), oy = new Float64Array(0);
    for (let i = 0; i < this.nCars; i++) {
      if (this.work[i] === NO_JOB || (this.work[i] >= 0 && this.bLane[this.work[i]] >= 0)) continue;
      this.work[i] = -1;
      // Not everyone commutes: decided once, when the driver first needs a job (decided again at every rebuild, as it
      // was, nearly everyone came to commute in the end).
      if (this.rnd() < 0.15) { this.work[i] = NO_JOB; continue; }
      if (this.home[i] !== home) {
        // Another home: the weights from here. (Workplaces filled by the homes before: out of the list.)
        home = this.home[i];
        if (open.some((j) => free[j] <= 0) || ox.length !== open.length) {
          open = open.filter((j) => free[j] > 0);
          // (where they are, side by side: read for every workplace at every home)
          ox = Float64Array.from(open, (j) => B[j].x); oy = Float64Array.from(open, (j) => B[j].y);
        }
        n = open.length;
        if (near.length < n) { near = new Float64Array(n); tree = new Float64Array(n + 1); }
        const h = B[home], hx = h.x, hy = h.y, gate = !!h.gate;
        // (a workplace further than JOB_REACH weighs under 2e-6 of one next door: not worked out, unless nothing is nearer)
        for (let reach = JOB_REACH; ; reach = Infinity) {
          let any = false;
          tree.fill(0, 0, n + 1);
          for (let k = 0; k < n; k++) {
            const j = open[k], dx = ox[k] - hx, dy = oy[k] - hy;
            near[k] = (gate && j === home) || dx > reach || dx < -reach || dy > reach || dy < -reach ? 0 : Math.exp(-Math.sqrt(dx * dx + dy * dy) / 900); // most people work fairly close to home
            tree[k + 1] = free[j] * near[k];
            if (near[k] > 0) any = true;
          }
          if (any || reach === Infinity) break;
        }
        // (the tree built in place: each node passes its sum up to its parent)
        for (let x = 1; x <= n; x++) { const p = x + (x & -x); if (p <= n) tree[p] += tree[x]; }
        top = 1;
        while (top * 2 <= n) top *= 2;
      }
      if (!n) continue;
      let total = 0;
      for (let x = n; x > 0; x -= x & -x) total += tree[x];
      if (total <= 0) continue;
      // The workplace the draw lands in: the first whose running total reaches it.
      let r = this.rnd() * total, at = 0;
      for (let step = top; step > 0; step >>= 1) {
        const nx = at + step;
        if (nx <= n && tree[nx] < r) { at = nx; r -= tree[nx]; }
      }
      // (rounding can land it past the last workplace with any weight: the last with weight it is)
      let k = Math.min(at, n - 1);
      while (k > 0 && free[open[k]] * near[k] <= 0) k--;
      const j = open[k];
      if (free[j] * near[k] <= 0) continue;
      this.work[i] = j;
      this.newcomers.push(i);
      free[j]--;
      // (one job fewer there: its weight goes down by one job's worth, to nothing when it is full)
      for (let x = k + 1; x <= n; x += x & -x) tree[x] -= near[k];
    }
  }

  private takeSpace(i: number, b: number): boolean {
    if (b === this.home[i]) {
      this.space[i] = this.homeSpace[i];
      if (this.space[i] >= 0) this.spaceOcc[this.space[i]] = i;
      return true;
    }
    const s0 = this.bSpace0[b], n = this.bSpaceN[b];
    // (failing that, a car park next door: see below)
    // Trucks take visitor docks, cars take car spaces. A service vehicle on a call takes a car space if one is free,
    // and stops at the door if not (it is not there to park).
    // (a haulage truck at a place with no loading dock, a corner shop say, delivers at the door)
    const service = this.cls[i] > TRUCK_FLEET || (this.cls[i] === TRUCK_FLEET && !this.truckDocks[b]);
    if (!n) { this.space[i] = -1; return service || (this.cls[i] !== TRUCK_FLEET && this.shared(i, b)); }
    const want = this.cls[i] === TRUCK_FLEET ? 1 : 0;
    const start = (this.rnd() * n) | 0;
    for (let k = 0; k < n; k++) {
      const sp = s0 + ((start + k) % n);
      if (this.spaceOcc[sp] < 0 && this.spaceTruck[sp] === want) { this.spaceOcc[sp] = i; this.space[i] = sp; return true; }
    }
    this.space[i] = -1;
    return service || (want === 0 && this.shared(i, b));
  }

  /** A space in a car park next to building b (its own being full or none): the car parks there, and its driver walks over. */
  private shared(i: number, b: number): boolean {
    for (const lot of this.shares[b] ?? []) {
      const s0 = this.bSpace0[lot], n = this.bSpaceN[lot], start = (this.rnd() * n) | 0;
      for (let k = 0; k < n; k++) {
        const sp = s0 + ((start + k) % n);
        if (this.spaceOcc[sp] < 0 && this.spaceTruck[sp] === 0) { this.spaceOcc[sp] = i; this.space[i] = sp; this.visits[lot]++; return true; }
      }
    }
    return false;
  }
  /** Per building, the car parks next door (indices). */
  private shares: (number[] | undefined)[] = [];

  private freeSpace(i: number): void {
    if (this.space[i] >= 0 && this.spaceOcc[this.space[i]] === i) this.spaceOcc[this.space[i]] = -1;
    this.space[i] = -1;
  }

  // ================================================================ schedules

  /** Reachable buildings of a kind (shops count as strip-mall shopping). */
  private kindLists = new Map<SimKind, number[]>();
  private ofKind(kind: SimKind): number[] {
    let l = this.kindLists.get(kind);
    if (!l) {
      l = [];
      this.buildings.forEach((b, j) => { if ((b.kind === kind || (kind === 'strip' && (b.kind === 'shops' || b.kind === 'storefront'))) && this.bLane[j] >= 0) l!.push(j); });
      this.kindLists.set(kind, l);
    }
    return l;
  }

  private pickErrand(i: number): number {
    const B = this.buildings, h = B[this.home[i]];
    const r = this.rnd();
    const kind: SimKind = r < 0.45 ? 'megamart' : r < 0.65 ? 'strip' : r < 0.88 ? 'burger' : 'gas';
    const opts: number[] = [], wts: number[] = [];
    let total = 0;
    for (const j of this.ofKind(kind)) {
      const b = B[j];
      if (Math.hypot(b.x - h.x, b.y - h.y) > ERRAND_REACH) continue;
      const w = Math.exp(-Math.hypot(b.x - h.x, b.y - h.y) / (900 * this.induced));
      opts.push(j); wts.push(w); total += w;
    }
    if (!opts.length) return -1;
    let x = this.rnd() * total;
    for (let k = 0; k < opts.length; k++) { x -= wts[k]; if (x <= 0) return opts[k]; }
    return opts[opts.length - 1];
  }

  /** Visiting truck docks per building (a truck at a building without any delivers at the door). */
  private truckDocks = new Int32Array(0);

  /** A haulage truck's day: home first if it is out, then its first trip once the day's work starts (see dispatch). */
  private truckSchedule(i: number): Leg[] {
    const legs: Leg[] = [];
    if (this.at[i] !== this.home[i]) legs.push({ at: 0, dest: HOME, dwell: 20 * 60 });
    return legs;
  }

  /**
   * A truck at home with nothing left to do takes the next job the supply chain has for it (supply.ts): load up
   * here and deliver, or drive out, load up and bring it back. A truck that couldn't finish its last job brings
   * the load home. Returns false when there is nothing to move (it looks again a little later).
   */
  private dispatch(i: number): boolean {
    const old = this.jobs[i];
    if (old) {
      this.supply.cancel(old);
      if (this.cargo[i] > 0) this.supply.restock(this.home[i], old.g, this.cargo[i]);
      this.jobs[i] = null;
      this.cargo[i] = 0;
    }
    const hod = (this.gameTime % 86400) / 3600;
    if (hod < TRUCK_HOURS[0] || hod >= TRUCK_HOURS[1] || this.at[i] !== this.home[i]) return false;
    const j = this.supply.job(this.home[i]);
    if (!j) return false;
    const home = this.buildings[this.home[i]], dwell = () => (TRUCK_DWELL[0] + this.rnd() * (TRUCK_DWELL[1] - TRUCK_DWELL[0])) * 60;
    const index = (id: number) => (id === home.id ? this.home[i] : this.buildings.findIndex((b) => b.id === id));
    this.jobs[i] = j;
    if (j.src === home.id) {
      this.cargo[i] = this.supply.pickUp(j);
      this.legs[i] = [{ at: this.gameTime + dwell(), dest: index(j.dst), dwell: dwell(), op: 2 }, { at: 0, dest: HOME, dwell: 10 * 60 }];
    } else this.legs[i] = [{ at: this.gameTime, dest: index(j.src), dwell: dwell(), op: 1 }, { at: 0, dest: HOME, dwell: dwell(), op: 2 }];
    this.leg[i] = 0;
    this.nextT[i] = this.legs[i][0].at;
    return true;
  }

  /** A truck has got to building b on leg L: it picks up or drops off there, if that is where its job says. */
  private haul(i: number, b: number, L: Leg | undefined): void {
    const j = this.jobs[i];
    if (!L?.op || !j) return;
    const id = this.buildings[b].id;
    if (L.op === 1 && id === j.src && !j.loaded) this.cargo[i] = this.supply.pickUp(j);
    else if (L.op === 2 && id === j.dst && j.loaded) {
      this.supply.dropOff(j, this.cargo[i]);
      this.cargo[i] = 0;
      this.jobs[i] = null;
    }
  }

  /** A customer at building b: counted for sales only if there was something on the shelves. */
  private visit(b: number): void {
    if (this.supply.sell(b)) this.visits[b]++;
  }

  private hasTerminals(): boolean {
    const B = this.buildings;
    return (this.terminals ??= B.map((_, j) => j).filter((j) => isTerminalKind(B[j].kind) && this.bLane[j] >= 0)).length > 0;
  }

  /** Somewhere to go away from: a terminal, the nearer ones more often. -1 if there are none. */
  private pickTerminal(i: number): number {
    const B = this.buildings, h = B[this.home[i]];
    const list = (this.terminals ??= B.map((_, j) => j).filter((j) => isTerminalKind(B[j].kind) && this.bLane[j] >= 0));
    if (!list.length) return -1;
    let total = 0;
    const w = list.map((j) => { const x = (B[j].kind === 'airport' ? 2 : 1) * Math.exp(-Math.hypot(B[j].x - h.x, B[j].y - h.y) / 5000); total += x; return x; });
    let r = this.rnd() * total;
    for (let k = 0; k < list.length; k++) { r -= w[k]; if (r <= 0) return list[k]; }
    return list[list.length - 1];
  }

  /**
   * A service vehicle's day, by what it is. Garbage trucks do rounds of the houses and come back to tip; police
   * cars patrol from place to place all day; fire engines and ambulances go out on calls and return; a hearse
   * collects from a home or the hospital and brings them to the cemetery.
   */
  private serviceSchedule(i: number): Leg[] {
    const B = this.buildings, H = 3600, me = this.home[i], home = B[me], f = this.cls[i];
    const legs: Leg[] = [];
    if (this.at[i] !== me) legs.push({ at: 0, dest: HOME, dwell: 10 * 60 });
    this.anywhere ??= B.map((_, j) => j).filter((j) => this.bLane[j] >= 0);
    this.homesList ??= this.anywhere.filter((j) => B[j].households > 0);
    const any = this.anywhere.filter((j) => j !== me), homes = this.homesList;
    // Somewhere to go, nearer places more often (`reach` metres is where it starts to tail off).
    const pick = (from: number[], reach: number): number => {
      if (!from.length) return -1;
      let total = 0;
      const w = from.map((j) => { const x = Math.exp(-Math.hypot(B[j].x - home.x, B[j].y - home.y) / reach); total += x; return x; });
      let r = this.rnd() * total;
      for (let q = 0; q < from.length; q++) { r -= w[q]; if (r <= 0) return from[q]; }
      return from[from.length - 1];
    };
    const day0 = Math.floor(this.gameTime / 86400) * 86400, min = (a: number, b: number) => (a + this.rnd() * (b - a)) * 60;
    const calls = (n: number, from: number, to: number) => Array.from({ length: n }, () => day0 + (from + this.rnd() * (to - from)) * H).sort((a, b) => a - b);
    if (f === 2) { // garbage: two rounds of the houses, tipping at the landfill after each
      let t = day0 + (5.5 + this.rnd() * 2) * H;
      for (let round = 0; round < 2 && homes.length; round++, t += (4 + this.rnd()) * H) {
        for (let k = 0; k < 7; k++) legs.push({ at: k ? 0 : t, dest: pick(homes, 2500), dwell: min(1.5, 3) });
        legs.push({ at: 0, dest: HOME, dwell: min(25, 45) });
      }
    } else if (f === 3) { // police: on patrol round the clock, back at the station now and then
      for (let k = 0; k < 16 && any.length; k++) {
        if (k % 4 === 3) legs.push({ at: 0, dest: HOME, dwell: min(15, 30) });
        else legs.push({ at: k ? 0 : day0 + this.rnd() * 2 * H, dest: pick(any, 4000), dwell: min(5, 20) });
      }
      legs.push({ at: 0, dest: HOME, dwell: min(20, 40) });
    } else if (f === 4) { // fire: a few calls a day, anywhere
      for (const t of calls(3, 6, 23)) if (any.length) legs.push({ at: t, dest: pick(any, 5000), dwell: min(20, 40) }, { at: 0, dest: HOME, dwell: min(20, 30) });
    } else if (f === 5) { // ambulance: to someone's home and back to the hospital, day and night
      for (const t of calls(6, 0, 24)) if (homes.length) legs.push({ at: t, dest: pick(homes, 5000), dwell: min(6, 10) }, { at: 0, dest: HOME, dwell: min(10, 20) });
    } else { // hearse: from the hospital, or a home, to the cemetery
      const hospitals = this.ofKind('hospital');
      for (const t of calls(2, 9, 16)) {
        const from = hospitals.length && this.rnd() < 0.5 ? hospitals[(this.rnd() * hospitals.length) | 0] : pick(homes, 6000);
        if (from >= 0) legs.push({ at: t, dest: from, dwell: min(15, 25) }, { at: 0, dest: HOME, dwell: min(40, 60) });
      }
    }
    return legs.filter((l) => l.dest !== -1);
  }
  private anywhere: number[] | null = null;
  private homesList: number[] | null = null;

  private makeSchedule(i: number): void {
    const day0 = Math.floor(this.gameTime / 86400) * 86400;
    const H = 3600, f = this.induced;
    if (i >= this.nCars) {
      const truck = this.cls[i] === TRUCK_FLEET, legs = truck ? this.truckSchedule(i) : this.serviceSchedule(i);
      this.legs[i] = legs;
      this.leg[i] = 0;
      // (a haulage truck with nothing to do yet looks for work when the day's starts: see dispatch)
      this.nextT[i] = legs.length ? Math.max(legs[0].at, this.gameTime) : truck ? Math.max(this.gameTime, day0 + (TRUCK_HOURS[0] + this.rnd()) * H) : Infinity;
      return;
    }
    const legs: Leg[] = [];
    const gauss = () => (this.rnd() + this.rnd() + this.rnd() - 1.5) * 1.4;
    if (this.at[i] !== this.home[i]) legs.push({ at: 0, dest: HOME, dwell: 0 });
    // Coming in across a border (world/gates.ts): these stand for everyone beyond it, so they come and go all day.
    if (this.buildings[this.home[i]].gate && this.work[i] >= 0) {
      for (let at = Math.max(this.gameTime, day0) + this.rnd() * 0.2 * H; at < day0 + 24 * H; at += (0.15 + 0.35 * this.rnd()) * H) {
        legs.push({ at, dest: WORK, dwell: (2 + this.rnd() * 5) * 60 }, { at: 0, dest: HOME, dwell: 0 });
      }
      this.legs[i] = legs;
      this.leg[i] = 0;
      this.nextT[i] = legs.length ? Math.max(legs[0].at, this.gameTime) : Infinity;
      return;
    }
    const weekend = isWeekend(this.gameTime), working = this.work[i] >= 0 && (!weekend || WEEKEND_WORK.has(this.buildings[this.work[i]].kind));
    // Now and then someone goes away for the day, on business or not: drives to the airport, the port or the rail
    // yard, leaves the car there, and comes back in the evening.
    const away = this.hasTerminals() && this.rnd() < TRAVEL * f ? this.pickTerminal(i) : -1;
    if (away >= 0) {
      legs.push({ at: day0 + (6 + this.rnd() * 6) * H, dest: away, dwell: (AWAY[0] + this.rnd() * (AWAY[1] - AWAY[0])) * H, away: true }, { at: 0, dest: HOME, dwell: 0 });
    } else if (weekend && !working) {
      // A day off: perhaps the shops in the morning, then out somewhere for the afternoon.
      if (this.rnd() < 0.35 * f) {
        const errand = this.pickErrand(i);
        if (errand >= 0) legs.push({ at: day0 + (8.5 + this.rnd() * 2) * H, dest: errand, dwell: 30 * 60 }, { at: 0, dest: HOME, dwell: 0 });
      }
      const fun = this.rnd() < WEEKEND.out * f ? this.pickLeisure(i) : -1;
      if (fun >= 0) {
        const kind = this.buildings[fun].kind, [a, b] = WEEKEND.stay[kind] ?? [60, 120];
        const at = kind === 'stadium' ? WEEKEND.kickoff - 0.2 - this.rnd() * 1.3 : kind === 'cinema' ? 12 + this.rnd() * 7 : 10.5 + this.rnd() * 5.5;
        const dwell = kind === 'stadium' ? (WEEKEND.kickoff + 2 + this.rnd() * 0.5 - at) * H : (a + this.rnd() * (b - a)) * 60;
        legs.push({ at: day0 + at * H, dest: fun, dwell }, { at: 0, dest: HOME, dwell: 0 });
      }
    } else if (this.work[i] >= 0) {
      // Most work office hours; about one in six works a late shift, so somebody is always on the way somewhere.
      const late = hashInt(i * 53 + 11) % 6 === 0;
      const ws = late ? (10 + (hashInt(i * 17 + 3) % 1000) / 250) * H : clamp(7.6 * H + gauss() * 1.6 * H, 5 * H, 11 * H);
      legs.push({ at: day0 + ws, dest: WORK, dwell: 0 });
      // The middle of the working day: lunch out (a burger if there is one, else anywhere that sells things),
      // or an errand in work time.
      if (this.rnd() < MIDDAY.lunch * f) {
        const burger = this.pickErrandOfKind(i, 'burger'), food = burger >= 0 ? burger : this.pickErrand(i);
        if (food >= 0) {
          legs.push({ at: day0 + Math.max(ws + 1.5 * H, (LUNCH[0] + this.rnd() * (LUNCH[1] - LUNCH[0])) * H), dest: food, dwell: 15 * 60 });
          legs.push({ at: 0, dest: WORK, dwell: 0 });
        }
      } else if (this.rnd() < MIDDAY.errand * f) {
        const errand = this.pickErrand(i);
        if (errand >= 0) {
          legs.push({ at: day0 + ws + (1.5 + this.rnd() * 5) * H, dest: errand, dwell: 20 * 60 });
          legs.push({ at: 0, dest: WORK, dwell: 0 });
        }
      }
      const we = ws + 8.5 * H + gauss() * 0.4 * H;
      const errand = this.rnd() < 0.4 * f ? this.pickErrand(i) : -1;
      if (errand >= 0) {
        legs.push({ at: day0 + we, dest: errand, dwell: 25 * 60 });
        legs.push({ at: 0, dest: HOME, dwell: 0 });
      } else legs.push({ at: day0 + we, dest: HOME, dwell: 0 });
    } else if (this.rnd() < MIDDAY.home * f) {
      // At home all day: out once, and often a second time, any time between breakfast and the school run.
      const first = (9 + this.rnd() * 4) * H;
      for (const at of this.rnd() < MIDDAY.again ? [first, first + (2 + this.rnd() * 2.5) * H] : [first]) {
        const errand = this.pickErrand(i);
        if (errand < 0) break;
        legs.push({ at: day0 + at, dest: errand, dwell: 40 * 60 });
        legs.push({ at: 0, dest: HOME, dwell: 0 });
      }
    }
    if (this.rnd() < 0.2 * f) {
      const errand = this.pickErrand(i);
      if (errand >= 0) {
        legs.push({ at: day0 + (18.5 + this.rnd() * 2) * H, dest: errand, dwell: 30 * 60 });
        legs.push({ at: 0, dest: HOME, dwell: 0 });
      }
    }
    this.legs[i] = legs;
    this.leg[i] = 0;
    this.nextT[i] = legs.length ? Math.max(legs[0].at, this.gameTime) : Infinity;
  }

  /** Closest building of a kind to building `from` (straight-line). */
  private nearestOfKind(from: number, kind: SimKind): number {
    const B = this.buildings, f = B[from];
    let best = -1, bd = Infinity;
    for (const j of this.ofKind(kind)) {
      const d = Math.hypot(B[j].x - f.x, B[j].y - f.y);
      if (d < bd) { bd = d; best = j; }
    }
    return best;
  }

  /** Somewhere to spend a day off: a leisure place with room to park, the bigger draws and the nearer ones more often. */
  private pickLeisure(i: number): number {
    const B = this.buildings, h = B[this.home[i]];
    this.leisure ??= B.map((_, j) => j).filter((j) => WEEKEND.pull[B[j].kind] && this.bLane[j] >= 0 && this.bSpaceN[j] > 0);
    let total = 0;
    const wts = this.leisure.map((j) => { const w = WEEKEND.pull[B[j].kind]! * Math.exp(-Math.hypot(B[j].x - h.x, B[j].y - h.y) / WEEKEND.reach); total += w; return w; });
    let x = this.rnd() * total;
    for (let k = 0; k < wts.length; k++) { x -= wts[k]; if (x <= 0) return this.leisure[k]; }
    return this.leisure.length ? this.leisure[this.leisure.length - 1] : -1;
  }
  private leisure: number[] | null = null;

  private pickErrandOfKind(i: number, kind: SimKind): number {
    const B = this.buildings, w = this.work[i] >= 0 ? B[this.work[i]] : B[this.home[i]];
    let best = -1, bd = Infinity;
    for (const j of this.ofKind(kind)) {
      const d = Math.hypot(B[j].x - w.x, B[j].y - w.y) * (0.7 + this.rnd() * 0.6);
      if (d < bd) { bd = d; best = j; }
    }
    return bd > ERRAND_REACH ? -1 : best;
  }

  private resolveDest(i: number, d: number): number {
    return d === HOME ? this.home[i] : d === WORK ? this.work[i] : d;
  }

  // ================================================================ routing

  /**
   * Projected seconds to drive `len` metres of edge e and through its junction into its k-th way out: the
   * time at the speed traffic is doing there now, or the empty-road time plus what the junction costs
   * (lights, a stop, giving way, slowing for the turn), whichever is longer. Queues show up in the first;
   * the second is what a quiet road with a light every block is really worth.
   */
  private legCost(e: number, k: number, len: number): number {
    return Math.max(len / Math.max(1.5, this.edgeSpeed[e]), len / this.g.edges[e].speed + this.turn[e][k]);
  }

  /** What each junction movement costs on an empty road, per edge and way out (seconds). */
  private turnCosts(): Float32Array[] {
    const g = this.g, P = g.pieces, lose = 1 / IDM.a + 1 / IDM.b, oldG = this.oldG;
    // An edge an edit left alone, at a junction that is as it was, costs what it did.
    const kept: (Float32Array | undefined)[] = new Array(g.edges.length);
    if (oldG) {
      const was = new Map(oldG.junctions.map((j) => [j.node, j])), now = new Map(g.junctions.map((j) => [j.node, j]));
      for (const e of oldG.edges) {
        const a = was.get(e.to), b = now.get(e.to);
        if (this.edgeSame[e.id] && a && b && a.control === b.control && a.phases === b.phases && a.conns.length === b.conns.length) kept[this.edgeMap[e.id]] = this.turn[e.id];
      }
    }
    return g.edges.map((ed) => {
      const had = kept[ed.id];
      if (had) return had;
      const out = new Float32Array(ed.out.length).fill(Infinity);
      for (const l of ed.lanes) for (const c of P[l].out) {
        const conn = P[c], to = g.edges[P[conn.to].edge], k = ed.out.indexOf(to.id), J = g.junctions[conn.junction];
        if (k < 0) continue;
        // Slowing from v to u and picking up again loses (v - u)^2 / 2v (1/a + 1/b) seconds against carrying straight on.
        const v = Math.min(ed.speed, to.speed), slow = (u: number) => ((Math.max(0, v - u) ** 2) / (2 * v)) * lose;
        let t = conn.len / Math.max(1.5, conn.speed) + slow(conn.speed);
        if (J.control === 'signal') {
          // (red for the other phases' share of the cycle: the average wait, and the stop, for those who meet it)
          const n = Math.max(2, J.phases), red = (n - 1) / n, cycle = n * ((SIG.minGreen + SIG.maxGreen) / 3 + SIG.amber + SIG.allRed);
          t += (red * red * cycle) / 2 + red * (slow(0) - slow(conn.speed));
        } else if (J.control === 'stop') t += slow(0) - slow(conn.speed) + 2;
        else if (conn.conflicts.some((o) => P[o].prio > conn.prio)) t += conn.merge ? MERGE_GAP / 2 : GAP; // giving way
        out[k] = Math.min(out[k], t);
      }
      return out.map((t) => (t === Infinity ? 2 : t));
    });
  }
  private turn: Float32Array[] = [];

  /** A* from (lane, s) starts to any goal; returns the edge sequence and the chosen start/goal. */
  private findRoute(starts: { lane: number; s: number; penalty: number }[], goals: Goal[], vehicle = -1): { route: Int32Array; start: number; goal: Goal } | null {
    const g = this.g, edges = g.edges, ne = edges.length;
    // A haulage truck counts extra time against roads under a heavy traffic ban (delivering there, it still goes in).
    const banned = vehicle >= this.nCars && vehicle < this.nPeople && this.cls[vehicle] === TRUCK_FLEET && this.banned.length === ne ? this.banned : null;
    // A tram keeps to its line's track (where its rails are drawn): roads off it cost an hour.
    const track = vehicle >= this.nPeople ? this.lines[this.busLine[vehicle - this.nPeople]]?.track ?? null : null;
    if (!goals.length || !starts.length) return null;
    const gx = g.pieces[goals[0].lane].x[0], gy = g.pieces[goals[0].lane].y[0];
    // Search arrays are reused between calls; a stamp marks which entries belong to this search.
    if (this.aBest.length !== ne) { this.aBest = new Float64Array(ne); this.aParent = new Int32Array(ne); this.aStart = new Int32Array(ne); this.aStamp = new Uint32Array(ne); this.aGen = 0; }
    const stamp = ++this.aGen;
    const best = this.aBest, parent = this.aParent, startOf = this.aStart, seen = this.aStamp;
    const heap = this.aHeap;
    heap.clear();
    this.searches++;
    let bestTotal = Infinity, bestGoal: Goal | null = null, bestEnd = -1, bestStart = -1;
    const goalByEdge = new Map<number, Goal[]>();
    for (const go of goals) (goalByEdge.get(go.edge) ?? goalByEdge.set(go.edge, []).get(go.edge)!).push(go);

    for (let k = 0; k < starts.length; k++) {
      const st = starts[k], e = g.pieces[st.lane].edge;
      const sp = Math.max(1.5, this.edgeSpeed[e]);
      // Goal on the same edge, ahead of us.
      for (const go of goalByEdge.get(e) ?? []) {
        if (go.s > st.s + 1) {
          const c = (go.s - st.s) / sp + go.penalty + st.penalty;
          if (c < bestTotal) { bestTotal = c; bestGoal = go; bestEnd = -2 - k; bestStart = k; }
        }
      }
      const out = edges[e].out;
      for (let j = 0; j < out.length; j++) {
        const e2 = out[j], c = this.legCost(e, j, edges[e].len - st.s) + st.penalty + (banned && banned[e2] ? TRUCK_BAN : 0) + (track && !track.has(edges[e2].seg) ? OFF_TRACK : 0);
        if (seen[e2] !== stamp || c < best[e2]) { seen[e2] = stamp; best[e2] = c; parent[e2] = -2 - k; startOf[e2] = k; heap.push(c + this.h(e2, gx, gy), e2); }
      }
    }
    while (heap.size) {
      if (heap.peekKey() >= bestTotal) break;
      const e = heap.pop();
      this.searchWork++;
      const ge = best[e];
      for (const go of goalByEdge.get(e) ?? []) {
        const c = ge + go.s / Math.max(1.5, this.edgeSpeed[e]) + go.penalty;
        if (c < bestTotal) { bestTotal = c; bestGoal = go; bestEnd = e; bestStart = startOf[e]; }
      }
      const out = edges[e].out;
      for (let j = 0; j < out.length; j++) {
        const e2 = out[j], through = ge + this.legCost(e, j, edges[e].len) + (banned && banned[e2] ? TRUCK_BAN : 0) + (track && !track.has(edges[e2].seg) ? OFF_TRACK : 0);
        if (seen[e2] !== stamp || through < best[e2]) { seen[e2] = stamp; best[e2] = through; parent[e2] = e; startOf[e2] = startOf[e]; heap.push(through + this.h(e2, gx, gy), e2); }
      }
    }
    if (!bestGoal) return null;
    const goal: Goal = bestGoal;
    const startLane = starts[bestStart].lane;
    const startEdge = g.pieces[startLane].edge;
    if (bestEnd <= -2) return { route: Int32Array.of(startEdge), start: bestStart, goal };
    const rev: number[] = [];
    for (let e = bestEnd; e >= 0; e = parent[e]) rev.push(e);
    rev.push(startEdge);
    return { route: Int32Array.from(rev.reverse()), start: bestStart, goal };
  }

  /** A* heuristic: straight-line time at the fastest speed anywhere on the network (admissible). */
  private h(e: number, gx: number, gy: number): number {
    const ed = this.g.edges[e], p = this.g.pieces[ed.lanes[0]];
    const dx = p.x[0] - gx, dy = p.y[0] - gy;
    return Math.sqrt(dx * dx + dy * dy) * this.invVmax;
  }
  private invVmax = 1 / 32;
  private aBest = new Float64Array(0);
  private aParent = new Int32Array(0);
  private aStart = new Int32Array(0);
  private aStamp = new Uint32Array(0);
  private aGen = 0;
  private aHeap = new Heap();
  private rerouteBudget = 0;
  /** Route searches so far (profiling). */
  searches = 0;
  /** Junctions those searches looked at. */
  private searchWork = 0;

  /**
   * The way between two buildings, for a departure: with people looking on, one found a moment ago between the same
   * two roads, if there is one. (A trip along one road depends on which way along it, so that isn't kept.)
   */
  private routeFor(i: number, from: number, dest: number) {
    const starts = this.startsFor(from), goals = this.goalsFor(dest), u = this.unseen, P = this.g.pieces;
    if (!u.active || !starts.length || !goals.length) return this.findRoute(starts, goals, i);
    for (const st of starts) for (const go of goals) if (P[st.lane].edge === go.edge) return this.findRoute(starts, goals, i);
    // (a haulage truck has roads it keeps off: see findRoute)
    const key = (starts[0].lane * 4194304 + goals[0].lane) * 2 + (i >= this.nCars && i < this.nPeople && this.cls[i] === TRUCK_FLEET ? 1 : 0);
    const had = u.route(key);
    if (had && had.start < starts.length && had.goal < goals.length) return { route: had.route.slice(), start: had.start, goal: goals[had.goal] };
    const r = this.findRoute(starts, goals, i);
    if (r) u.keepRoute(key, { route: r.route.slice(), start: r.start, goal: goals.indexOf(r.goal) }); // (copies: a road edit puts a vehicle's own route right in place, see carryOver)
    return r;
  }

  private goalsFor(b: number): Goal[] {
    const goals: Goal[] = [];
    if (this.bLane[b] >= 0) goals.push({ edge: this.g.pieces[this.bLane[b]].edge, lane: this.bLane[b], s: this.bS[b], penalty: 0 });
    if (this.bAltLane[b] >= 0) goals.push({ edge: this.g.pieces[this.bAltLane[b]].edge, lane: this.bAltLane[b], s: this.bAltS[b], penalty: 12 });
    return goals;
  }

  private startsFor(b: number) {
    const st: { lane: number; s: number; penalty: number }[] = [];
    if (this.bLane[b] >= 0) st.push({ lane: this.bLane[b], s: this.bS[b], penalty: 0 });
    if (this.bAltLane[b] >= 0) st.push({ lane: this.bAltLane[b], s: this.bAltS[b], penalty: 12 });
    return st;
  }

  // ================================================================ lanes

  /** Lanes of the current edge that lead toward the next edges of the route. */
  private chooseWant(i: number): void {
    const route = this.route[i]!;
    const ri = this.ri[i];
    const g = this.g, e = route[ri];
    if (ri === route.length - 1) { this.want[i] = this.destLane[i]; return; }
    let bestLane = -1, bestScore = -Infinity;
    const tram = this.isTram(i);
    for (const l of g.edges[e].lanes) {
      let score = this.onward(i, l);
      if (score === -Infinity) continue;
      // (a tram keeps to the lane its rails are laid in: the outside one, unless the way on is only from another, see world/trams.ts tramTrack)
      if (tram) score += g.pieces[l].lane * 0.01;
      else {
        score -= this.occ[l] * 0.15; // spread across equivalent lanes
        if (l === this.piece[i]) score += 0.3;
      }
      if (score > bestScore) { bestScore = score; bestLane = l; }
    }
    this.want[i] = bestLane >= 0 ? bestLane : this.piece[i];
  }

  /**
   * How well lane `l` of the car's edge serves its route: -Infinity if it has no way on to the next edge, else 1, and more for a
   * way on into a lane of the next edge that goes on to the edge after (ONWARD on a highway: the lane for the exit ahead) or, where the next
   * edge is the last, into the lane the car stops in (a little: it can change lanes on that edge as it goes along).
   */
  private onward(i: number, l: number): number {
    const route = this.route[i]!, ri = this.ri[i], g = this.g;
    if (ri >= route.length - 1) return l === this.destLane[i] ? 3 : 1;
    const next = route[ri + 1], next2 = ri + 2 < route.length ? route[ri + 2] : -1;
    const lastNext = ri + 1 === route.length - 1;
    const bonus = g.edges[g.pieces[l].edge].access ? STREET_ONWARD : ONWARD;
    let score = -Infinity;
    for (const c of g.pieces[l].out) {
      const tgt = g.pieces[g.pieces[c].to];
      if (tgt.edge !== next) continue;
      let sc = 1;
      if (lastNext) sc += tgt.id === this.destLane[i] ? 2 : 0;
      else if (next2 >= 0 && tgt.out.some((c2) => g.pieces[g.pieces[c2].to].edge === next2)) sc += bonus;
      if (sc > score) score = sc;
    }
    return score;
  }

  /** The connection from lane `l` toward the route's next edge, preferring good onward lanes. */
  private chooseConn(i: number, l: number): number {
    const route = this.route[i]!, ri = this.ri[i], g = this.g;
    if (ri >= route.length - 1) return -1;
    const next = route[ri + 1], next2 = ri + 2 < route.length ? route[ri + 2] : -1;
    const lastNext = ri + 1 === route.length - 1, tram = this.isTram(i);
    let best = -1, bs = -Infinity;
    for (const c of g.pieces[l].out) {
      const tgt = g.pieces[g.pieces[c].to];
      if (tgt.edge !== next) continue;
      let sc = 0;
      if (lastNext) sc += tgt.id === this.destLane[i] ? 2 : 0;
      else if (next2 >= 0 && tgt.out.some((c2) => g.pieces[g.pieces[c2].to].edge === next2)) sc += g.edges[next].access ? STREET_ONWARD : ONWARD; // (on a highway, however full)
      sc += tram ? tgt.lane * 0.01 : -this.occ[tgt.id] * 0.1; // (a tram: into the outside lane, where its rails go)
      if (sc > bs) { bs = sc; best = c; }
    }
    return best;
  }

  /**
   * May a car `toEnd` metres before connection c, at speed v, enter it now?
   * HELD: red light, stop sign, or yielding to a higher-priority car on its way.
   * BUSY: a conflicting movement is in the junction. FULL: no room after it.
   */
  private gateOpen(c: number, toEnd: number, v: number): number {
    const g = this.g, p = g.pieces[c];
    const j = g.junctions[p.junction];
    if (j.control === 'signal') {
      const stage = this.sigStage[p.junction];
      if (this.sigPhase[p.junction] !== p.phase || stage === 2) return HELD;
      // Amber: stop if you comfortably can.
      if (stage === 1 && toEnd > (v * v) / (2 * 4) + 1) return HELD;
    } else if (j.control === 'stop' && (toEnd > 3 || v > 1.5)) return HELD;
    const gap = p.merge ? MERGE_GAP : p.ringEntry ? RING_GAP : GAP;
    for (const k of p.conflicts) {
      if (this.occ[k] === 0) continue;
      if (g.pieces[k].to !== p.to) return BUSY; // crossing paths: wait until the junction is clear
      // Merging into the same lane: only the last car on the other path matters, and only if it is close.
      const listed = this.pStart[k + 1] - this.pStart[k];
      if (listed < this.occ[k]) return BUSY; // a car just entered it this step
      const last = this.order[this.pStart[k + 1] - 1];
      if (this.piece[last] !== k || (g.pieces[k].len - this.s[last]) / Math.max(1, this.v[last]) < gap) return BUSY;
    }
    for (const k of p.conflicts) if (g.pieces[k].prio > p.prio && this.reqPrev[k] < gap) return HELD;
    const tgt = p.to, cnt = this.pStart[tgt + 1] - this.pStart[tgt];
    if (cnt > 0) {
      const last = this.order[this.pStart[tgt + 1] - 1];
      if (this.piece[last] === tgt && this.s[last] < this.vlen[last] / 2 + CAR_LEN / 2 + 2) return FULL;
    }
    return OPEN;
  }

  /** Actuated signals: hold green while cars keep coming, switch when another phase is waiting. */
  private updateSignals(dt: number): void {
    const u = this.unseen;
    if (!u.active) { for (let j = 0; j < this.g.junctions.length; j++) this.updateSignal(j, dt); return; }
    for (const due of [u.nearJunctions, u.farJunctions[this.tick % UNSEEN.every]]) {
      for (let q = 0; q < due.length; q++) { const j = due[q]; this.updateSignal(j, this.simTime - u.signalLast[j]); u.signalLast[j] = this.simTime; }
    }
  }

  private updateSignal(j: number, dt: number): void {
    const P = this.g.pieces, J = this.g.junctions[j];
    if (J.control !== 'signal') return;
    this.sigT[j] += dt;
    this.sigIdle[j] += dt;
    const t = this.sigT[j], stage = this.sigStage[j], ph = this.sigPhase[j];
    if (stage === 1) { if (t >= SIG.amber) { this.sigStage[j] = 2; this.sigT[j] = 0; } return; }
    if (stage === 2) {
      if (t < SIG.allRed) return;
      // Next phase with demand (or simply the next one).
      let next = (ph + 1) % J.phases;
      for (let k = 1; k <= J.phases; k++) {
        const q = (ph + k) % J.phases;
        if (J.conns.some((c) => P[c].phase === q && this.reqNow[c] < 30)) { next = q; break; }
      }
      this.sigPhase[j] = next; this.sigStage[j] = 0; this.sigT[j] = 0;
      return;
    }
    if (t < SIG.minGreen) return;
    let here = this.sigIdle[j] < SIG.gapOut, other = false;
    for (const c of J.conns) {
      const r = this.reqNow[c];
      if (P[c].phase === ph) { if (r < SIG.gapOut) here = true; } else if (r < 30) other = true;
    }
    if (other && (!here || t >= SIG.maxGreen)) { this.sigStage[j] = 1; this.sigT[j] = 0; }
  }

  /** What every step does for every junction (who is coming starts afresh, and its queue), for the ones stepping on this tick. */
  private turnOverJunctions(): void {
    const u = this.unseen, J = this.g.junctions, now = this.reqNow, prev = this.reqPrev;
    for (const due of [u.nearJunctions, u.farJunctions[this.tick % UNSEEN.every]]) {
      for (let q = 0; q < due.length; q++) {
        const conns = J[due[q]].conns;
        this.jQueueNow[due[q]] = 0;
        for (let k = 0; k < conns.length; k++) { const c = conns[k]; prev[c] = now[c]; now[c] = Infinity; }
      }
    }
  }

  // ================================================================ stepping

  step(dt = SIM_DT): void {
    const t0 = performance.now();
    this.simTime += dt;
    this.tick++;
    this.gameTime += dt * CLOCK_SCALE;
    if (this.unseen.active) this.unseen.prepare(this.g, this.key, this.simTime, dt);
    const day = Math.floor(this.gameTime / 86400);
    if (day !== this.lastDay) {
      // (the first step only learns what day it is: a line's counts so far, carried over or restored, are today's)
      if (this.lastDay >= 0) { this.sampleLineHour(true); this.rollLineDays(); }
      this.lastDay = day;
      this.tripsToday = 0;
      this.myTrips.fill(0);
      for (let i = 0; i < this.nPeople; i++) if (this.state[i] === PARKED) this.makeSchedule(i);
    }
    this.buildLists();
    // The supply chain's clock: production, factories, and ships, trains and planes calling (a minute of game time at a go).
    this.supplyHours += (dt * CLOCK_SCALE) / 3600;
    if (this.tick % 40 === 0) { this.supply.tick(this.supplyHours, this.gameTime); this.supplyHours = 0; }
    this.departures();
    this.busDepartures();
    if (!this.unseen.active || this.tick % UNSEEN.scanTicks === 0) this.metroArrive(this.simTime);
    if (this.tick % 50 === 0) this.measureRoads();
    if (this.tick % 20 === 0) this.sampleLineHour(false);
    this.transitTimeouts();
    this.serveDriveThroughs(dt);
    if (this.unseen.active) this.turnOverJunctions();
    else {
      const r = this.reqPrev; this.reqPrev = this.reqNow; this.reqNow = r; r.fill(Infinity);
      this.jQueueNow.fill(0);
    }
    this.rerouteBudget = 15; // stuck cars re-route a few per step, so a jam doesn't stall the frame
    this.moveCars(dt);
    this.updateSignals(dt);
    this.statAcc += dt;
    if (this.statAcc >= 1) this.updateEdgeStats();
    this.lastStepMs = performance.now() - t0;
  }

  private listFill = new Int32Array(0);

  /** Bucket driving cars by piece, sorted front-to-back. */
  private buildLists(): void {
    this.fresh.length = 0;
    const np = this.g.pieces.length;
    const cnt = this.occ;
    cnt.fill(0);
    for (let i = 0; i < this.n; i++) if (this.state[i] === DRIVING) cnt[this.piece[i]]++;
    const start = this.pStart;
    start[0] = 0;
    for (let p = 0; p < np; p++) start[p + 1] = start[p] + cnt[p];
    if (this.listFill.length !== np) this.listFill = new Int32Array(np);
    const fill = this.listFill;
    fill.fill(0);
    for (let i = 0; i < this.n; i++) {
      if (this.state[i] !== DRIVING) continue;
      const p = this.piece[i];
      this.order[start[p] + fill[p]++] = i;
    }
    const s = this.s, order = this.order;
    for (let p = 0; p < np; p++) {
      const a = start[p], b = start[p + 1];
      for (let k = a + 1; k < b; k++) {
        const car = order[k], sv = s[car];
        let j = k - 1;
        while (j >= a && s[order[j]] < sv) { order[j + 1] = order[j]; j--; }
        order[j + 1] = car;
      }
      for (let k = a; k < b; k++) this.rank[order[k]] = k - a;
    }
  }

  private departures(): void {
    let budget = 40; // route searches per step, to spread load
    // With people looking on, a part of the parked vehicles each tick, carrying on from the last: and when the
    // tick's route searching is used up, the rest wait, first in the queue next tick.
    const parts = this.unseen.active, N = this.nPeople, count = parts ? Math.ceil(N / UNSEEN.scanTicks) : N, workTo = this.searchWork + UNSEEN.searchWork;
    let first = parts && this.scanFrom < N ? this.scanFrom : 0;
    for (let k = 0, i = first; k < count; k++, i = i + 1 < N ? i + 1 : 0, first = i) {
      if (this.state[i] !== PARKED || this.nextT[i] > this.gameTime) continue;
      let legs = this.legs[i];
      if (this.leg[i] >= legs.length) {
        // A haulage truck back home takes its next job, or looks again later (and not at all after hours).
        if (i < this.nCars || this.cls[i] !== TRUCK_FLEET || !this.dispatch(i)) {
          const hod = (this.gameTime % 86400) / 3600;
          this.nextT[i] = i >= this.nCars && this.cls[i] === TRUCK_FLEET && hod < TRUCK_HOURS[1] ? this.gameTime + TRUCK_IDLE * 60 : Infinity;
          continue;
        }
        legs = this.legs[i];
        if (this.nextT[i] > this.gameTime) continue;
      }
      let L = legs[this.leg[i]];
      // Running on fumes: stop for gas on the way.
      if (i < this.nDrivers && this.fuel[i] < LOW_FUEL_KM && !this.pending[i] && this.buildings[this.resolveDest(i, L.dest)]?.kind !== 'gas') {
        let gas = this.nearestOfKind(this.at[i], 'gas');
        const B = this.buildings, here = B[this.at[i]];
        if (gas >= 0 && Math.hypot(B[gas].x - here.x, B[gas].y - here.y) > ERRAND_REACH) {
          gas = -1;
          if (this.at[i] === this.home[i]) this.fuel[i] = TANK_KM; // (no station near: filled up at home)
        }
        if (gas >= 0 && gas !== this.at[i]) { legs.splice(this.leg[i], 0, { at: 0, dest: gas, dwell: 6 * 60 }); L = legs[this.leg[i]]; this.fuelStops++; }
      }
      const dest = this.resolveDest(i, L.dest);
      if (dest < 0 || dest === this.at[i]) { if (dest >= 0) this.haul(i, dest, L); this.advanceLeg(i); continue; }
      let p = this.pending[i];
      if (!p && i < this.nCars && this.walks(i, this.at[i], dest)) continue;
      if (!p) {
        // Mode choice: the bus if it is competitive (or the car isn't here), else drive; a taxi as last resort.
        const carHere = this.carAt[i] === this.at[i];
        if (i < this.nCars && (this.lines.length || !carHere)) {
          const ride = this.lines.length ? this.transitOption(this.at[i], dest) : null;
          const free = !!(this.buildings[this.at[i]]?.freeFare || this.buildings[dest]?.freeFare);
          // (a trip with a change has to beat the car by what the harder of its two lines would)
          const bias = (ride ? (ride.next ? Math.max(this.lineBias(ride.line), this.lineBias(ride.next.line)) : this.lineBias(ride.line)) : 1) * (free ? FREE_FARE : 1);
          if (ride && (!carHere || ride.time * bias < this.carEstimate(i, this.at[i], dest))) {
            this.startRide(i, ride, dest, ride.first);
            if (ride.next) { this.nextLine[i] = ride.next.line; this.nextFrom[i] = ride.next.s1; this.nextTo[i] = ride.next.s2; this.nextTime[i] = ride.next.time; }
            this.rideFree[i] = free ? 1 : 0;
            continue;
          }
          if (!carHere) { this.taxi(i, dest); continue; }
        }
        if (parts && this.searchWork >= workTo) break;
        if (budget-- <= 0) continue;
        const r = this.routeFor(i, this.at[i], dest);
        if (!r) { this.advanceLeg(i); this.nextT[i] = this.gameTime + 1800; continue; }
        const st = this.startsFor(this.at[i])[r.start];
        p = this.pending[i] = { route: r.route, lane: st.lane, s: st.s, goal: r.goal };
      }
      // Wait for a gap in traffic before pulling out.
      if (!this.gapAt(p.lane, p.s, 10, 14)) continue;
      this.pending[i] = null;
      this.freeSpace(i);
      this.carAt[i] = -1;
      this.state[i] = DRIVING;
      this.piece[i] = p.lane;
      this.s[i] = p.s;
      this.v[i] = 0;
      this.route[i] = p.route;
      this.ri[i] = 0;
      this.dest[i] = dest;
      this.destLane[i] = p.goal.lane;
      this.destS[i] = p.goal.s;
      this.plan[i] = -1;
      this.attempts[i] = 0;
      this.stuck[i] = 0;
      this.departT[i] = this.simTime;
      this.thru[i] = i < this.nCars && this.buildings[dest].queue?.length && this.rnd() < THRU_SHARE ? 1 : 0;
      this.holdT[i] = 0;
      this.chooseWant(i);
      this.insertCar(i);
    }
    this.scanFrom = first;
  }

  /** Keep the per-piece lists valid when a car appears mid-step. */
  private insertCar(i: number): void {
    this.occ[this.piece[i]]++;
    this.unseen.last[i] = this.simTime - SIM_DT;
    this.rank[i] = -1; // treated as "no known leader" until the next rebuild
    this.fresh.push(i);
  }

  /** MOBIL: an adjacent lane worth moving to, or -1. */
  private mobil(i: number, pid: number, s: number, v: number): number {
    const g = this.g, P = g.pieces, p = P[pid];
    const lanes = g.edges[p.edge].lanes;
    const k = lanes.indexOf(pid);
    if (lanes.length < 2 || k < 0) return -1;
    const route = this.route[i]!, next = route[this.ri[i] + 1];
    const v0 = p.speed * this.vf[i];
    // Current lane: the car ahead of us.
    let aOld = this.idm(v, v0, 1e6, 0);
    const r = this.rank[i];
    if (r > 0) { const L = this.order[this.pStart[pid] + r - 1]; if (this.piece[L] === pid) aOld = this.idm(v, v0, this.s[L] - s - (this.vlen[L] + this.vlen[i]) / 2, v - this.v[L]); }
    if (aOld > 0.3) return -1; // already free to accelerate: no reason to move
    let best = -1, bestGain = 0.35;
    const here = this.onward(i, pid);
    for (const nl of [lanes[k - 1], lanes[k + 1]]) {
      if (nl === undefined) continue;
      // Stay on lanes that still lead where we are going (or have time to come back).
      if (p.len - s < 250 && !P[nl].out.some((c) => P[P[c].to].edge === next)) continue;
      // And never leave the lane for an exit ahead to get by the queue for it: the car would only have to cut back in further
      // on, stopping in the lane beside to do it (and so holding up the cars there going straight on).
      if (here >= ONWARD && this.onward(i, nl) < here) continue;
      const ns = (s * P[nl].len) / p.len;
      let lead = -1, ld = Infinity, fol = -1, fd = Infinity;
      const q0 = this.pStart[nl], listed = this.pStart[nl + 1] - q0, all = listed + this.fresh.length;
      for (let q = 0; q < all; q++) {
        const c = q < listed ? this.order[q0 + q] : this.fresh[q - listed];
        if (c === i || this.piece[c] !== nl || this.state[c] !== DRIVING) continue;
        const d = this.s[c] - ns;
        if (d >= 0 && d < ld) { ld = d; lead = c; }
        if (d < 0 && -d < fd) { fd = -d; fol = c; }
      }
      if (fol < 0) { const [c, d] = this.behindAt(nl, ns, LOOK_BACK); if (c >= 0) { fol = c; fd = d; } }
      const me = this.vlen[i], ll = lead >= 0 ? (this.vlen[lead] + me) / 2 : 0, fl = fol >= 0 ? (this.vlen[fol] + me) / 2 : 0;
      if ((lead >= 0 && ld < ll + 2) || (fol >= 0 && fd < fl + 2)) continue;
      const vNew0 = P[nl].speed * this.vf[i];
      const aNew = lead >= 0 ? this.idm(v, vNew0, ld - ll, v - this.v[lead]) : this.idm(v, vNew0, 1e6, 0);
      let impact = 0;
      if (fol >= 0) {
        const vf = this.v[fol], f0 = P[nl].speed * this.vf[fol];
        const after = this.idm(vf, f0, fd - fl, vf - v);
        if (after < -4) continue; // unsafe for the car behind
        const before = lead >= 0 ? this.idm(vf, f0, fd + ld - (this.vlen[lead] + this.vlen[fol]) / 2, vf - this.v[lead]) : this.idm(vf, f0, 1e6, 0);
        impact = Math.max(0, before - after);
      }
      const gain = aNew - aOld - 0.3 * impact; // politeness 0.3
      if (gain > bestGain) { bestGain = gain; best = nl; }
    }
    return best;
  }

  /**
   * Room in `lane` at `s`: no car from `behind` metres back to `ahead` metres on. Given the car `i` that is to move over (at
   * speed v), the room must also be enough for it to slow behind the car ahead there, and for the car behind there to slow
   * behind it, without braking harder than LANE_BRAKE: a car at highway speed doesn't drop in just short of a queue that is
   * standing still, and a car crawling out of one doesn't pull out in front of the cars going by at highway speed.
   */
  private gapAt(lane: number, s: number, behind: number, ahead: number, i = -1, v = 0): boolean {
    const q0 = this.pStart[lane], listed = this.pStart[lane + 1] - q0, all = listed + this.fresh.length;
    const P = this.g.pieces;
    for (let q = 0; q < all; q++) {
      const c = q < listed ? this.order[q0 + q] : this.fresh[q - listed];
      if (c === i || this.piece[c] !== lane || this.state[c] !== DRIVING) continue;
      const d = this.s[c] - s;
      if (d > -behind && d < ahead) return false;
      if (i < 0) continue;
      const vc = this.v[c], room = Math.abs(d) - (this.vlen[c] + this.vlen[i]) / 2;
      if (d >= 0 ? v > vc && this.idm(v, P[lane].speed * this.vf[i], room, v - vc) < -LANE_BRAKE : vc > v && (vc - v) ** 2 > 2 * LANE_BRAKE * (room - IDM.s0)) return false;
    }
    // Near the start of the lane, the car behind may not be on it yet.
    if (i >= 0 && s < LOOK_BACK) {
      const [c, d] = this.behindAt(lane, s, LOOK_BACK);
      if (c >= 0) {
        const vc = this.v[c], room = d - (this.vlen[c] + this.vlen[i]) / 2;
        if (d < behind || (vc > v && (vc - v) ** 2 > 2 * LANE_BRAKE * (room - IDM.s0))) return false;
      }
    }
    return true;
  }

  /**
   * The nearest car coming up to `lane` from behind its start, `s` metres along it: on a junction connection into it, or
   * at the end of a lane with its way on through one (within `reach` metres). [car, metres behind] or [-1, Infinity].
   * A car moving over near the start of a lane must leave room for it too: pulling in just ahead of it, the car would
   * have it stop dead at the junction (the lane full), and the cars behind it.
   */
  private behindAt(lane: number, s: number, reach: number): [number, number] {
    const g = this.g, P = g.pieces;
    if (this.intoOf !== g) {
      this.into = P.map(() => []);
      for (const p of P) if (p.kind === 1 && p.to >= 0) this.into[p.to].push(p.id);
      this.intoOf = g;
    }
    let best = -1, bd = Infinity;
    for (const k of this.into[lane]) {
      // On the connection itself, then (if it is short enough) at the end of the lane it comes from, bound into it.
      for (let pass = 0; pass < 2; pass++) {
        const pc = pass ? P[k].from : k, base = pass ? s + P[k].len : s;
        if (base >= reach) break;
        const q0 = this.pStart[pc], listed = this.pStart[pc + 1] - q0, all = listed + this.fresh.length;
        for (let q = 0; q < all; q++) {
          const c = q < listed ? this.order[q0 + q] : this.fresh[q - listed];
          if (this.piece[c] !== pc || this.state[c] !== DRIVING) continue;
          const d = base + P[pc].len - this.s[c];
          // (the list runs front first: past the first car near enough, or the first too far, only the cars new this step)
          if (d >= reach) { if (q < listed) q = listed - 1; continue; }
          if (pass && this.plan[c] !== k) continue; // (bound elsewhere)
          if (d < bd) { bd = d; best = c; }
          if (q < listed) q = listed - 1;
        }
      }
    }
    return bd < reach ? [best, bd] : [-1, Infinity];
  }

  private advanceLeg(i: number): void {
    const legs = this.legs[i];
    const cur = legs[this.leg[i]];
    this.leg[i]++;
    const next = legs[this.leg[i]];
    // (a haulage truck at the end of its job looks for the next one once it has unloaded: see dispatch)
    const haulage = i >= this.nCars && i < this.nPeople && this.cls[i] === TRUCK_FLEET;
    this.nextT[i] = next ? Math.max(next.at, this.gameTime + (cur ? cur.dwell : 0)) : haulage ? this.gameTime + (cur ? cur.dwell : 0) : Infinity;
  }

  /**
   * One step of every moving vehicle. The per-vehicle work lives in moveCar so that
   * V8 can deoptimise and re-optimise it per call without dropping this whole loop
   * (thousands of cars) into the interpreter mid-step.
   */
  private moveCars(dt: number): void {
    const u = this.unseen;
    if (!u.active) { for (let i = 0; i < this.n; i++) if (this.state[i] === DRIVING) this.moveCar(i, dt); return; }
    const near = u.near, phase = u.phase, last = u.last, now = this.simTime, beat = this.tick % UNSEEN.every;
    for (let i = 0; i < this.n; i++) {
      if (this.state[i] !== DRIVING) continue;
      const p = this.piece[i];
      if (!near[p] && phase[p] !== beat) continue;
      // All the time since its last step (a car crossing into another junction's turn may wait more or less than usual).
      const d = now - last[i];
      last[i] = now;
      this.moveCar(i, Math.max(dt, Math.min(2, d)), Math.max(1, Math.round(d / SIM_DT)));
    }
  }

  private idm(v: number, v0: number, gap: number, dv: number): number {
    const { a: A, b: Bk, s0, T } = IDM;
    const sStar = s0 + Math.max(0, v * T + (v * dv) / (2 * Math.sqrt(A * Bk)));
    const r = v / Math.max(0.1, v0);
    return A * (1 - r * r * r * r - (sStar / Math.max(0.2, gap)) ** 2);
  }

  /** One vehicle's step over dt seconds: `ticks` ticks' worth, if nobody is near it (see moveCars). */
  private moveCar(i: number, dt: number, ticks = 1): void {
    const g = this.g, P = g.pieces;
    const Bk = IDM.b;
    let pid = this.piece[i];
    let p = P[pid];
    let s = this.s[i];
    const v = this.v[i];
    const route = this.route[i]!;
    const lastEdge = p.kind === 0 && this.ri[i] === route.length - 1;

    // ---- lane changes toward the wanted lane
    this.laneCool[i] -= dt;
    if (p.kind === 0 && this.want[i] >= 0 && this.want[i] !== pid && this.laneCool[i] <= 0 && p.len - s > 3) {
      const lanes = g.edges[p.edge].lanes;
      const cur = lanes.indexOf(pid), tgt = lanes.indexOf(this.want[i]);
      if (cur >= 0 && tgt >= 0) {
        const nl = lanes[cur + Math.sign(tgt - cur)];
        const ns = (s * P[nl].len) / p.len;
        if (this.gapAt(nl, ns, 6 + v * 0.8, 7, i, v)) {
          this.occ[pid]--; this.occ[nl]++;
          pid = nl; p = P[nl]; s = ns;
          this.piece[i] = nl;
          this.plan[i] = -1;
          this.rank[i] = -1;
          this.laneCool[i] = 1.5;
          this.fresh.push(i);
        }
      }
    }

    // ---- discretionary lane changes (MOBIL): move over if it is faster and the new follower can cope
    else if (p.kind === 0 && !lastEdge && this.laneCool[i] <= 0 && p.len - s > 50 && !this.isTram(i) && (ticks > 1 ? (i + Math.floor(this.tick / UNSEEN.every)) % 2 === 0 : (i + this.tick) % 10 === 0)) {
      const nl = this.mobil(i, pid, s, v);
      if (nl >= 0) {
        const ns = (s * P[nl].len) / p.len;
        this.occ[pid]--; this.occ[nl]++;
        pid = nl; p = P[nl]; s = ns;
        this.piece[i] = nl;
        this.plan[i] = -1;
        this.rank[i] = -1;
        this.want[i] = nl;
        this.laneCool[i] = 4;
        this.fresh.push(i);
        this.laneChanges++;
      }
    }

    // ---- desired speed and leaders
    const toEnd = p.len - s;
    let v0 = p.speed * this.vf[i];
    let a = Infinity;
    let gateClosed = false;
    if (p.kind === 0 && !lastEdge) {
      if (this.plan[i] < 0 || (this.plan[i] >= 0 && P[this.plan[i]].from !== pid)) this.plan[i] = this.chooseConn(i, pid);
      const conn = this.plan[i];
      const look = Math.max(25, (v * v) / (2 * Bk) + 10);
      // On a highway, a car in a lane with no way on along its route (it never got over into the lane for its exit: the queue
      // in that lane stood still) keeps going while it still tries to move over, and near the end of the lane goes on in it and
      // finds another way. Stopping there to wait for a gap held up everyone behind it going straight on.
      if (conn < 0 && !g.edges[p.edge].access && p.out.length) {
        if (toEnd >= MISS_AT + v * 1.5) gateClosed = false;
        else {
          if (this.rerouteBudget > 0) { this.rerouteBudget--; this.unstick(i); if (this.plan[i] >= 0) return; }
          gateClosed = true;
        }
      } else if (conn < 0) gateClosed = true;
      else if (toEnd < look) {
        const gate = this.gateOpen(conn, toEnd, v);
        if (gate !== OPEN) gateClosed = true;
        // Announce ourselves to lower-priority movements (unless we are held or blocked ourselves).
        if (gate !== HELD) { const t = toEnd / Math.max(1, v); if (t < this.reqNow[conn]) this.reqNow[conn] = t; }
        else if (gate === HELD && P[conn].junction >= 0) { this.reqNow[conn] = Math.min(this.reqNow[conn], 29); }
        if (gateClosed && v < 0.5 && toEnd < 30) { const jn = P[conn].junction; this.jWait[jn] += dt; this.jQueueNow[jn]++; }
      }
      if (conn >= 0) v0 = Math.min(v0, Math.sqrt(P[conn].speed ** 2 + 2 * Bk * Math.max(0, toEnd)));
      if (gateClosed) a = Math.min(a, this.idm(v, v0, toEnd - 0.5, v));
      // Wrong lane at the end of the road with no way to change: take any exit and re-route.
      if (conn < 0 && toEnd < 3 && v < 0.5) { this.unstick(i); return; }
    }
    if (lastEdge) {
      const d = this.destS[i] - s;
      v0 = Math.min(v0, Math.sqrt(36 + 2 * Bk * Math.max(0, d)));
    }
    // Leader on the same piece.
    const r = this.rank[i];
    let leaderFound = false;
    let room = Infinity;
    if (r > 0) {
      const L = this.order[this.pStart[pid] + r - 1];
      if (this.piece[L] === pid && this.s[L] > s) {
        room = this.s[L] - s - (this.vlen[L] + this.vlen[i]) / 2;
        a = Math.min(a, this.idm(v, v0, room, v - this.v[L]));
        leaderFound = true;
      }
    } else if (r < 0) {
      // Just changed lane or departed: scan this piece for the nearest car ahead.
      let best = Infinity, bv = 0, bl = CAR_LEN;
      for (let k = this.pStart[pid]; k < this.pStart[pid + 1]; k++) {
        const c = this.order[k];
        if (c === i || this.piece[c] !== pid) continue;
        const d = this.s[c] - s;
        if (d > 0 && d < best) { best = d; bv = this.v[c]; bl = this.vlen[c]; }
      }
      if (best < Infinity) { room = best - (bl + this.vlen[i]) / 2; a = Math.min(a, this.idm(v, v0, room, v - bv)); leaderFound = true; }
    }
    if (!leaderFound && !gateClosed) {
      // Look into the next piece(s).
      const next = p.kind === 1 ? p.to : lastEdge ? -1 : this.plan[i];
      if (next >= 0) {
        let q = next, base = toEnd;
        if (this.pStart[q + 1] === this.pStart[q] && P[next].kind === 1) { base += P[next].len; q = P[next].to; }
        const L = this.pStart[q + 1] > this.pStart[q] ? this.order[this.pStart[q + 1] - 1] : -1;
        if (L >= 0) { room = base + this.s[L] - (this.vlen[L] + this.vlen[i]) / 2; a = Math.min(a, this.idm(v, v0, room, v - this.v[L])); }
      }
    }
    if (a === Infinity) a = this.idm(v, v0, 1e6, 0);
    a = Math.max(-9, a);

    // ---- integrate
    let nv = Math.max(0, v + a * dt);
    let ds = ((v + nv) / 2) * dt;
    if (ticks > 1 && ds > room) { ds = Math.max(0, room); nv = Math.min(nv, ds / dt); } // (a long step mustn't carry it through the car ahead)
    s += ds;
    this.metres += ds;
    this.fuel[i] -= ds / 1000;
    if (this.tollPiece[pid]) this.hwMetres += ds;
    this.v[i] = nv;
    if (gateClosed && s > p.len - 0.3) { s = p.len - 0.3; this.v[i] = 0; }

    // stuck detection: re-plan if waiting too long at a lane end
    if (nv < 0.1) this.stuck[i] += dt; else this.stuck[i] = 0;
    // (not a tram: it waits on its rails rather than turn off down a road with none)
    if (this.stuck[i] > 45 && p.kind === 0 && this.rerouteBudget > 0 && !this.isTram(i)) { this.rerouteBudget--; this.unstick(i); return; }

    // ---- arrival
    if (lastEdge && s >= this.destS[i]) { this.s[i] = s; if (i >= this.nPeople) this.busAtStop(i, dt); else this.tryArrive(i, dt); return; }

    // ---- move across pieces
    while (s >= p.len) {
      if (p.kind === 0) {
        const conn = this.plan[i];
        if (conn < 0 || lastEdge) { s = p.len - 0.01; this.v[i] = 0; break; }
        s -= p.len;
        this.occ[pid]--; this.occ[conn]++;
        this.jPass[P[conn].junction]++;
        this.sigIdle[P[conn].junction] = 0;
        pid = conn; p = P[conn];
        this.plan[i] = -1;
      } else {
        s -= p.len;
        const to = p.to;
        this.occ[pid]--; this.occ[to]++;
        pid = to; p = P[to];
        this.ri[i]++;
        this.piece[i] = pid;
        this.chooseWant(i);
        if (this.ri[i] === route.length - 1 && s >= this.destS[i]) break;
      }
      this.rank[i] = -1;
    }
    this.piece[i] = pid;
    this.s[i] = s;
    if (p.kind === 0) { this.edgeSum[p.edge] += this.v[i] * ticks; this.edgeCnt[p.edge] += ticks; }
    if (p.kind === 0 && this.ri[i] === route.length - 1 && s >= this.destS[i]) { if (i >= this.nPeople) this.busAtStop(i, dt); else this.tryArrive(i, dt); }
  }

  /** A car waited too long: take any available exit and route again from there. */
  private unstick(i: number): void {
    const P = this.g.pieces, pid = this.piece[i];
    this.stuck[i] = 0;
    const outs = P[pid].out.filter((c) => this.gateOpen(c, 0, 0) === OPEN);
    if (!outs.length) return;
    const c = outs[(this.rnd() * outs.length) | 0];
    const lane = P[c].to, nextEdge = P[lane].edge, goals = i >= this.nPeople ? this.busGoals(i) : this.goalsFor(this.dest[i]);
    let r = this.findRoute([{ lane, s: 0, penalty: 0 }], goals, i);
    // On a highway, the way found must go on from the lane taken. Else a car that gave up waiting at the end of a full exit
    // lane, and went on in the lane beside it, would still be bound for the same exit, and stop again at the end of that lane
    // (one going straight on) to cut in. It goes on and finds another way instead.
    if (r && r.route.length > 1 && !this.g.edges[nextEdge].access && !P[lane].out.some((c2) => P[P[c2].to].edge === r!.route[1])) {
      const on = this.findRoute(P[lane].out.map((c2) => ({ lane: P[c2].to, s: 0, penalty: 0 })), goals, i);
      if (on) r = { ...on, route: Int32Array.from([nextEdge, ...on.route]) };
    }
    const route = this.route[i]!, ri = this.ri[i];
    const rest = r ? Array.from(r.route) : [nextEdge];
    this.route[i] = Int32Array.from([route[ri], ...rest]);
    this.ri[i] = 0;
    if (r) { this.destLane[i] = r.goal.lane; this.destS[i] = r.goal.s; }
    this.plan[i] = c;
    this.want[i] = pid;
  }

  // ================================================================ transit

  /** Route ids of the lines that are running (same order as lineRides). */
  // ================================================================ named citizens (see citizens.ts)

  /** The vehicle index of the resident with this key, or -1. */
  citizenIndex(key: string): number {
    this.keyIndex ??= new Map(this.key.slice(0, this.nCars).map((k, i) => [k, i]));
    return this.keyIndex.get(key) ?? -1;
  }

  /** The resident whose car is drawn nearest (x, y), within r metres: their key, or null. */
  pickCitizen(x: number, y: number, r = 12): string | null {
    const M = this.pose;
    if (M.of !== this.key) return null;
    let best = -1, bd = r;
    for (let i = 0; i < Math.min(this.nCars, M.x.length); i++) {
      const d = Math.hypot(M.x[i] - x, M.y[i] - y);
      if (d < bd) { bd = d; best = i; }
    }
    return best >= 0 ? this.key[best] : null;
  }

  /**
   * Nobody has been shown the vehicles for a while (writePositions wasn't called): the next time, each is where the simulation
   * has it, with no manoeuvre across the map from wherever it was last drawn.
   */
  forgetPoses(): void {
    this.pose.of = [];
  }

  /** The route id of the bus or tram nearest (x, y), within r metres, as last drawn (writePositions); null if none. */
  pickLine(x: number, y: number, r = 12): number | null {
    const M = this.pose;
    if (M.of !== this.key) return null;
    let best = -1, bd = r;
    for (let b = 0; b < this.busLine.length; b++) {
      const i = this.nPeople + b;
      if (i >= M.x.length) break;
      const d = Math.hypot(M.x[i] - x, M.y[i] - y);
      if (d < bd) { bd = d; best = b; }
    }
    return best >= 0 ? this.lines[this.busLine[best]]?.id ?? null : null;
  }

  /** Where a citizen is and what they are doing, or null if nobody has that key now. */
  citizen(key: string): CitizenInfo | null {
    const i = this.citizenIndex(key), name = citizenName(key);
    if (i < 0 || !name) return null;
    const B = this.buildings, id = (b: number) => (b >= 0 && B[b] ? B[b].id : -1);
    const st = this.state[i], dest = this.dest[i], at = this.at[i];
    const place = (b: number) => (b < 0 ? 'somewhere' : b === this.home[i] ? 'home' : b === this.work[i] ? 'work' : `the ${B[b]?.kind ?? 'place'}`);
    const line = st === WAITING || st === RIDING ? this.lines[this.rideLine[i]]?.id ?? -1 : -1;
    const doing = st === DRIVING ? `Driving to ${place(dest)}`
      : st === QUEUED ? `In the drive-through at ${place(dest)}`
      : st === WAITING ? `Waiting at a stop, going to ${place(dest)}`
      : st === RIDING ? `On the ${this.lines[this.rideLine[i]]?.tram ? 'tram' : 'bus'} to ${place(dest)}`
      : at === this.home[i] ? 'At home' : at === this.work[i] ? 'At work' : `At ${place(at)}`;
    return {
      key, name, age: citizenAge(key), index: i, driving: st === DRIVING, doing,
      home: id(this.home[i]), work: id(this.work[i]), at: id(at), dest: id(dest), line,
      trips: this.myTrips[i] ?? 0, lastTrip: this.myLast[i] ?? 0,
    };
  }

  /**
   * Each home's commute: the mean of its residents' last trips, in seconds, by building id. Homes whose
   * residents haven't made a trip yet are left out. (A town's commute is worked out from these, so one
   * town isn't scored on another's traffic.)
   */
  homeTrips(): Map<number, number> {
    const sum = new Map<number, [number, number]>();
    for (let i = 0; i < this.nPeople; i++) {
      const h = this.home[i], t = this.myLast[i];
      if (h < 0 || !(t > 0)) continue;
      const id = this.buildings[h]?.id;
      if (id === undefined) continue;
      const a = sum.get(id) ?? sum.set(id, [0, 0]).get(id)!;
      a[0] += t; a[1]++;
    }
    return new Map([...sum].map(([id, [t, n]]) => [id, t / n]));
  }

  lineIds(): number[] {
    return this.lines.map((l) => l.id);
  }

  /** People on board each line's vehicles now (a subway's: everyone on their way by it), and waiting at its stops. */
  lineLoads(): { onBoard: Int32Array; waiting: Int32Array } {
    const n = this.lines.length, onBoard = new Int32Array(n), waiting = new Int32Array(n);
    for (let b = 0; b < this.busPax.length; b++) if (this.busLine[b] < n) onBoard[this.busLine[b]] += this.busPax[b].length;
    this.lines.forEach((l, li) => {
      if (l.metro) onBoard[li] = this.metroLoad[li] ?? 0;
      for (const w of l.waiting) waiting[li] += w.length;
    });
    return { onBoard, waiting };
  }

  /** Keep each line's daily ride counts across a change of world, matched by route id. */
  private carryLineDays(): void {
    const old = new Map(this.lineDayIds.map((id, k) => [id, k]));
    const today = this.lineRidesToday, day = this.lineRidesDay, prev = this.lineRidesPrev, whole = this.lineWholeDay, n = this.lines.length;
    const busyDay = this.lineBusyDay, busyToday = this.lineBusyToday, hourSum = this.lineHourSum;
    this.lineBusyDay = new Float32Array(n).fill(-1);
    this.lineBusyToday = new Float32Array(n);
    this.lineHourSum = new Float64Array(n);
    this.lineRidesToday = new Int32Array(n);
    this.lineRidesDay = new Int32Array(n).fill(-1);
    this.lineRidesPrev = new Int32Array(n).fill(-1);
    this.lineWholeDay = new Uint8Array(n);
    this.lineDayIds = this.lineIds();
    this.lineDayIds.forEach((id, k) => {
      const o = old.get(id);
      if (o === undefined) return;
      this.lineRidesToday[k] = today[o];
      this.lineRidesDay[k] = day[o];
      this.lineRidesPrev[k] = prev[o] ?? -1;
      this.lineWholeDay[k] = whole[o];
      this.lineBusyDay[k] = busyDay[o] ?? -1;
      this.lineBusyToday[k] = busyToday[o] ?? 0;
      this.lineHourSum[k] = hourSum[o] ?? 0;
    });
  }

  /**
   * Add how many are on board each line now to this hour's tally; at the turn of the hour (or `close`, at midnight
   * before the day is rolled over), the hour's average counts towards the busiest hour of the day.
   */
  private sampleLineHour(close: boolean): void {
    const hour = Math.floor(this.gameTime / 3600);
    if (close || (hour !== this.lineHour && this.lineHour >= 0)) {
      if (this.lineHourN) for (let li = 0; li < this.lines.length; li++) this.lineBusyToday[li] = Math.max(this.lineBusyToday[li], this.lineHourSum[li] / this.lineHourN);
      this.lineHourSum.fill(0);
      this.lineHourN = 0;
    }
    this.lineHour = hour;
    if (close || !this.lines.length) return;
    const { onBoard } = this.lineLoads();
    for (let li = 0; li < this.lines.length; li++) this.lineHourSum[li] += onBoard[li];
    this.lineHourN++;
  }

  /**
   * Each line's busiest hour (people on board on average, see lineBusyDay): yesterday's or today's so far, whichever
   * was busier, counting this hour as it stands (in the morning, yesterday's evening rush; and a line that opened
   * late yesterday has its first rush today).
   */
  lineBusiest(): Float32Array {
    return Float32Array.from(this.lines, (_, li) => {
      const now = this.lineHourN ? this.lineHourSum[li] / this.lineHourN : 0;
      return Math.max(this.lineBusyDay[li], this.lineBusyToday[li], now);
    });
  }

  /** At midnight: the day just ended becomes each line's last whole day, if it counted all of it. */
  private rollLineDays(): void {
    for (let li = 0; li < this.lines.length; li++) {
      if (this.lineWholeDay[li]) { this.lineRidesPrev[li] = this.lineRidesDay[li]; this.lineRidesDay[li] = this.lineRidesToday[li]; }
      this.lineRidesToday[li] = 0;
      this.lineBusyDay[li] = this.lineBusyToday[li];
      this.lineBusyToday[li] = 0;
      this.lineWholeDay[li] = 1;
    }
  }

  /**
   * Each line's daily ride counts, to be saved with the game: [route id, last whole day, today, the day before,
   * counted today from its start (1/0)] for each. Kept only in the simulation, they would start again from nothing
   * whenever it does (a loaded game, or the server coming back up after an update).
   */
  lineDays(): number[] {
    return this.lineDayIds.flatMap((id, k) => [id, this.lineRidesDay[k], this.lineRidesToday[k], this.lineRidesPrev[k], this.lineWholeDay[k]]);
  }

  /** Put back daily ride counts from lineDays(), set with the game's clock (lines not running yet take theirs when they are). */
  restoreLineDays(saved: number[]): void {
    const ids: number[] = [], day: number[] = [], today: number[] = [], prev: number[] = [], whole: number[] = [];
    for (let k = 0; k + 4 < saved.length; k += 5) { ids.push(saved[k]); day.push(saved[k + 1]); today.push(saved[k + 2]); prev.push(saved[k + 3]); whole.push(saved[k + 4] ? 1 : 0); }
    this.lineDayIds = ids;
    this.lineRidesDay = Int32Array.from(day);
    this.lineRidesToday = Int32Array.from(today);
    this.lineRidesPrev = Int32Array.from(prev);
    this.lineWholeDay = Uint8Array.from(whole);
    // (busiest hours aren't saved: each line's starts again from today)
    this.lineBusyDay = new Float32Array(0); this.lineBusyToday = new Float32Array(0); this.lineHourSum = new Float64Array(0);
    if (this.lines.length) this.carryLineDays();
    // (the clock may have been set since the last step: its next step takes up the day from there, not a new one)
    this.lastDay = -1;
  }

  /** Is vehicle i a tram (on its rails: see findRoute, chooseWant)? */
  private isTram(i: number): boolean {
    const l = i >= this.nPeople ? this.lines[this.busLine[i - this.nPeople]] : undefined;
    return !!l && l.tram && !l.metro;
  }

  private busGoals(i: number): Goal[] {
    const b = i - this.nPeople, l = this.lines[this.busLine[b]];
    return l.stops[this.busStop[b]].goals;
  }

  /** Buses waiting to start their run pull out at their stop when there is a gap. */
  private busDepartures(): void {
    for (let b = 0; b < this.n - this.nPeople; b++) {
      const i = this.nPeople + b;
      if (this.state[i] !== PARKED) continue;
      const l = this.lines[this.busLine[b]], from = l.stops[this.busStop[b]];
      let st = from.goals.map((go) => ({ lane: go.lane, s: go.s, penalty: 0 }));
      // A tram starts from where its line brings it into this stop, facing the way it would come in: as it goes on from
      // there every time round (it can't turn back at a stop), and as its track is laid (world/trams.ts tramPath).
      if (l.tram && !l.metro && l.stops.length > 1 && (!l.shuttle || this.busStop[b] > 0)) {
        const back = l.stops[(this.busStop[b] - 1 + l.stops.length) % l.stops.length];
        const r0 = this.findRoute(back.goals.map((go) => ({ lane: go.lane, s: go.s, penalty: 0 })), from.goals, i);
        if (r0) st = this.tramStarts(this.busLine[b], this.busStop[b], r0.goal.lane, r0.goal.s);
      }
      this.busStop[b] = (this.busStop[b] + 1) % l.stops.length;
      const r = this.findRoute(st, this.busGoals(i), i);
      if (!r || !this.gapAt(st[r.start].lane, st[r.start].s, this.vlen[i] + 4, 16)) { this.busStop[b] = (this.busStop[b] - 1 + l.stops.length) % l.stops.length; continue; }
      this.state[i] = DRIVING;
      this.piece[i] = st[r.start].lane;
      this.s[i] = st[r.start].s;
      this.v[i] = 0;
      this.setBusRoute(i, r);
      this.insertCar(i);
    }
  }

  private setBusRoute(i: number, r: { route: Int32Array; goal: Goal }): void {
    this.route[i] = r.route;
    this.ri[i] = 0;
    this.destLane[i] = r.goal.lane;
    this.destS[i] = r.goal.s;
    this.plan[i] = -1;
    this.stuck[i] = 0;
    this.chooseWant(i);
  }

  /** At a stop: let riders off and on, dwell (blocking the lane), then drive to the next stop. */
  private busAtStop(i: number, dt: number): void {
    const b = i - this.nPeople, li = this.busLine[b], l = this.lines[li], k = this.busStop[b];
    this.s[i] = this.destS[i];
    this.v[i] = 0;
    this.stuck[i] = 0;
    if (this.busDwell[b] < 0) {
      const stay: number[] = [];
      let moved = 0;
      for (const p of this.busPax[b]) { if (this.rideTo[p] === k) { this.alight(p, li); moved++; } else stay.push(p); }
      const w = l.waiting[k];
      while (w.length && stay.length < (l.tram ? TRAM_CAP : BUS_CAP)) { const p = w.shift()!; this.state[p] = RIDING; stay.push(p); moved++; }
      this.busPax[b] = stay;
      this.busDwell[b] = l.tram ? 5 + moved * 0.2 : 6 + moved * 0.5;
    }
    this.busDwell[b] -= dt;
    if (this.busDwell[b] > 0) return;
    this.busDwell[b] = -1;
    this.busStop[b] = (k + 1) % l.stops.length;
    if (l.tram && !l.metro) {
      // A tram goes on the way it is facing, or changes ends and goes back from the stop on the other side of the road.
      const pid = this.piece[i], st = this.tramStarts(li, k, pid, this.s[i]), r = this.findRoute(st, this.busGoals(i), i);
      if (!r) return;
      const go = st[r.start];
      if (go.lane !== pid) {
        this.occ[pid]--; this.occ[go.lane]++;
        this.piece[i] = go.lane; this.s[i] = go.s;
        this.rank[i] = -1;
        this.fresh.push(i);
      }
      this.setBusRoute(i, r);
      return;
    }
    const r = this.findRoute([{ lane: this.piece[i], s: this.s[i], penalty: 0 }], this.busGoals(i), i);
    if (r) this.setBusRoute(i, r);
  }

  /**
   * Where a tram at stop k of line li may set off from: the lane it is in (or came into the stop by), or, changing ends
   * (a tram has a cab at each end), the stop's other lanes, for TRAM_REVERSE seconds more. Its rails are laid the same
   * way (world/trams.ts tramPath, REVERSE_M).
   */
  private tramStarts(li: number, k: number, lane: number, s: number): { lane: number; s: number; penalty: number }[] {
    const st = [{ lane, s, penalty: 0 }];
    for (const go of this.lines[li].stops[k].goals) if (go.lane !== lane) st.push({ lane: go.lane, s: go.s, penalty: TRAM_REVERSE });
    return st;
  }

  /** The best bus option between two buildings, or null. */
  private transitOption(from: number, to: number): TransitOption | null {
    if (from < 0 || to < 0 || !this.buildings[from] || !this.buildings[to]) return null;
    const near1 = this.stopsNear(from), near2 = this.stopsNear(to);
    let best: TransitOption | null = null;
    for (const a of near1) {
      const la = this.lines[a.line], waitA = this.halfHeadway(la);
      for (const b of near2) {
        if (a.line === b.line) {
          if (a.stop === b.stop) continue;
          const time = (a.d + b.d) / WALK_SPEED + waitA + this.rideTime(la, a.stop, b.stop);
          if (!best || time < best.time) best = { line: a.line, s1: a.stop, s2: b.stop, time, first: time, next: null };
          continue;
        }
        const changes = this.transfers[a.line][b.line];
        if (!changes) continue;
        const lb = this.lines[b.line], waitB = this.halfHeadway(lb);
        for (const c of changes) {
          if (c.from === a.stop || c.to === b.stop) continue;
          const first = a.d / WALK_SPEED + waitA + this.rideTime(la, a.stop, c.from), second = c.d / WALK_SPEED + waitB + this.rideTime(lb, c.to, b.stop) + b.d / WALK_SPEED;
          const time = first + second + TRANSFER.penalty;
          if (!best || time < best.time) best = { line: a.line, s1: a.stop, s2: c.from, time, first, next: { line: b.line, s1: c.to, s2: b.stop, time: second } };
        }
      }
    }
    return best;
  }

  /** How much a trip by this line must beat the car by. */
  private lineBias(li: number): number {
    const l = this.lines[li];
    return l.metro ? METRO.bias : l.tram ? TRAM_BIAS : TRANSIT_BIAS;
  }

  /**
   * The wait for a vehicle, on average. (A Line's trains each go there and back over its end-to-end length, so a
   * train passes each way as often as on a loop that long with half its trains each way round: the same sum.)
   */
  private halfHeadway(l: Line): number {
    const speed = l.metro ? METRO.speed : l.tram ? TRAM_SPEED : BUS_SPEED;
    return l.length / (l.metro ? Math.max(1, l.buses / 2) : l.buses) / speed / 2;
  }

  /** Riding from one stop to another, the stops along the way included. */
  private rideTime(l: Line, s1: number, s2: number): number {
    // (a Line: straight there along it, whichever way, past the stations between; never round by the far end)
    if (l.shuttle) return Math.abs(l.cum[s2] - l.cum[s1]) / METRO.speed + Math.abs(s2 - s1) * METRO.dwell;
    let ride = (l.cum[s2] - l.cum[s1] + l.length) % l.length;
    let between = (s2 - s1 + l.stops.length) % l.stops.length;
    // (a subway runs both ways round its line, half its trains each way: take whichever way is shorter)
    if (l.metro && l.length - ride < ride) { ride = l.length - ride; between = l.stops.length - between; }
    const speed = l.metro ? METRO.speed : l.tram ? TRAM_SPEED : BUS_SPEED;
    return ride / speed + between * (l.metro ? METRO.dwell : l.tram ? 7 : 10);
  }

  /** Every stop by grid square (a station's walk across), to find what is near a building or another stop. */
  private stopGrid = new Map<number, [number, number][]>();
  /** For each pair of lines, the places to change from one to the other. */
  private transfers: ({ from: number; to: number; d: number }[] | undefined)[][] = [];
  /** Each building's nearest stop on each line within a walk (worked out when first asked for). */
  private nearStops: ({ line: number; stop: number; d: number }[] | undefined)[] = [];

  /** Index the stops and the places to change lines: when the lines or the buildings change, not for every trip. */
  private indexStops(): void {
    const cell = (x: number, y: number) => Math.floor(x / METRO.walk) * 100_000 + Math.floor(y / METRO.walk);
    const grid = this.stopGrid = new Map<number, [number, number][]>();
    this.nearStops = [];
    this.lines.forEach((l, li) => l.stops.forEach((st, k) => {
      const c = cell(st.x, st.y), list = grid.get(c);
      if (list) list.push([li, k]); else grid.set(c, [[li, k]]);
    }));
    this.transfers = this.lines.map(() => []);
    this.lines.forEach((l, li) => {
      // (a line that runs out and back passes each station twice: once is enough, as it can be ridden either way)
      const seen = new Set<string>();
      l.stops.forEach((st, k) => {
        const at = `${st.x},${st.y}`;
        if (seen.has(at)) return;
        seen.add(at);
        const nearest = new Map<number, { to: number; d: number }>();
        for (let gx = -1; gx <= 1; gx++) for (let gy = -1; gy <= 1; gy++) {
          for (const [lj, s] of grid.get(cell(st.x + gx * METRO.walk, st.y + gy * METRO.walk)) ?? []) {
            if (lj === li) continue;
            const o = this.lines[lj].stops[s], d = Math.hypot(o.x - st.x, o.y - st.y);
            if (d >= TRANSFER.walk) continue;
            const was = nearest.get(lj);
            if (!was || d < was.d) nearest.set(lj, { to: s, d });
          }
        }
        for (const [lj, n] of nearest) (this.transfers[li][lj] ??= []).push({ from: k, to: n.to, d: n.d });
      });
    });
  }

  /** The nearest stop of each line within a walk of a building. */
  private stopsNear(bi: number): { line: number; stop: number; d: number }[] {
    const had = this.nearStops[bi];
    if (had) return had;
    const B = this.buildings[bi], best = new Map<number, { line: number; stop: number; d: number }>();
    const cx = Math.floor(B.x / METRO.walk), cy = Math.floor(B.y / METRO.walk);
    for (let gx = -1; gx <= 1; gx++) for (let gy = -1; gy <= 1; gy++) {
      for (const [li, k] of this.stopGrid.get((cx + gx) * 100_000 + cy + gy) ?? []) {
        const l = this.lines[li], st = l.stops[k], d = Math.hypot(st.x - B.x, st.y - B.y);
        if (d >= (l.metro ? METRO.walk : WALK)) continue;
        const was = best.get(li);
        if (!was || d < was.d || (d === was.d && k < was.stop)) best.set(li, { line: li, stop: k, d });
      }
    }
    return (this.nearStops[bi] = [...best.values()].sort((a, b) => a.line - b.line));
  }

  /** A rough door-to-door car time, including the hunt for parking. */
  private carEstimate(i: number, from: number, to: number): number {
    const A = this.buildings[from], Bd = this.buildings[to];
    // (at the speed the traffic is actually moving: in a jam, the car is slow too, and transit has the better of it)
    let t = (Math.hypot(Bd.x - A.x, Bd.y - A.y) * 1.3) / this.roadSpeed + 30;
    if (to === this.home[i]) return t; // the driveway is always free
    const n = this.bSpaceN[to] + (this.shares[to] ?? []).reduce((m, l) => m + this.bSpaceN[l], 0), B = this.buildings[to];
    t += 60; // finding the space and walking in
    if (n === 0) return t + 900;
    if (B.jobs > n * 2) t += 500; // everyone knows downtown parking is hopeless
    if (this.occupancy(to).used / n > 0.9) t += 500; // circling for a space
    return t;
  }

  private startRide(i: number, o: { line: number; s1: number; s2: number }, dest: number, time = 0, changing = false): void {
    if (this.lines[o.line].metro) {
      // The subway: walk to the station, wait for a train, ride; out of the traffic all the way, so the trip simply
      // takes as long as that (a full line makes people wait for the train after next).
      const l = this.lines[o.line], load = (this.metroLoad[o.line] ?? 0) / (l.buses * METRO.cap);
      this.state[i] = RIDING;
      this.rideLine[i] = o.line; this.rideFrom[i] = o.s1; this.rideTo[i] = o.s2; this.dest[i] = dest;
      if (!changing) this.departT[i] = this.simTime;
      this.metroDue.push([this.simTime + time + (load > 1 ? (l.length / l.buses / METRO.speed) * Math.min(3, load - 1) : 0), i]);
      this.metroLoad[o.line] = (this.metroLoad[o.line] ?? 0) + 1;
      return;
    }
    this.state[i] = WAITING;
    this.rideLine[i] = o.line;
    this.rideFrom[i] = o.s1;
    this.rideTo[i] = o.s2;
    this.dest[i] = dest;
    if (!changing) this.departT[i] = this.simTime;
    this.waitStart[i] = this.simTime;
    this.lines[o.line].waiting[o.s1].push(i);
  }

  /**
   * How fast a car gets about town just now (m/s, as the crow flies over 1.3): what people expect of the drive when
   * they choose how to travel. Free-flowing streets give 9; a jam, much less.
   */
  private roadSpeed = 9;
  private measureRoads(): void {
    let n = 0, v = 0;
    for (let i = 0; i < this.nCars; i++) if (this.state[i] === DRIVING) { n++; v += this.v[i]; }
    if (n < 20) return;
    // (cars on the road average a little faster than their trips do, door to door through the junctions)
    this.roadSpeed += (Math.max(2, Math.min(9, (v / n) * 0.75)) - this.roadSpeed) * 0.2;
  }

  /** Rides so far on each line (by route id), carried over when the world is rebuilt. */
  private rideTotals = new Map<number, number>();

  /** Subway riders on their way, as [time they get there, person]. */
  private metroDue: [number, number][] = [];
  /** People on each subway line now. */
  private metroLoad: number[] = [];
  /** Subway riders whose trip is over by `t` get out at their stop. */
  private metroArrive(t: number): void {
    if (!this.metroDue.length) return;
    const left: [number, number][] = [];
    for (const [due, p] of this.metroDue) {
      if (due > t || this.state[p] !== RIDING) { if (this.state[p] === RIDING) left.push([due, p]); continue; }
      const li = this.rideLine[p];
      this.metroLoad[li] = Math.max(0, (this.metroLoad[li] ?? 1) - 1);
      if (this.lines[li]) this.alight(p, li); else { this.state[p] = PARKED; this.at[p] = this.dest[p]; this.rideLine[p] = -1; this.advanceLeg(p); }
    }
    this.metroDue = left;
    if (!left.length) this.metroLoad = [];
  }

  private alight(p: number, li: number): void {
    const b = this.dest[p];
    const next = this.nextLine[p];
    if (next >= 0) {
      // Changing lines: this line has had its ride, and the trip goes on.
      this.nextLine[p] = -1;
      this.lineRides[li]++;
      this.lineRidesToday[li]++;
      this.startRide(p, { line: next, s1: this.nextFrom[p], s2: this.nextTo[p] }, b, this.nextTime[p], true);
      return;
    }
    this.state[p] = PARKED;
    this.at[p] = b;
    this.rideLine[p] = -1;
    this.rides++;
    if (this.rideFree[p]) { this.freeRides++; this.rideFree[p] = 0; }
    this.lineRides[li]++;
    this.lineRidesToday[li]++;
    this.tripsToday++;
    if (b !== this.home[p] && b !== this.work[p]) this.visit(b);
    if (this.legs[p][this.leg[p]]?.away) this.supply.travel(b);
    const tt = this.simTime - this.departT[p];
    this.myTrips[p]++;
    // (the average trip, and a home's, are of people who could have driven: people with no car, who walk to the stop
    // and wait for the bus because they must, aren't held against the town's traffic)
    if (!this.noCar[p]) { this.tripEma += (tt - this.tripEma) * 0.02; this.myLast[p] = tt; }
    this.advanceLeg(p);
  }

  /**
   * A short trip is made on foot: the car stays where it is parked and never
   * touches the road. How far counts as short differs from person to person
   * (250 to 600 m as the crow flies). This is what lets a dense downtown work:
   * the people who live a few blocks from the office are not in the traffic,
   * and the people who drive in from the suburbs are.
   */
  private walks(i: number, from: number, dest: number): boolean {
    const a = this.buildings[from], b = this.buildings[dest];
    if (!a || !b || !this.walking) return false;
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (d > WALK_TRIP_MIN + (hashInt(i * 31 + 7) % 1000) / 1000 * (WALK_TRIP_MAX - WALK_TRIP_MIN)) return false;
    this.walked++;
    this.at[i] = dest;
    if (dest !== this.home[i] && dest !== this.work[i]) this.visit(dest);
    this.advanceLeg(i);
    if (this.nextT[i] !== Infinity) this.nextT[i] += (d * 1.3) / WALK_SPEED; // (streets aren't straight lines)
    return true;
  }
  /** Trips made on foot so far. */
  walked = 0;
  /** Whether anyone walks (tests of driving turn it off: their towns are a few hundred metres across). */
  walking = true;

  /** No car and no bus: somebody gives them a lift (and the car comes along, to keep things simple). */
  private taxi(i: number, dest: number): void {
    this.taxis++;
    if (this.legs[i][this.leg[i]]?.away) this.supply.travel(dest);
    if (this.noCar[i]) { this.at[i] = dest; this.state[i] = PARKED; this.advanceLeg(i); return; } // (and no car comes along)
    this.freeSpace(i);
    this.at[i] = dest;
    this.state[i] = PARKED;
    if (!this.takeSpace(i, dest)) this.space[i] = -1;
    this.carAt[i] = dest;
    this.advanceLeg(i);
  }

  /** Riders who waited too long give up on the bus. */
  private transitTimeouts(): void {
    if (!this.lines.length || this.tick % 10) return;
    for (const l of this.lines) {
      for (const w of l.waiting) {
        for (let k = w.length - 1; k >= 0; k--) {
          const p = w[k];
          if (this.simTime - this.waitStart[p] < WAIT_MAX) continue;
          w.splice(k, 1);
          this.state[p] = PARKED;
          this.rideLine[p] = -1;
          this.nextLine[p] = -1;
          this.taxi(p, this.dest[p]);
        }
      }
    }
  }

  /** Arrive, or (drive-through full) stop right here on the road and wait. */
  private tryArrive(i: number, dt: number): void {
    const b = this.dest[i];
    if (this.thru[i]) {
      const q = this.dq[b], cap = this.buildings[b].queue!.length;
      if (q.length < cap) {
        this.occ[this.piece[i]]--;
        this.state[i] = QUEUED;
        this.piece[i] = -1;
        this.at[i] = b;
        this.carAt[i] = b;
        if (!q.length) this.dqTimer[b] = SERVICE;
        q.push(i);
        this.tripsToday++;
        this.visit(b);
        const tt = this.simTime - this.departT[i];
        this.tripEma += (tt - this.tripEma) * 0.02;
        this.myTrips[i]++; this.myLast[i] = tt;
        return;
      }
      // Queue spills onto the road: block the lane (traffic behind waits) until a slot opens.
      if (this.holdT[i] === 0) this.spills++;
      this.holdT[i] += dt;
      this.s[i] = this.destS[i];
      this.v[i] = 0;
      this.stuck[i] = 0;
      if (this.holdT[i] < HOLD_MAX) return;
      this.thru[i] = 0; // give up and park like everyone else
    }
    this.arrive(i);
  }

  /** Hand out food at every drive-through window; served cars drive off. */
  private serveDriveThroughs(dt: number): void {
    for (let b = 0; b < this.dq.length; b++) {
      const q = this.dq[b];
      if (!q.length) continue;
      this.dqTimer[b] -= dt;
      if (this.dqTimer[b] > 0) continue;
      const i = q.shift()!;
      this.state[i] = PARKED;
      this.space[i] = -1;
      this.carAt[i] = b;
      this.thru[i] = 0;
      this.advanceLeg(i);
      this.nextT[i] = Math.min(this.nextT[i], this.gameTime); // no dwell: eat in the car
      this.dqTimer[b] = SERVICE;
    }
  }

  private arrive(i: number): void {
    const b = this.dest[i];
    this.occ[this.piece[i]]--;
    if (this.takeSpace(i, b)) {
      this.carAt[i] = b;
      if (this.buildings[b].kind === 'gas') this.fuel[i] = TANK_KM * (0.85 + this.rnd() * 0.15);
      this.state[i] = PARKED;
      this.at[i] = b;
      this.piece[i] = -1;
      if (i < this.nCars) { // deliveries aren't shopping trips, and don't count towards the average commute
        this.tripsToday++;
        if (b !== this.home[i] && b !== this.work[i]) this.visit(b);
        const tt = this.simTime - this.departT[i];
        this.tripEma += (tt - this.tripEma) * 0.02;
        this.myTrips[i]++; this.myLast[i] = tt;
        if (this.legs[i][this.leg[i]]?.away) this.supply.travel(b);
      } else if (this.cls[i] === TRUCK_FLEET) this.haul(i, b, this.legs[i][this.leg[i]]);
      this.advanceLeg(i);
      return;
    }
    // Lot full: circle the block and try again, then give up and go home.
    this.failedParking++;
    if (i < this.nCars) this.missedParking(b);
    this.attempts[i]++;
    const P = this.g.pieces, pid = this.piece[i];
    this.occ[pid]++;
    const target = this.attempts[i] >= 3 ? this.home[i] : b;
    if (target !== b) this.dest[i] = target;
    const outs = P[pid].out;
    const lane = outs.length ? P[outs[(this.rnd() * outs.length) | 0]].to : pid;
    const r = this.findRoute([{ lane, s: 0, penalty: 0 }], this.goalsFor(target));
    if (!r) { this.dest[i] = this.home[i]; this.teleportHome(i); return; }
    const first = P[pid].edge;
    this.route[i] = Int32Array.from(lane === pid ? r.route : [first, ...r.route]);
    this.ri[i] = 0;
    this.destLane[i] = r.goal.lane;
    this.destS[i] = r.goal.s;
    this.plan[i] = -1;
    this.chooseWant(i);
  }

  private teleportHome(i: number): void {
    this.occ[this.piece[i]]--;
    this.state[i] = PARKED;
    this.at[i] = this.home[i];
    this.piece[i] = -1;
    this.takeSpace(i, this.home[i]);
    this.carAt[i] = this.home[i];
    this.advanceLeg(i);
  }

  private updateEdgeStats(): void {
    const k = Math.min(1, this.statAcc / 5);
    for (let e = 0; e < this.edgeSpeed.length; e++) {
      const free = this.g.edges[e].speed;
      const target = this.edgeCnt[e] > 0 ? this.edgeSum[e] / this.edgeCnt[e] : free;
      this.edgeSpeed[e] += (Math.min(free, target) - this.edgeSpeed[e]) * k;
      this.edgeVol[e] = this.edgeCnt[e] / Math.max(1, this.statAcc / SIM_DT);
    }
    this.edgeSum.fill(0);
    this.edgeCnt.fill(0);
    this.induced = clamp((REF_TRIP / Math.max(30, this.tripEma)) ** 0.6, 0.5, 2);
    for (let j = 0; j < this.jDelay.length; j++) {
      if (this.jPass[j] > 0 || this.jWait[j] > 0) this.jDelay[j] += (this.jWait[j] / Math.max(1, this.jPass[j]) - this.jDelay[j]) * Math.min(1, k * 2);
      else this.jDelay[j] *= 1 - k;
      this.jQueue[j] = this.jQueueNow[j];
    }
    this.jWait.fill(0);
    this.jPass.fill(0);
    this.statAcc = 0;
  }

  // ================================================================ output

  /**
   * Where every vehicle is drawn: x, height, -y and heading, four numbers each.
   *
   * The simulation itself moves a car between the road and its parking space
   * (or a drive-through lane, or the next place in its queue) in one step. Here
   * that step is drawn out: whenever a car changes what it is doing, it is
   * shown driving the few metres between where it was and where it now is,
   * over a few seconds, on a curve that leaves along one heading and arrives
   * along the other. Pulling into a space, backing out of one, turning into a
   * drive-through and creeping up its queue all come from this. A car bound
   * for an underground garage drives to its ramp and then disappears.
   */
  writePositions(out: Float32Array): void {
    const P = this.g.pieces;
    const tmp = { x: 0, y: 0, h: 0, a: 0 };
    const M = this.pose;
    if (M.of !== this.key || M.mode.length !== this.n) {
      // The vehicles were renumbered (the world changed): carry each one's pose over by its name, so a car that is
      // half way into a parking space stays there. Newcomers start with no history.
      const old = { ...M }, moved = old.of === this.renumberedFrom ? this.renumberedOldOf : null;
      // (by the change of numbering, when the last draw was of the numbering before it; else by name)
      const where = moved ? null : new Map(old.of.map((k, i) => [k, i]));
      M.of = this.key;
      M.mode = new Int16Array(this.n).fill(-1);
      M.x = new Float32Array(this.n); M.y = new Float32Array(this.n); M.a = new Float32Array(this.n);
      M.t0 = new Float64Array(this.n).fill(-1); M.dur = new Float32Array(this.n);
      M.x0 = new Float32Array(this.n); M.y0 = new Float32Array(this.n); M.a0 = new Float32Array(this.n);
      for (let i = 0; i < this.n; i++) {
        const j = moved ? moved[i] : where!.get(this.key[i]) ?? -1;
        if (j < 0 || j >= old.mode.length) continue;
        M.mode[i] = old.mode[j]; M.x[i] = old.x[j]; M.y[i] = old.y[j]; M.a[i] = old.a[j];
        M.t0[i] = old.t0[j]; M.dur[i] = old.dur[j]; M.x0[i] = old.x0[j]; M.y0[i] = old.y0[j]; M.a0[i] = old.a0[j];
      }
    }
    const elapsed = Math.max(0, this.simTime - M.at);
    M.at = this.simTime;
    for (let i = 0; i < this.n; i++) {
      const o = i * 4;
      // Where the simulation has it: a place, a heading, whether it can be seen there, and what it is doing
      // (0 nowhere, 1 driving, 2 parked in sight, 3 parked out of sight, 100+ a place in a drive-through queue).
      let x = 0, y = 0, h = 0, ang = 0, mode = 0, seen = false;
      if (i >= this.nPeople && this.state[i] !== DRIVING) mode = 0;
      else if (this.state[i] === DRIVING) {
        pieceAt(P[this.piece[i]], this.s[i], tmp);
        x = tmp.x; y = tmp.y; h = tmp.h; ang = tmp.a; mode = 1; seen = true;
      } else if (this.state[i] === QUEUED) {
        const q = this.dq[this.at[i]], slots = this.buildings[this.at[i]].queue!;
        const k = Math.min(slots.length - 1, q.indexOf(i)), sp = slots[k];
        x = sp.x; y = sp.y; ang = sp.a; mode = 100 + k; seen = true;
      } else if (this.space[i] >= 0) {
        const sp = this.space[i];
        x = this.spaceX[sp]; y = this.spaceY[sp]; ang = this.spaceA[sp];
        seen = !this.spaceHidden[sp]; mode = seen ? 2 : 3;
      }
      // A change of what it is doing: drive there from wherever it was last drawn (unless that is nowhere, or far away,
      // which is a lift home or a new world, not a manoeuvre).
      const was = M.mode[i], ddx = x - M.x[i], ddy = y - M.y[i], d = Math.sqrt(ddx * ddx + ddy * ddy); // (Math.hypot is several times slower, for every vehicle every tick)
      // (also: a parked car that is suddenly somewhere else, and a driving one that has moved further than it could
      // have driven, which is a car sent round the block from a full car park)
      const moved = was !== mode || (M.t0[i] < 0 && d > (mode === 1 ? (this.unseen.active && !this.unseen.near[this.piece[i]] ? Infinity /* (it moves in long steps out there) */ : this.v[i] * elapsed * 1.5 + 6) : 1.5)); // (not while a manoeuvre is under way: then it is meant to be elsewhere)
      if (moved && was > 0 && mode > 0 && !(was === 3 && mode === 3)) {
        if (d > 1.5 && d < 90) { M.t0[i] = this.simTime; M.dur[i] = Math.max(1.6, Math.min(14, d / 5)); /* car-park speed: about 5 m/s */ M.x0[i] = M.x[i] - (mode === 1 ? x : 0); M.y0[i] = M.y[i] - (mode === 1 ? y : 0); M.a0[i] = M.a[i]; } // (for a car joining the road: how far off it started)
        else M.t0[i] = -1;
      } else if (mode <= 0) M.t0[i] = -1;
      M.mode[i] = mode;
      let u = M.t0[i] >= 0 ? (this.simTime - M.t0[i]) / M.dur[i] : 1;
      if (u >= 1 || u < 0) { M.t0[i] = -1; u = 1; }
      if (u < 1) {
        // Mid-manoeuvre: a curve from the old place to the new, leaving along the old heading (backwards, if the
        // new place is behind) and arriving along the new one.
        if (mode === 1) {
          // Joining the road: the car is already moving along it, so the gap to where it started closes steadily
          // instead (a curve to a target that is itself turning corners would lurch).
          const e1 = u * u * (3 - 2 * u);
          M.x[i] = x + M.x0[i] * (1 - e1); M.y[i] = y + M.y0[i] * (1 - e1); M.a[i] = steer(M.a[i], ang, TURN_RATE * elapsed);
          out[o] = M.x[i]; out[o + 1] = h * e1; out[o + 2] = -M.y[i]; out[o + 3] = M.a[i];
          continue;
        }
        const x0 = M.x0[i], y0 = M.y0[i], a0 = M.a0[i], dx = x - x0, dy = y - y0, k = Math.hypot(dx, dy) * 0.42;
        const s0 = Math.cos(a0) * dx + Math.sin(a0) * dy >= 0 ? 1 : -1, s1 = Math.cos(ang) * dx + Math.sin(ang) * dy >= 0 ? 1 : -1;
        const x1 = x0 + Math.cos(a0) * k * s0, y1 = y0 + Math.sin(a0) * k * s0, x2 = x - Math.cos(ang) * k * s1, y2 = y - Math.sin(ang) * k * s1;
        const e = u * u * (3 - 2 * u), m = 1 - e;
        const px = m * m * m * x0 + 3 * m * m * e * x1 + 3 * m * e * e * x2 + e * e * e * x;
        const py = m * m * m * y0 + 3 * m * m * e * y1 + 3 * m * e * e * y2 + e * e * e * y;
        // It points the way it is moving (or straight back from it, when reversing out), settling to its place's heading at the end.
        const vx = px - M.x[i], vy = py - M.y[i], along = Math.atan2(vy, vx);
        const want = u > 0.8 || Math.hypot(vx, vy) < 0.02 ? ang : Math.cos(along - M.a[i]) >= 0 ? along : along + Math.PI;
        M.x[i] = px; M.y[i] = py; M.a[i] = steer(M.a[i], want, TURN_RATE * elapsed);
        out[o] = px; out[o + 1] = h * e; out[o + 2] = -py; out[o + 3] = M.a[i];
        // (the remembered pose is where it is drawn, so a second change mid-manoeuvre carries on from there)
        continue;
      }
      M.x[i] = x; M.y[i] = y; M.a[i] = ang;
      if (seen) { out[o] = x; out[o + 1] = h; out[o + 2] = -y; out[o + 3] = ang; }
      else { out[o] = 0; out[o + 1] = -500; out[o + 2] = 0; out[o + 3] = 0; }
    }
  }
  /** What each vehicle was last drawn doing, and the manoeuvre it is in the middle of (see writePositions). */
  private pose = { at: 0, of: [] as string[], mode: new Int16Array(0), x: new Float32Array(0), y: new Float32Array(0), a: new Float32Array(0), t0: new Float64Array(0), dur: new Float32Array(0), x0: new Float32Array(0), y0: new Float32Array(0), a0: new Float32Array(0) };

  private missedParking(b: number): void {
    const id = this.buildings[b].id, m = this.parkMiss.get(id);
    if (m) { m.n = m.n * Math.pow(0.5, (this.gameTime - m.at) / PARK_MISS_HALF_LIFE) + 1; m.at = this.gameTime; } else this.parkMiss.set(id, { n: 1, at: this.gameTime });
  }

  /** Per building (in order), how many cars an hour have lately been finding no space there (the Parking view). */
  parkingMisses(): Float32Array {
    const out = new Float32Array(this.buildings.length), live = new Set<number>(), perHour = (Math.LN2 / PARK_MISS_HALF_LIFE) * 3600;
    this.buildings.forEach((bd, b) => {
      live.add(bd.id);
      const m = this.parkMiss.get(bd.id);
      if (m) out[b] = m.n * Math.pow(0.5, (this.gameTime - m.at) / PARK_MISS_HALF_LIFE) * perHour;
    });
    for (const id of this.parkMiss.keys()) if (!live.has(id)) this.parkMiss.delete(id); // (bulldozed)
    return out;
  }

  stats(): SimStats {
    let driving = 0, vs = 0, riding = 0, waiting = 0;
    for (let i = 0; i < this.n; i++) {
      const st = this.state[i];
      if (st === DRIVING) { driving++; vs += this.v[i]; } else if (st === RIDING) riding++; else if (st === WAITING) waiting++;
    }
    return {
      clock: this.gameTime, driving, parked: this.n - driving, drivers: this.nDrivers, carless: this.nCars - this.nDrivers, tripsToday: this.tripsToday,
      metres: this.metres, hwMetres: this.hwMetres, employed: this.work.reduce((m, w) => m + (w >= 0 ? 1 : 0), 0), jobs: this.buildings.reduce((m, b) => m + b.jobs, 0),
      avgTrip: this.tripEma, avgSpeed: driving ? vs / driving : 0, induced: this.induced, failedParking: this.failedParking, stepMs: this.lastStepMs,
      rides: this.rides, freeRides: this.freeRides, riding, waiting, taxis: this.taxis, buses: this.nBuses, trams: this.n - this.nPeople - this.nBuses, trains: this.lines.reduce((m, l) => m + (l.metro ? l.buses : 0), 0), trucks: this.nPeople - this.nCars,
      freight: { ...this.supply.totals, ...this.supply.shelves(), calls: this.supply.calls.sea + this.supply.calls.rail + this.supply.calls.air },
    };
  }

  /** Haulage trucks on the road with a load on board now. */
  loaded(): number {
    let n = 0;
    for (let i = this.nCars; i < this.nPeople; i++) if (this.cargo[i] > 0 && this.state[i] === DRIVING) n++;
    return n;
  }

  /**
   * Whose cars are on each road: adds, for every car driving now, one to
   * `out[edge * groups + group of the building it lives in]`.
   */
  edgeOrigins(groupOf: Uint8Array, groups: number, out: Float32Array): void {
    const P = this.g.pieces;
    for (let i = 0; i < this.nCars; i++) {
      if (this.state[i] !== DRIVING) continue;
      const p = P[this.piece[i]];
      if (p && p.kind === 0) out[p.edge * groups + groupOf[this.home[i]]]++;
    }
  }

  /** Parked cars per building (for inspection). */
  occupancy(b: number): { used: number; total: number } {
    let used = 0;
    for (let k = 0; k < this.bSpaceN[b]; k++) if (this.spaceOcc[this.bSpace0[b] + k] >= 0) used++;
    return { used, total: this.bSpaceN[b] };
  }
}

/** How fast a manoeuvring car swings round, radians a second. */
const TURN_RATE = 1.9;
/** Turn heading `a` towards `to` by at most `max` radians, the short way round. */
function steer(a: number, to: number, max: number): number {
  const d = Math.atan2(Math.sin(to - a), Math.cos(to - a));
  return a + Math.max(-max, Math.min(max, d));
}


function hashInt(x: number): number {
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  return (x ^ (x >>> 16)) >>> 0;
}

function pieceAtXY(p: Piece, s: number): { x: number; y: number } {
  const o = { x: 0, y: 0, h: 0, a: 0 };
  pieceAt(p, s, o);
  return o;
}

/** How many cars household h of a building has. */
function carsOf(b: SimBuilding, h: number): number {
  // Houses have a car or two each. In an apartment block some households have none: they walk, or take the bus.
  const roll = hashInt(b.id * 7 + h) % 10;
  // Terraces come between: one car, mostly.
  return b.cars !== undefined ? (roll < b.cars * 10 ? 1 : 0) : b.kind === 'apartments' || b.kind === 'walkup' ? (roll < APARTMENT_CARS ? 1 : 0) : b.kind === 'rowhouse' ? (roll < 7 ? 1 : 0) : 1 + (roll < 3 ? 1 : 0);
}

/** How a new list of buildings lines up with the one the simulation had. */
interface BuildingMatch {
  /** Each building's place in the old list (-1: new), and each old building's place in the new one (-1: gone). */
  from: Int32Array;
  to: Int32Array;
  /** Per building, whether it is there with the same residents and spaces as before. */
  kept: Uint8Array;
  /** Every building where it was and as it was. */
  inPlace: boolean;
  /** An old building has gone, or has a different place in the list (only new ones at the end: false). */
  moved: boolean;
}

function matchBuildings(prev: SimBuilding[], B: SimBuilding[]): BuildingMatch {
  const from = new Int32Array(B.length).fill(-1), to = new Int32Array(prev.length).fill(-1), kept = new Uint8Array(B.length);
  let index: Map<number, number> | null = null;
  let inPlace = B.length === prev.length, moved = false;
  for (let b = 0; b < B.length; b++) {
    // (nearly always where it was: looked up only otherwise)
    let o: number | undefined = b;
    if (b >= prev.length || prev[b].id !== B[b].id) {
      if (!index) { index = new Map(); for (let k = 0; k < prev.length; k++) index.set(prev[k].id, k); }
      o = index.get(B[b].id);
    }
    if (o === undefined) { inPlace = false; continue; }
    from[b] = o;
    to[o] = b;
    const a = prev[o], c = B[b];
    if (a.households === c.households && a.cars === c.cars && a.kind === c.kind && sameSpaces(a.spaces, c.spaces)) kept[b] = 1;
    if (o !== b) moved = true;
    if (o !== b || !kept[b]) inPlace = false;
  }
  for (let k = 0; k < prev.length && !moved; k++) if (to[k] < 0) moved = true;
  return { from, to, kept, inPlace, moved };
}

function sameSpaces(a: SimBuilding['spaces'], b: SimBuilding['spaces']): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let k = 0; k < a.length; k++) if (a[k].x !== b[k].x || a[k].y !== b[k].y || a[k].a !== b[k].a || a[k].truck !== b[k].truck || !a[k].hidden !== !b[k].hidden) return false;
  return true;
}

function sameAccess(a: SimBuilding['access'], b: SimBuilding['access']): boolean {
  return a === b || (!!a && !!b && a.seg === b.seg && a.side === b.side && a.x === b.x && a.y === b.y);
}

/** A Line's stops out to the last and back (as world/trams.ts outAndBack: the sim keeps clear of the world's modules). */
const outAndBack = <T>(stops: T[]): T[] => (stops.length < 3 ? stops : [...stops, ...stops.slice(1, -1).reverse()]);

/** The same lines running as before, with the same stops in the same places? (Their vehicles and riders can carry on.) */
function sameLines(a: Line[], b: Line[]): boolean {
  if (a.length !== b.length) return false;
  for (let k = 0; k < a.length; k++) {
    const p = a[k], q = b[k];
    if (p.id !== q.id || p.buses !== q.buses || p.tram !== q.tram || p.metro !== q.metro || p.shuttle !== q.shuttle || p.stops.length !== q.stops.length) return false;
    for (let s = 0; s < p.stops.length; s++) if (p.stops[s].x !== q.stops[s].x || p.stops[s].y !== q.stops[s].y) return false;
  }
  return true;
}
