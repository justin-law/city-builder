import { RAMP_RULES } from '../net/rampRules';
import { LEVEL_H } from '../config';
import { hermite, roughLength, throughGrade } from '../net/grade';
import { bez, closest, cross, cubicLength, curveIntersections, dist, dot, minRadius, norm, right, segIntersect, tangent, type Cubic, type V2 } from '../net/geometry';
import type { RoadNetwork, RSeg } from '../net/network';
import { mainCarriageway } from '../net/rampJoin';
import { ROAD_TYPES, roadWidth, type RoadTypeId } from '../net/roadTypes';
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
const PEEL = (RAMP_RULES.peel * Math.PI) / 180; // ramps leave and join a highway at this angle (from its outer lane: see net/shape.ts)
const FLAT = RAMP_RULES.flat; // ...and stay level with it this far, until their deck is clear of the highway's
const SEP = 0.8; // levels between a ramp and anything it crosses
const SLOPE = RAMP_RULES.grade; // steepest a piece of ramp may average (its middle is half as steep again)
const RUN = RAMP_RULES.climb; // metres of ramp to climb or drop one level comfortably
const GAP = 1.5; // clear ground between the edges of two decks at the same height
const NEAR = 150; // a ramp runs beside the road it leaves or joins for up to this far
const MIN_R = RAMP_RULES.tightest; // tightest bend, metres
const JOIN = 8; // crossings this close to a ramp's own ends are it joining its roads
const SHARED = 50; // ...and this close, against another ramp that starts or ends at the same point
const TERMINAL = RAMP_RULES.terminal; // a diamond's junctions sit this far out from the highway
const SIZES = [1, 0.8, 1.25, 0.65, 1.5, 1.75, 2];
const UTURN = Math.cos((140 * Math.PI) / 180); // a turn sharper than this is a U-turn, and is not built
const SPACING = RAMP_RULES.spacing; // least distance along a highway between one ramp's end and the next
const STUB = 110; // a ramp turning off a road that ends leaves it this far before the end
const FAR = 'a road neither crosses a highway nor ends within 450 m of one';
const ALONG = Math.cos((35 * Math.PI) / 180); // a road this near parallel to a highway runs alongside it: slip ramps, not a diamond
const ALONG_FAR = 450; // ...if it is no further than this from the nearer carriageway
const ALONG_CLEAR = 15; // ...and leaves at least this much ground between its edge and the highway's
const POINTS = Math.sin((15 * Math.PI) / 180); // a road whose end heads at least this steeply for the other is meeting it, not running beside it
const ALONG_AIM = 120; // a road that crosses at a shallow angle gets its ramps where it is this far from the highway...
const ALONG_ROOM = 350; // ...no nearer than this to the end of the stretch of road that was measured

interface Sample { x: number; y: number; dx: number; dy: number; lv: number; s: number }
/** A road followed both ways from where it was picked, in its direction of travel; `s` is metres from the pick. */
interface Path { pts: Sample[]; ids: Set<number>; type: RoadTypeId; lanes: number; dead0: boolean; dead1: boolean }
interface Leg { highway: boolean; paths: Path[]; at: V2 }
type Piece = PlannedRamp['pieces'][number];
interface Knot { p: V2; d: V2; lv: number }
/** Something a ramp must keep clear of: a road that is there, or a ramp already chosen. `id`: the segment, for roads that are there. */
interface Obstacle { c: Cubic; box: number[]; lv(t: number): number; half: number; id?: number; pts?: { x: number; y: number; lv: number }[] }

