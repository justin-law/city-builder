import { LEVEL_H } from '../config';
import { bez, closest, cross, cubicLength, curveIntersections, dist, dot, minRadius, norm, right, segIntersect, smoothstep, tangent, type Cubic, type V2 } from '../net/geometry';
import type { RoadNetwork, RSeg } from '../net/network';
import { ROAD_TYPES, type RoadTypeId } from '../net/roadTypes';
import type { Plan, PlannedRamp } from './interchange';

/**
 * EXPERIMENT: interchanges worked out from the roads the player points at,
 * instead of a fixed template dropped on a square crossing (interchange.ts).
 *
 * The player picks two or more roads, at least one of them a highway. For
 * every pair this works out which movements are wanted (each way along one
 * road to each way along the other), and for each movement tries ramp shapes
 * in order of cheapness until one fits:
 *
 *   direct    one curve off the right of one road and onto the right of the other
 *   loop      a left turn as a 270° right turn, in the quadrant past the crossing
 *   flyover   a left turn that climbs (or drops) to a level of its own and crosses over
 *
 * "Fits" is checked against the real network and the ramps already chosen: a
 * ramp may cross another road only with a level between them, may not bend
 * tighter or climb steeper than a car can drive. A highway and an ordinary road
 * get the classic diamond (ramps to a junction on the road each side); a road
 * that stops short of the highway is first carried across it.
 *
 * Everything is in this file. To remove the experiment, delete it and the
 * places marked "connect" in tools.ts, hud.ts, commands.ts and index.html.
 */

const REACH = 700; // how far along each road from the pick is looked at
const STEP = 8; // spacing of the points a road is measured at
const PEEL = (10 * Math.PI) / 180; // ramps leave and join a highway at this angle
const SEP = 0.8; // levels between a ramp and anything it crosses
const SLOPE = 0.17; // steepest ramp
const MIN_R = 20; // tightest bend, metres
const JOIN = 8; // crossings this close to a ramp's own ends are it joining its roads
const SHARED = 50; // ...and this close, against another ramp that starts or ends at the same point
const TERMINAL = 75; // a diamond's junctions sit this far out from the highway
const SIZES = [1, 0.8, 1.25, 0.65, 1.5];
const STUB = 60; // a ramp turning off a road that ends leaves it this far before the end
const FAR = 'a road neither crosses a highway nor ends within 450 m of one';

interface Sample { x: number; y: number; dx: number; dy: number; lv: number; s: number }
/** A road followed both ways from where it was picked, in its direction of travel; `s` is metres from the pick. */
interface Path { pts: Sample[]; ids: Set<number>; type: RoadTypeId; lanes: number; dead0: boolean; dead1: boolean }
interface Leg { highway: boolean; paths: Path[]; at: V2 }
type Piece = PlannedRamp['pieces'][number];
interface Knot { p: V2; d: V2; lv: number }
interface Obstacle { c: Cubic; box: number[]; lv(t: number): number }

export interface Connection {
  plan: Plan;
  /** Movements that could not be fitted, in words. */
  skipped: string[];
  /** Where each accepted pick landed on its road. */
  legs: V2[];
}

const rot = (d: V2, a: number): V2 => ({ x: d.x * Math.cos(a) - d.y * Math.sin(a), y: d.x * Math.sin(a) + d.y * Math.cos(a) });
const pos = (q: Sample): V2 => ({ x: q.x, y: q.y });
const dir = (q: Sample): V2 => ({ x: q.dx, y: q.dy });
const SURFACE = new Set<RoadTypeId>(['street', 'avenue', 'stroad']);

// ------------------------------------------------------------------ reading the roads

