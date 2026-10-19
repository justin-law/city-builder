import { RAMP_RULES } from '../net/rampRules';
import { add, bez, closest, curveIntersections, dist, dot, mul, norm, sub, tangent, type Cubic, type V2 } from '../net/geometry';
import type { RoadNetwork, RSeg } from '../net/network';
import { ROAD_TYPES, type RoadTypeId } from '../net/roadTypes';

/**
 * Interchange templates. Each template is a set of ramps described in a local
 * frame around the crossing: x runs along carriageway A's direction of travel,
 * y to its left (towards carriageway B). A drives on y = -g, B on y = +g. The
 * crossing road runs along y (or, for a stack, the second highway: C travels +y
 * on x = +g, D travels -y on x = -g).
 *
 * Ramps are written for one side and repeated by rotation, so they always keep
 * right-hand traffic. "Flip" mirrors the layout (and reverses every ramp),
 * which turns exit loops into entry loops.
 */
export type InterchangeKind = 'diamond' | 'parclo' | 'cloverleaf' | 'trumpet' | 'stack';

export const INTERCHANGES: Record<InterchangeKind, { name: string; blurb: string }> = {
  diamond: { name: 'Diamond', blurb: 'Four ramps meeting the road at two junctions. Cheap and compact; the junctions back up.' },
  parclo: { name: 'Parclo', blurb: 'Partial cloverleaf: loops replace the left turns onto the highway. X flips the loops to the exits.' },
  cloverleaf: { name: 'Cloverleaf', blurb: 'No junctions at all: four loops and four ramps. Cars weave between loops.' },
  trumpet: { name: 'Trumpet', blurb: 'For a road that ends at the highway: one loop, one flyover and a bridge.' },
  stack: { name: 'Stack', blurb: 'Highway meets highway: free-flowing flyovers on four levels. Ruinously expensive.' },
};

type Group = 'A' | 'B' | 'C' | 'D' | 'R';
/** A ramp point in the local frame, with travel direction and (for ends) the road it joins. */
interface Pt { x: number; y: number; dx: number; dy: number; on?: Group; level?: number }
interface RampSpec { pts: Pt[]; type: RoadTypeId; lanes: number }

/** Where the template sits in the world. */
export interface Site {
  kind: 'road' | 'highway' | 'end';
  X: V2;
  ax: V2;
  ay: V2;
  /** Half the spacing between the highway's carriageways. */
  g: number;
  hwLevel: number;
  /** Crossing road (or second highway) height. */
  crossLevel: number;
  /** Road direction (unit, pointing towards +y), for road anchors. */
  br: V2;
  /** Trumpet: distance from the highway centre to the road's end. */
  ye?: number;
  roadType?: RoadTypeId;
}

export interface PlannedRamp { pieces: { c: Cubic; l0: number; l1: number; free0: boolean; free1: boolean }[]; type: RoadTypeId; lanes: number }
export interface Plan {
  site: Site; ramps: PlannedRamp[]; cost: number;
  /** Open ends of highways whose traffic now all leaves by ramps before them: the leftover stretch is taken up. */
  stubs?: V2[];
}

const P = (x: number, y: number, dx: number, dy: number, on?: Group, level?: number): Pt => ({ x, y, dx, dy, on, level });
const ROAD_TYPES_AT_GRADE = new Set<RoadTypeId>(['street', 'avenue', 'stroad']);

// ------------------------------------------------------------------ templates

/** Template size factor ([ and ] in the tool): bigger means gentler, faster ramps and more land. */
let K = 1;
const LOOP_BASE = RAMP_RULES.loop; // loop radius
const OUTER_BASE = 240; // reach of outer ramps along each road (≥ 5.83 × LOOP so they clear the loops)
const DIAMOND_BASE = 260;
const sz = () => ({ LOOP: LOOP_BASE * K, OUTER: OUTER_BASE * K, DIAMOND: DIAMOND_BASE * K });

