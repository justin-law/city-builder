import { bez, cubicLength, type V2 } from '../net/geometry';
import type { RoadNetwork } from '../net/network';
import { densityGrid, DENSITY_CELL, perHectare } from './density';
import type { Building } from './buildings';

/**
 * Where a town stops, worked out from what is built: one world's part of it (the front puts the worlds together: placeBook.ts).
 *
 * Homes and jobs per 100 m square, those over a threshold, small gaps closed, connected patches, and each patch's squares given to the
 * nearest named place in or near it. Nothing here is drawn by a player: a pin says what a place is called, the buildings where it ends.
 */

/** A household, in people. Every figure a player sees counts people; this is the only place that says how many. */
export const PEOPLE_PER_HOUSEHOLD = 2.5;
export const peopleOf = (households: number): number => Math.round(households * PEOPLE_PER_HOUSEHOLD);
/**
 * People plus jobs per hectare for a square to join the built-up area, and to stay in it once it has: the gap stops the edge flickering.
 * People, not homes: a street of houses is about 7 homes a hectare, and a town of them has to count, where a farm (5 jobs a hectare) doesn't.
 */
export const JOIN_PER_HA = 8, STAY_PER_HA = 4;
/**
 * How many squares a closing grows by and shrinks back. A closing of r squares bridges a gap of 2r: this one, up to 200 m. (Two would
 * bridge 400 m, and houses 400 m apart are two towns.)
 */
export const BRIDGE_CELLS = 1;
/** A patch with fewer homes than this is not a town. */
export const MIN_HOUSEHOLDS = 50;
/** A pin this near a patch (or in it) names it. */
export const PIN_WITHIN = 1000;
/** A part cut off from its town stays its town's for this many game days. */
export const GRACE_DAYS = 3;
/** Roads are looked at every so often along their length: at least once in any square they cross. */
const ROAD_STEP = 40;
/** How far an outline may stray from the squares, in metres. */
const OUTLINE_TOLERANCE = 25;

/** What a town adds up to. All of it can be added to another's. */
export interface Figures {
  households: number; jobs: number;
  /** Square kilometres. */
  km2: number;
  /** Households by income band (low, middle, high). */
  bands: [number, number, number];
  /** Desirability times households: divide by `households` for the town's. */
  desire: number;
  /**
   * What the desirability is made of: households whose parts are known (homes scored in the last hour), then each
   * part (DESIRE_KEYS order) times households. Left out where none are known (and in reports from before it).
   */
  why?: number[];
  /** Seconds of commute times homes with one, and how many homes that is. */
  commute: number; commuters: number;
  /** Who works, and in which patch (this world's numbering). */
  workers: number; to: Record<string, number>;
  /** Buildings credited to each player. */
  builders: Record<string, number>;
}

export const noFigures = (): Figures => ({ households: 0, jobs: 0, km2: 0, bands: [0, 0, 0], desire: 0, commute: 0, commuters: 0, workers: 0, to: {}, builders: {} });

/** Add b to a. */
export function addFigures(a: Figures, b: Figures): Figures {
  a.households += b.households; a.jobs += b.jobs; a.km2 += b.km2;
  for (let k = 0; k < 3; k++) a.bands[k] += b.bands[k];
  // (an older report may carry fewer entries than a newer one: what one leaves out counts as nothing)
  if (b.why) { const w = (a.why ??= b.why.map(() => 0)); for (let k = 0; k < b.why.length; k++) w[k] = (w[k] ?? 0) + b.why[k]; }
  a.desire += b.desire; a.commute += b.commute; a.commuters += b.commuters; a.workers += b.workers;
  for (const [id, n] of Object.entries(b.to)) a.to[id] = (a.to[id] ?? 0) + n;
  for (const [id, n] of Object.entries(b.builders)) a.builders[id] = (a.builders[id] ?? 0) + n;
  return a;
}

/** A closed outline, x0, y0, x1, y1 ... in the world's metres: anticlockwise round land, clockwise round a hole. */
export type Ring = number[];

/** Squares of a patch near a border of the world: side (0 west, 1 east, 2 south, 3 north), from and to along it in metres, and how many squares in. */
export type EdgeRun = [side: number, from: number, to: number, depth: number];

export interface PlacePatch { id: number; households: number; rings: Ring[]; edge: EdgeRun[] }

