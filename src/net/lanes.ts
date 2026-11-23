import { LANE_W, LAT_ACC, STEP } from '../config';
import { bez, cross, dist, segIntersect, type Cubic, type V2 } from './geometry';
import type { NetSnapshot, RSeg } from './network';
import { ROAD_TYPES, dirLanes, type RoadTypeId } from './roadTypes';
import { fullCubic, indexNet, laneFade, sampleShape, segShape, type SegShape } from './shape';
import { highwayUturns } from './uturns';

/**
 * A drivable path: either a lane along a segment, or a connection through a
 * junction. Points are resampled every STEP metres so position lookup is O(1).
 */
export interface Piece {
  id: number;
  /** 0 = lane, 1 = junction connection. */
  kind: 0 | 1;
  /** Directed edge this lane belongs to (lanes), or -1. */
  edge: number;
  /** Lane index from the centre outwards (lanes). */
  lane: number;
  len: number;
  x: Float32Array;
  y: Float32Array;
  h: Float32Array;
  /** Speed cap: road limit, lowered by curvature. */
  speed: number;
  /** Lanes: connections leaving the end of this lane. */
  out: number[];
  /** Connections: source and target lanes. */
  from: number;
  to: number;
  /** Connections: other connections that may not be used at the same time. */
  conflicts: number[];
  /** Connections: junction index, right-of-way score (higher goes first) and signal phase. */
  junction: number;
  prio: number;
  phase: number;
  /** Connections: true when the movement merges into a lane other traffic also feeds (zip, smaller gap). */
  merge: boolean;
  /** Connections: entering a roundabout from outside it. */
  ringEntry: boolean;
  /** Connections: turning round at a highway's open end (see uturns.ts). */
  uturn?: boolean;
}

/** How a junction resolves who goes first. */
export type ControlKind = 'none' | 'priority' | 'stop' | 'signal';
export const CONTROL_CODE: Record<ControlKind, number> = { none: 0, priority: 1, stop: 2, signal: 3 };

export interface Junction {
  node: number;
  x: number;
  y: number;
  control: ControlKind;
  /** Connection piece ids through this junction. */
  conns: number[];
  /** Signals: number of phases, and one head per approach (stop line position and phase). */
  phases: number;
  heads: { x: number; y: number; h: number; a: number; phase: number }[];
}

/** One direction of travel along a segment. */
export interface Edge {
  id: number;
  seg: number;
  /** 0 = a→b, 1 = b→a. */
  dir: 0 | 1;
  from: number;
  to: number;
  /** Lane piece ids, innermost first. */
  lanes: number[];
  len: number;
  speed: number;
  access: boolean;
  /** Edges reachable through a junction connection. */
  out: number[];
  /** End point (for routing heuristics). */
  ex: number;
  ey: number;
}

export interface LaneGraph {
  pieces: Piece[];
  edges: Edge[];
  /** Edge ids per segment: [forward, backward] (-1 if one-way). */
  segEdges: Map<number, [number, number]>;
  shapes: Map<number, SegShape>;
  junctions: Junction[];
}

const NO_SAMPLES: ReturnType<typeof sampleShape> = [];
const MOVE_BONUS: Record<string, number> = { right: 2, straight: 2, left: 1, u: 0 };

interface Pt { x: number; y: number; h: number }

/** Resample a polyline to points every STEP metres (last gap may be shorter). */
function resample(pts: Pt[]): { x: Float32Array; y: Float32Array; h: Float32Array; len: number } {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const len = cum[cum.length - 1];
  const n = Math.max(2, Math.ceil(len / STEP - 1e-4) + 1); // no duplicate end point when len is a multiple of STEP
  const x = new Float32Array(n), y = new Float32Array(n), h = new Float32Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const s = Math.min(len, i * STEP);
    while (j < cum.length - 2 && cum[j + 1] < s) j++;
    const f = (s - cum[j]) / (cum[j + 1] - cum[j] || 1);
    x[i] = pts[j].x + (pts[j + 1].x - pts[j].x) * f;
    y[i] = pts[j].y + (pts[j + 1].y - pts[j].y) * f;
    h[i] = pts[j].h + (pts[j + 1].h - pts[j].h) * f;
  }
  return { x, y, h, len };
}

/** Lowest curve speed along a polyline (v = √(a_lat · R)). */
function curveSpeed(x: Float32Array, y: Float32Array): number {
  let vmin = Infinity;
  for (let i = 1; i < x.length - 1; i++) {
    const ax = x[i] - x[i - 1], ay = y[i] - y[i - 1], bx = x[i + 1] - x[i], by = y[i + 1] - y[i];
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (la < 0.5 || lb < 0.5) continue;
    const ang = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
    if (ang < 1e-3) continue;
    const r = ((la + lb) / 2) / ang;
    vmin = Math.min(vmin, Math.sqrt(LAT_ACC * r));
  }
  return vmin;
}

