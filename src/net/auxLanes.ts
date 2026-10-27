import { RAMP_RULES } from './rampRules';
import { LANE_W, LEVEL_H } from '../config';
import { bez, closest, cubicLength, tangent, type Cubic, type V2 } from './geometry';
import type { RoadNetwork, RSeg } from './network';

/**
 * Ramps the way real highways do them. A ramp does not lie on top of the highway where it leaves or joins it:
 * the highway gets an extra lane there, a speed-change lane, and the ramp starts (or ends) beside it at the gore,
 * where that lane has come clear of the through lanes. An exit's lane opens on the outside some way before the
 * gore (a deceleration lane); an entry's runs on past it and tapers away (an acceleration lane).
 *
 * Every tool builds a ramp the simple way first (from a point on the highway's centreline, peeling off), and
 * attachRamps turns each end into this; removing a ramp takes its speed-change lanes away again (releaseAux).
 * Drawing and driving then only ever meet two well-defined shapes: a highway piece that gains or loses lanes
 * (see SegShape.grow), and a ramp leaving or joining beside a highway's outer lanes (see rampTaper).
 */

/** Length (metres) of a speed-change lane, its taper included: an exit's before the gore, an entry's after it. */
export const AUX = { exit: RAMP_RULES.exitLane, entry: RAMP_RULES.entryLane } as const;
/** How far along a ramp to look for where it has come clear of the highway. */
const SEARCH = 360;

const W = LANE_W;

/** Direction of travel along s, leaving node n (s's own direction if it starts there, reversed if it ends there). */
function outOf(net: RoadNetwork, s: RSeg, n: number): V2 {
  const t = tangent(net.cubic(s), s.a === n ? 0 : 1), l = Math.hypot(t.x, t.y) || 1;
  return s.a === n ? { x: t.x / l, y: t.y / l } : { x: -t.x / l, y: -t.y / l };
}

/** The highway piece carrying on from piece s through node n (same direction of travel), if any. */
function onward(net: RoadNetwork, s: RSeg, n: number): RSeg | null {
  const d = outOf(net, s, n);
  return net.segsAt(n).find((o) => o.id !== s.id && o.type === 'highway' && (s.b === n) === (o.a === n) && d.x * outOf(net, o, n).x + d.y * outOf(net, o, n).y < -0.9) ?? null;
}

/** A node on a carriageway where only it carries on (no ramp, no junction): the highway may be widened through it. */
const plain = (net: RoadNetwork, n: number) => net.segsAt(n).length === 2 && net.segsAt(n).every((o) => o.type === 'highway');

/** Ramp pieces from node n along the ramp, in the order traffic meets them going away from n (forward) or towards it. */
function rampFrom(net: RoadNetwork, r: RSeg, n: number): RSeg[] {
  const out: RSeg[] = [];
  let s: RSeg | undefined = r, at = n, run = 0;
  while (s && run < SEARCH) {
    out.push(s);
    run += cubicLength(net.cubic(s));
    const far = s.a === at ? s.b : s.a;
    const next: RSeg[] = net.segsAt(far).filter((o) => o.id !== s!.id);
    if (next.length !== 1 || next[0].type !== 'ramp') break;
    at = far;
    s = next[0];
  }
  return out;
}

/** Sideways distance of p from a carriageway made of these pieces (+ to the right of travel), and where on it. */
function beside(net: RoadNetwork, pieces: RSeg[], p: V2): { d: number; seg: RSeg; t: number; along: V2 } | null {
  let best: { d: number; seg: RSeg; t: number; along: V2; gap: number } | null = null;
  for (const s of pieces) {
    const c = net.cubic(s), h = closest(c, p);
    if (best && h.d >= best.gap) continue;
    const tg = tangent(c, h.t), l = Math.hypot(tg.x, tg.y) || 1;
    best = { d: ((p.x - h.pt.x) * tg.y - (p.y - h.pt.y) * tg.x) / l, seg: s, t: h.t, along: { x: tg.x / l, y: tg.y / l }, gap: h.d };
  }
  return best;
}