function diamond(g: number): RampSpec[] {
  const { LOOP, OUTER, DIAMOND } = sz(); void LOOP; void OUTER; void DIAMOND;
  const S = g + 75;
  return sides([
    { pts: [P(-DIAMOND, -g, 1, 0, 'A'), P(0, -S, 1, 0, 'R')], type: 'ramp', lanes: 1 },
    { pts: [P(0, -S, 1, 0, 'R'), P(DIAMOND, -g, 1, 0, 'A')], type: 'ramp', lanes: 1 },
  ]);
}

function loopIn(g: number): RampSpec {
  const { LOOP, OUTER, DIAMOND } = sz(); void LOOP; void OUTER; void DIAMOND;
  // Road (heading -y) → A, looping 270° to the right in the quadrant before the bridge.
  const R = LOOP;
  return { pts: [P(0, -g - R, 0, -1, 'R'), P(-R, -g - 2 * R, -1, 0), P(-2 * R, -g - R, 0, 1), P(-R, -g, 1, 0, 'A')], type: 'ramp', lanes: 1 };
}

function parclo(g: number): RampSpec[] {
  const { LOOP, OUTER, DIAMOND } = sz(); void LOOP; void OUTER; void DIAMOND;
  const S = g + 2 * LOOP + 30;
  return sides([
    { pts: [P(-OUTER, -g, 1, 0, 'A'), P(0, -S, 1, 0, 'R')], type: 'ramp', lanes: 1 },
    loopIn(g),
    { pts: [P(0, -S, 1, 0, 'R'), P(OUTER, -g, 1, 0, 'A')], type: 'ramp', lanes: 1 },
  ]);
}

function cloverleaf(g: number): RampSpec[] {
  const { LOOP, OUTER, DIAMOND } = sz(); void LOOP; void OUTER; void DIAMOND;
  const L = OUTER;
  return sides([
    { pts: [P(-L, -g, 1, 0, 'A'), P(0, -g - L, 0, -1, 'R')], type: 'ramp', lanes: 1 }, // A → road, right turn
    loopIn(g), // road → A, left turn
    flipSpec(loopIn(g)), // A → road, left turn
    { pts: [P(0, -g - L, 0, 1, 'R'), P(L, -g, 1, 0, 'A')], type: 'ramp', lanes: 1 }, // road → A, right turn
  ]);
}

function trumpet(g: number, ye: number, roadType: RoadTypeId, hwLevel: number, roadLevel: number): RampSpec[] {
  const { LOOP, OUTER } = sz();
  const R = LOOP, L = OUTER;
  const bridge = hwLevel >= 1 ? 0 : 1; // pass under an elevated highway, over a ground-level one
  const N = P(0, g + R, 0, 1, undefined, bridge);
  return ([
    // Near side: right turns to and from A at the road's end.
    { pts: [P(0, -ye, 0, 1, 'R'), P(L, -g, 1, 0, 'A')], type: 'ramp', lanes: 1 },
    { pts: [P(-L, -g, 1, 0, 'A'), P(0, -ye, 0, -1, 'R')], type: 'ramp', lanes: 1 },
    // The road continues over (or under) the highway as a two-way connector.
    { pts: [P(0, -ye, 0, 1, 'R'), P(0, -g - 25, 0, 1, undefined, bridge), P(0, g + 10, 0, 1, undefined, bridge), N], type: roadType, lanes: 1 },
    // Far side: loop from B, semi-direct flyover onto B.
    { pts: [P(-R, g, -1, 0, 'B'), P(-2 * R, g + R, 0, 1), P(-R, g + 2 * R, 1, 0), { ...N, dy: -1 }], type: 'ramp', lanes: 1 },
    { pts: [N, P(-R, g + 2 * R + 28, -1, 0), P(-L, g, -1, 0, 'B')], type: 'ramp', lanes: 1 },
  ] as RampSpec[]).map((r) => ({ ...r, pts: r.pts.map((p) => (p.on === 'R' ? { ...p, level: roadLevel } : p)) }));
}