/** The share of a patch that goes to one pin, or to none. */
export interface PlacePart {
  patch: number;
  pin: string | null;
  /** The pin is in a world next door, and further off than PIN_WITHIN: it only counts if that world's patch joins this one. */
  across?: true;
  /** Cut off from `pin`, and kept for it for now. */
  grace?: true;
  fig: Figures;
  /** Its outline, when it isn't the whole patch's. */
  rings?: Ring[];
  /** Its middle. */
  at: V2;
}

/** What one world says once a game day. */
export interface PlaceReport {
  day: number;
  patches: PlacePatch[];
  parts: PlacePart[];
  /** Homes near a pin that aren't in any patch: a place still too small to be a town. */
  loose: Record<string, number>;
  /** What the players in uilders are called (filled in by the world, which knows). */
  names?: Record<string, string>;
}

/** What a world remembers from one survey to the next. */
export interface PlaceMemory {
  /** Squares that were built up. */
  mask: Set<number>;
  /** Each square's town, and the last game day it was properly that town's. */
  credit: Map<number, { pin: string; day: number }>;
}

export interface PlaceRoad { highway: boolean; pts: V2[] }

export type PlaceBuilding = Pick<Building, 'id' | 'ox' | 'oy' | 'ux' | 'uy' | 'vx' | 'vy' | 'w' | 'd' | 'households' | 'jobs' | 'wealth' | 'desire'>;

export interface SurveyInput {
  buildings: Iterable<PlaceBuilding>;
  /** The world spans ±half. */
  half: number;
  pins: { id: string; x: number; y: number }[];
  roads?: Iterable<PlaceRoad>;
  isWater?(x: number, y: number): boolean;
  /** The game day. */
  day: number;
  memory?: PlaceMemory | null;
  /** Who gets the credit for a building (playerStats.ts creditOf). */
  credit?(b: PlaceBuilding): string | undefined;
  /** Each home's parts of desirability, in tenths, by building id (Living.homeParts). */
  parts?: Map<number, ArrayLike<number>>;
  /** Each home's commute in seconds, by building id (TrafficSim.homeTrips). */
  trips?: Map<number, number>;
  /** Each worker's home and workplace, as building ids. */
  commutes?: Iterable<readonly [number, number]>;
}

/** A road's points every so often, for a survey. A tunnel isn't on the land at all. */
export function placeRoads(net: Pick<RoadNetwork, 'segs' | 'cubic'>): PlaceRoad[] {
  const out: PlaceRoad[] = [];
  for (const s of net.segs.values()) {
    if (s.tunnel) continue;
    const c = net.cubic(s), n = Math.max(1, Math.ceil(cubicLength(c) / ROAD_STEP)), pts: V2[] = [];
    for (let k = 0; k <= n; k++) pts.push(bez(c, k / n));
    out.push({ highway: s.type === 'highway' || s.type === 'ramp', pts });
  }
  return out;
}