export function buildLaneGraph(net: NetSnapshot): LaneGraph {
  const idx = indexNet(net);
  segTypes = new Map(net.segs.map((s) => [s.id, s.type]));
  const usedKeys = new Set<string>();
  const pieces: Piece[] = [];
  const edges: Edge[] = [];
  const segEdges = new Map<number, [number, number]>();
  const shapes = new Map<number, SegShape>();
  // What has changed since the last build (see lastBuild): the nodes of roads built, altered or taken away, and nodes moved.
  const prev = lastBuild, stale = new Set<number>(), near = new Set<number>(), segs = new Map<number, SegMemo>();
  const laneTo = new Int32Array(prev ? prev.g.pieces.length : 0).fill(-1);
  if (prev) {
    for (const n of net.nodes) { const o = prev.nodes.get(n.id); if (!o || o.x !== n.x || o.y !== n.y || o.level !== n.level) stale.add(n.id); }
    for (const id of prev.nodes.keys()) if (!idx.nodes.has(id)) stale.add(id);
    const here = new Set<number>();
    for (const s of net.segs) {
      here.add(s.id);
      const o = prev.segs.get(s.id);
      if (!o || !sameSeg(o, s)) { stale.add(s.a); stale.add(s.b); if (o) { stale.add(o.a); stale.add(o.b); } }
    }
    for (const o of prev.segs.values()) if (!here.has(o.id)) { stale.add(o.a); stale.add(o.b); }
    // (a road's shape is cut back at a junction by what the roads there are, and its grade carries on from the road beyond: one road further)
    for (const n of stale) { near.add(n); for (const s of idx.segsAt.get(n) ?? []) { near.add(s.a); near.add(s.b); } }
    // (and a bridge is one deck, however many pieces: its height all along, and at roads meeting it, follows from the whole run. See deckRun)
    for (const n of near) for (const s of idx.segsAt.get(n) ?? []) if (s.bridge) { near.add(s.a); near.add(s.b); }
  }

  const addPiece = (p: Omit<Piece, 'id'>) => {
    const piece = p as Piece;
    piece.id = pieces.length;
    pieces.push(piece);
    return piece;
  };

  // ---- lanes along segments
  for (const s of net.segs) {
    const type = ROAD_TYPES[s.type];
    const was = prev?.segs.get(s.id), clean = !!was && sameSeg(was, s) && !near.has(s.a) && !near.has(s.b);
    const sh = clean ? was.sh : segShape(idx, s);
    shapes.set(s.id, sh);
    if (clean) sh.seg = s;
    const f = sh.full;
    const key = clean ? was.key : `${s.type}|${s.lanes}|${f.p0.x},${f.p0.y},${f.p1.x},${f.p1.y},${f.p2.x},${f.p2.y},${f.p3.x},${f.p3.y}|${sh.t0},${sh.t1}|${idx.nodes.get(s.a)!.level},${idx.nodes.get(s.b)!.level}|${s.bridge ?? ''}|${s.tunnel ? 1 : 0}|${s.oneWay ?? 0}|${sh.sig}`;
    usedKeys.add(key);
    segs.set(s.id, clean ? was : segMemo(s, sh, key));
    // (the very same lanes as last time, or a junction here has to be worked out again)
    if (!was || was.key !== key) { stale.add(s.a); stale.add(s.b); }
    const oldIds = was && was.key === key ? prev!.g.segEdges.get(s.id) : undefined;
    let cached = laneCache.get(key), slot = 0;
    if (clean && cached && oldIds) { segEdges.set(s.id, sameLanes(s, cached, oldIds, prev!.g.edges, pieces, edges, laneTo)); continue; }
    const fresh: NonNullable<typeof cached> = [];
    const centre = cached ? NO_SAMPLES : sampleShape(sh, 4);
    const ids: [number, number] = [-1, -1];
    // A road made one-way carries all its lanes in the one direction (see isOneWay).
    const nl = dirLanes(s);
    // Lanes that taper away towards an end (a highway losing lanes there): they ease into the lane inside them.
    const [g0, g1] = sh.grow, along: number[] = [];
    if (!cached && (g0 || g1)) { let d = 0; centre.forEach((c, i) => { if (i) d += Math.hypot(c.x - centre[i - 1].x, c.y - centre[i - 1].y); along.push(d); }); }
    const run = along.length ? along[along.length - 1] : 0;
    for (const dir of type.oneWay || s.oneWay === 1 ? [0] : s.oneWay === -1 ? [1] : [0, 1]) {
      const edgeId = edges.length;
      const lanes: number[] = [];
      for (let k = 0; k < nl; k++) {
        // Offset to the right of the travel direction, measured from the centreline.
        const off = laneOffset(s, k);
        let r = cached?.[slot++];
        if (!r) {
          // (how far inward, at sample i, a lane that ends at either end has moved to meet the lane it merges into)
          const inward = (i: number) => (k >= nl - g0 ? (k - (nl - g0 - 1)) * LANE_W * laneFade(along[i], run) : 0) + (k >= nl - g1 ? (k - (nl - g1 - 1)) * LANE_W * laneFade(run - along[i], run) : 0);
          const pts: Pt[] = centre.map((c, i) => {
            const sign = dir === 0 ? 1 : -1, o = along.length ? off - inward(i) : off;
            // right of a→b is (ty, -tx); right of b→a is the opposite
            return { x: c.x + c.ty * o * sign, y: c.y - c.tx * o * sign, h: c.h };
          });
          if (dir === 1) pts.reverse();
          const q = resample(pts);
          r = { ...q, speed: Math.min(type.speed, curveSpeed(q.x, q.y)) };
          fresh.push(r);
        }
        const p = addPiece({ kind: 0, edge: edgeId, lane: k, len: r.len, x: r.x, y: r.y, h: r.h, speed: s.calm ? Math.min(r.speed, CALM_SPEED) : r.speed, out: [], from: -1, to: -1, conflicts: [], junction: -1, prio: 0, phase: 0, merge: false, ringEntry: false });
        lanes.push(p.id);
      }
      const first = pieces[lanes[0]];
      const n = first.x.length - 1;
      edges.push({
        id: edgeId, seg: s.id, dir: dir as 0 | 1,
        from: dir === 0 ? s.a : s.b, to: dir === 0 ? s.b : s.a,
        lanes, len: lanes.reduce((m, l) => m + pieces[l].len, 0) / lanes.length,
        speed: s.calm ? Math.min(type.speed, CALM_SPEED) : type.speed, access: type.access, out: [], ex: first.x[n], ey: first.y[n],
      });
      ids[dir] = edgeId;
      if (oldIds && oldIds[dir] >= 0) { const was = prev!.g.edges[oldIds[dir]].lanes; for (let q = 0; q < was.length; q++) laneTo[was[q]] = lanes[q]; }
    }
    if (!cached) laneCache.set(key, fresh);
    segEdges.set(s.id, ids);
  }
  for (const k of laneCache.keys()) if (!usedKeys.has(k)) laneCache.delete(k);

  // ---- junction connections
  const inEdges = new Map<number, Edge[]>(), outEdges = new Map<number, Edge[]>();
  for (const e of edges) {
    (inEdges.get(e.to) ?? inEdges.set(e.to, []).get(e.to)!).push(e);
    (outEdges.get(e.from) ?? outEdges.set(e.from, []).get(e.from)!).push(e);
  }
  const laneEnd = (id: number) => { const p = pieces[id], n = p.x.length - 1; return { x: p.x[n], y: p.y[n], h: p.h[n], dx: p.x[n] - p.x[n - 1], dy: p.y[n] - p.y[n - 1] }; };
  const laneStart = (id: number) => { const p = pieces[id]; return { x: p.x[0], y: p.y[0], h: p.h[0], dx: p.x[1] - p.x[0], dy: p.y[1] - p.y[0] }; };

  const junctions: Junction[] = [];
  for (const node of net.nodes) {
    // Nothing has changed at this junction: the same paths between the same lanes, in the same order, under new numbers.
    const old = prev && !stale.has(node.id) ? prev.junctions.get(node.id) : undefined;
    if (old) { sameJunction(old, prev!.g.pieces, pieces, edges, junctions, laneTo); continue; }
    const ins = inEdges.get(node.id) ?? [], outs = outEdges.get(node.id) ?? [];
    const degree = idx.segsAt.get(node.id)?.length ?? 0;
    const nodeConns: number[] = [];
    const legs = (idx.segsAt.get(node.id) ?? []).map((s) => junctionLeg(s, node.id, fullCubic(idx, s)));
    const control = ins.length < 2 ? 'none' : junctionControl(legs);
    const through = throughPair(legs);
    const legRank = new Map(legs.map((l, i) => [l.seg, l.rank * 2 + (through.includes(i) ? 1 : 0)]));
    const jid = junctions.length;
    const phaseOf = control === 'signal' ? signalPhases(ins, laneEnd) : new Map<number, number>();
    const junction: Junction = { node: node.id, x: node.x, y: node.y, control, conns: nodeConns, phases: Math.max(1, new Set(phaseOf.values()).size), heads: [] };
    junctions.push(junction);
    for (const ein of ins) {
      const rank = control === 'priority' || control === 'none' ? legRank.get(ein.seg) ?? 0 : 0;
      const phase = phaseOf.get(ein.id) ?? 0;
      if (control === 'signal') {
        const e = laneEnd(ein.lanes[ein.lanes.length - 1]), d = norm2(e.dx, e.dy);
        junction.heads.push({ x: e.x + d.y * 2.6, y: e.y - d.x * 2.6, h: e.h, a: Math.atan2(d.y, d.x), phase });
      }
      const endIn = laneEnd(ein.lanes[0]);
      const dIn = norm2(endIn.dx, endIn.dy);
      // Classify every possible exit.
      const exits = outs.filter((eo) => eo.seg !== ein.seg || degree === 1).map((eo) => {
        const st = laneStart(eo.lanes[0]);
        const dOut = norm2(st.dx, st.dy);
        const ang = Math.atan2(cross(dIn, dOut), dIn.x * dOut.x + dIn.y * dOut.y);
        const kind = eo.seg === ein.seg ? 'u' : ang > 0.6 ? 'left' : ang < -0.6 ? 'right' : 'straight';
        // Which side of our path does the exit leave on (for merges and diverges)?
        const side = cross(dIn, { x: st.x - endIn.x, y: st.y - endIn.y });
        return { eo, kind, side };
      });
      const straights = exits.filter((e) => e.kind === 'straight');
      const nIn = ein.lanes.length;
      const plan = exits.map((ex) => {
        const nOut = ex.eo.lanes.length;
        const pairs: [number, number][] = [];
        const ringEntry = segType(net, ex.eo.seg) === 'ring' && segType(net, ein.seg) !== 'ring';
        if (exits.length === 1 && ex.kind !== 'u' && ringEntry && nOut > nIn) {
          // Onto a two-lane ring from a narrower road: either lane of the ring, aligned from the outside
          // (the outer for the next exit, the inner to go further round).
          for (let j = 0; j < nOut; j++) pairs.push([Math.max(0, Math.min(nIn - 1, j - (nOut - nIn))), j]);
        } else if (exits.length === 1 && ex.kind !== 'u' && segType(net, ein.seg) === 'highway' && segType(net, ex.eo.seg) === 'highway') {
          // A highway carrying on with more or fewer lanes: they keep their places from the median, and the lanes
          // added or dropped on the outside open out of (or taper into) the outermost one (see SegShape.grow).
          // (lanes a ramp brings in here are the ramp's own: not fed from the highway)
          // (and any beyond those open out of the ramp's outer lane: see the ramp's own case below)
          const fromRamps = ins.filter((o) => segType(net, o.seg) === 'ramp').reduce((m, o) => m + o.lanes.length, 0);
          for (let i = 0; i < nIn; i++) pairs.push([i, Math.min(i, nOut - 1)]);
          if (!fromRamps) for (let j = nIn; j < nOut; j++) pairs.push([nIn - 1, j]);
        } else if (exits.length === 1 && ex.kind !== 'u' && segType(net, ein.seg) === 'ramp' && segType(net, ex.eo.seg) === 'highway' && (() => { const t = ins.find((o) => segType(net, o.seg) === 'highway'); return !!t && nOut >= t.lanes.length + nIn; })()) {
          // A ramp joining at a gore (net/auxLanes): its lanes are the ones just outside the through lanes, and any
          // further out (a speed-change lane longer than one lane's worth, or a highway already wider) open out of its outer lane.
          const thru = ins.find((o) => segType(net, o.seg) === 'highway')!.lanes.length;
          for (let i = 0; i < nIn; i++) pairs.push([i, thru + i]);
          for (let j = thru + nIn; j < nOut; j++) pairs.push([nIn - 1, j]);
        } else if (exits.length === 1 && ex.kind !== 'u') {
          // The only way on (a roundabout entry, a lane drop): every lane feeds it, aligned from the outside.
          for (let i = 0; i < nIn; i++) pairs.push([i, Math.max(0, Math.min(nOut - 1, i - (nIn - nOut)))]);
        } else if (ex.kind === 'right') pairs.push([nIn - 1, nOut - 1]);
        else if (ex.kind === 'left' || ex.kind === 'u') pairs.push([0, 0]);
        else {
          // Straight, merge or diverge. Align lanes from the outside when this exit branches off to the
          // right (diverge), or when we are the road merging in from the right (on-ramp).
          const diverging = straights.length > 1 && straights.every((o) => o.side >= ex.side);
          const merging = mergesFromRight(ein, ex.eo, ins, laneEnd);
          // A ramp leaving at a gore (net/auxLanes): it takes the lanes just outside the through lanes, and any lanes
          // further out (tapering away there) end in its outer lane.
          const thruOut = exits.find((o) => o !== ex && o.kind === 'straight' && segType(net, o.eo.seg) === 'highway');
          if (diverging && segType(net, ein.seg) === 'highway' && segType(net, ex.eo.seg) === 'ramp' && thruOut && nIn >= thruOut.eo.lanes.length + nOut) {
            const thru = thruOut.eo.lanes.length;
            for (let j = 0; j < nOut; j++) pairs.push([thru + j, j]);
            for (let i = thru + nOut; i < nIn; i++) pairs.push([i, nOut - 1]);
            return { ex, pairs, ringEntry };
          }
          const alignOuter = diverging || merging;
          const shift = alignOuter ? nOut - nIn : 0;
          for (let i = 0; i < nIn; i++) {
            const j = i + shift;
            if (j >= 0 && j < nOut) pairs.push([i, j]);
          }
          if (!pairs.length) pairs.push(alignOuter ? [nIn - 1, nOut - 1] : [0, 0]);
          // Extra outgoing lanes (a road widening) are fed from the outermost incoming lane.
          if (nOut > nIn && !alignOuter) for (let j = nIn; j < nOut; j++) pairs.push([nIn - 1, j]);
        }
        return { ex, pairs, ringEntry };
      });
      // Every lane leads somewhere: a lane the rules above left with no way on (the outer lanes at a dead
      // end, the middle of a wide road at a T, a lane dropped where the road narrows) would stop a car in it
      // for good. It carries on straight if it can, else turns the way of its side of the road.
      const fed = new Set(plan.flatMap((p) => p.pairs.map(([i]) => i)));
      for (let i = 0; i < nIn && plan.length; i++) {
        if (fed.has(i)) continue;
        const side = i < (nIn - 1) / 2 ? 'left' : 'right';
        const p = plan.find((q) => q.ex.kind === 'straight') ?? plan.find((q) => q.ex.kind === side) ?? plan.find((q) => q.ex.kind !== 'u') ?? plan[0];
        const nOut = p.ex.eo.lanes.length;
        p.pairs.push([i, p.ex.kind === 'right' ? nOut - 1 : p.ex.kind === 'left' ? 0 : Math.min(i, nOut - 1)]);
      }
      for (const { ex, pairs, ringEntry } of plan) {
        for (const [i, j] of pairs) {
          const src = ein.lanes[i], dst = ex.eo.lanes[j];
          const r = connection(pieces[src], pieces[dst], ex.kind === 'u', 4);
          const speedLimit = Math.min(pieces[src].speed, pieces[dst].speed);
          const conn = addPiece({
            kind: 1, edge: -1, lane: -1, len: Math.max(0.5, r.len), x: r.x, y: r.y, h: r.h, speed: Math.min(speedLimit, r.speed), out: [], from: src, to: dst, conflicts: [],
            junction: jid, prio: rank * 4 + MOVE_BONUS[ex.kind], phase, merge: false,
            ringEntry,
          });
          pieces[src].out.push(conn.id);
          nodeConns.push(conn.id);
          if (!ein.out.includes(ex.eo.id)) ein.out.push(ex.eo.id);
        }
      }
    }
    // Conflicts: merging into the same lane, or paths that cross.
    for (let a = 0; a < nodeConns.length; a++) {
      for (let b = a + 1; b < nodeConns.length; b++) {
        const pa = pieces[nodeConns[a]], pb = pieces[nodeConns[b]];
        if (pa.from === pb.from) continue; // diverging from one lane never conflicts
        const same = pa.to === pb.to;
        if (same || crosses(pa, pb)) {
          pa.conflicts.push(pb.id);
          pb.conflicts.push(pa.id);
          // Zip merges accept short gaps; roundabout entries yield properly.
          if (same && segType(net, edges[pieces[pa.to].edge].seg) !== 'ring') pa.merge = pb.merge = true;
        }
      }
    }
  }
  // ---- U-turns where a highway stops in the middle of nowhere (see uturns.ts): each lane of the arriving carriageway
  // swings round past the end into the same lane, counted from the median, of the carriageway beside it.
  for (const u of highwayUturns(net)) {
    const ein = edges[segEdges.get(u.arrive.id)?.[0] ?? -1], eo = edges[segEdges.get(u.depart.id)?.[0] ?? -1];
    const J = junctions.find((j) => j.node === u.a.id);
    if (!ein || !eo || !J || ein.out.length) continue;
    const jid = junctions.indexOf(J), nOut = eo.lanes.length, made: Piece[] = [];
    for (let i = 0; i < ein.lanes.length; i++) {
      const src = ein.lanes[i], dst = eo.lanes[Math.min(i, nOut - 1)];
      const r = connection(pieces[src], pieces[dst], true, 8);
      const conn = addPiece({
        kind: 1, edge: -1, lane: -1, len: Math.max(0.5, r.len), x: r.x, y: r.y, h: r.h, speed: Math.min(pieces[src].speed, r.speed), out: [], from: src, to: dst, conflicts: [],
        junction: jid, prio: MOVE_BONUS.u, phase: 0, merge: false, ringEntry: false, uturn: true,
      });
      pieces[src].out.push(conn.id);
      J.conns.push(conn.id);
      // (more lanes arriving than leaving: the outer ones merge into the same lane, zip fashion)
      for (const o of made) if (o.to === dst) { o.conflicts.push(conn.id); conn.conflicts.push(o.id); o.merge = conn.merge = true; }
      made.push(conn);
    }
    ein.out.push(eo.id);
  }
  const g = { pieces, edges, segEdges, shapes, junctions };
  lastBuild = { g, segs, nodes: new Map(net.nodes.map((n) => [n.id, { x: n.x, y: n.y, level: n.level }])), junctions: new Map(junctions.map((j) => [j.node, j])) };
  return g;
}