export interface Connection {
  plan: Plan;
  /** Movements that could not be fitted, in words. */
  skipped: string[];
  /** Highway-to-highway movements that could not be fitted: the way a driver would want to go (to draw in red), and its name. */
  failed: { path: V2[]; name: string; level: number }[];
  /** Anything else worth saying about the plan. */
  note?: string;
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
function legAt(net: RoadNetwork, p: V2, on?: Set<number>, partners?: Set<number>): Leg | null {
  const hit = net.nearestSeg(p, on ? 40 : 30, (s) => (on ? on.has(s.id) : s.type === 'highway' || SURFACE.has(s.type)));
  if (!hit) return null;
  if (hit.seg.type !== 'highway') return { highway: false, paths: [trace(net, hit.seg, hit.t)], at: hit.pt };
  // (of a highway and a leftover copy lying along it, the highway)
  const seg = mainCarriageway(net, hit.seg, hit.pt), main = trace(net, seg, closest(net.cubic(seg), hit.pt).t);
  // The other carriageway: the nearest highway running the other way on this one's left.
  const d0 = tangent(net.cubic(seg), closest(net.cubic(seg), hit.pt).t), left = rot(d0, Math.PI / 2);
  let best: { s: RSeg; t: number; d: number } | null = null;
  for (const s of net.segs.values()) {
    if (s.type !== 'highway' || main.ids.has(s.id) || (partners && !partners.has(s.id))) continue;
    const c = net.cubic(s), h = closest(c, hit.pt);
    if (h.d > 60 || (best && h.d >= best.d)) continue;
    // (running the other way, alongside: another highway crossing at a shallow angle near the pick is not it)
    if (dot(tangent(c, h.t), d0) > -0.97 || dot({ x: h.pt.x - hit.pt.x, y: h.pt.y - hit.pt.y }, left) < 3) continue;
    best = { s, t: h.t, d: h.d };
  }
  if (!best) return { highway: true, paths: [main], at: hit.pt };
  const partner = mainCarriageway(net, best.s, bez(net.cubic(best.s), best.t));
  return { highway: true, paths: [main, trace(net, partner, closest(net.cubic(partner), hit.pt).t)], at: hit.pt };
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

/**
 * A sharp turn laid out the way a road engineer would: straight, a round arc,
 * straight (one curve through a turn of 90 degrees or more comes out pointed).
 * Returns the knots from a to b; gentle turns and S-bends are left as they are.
 */
function fillet(a: Knot, b: Knot): Knot[] {
  const den = cross(a.d, b.d), turn = Math.acos(Math.max(-1, Math.min(1, dot(a.d, b.d))));
  if (turn < 1.2 || Math.abs(den) < 0.1) return [a, b];
  // Where the two headings' lines meet: ahead of a, behind b.
  const ab = { x: b.p.x - a.p.x, y: b.p.y - a.p.y }, ta = cross(ab, b.d) / den, tb = cross(ab, a.d) / den;
  if (ta < 25 || tb > -25) return [a, b];
  const t = Math.min(ta, -tb), I = { x: a.p.x + a.d.x * ta, y: a.p.y + a.d.y * ta };
  const r = t / Math.tan(turn / 2), bis = norm({ x: b.d.x - a.d.x, y: b.d.y - a.d.y }), off = r / Math.cos(turn / 2) - r;
  const pts: { p: V2; d: V2 }[] = [a];
  if (ta - t > 20) pts.push({ p: { x: I.x - a.d.x * t, y: I.y - a.d.y * t }, d: a.d });
  pts.push({ p: { x: I.x + bis.x * off, y: I.y + bis.y * off }, d: norm({ x: a.d.x + b.d.x, y: a.d.y + b.d.y }) });
  if (-tb - t > 20) pts.push({ p: { x: I.x + b.d.x * t, y: I.y + b.d.y * t }, d: b.d });
  pts.push(b);
  // Heights spread evenly along the way.
  const at = [0];
  for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + dist(pts[i - 1].p, pts[i].p));
  return pts.map((q, i) => ({ p: q.p, d: q.d, lv: a.lv + ((b.lv - a.lv) * at[i]) / (at[at.length - 1] || 1) }));
}

const boxOf = (c: Cubic) => [Math.min(c.p0.x, c.p1.x, c.p2.x, c.p3.x), Math.min(c.p0.y, c.p1.y, c.p2.y, c.p3.y), Math.max(c.p0.x, c.p1.x, c.p2.x, c.p3.x), Math.max(c.p0.y, c.p1.y, c.p2.y, c.p3.y)];
/** The height along each piece of a ramp as it will be built: one even grade through the joints (see net/grade.ts). */
function levelsOf(pieces: Piece[]): ((t: number) => number)[] {
  const len = pieces.map((pc) => roughLength(pc.c.p0, pc.c.p1, pc.c.p2, pc.c.p3));
  const grade = (i: number) => (i <= 0 || i >= pieces.length ? 0 : throughGrade(pieces[i - 1].l0, pieces[i].l0, pieces[i].l1, len[i - 1], len[i]));
  return pieces.map((pc, i) => { const ma = grade(i) * len[i], mb = grade(i + 1) * len[i]; return (t: number) => (pc.l0 === pc.l1 && !ma && !mb ? pc.l0 : hermite(pc.l0, pc.l1, ma, mb, t)); });
}

function sampled(o: Obstacle): NonNullable<Obstacle['pts']> {
  if (o.pts) return o.pts;
  const n = Math.max(2, Math.ceil(roughLength(o.c.p0, o.c.p1, o.c.p2, o.c.p3) / 7));
  o.pts = [];
  for (let i = 0; i <= n; i++) { const p = bez(o.c, i / n); o.pts.push({ x: p.x, y: p.y, lv: o.lv(i / n) }); }
  return o.pts;
}

/**
 * Can these pieces be built? They must be drivable (no hairpins, no walls),
 * cross other roads only with a level between, and keep their deck clear of
 * every other deck at the same height. `own` are the roads the ramp leaves
 * and joins: beside those it may run, near its own ends.
 */
function fits(pieces: Piece[], obstacles: Obstacle[], own: Set<number>, half: number): boolean {
  const start = pieces[0].c.p0, end = pieces[pieces.length - 1].c.p3, lvs = levelsOf(pieces);
  for (let k = 0; k < pieces.length; k++) {
    const pc = pieces[k], lv = lvs[k];
    const len = cubicLength(pc.c);
    if (len < 2 || minRadius(pc.c) < MIN_R || (Math.abs(pc.l1 - pc.l0) * LEVEL_H) / len > SLOPE) return false;
    const box = boxOf(pc.c), mine = sampled({ c: pc.c, box, lv, half });
    for (const o of obstacles) {
      const pad = half + o.half + GAP;
      if (o.box[0] > box[2] + pad || o.box[2] < box[0] - pad || o.box[1] > box[3] + pad || o.box[3] < box[1] - pad) continue;
      // Another ramp at the same end of the same road runs with this one for a while before they part.
      const twin = (e: V2) => o.id === undefined && (dist(o.c.p0, e) < 1 || dist(o.c.p3, e) < 1);
      const beside = (q: V2, e: V2) => dist(q, e) < (twin(e) ? SHARED : o.id !== undefined && own.has(o.id) ? NEAR : JOIN + half + o.half);
      for (const [tn, to] of curveIntersections(pc.c, o.c, 32)) {
        const q = bez(pc.c, tn);
        if (dist(q, start) < (twin(start) ? SHARED : JOIN) || dist(q, end) < (twin(end) ? SHARED : JOIN)) continue;
        if (Math.abs(lv(tn) - o.lv(to)) < SEP) return false;
      }
      for (const p of mine) {
        if (beside(p, start) || beside(p, end)) continue;
        for (const q of sampled(o)) if (Math.abs(p.lv - q.lv) < 0.6 && Math.hypot(p.x - q.x, p.y - q.y) < pad) return false;
      }
    }
  }
  return true;
}

// ------------------------------------------------------------------ the planner

/**
 * How many of the left turns go round loops (the rest fly over):
 *   none   flyovers only (between highways a stack; at a road a diamond)
 *   one    a single loop, in the first corner it fits (at a road: one loop on-ramp, on one side)
 *   two    a partial cloverleaf: between highways the two left turns off one highway loop (in opposite corners, so
 *          no loop's traffic weaves with another's), the other two fly; at a road a loop on-ramp each side
 *   all    every left turn a loop: between highways a cloverleaf, at a T a trumpet; at a road the same as two
 * `true` and `false` are 'all' and 'none'.
 */
export type LoopMode = 'none' | 'one' | 'two' | 'all';
const loopMode = (l: boolean | LoopMode): LoopMode => (l === true ? 'all' : l === false ? 'none' : l);

/** Ramps connecting the roads at these picks, or why nothing can be built. */
export function planConnection(net: RoadNetwork, picks: V2[], loops: boolean | LoopMode = false, scale = 1, rampLanes = 1): Connection | string {
  const mode = loopMode(loops);
  const first = plan(net, picks, mode, scale, rampLanes);
  // Flyovers that do not all fit (most often: a highway stops too soon past the crossing to climb beside it) may
  // all fit as loops, which turn in the corners instead. Then that is the plan, and it says so.
  if (mode !== 'none' || typeof first === 'string' || !first.failed.length) return first;
  const other = plan(net, picks, 'all', scale, rampLanes);
  if (typeof other === 'string' || other.failed.length >= first.failed.length) return first;
  return { ...other, note: `loops for the left turns (flyovers would leave out ${first.failed.length})` };
}

function plan(net: RoadNetwork, picks: V2[], mode: LoopMode, scale: number, rampLanes: number): Connection | string {
  const loops = mode !== 'none';
  const K = Math.max(0.7, Math.min(1.6, scale));
  const legs: Leg[] = [];
  for (const p of picks) {
    const leg = legAt(net, p);
    if (leg && !legs.some((o) => o.paths.some((a) => leg.paths.some((b) => [...b.ids].some((id) => a.ids.has(id)))))) legs.push(leg);
  }
  if (legs.length < 2) return legs.length ? 'Pick the other road to connect it to' : 'Pick a highway, then the roads to connect to it';
  if (!legs.some((l) => l.highway)) return 'Ordinary roads meet at junctions: one of the roads has to be a highway';
  // A road is followed only REACH metres each way from where it was picked. Picked far from where it meets another
  // (a crossing, or where the other ends beside it), it is measured again from there, or the ramps run out of road.
  // (only a highway: a road's ramps are laid out round where it was picked, see `alongside`)
  legs.forEach((L, i) => {
    if (!L.highway) return;
    const meets: V2[] = [];
    for (const M of legs) if (M !== L) for (const c of M.paths) {
      for (const a of L.paths) for (const x of crossings(a.pts, c.pts)) meets.push(x.p);
      for (const [e, sign] of [[c.dead0 && c.pts[0], -1], [c.dead1 && c.pts[c.pts.length - 1], 1]] as const) {
        if (!e) continue;
        const n = nearest(L.paths[0].pts, pos(e));
        if (n.d < 450 && n.d > 1 && dot({ x: e.dx * sign, y: e.dy * sign }, norm({ x: n.q.x - e.x, y: n.q.y - e.y })) >= POINTS) meets.push(pos(n.q));
      }
    }
    const m = closestTo(meets.map((p) => ({ p })), L.at);
    if (!m || dist(m.p, L.at) < REACH / 3) return;
    const again = legAt(net, m.p, L.paths[0].ids, L.paths[1]?.ids ?? new Set());
    if (again) legs[i] = { ...again, at: L.at };
  });

  const hub = { x: legs.reduce((n, l) => n + l.at.x, 0) / legs.length, y: legs.reduce((n, l) => n + l.at.y, 0) / legs.length };
  const obstacles: Obstacle[] = [];
  for (const s of net.segs.values()) {
    const c = net.cubic(s), box = boxOf(c);
    if (box[0] > hub.x + 2 * REACH || box[2] < hub.x - 2 * REACH || box[1] > hub.y + 2 * REACH || box[3] < hub.y - 2 * REACH) continue;
    obstacles.push({ c, box, lv: (t) => net.levelAt(s, t), half: net.halfWidth(s), id: s.id });
  }
  const ramps: PlannedRamp[] = [], skipped: string[] = [], stubs: V2[] = [], failed: Connection['failed'] = [];
  const RAMP = roadWidth(ROAD_TYPES.ramp, rampLanes) / 2;
  /** A ramp that has been chosen, and what it put in the way of later ones (so it can be taken back). */
  interface Joint { p: V2; on: Path }
  interface Built { ramp: PlannedRamp; obs: Obstacle[]; ends: Joint[] }
  /** Where ramps leave and join highways: the next one keeps its distance (a driver needs room between an entry and an exit). */
  const joints: Joint[] = [];
  const accept = (pieces: Piece[], type: RoadTypeId = 'ramp', lanes = 1, ends: Joint[] = []): Built => {
    const ramp: PlannedRamp = { pieces, type, lanes };
    ramps.push(ramp);
    const lvs = levelsOf(pieces), half = roadWidth(ROAD_TYPES[type], lanes) / 2;
    const obs = pieces.map((pc, k): Obstacle => ({ c: pc.c, box: boxOf(pc.c), lv: lvs[k], half }));
    obstacles.push(...obs);
    joints.push(...ends);
    return { ramp, obs, ends };
  };
  const takeBack = (b: Built) => {
    ramps.splice(ramps.indexOf(b.ramp), 1);
    for (const o of b.obs) obstacles.splice(obstacles.indexOf(o), 1);
    for (const e of b.ends) joints.splice(joints.indexOf(e), 1);
  };
  /** Does this ramp fit? `own`: the roads it leaves and joins. `ends`: which of its two ends are on a highway. */
  const tryRamp = (k: Knot[], own: Path[], ends: [boolean, boolean] = [true, true]): Built | null => {
    const pieces = through(k), on = [{ p: k[0].p, on: own[0] }, { p: k[k.length - 1].p, on: own[own.length - 1] }].filter((_, i) => ends[i]);
    if (on.some((e) => joints.some((j) => { const d = dist(e.p, j.p); return j.on === e.on && d > 1 && d < SPACING; }))) return null;
    return fits(pieces, obstacles, new Set(own.flatMap((q) => [...q.ids])), RAMP) ? accept(pieces, 'ramp', rampLanes, on) : null;
  };
  /** The first of these shapes that fits is built. */
  const first = (shapes: Iterable<Knot[] | null>, own: Path[], ends: [boolean, boolean] = [true, true]): Built | null => {
    for (const k of shapes) { const b = k && tryRamp(k, own, ends); if (b) return b; }
    return null;
  };
  const leave = (q: Sample, peel = true): Knot => ({ p: pos(q), d: peel ? rot(dir(q), -PEEL) : dir(q), lv: q.lv });
  const join = (q: Sample, peel = true): Knot => ({ p: pos(q), d: peel ? rot(dir(q), PEEL) : dir(q), lv: q.lv });
  /**
   * Leaving a highway at `sAt` metres along it: off its outer lane at a slight angle, then a point beside it, still
   * at its height, where the ramp's deck has come clear of the highway's. Only after that does a ramp climb or drop:
   * a ramp that changed height while still half on the highway would hang beside it like a shelf.
   */
  const exitKnots = (p: Path, sAt: number): Knot[] | null => {
    const E = at(p, sAt), A = at(p, sAt + FLAT);
    if (!E) return null;
    const side = FLAT * Math.tan(PEEL) + 1.5, d = rot(dir(A ?? E), -PEEL);
    const clear = A ? { x: A.x + right(dir(A)).x * side, y: A.y + right(dir(A)).y * side } : { x: E.x + d.x * FLAT, y: E.y + d.y * FLAT };
    return [leave(E), { p: clear, d, lv: (A ?? E).lv }];
  };
  /** Joining a highway at `sAt`: the same, the other way round. */
  const entryKnots = (p: Path, sAt: number): Knot[] | null => {
    const M = at(p, sAt), B = at(p, sAt - FLAT);
    if (!M) return null;
    const side = FLAT * Math.tan(PEEL) + 1.5, d = rot(dir(B ?? M), PEEL);
    const clear = B ? { x: B.x + right(dir(B)).x * side, y: B.y + right(dir(B)).y * side } : { x: M.x - d.x * FLAT, y: M.y - d.y * FLAT };
    return [{ p: clear, d, lv: (B ?? M).lv }, join(M)];
  };
  /** Beside a road, on its right: where a flyover runs before it crosses. */
  const beside = (q: Sample, lv: number): Knot => { const r = right(dir(q)); return { p: { x: q.x + r.x * 16, y: q.y + r.y * 16 }, d: dir(q), lv }; };

  // ---------------------------------------------------------------- highway to highway

  /** How one carriageway meets another: where, and what kind of turn it is from the first onto the second. */
  interface Meeting {
    s: Path; u: Path;
    /** Metres along each where they meet (the crossing, or where one's end points at the other, or where they run closest). */
    cs: number; cu: number;
    qs: Sample; qu: Sample;
    /** They cross on the map here. */
    x: V2 | null;
    /** `s` ends short of `u` (a T): the ramp carries on from its end. Likewise `u` starts here. */
    fromEnd: boolean; toStart: boolean;
    sideBySide: boolean;
    /** Turning left (across the oncoming carriageway). */
    left: boolean;
    /** Distance from the end of `s` (or back from the start of `u`) to the other road. */
    room: number;
    built: Built | null;
  }

  /** Work out how `s` meets `u`, or 'none' if no traffic could want to go from one to the other, or null if they clash. */
  const meet = (s: Path, u: Path, hint: V2): Meeting | 'none' | null => {
    const sEnd = s.pts[s.pts.length - 1], uStart = u.pts[0];
    const x = closestTo(crossings(s.pts, u.pts), hint);
    let cs = 0, cu = 0, fromEnd = false, toStart = false, room = 200 * K, sideBySide = false;
    if (x) { cs = x.sa; cu = x.sb; }
    else {
      // They do not cross: one ends near the other (a T), or they pass side by side.
      const ray = (q: Sample, sign: number): Sample[] => [{ ...q, s: 0 }, { ...q, x: q.x + q.dx * sign * REACH, y: q.y + q.dy * sign * REACH, s: REACH }];
      // (the end that matters is the one nearer the other road: a short highway is dead at both)
      const off = (q: Sample, o: Path) => nearest(o.pts, pos(q)).d;
      // ...and it has to be the part of its road that comes nearest: a short through road's own far end is not "ending at" anything.
      const nearestOf = (a: Path, b: Path) => a.pts.reduce((best, q) => { const d = off(q, b); return d < best.d ? { d, s: q.s } : best; }, { d: Infinity, s: 0 });
      const ns = nearestOf(s, u), nu = nearestOf(u, s);
      fromEnd = s.dead1 && off(sEnd, u) < 500 && sEnd.s - ns.s < 60; toStart = u.dead0 && off(uStart, s) < 500 && nu.s - uStart.s < 60;
      if (fromEnd) { const h = crossings(ray(sEnd, 1), u.pts).sort((a, b) => a.sa - b.sa)[0]; cs = sEnd.s; cu = h ? h.sb : nearest(u.pts, pos(sEnd)).q.s; room = h ? h.sa : room; }
      if (toStart) { const h = crossings(ray(uStart, -1), s.pts).sort((a, b) => a.sa - b.sa)[0]; cu = uStart.s; if (!fromEnd) { cs = h ? h.sb : nearest(s.pts, pos(uStart)).q.s; room = h ? h.sa : room; } }
      if (!fromEnd && !toStart) {
        // (the nearest pair of points, and of those the pair nearest where the player pointed)
        let bd = Infinity, gap = 500;
        for (const a of s.pts) for (const b of u.pts) {
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d >= 500) continue;
          const score = d + 0.25 * (Math.hypot(a.x - hint.x, a.y - hint.y) + Math.hypot(b.x - hint.x, b.y - hint.y));
          if (score < bd) { bd = score; gap = d; cs = a.s; cu = b.s; }
        }
        if (gap >= 500) return 'none';
        sideBySide = true;
      }
      // A road that starts here has no traffic to give yet, and one that ends here cannot take any.
      if ((!fromEnd && s.dead0 && cs - s.pts[0].s < 150) || (!toStart && u.dead1 && u.pts[u.pts.length - 1].s - cu < 150)) return 'none';
      room = Math.max(100, Math.min(400, room));
    }
    const qs = at(s, cs)!, qu = at(u, cu)!;
    if (x && Math.abs(qs.lv - qu.lv) < SEP) return null; // (said once, by the caller)
    // Doubling back (more than 140 degrees round) is a U-turn: real interchanges leave those out, and so does this.
    if (dot(dir(qs), dir(qu)) < UTURN) return 'none';
    return { s, u, cs, cu, qs, qu, x: x ? x.p : null, fromEnd, toStart, sideBySide, left: cross(dir(qs), dir(qu)) > 0, room, built: null };
  };

