import { bez, cross, cubicLength, subCurve, tangent, type V2 } from '../net/geometry';
import { connectionCurve, laneOffset } from '../net/lanes';
import { dirLanes, isOneWay } from '../net/roadTypes';
import { segShape, type NetIndex, type SegShape } from '../net/shape';
import type { RoadNetwork, RSeg } from '../net/network';
import { fmt, RATES } from './economy';

/**
 * Trams: a line of stops like a bus route, run by longer vehicles on rails laid
 * in the road. A tram costs more than a bus and the track costs money by the
 * metre, but a tram carries three busloads, boards quickly, and people who
 * would never take a bus will take one (see sim/traffic.ts).
 */
export const TRAM = {
  /** A tram for about every this many metres of loop (a bus is every 700 m). */
  spacing: 1100,
};

/** Roads a stop may stand on (and a tram or bus may run along): not highways or ramps. */
export const transitRoad = (s: RSeg) => s.type !== 'highway' && s.type !== 'ramp';

/** How far a station's middle stands from the edge of any road (its forecourt is 12 by 9 m, so it clears the kerb). */
export const STATION_CLEAR = 8;

/**
 * Where a station put at p stands: at p if that is clear of every road, or else pushed out sideways from the
 * road under it to the side p was on, onto the land beside the kerb. Null when no spot near p is clear (it
 * would land on another road each way). Stations used to stand wherever they were clicked, so one clicked on
 * a road stood in the middle of the carriageway; saved stations are drawn at this place too (render/transitMesh.ts).
 */
export function stationSite(net: RoadNetwork, p: V2): V2 | null {
  let q = { x: p.x, y: p.y };
  for (let tries = 0; tries < 4; tries++) {
    const hit = net.nearestSeg(q, STATION_CLEAR - 0.6);
    if (!hit) return { x: Math.round(q.x), y: Math.round(q.y) };
    const t = tangent(net.cubic(hit.seg), hit.t), nx = t.y, ny = -t.x;
    const side = (q.x - hit.pt.x) * nx + (q.y - hit.pt.y) * ny < 0 ? -1 : 1;
    // (on the second try the other side of the road, in case the first side is another road too)
    const s = tries === 1 ? -side : side, out = net.halfWidth(hit.seg) + STATION_CLEAR + 0.5;
    q = { x: hit.pt.x + nx * s * out, y: hit.pt.y + ny * s * out };
  }
  return null;
}

/**
 * The way a line runs through its stops, as the points its track joins in order: round and back to the first (a
 * loop), or for a subway line set to Line (`shuttle`) from the first to the last and no further, its trains running
 * back and forth between the two ends.
 */
export function lineTrack(stops: V2[], shuttle?: boolean): V2[] {
  return shuttle || stops.length < 2 ? stops : [...stops, stops[0]];
}

/** Loop length through the stops, as the crow flies (end to end, for a Line). */
export function loopLength(stops: V2[], shuttle?: boolean): number {
  const t = lineTrack(stops, shuttle);
  let len = 0;
  for (let k = 1; k < t.length; k++) len += Math.hypot(t[k].x - t[k - 1].x, t[k].y - t[k - 1].y);
  return len;
}

/**
 * The kinds of line: buses and trams in the traffic, and the subway under it. A subway's stations go anywhere (not
 * on a road), its trains never meet a car, and people walk further to a station (see sim/traffic.ts).
 *
 * A railway is a subway line above ground: the same trains and timetable, on track laid between its stations
 * (cheaper than tunnel, and it can be seen). The trains of either carry freight between the rail yards along the
 * line, and to the rest of the country where the line runs off the edge of the map (see sim/supply.ts).
 */
export type Mode = 'bus' | 'tram' | 'metro' | 'rail';
export const modeOf = (r: { tram?: boolean; metro?: boolean; rail?: boolean }): Mode => (r.rail ? 'rail' : r.metro ? 'metro' : r.tram ? 'tram' : 'bus');
/** A line that may be set to Line (two ends, vehicles back and forth) rather than a loop: anything but a railway. */
export const mayShuttle = (r: { metro?: boolean; rail?: boolean }) => !r.rail;