/** One world's survey: its report, and what to remember for the next. */
export function surveyPlaces(o: SurveyInput): { report: PlaceReport; memory: PlaceMemory } {
  const buildings = [...o.buildings], half = o.half, n = Math.max(1, Math.floor((half * 2) / DENSITY_CELL));
  // (the squares fit the world exactly, so those of two cells side by side meet at the border. A hair over, or rounding could make one more than n.)
  const g = densityGrid(buildings.map((b) => (b.households > 0 ? { ...b, households: b.households * PEOPLE_PER_HOUSEHOLD } : b)), half, ((half * 2) / n) * (1 + 1e-12)), cell = g.cell, N = n * n;
  const squareOf = (x: number, y: number): number => {
    const i = Math.floor((x + half) / cell), j = Math.floor((y + half) / cell);
    return i >= 0 && j >= 0 && i < n && j < n ? j * n + i : -1;
  };
  const centreX = (i: number) => -half + (i + 0.5) * cell;

  // Built up: over the threshold, or still over the lower one for a square that was in.
  const mask = new Uint8Array(N), inMask: number[] = [], kept = new Set<number>();
  for (let k = 0; k < N; k++) {
    if (g.count[k] <= 0) continue;
    // (a hair of slack: the squares are a hair over a hectare, and exactly on the threshold is on it)
    const d = perHectare(g, k) + 1e-6;
    if (d >= JOIN_PER_HA || (d >= STAY_PER_HA && o.memory?.mask.has(k))) { mask[k] = 1; inMask.push(k); kept.add(k); }
  }

  // What can't bridge a gap: water, and a highway with nothing else there. A street across either can.
  const highway = new Uint8Array(N), street = new Uint8Array(N);
  for (const r of o.roads ?? []) for (const p of r.pts) { const k = squareOf(p.x, p.y); if (k >= 0) (r.highway ? highway : street)[k] = 1; }
  const known = new Int8Array(N);
  const blocked = (k: number): boolean => {
    if (!known[k]) {
      const open = g.count[k] > 0 || street[k] === 1;
      known[k] = !open && (highway[k] === 1 || !!o.isWater?.(centreX(k % n), centreX(Math.floor(k / n)))) ? 1 : 2;
    }
    return known[k] === 1;
  };

  // Close small gaps: grow, then shrink back. A blocked square is never grown into, and doesn't stop what is beside it staying: a street across a highway joins what is either side.
  const grown = mask.slice(), R = BRIDGE_CELLS;
  for (const k of inMask) {
    const i = k % n, j = Math.floor(k / n);
    for (let y = Math.max(0, j - R); y <= Math.min(n - 1, j + R); y++) for (let x = Math.max(0, i - R); x <= Math.min(n - 1, i + R); x++) {
      const q = y * n + x;
      if (!grown[q] && !blocked(q)) grown[q] = 1;
    }
  }
  const closed = mask.slice();
  const near = new Set<number>();
  for (const k of inMask) {
    const i = k % n, j = Math.floor(k / n);
    for (let y = Math.max(0, j - R); y <= Math.min(n - 1, j + R); y++) for (let x = Math.max(0, i - R); x <= Math.min(n - 1, i + R); x++) if (!mask[y * n + x] && grown[y * n + x]) near.add(y * n + x);
  }
  for (const k of near) {
    const i = k % n, j = Math.floor(k / n);
    let all = i >= R && j >= R && i < n - R && j < n - R;
    for (let y = j - R; all && y <= j + R; y++) for (let x = i - R; all && x <= i + R; x++) if (!grown[y * n + x] && !blocked(y * n + x)) all = false;
    if (all) closed[k] = 1;
  }

  // Connected patches, corners counting, unless both squares across the corner are blocked (a highway on the diagonal).
  const label = new Int32Array(N).fill(-1), stack: number[] = [], members: number[][] = [];
  for (let k = 0; k < N; k++) {
    if (!closed[k] || label[k] >= 0) continue;
    const id = members.length, list: number[] = [];
    members.push(list);
    label[k] = id;
    stack.push(k);
    while (stack.length) {
      const q = stack.pop()!, i = q % n, j = Math.floor(q / n);
      list.push(q);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = i + dx, y = j + dy;
        if ((!dx && !dy) || x < 0 || y < 0 || x >= n || y >= n) continue;
        const o2 = y * n + x;
        if (!closed[o2] || label[o2] >= 0) continue;
        if (dx && dy && blocked(j * n + x) && blocked(y * n + i)) continue;
        label[o2] = id;
        stack.push(o2);
      }
    }
  }

  const centreOf = (b: PlaceBuilding) => squareOf(b.ox + (b.vx * b.d) / 2, b.oy + (b.vy * b.d) / 2);

  // Too few homes, and no border near that a world next door might carry on from: not a town.
  const homes = new Array<number>(members.length).fill(0);
  for (const b of buildings) { const k = centreOf(b); if (k >= 0 && label[k] >= 0) homes[label[k]] += b.households; }
  const depthOf = (k: number) => { const i = k % n, j = Math.floor(k / n); return Math.min(i, n - 1 - i, j, n - 1 - j); };
  const reach = BRIDGE_CELLS * 2;
  const stays = members.map((list, id) => homes[id] >= MIN_HOUSEHOLDS || list.some((k) => depthOf(k) <= reach));
  const newId = new Int32Array(members.length).fill(-1), patches: number[][] = [];
  members.forEach((list, id) => {
    if (stays[id]) { newId[id] = patches.length; patches.push(list); }
    else for (const k of list) label[k] = -1;
  });
  for (let k = 0; k < N; k++) if (label[k] >= 0) label[k] = newId[label[k]];

  // Which pins name which patches: in it, within PIN_WITHIN of it, or (not yet known for sure) across a border it reaches.
  const sides = patches.map((list) => {
    const s = [false, false, false, false];
    for (const k of list) {
      if (depthOf(k) > reach) continue;
      const i = k % n, j = Math.floor(k / n);
      if (i <= reach) s[0] = true;
      if (i >= n - 1 - reach) s[1] = true;
      if (j <= reach) s[2] = true;
      if (j >= n - 1 - reach) s[3] = true;
    }
    return s;
  });
  const namers = patches.map(() => new Map<number, boolean>()), W = Math.ceil(PIN_WITHIN / cell);
  o.pins.forEach((p, q) => {
    const i = Math.floor((p.x + half) / cell), j = Math.floor((p.y + half) / cell);
    for (let y = Math.max(0, j - W); y <= Math.min(n - 1, j + W); y++) for (let x = Math.max(0, i - W); x <= Math.min(n - 1, i + W); x++) {
      const id = label[y * n + x];
      if (id < 0 || namers[id].has(q)) continue;
      if (Math.hypot(centreX(x) - p.x, centreX(y) - p.y) <= PIN_WITHIN) namers[id].set(q, false);
    }
    const out = [p.x < -half, p.x >= half, p.y < -half, p.y >= half];
    if (out.some(Boolean)) patches.forEach((_, id) => { if (!namers[id].has(q) && out.some((o3, s) => o3 && sides[id][s])) namers[id].set(q, true); });
  });

  // Each square to the nearest; a patch with none may still be the town it was cut from.
  const live = new Set(o.pins.map((p) => p.id)), credit = new Map<number, { pin: string; day: number }>();
  const partOf = new Int32Array(N).fill(-1), parts: PlacePart[] = [], squares: number[][] = [];
  const openPart = (patch: number, pin: string | null, flags: Pick<PlacePart, 'across' | 'grace'>) => {
    parts.push({ patch, pin, ...flags, fig: noFigures(), at: { x: 0, y: 0 } });
    squares.push([]);
    return parts.length - 1;
  };
  patches.forEach((list, id) => {
    const names = [...namers[id]];
    if (names.length) {
      const by = new Map<number, number>();
      for (const k of list) {
        const x = centreX(k % n), y = centreX(Math.floor(k / n));
        let best = -1, d = Infinity;
        for (const [q] of names) { const e = Math.hypot(o.pins[q].x - x, o.pins[q].y - y); if (e < d) { d = e; best = q; } }
        let part = by.get(best);
        if (part === undefined) { part = openPart(id, o.pins[best].id, namers[id].get(best) ? { across: true } : {}); by.set(best, part); }
        partOf[k] = part;
        squares[part].push(k);
        credit.set(k, { pin: o.pins[best].id, day: o.day });
      }
      return;
    }
    // (the squares' stamps aren't renewed: they run out)
    const tally = new Map<string, number>();
    for (const k of list) { const c = o.memory?.credit.get(k); if (c && live.has(c.pin) && o.day - c.day <= GRACE_DAYS) tally.set(c.pin, (tally.get(c.pin) ?? 0) + 1); }
    const old = [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const part = openPart(id, old, old ? { grace: true } : {});
    for (const k of list) {
      partOf[k] = part;
      squares[part].push(k);
      const c = o.memory?.credit.get(k);
      if (old && c) credit.set(k, c);
    }
  });

  // One pass over the buildings adds up the figures.
  const loose: Record<string, number> = {}, byId = new Map<number, number>();
  for (const b of buildings) {
    const k = centreOf(b), part = k >= 0 ? partOf[k] : -1;
    if (part < 0) {
      if (b.households > 0) {
        let best: string | null = null, d = PIN_WITHIN;
        const x = b.ox + (b.vx * b.d) / 2, y = b.oy + (b.vy * b.d) / 2;
        for (const p of o.pins) { const e = Math.hypot(p.x - x, p.y - y); if (e <= d) { d = e; best = p.id; } }
        if (best) loose[best] = (loose[best] ?? 0) + b.households;
      }
      continue;
    }
    byId.set(b.id, part);
    const f = parts[part].fig;
    f.households += b.households;
    f.jobs += b.jobs;
    if (b.households > 0) {
      f.bands[b.wealth ?? 1] += b.households;
      f.desire += (b.desire ?? 60) * b.households;
      const q = o.parts?.get(b.id);
      if (q) { const w = (f.why ??= new Array(q.length + 1).fill(0)); w[0] += b.households; for (let k = 0; k < q.length; k++) w[k + 1] += (q[k] / 10) * b.households; }
      const t = o.trips?.get(b.id);
      if (t !== undefined) { f.commute += t * b.households; f.commuters += b.households; }
    }
    const who = o.credit?.(b);
    if (who) f.builders[who] = (f.builders[who] ?? 0) + 1;
  }
  for (const [home, work] of o.commutes ?? []) {
    const from = byId.get(home);
    if (from === undefined) continue;
    const f = parts[from].fig, to = byId.get(work);
    f.workers++;
    if (to !== undefined) { const p = String(parts[to].patch); f.to[p] = (f.to[p] ?? 0) + 1; }
  }

  // Outlines: a whole patch's, and each part's if it has to share.
  const shared = new Int32Array(patches.length);
  for (const p of parts) shared[p.patch]++;
  parts.forEach((p, id) => {
    const list = squares[id];
    p.fig.km2 = (list.length * cell * cell) / 1e6;
    let sx = 0, sy = 0;
    for (const k of list) { sx += centreX(k % n); sy += centreX(Math.floor(k / n)); }
    p.at = { x: Math.round(sx / list.length), y: Math.round(sy / list.length) };
    if (shared[p.patch] > 1) p.rings = outline(list, n, half, cell);
  });
  const report: PlaceReport = {
    day: o.day,
    patches: patches.map((list, id) => ({ id, households: parts.reduce((s, p) => s + (p.patch === id ? p.fig.households : 0), 0), rings: outline(list, n, half, cell), edge: edgeRuns(list, n, half, cell, reach) })),
    parts,
    loose,
  };
  return { report, memory: { mask: kept, credit } };
}