  /** A left turn as a loop: past the crossing, a circle to the right touching both roads, driven clockwise. */
  const loop = (m: Meeting): Built | null => {
    const { s, u, cs, cu, qs, qu } = m;
    if (!m.x || !m.left) return null;
    const w = Math.acos(Math.max(-1, Math.min(1, -dot(dir(qs), dir(qu)))));
    if (w < 0.7 || w > 2.6) return null;
    return first(SIZES.map((f) => {
      const R = 38 * K * f, d = R / Math.tan(w / 2), E = at(s, cs + d), M = at(u, cu - d);
      if (!E || !M) return null;
      const bis = norm({ x: qs.dx - qu.dx, y: qs.dy - qu.dy }), c = { x: m.x!.x + (bis.x * R) / Math.sin(w / 2), y: m.x!.y + (bis.y * R) / Math.sin(w / 2) };
      const r0 = norm({ x: E.x - c.x, y: E.y - c.y }), sweep = Math.PI + w;
      // (it is still level with the road it leaves a third of the way round, and with the one it joins by two thirds)
      const on = (f2: number, lv: number): Knot => { const r = rot(r0, -sweep * f2); return { p: { x: c.x + r.x * R, y: c.y + r.y * R }, d: right(r), lv }; };
      return [leave(E), on(1 / 3, E.lv + (M.lv - E.lv) * 0.15), on(2 / 3, E.lv + (M.lv - E.lv) * 0.85), join(M)];
    }), [s, u]);
  };