/**
 * The paths through junctions, kept from one build of the lane graph to the next (as the lanes along roads are, in
 * laneCache): a path depends only on the lane it leaves and the lane it joins, and an unchanged road keeps its very
 * lanes (the same arrays of points) from one build to the next, so after an edit only the junctions the edit reached
 * are worked out again. (Rebuilding every junction's paths, and checking every pair of them for crossings, was most
 * of the time a server took to take in one new road on New York.) Kept by the lanes themselves: forgotten with them.
 */
type Path = { x: Float32Array; y: Float32Array; h: Float32Array; len: number; speed: number };
const connCache = new WeakMap<Float32Array, WeakMap<Float32Array, Map<number, Path>>>();
function connection(from: Piece, to: Piece, uTurn: boolean, minSteps: number): Path {
  const byTo = connCache.get(from.x) ?? connCache.set(from.x, new WeakMap()).get(from.x)!;
  const kinds = byTo.get(to.x) ?? byTo.set(to.x, new Map()).get(to.x)!, kind = (uTurn ? 1000 : 0) + minSteps;
  let r = kinds.get(kind);
  if (!r) {
    const n = from.x.length - 1;
    const e = { x: from.x[n], y: from.y[n], h: from.h[n], dx: from.x[n] - from.x[n - 1], dy: from.y[n] - from.y[n - 1] };
    const s = { x: to.x[0], y: to.y[0], h: to.h[0], dx: to.x[1] - to.x[0], dy: to.y[1] - to.y[0] };
    const c = connectionCurve(e, s, uTurn), steps = Math.max(minSteps, Math.ceil(dist(c.p0, c.p3) / 2));
    const pts: Pt[] = [];
    for (let k = 0; k <= steps; k++) { const q = bez(c, k / steps); pts.push({ x: q.x, y: q.y, h: e.h + (s.h - e.h) * (k / steps) }); }
    const q = resample(pts);
    kinds.set(kind, (r = { ...q, speed: curveSpeed(q.x, q.y) }));
  }
  return r;
}
/** Do two paths cross? Kept by the paths' own points, which are the same arrays from one build to the next (see connection). */
const crossCache = new WeakMap<Float32Array, WeakMap<Float32Array, boolean>>();
function crosses(a: Piece, b: Piece): boolean {
  const byB = crossCache.get(a.x) ?? crossCache.set(a.x, new WeakMap()).get(a.x)!;
  let hit = byB.get(b.x);
  if (hit === undefined) byB.set(b.x, (hit = pathsCross(a, b)));
  return hit;
}