function stack(g: number, lo: number, hi: number): RampSpec[] {
  const out: RampSpec[] = [];
  const Lr = 200 * K, Ll = 300 * K, M = 150 * K;
  // A's right turn onto D, and left turn onto C (flyover); then rotate for B, C and D.
  const right: RampSpec = { pts: [P(-Lr, -g, 1, 0, 'A'), P(-g, -Lr, 0, -1, 'D')], type: 'ramp', lanes: 1 };
  const left = (fly: number): RampSpec => ({
    pts: [P(-Ll, -g, 1, 0, 'A'), P(-M, -g - 16, 1, 0, undefined, fly), P(g + 16, M, 0, 1, undefined, fly), P(g, Ll, 0, 1, 'C')], type: 'ramp', lanes: 1,
  });
  for (let k = 0; k < 4; k++) {
    // A/B lefts fly on one level, C/D lefts on the level above, so the pairs never meet.
    const fly = k % 2 === 0 ? hi + 1 : hi + 2;
    out.push(rotate(right, k), rotate(left(fly), k));
  }
  void lo;
  return out;
}

// ------------------------------------------------------------------ frame transforms

const SWAP180: Record<Group, Group> = { A: 'B', B: 'A', C: 'D', D: 'C', R: 'R' };
const ROT90: Record<Group, Group> = { A: 'C', C: 'B', B: 'D', D: 'A', R: 'R' };

function rotate(r: RampSpec, quarterTurns: number): RampSpec {
  let pts = r.pts;
  for (let k = 0; k < quarterTurns; k++) pts = pts.map((p) => ({ ...p, x: -p.y, y: p.x, dx: -p.dy, dy: p.dx, on: p.on && ROT90[p.on] }));
  return { ...r, pts };
}

/** The same ramps on the other side of the highway (rotated half a turn). */
function sides(rs: RampSpec[]): RampSpec[] {
  return [...rs, ...rs.map((r) => ({ ...r, pts: r.pts.map((p) => ({ ...p, x: -p.x, y: -p.y, dx: -p.dx, dy: -p.dy, on: p.on && SWAP180[p.on] })) }))];
}

/** Mirror across the road and reverse: keeps right-hand traffic, swaps entry loops for exit loops. */
function flipSpec(r: RampSpec): RampSpec {
  return { ...r, pts: [...r.pts].reverse().map((p) => ({ ...p, x: -p.x, dx: p.dx, dy: -p.dy })) };
}

// ------------------------------------------------------------------ site detection

const isHighway = (s: RSeg) => s.type === 'highway';
const isRoad = (s: RSeg) => ROAD_TYPES_AT_GRADE.has(s.type);

/** Find a highway crossing (or a road ending at a highway) near point p. */
export function findSite(net: RoadNetwork, p: V2, kind: InterchangeKind): Site | string {
  const near: RSeg[] = [];
  for (const s of net.segs.values()) {
    if (!isHighway(s)) continue;
    if (closest(net.cubic(s), p).d < 160) near.push(s);
  }
  if (!near.length) return 'Click where a highway crosses a road';
  const nearest = near.reduce((a, b) => (closest(net.cubic(a), p).d < closest(net.cubic(b), p).d ? a : b));
  const d0 = tangent(net.cubic(nearest), closest(net.cubic(nearest), p).t);
  const dirAt = (s: RSeg, q: V2) => tangent(net.cubic(s), closest(net.cubic(s), q).t);
  const parallel = near.filter((s) => Math.abs(dot(dirAt(s, p), d0)) > 0.9);

  if (kind === 'trumpet') return trumpetSite(net, p, parallel, d0);

  // Crossing: the second highway for a stack, an at-grade road otherwise.
  const crossers: RSeg[] = [];
  for (const s of net.segs.values()) {
    if (kind === 'stack' ? !isHighway(s) || Math.abs(dot(dirAt(s, p), d0)) > 0.5 : !isRoad(s)) continue;
    if (closest(net.cubic(s), p).d < 200) crossers.push(s);
  }
  // Every crossing point between a carriageway and a crosser.
  const hits: { pt: V2; cw: RSeg; cr: RSeg; tCw: number; tCr: number }[] = [];
  for (const cw of parallel) for (const cr of crossers) {
    for (const [ta, tb] of curveIntersections(net.cubic(cw), net.cubic(cr))) hits.push({ pt: bez(net.cubic(cw), ta), cw, cr, tCw: ta, tCr: tb });
  }
  if (!hits.length) return kind === 'stack' ? 'A stack needs two highways crossing here' : 'Click where a highway crosses a street, avenue or stroad';
  hits.sort((a, b) => dist(a.pt, p) - dist(b.pt, p));
  const h0 = hits[0];
  // Carriageway A runs along d0's direction; the partner crossing is on the other carriageway.
  const dirH0 = tangent(net.cubic(h0.cw), h0.tCw);
  const other = hits.find((h) => dot(tangent(net.cubic(h.cw), h.tCw), dirH0) < -0.9 && dist(h.pt, h0.pt) < 80);
  if (!other) return 'Could not find both carriageways of the highway here';
  const [hA, hB] = dot(dirH0, d0) > 0 ? [h0, other] : [other, h0];
  const ax = tangent(net.cubic(hA.cw), hA.tCw);
  const ay = { x: -ax.y, y: ax.x };
  const X = mul(add(hA.pt, hB.pt), 0.5);
  const g = dist(hA.pt, hB.pt) / 2;
  let br = tangent(net.cubic(h0.cr), h0.tCr);
  if (dot(br, ay) < 0) br = mul(br, -1);
  if (Math.abs(dot(br, ax)) > 0.71) return 'The road crosses the highway at too sharp an angle (more than 45° off square)';
  const hwLevel = net.levelAt(hA.cw, hA.tCw), crossLevel = net.levelAt(h0.cr, h0.tCr);
  if (Math.abs(hwLevel - crossLevel) < 0.5) return kind === 'stack' ? 'One highway must pass over the other (draw it at a different height)' : 'The highway must pass over or under the road (draw them at different heights)';
  return { kind: kind === 'stack' ? 'highway' : 'road', X, ax, ay, g, hwLevel, crossLevel, br };
}