  /** One curve (rounded, if it turns far) off the right of one road and onto the right of the other. */
  const direct = (m: Meeting): Built | null => {
    const { s, u, cs, cu } = m, sEnd = s.pts[s.pts.length - 1], uStart = u.pts[0];
    if (m.x && m.left) return null; // a left turn straight across would cross the road it has just left
    // (at a road's end the ramp still peels off a little before it, and joins a little after a start: the end itself
    // is left for a flyover to carry straight on from, so no two ramps share a node)
    // (...and further back if a flyover has already taken that stretch)
    return first((m.fromEnd || m.toStart ? [0, 100, 200, 300] : [0]).flatMap((back) => SIZES.map((f) => {
      const ex = exitKnots(s, m.fromEnd ? sEnd.s - STUB - back : cs - m.room * f - 60), en = entryKnots(u, m.toStart ? uStart.s + STUB + back : cu + m.room * f + 60);
      return ex && en && dist(ex[1].p, en[0].p) > 30 ? [ex[0], ...fillet(ex[1], en[0]), en[1]] : null;
    })), [s, u]);
  };

  /** The levels a ramp might cross at, cheapest climb first. */
  const flightLevels = (m: Meeting) => [0, 1, 2, 3, 4].filter((F) => !m.x || (Math.abs(F - m.qs.lv) >= SEP && Math.abs(F - m.qu.lv) >= SEP))
    .sort((a, b) => Math.abs(a - m.qs.lv) + Math.abs(a - m.qu.lv) - Math.abs(b - m.qs.lv) - Math.abs(b - m.qu.lv) || a - b);

  /** Flyover: beside the road it leaves, across at a level of its own, then beside the road it joins. */
  const fly = (m: Meeting): Built | null => {
    const { s, u, cs, cu, qs, qu, fromEnd, toStart, room } = m, sEnd = s.pts[s.pts.length - 1], uStart = u.pts[0];
    const shapes: (Knot[] | null)[] = [];
    // Between roads running side by side a link can go anywhere along them: try a few places, so that several
    // links (each way, both directions) end up one after another instead of all crossing at one spot.
    // A road that ends (or starts) beside the other at a shallow angle, like a branch joining a trunk, has to swing
    // across it sideways: further along the other road, the swing is gentler (on the other road only: the end stays put).
    const along = fromEnd !== toStart ? (fromEnd ? 1 : -1) : 0;
    const slides = m.sideBySide ? [0, 1, -1, 2, -2].map((k) => k * 400 * K) : along ? [0, 150, 300, 450, 600].map((k) => k * K * along) : [0];
    for (const F of flightLevels(m)) for (const slide of slides) for (const f of SIZES) {
      // It is at its own level `clear` metres either side of the crossing, and takes as long a run as the climb needs.
      const L = 200 * K * f, clear = L * 0.75, up = Math.max(clear, Math.abs(F - qs.lv) * RUN), down = Math.max(clear, Math.abs(F - qu.lv) * RUN);
      const run = (need: number) => Math.max(40, Math.min(need, room - 60));
      const ex = fromEnd ? [leave(sEnd, false)] : exitKnots(s, cs - clear - up - FLAT + slide), en = toStart ? [join(uStart, false)] : entryKnots(u, cu + clear + down + FLAT + slide);
      const w1 = fromEnd ? sEnd : at(s, cs - clear + slide), w2 = toStart ? uStart : at(u, cu + clear + slide);
      if (!ex || !en || !w1 || !w2) { shapes.push(null); continue; }
      const k1: Knot = fromEnd ? { p: { x: sEnd.x + sEnd.dx * run(up), y: sEnd.y + sEnd.dy * run(up) }, d: dir(sEnd), lv: F } : beside(w1, F);
      const k2: Knot = toStart ? { p: { x: uStart.x - uStart.dx * run(down), y: uStart.y - uStart.dy * run(down) }, d: dir(uStart), lv: F } : beside(w2, F);
      shapes.push([...ex, ...fillet(k1, k2), ...en]);
      // Where a road ends too close to the other for the climb to fit beyond its end, the ramp leaves it early (or
      // joins it late) and does part of the climb alongside.
      if (f !== 1 || (!fromEnd && !toStart)) continue;
      const avail = Math.max(20, room - 45), side = FLAT * Math.tan(PEEL) + 1.5;
      const needUp = Math.abs(F - qs.lv) * RUN, needDown = Math.abs(F - qu.lv) * RUN;
      if ((!fromEnd || needUp <= avail) && (!toStart || needDown <= avail)) continue;
      let ex2: Knot[] | null = ex, en2: Knot[] | null = en, a1 = k1, a2 = k2;
      if (fromEnd && needUp > avail) {
        const r = right(dir(sEnd));
        ex2 = exitKnots(s, sEnd.s - FLAT - (needUp - avail));
        a1 = { p: { x: sEnd.x + sEnd.dx * avail + r.x * side, y: sEnd.y + sEnd.dy * avail + r.y * side }, d: dir(sEnd), lv: F };
      }
      if (toStart && needDown > avail) {
        const r = right(dir(uStart));
        en2 = entryKnots(u, uStart.s + FLAT + (needDown - avail));
        a2 = { p: { x: uStart.x - uStart.dx * avail + r.x * side, y: uStart.y - uStart.dy * avail + r.y * side }, d: dir(uStart), lv: F };
      }
      shapes.push(ex2 && en2 ? [...ex2, ...fillet(a1, a2), ...en2] : null);
    }
    return first(shapes, [s, u], [!fromEnd, !toStart]);
  };