/**
 * A Line's stops in the order its buses or trams call at them: out to the last and back again, stopping at each one
 * between on the way back too. Run round as a loop, that is the Line (the sim does: see sim/traffic.ts makeLine).
 */
export function outAndBack(stops: V2[]): V2[] {
  return stops.length < 3 ? stops : [...stops, ...stops.slice(1, -1).reverse()];
}
export const MODES: Record<Mode, { line: string; stop: string; one: string; many: string; walk: number }> = {
  bus: { line: 'bus route', stop: 'stop', one: 'bus', many: 'buses', walk: 450 },
  tram: { line: 'tram line', stop: 'stop', one: 'tram', many: 'trams', walk: 450 },
  metro: { line: 'subway line', stop: 'station', one: 'train', many: 'trains', walk: 800 },
  rail: { line: 'railway', stop: 'station', one: 'train', many: 'trains', walk: 800 },
};

/** A subway's (or a railway's) stations stand this far apart or more. */
export const STATION_GAP = 150;

/**
 * Is a tap at p on the first stop of the line being drawn through these stops again (which opens the line)?
 * Within `reach` of it (a fingertip on the screen, in metres; never less than 20 m for a stop, 40 m for a
 * station), or for a station anywhere too close to the first for another to go.
 */
export function closesLoop(stops: V2[], p: V2, reach: number, station: boolean): boolean {
  if (stops.length < 2) return false;
  const d = Math.hypot(p.x - stops[0].x, p.y - stops[0].y);
  return d < Math.max(reach, station ? 40 : 20) || (station && d < STATION_GAP);
}

/** How many vehicles a new line through these stops starts with, and what opening it costs (vehicles, plus track for a tram, stations and tunnel for a subway). */
export function openLine(stops: V2[], mode: Mode | boolean, net?: RoadNetwork, shuttle = false): { vehicles: number; cost: number; track: number } {
  // (a Line's tunnel ends at its last station: as many trains for its length as a loop's, a train each way as often)
  const m: Mode = mode === true ? 'tram' : mode === false ? 'bus' : mode, len = loopLength(stops, shuttle && m === 'metro');
  if (m === 'rail') {
    const vehicles = Math.max(2, Math.round(len / 2500)), track = Math.round(len * RATES.railTrack + stops.length * RATES.railStation);
    return { vehicles, cost: vehicles * RATES.railTrain + track, track };
  }
  if (m === 'metro') {
    const vehicles = Math.max(2, Math.round(len / 1800)), track = Math.round(len * RATES.metroTunnel + stops.length * RATES.metroStation);
    return { vehicles, cost: vehicles * RATES.metroTrain + track, track };
  }
  // (a bus or tram Line runs there and back: vehicles for twice its length, track laid once along it)
  const tram = m === 'tram', line = shuttle && stops.length > 2, run = line ? loopLength(stops, true) : len;
  const vehicles = Math.max(2, Math.round((line ? 2 * run : run) / (tram ? TRAM.spacing : 700)));
  const track = tram ? Math.round((net ? pathLength(tramPath(net, stops, line)) : run * 1.25) * RATES.tramTrack) : 0;
  return { vehicles, cost: vehicles * (tram ? RATES.tram : RATES.bus) + track, track };
}

/** What making a Line a loop again costs: the tunnel (a subway) or the track (a tram) from its last stop back to its first. */
export function loopBackCost(stops: V2[], mode: Mode = 'metro', net?: RoadNetwork): number {
  const a = stops[stops.length - 1], b = stops[0];
  if (!a || !b || mode === 'bus' || mode === 'rail') return 0;
  if (mode === 'tram') return Math.round((net ? pathLength(tramPath(net, [a, b], true)) : Math.hypot(b.x - a.x, b.y - a.y) * 1.25) * RATES.tramTrack);
  return Math.round(Math.hypot(b.x - a.x, b.y - a.y) * RATES.metroTunnel);
}

/** What a line set to Loop or to Line says (with what the way back to its first stop cost, if anything). */
export function shapeNote(name: string, m: Mode, line: boolean, cost = 0): string {
  const M = MODES[m];
  if (line) return `${name} is a Line now: its ${M.many} run from one end to the other and back.`;
  return `${name} is a Loop again${cost ? ` ($${fmt(cost)} for the ${m === 'metro' ? 'tunnel' : 'track'} back to the first ${M.stop})` : ''}.`;
}