function trumpetSite(net: RoadNetwork, p: V2, parallel: RSeg[], d0: V2): Site | string {
  // A road whose dead end is close to the highway.
  let best: { node: V2; seg: RSeg; level: number; d: number } | null = null;
  for (const s of net.segs.values()) {
    if (!isRoad(s)) continue;
    for (const end of [s.a, s.b]) {
      if (net.segsAt(end).length !== 1) continue;
      const n = net.nodes.get(end)!;
      const d = dist(n, p);
      if (d < 260 && (!best || d < best.d)) best = { node: n, seg: s, level: n.level, d };
    }
  }
  if (!best) return 'A trumpet needs a road that ends near the highway';
  // Nearest carriageway to the road end is A; the road must approach from A's right.
  let cwNear: RSeg | null = null, dn = Infinity;
  for (const s of parallel) { const d = closest(net.cubic(s), best.node).d; if (d < dn) { dn = d; cwNear = s; } }
  if (!cwNear) return 'No highway near this road end';
  const hit = closest(net.cubic(cwNear), best.node);
  const ax = tangent(net.cubic(cwNear), hit.t);
  const ay = { x: -ax.y, y: ax.x };
  const farSide = parallel.filter((s) => dot(tangent(net.cubic(s), closest(net.cubic(s), hit.pt).t), ax) < -0.9);
  if (!farSide.length) return 'Could not find both carriageways of the highway here';
  const far = farSide.reduce((a, b) => (closest(net.cubic(a), hit.pt).d < closest(net.cubic(b), hit.pt).d ? a : b));
  const farPt = closest(net.cubic(far), hit.pt).pt;
  const X = mul(add(hit.pt, farPt), 0.5);
  const g = dist(hit.pt, farPt) / 2;
  const ye = -dot(sub(best.node, X), ay);
  if (ye < g + 50) return 'The road ends too close to the highway: leave at least 50 m';
  if (ye > g + 220) return 'The road ends too far from the highway';
  if (Math.abs(dot(sub(best.node, X), ax)) > 40) return 'The road should end straight in front of the highway';
  void d0;
  return { kind: 'end', X, ax, ay, g, hwLevel: net.levelAt(cwNear, hit.t), crossLevel: best.level, br: ay, ye, roadType: best.seg.type };
}

// ------------------------------------------------------------------ planning