/** Segment types of the network being built (a lookup by id, set at the start of buildLaneGraph). */
let segTypes = new Map<number, NetSnapshot['segs'][number]['type']>();
function segType(_net: NetSnapshot, id: number) {
  return segTypes.get(id)!;
}

/**
 * The last build of the lane graph, for the next one to build on: an edit changes a few roads, and only they, the
 * roads either side and the junctions where the lanes differ are worked out again. The rest comes out the same, down
 * to the numbering. (Every road's shape and every junction, on every edit, was much of what an edit cost a big city.)
 * Whatever a road's shape or lanes depend on is compared in sameSeg, and how far a change reaches is worked out at the
 * top of buildLaneGraph (the nodes in `near`): a shape that comes to depend on more of the network than that goes stale.
 */
let lastBuild: { g: LaneGraph; segs: Map<number, SegMemo>; nodes: Map<number, { x: number; y: number; level: number }>; junctions: Map<number, Junction> } | null = null;

/** A road as it was last built (by value: the snapshot it came from shares some of its objects with the live network). */
interface SegMemo {
  id: number; a: number; b: number; x1: number; y1: number; x2: number; y2: number; type: string; lanes: number; bridge: unknown; tunnel: boolean; oneWay: number; deck: number; link: boolean; calm: boolean;
  /** port: a.x, a.y, b.x, b.y (0: none) */
  ax: number; ay: number; bx: number; by: number;
  sh: SegShape;
  key: string;
}