const asMode = (m: Mode | boolean | undefined): Mode => (m === true ? 'tram' : !m ? 'bus' : m);
/** What one more vehicle on a line costs, and what each costs a day to run. */
export const vehiclePrice = (m?: Mode | boolean) => ({ bus: RATES.bus, tram: RATES.tram, metro: RATES.metroTrain, rail: RATES.railTrain })[asMode(m)];
export const vehiclePerDay = (m?: Mode | boolean) => ({ bus: RATES.busPerDay, tram: RATES.tramPerDay, metro: RATES.metroPerDay, rail: RATES.railPerDay })[asMode(m)];
/** "bus"/"buses", "tram"/"trams", "train"/"trains". */
export const vehicleWord = (m: Mode | boolean | undefined, n: number) => (n === 1 ? MODES[asMode(m)].one : MODES[asMode(m)].many);

const pathLength = (path: TramPiece[]) => path.reduce((m, p) => m + p.pts.reduce((a, q, k) => (k ? a + Math.hypot(q.x - p.pts[k - 1].x, q.y - p.pts[k - 1].y) : a), 0), 0);

/** A stretch of a tram line along one road: its points in running order, and where on the road's full curve it runs from (t0) and to (t1). */
export interface TramPiece { seg: number; pts: V2[]; half: number; t0: number; t1: number }

/**
 * Where the rails go: the shortest way by road from each stop to the next,
 * round the loop. The trams keep to these roads (the sim is handed them: see
 * tramSegs) unless a one-way street sends them round; tramTrack lays the
 * rails along it, in the lane the trams drive in.
 *
 * A tram leaving a stop goes on the way it came in, as the sim's does (from the second stop on, the way on starts from
 * the end of the road ahead), up to a dead end ahead to turn round there; or, where the way on is back the way it came
 * and that is shorter by more than REVERSE_M, it changes ends there and goes back (it has a cab at each end), on the
 * rails on the other side of the road. The sim's trams choose the same way (sim/traffic.ts tramStarts, TRAM_REVERSE).
 */