/** Plan an interchange at p: ramp curves with heights, or an error message. */
export function planInterchange(net: RoadNetwork, kind: InterchangeKind, p: V2, flip: boolean, scale = 1): Plan | string {
  K = Math.max(0.6, Math.min(1.8, scale));
  const site = findSite(net, p, kind);
  if (typeof site === 'string') return site;
  let specs: RampSpec[];
  switch (kind) {
    case 'diamond': specs = diamond(site.g); break;
    case 'parclo': specs = parclo(site.g); break;
    case 'cloverleaf': specs = cloverleaf(site.g); break;
    case 'trumpet': specs = trumpet(site.g, site.ye!, site.roadType!, site.hwLevel, site.crossLevel); break;
    case 'stack': specs = stack(site.g, Math.min(site.hwLevel, site.crossLevel), Math.max(site.hwLevel, site.crossLevel)); break;
  }
  if (flip && kind !== 'stack') specs = specs.map(flipSpec);
  const ramps: PlannedRamp[] = [];
  let cost = 0;
  for (const spec of specs) {
    const r = placeRamp(net, site, spec);
    if (typeof r === 'string') return r;
    ramps.push(r);
    for (const pc of r.pieces) cost += cubicLen(pc.c) * ROAD_TYPES[r.type].cost * r.lanes * (r.type === 'ramp' ? 1 : 2) * (1 + Math.max(pc.l0, pc.l1) * 0.5);
  }
  return { site, ramps, cost };
}

/** The ramps of a template at a site, without the checks: for drawing a preview of something that doesn't fit. */
function looseRamps(net: RoadNetwork, kind: InterchangeKind, site: Site, flip: boolean): PlannedRamp[] {
  let specs: RampSpec[];
  switch (kind) {
    case 'diamond': specs = diamond(site.g); break;
    case 'parclo': specs = parclo(site.g); break;
    case 'cloverleaf': specs = cloverleaf(site.g); break;
    case 'trumpet': specs = trumpet(site.g, site.ye ?? site.g + 120, site.roadType ?? 'avenue', site.hwLevel, site.crossLevel); break;
    case 'stack': specs = stack(site.g, Math.min(site.hwLevel, site.crossLevel), Math.max(site.hwLevel, site.crossLevel) || 1); break;
  }
  if (flip && kind !== 'stack') specs = specs.map(flipSpec);
  return specs.map((sp) => placeRamp(net, site, sp, true)).filter((r): r is PlannedRamp => typeof r !== 'string');
}

/** Where to draw a ghost when there's no valid site: on the nearest highway, square to it. */
function fallbackSite(net: RoadNetwork, p: V2): Site {
  let best: { s: RSeg; d: number; t: number; pt: V2 } | null = null;
  for (const s of net.segs.values()) {
    if (!isHighway(s)) continue;
    const h = closest(net.cubic(s), p);
    if (h.d < 300 && (!best || h.d < best.d)) best = { s, d: h.d, t: h.t, pt: h.pt };
  }
  const ax = best ? tangent(net.cubic(best.s), best.t) : { x: 1, y: 0 };
  const lvl = best ? net.levelAt(best.s, best.t) : 1;
  return { kind: 'road', X: best ? best.pt : p, ax, ay: { x: -ax.y, y: ax.x }, g: 11, hwLevel: lvl, crossLevel: lvl >= 0.5 ? 0 : 1, br: { x: -ax.y, y: ax.x } };
}

/** The same plan with its ramps (not the roads it carries on) this many lanes wide, and priced to match. */
export function withRampLanes(plan: Plan, lanes: number): Plan {
  if (lanes === 1) return plan;
  let cost = plan.cost;
  const ramps = plan.ramps.map((r) => {
    if (r.type !== 'ramp' || r.lanes === lanes) return r;
    for (const pc of r.pieces) cost += cubicLen(pc.c) * ROAD_TYPES.ramp.cost * (lanes - r.lanes) * (1 + Math.max(pc.l0, pc.l1) * 0.5);
    return { ...r, lanes };
  });
  return { ...plan, ramps, cost };
}

export type Fit = { plan: Plan; flip: boolean; scale: number; adjusted: boolean } | { error: string; ghost: PlannedRamp[] };

/**
 * Plan an interchange at p, trying other sizes and the flipped layout if the
 * one asked for doesn't fit. On failure, returns the reason and a loose ghost
 * of the layout so the player can see what it needs.
 */