function segMemo(s: RSeg, sh: SegShape, key: string): SegMemo {
  const pa = s.port?.a, pb = s.port?.b;
  return { id: s.id, a: s.a, b: s.b, x1: s.c1.x, y1: s.c1.y, x2: s.c2.x, y2: s.c2.y, type: s.type, lanes: s.lanes, bridge: s.bridge, tunnel: !!s.tunnel, oneWay: s.oneWay ?? 0, deck: s.deck ?? 0, link: !!s.link, calm: !!s.calm, ax: pa?.x ?? 0, ay: pa?.y ?? 0, bx: pb?.x ?? 0, by: pb?.y ?? 0, sh, key };
}

function sameSeg(m: SegMemo, s: RSeg): boolean {
  const pa = s.port?.a, pb = s.port?.b;
  return m.a === s.a && m.b === s.b && m.x1 === s.c1.x && m.y1 === s.c1.y && m.x2 === s.c2.x && m.y2 === s.c2.y && m.type === s.type && m.lanes === s.lanes && m.bridge === s.bridge && m.tunnel === !!s.tunnel && m.oneWay === (s.oneWay ?? 0) && m.deck === (s.deck ?? 0) && m.link === !!s.link && m.calm === !!s.calm && m.ax === (pa?.x ?? 0) && m.ay === (pa?.y ?? 0) && m.bx === (pb?.x ?? 0) && m.by === (pb?.y ?? 0);
}