/** Where a patch comes near each border. */
function edgeRuns(list: number[], n: number, half: number, cell: number, reach: number): EdgeRun[] {
  const best = new Map<number, number>();
  for (const k of list) {
    const i = k % n, j = Math.floor(k / n);
    const see = (side: number, along: number, depth: number) => {
      if (depth > reach) return;
      const key = side * n + along, was = best.get(key);
      if (was === undefined || depth < was) best.set(key, depth);
    };
    see(0, j, i); see(1, j, n - 1 - i); see(2, i, j); see(3, i, n - 1 - j);
  }
  const keys = [...best.keys()].sort((a, b) => a - b), out: EdgeRun[] = [];
  for (const key of keys) {
    const side = Math.floor(key / n), along = key % n, depth = best.get(key)!, from = -half + along * cell, last = out[out.length - 1];
    if (last && last[0] === side && last[3] === depth && Math.abs(last[2] - from) < 1) last[2] = from + cell;
    else out.push([side, from, from + cell, depth]);
  }
  return out;
}

/**
 * These squares' outline: marching squares through the squares' middles, so a straight run lies on the squares' edge and a corner is cut
 * on the diagonal. Beyond the world counts as outside, and a run along its border lies exactly on the border. With the inside on the left.
 */
export function outline(squares: number[], n: number, half: number, cell: number): Ring[] {
  const on = new Set(squares), at = (i: number, j: number) => i >= 0 && j >= 0 && i < n && j < n && on.has(j * n + i);
  const W2 = n + 2, hEdge = (i: number, j: number) => 2 * ((j + 1) * W2 + (i + 1)), vEdge = (i: number, j: number) => 2 * ((j + 1) * W2 + (i + 1)) + 1;
  const next = new Map<number, number>(), blocks = new Set<number>();
  for (const k of squares) {
    const i = k % n, j = Math.floor(k / n);
    for (const y of [j - 1, j]) for (const x of [i - 1, i]) blocks.add((y + 1) * W2 + (x + 1));
  }
  for (const b of blocks) {
    const i = (b % W2) - 1, j = Math.floor(b / W2) - 1;
    const c = (at(i, j) ? 1 : 0) | (at(i + 1, j) ? 2 : 0) | (at(i + 1, j + 1) ? 4 : 0) | (at(i, j + 1) ? 8 : 0);
    const S = hEdge(i, j), N = hEdge(i, j + 1), Wv = vEdge(i, j), E = vEdge(i + 1, j);
    const link = (from: number, to: number) => next.set(from, to);
    switch (c) {
      case 1: link(S, Wv); break;
      case 2: link(E, S); break;
      case 4: link(N, E); break;
      case 8: link(Wv, N); break;
      case 3: link(E, Wv); break;
      case 6: link(N, S); break;
      case 12: link(Wv, E); break;
      case 9: link(S, N); break;
      case 7: link(N, Wv); break;
      case 14: link(Wv, S); break;
      case 13: link(S, E); break;
      case 11: link(E, N); break;
      // (across a corner counts as joined, as it does for patches)
      case 5: link(S, E); link(N, Wv); break;
      case 10: link(Wv, S); link(E, N); break;
    }
  }
  const point = (e: number): V2 => {
    const horizontal = e % 2 === 0, id = Math.floor(e / 2), i = (id % W2) - 1, j = Math.floor(id / W2) - 1;
    return horizontal ? { x: -half + (i + 1) * cell, y: -half + (j + 0.5) * cell } : { x: -half + (i + 0.5) * cell, y: -half + (j + 1) * cell };
  };
  const rings: Ring[] = [];
  for (const start of [...next.keys()]) {
    if (!next.has(start)) continue;
    const pts: V2[] = [];
    let e = start;
    while (next.has(e)) { pts.push(point(e)); const to = next.get(e)!; next.delete(e); e = to; }
    const kept = simplifyRing(pts, OUTLINE_TOLERANCE);
    if (kept.length >= 3) rings.push(kept.flatMap((p) => [Math.round(p.x), Math.round(p.y)]));
  }
  return rings;
}