export function tramPath(net: RoadNetwork, stops: V2[], shuttle = false): TramPiece[] {
  const hits = stops.map((s) => net.nearestSeg(s, 14, transitRoad));
  const out: TramPiece[] = [];
  const piece = (s: RSeg, t0: number, t1: number) => {
    if (Math.abs(t1 - t0) < 1e-4) return;
    const c = net.cubic(s), lo = Math.min(t0, t1), hi = Math.max(t0, t1);
    const sub = subCurve(c, lo, hi), n = Math.max(2, Math.ceil(cubicLength(sub) / 6));
    const pts = Array.from({ length: n + 1 }, (_, k) => bez(sub, k / n));
    if (t1 < t0) pts.reverse();
    out.push({ seg: s.id, pts, half: net.halfWidth(s), t0, t1 });
  };
  const len = (s: RSeg) => cubicLength(net.cubic(s));
  const deadEnd = (n: number) => net.segsAt(n).length === 1;
  const rev = REVERSE_M;
  /** Which way along its road the tram came into the stop it is leaving: 1 from a to b, -1 from b to a, 0 not known. */
  let came = 0;
  /** The road the tram came into that stop along (where the stop stands at a junction, it goes on by another). */
  let via = -1;
  // (round a loop twice: the second time round, the tram leaves the first stop the way the last leg brought it in)
  for (let pass = 0; pass < (shuttle ? 1 : 2); pass++) {
  out.length = 0;
  // (a Line ends at its last stop: no way from there back to the first)
  for (let k = 0; k < (shuttle ? hits.length - 1 : hits.length); k++) {
    const a = hits[k], b = hits[(k + 1) % hits.length];
    if (!a || !b) { came = 0; via = -1; continue; }
    const atNode = a.t < 1e-3 ? a.seg.a : a.t > 1 - 1e-3 ? a.seg.b : -1, from = via;
    const La = len(a.seg), Lb = len(b.seg);
    // (on it goes the way it came, to the end ahead, the end behind (changing ends here), or round at a dead end ahead and back)
    const aheadT = came > 0 ? 1 : 0, ahead = came > 0 ? a.seg.b : a.seg.a, behind = came > 0 ? a.seg.a : a.seg.b;
    const dAhead = Math.abs(aheadT - a.t) * La, dBehind = La - dAhead, roundAhead = deadEnd(ahead) ? dAhead + La : Infinity;
    if (a.seg.id === b.seg.id) {
      const way = b.t > a.t ? 1 : -1;
      if (came && way !== came && atNode < 0 && deadEnd(ahead) && 2 * dAhead < rev) { piece(a.seg, a.t, aheadT); piece(a.seg, aheadT, b.t); } else piece(a.seg, a.t, b.t);
      came = way;
      via = a.seg.id;
      continue;
    }
    // Dijkstra over junctions, starting from the end of the stop's road it leaves by (either, the first time) and finishing at either end of the next one's.
    const dist = new Map<number, number>(
      atNode >= 0 ? [[atNode, 0]]
      : came ? [[ahead, dAhead], [behind, Math.min(dBehind + rev, roundAhead)]]
      : [[a.seg.a, a.t * La], [a.seg.b, (1 - a.t) * La]]);
    const prev = new Map<number, RSeg>();
    const done = new Set<number>();
    const goalCost = (n: number) => (n === b.seg.a ? b.t * Lb : n === b.seg.b ? (1 - b.t) * Lb : Infinity);
    let best = Infinity, bestEnd = -1;
    for (let guard = 0; guard < 5000; guard++) {
      let u = -1, du = Infinity;
      for (const [n, d] of dist) if (!done.has(n) && d < du) { du = d; u = n; }
      if (u < 0 || du >= best) break;
      done.add(u);
      if (du + goalCost(u) < best) { best = du + goalCost(u); bestEnd = u; }
      for (const s of net.segsAt(u)) {
        if (!transitRoad(s) || (s.id === a.seg.id && atNode < 0) || s.id === b.seg.id) continue;
        // (back along the road it came in by, from a stop at a junction: changing ends)
        const v = s.a === u ? s.b : s.a, dv = du + len(s) + (u === atNode && s.id === from && net.segsAt(u).length > 1 ? rev : 0);
        if (dv < (dist.get(v) ?? Infinity)) { dist.set(v, dv); prev.set(v, s); }
      }
    }
    if (bestEnd < 0) { came = 0; via = -1; continue; }
    // Walk back from the end to the start, then lay the pieces in running order.
    const chain: { s: RSeg; from: number }[] = [];
    for (let n = bestEnd, guard = 0; prev.has(n) && guard < 5000; guard++) {
      const s = prev.get(n)!, from = s.a === n ? s.b : s.a;
      chain.push({ s, from });
      n = from;
    }
    chain.reverse();
    const start = chain.length ? chain[0].from : bestEnd;
    if (atNode < 0) {
      // (back from behind: round the dead end ahead, if that was the shorter way, or else changing ends here)
      const round = came && start === behind && roundAhead <= dBehind + rev;
      if (round) piece(a.seg, a.t, aheadT);
      piece(a.seg, round ? aheadT : a.t, start === a.seg.a ? 0 : 1);
    }
    for (const { s, from } of chain) piece(s, from === s.a ? 0 : 1, from === s.a ? 1 : 0);
    const into = bestEnd === b.seg.a ? 0 : 1;
    piece(b.seg, into, b.t);
    via = out.length ? out[out.length - 1].seg : -1;
    // (a stop right at the junction it came through: it may go on from there any way)
    came = Math.abs(b.t - into) < 1e-3 ? 0 : b.t > into ? 1 : -1;
  }
  }
  return out;
}

/**
 * A tram line's track as the trams drive it: lines of points (x, y, and the road's height h) down the middle of the
 * pair of rails, in running order. Along each road it is the centre of the tram's lane, the very lane the lane graph
 * lays (net/lanes.ts laneOffset, on the road's trimmed shape), and through a junction the same curve a vehicle takes
 * from that lane into the next road's (connectionCurve). The tram keeps to the outside lane, as the sim's trams do
 * (sim/traffic.ts chooseWant), but for a left turn off a road with lanes to spare, which only its inside lane makes:
 * then the track crosses over at the start of the road (where the sim's tram changes lanes, as soon as it can).
 * The rails are drawn along it (render/transitMesh.ts) and the trams are drawn on it (render/carMesh.ts TramMesh).
 * A line breaks where the trams turn back (the end of a Line, a stop up a dead end): closed when it runs round.
 */