/**
 * A road's lanes and edges, where the road is as it was: only their numbers are new. (It comes to what the long way
 * round in buildLaneGraph does. These two functions are small and called thousands of times a build, so they are
 * compiled to run quickly; that long function, which runs now and then, may never be.)
 */
function sameLanes(s: RSeg, cached: { x: Float32Array; y: Float32Array; h: Float32Array; len: number; speed: number }[], oldIds: [number, number], oldEdges: Edge[], pieces: Piece[], edges: Edge[], laneTo: Int32Array): [number, number] {
  const type = ROAD_TYPES[s.type], ids: [number, number] = [-1, -1];
  let slot = 0;
  for (let dir = 0; dir < 2; dir++) {
    if (oldIds[dir] < 0) continue;
    const was = oldEdges[oldIds[dir]], nl = was.lanes.length, edgeId = edges.length, lanes = new Array<number>(nl);
    let len = 0;
    for (let k = 0; k < nl; k++) {
      const r = cached[slot++], id = pieces.length;
      pieces.push({ id, kind: 0, edge: edgeId, lane: k, len: r.len, x: r.x, y: r.y, h: r.h, speed: s.calm ? Math.min(r.speed, CALM_SPEED) : r.speed, out: [], from: -1, to: -1, conflicts: [], junction: -1, prio: 0, phase: 0, merge: false, ringEntry: false });
      lanes[k] = id;
      len += r.len;
      laneTo[was.lanes[k]] = id;
    }
    edges.push({ id: edgeId, seg: s.id, dir: dir as 0 | 1, from: was.from, to: was.to, lanes, len: len / nl, speed: was.speed, access: type.access, out: [], ex: was.ex, ey: was.ey });
    ids[dir] = edgeId;
  }
  return ids;
}