/** Douglas-Peucker round a closed ring, from its two furthest-apart points. */
function simplifyRing(pts: V2[], tol: number): V2[] {
  if (pts.length <= 4) return pts;
  let far = 0, d = -1;
  pts.forEach((p, k) => { const e = Math.hypot(p.x - pts[0].x, p.y - pts[0].y); if (e > d) { d = e; far = k; } });
  const side = (from: number, to: number): V2[] => {
    const a = pts[from], b = pts[to % pts.length], dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
    let worst = -1, w = tol;
    for (let k = from + 1; k < to; k++) { const e = Math.abs((pts[k].x - a.x) * dy - (pts[k].y - a.y) * dx) / len; if (e > w) { w = e; worst = k; } }
    return worst < 0 ? [a] : [...side(from, worst), ...side(worst, to)];
  };
  return [...side(0, far), ...side(far, pts.length)];
}

/** Squares as runs of [first, how many], for keeping in the world's file. */
const toRuns = (keys: Iterable<number>): number[] => {
  const out: number[] = [];
  for (const k of [...keys].sort((a, b) => a - b)) {
    if (out.length && out[out.length - 2] + out[out.length - 1] === k) out[out.length - 1]++;
    else out.push(k, 1);
  }
  return out;
};
const fromRuns = (runs: number[], each: (k: number) => void): void => { for (let r = 0; r + 1 < runs.length; r += 2) for (let k = 0; k < runs[r + 1]; k++) each(runs[r] + k); };

export interface SavedPlaceMemory { mask: number[]; credit: [pin: string, day: number, squares: number[]][] }

export function packMemory(m: PlaceMemory): SavedPlaceMemory {
  const groups = new Map<string, { pin: string; day: number; keys: number[] }>();
  for (const [k, c] of m.credit) { const id = `${c.day}:${c.pin}`; (groups.get(id) ?? groups.set(id, { ...c, keys: [] }).get(id)!).keys.push(k); }
  return { mask: toRuns(m.mask), credit: [...groups.values()].map((g) => [g.pin, g.day, toRuns(g.keys)]) };
}
export function unpackMemory(s: SavedPlaceMemory): PlaceMemory {
  const mask = new Set<number>(), credit = new Map<number, { pin: string; day: number }>();
  fromRuns(s.mask, (k) => mask.add(k));
  for (const [pin, day, runs] of s.credit) fromRuns(runs, (k) => credit.set(k, { pin, day }));
  return { mask, credit };
}
