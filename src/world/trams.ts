import { bez, cubicLength, subCurve, tangent, type V2 } from '../net/geometry';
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

/** A stretch of track: points along one road, in the direction trams run, with that road's half width. */
export interface TramPiece { seg: number; pts: V2[]; half: number }

/**
 * Where the rails go: the shortest way by road from each stop to the next,
 * round the loop. Drawn only; the trams themselves find their own way like
 * any vehicle, which is this way unless a one-way street sends them round.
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
    out.push({ seg: s.id, pts, half: net.halfWidth(s) });
  };
  // (a Line ends at its last stop: no way from there back to the first)
  for (let k = 0; k < (shuttle ? hits.length - 1 : hits.length); k++) {
    const a = hits[k], b = hits[(k + 1) % hits.length];
    if (!a || !b) continue;
    if (a.seg.id === b.seg.id) { piece(a.seg, a.t, b.t); continue; }
    // Dijkstra over junctions, starting from both ends of the stop's road and finishing at either end of the next one's.
    const len = (s: RSeg) => cubicLength(net.cubic(s));
    const La = len(a.seg), Lb = len(b.seg);
    const dist = new Map<number, number>([[a.seg.a, a.t * La], [a.seg.b, (1 - a.t) * La]]);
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
        if (!transitRoad(s) || s.id === a.seg.id || s.id === b.seg.id) continue;
        const v = s.a === u ? s.b : s.a, dv = du + len(s);
        if (dv < (dist.get(v) ?? Infinity)) { dist.set(v, dv); prev.set(v, s); }
      }
    }
    if (bestEnd < 0) continue;
    // Walk back from the end to the start, then lay the pieces in running order.
    const chain: { s: RSeg; from: number }[] = [];
    for (let n = bestEnd, guard = 0; prev.has(n) && guard < 5000; guard++) {
      const s = prev.get(n)!, from = s.a === n ? s.b : s.a;
      chain.push({ s, from });
      n = from;
    }
    chain.reverse();
    const start = chain.length ? chain[0].from : bestEnd;
    piece(a.seg, a.t, start === a.seg.a ? 0 : 1);
    for (const { s, from } of chain) piece(s, from === s.a ? 0 : 1, from === s.a ? 1 : 0);
    piece(b.seg, bestEnd === b.seg.a ? 0 : 1, b.t);
  }
  return out;
}