/** A junction's paths, where it is as it was: the same paths between the same lanes in the same order (those round a highway's end are looked at afresh). */
function sameJunction(old: Junction, was: Piece[], pieces: Piece[], edges: Edge[], junctions: Junction[], laneTo: Int32Array): void {
  const jid = junctions.length, conns: number[] = [], base = pieces.length, first = old.conns[0];
  junctions.push({ node: old.node, x: old.x, y: old.y, control: old.control, conns, phases: old.phases, heads: old.heads });
  for (let n = 0; n < old.conns.length; n++) {
    const c = was[old.conns[n]];
    if (c.uturn) continue;
    const src = laneTo[c.from], dst = laneTo[c.to], conflicts = new Array<number>(c.conflicts.length), id = pieces.length;
    for (let q = 0; q < conflicts.length; q++) conflicts[q] = base + c.conflicts[q] - first;
    pieces.push({ id, kind: 1, edge: -1, lane: -1, len: c.len, x: c.x, y: c.y, h: c.h, speed: c.speed, out: [], from: src, to: dst, conflicts, junction: jid, prio: c.prio, phase: c.phase, merge: c.merge, ringEntry: c.ringEntry });
    pieces[src].out.push(id);
    conns.push(id);
    const ein = edges[pieces[src].edge], eo = pieces[dst].edge;
    if (!ein.out.includes(eo)) ein.out.push(eo);
  }
}

/** Forget the last build: the next one is worked out whole (tests compare the two). */
export function forgetLaneGraph(): void {
  lastBuild = null;
}

/**
 * Sampled lanes of segments that haven't changed, kept from one build to the
 * next: after an edit only the new or altered segments are sampled again.
 */
/** Speed limit (m/s) on a road in a district with traffic calming (see world/districts.ts). */
export const CALM_SPEED = 30 / 3.6;

const laneCache = new Map<string, { x: Float32Array; y: Float32Array; h: Float32Array; len: number; speed: number }[]>();

/** One road meeting a junction, as the automatic control rule sees it. */
export interface JunctionLeg {
  seg: number;
  type: RoadTypeId;
  /** Lanes each way it carries traffic. */
  lanes: number;
  /** Unit direction the road leaves the junction in. */
  dx: number;
  dy: number;
  /** Right of way at priority junctions: road class first, then width. */
  rank: number;
}

export function junctionLeg(s: RSeg, node: number, c: Cubic): JunctionLeg {
  const from = s.a === node ? c.p0 : c.p3;
  // (the nearer control point gives the heading; a straight road may have it on the node itself)
  const toward = [s.a === node ? c.p1 : c.p2, s.a === node ? c.p2 : c.p1, s.a === node ? c.p3 : c.p0].find((p) => dist(p, from) > 0.01) ?? from;
  const d = norm2(toward.x - from.x, toward.y - from.y);
  const lanes = dirLanes(s);
  return { seg: s.id, type: s.type, lanes, dx: d.x, dy: d.y, rank: ROAD_TYPES[s.type].rank * 2 + (isMajor(s.type, lanes) && s.type === 'street' ? 1 : 0) };
}

/** An arterial: an avenue or stroad, or any road with two or more lanes each way. */
const isMajor = (t: RoadTypeId, lanes: number) => t === 'avenue' || t === 'stroad' || (t === 'street' && lanes >= 2);

/**
 * Pick the control for a junction, from the roads that meet there (players don't choose it: it follows the
 * roads, so building, upgrading or demolishing one re-decides it the next time the lanes are built):
 * - a dead end or a join of two roads: none;
 * - a highway or roundabout among them: priority (merging traffic and ring entries yield, never lights);
 * - five or more roads: lights;
 * - two arterials crossing or meeting (three or more arterial legs): lights;
 * - a ramp ending on an arterial: lights (exits would otherwise queue onto the highway);
 * - an arterial meeting smaller roads, or a ramp meeting streets: priority, the bigger road goes first;
 * - streets only: an all-way stop at a crossroads, priority along the straightest pair at a T.
 */
export function junctionControl(legs: JunctionLeg[]): ControlKind {
  if (legs.length <= 2) return 'none';
  if (legs.some((l) => l.type === 'highway' || l.type === 'ring')) return 'priority';
  if (legs.length >= 5) return 'signal';
  const majors = legs.filter((l) => isMajor(l.type, l.lanes)).length;
  const ramp = legs.some((l) => l.type === 'ramp');
  // (an arterial running straight through counts as two legs: three or more means two of them meet)
  if (majors >= 3 || (ramp && majors >= 1)) return 'signal';
  if (majors >= 1 || ramp) return 'priority';
  return legs.length >= 4 ? 'stop' : 'priority';
}

/**
 * At a priority junction, the two legs that run on through each other: of the highest-ranked legs, the
 * pair closest to a straight line (a T of equal streets: the bar, and the stem gives way).
 */