export interface TrackLine { x: number[]; y: number[]; h: number[]; closed: boolean }

const trackMemo = new Map<string, TrackLine[]>();
export function tramTrack(net: RoadNetwork, stops: V2[], shuttle = false): TrackLine[] {
  const key = `${net.version}|${shuttle ? 1 : 0}|${stops.map((p) => `${p.x},${p.y}`).join(';')}`;
  const had = trackMemo.get(key);
  if (had) return had;
  const made = layTrack(net, tramPath(net, stops, shuttle));
  if (trackMemo.size > 64) trackMemo.clear();
  trackMemo.set(key, made);
  return made;
}

/** The roads a tram line runs along, for the sim (its trams keep to them: sim/traffic.ts). */
const segsMemo = new Map<string, number[]>();
export function tramSegs(net: RoadNetwork, stops: V2[], shuttle = false): number[] {
  const key = `${net.version}|${shuttle ? 1 : 0}|${stops.map((p) => `${p.x},${p.y}`).join(';')}`;
  let segs = segsMemo.get(key);
  if (!segs) {
    segs = [...new Set(tramPath(net, stops, shuttle).map((p) => p.seg))];
    if (segsMemo.size > 64) segsMemo.clear();
    segsMemo.set(key, segs);
  }
  return segs;
}

/**
 * How much further a tram would rather go than change ends at a stop and go back (metres: about TRAM_REVERSE seconds,
 * sim/tuning.ts, at a tram's speed).
 */
export const REVERSE_M = 300;

/** Over how many metres at most the track crosses from one lane to another. */
const CROSSOVER = 25;
const smooth = (u: number) => u * u * (3 - 2 * u);