/** Follow a road both ways from (seg, t) through the nodes it carries straight on at. */
function trace(net: RoadNetwork, start: RSeg, t0: number): Path {
  const oneWay = ROAD_TYPES[start.type].oneWay;
  const same = (s: RSeg) => (oneWay ? s.type === start.type : SURFACE.has(s.type));
  const ids = new Set<number>();
  const walk = (forward: boolean) => {
    const out: Sample[] = [];
    let seg = start, rev = !forward, from = t0, gone = 0, dead = false;
    for (;;) {
      ids.add(seg.id);
      const c = net.cubic(seg), to = rev ? 0 : 1, len = cubicLength(c) * Math.abs(to - from), n = Math.max(1, Math.ceil(len / STEP));
      for (let i = out.length ? 1 : 0; i <= n; i++) {
        const t = from + ((to - from) * i) / n, p = bez(c, t), d = tangent(c, t);
        out.push({ x: p.x, y: p.y, dx: rev ? -d.x : d.x, dy: rev ? -d.y : d.y, lv: net.levelAt(seg, t), s: gone + (len * i) / n });
      }
      gone += len;
      if (gone >= REACH) break;
      const node = rev ? seg.a : seg.b, heading = dir(out[out.length - 1]);
      let best: RSeg | null = null, bd = 0.7;
      for (const o of net.segsAt(node)) {
        if (o === seg || ids.has(o.id) || !same(o)) continue;
        const enters = o.a === node;
        if (oneWay && enters === rev) continue; // a one-way road carries on only the same way round
        const oc = net.cubic(o), away = enters ? tangent(oc, 0) : rot(tangent(oc, 1), Math.PI);
        const d = dot(away, heading);
        if (d > bd) { bd = d; best = o; }
      }
      if (!best) { dead = true; break; }
      rev = best.a !== node; from = rev ? 1 : 0; seg = best;
    }
    return { out, dead };
  };
  const fwd = walk(true), back = walk(false);
  const pts = back.out.reverse().map((q) => ({ ...q, dx: -q.dx, dy: -q.dy, s: -q.s })).slice(0, -1).concat(fwd.out);
  return { pts, ids, type: start.type, lanes: start.lanes, dead0: back.dead, dead1: fwd.dead };
}

/** The road under a pick: one two-way road, or a highway's carriageway and its partner. */
function legAt(net: RoadNetwork, p: V2): Leg | null {
  const hit = net.nearestSeg(p, 30, (s) => s.type === 'highway' || SURFACE.has(s.type));
  if (!hit) return null;
  const main = trace(net, hit.seg, hit.t);
  if (hit.seg.type !== 'highway') return { highway: false, paths: [main], at: hit.pt };
  // The other carriageway: the nearest highway running the other way on this one's left.
  const d0 = tangent(net.cubic(hit.seg), hit.t), left = rot(d0, Math.PI / 2);
  let best: { s: RSeg; t: number; d: number } | null = null;
  for (const s of net.segs.values()) {
    if (s.type !== 'highway' || main.ids.has(s.id)) continue;
    const c = net.cubic(s), h = closest(c, hit.pt);
    if (h.d > 60 || (best && h.d >= best.d)) continue;
    if (dot(tangent(c, h.t), d0) > -0.8 || dot({ x: h.pt.x - hit.pt.x, y: h.pt.y - hit.pt.y }, left) < 3) continue;
    best = { s, t: h.t, d: h.d };
  }
  return { highway: true, paths: best ? [main, trace(net, best.s, best.t)] : [main], at: hit.pt };
}

function at(p: Path, s: number): Sample | null {
  const a = p.pts;
  if (s < a[0].s - 1e-6 || s > a[a.length - 1].s + 1e-6) return null;
  let i = 1;
  while (i < a.length - 1 && a[i].s < s) i++;
  const q0 = a[i - 1], q1 = a[i], f = Math.max(0, Math.min(1, (s - q0.s) / Math.max(1e-6, q1.s - q0.s)));
  const d = norm({ x: q0.dx + (q1.dx - q0.dx) * f, y: q0.dy + (q1.dy - q0.dy) * f });
  return { x: q0.x + (q1.x - q0.x) * f, y: q0.y + (q1.y - q0.y) * f, dx: d.x, dy: d.y, lv: q0.lv + (q1.lv - q0.lv) * f, s };
}