export function throughPair(legs: JunctionLeg[]): number[] {
  const top = Math.max(...legs.map((l) => l.rank));
  const best = legs.map((_, i) => i).filter((i) => legs[i].rank === top);
  if (best.length <= 2) return best;
  let pair: number[] = [], straightest = Infinity;
  for (let a = 0; a < best.length; a++) {
    for (let b = a + 1; b < best.length; b++) {
      const la = legs[best[a]], lb = legs[best[b]], dot = la.dx * lb.dx + la.dy * lb.dy;
      if (dot < straightest - 1e-6) { straightest = dot; pair = [best[a], best[b]]; }
    }
  }
  return pair;
}

/** Group approaches into signal phases: roughly opposite approaches share a phase. */
function signalPhases(ins: Edge[], laneEnd: (id: number) => { dx: number; dy: number }): Map<number, number> {
  const out = new Map<number, number>();
  const dirs = ins.map((e) => { const l = laneEnd(e.lanes[0]); return norm2(l.dx, l.dy); });
  let phase = 0;
  for (let i = 0; i < ins.length; i++) {
    if (out.has(ins[i].id)) continue;
    out.set(ins[i].id, phase);
    for (let j = i + 1; j < ins.length; j++) {
      if (out.has(ins[j].id)) continue;
      if (dirs[i].x * dirs[j].x + dirs[i].y * dirs[j].y < -0.7) { out.set(ins[j].id, phase); break; }
    }
    phase++;
  }
  return out;
}

function norm2(x: number, y: number): V2 {
  const l = Math.hypot(x, y) || 1;
  return { x: x / l, y: y / l };
}

/** True if `ein` joins `eo` from the right of every other road feeding straight into it (an on-ramp). */
function mergesFromRight(ein: Edge, eo: Edge, ins: Edge[], laneEnd: (id: number) => { x: number; y: number; dx: number; dy: number }): boolean {
  const a = laneEnd(ein.lanes[0]);
  let others = 0;
  for (const o of ins) {
    if (o.id === ein.id || o.seg === eo.seg) continue;
    const b = laneEnd(o.lanes[0]);
    const d = norm2(a.dx + b.dx, a.dy + b.dy);
    // If the other road ends to our right, we are not the outside merge.
    if (cross(d, { x: b.x - a.x, y: b.y - a.y }) < 0) return false;
    others++;
  }
  return others > 0;
}

/**
 * How far lane k (0 the innermost, by the median) of a road runs to the right of its centreline, looking the way it
 * goes. The lane graph lays its lanes here, and a tram line's rails are laid along its trams' lane (world/trams.ts).
 */
export function laneOffset(s: { type: RoadTypeId; lanes: number; oneWay?: 1 | -1 }, k: number): number {
  const type = ROAD_TYPES[s.type], nl = dirLanes(s);
  return type.oneWay || s.oneWay ? (k + 0.5 - nl / 2) * LANE_W : type.median / 2 + (k + 0.5) * LANE_W;
}

/** The way through a junction from the end of one lane (where it is, the way it points) to the start of another. */
export function connectionCurve(a: { x: number; y: number; dx: number; dy: number }, b: { x: number; y: number; dx: number; dy: number }, uTurn: boolean): Cubic {
  const da = norm2(a.dx, a.dy), db = norm2(b.dx, b.dy);
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  const k = uTurn ? Math.max(11, d) : d * 0.45; // dead-end U-turns swing around the cul-de-sac bulb
  return {
    p0: { x: a.x, y: a.y },
    p1: { x: a.x + da.x * k, y: a.y + da.y * k },
    p2: { x: b.x - db.x * k, y: b.y - db.y * k },
    p3: { x: b.x, y: b.y },
  };
}

function pathsCross(a: Piece, b: Piece): boolean {
  for (let i = 0; i < a.x.length - 1; i++) {
    for (let j = 0; j < b.x.length - 1; j++) {
      const hit = segIntersect({ x: a.x[i], y: a.y[i] }, { x: a.x[i + 1], y: a.y[i + 1] }, { x: b.x[j], y: b.y[j] }, { x: b.x[j + 1], y: b.y[j + 1] });
      if (hit && Math.abs(a.h[i] - b.h[j]) < 3) return true;
    }
  }
  return false;
}

/** Position and heading at distance s along a piece. */
export function pieceAt(p: Piece, s: number, out: { x: number; y: number; h: number; a: number }): void {
  const n = p.x.length - 1;
  let i = Math.floor(s / STEP);
  if (i >= n) i = n - 1;
  if (i < 0) i = 0;
  const segLen = Math.hypot(p.x[i + 1] - p.x[i], p.y[i + 1] - p.y[i]) || 1;
  const f = Math.max(0, Math.min(1, (s - i * STEP) / segLen));
  out.x = p.x[i] + (p.x[i + 1] - p.x[i]) * f;
  out.y = p.y[i] + (p.y[i + 1] - p.y[i]) * f;
  out.h = p.h[i] + (p.h[i + 1] - p.h[i]) * f;
  out.a = Math.atan2(p.y[i + 1] - p.y[i], p.x[i + 1] - p.x[i]);
}

/** Distance along a lane piece closest to point (x, y). */
export function projectOnPiece(p: Piece, x: number, y: number): number {
  let best = 0, bd = Infinity;
  for (let i = 0; i < p.x.length; i++) {
    const d = (p.x[i] - x) ** 2 + (p.y[i] - y) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return Math.min(p.len, best * STEP);
}