  /**
   * A trumpet: the two left turns of a T sharing one bridge. `out` leaves the far carriageway on a loop that comes
   * round onto the bridge; `inn` crosses on the bridge beside it and wraps round the outside of the loop to join.
   * Both are at one level over (or under) the through road, so a T needs only one extra level, not two.
   */
  const trumpet = (inn: Meeting, out: Meeting): boolean => {
    const far = inn.u, sEnd = inn.s.pts[inn.s.pts.length - 1], uStart = out.u.pts[0];
    const ds = dir(out.qs), du = dir(uStart), dn = dir(sEnd);
    const lean = dot(ds, right(du));
    if (lean < 0.35) return false; // (the road ends too nearly alongside the other for a loop to come round onto it)
    for (const F of flightLevels(out)) for (const f of SIZES) {
      const R = 42 * K * f;
      // The loop leaves `far` where a circle of radius R on its right comes round to the line of the departing road.
      const E = at(far, out.cs + (R * (1 - dot(ds, du))) / lean);
      if (!E) continue;
      const c = { x: E.x + right(dir(E)).x * R, y: E.y + right(dir(E)).y * R };
      const r0 = norm({ x: E.x - c.x, y: E.y - c.y }), r1 = rot(du, Math.PI / 2); // (clockwise: the centre is on the right, so the car is to the left of its heading from it)
      let sweep = Math.atan2(cross(r1, r0), dot(r1, r0));
      if (sweep <= 0) sweep += 2 * Math.PI;
      const arc = (t: number, lv: number): Knot => { const r = rot(r0, -sweep * t); return { p: { x: c.x + r.x * R, y: c.y + r.y * R }, d: right(r), lv }; };
      const down = Math.max(40, Math.min(Math.abs(F - uStart.lv) * RUN, out.room - 50));
      const loopKnots: Knot[] = [leave(E), arc(1 / 3, E.lv + (F - E.lv) * 0.15), arc(2 / 3, E.lv + (F - E.lv) * 0.7), arc(1, F),
        { p: { x: uStart.x - du.x * down, y: uStart.y - du.y * down }, d: du, lv: F }, { p: pos(uStart), d: du, lv: uStart.lv }];
      // The other way: over the bridge, then round the outside of the loop (same centre) and down onto `far`.
      const Rw = dot({ x: c.x - sEnd.x, y: c.y - sEnd.y }, rot(dn, Math.PI / 2));
      if (Rw < R + 2 * RAMP + GAP) continue;
      const up = Math.max(40, Math.min(Math.abs(F - sEnd.lv) * RUN, inn.room - 50));
      const side = { p: { x: c.x + right(dn).x * Rw, y: c.y + right(dn).y * Rw }, d: dn }, top = { p: { x: c.x + dn.x * Rw, y: c.y + dn.y * Rw }, d: rot(dn, Math.PI / 2) }, back = { p: { x: c.x - right(dn).x * Rw, y: c.y - right(dn).y * Rw }, d: rot(dn, Math.PI) };
      const hit = nearest(far.pts, back.p), en = entryKnots(far, hit.q.s + hit.d + 30 * K + FLAT * 0.8);
      if (!en) continue;
      // (it comes down to the road's level on the way round: nothing is beneath it there)
      const M = { lv: en[1].lv }, wrap = [...fillet({ ...back, lv: M.lv + (F - M.lv) * 0.25 }, en[0]), en[1]];
      const innKnots: Knot[] = [{ p: pos(sEnd), d: dn, lv: sEnd.lv }, { p: { x: sEnd.x + dn.x * up, y: sEnd.y + dn.y * up }, d: dn, lv: F }, { ...side, lv: F }, { ...top, lv: M.lv + (F - M.lv) * 0.65 }, ...wrap];
      const a = tryRamp(loopKnots, [far, out.u], [true, false]);
      if (!a) continue;
      const b = tryRamp(innKnots, [inn.s, far], [false, true]);
      if (!b) { takeBack(a); continue; }
      out.built = a; inn.built = b;
      return true;
    }
    return false;
  };