export function fitInterchange(net: RoadNetwork, kind: InterchangeKind, p: V2, flip: boolean, scale = 1): Fit {
  const first = planInterchange(net, kind, p, flip, scale);
  if (typeof first !== 'string') return { plan: first, flip, scale, adjusted: false };
  const site = findSite(net, p, kind);
  if (typeof site !== 'string') {
    const flips = kind === 'stack' ? [flip] : [flip, !flip];
    for (const sc of [scale, scale * 0.85, scale * 1.15, scale * 0.7, scale * 1.3, scale * 1.5]) for (const f of flips) {
      if (sc === scale && f === flip) continue;
      const k = Math.max(0.6, Math.min(1.8, sc));
      const plan = planInterchange(net, kind, p, f, k);
      if (typeof plan !== 'string') return { plan, flip: f, scale: k, adjusted: true };
    }
  }
  K = Math.max(0.6, Math.min(1.8, scale));
  const ghost = looseRamps(net, kind, typeof site === 'string' ? fallbackSite(net, p) : site, flip);
  return { error: first, ghost };
}

function cubicLen(c: Cubic): number {
  let l = 0, prev = c.p0;
  for (let i = 1; i <= 16; i++) { const q = bez(c, i / 16); l += dist(prev, q); prev = q; }
  return l;
}

/** Angle at which ramps leave and join highway carriageways. */
const RAMP_ANGLE = (10 * Math.PI) / 180;

const world = (s: Site, x: number, y: number): V2 => add(s.X, add(mul(s.ax, x), mul(s.ay, y)));

/** Turn a local ramp into world curves, snapping its ends onto the real roads (loose: leave unsnappable ends where the template puts them). */
function placeRamp(net: RoadNetwork, site: Site, spec: RampSpec, loose = false): PlannedRamp | string {
  const pts = spec.pts.map((p) => {
    const dir = norm(add(mul(site.ax, p.dx), mul(site.ay, p.dy)));
    if (!p.on) return { pos: world(site, p.x, p.y), dir, level: p.level, free: true };
    const snap = snapAnchor(net, site, p);
    if (typeof snap === 'string') {
      if (!loose) return snap;
      const level = p.on === 'A' || p.on === 'B' ? site.hwLevel : site.crossLevel;
      return { pos: world(site, p.x, p.y), dir, level, free: true };
    }
    // Leave or join the road along its own direction of travel.
    const t = dot(snap.dir, dir) >= 0 ? snap.dir : mul(snap.dir, -1);
    if (p.on === 'A' || p.on === 'B') {
      // Peel off / merge in at a slight angle from the outside, so the ramp visibly meets the carriageway's edge
      // instead of running hidden under its deck for 100 m.
      const k = spec.pts.indexOf(p), nb = spec.pts[k === 0 ? 1 : k - 1];
      const side = Math.sign((t.x * (world(site, nb.x, nb.y).y - snap.pt.y)) - (t.y * (world(site, nb.x, nb.y).x - snap.pt.x))) || 1;
      const phi = (k === 0 ? side : -side) * RAMP_ANGLE;
      return { pos: snap.pt, dir: { x: t.x * Math.cos(phi) - t.y * Math.sin(phi), y: t.x * Math.sin(phi) + t.y * Math.cos(phi) }, level: snap.level, free: false };
    }
    return { pos: snap.pt, dir: p.on === 'R' && Math.abs(dot(t, dir)) < 0.7 ? dir : t, level: snap.level, free: false };
  });
  const bad = pts.find((q) => typeof q === 'string');
  if (bad) return bad as string;
  const ok = pts as { pos: V2; dir: V2; level: number | undefined; free: boolean }[];
  // Heights: ends from the roads they join, inner points as given or eased between the ends.
  const lens = [0];
  for (let i = 1; i < ok.length; i++) lens.push(lens[i - 1] + dist(ok[i - 1].pos, ok[i].pos));
  const total = lens[lens.length - 1] || 1;
  const l0 = ok[0].level!, l1 = ok[ok.length - 1].level!;
  const levels = ok.map((q, i) => q.level ?? l0 + (l1 - l0) * (lens[i] / total));
  const pieces: PlannedRamp['pieces'] = [];
  for (let i = 0; i < ok.length - 1; i++) {
    const a = ok[i], b = ok[i + 1];
    const k = dist(a.pos, b.pos) * 0.39;
    pieces.push({ c: { p0: a.pos, p1: add(a.pos, mul(a.dir, k)), p2: sub(b.pos, mul(b.dir, k)), p3: b.pos }, l0: levels[i], l1: levels[i + 1], free0: a.free, free1: b.free });
  }
  return { pieces, type: spec.type, lanes: spec.lanes };
}