/** Is node n a ramp end still in the old form (lying on the highway), on its right, that attachRamps can convert? */
function convertible(net: RoadNetwork, n: number): { ramp: RSeg; inn: RSeg; out: RSeg; exit: boolean; wide: boolean } | null {
  const at = net.segsAt(n);
  if (at.length !== 3) return null;
  const ramp = at.find((s) => s.type === 'ramp'), hw = at.filter((s) => s.type === 'highway');
  if (!ramp || hw.length !== 2 || ramp.port?.[ramp.a === n ? 'a' : 'b']) return null;
  const inn = hw.find((s) => s.b === n), out = hw.find((s) => s.a === n);
  if (!inn || !out || onward(net, inn, n)?.id !== out.id) return null;
  const exit = ramp.a === n;
  // Lanes for the ramp already there (a highway widened beside it), or none extra yet: anything between is odd.
  const extra = exit ? inn.lanes - out.lanes : out.lanes - inn.lanes;
  if (extra !== 0 && extra < ramp.lanes) return null;
  const wide = extra >= ramp.lanes;
  // On the right of the carriageway (a left-hand ramp keeps the old form): somewhere along it, it is out to the right.
  for (const p of rampFrom(net, ramp, n)) {
    const c = net.cubic(p);
    for (let i = 1; i <= 8; i++) { const b = beside(net, [inn, out], bez(c, i / 8)); if (b && Math.abs(b.d) > 4) return b.d > 0 ? { ramp, inn, out, exit, wide } : null; }
  }
  return null;
}

/**
 * Turn every ramp end lying on a highway into a speed-change lane and a gore (all of them, or those of the ramps
 * given). Returns how many ends were changed.
 */
export function attachRamps(net: RoadNetwork, ramps?: Iterable<number>): number {
  const only = ramps ? new Set(ramps) : null;
  const ends: number[] = [];
  for (const s of net.segs.values()) {
    if (s.type !== 'ramp' || (only && !only.has(s.id))) continue;
    for (const n of [s.a, s.b]) if (!ends.includes(n) && convertible(net, n)) ends.push(n);
  }
  // Entries before exits (where an exit closely follows an entry, the entry's lane is laid first, and the exit's
  // stops short of it: see extend).
  const isExit = (q: number) => net.segsAt(q).some((s) => s.type === 'ramp' && s.a === q);
  ends.sort((p, q) => +isExit(p) - +isExit(q));
  let done = 0;
  for (const q of ends) if (net.nodes.has(q) && attachAt(net, q)) done++;
  return done;
}

function attachAt(net: RoadNetwork, n: number): boolean {
  const c = convertible(net, n);
  if (!c) return false;
  const { ramp, inn, out, exit, wide } = c;
  const lanes = (exit ? out : inn).lanes, k = ramp.lanes;
  // The speed-change lane first: upstream of an exit, downstream of an entry, as far as there is room (unless the
  // highway is wide enough there already).
  if (!wide && !extend(net, n, exit, exit ? AUX.exit : AUX.entry, lanes + k, ramp.id)) return false;
  // The gore stays where the ramp met the highway; the ramp now leaves (or joins) from beside the through lanes,
  // its lane the outer one of the piece with the speed-change lane. Its first curve is moved out with it, so it
  // keeps its heading and comes back onto its own line by the end of that curve.
  const cu = net.cubic(exit ? out : inn), tg = tangent(cu, exit ? 0 : 1), l = Math.hypot(tg.x, tg.y) || 1;
  const G = (lanes - 1.5 + k / 2) * W, port = { x: (tg.y / l) * G, y: (-tg.x / l) * G };
  if (exit) net.moveEnd(ramp.id, 'a', n, { x: ramp.c1.x + port.x, y: ramp.c1.y + port.y }, port);
  else net.moveEnd(ramp.id, 'b', n, { x: ramp.c2.x + port.x, y: ramp.c2.y + port.y }, port);
  return true;
}

/**
 * Carry a speed-change lane on from node n (upstream for an exit, downstream for an entry) for up to `len` metres,
 * through plain nodes only, and only as far as there is room. Returns whether the piece at n was widened.
 */