/** Where two measured roads cross on the map, as metres along each. */
function crossings(a: Sample[], b: Sample[]): { sa: number; sb: number; p: V2 }[] {
  const out: { sa: number; sb: number; p: V2 }[] = [];
  for (let i = 0; i < a.length - 1; i++) {
    const p0 = a[i], p1 = a[i + 1];
    for (let j = 0; j < b.length - 1; j++) {
      const q0 = b[j], q1 = b[j + 1];
      if (Math.min(q0.x, q1.x) > Math.max(p0.x, p1.x) || Math.max(q0.x, q1.x) < Math.min(p0.x, p1.x) || Math.min(q0.y, q1.y) > Math.max(p0.y, p1.y) || Math.max(q0.y, q1.y) < Math.min(p0.y, p1.y)) continue;
      const h = segIntersect(p0, p1, q0, q1);
      if (h) out.push({ sa: p0.s + (p1.s - p0.s) * h[0], sb: q0.s + (q1.s - q0.s) * h[1], p: { x: p0.x + (p1.x - p0.x) * h[0], y: p0.y + (p1.y - p0.y) * h[0] } });
    }
  }
  return out;
}

function nearest(a: Sample[], p: V2): { q: Sample; d: number } {
  let q = a[0], d = Infinity;
  for (const o of a) { const e = Math.hypot(o.x - p.x, o.y - p.y); if (e < d) { d = e; q = o; } }
  return { q, d };
}

const closestTo = <T extends { p: V2 }>(xs: T[], hint: V2): T | undefined => xs.reduce<T | undefined>((b, x) => (!b || dist(x.p, hint) < dist(b.p, hint) ? x : b), undefined);

// ------------------------------------------------------------------ ramps

/** Smooth curves through the knots, leaving and arriving along each knot's heading. */
function through(knots: Knot[]): Piece[] {
  const out: Piece[] = [];
  for (let i = 0; i < knots.length - 1; i++) {
    const a = knots[i], b = knots[i + 1], D = dist(a.p, b.p);
    // Handle length that makes a circular arc of the turn between the two headings (a third of the way for none).
    const turn = Math.acos(Math.max(-1, Math.min(1, dot(a.d, b.d))));
    const h = D * (turn < 0.05 ? 1 / 3 : Math.min(0.6, ((2 / 3) * Math.tan(turn / 4)) / Math.sin(turn / 2)));
    out.push({
      c: { p0: a.p, p1: { x: a.p.x + a.d.x * h, y: a.p.y + a.d.y * h }, p2: { x: b.p.x - b.d.x * h, y: b.p.y - b.d.y * h }, p3: b.p },
      l0: a.lv, l1: b.lv, free0: i > 0, free1: i < knots.length - 2,
    });
  }
  return out;
}

const boxOf = (c: Cubic) => [Math.min(c.p0.x, c.p1.x, c.p2.x, c.p3.x), Math.min(c.p0.y, c.p1.y, c.p2.y, c.p3.y), Math.max(c.p0.x, c.p1.x, c.p2.x, c.p3.x), Math.max(c.p0.y, c.p1.y, c.p2.y, c.p3.y)];
const pieceLevel = (pc: Piece) => (t: number) => pc.l0 + (pc.l1 - pc.l0) * smoothstep(t);

/** Can these pieces be built: drivable, and clear (by a level) of everything they cross? */
function fits(pieces: Piece[], obstacles: Obstacle[]): boolean {
  const start = pieces[0].c.p0, end = pieces[pieces.length - 1].c.p3;
  for (const pc of pieces) {
    const len = cubicLength(pc.c);
    if (len < 2 || minRadius(pc.c) < MIN_R || (Math.abs(pc.l1 - pc.l0) * LEVEL_H) / len > SLOPE) return false;
    const box = boxOf(pc.c), lv = pieceLevel(pc);
    for (const o of obstacles) {
      if (o.box[0] > box[2] || o.box[2] < box[0] || o.box[1] > box[3] || o.box[3] < box[1]) continue;
      for (const [tn, to] of curveIntersections(pc.c, o.c, 32)) {
        const q = bez(pc.c, tn);
        // (two ramps off the same end of a road run together for a while before they part)
        const mine = (e: V2) => dist(q, e) < (dist(o.c.p0, e) < 1 || dist(o.c.p3, e) < 1 ? SHARED : JOIN);
        if (mine(start) || mine(end)) continue;
        if (Math.abs(lv(tn) - o.lv(to)) < SEP) return false;
      }
    }
  }
  return true;
}

// ------------------------------------------------------------------ the planner