  const highways = (A: Leg, B: Leg) => {
    const hint = { x: (A.at.x + B.at.x) / 2, y: (A.at.y + B.at.y) / 2 };
    const moves: Meeting[] = [];
    let clash = false;
    for (const [X, Y] of [[A, B], [B, A]]) for (const s of X.paths) for (const u of Y.paths) {
      const m = meet(s, u, hint);
      if (m === null) clash = true; else if (m !== 'none') moves.push(m);
    }
    if (clash) { skipped.push('one highway has to pass over or under the other'); return; }
    if (!moves.length) { skipped.push('those highways are too far apart'); return; }
    // A T's two left turns: onto the far carriageway from the road that ends, and off it onto the road that starts.
    const inn = moves.find((m) => m.fromEnd && m.left && !m.x), out = inn && moves.find((m) => m.toStart && m.left && !m.x && m.s === inn.u);
    // Loops first (they need the corner by the crossing), then the easy right turns, then whatever is left flies.
    if (mode === 'all') for (const m of moves) m.built ??= loop(m);
    else if (mode === 'one') { for (const m of moves) if (m.x && m.left && (m.built = loop(m))) break; }
    else if (mode === 'two') {
      // (the left turns off one highway, then if both of those do not fit, off the other)
      for (const X of [A, B]) {
        const pair = moves.filter((m) => m.x && m.left && X.paths.includes(m.s));
        for (const m of pair) m.built = loop(m);
        if (pair.length >= 2 && pair.every((m) => m.built)) break;
        for (const m of pair) if (m.built) { takeBack(m.built); m.built = null; }
      }
    }
    if (loops && inn && out) trumpet(inn, out);
    // (a T's left turns before its right turns: they may need the stretch by the road's end to climb alongside)
    if (inn && out && !inn.built) { inn.built = fly(inn); out.built = fly(out); }
    for (const m of moves) if (!(m.left && (m.x || m.fromEnd || m.toStart))) m.built ??= direct(m);
    for (const m of moves) m.built ??= fly(m);
    // A T whose two flyovers would not both fit (they cross, so one needs two levels of climb): a trumpet instead.
    if (inn && out && (!inn.built || !out.built)) {
      for (const m of [inn, out]) if (m.built) { takeBack(m.built); m.built = null; }
      trumpet(inn, out);
    }
    // The ends of a highway that stops here: anything left of it past its last ramp is taken up when this is built.
    for (const m of moves) if (m.built) { if (m.fromEnd) stubs.push(pos(m.s.pts[m.s.pts.length - 1])); if (m.toStart) stubs.push(pos(m.u.pts[0])); }
    const lost = moves.filter((m) => !m.built);
    if (!lost.length) return;
    // Say which, and draw them: the way a driver would want to go, in red.
    const heading = (q: Sample) => ['eastbound', 'northbound', 'westbound', 'southbound'][((Math.round(Math.atan2(q.dy, q.dx) / (Math.PI / 2)) % 4) + 4) % 4];
    for (const m of lost) {
      const a = at(m.s, m.cs - 140) ?? m.s.pts[0], b = at(m.u, m.cu + 140) ?? m.u.pts[m.u.pts.length - 1];
      failed.push({ path: [pos(a), m.x ?? { x: (m.qs.x + m.qu.x) / 2, y: (m.qs.y + m.qu.y) / 2 }, pos(b)], name: `${heading(m.qs)} to ${heading(m.qu)}`, level: Math.max(m.qs.lv, m.qu.lv) });
    }
    // Why, when it is the usual reason: a highway that stops too soon past the crossing to climb beside it.
    // (how far each road the movement uses runs on past where they meet, before it ends, either way along it)
    const ends = (p: Path, c: number) => Math.min(p.dead0 ? c - p.pts[0].s : Infinity, p.dead1 ? p.pts[p.pts.length - 1].s - c : Infinity);
    const short = lost.map((m) => Math.min(ends(m.s, m.cs), ends(m.u, m.cu))).reduce((a, b) => Math.min(a, b), Infinity);
    const why = inn || out ? ': a T needs about 500 m of the through highway either side, and the other to stop at least 150 m short of it'
      : short < 600 ? `: a highway ends ${Math.round(short)} m from the crossing, and a ramp needs about 450 m of it to climb beside, or room in the corner for a loop. Lengthen it` : '';
    skipped.push(`${lost.length} of ${moves.length} highway-to-highway movements did not fit (${failed.slice(-lost.length).map((f) => f.name).join(', ')}; in red)${why}`);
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
      if (!fits(pieces, obstacles, road.ids, roadWidth(ROAD_TYPES[road.type], road.lanes) / 2)) continue;
      const lvs = levelsOf(pieces);
      accept(pieces, road.type, road.lanes);
      // Measure the new road like any other, so the ramps below can be laid against it.
      const pts: Sample[] = [];
      let gone = 0;
      for (const pc of pieces) {
        const len = cubicLength(pc.c), m = Math.max(2, Math.ceil(len / STEP));
        for (let i = pts.length ? 1 : 0; i <= m; i++) { const p = bez(pc.c, i / m), d = tangent(pc.c, i / m); pts.push({ x: p.x, y: p.y, dx: d.x, dy: d.y, lv: lvs[pieces.indexOf(pc)](i / m), s: gone + (len * i) / m }); }
        gone += len;
      }
      return { pts, ids: new Set(), type: road.type, lanes: road.lanes, dead0: true, dead1: true };
    }
    return 'no room to carry the road over or under the highway';
  };

  /**
   * A highway that simply ends at a road (the end of the line): its two carriageways are brought down to one
   * junction on the road. Returns false if that is not what is here.
   */
  const terminus = (H: Leg, road: Path): boolean => {
    const reach = (q: Sample) => nearest(road.pts, pos(q));
    const inn = H.paths.find((c) => c.dead1 && reach(c.pts[c.pts.length - 1]).d < 350), out = H.paths.find((c) => c.dead0 && reach(c.pts[0]).d < 350);
    const ends = [inn && inn.pts[inn.pts.length - 1], out && out.pts[0]].filter((q): q is Sample => !!q);
    if (!ends.length) return false;
    const mid = { x: ends.reduce((n, q) => n + q.x, 0) / ends.length, y: ends.reduce((n, q) => n + q.y, 0) / ends.length };
    // Where the highway's own line meets the road, if it points at it; else the nearest point of the road.
    const aim = ends[0] === out?.pts[0] && ends.length === 1 ? -1 : 1, d0 = dir(ends[0]);
    const ray: Sample[] = [{ ...ends[0], x: mid.x, y: mid.y, s: 0 }, { ...ends[0], x: mid.x + d0.x * aim * 1000, y: mid.y + d0.y * aim * 1000, s: 1000 }];
    const hit = crossings(ray, road.pts).sort((a, b) => a.sa - b.sa)[0];
    const T = hit ? at(road, hit.sb)! : reach({ ...ends[0], x: mid.x, y: mid.y }).q;
    if (T.s - road.pts[0].s < 15 || road.pts[road.pts.length - 1].s - T.s < 15) return false; // (the road ends there too: that is a road being carried across)
    if (dist(pos(T), mid) < 60) { skipped.push('the highway ends too close to the road: leave 60 m for the ramps to come down'); return true; }
    let h = right(dir(T));
    if (dot(h, { x: T.x - mid.x, y: T.y - mid.y }) < 0) h = rot(h, Math.PI);
    // Each ramp comes in from its own carriageway's side, so the two fan out from the junction instead of lying on each
    // other: at least wide enough for the two decks (2-lane ramps are wider) to part within 15 m of it.
    const spread = Math.asin(Math.min(0.7, (RAMP + GAP / 2) / 15));
    const fan = (q: Sample) => {
      const off = dot({ x: q.x - mid.x, y: q.y - mid.y }, dir(T)), a = Math.max(Math.atan2(Math.abs(off), 45), spread) * Math.sign(off);
      return norm({ x: h.x * Math.cos(a) - dir(T).x * Math.sin(a), y: h.y * Math.cos(a) - dir(T).y * Math.sin(a) });
    };
    let n = 0;
    if (inn) { const e = inn.pts[inn.pts.length - 1]; if (tryRamp([{ p: pos(e), d: dir(e), lv: e.lv }, { p: pos(T), d: fan(e), lv: T.lv }], [inn, road], [false, false])) n++; }
    if (out) { const e = out.pts[0], f = fan(e); if (tryRamp([{ p: pos(T), d: { x: -f.x, y: -f.y }, lv: T.lv }, { p: pos(e), d: dir(e), lv: e.lv }], [road, out], [false, false])) n++; }
    if (n < ends.length) skipped.push('the ramps from the end of the highway down to the road did not fit');
    return true;
  };

  /**
   * A loop on-ramp (the "parclo" quadrant): traffic on the road that has passed the highway turns right into a loop
   * and comes round onto the carriageway, instead of turning left across the road at the junction.
   * Returns how far along the road from the crossing the loop takes up, or 0 if it did not fit.
   */
  const loopOn = (c: Path, road: Path, x: { sa: number; sb: number }, side: number): number => {
    const qc = at(c, x.sa)!, dc = dir(qc);
    for (const f of [1, 0.85, 1.2, 1.4]) {
      const R = 38 * K * f;
      for (let pass = 0, e = R * 1.7; pass < 3; pass++) {
        // (the road may bend: place the start, see which way the road runs there, and place it again)
        const S = at(road, x.sb + side * e);
        if (!S) break;
        const away = { x: S.dx * side, y: S.dy * side }, d0 = rot(away, (-RAMP_RULES.terminalAngle * Math.PI) / 180), lean = dot(away, right(dc)); // (turning off the road no more sharply than a junction allows)
        if (lean < 0.4) break;
        const want = (R * (1 - dot(d0, dc))) / lean;
        if (Math.abs(want - e) > 1 && pass < 2) { e = want; continue; }
        const ctr = { x: S.x + right(d0).x * R, y: S.y + right(d0).y * R }, r0 = norm({ x: S.x - ctr.x, y: S.y - ctr.y }), r1 = rot(dc, Math.PI / 2);
        let sweep = Math.atan2(cross(r1, r0), dot(r1, r0));
        if (sweep <= 0) sweep += 2 * Math.PI;
        const land = nearest(c.pts, { x: ctr.x + r1.x * R, y: ctr.y + r1.y * R });
        if (land.d > 8) break;
        const M = land.q, arc = (t: number, w: number): Knot => { const r = rot(r0, -sweep * t); return { p: { x: ctr.x + r.x * R, y: ctr.y + r.y * R }, d: right(r), lv: S.lv + (M.lv - S.lv) * w }; };
        if (tryRamp([{ p: pos(S), d: d0, lv: S.lv }, arc(1 / 3, 0.3), arc(2 / 3, 0.85), join(M)], [road, c], [false, true])) return e;
        break;
      }
    }
    return 0;
  };

  /**
   * A road running alongside the highway (nearly parallel to it where it was picked, and not crossing it there):
   * slip ramps. The carriageway on the road's side gets an exit and an entry straight to the road; the far
   * carriageway's pass over or under the highway, beyond the near ones so nothing crosses at grade. Every ramp meets
   * the road at a T junction no shallower than a junction allows (RAMP_RULES.terminalAngle). Returns false if the
   * road is not alongside the highway, true once it has been dealt with (built, or a reason given).
   */
  const alongside = (H0: Leg, R: Leg): boolean => {
    const road = R.paths[0];
    let rq = nearest(road.pts, R.at).q, hq = nearest(H0.paths[0].pts, pos(rq)).q;
    if (Math.abs(dot(dir(rq), dir(hq))) < ALONG) return false;
    // A road that crosses the highway at a shallow angle, picked near the crossing, is too close beside it there for
    // ramps: they are laid out further along it, on the side it was picked, where it has drawn away from the highway.
    const xs = H0.paths.flatMap((c) => crossings(c.pts, road.pts)).sort((a, b) => Math.abs(a.sb - rq.s) - Math.abs(b.sb - rq.s))[0];
    if (xs) {
      const way = rq.s >= xs.sb ? 1 : -1, last = way > 0 ? road.pts[road.pts.length - 1].s - ALONG_ROOM : road.pts[0].s + ALONG_ROOM;
      const offAt = (q: Sample) => Math.min(...H0.paths.map((c) => nearest(c.pts, pos(q)).d));
      for (const q of way > 0 ? road.pts : [...road.pts].reverse()) {
        if ((q.s - rq.s) * way < 0) continue;
        if ((q.s - last) * way > 0) break;
        rq = q;
        if (offAt(q) >= ALONG_AIM) break;
      }
      hq = nearest(H0.paths[0].pts, pos(rq)).q;
    }
    // The ramps are laid out round where the road was picked: measure the highway from beside that, not from its own pick.
    const H = legAt(net, pos(hq)) ?? H0;
    // Which side the road is on, and how far it is from each carriageway there.
    const span = H.paths.map((c) => { const q = nearest(c.pts, pos(rq)).q; return { c, q, off: dist(pos(q), pos(rq)) }; });
    let n = right(dir(hq));
    if (dot(n, { x: rq.x - hq.x, y: rq.y - hq.y }) < 0) n = rot(n, Math.PI);
    const near = span.reduce((a, b) => (a.off < b.off ? a : b)), farOne = span.find((x) => x !== near);
    if (near.off > ALONG_FAR) return false;
    // (the road's own width, the carriageway's, and room for a ramp between them)
    const room = near.off - roadWidth(ROAD_TYPES[road.type], road.lanes) / 2 - roadWidth(ROAD_TYPES.highway, near.c.lanes) / 2;
    if (room < ALONG_CLEAR) { skipped.push(`the road runs too close beside the highway for ramps between them: leave ${Math.round(ALONG_CLEAR + near.off - room)} m from the highway's middle line to the road's`); return true; }
    // The road's heading where it is met, turned to run the way the carriageway's traffic goes, and the way into it.
    const meetAt = (c: Path, s: number): { T: Sample; fwd: V2; into: V2 } | null => {
      const P = at(c, s);
      if (!P) return null;
      const { q: T, d } = nearest(road.pts, pos(P));
      if (d > ALONG_FAR + 60 || T.s - road.pts[0].s < 20 || road.pts[road.pts.length - 1].s - T.s < 20) return null;
      const fwd = dot(dir(T), dir(P)) >= 0 ? dir(T) : rot(dir(T), Math.PI);
      let into = right(fwd);
      if (dot(into, { x: T.x - P.x, y: T.y - P.y }) < 0) into = rot(into, Math.PI);
      return { T, fwd, into };
    };
    // Arriving at the road (or leaving it) square on, or at an angle that leans with the traffic, never shallower than a junction allows.
    const ANGLES = [90, 70, RAMP_RULES.terminalAngle + 5].map((a) => (a * Math.PI) / 180);
    const heading = (m: { fwd: V2; into: V2 }, a: number, toRoad: boolean): V2 => norm({ x: m.fwd.x * Math.cos(a) + m.into.x * Math.sin(a) * (toRoad ? 1 : -1), y: m.fwd.y * Math.cos(a) + m.into.y * Math.sin(a) * (toRoad ? 1 : -1) });
    const before = ramps.length, c = near.c, s0 = near.q.s, G = 30 * K;
    // ---- the near carriageway: off just before its own junction, on just after the next
    const offShapes = function* (): Generator<Knot[] | null> {
      for (const f of SIZES) for (const a of ANGLES) {
        const m = meetAt(c, s0 - G), ex = m && exitKnots(c, s0 - G - 260 * K * f);
        yield m && ex ? [ex[0], ...fillet(ex[1], { p: pos(m.T), d: heading(m, a, true), lv: m.T.lv })] : null;
      }
    };
    const onShapes = function* (): Generator<Knot[] | null> {
      for (const f of SIZES) for (const a of ANGLES) {
        const m = meetAt(c, s0 + G), en = m && entryKnots(c, s0 + G + 260 * K * f);
        yield m && en ? [...fillet({ p: pos(m.T), d: heading(m, a, false), lv: m.T.lv }, en[0]), en[1]] : null;
      }
    };
    const off = first(offShapes(), [c, road], [true, false]), on = first(onShapes(), [c, road], [false, true]);
    if (!off || !on) skipped.push(`${!off && !on ? 'the ramps' : off ? 'the entry ramp' : 'the exit ramp'} between the near side of the highway and the road did not fit`);
    // ---- the far carriageway: across the highway at a level of its own, outside the stretch the near ramps take
    if (farOne) {
      const u = farOne.c, hwLv = near.q.lv;
      // How far along the near carriageway the near ramps reach (where they leave and join it).
      const ends = [off, on].flatMap((b) => (b ? [b.ramp.pieces[0].c.p0, b.ramp.pieces[b.ramp.pieces.length - 1].c.p3] : [])).map((p) => nearest(c.pts, p).q.s);
      const lo = Math.min(s0 - G, ...ends), hi = Math.max(s0 + G, ...ends);
      /**
       * Where along the near carriageway a far ramp may cross to the road: outside the stretch the near ramps take,
       * first on the side its traffic comes from (the exit) or goes to (the entry), then on the other.
       */
      const crossAt = (exit: boolean): number[] => {
        const after = [0, 120, 240, 400].map((k) => hi + 60 + k), before = [0, 120, 240, 400].map((k) => lo - 60 - k);
        return exit ? [...after, ...before] : [...before, ...after];
      };
      const toFar = (s: number) => { const P = at(c, s); return P ? nearest(u.pts, pos(P)).q.s : null; };
      // A crossing level well clear of the highway's, nearest first; and a run to climb or drop to it.
      const levels = [0, 1, 2, 3].filter((F) => Math.abs(F - hwLv) >= SEP + 0.2).sort((a, b) => Math.abs(a - hwLv) - Math.abs(b - hwLv) || a - b);
      /** Between the near carriageway and the road, on the way to (or from) the road, at the crossing level. */
      const between = (m: { T: Sample; into: V2 }, F: number, toRoad: boolean): Knot[] => {
        if (Math.abs(F - m.T.lv) < 0.05) return [];
        const back = Math.min(Math.abs(F - m.T.lv) * RUN, near.off - roadWidth(ROAD_TYPES.highway, c.lanes) / 2 - 8);
        return [{ p: { x: m.T.x - m.into.x * back, y: m.T.y - m.into.y * back }, d: toRoad ? m.into : rot(m.into, Math.PI), lv: F }];
      };
      const farOff = function* (): Generator<Knot[] | null> {
        for (const F of levels) for (const sx of crossAt(true)) for (const f of SIZES) {
          const m = meetAt(c, sx), su = toFar(sx), R = 40 * K * f;
          if (!m || su === null) { yield null; continue; }
          const up = Math.max(60, Math.abs(F - hwLv) * RUN), w = at(u, su - R), ex = exitKnots(u, su - R - up - FLAT);
          if (!w || !ex) { yield null; continue; }
          const tail = between(m, F, true), t: Knot = { p: pos(m.T), d: m.into, lv: m.T.lv };
          yield [...ex, ...fillet(beside(w, F), tail[0] ?? t), ...(tail.length ? [t] : [])];
        }
      };
      const farOn = function* (): Generator<Knot[] | null> {
        for (const F of levels) for (const sx of crossAt(false)) for (const f of SIZES) {
          const m = meetAt(c, sx), su = toFar(sx), R = 40 * K * f;
          if (!m || su === null) { yield null; continue; }
          const down = Math.max(60, Math.abs(F - hwLv) * RUN), w = at(u, su + R), en = entryKnots(u, su + R + down + FLAT);
          if (!w || !en) { yield null; continue; }
          const head = between(m, F, false), t: Knot = { p: pos(m.T), d: rot(m.into, Math.PI), lv: m.T.lv };
          yield [...(head.length ? [t] : []), ...fillet(head[0] ?? t, beside(w, F)), ...en];
        }
      };
      const fOff = first(farOff(), [u, road], [true, false]), fOn = first(farOn(), [u, road], [false, true]);
      if (!fOff || !fOn) skipped.push(`${!fOff && !fOn ? 'the ramps' : fOff ? 'the entry ramp' : 'the exit ramp'} from the far side of the highway could not pass over or under it to the road (give it more room, or a longer stretch of road beside it)`);
    }
    if (ramps.length > before) joined.add(R);
    return true;
  };

  /**
   * A diamond at any angle: each carriageway gets a junction on the road, on its right, with a ramp off and a ramp on.
   * With loops asked for it becomes a partial cloverleaf: a loop on-ramp in each of those corners as well (with one
   * asked for, in the first corner it fits).
   */
  /** Does the road end heading for the highway, or the highway end heading for the road (not merely beside it)? */
  const endsAt = (H: Leg, road: Path): boolean => {
    const ends = (p: Path) => [p.dead0 && { q: p.pts[0], sign: -1 }, p.dead1 && { q: p.pts[p.pts.length - 1], sign: 1 }].filter((e): e is { q: Sample; sign: number } => !!e);
    const heads = (p: Path, other: Path, reach: number) => ends(p).some(({ q, sign }) => {
      const n = nearest(other.pts, pos(q));
      if (n.d > reach || n.d < 1) return false;
      return dot({ x: q.dx * sign, y: q.dy * sign }, norm({ x: n.q.x - q.x, y: n.q.y - q.y })) >= POINTS;
    });
    return H.paths.some((c) => heads(road, c, 450) || heads(c, road, 350));
  };
  const diamond = (H: Leg, R: Leg) => {
    const before = ramps.length;
    const hint = { x: (H.at.x + R.at.x) / 2, y: (H.at.y + R.at.y) / 2 };
    let road = R.paths[0];
    // (a road crossing at too shallow an angle for a diamond, or not crossing at all, may be running alongside)
    const shallow = H.paths.some((c) => { const x = closestTo(crossings(c.pts, road.pts), hint); return !!x && Math.abs(cross(dir(at(c, x.sa)!), dir(at(road, x.sb)!))) < 0.45; });
    if (!H.paths.some((c) => crossings(c.pts, road.pts).length) || shallow) {
      // (a road beside the highway first: a highway that stops short runs alongside it to its end, and is no terminus;
      // but one that ends heading for the other, even at a shallow angle, is carried across it, or is the end of the line)
      if (!(!shallow && endsAt(H, road)) && alongside(H, R)) return;
      if (!shallow && terminus(H, road)) { if (ramps.length > before) joined.add(R); return; }
      if (shallow) { skipped.push('the road crosses the highway at too shallow an angle'); return; }
      const across = carryAcross(H, road);
      if (typeof across === 'string') { if (across !== FAR) skipped.push(across); return; }
      road = across;
    }
    let looped = false; // (one loop asked for, and it is built)
    for (const c of H.paths) {
      const x = closestTo(crossings(c.pts, road.pts), hint);
      if (!x) { skipped.push('the road crosses only one side of the highway'); continue; }
      const qc = at(c, x.sa)!, qr = at(road, x.sb)!;
      if (Math.abs(qc.lv - qr.lv) < SEP) { skipped.push('the highway has to pass over or under the road'); return; }
      const sin = Math.abs(cross(dir(qc), dir(qr)));
      if (sin < 0.45) { skipped.push('the road crosses the highway at too shallow an angle'); return; }
      // Along the road towards the carriageway's right, far enough to be clear of it; no further than the road goes.
      const side = Math.sign(dot(dir(qr), right(dir(qc)))), a = road.pts[0].s, b = road.pts[road.pts.length - 1].s;
      // (a loop takes the corner nearest the highway: the junction then sits beyond it)
      const taken = loops && !(mode === 'one' && looped) ? loopOn(c, road, x, side) : 0;
      if (taken) looped = true;
      const want = x.sb + side * Math.max(TERMINAL / sin, taken ? taken + 45 : 0), sT = Math.max(a, Math.min(b, want));
      if (Math.abs(sT - x.sb) * sin < 45) { skipped.push('the road ends too close to the highway for a ramp'); continue; }
      const T = at(road, sT)!;
      let h = right(dir(T));
      if (dot(h, dir(qc)) < 0) h = rot(h, Math.PI);
      const t: Knot = { p: pos(T), d: h, lv: T.lv };
      const off = first(SIZES.map((f) => { const ex = exitKnots(c, x.sa - 260 * K * f); return ex ? [...ex, t] : null; }), [c, R.paths[0]], [true, false]);
      const on = first(SIZES.map((f) => { const en = entryKnots(c, x.sa + 260 * K * f); return en ? [t, ...en] : null; }), [c, R.paths[0]], [false, true]);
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
  return { plan: { site, ramps, cost, stubs }, skipped: [...new Set(skipped)], failed, legs: legs.map((l) => l.at) };
}