function extend(net: RoadNetwork, n: number, exit: boolean, len: number, lanes: number, own = -1): boolean {
  let node = n, first = true;
  while (len > 20 && (first || plain(net, node))) {
    const s = net.segsAt(node).find((o) => o.type === 'highway' && (exit ? o.b === node : o.a === node));
    if (!s || s.lanes >= lanes) return !first;
    // Only as far as there is room: not into another road at the same height (a ramp running close beside).
    const room = clearRun(net, s, exit, lanes, own);
    if (room < (first ? RAMP_RULES.shortestLane : 20)) return !first; // (a speed-change lane shorter than that is no use)
    if (room < len) len = room;
    const L = cubicLength(net.cubic(s));
    let piece = s;
    if (L > len + 20) {
      // Only the part nearest the lane: split it off.
      const parts = net.splitAt(s.id, exit ? 1 - len / L : len / L);
      if (!parts) return !first;
      piece = net.segs.get(exit ? parts[1] : parts[0])!;
    }
    const add = lanes - piece.lanes;
    net.setLanes(piece.id, lanes);
    piece.aux = (piece.aux ?? 0) + add;
    len -= cubicLength(net.cubic(piece));
    node = exit ? piece.a : piece.b;
    first = false;
  }
  return !first;
}

/**
 * How far along piece s, from the end the speed-change lane comes from (its end b for an exit's lane, carried
 * upstream; its end a for an entry's, carried downstream), it could be widened to `lanes` lanes before its outer
 * edge ran into another road at about the same height.
 */
function clearRun(net: RoadNetwork, s: RSeg, exit: boolean, lanes: number, own = -1): number {
  const c = net.cubic(s), L = cubicLength(c), N = Math.max(2, Math.ceil(L / 4));
  // (across the strip it would add: from the present outer lane to the new edge, its shoulder and a little more)
  const was = (s.lanes - 1.5) * W, edge = (lanes - 1.5) * W + 3.5 + 0.5, across = [was + 1, (was + edge) / 2, edge];
  // (only the roads round the piece: the control points bound the curve, and the strip reaches `edge` beyond it)
  const xs = [c.p0.x, c.p1.x, c.p2.x, c.p3.x], ys = [c.p0.y, c.p1.y, c.p2.y, c.p3.y], pad = edge + 1;
  const near = net.segsIn(Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad)
    .filter((o) => o.id !== s.id && o.id !== own && o.type !== 'highway'); // (not the ramp the lane is for)
  for (let i = 0; i <= N; i++) {
    const t = exit ? 1 - i / N : i / N, p = bez(c, t), tg = tangent(c, t), l = Math.hypot(tg.x, tg.y) || 1;
    const lv = net.levelAt(s, t);
    for (const off of across) {
      const q = { x: p.x + (tg.y / l) * off, y: p.y - (tg.x / l) * off };
      for (const o of near) {
        if (Math.abs(o.c1.x - q.x) > 400 && Math.abs(o.c2.x - q.x) > 400) continue;
        const h = closest(net.cubic(o), q);
        if (h.d < net.halfWidth(o) + 0.5 && Math.abs(net.levelAt(o, h.t) - lv) * LEVEL_H < 5.5) return (L * i) / N; // (closer in height than a deck can pass over another)
      }
    }
  }
  return Infinity;
}

/**
 * Take away speed-change lanes whose ramp has gone: a run of highway pieces with auxiliary lanes that no longer
 * ends at a gore (a ramp leaving at its downstream end, or joining at its upstream end) loses them.
 */
export function releaseAux(net: RoadNetwork): void {
  const seen = new Set<number>();
  for (const s of [...net.segs.values()]) {
    if (s.type !== 'highway' || !s.aux || seen.has(s.id)) continue;
    // The run of pieces with speed-change lanes this one belongs to.
    const run = [s];
    seen.add(s.id);
    for (const back of [true, false]) {
      let p = s;
      for (let guard = 0; guard < 200; guard++) {
        const node = back ? p.a : p.b;
        const o = onward(net, p, node);
        if (!o || !o.aux || seen.has(o.id)) break;
        seen.add(o.id);
        if (back) run.unshift(o); else run.push(o);
        p = o;
      }
    }
    const first = run[0], last = run[run.length - 1];
    const exitGore = net.segsAt(last.b).some((o) => o.type === 'ramp' && o.a === last.b);
    const entryGore = net.segsAt(first.a).some((o) => o.type === 'ramp' && o.b === first.a);
    if (exitGore || entryGore) continue;
    for (const p of run) { net.setLanes(p.id, p.lanes - p.aux!); delete p.aux; }
  }
}

export type { Cubic };