function layTrack(net: RoadNetwork, path: TramPiece[]): TrackLine[] {
  const idx = { nodes: net.nodes, segsAt: { get: (id: number) => net.segsAt(id) } } as unknown as NetIndex;
  const shapes = new Map<number, SegShape>();
  const shapeOf = (s: RSeg) => shapes.get(s.id) ?? shapes.set(s.id, segShape(idx, s)).get(s.id)!;
  type Run = { s: RSeg; sh: SegShape; dir: 1 | -1; lo: number; hi: number; from: number; to: number; inLane: number; outLane: number };
  const runs: Run[] = [];
  for (const pc of path) {
    const s = net.segs.get(pc.seg);
    if (!s) continue;
    const sh = shapeOf(s), dir = pc.t1 >= pc.t0 ? 1 : -1;
    // (the part of it out of the junctions at either end: through those the track takes the junction's curve)
    const a = Math.max(Math.min(pc.t0, pc.t1), sh.t0), b = Math.min(Math.max(pc.t0, pc.t1), sh.t1);
    if (b - a < 1e-4) continue;
    const at = (t: number) => (t <= 1e-6 ? s.a : t >= 1 - 1e-6 ? s.b : -1);
    const outer = dirLanes(s) - 1;
    runs.push({ s, sh, dir, lo: dir > 0 ? a : b, hi: dir > 0 ? b : a, from: at(pc.t0), to: at(pc.t1), inLane: outer, outLane: outer });
  }
  // The lanes the junctions between them are crossed from and into (as net/lanes.ts pairs lanes: a left turn from the
  // inside lane into the inside lane, anything else from the outside lane into the outside lane).
  const heading = (r: Run, t: number) => { const g = tangent(r.sh.full, t); return { x: g.x * r.dir, y: g.y * r.dir }; };
  // (into the next road at a junction, or round at a dead end and back along the same one)
  const joins = (p: Run, q: Run) => p.to >= 0 && p.to === q.from && (p.s.id !== q.s.id || p.dir !== q.dir);
  const uTurn = (p: Run, q: Run) => p.s.id === q.s.id;
  for (let k = 0; k < runs.length; k++) {
    const p = runs[k], q = runs[(k + 1) % runs.length];
    if (runs.length < 2 || !joins(p, q)) continue;
    const din = heading(p, p.hi), dout = heading(q, q.lo), ang = Math.atan2(cross(din, dout), din.x * dout.x + din.y * dout.y);
    // (a road leaving the junction: two-way, or one-way away from it)
    const leaves = (s: RSeg) => !isOneWay(s) || (s.a === p.to) === ((s.oneWay ?? 1) > 0);
    const exits = net.segsAt(p.to).filter((s) => s.id !== p.s.id && leaves(s)).length;
    if (uTurn(p, q) || (exits > 1 && ang > 0.6)) { p.outLane = 0; q.inLane = 0; }
  }
  const lines: TrackLine[] = [];
  let line: TrackLine | null = null;
  const put = (x: number, y: number, h: number) => {
    const L = line!, n = L.x.length;
    if (n && Math.hypot(x - L.x[n - 1], y - L.y[n - 1]) < 0.05) return;
    L.x.push(x); L.y.push(y); L.h.push(h);
  };
  /** Points along a junction's curve from the end of the line so far to p (leaving along d), not counting either end. */
  const through = (L: TrackLine, d: V2, p: { x: number; y: number; h: number; dx: number; dy: number }, u = false) => {
    const n0 = L.x.length - 1, e = { x: L.x[n0], y: L.y[n0], h: L.h[n0] };
    const cc = connectionCurve({ ...e, dx: d.x, dy: d.y }, p, u);
    const steps = Math.max(4, Math.ceil(Math.hypot(p.x - e.x, p.y - e.y) / 2)), out: { x: number; y: number; h: number }[] = [];
    for (let k = 1; k < steps; k++) { const q = bez(cc, k / steps); out.push({ x: q.x, y: q.y, h: e.h + ((p.h - e.h) * k) / steps }); }
    return out;
  };
  const firsts: { x: number; y: number; h: number; dx: number; dy: number }[] = [];
  let prev: Run | null = null;
  for (const r of runs) {
    const c = r.sh.full, len = cubicLength(subCurve(c, Math.min(r.lo, r.hi), Math.max(r.lo, r.hi)));
    const n = Math.max(2, Math.ceil(len / 2)), over = Math.min(CROSSOVER, len / 2);
    const o0 = laneOffset(r.s, r.inLane), o1 = laneOffset(r.s, r.outLane);
    const pts: { x: number; y: number; h: number; dx: number; dy: number }[] = [];
    for (let i = 0; i <= n; i++) {
      const t = r.lo + ((r.hi - r.lo) * i) / n, p = bez(c, t), g = tangent(c, t), d = (len * i) / n;
      const f = o0 === o1 || d >= over ? 1 : smooth(d / over), off = o0 + (o1 - o0) * f;
      const dx = g.x * r.dir, dy = g.y * r.dir; // (the way it runs; its right is (dy, -dx))
      pts.push({ x: p.x + dy * off, y: p.y - dx * off, h: r.sh.heightAt(t), dx, dy });
    }
    const first = pts[0];
    firsts.push(first);
    if (prev && line && joins(prev, r)) {
      for (const q of through(line, heading(prev, prev.hi), first, uTurn(prev, r))) put(q.x, q.y, q.h);
    } else if (!line || Math.hypot(first.x - line.x[line.x.length - 1], first.y - line.y[line.y.length - 1]) > 1.5) {
      // (the trams turn back here, or the way on is missing: a new line)
      line = { x: [], y: [], h: [], closed: false };
      lines.push(line);
    }
    for (const p of pts) put(p.x, p.y, p.h);
    prev = r;
  }
  // Round the loop: the last stretch joins the first (at the first stop, or through a junction).
  if (lines.length && runs.length > 1) {
    const L = lines[lines.length - 1], F = lines[0], last = runs[runs.length - 1], n = L.x.length - 1;
    if (joins(last, runs[0])) for (const q of through(L, heading(last, last.hi), firsts[0], uTurn(last, runs[0]))) { L.x.push(q.x); L.y.push(q.y); L.h.push(q.h); }
    else if (Math.hypot(F.x[0] - L.x[n], F.y[0] - L.y[n]) > 1.5) return lines;
    if (L === F) L.closed = true;
    else {
      lines.pop();
      F.x.unshift(...L.x); F.y.unshift(...L.y); F.h.unshift(...L.h);
      if (lines.length === 1) F.closed = true;
    }
  }
  return lines;
}