/** Ramps connecting the roads at these picks, or why nothing can be built. */
export function planConnection(net: RoadNetwork, picks: V2[], loops = false, scale = 1): Connection | string {
  const K = Math.max(0.7, Math.min(1.6, scale));
  const legs: Leg[] = [];
  for (const p of picks) {
    const leg = legAt(net, p);
    if (leg && !legs.some((o) => o.paths.some((a) => leg.paths.some((b) => [...b.ids].some((id) => a.ids.has(id)))))) legs.push(leg);
  }
  if (legs.length < 2) return legs.length ? 'Pick the other road to connect it to' : 'Pick a highway, then the roads to connect to it';
  if (!legs.some((l) => l.highway)) return 'Ordinary roads meet at junctions: one of the roads has to be a highway';

  const hub = { x: legs.reduce((n, l) => n + l.at.x, 0) / legs.length, y: legs.reduce((n, l) => n + l.at.y, 0) / legs.length };
  const obstacles: Obstacle[] = [];
  for (const s of net.segs.values()) {
    const c = net.cubic(s), box = boxOf(c);
    if (box[0] > hub.x + 2 * REACH || box[2] < hub.x - 2 * REACH || box[1] > hub.y + 2 * REACH || box[3] < hub.y - 2 * REACH) continue;
    obstacles.push({ c, box, lv: (t) => net.levelAt(s, t) });
  }
  const ramps: PlannedRamp[] = [], skipped: string[] = [];
  const accept = (pieces: Piece[], type: RoadTypeId = 'ramp', lanes = 1) => {
    ramps.push({ pieces, type, lanes });
    for (const pc of pieces) obstacles.push({ c: pc.c, box: boxOf(pc.c), lv: pieceLevel(pc) });
  };
  /** The first of these shapes that fits is built. */
  const first = (shapes: Iterable<Knot[] | null>): boolean => {
    for (const k of shapes) {
      if (!k) continue;
      const pieces = through(k);
      if (fits(pieces, obstacles)) { accept(pieces); return true; }
    }
    return false;
  };
  const leave = (q: Sample, peel = true): Knot => ({ p: pos(q), d: peel ? rot(dir(q), -PEEL) : dir(q), lv: q.lv });
  const join = (q: Sample, peel = true): Knot => ({ p: pos(q), d: peel ? rot(dir(q), PEEL) : dir(q), lv: q.lv });
  /** Beside a road, on its right: where a flyover runs before it crosses. */
  const beside = (q: Sample, lv: number): Knot => { const r = right(dir(q)); return { p: { x: q.x + r.x * 16, y: q.y + r.y * 16 }, d: dir(q), lv }; };

  // ---------------------------------------------------------------- highway to highway

  /** One movement: off the end or the right of `s`, onto the start or the right of `u`. */
  const movement = (s: Path, u: Path, hint: V2, pass: 'loop' | 'direct' | 'fly'): boolean | null | 'none' => {
    const sEnd = s.pts[s.pts.length - 1], uStart = u.pts[0];
    const x = closestTo(crossings(s.pts, u.pts), hint);
    let cs = 0, cu = 0, fromEnd = false, toStart = false, room = 200 * K;
    if (x) { cs = x.sa; cu = x.sb; }
    else {
      // They do not cross: one ends near the other (a T), or they pass side by side.
      const ray = (q: Sample, sign: number): Sample[] => [{ ...q, s: 0 }, { ...q, x: q.x + q.dx * sign * REACH, y: q.y + q.dy * sign * REACH, s: REACH }];
      // (the end that matters is the one nearer the other road: a short highway is dead at both)
      const off = (q: Sample, o: Path) => nearest(o.pts, pos(q)).d;
      fromEnd = s.dead1 && off(sEnd, u) < 500 && off(sEnd, u) <= off(s.pts[0], u); toStart = u.dead0 && off(uStart, s) < 500 && off(uStart, s) <= off(u.pts[u.pts.length - 1], s);
      if (fromEnd) { const h = crossings(ray(sEnd, 1), u.pts).sort((a, b) => a.sa - b.sa)[0]; cs = sEnd.s; cu = h ? h.sb : nearest(u.pts, pos(sEnd)).q.s; room = h ? h.sa : room; }
      if (toStart) { const h = crossings(ray(uStart, -1), s.pts).sort((a, b) => a.sa - b.sa)[0]; cu = uStart.s; if (!fromEnd) { cs = h ? h.sb : nearest(s.pts, pos(uStart)).q.s; room = h ? h.sa : room; } }
      if (!fromEnd && !toStart) {
        let bd = 500;
        for (const a of s.pts) for (const b of u.pts) { const d = Math.hypot(a.x - b.x, a.y - b.y); if (d < bd) { bd = d; cs = a.s; cu = b.s; } }
        if (bd >= 500) return 'none';
      }
      // A road that starts here has no traffic to give yet, and one that ends here cannot take any.
      if ((!fromEnd && s.dead0 && cs - s.pts[0].s < 150) || (!toStart && u.dead1 && u.pts[u.pts.length - 1].s - cu < 150)) return 'none';
      room = Math.max(100, Math.min(400, room));
    }
    const qs = at(s, cs)!, qu = at(u, cu)!;
    const left = !!x && cross(dir(qs), dir(qu)) > 0;
    if (x && Math.abs(qs.lv - qu.lv) < SEP) return null; // (said once, by the caller)
    const exit = (d: number) => (fromEnd ? sEnd : at(s, cs - d)), entry = (d: number) => (toStart ? uStart : at(u, cu + d));

    if (pass === 'loop') {
      if (!left) return false;
      // The wedge past the crossing, to the right of both roads: a circle touching both, driven clockwise.
      const w = Math.acos(Math.max(-1, Math.min(1, -dot(dir(qs), dir(qu)))));
      if (w < 0.7 || w > 2.6) return false;
      return first(SIZES.map((f) => {
        const R = 38 * K * f, d = R / Math.tan(w / 2), E = at(s, cs + d), M = at(u, cu - d);
        if (!E || !M) return null;
        const bis = norm({ x: qs.dx - qu.dx, y: qs.dy - qu.dy }), c = { x: x!.p.x + (bis.x * R) / Math.sin(w / 2), y: x!.p.y + (bis.y * R) / Math.sin(w / 2) };
        const r0 = norm({ x: E.x - c.x, y: E.y - c.y }), sweep = Math.PI + w;
        const on = (f2: number): Knot => { const r = rot(r0, -sweep * f2); return { p: { x: c.x + r.x * R, y: c.y + r.y * R }, d: right(r), lv: E.lv + (M.lv - E.lv) * f2 }; };
        return [leave(E), on(1 / 3), on(2 / 3), join(M)];
      }));
    }
    if (pass === 'direct') {
      if (left) return false; // a left turn straight across would cross the road it has just left
      // (at a road's end the ramp still peels off a little before it, and joins a little after a start: the end itself
      // is left for a flyover to carry straight on from, so no two ramps share a node)
      return first(SIZES.map((f) => {
        const E = fromEnd ? at(s, sEnd.s - STUB) : exit(room * f), M = toStart ? at(u, uStart.s + STUB) : entry(room * f);
        return E && M && dist(pos(E), pos(M)) > 30 ? [leave(E), join(M)] : null;
      }));
    }
    // Flyover: beside the road it leaves, across at a level of its own, then beside the road it joins.
    const levels = [0, 1, 2, 3, 4].filter((F) => !x || (Math.abs(F - qs.lv) >= SEP && Math.abs(F - qu.lv) >= SEP))
      .sort((a, b) => Math.abs(a - qs.lv) + Math.abs(a - qu.lv) - Math.abs(b - qs.lv) - Math.abs(b - qu.lv) || a - b);
    const shapes: (Knot[] | null)[] = [];
    for (const F of levels) for (const f of SIZES) {
      const L = 200 * K * f, E = exit(L * 1.5), M = entry(L * 1.5), run = Math.max(40, Math.min(L * 0.75, room - 60));
      const w1 = fromEnd ? sEnd : at(s, cs - L * 0.75), w2 = toStart ? uStart : at(u, cu + L * 0.75);
      if (!E || !M || !w1 || !w2) { shapes.push(null); continue; }
      const k1: Knot = fromEnd ? { p: { x: E.x + E.dx * run, y: E.y + E.dy * run }, d: dir(E), lv: F } : beside(w1, F);
      const k2: Knot = toStart ? { p: { x: M.x - M.dx * run, y: M.y - M.dy * run }, d: dir(M), lv: F } : beside(w2, F);
      shapes.push([leave(E, !fromEnd), k1, k2, join(M, !toStart)]);
    }
    return first(shapes);
  };

  const highways = (A: Leg, B: Leg) => {
    const hint = { x: (A.at.x + B.at.x) / 2, y: (A.at.y + B.at.y) / 2 };
    let moves: { s: Path; u: Path; done: boolean | null | 'none' }[] = [];
    for (const [X, Y] of [[A, B], [B, A]]) for (const s of X.paths) for (const u of Y.paths) moves.push({ s, u, done: false });
    // Loops first (they need the corner by the crossing), then the easy right turns, then whatever is left flies.
    for (const pass of loops ? (['loop', 'direct', 'fly'] as const) : (['direct', 'fly'] as const)) {
      for (const m of moves) if (m.done === false) m.done = movement(m.s, m.u, hint, pass);
    }
    moves = moves.filter((m) => m.done !== 'none');
    if (!moves.length) { skipped.push('those highways are too far apart'); return; }
    const lost = moves.filter((m) => !m.done).length;
    if (moves.some((m) => m.done === null)) skipped.push('one highway has to pass over or under the other');
    else if (lost) skipped.push(`${lost} of ${moves.length} highway-to-highway movements did not fit`);
  };

  // ---------------------------------------------------------------- highway to road

  /** Carry a road that stops short of the highway across it. Returns the new road as a path. */
  const carryAcross = (H: Leg, road: Path): Path | string => {
    const ends = [road.dead0 ? { q: road.pts[0], sign: -1 } : null, road.dead1 ? { q: road.pts[road.pts.length - 1], sign: 1 } : null].filter((e): e is { q: Sample; sign: number } => !!e);
    if (!ends.length) return FAR;
    const end = ends.reduce((a, b) => (nearest(H.paths[0].pts, pos(a.q)).d < nearest(H.paths[0].pts, pos(b.q)).d ? a : b));
    const E = pos(end.q), e = { x: end.q.dx * end.sign, y: end.q.dy * end.sign };
    const near = H.paths.map((c) => nearest(c.pts, E)).reduce((a, b) => (a.d < b.d ? a : b)).q;
    let n = right(dir(near));
    if (dot(n, { x: near.x - E.x, y: near.y - E.y }) < 0) n = rot(n, Math.PI);
    const gap = dot({ x: near.x - E.x, y: near.y - E.y }, n);
    // How wide the highway is here: to its far carriageway, if it has one.
    const width = Math.max(0, ...H.paths.map((c) => { const q = nearest(c.pts, pos(near)).q; return dot({ x: q.x - near.x, y: q.y - near.y }, n); }));
    if (gap < 45) return 'the road ends too close to the highway: leave 50 m';
    if (gap > 450) return FAR;
    const far = { x: near.x + n.x * (width + TERMINAL), y: near.y + n.y * (width + TERMINAL) };
    const approach = gap > TERMINAL + 40 ? { x: near.x - n.x * TERMINAL, y: near.y - n.y * TERMINAL } : null;
    if (dot(e, n) < (approach ? 0.2 : 0.7)) return 'the road has to end pointing at the highway';
    // Under an elevated highway, over one on the ground (with room to climb).
    const levels = Math.abs(end.q.lv - near.lv) >= SEP ? [end.q.lv] : approach ? [near.lv + 1, near.lv - 1].filter((l) => l >= 0) : [];
    for (const lv of levels) {
      const pieces = through(approach ? [{ p: E, d: e, lv: end.q.lv }, { p: approach, d: n, lv }, { p: far, d: n, lv }] : [{ p: E, d: e, lv: end.q.lv }, { p: far, d: n, lv }]);
      pieces[0].free0 = false; pieces[pieces.length - 1].free1 = true;
      if (!fits(pieces, obstacles)) continue;
      accept(pieces, road.type, road.lanes);
      // Measure the new road like any other, so the ramps below can be laid against it.
      const pts: Sample[] = [];
      let gone = 0;
      for (const pc of pieces) {
        const len = cubicLength(pc.c), m = Math.max(2, Math.ceil(len / STEP));
        for (let i = pts.length ? 1 : 0; i <= m; i++) { const p = bez(pc.c, i / m), d = tangent(pc.c, i / m); pts.push({ x: p.x, y: p.y, dx: d.x, dy: d.y, lv: pieceLevel(pc)(i / m), s: gone + (len * i) / m }); }
        gone += len;
      }
      return { pts, ids: new Set(), type: road.type, lanes: road.lanes, dead0: true, dead1: true };
    }
    return 'no room to carry the road over or under the highway';
  };

  /** A diamond at any angle: each carriageway gets a junction on the road, on its right, with a ramp off and a ramp on. */
  const diamond = (H: Leg, R: Leg) => {
    const before = ramps.length;
    const hint = { x: (H.at.x + R.at.x) / 2, y: (H.at.y + R.at.y) / 2 };
    let road = R.paths[0];
    if (!H.paths.some((c) => crossings(c.pts, road.pts).length)) {
      const across = carryAcross(H, road);
      if (typeof across === 'string') { if (across !== FAR) skipped.push(across); return; }
      road = across;
    }
    for (const c of H.paths) {
      const x = closestTo(crossings(c.pts, road.pts), hint);
      if (!x) { skipped.push('the road crosses only one side of the highway'); continue; }
      const qc = at(c, x.sa)!, qr = at(road, x.sb)!;
      if (Math.abs(qc.lv - qr.lv) < SEP) { skipped.push('the highway has to pass over or under the road'); return; }
      const sin = Math.abs(cross(dir(qc), dir(qr)));
      if (sin < 0.45) { skipped.push('the road crosses the highway at too shallow an angle'); return; }
      // Along the road towards the carriageway's right, far enough to be clear of it; no further than the road goes.
      const side = Math.sign(dot(dir(qr), right(dir(qc)))), a = road.pts[0].s, b = road.pts[road.pts.length - 1].s;
      const want = x.sb + (side * TERMINAL) / sin, sT = Math.max(a, Math.min(b, want));
      if (Math.abs(sT - x.sb) * sin < 45) { skipped.push('the road ends too close to the highway for a ramp'); continue; }
      const T = at(road, sT)!;
      let h = right(dir(T));
      if (dot(h, dir(qc)) < 0) h = rot(h, Math.PI);
      const t: Knot = { p: pos(T), d: h, lv: T.lv };
      const off = first(SIZES.map((f) => { const E = at(c, x.sa - 260 * K * f); return E ? [leave(E), t] : null; }));
      const on = first(SIZES.map((f) => { const M = at(c, x.sa + 260 * K * f); return M ? [t, join(M)] : null; }));
      if (!off || !on) skipped.push(`${!off && !on ? 'two ramps' : 'a ramp'} to the road did not fit`);
    }
    if (ramps.length > before) joined.add(R);
  };
  const joined = new Set<Leg>();

  for (let i = 0; i < legs.length; i++) for (let j = i + 1; j < legs.length; j++) {
    const A = legs[i], B = legs[j];
    if (A.highway && B.highway) highways(A, B);
    else if (A.highway || B.highway) diamond(A.highway ? A : B, A.highway ? B : A);
  }
  if (legs.some((l) => !l.highway && !joined.has(l)) && !skipped.length) skipped.push(FAR);
  if (!ramps.length) return `Nothing fits: ${skipped[0] ?? 'no way found between these roads'}`;
  let cost = 0;
  for (const r of ramps) for (const pc of r.pieces) cost += cubicLength(pc.c) * ROAD_TYPES[r.type].cost * r.lanes * (ROAD_TYPES[r.type].oneWay ? 1 : 2) * (1 + Math.max(pc.l0, pc.l1) * 0.5);
  const site: Plan['site'] = { kind: 'road', X: hub, ax: { x: 1, y: 0 }, ay: { x: 0, y: 1 }, g: 0, hwLevel: 0, crossLevel: 0, br: { x: 0, y: 1 } };
  return { plan: { site, ramps, cost }, skipped: [...new Set(skipped)], legs: legs.map((l) => l.at) };
}