/** Project an anchor onto the carriageway or road it belongs to. */
function snapAnchor(net: RoadNetwork, site: Site, p: Pt): { pt: V2; dir: V2; level: number } | string {
  let target: V2;
  let want: (s: RSeg, d: V2) => boolean;
  const level = p.on === 'R' && site.kind !== 'highway' ? site.crossLevel : p.on === 'C' || p.on === 'D' ? site.crossLevel : site.hwLevel;
  switch (p.on) {
    case 'A': target = world(site, p.x, p.y); want = (s, d) => isHighway(s) && dot(d, site.ax) > 0.8; break;
    case 'B': target = world(site, p.x, p.y); want = (s, d) => isHighway(s) && dot(d, site.ax) < -0.8; break;
    case 'C': target = world(site, p.x, p.y); want = (s, d) => isHighway(s) && dot(d, site.ay) > 0.8; break;
    case 'D': target = world(site, p.x, p.y); want = (s, d) => isHighway(s) && dot(d, site.ay) < -0.8; break;
    default: {
      // Along the road's own direction, so skewed roads still line up.
      const along = p.y / Math.max(0.5, dot(site.br, site.ay));
      target = add(site.X, mul(site.br, along));
      want = (s) => isRoad(s);
    }
  }
  let best: { pt: V2; dir: V2; level: number; d: number } | null = null;
  for (const s of net.segs.values()) {
    const c = net.cubic(s);
    const h = closest(c, target);
    if (h.d > 30 || (best && h.d >= best.d)) continue;
    const d = tangent(c, h.t);
    if (!want(s, d)) continue;
    const lv = net.levelAt(s, h.t);
    // Roads must be at the crossing's height. A highway may sit lower a little way off (a ground-level highway
    // only humps up over the road it crosses), but not a whole level (that's a different, stacked highway).
    if (Math.abs(lv - level) > (p.on === 'R' ? 0.5 : 0.95)) continue;
    if (h.t < 0.001 || h.t > 0.999) {
      // At a segment end: fine if the road carries on through the node.
    }
    best = { pt: h.pt, dir: d, level: lv, d: h.d };
  }
  if (!best || best.d > 18) return p.on === 'R' ? 'Not enough straight road on both sides of the highway here' : 'Not enough straight highway on both sides of the crossing here';
  return best;
}

// ------------------------------------------------------------------ building

/** Build a planned interchange. Returns the new segment ids. */
export function buildInterchange(net: RoadNetwork, plan: Plan): number[] {
  const ids: number[] = [];
  for (const r of plan.ramps) {
    for (const pc of r.pieces) {
      ids.push(...net.addRoad(pc.c, r.type, pc.l0, r.lanes, { levelEnd: pc.l1, freeStart: pc.free0, freeEnd: pc.free1 }));
    }
  }
  // A highway that now ends in ramps: take up what is left of it past the last one (a road to nowhere, off the
  // end of a viaduct). Only ever back to the nearest ramp, and never more than a few hundred metres.
  for (const p of plan.stubs ?? []) {
    let node = net.nearestNode(p, 1), gone = 0;
    while (node) {
      const at = net.segsAt(node.id);
      if (at.length !== 1 || at[0].type !== 'highway') break;
      const s = at[0], far = net.nodes.get(s.a === node.id ? s.b : s.a)!;
      gone += dist(node, far);
      if (gone > 450 || !net.segsAt(far.id).some((o) => o.type === 'ramp' || (o.type === 'highway' && o.id !== s.id))) break;
      net.removeSeg(s.id);
      node = net.nodes.get(far.id) ?? null;
    }
  }
  return ids;
}
