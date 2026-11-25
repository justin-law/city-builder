import type { RoadNetwork, RSeg } from '../net/network';
import { dist, right, tangent, type V2 } from '../net/geometry';
import { blocked, curveSamples, DEEP, FLEXIBLE, KINDS, lotAt, lotCorners, lotOf, planBuilding, type Block, type Building, type BuildingKind } from './buildings';
import { depthFor } from './infill';
import type { SizeId } from './sizes';
import { houseLots } from './regions';

/**
 * Lot packing for the kinds that build wall to wall (a city street: terraces, walk-ups, shopfronts, shop rows,
 * apartment blocks). Detached houses keep their side yards and don't come here.
 *
 * Along one side of a road, the frontage still free is a few runs, each bounded by a neighbour's lot, a cross
 * street (and its sidewalk), or the road's end. A new lot goes against one end of the run it lands in: as wide as
 * the run where that is within what the kind comes in, or an even share of it (so the run is used up exactly,
 * lot by lot), as deep as the block allows to meet the lots from the street behind. At a cross street it is a
 * corner lot: it runs right up to that street, and its building turns the corner in a wing along the side street,
 * so the side street's own lots, which start behind it, carry the wall on.
 *
 * Only new lots are placed this way: buildings already standing are never moved.
 */
export const PARTY_WALL = new Set<BuildingKind>(['rowhouse', 'walkup', 'storefront', 'shops', 'apartments']);
/** Does this kind build wall to wall here: the party-wall kinds, and houses where a region's houses fill their plots (regions.ts HOUSE_LOTS). */
export const packs = (kind: BuildingKind): boolean => PARTY_WALL.has(kind) || (kind === 'house' && !!houseLots());

/** The widths and depths a party-wall kind comes in (its flexible range, its deep-lot limits, or its standard lot). */
export function rangeOf(kind: BuildingKind): { minW: number; maxW: number; minD: number; maxD: number } {
  if (kind === 'house') { const lots = houseLots(); if (lots) return lots; }
  const std = KINDS[kind], flex = FLEXIBLE[kind], deep = DEEP[kind];
  return {
    minW: flex?.minW ?? std.w, maxW: Math.max(flex?.maxW ?? std.w, deep?.maxW ?? std.w),
    minD: flex?.minD ?? std.d, maxD: Math.max(flex?.maxD ?? std.d, deep?.maxD ?? std.d),
  };
}

/** Free frontage along one side of a road, in metres along the curve (s), and what stops it at either end. */
export interface Run { s0: number; s1: number; len: number; at0: 'road' | 'lot' | 'end'; at1: 'road' | 'lot' | 'end' }

/** How far into the lot the frontage is probed (just inside the lot line: a cross street's corner lot covers it). */
const PROBE = 1.5;
/** Spacing of the samples along the road, before the ends of each run are found to the centimetre. */
const STEP = 0.5;
/** Room left at a road's end that is not a junction (a dead end, or where the road carries on as its next piece). */
const END = 2;

/**
 * A road measured along its curve: at each sample, its t, the arc length to it, the point and the unit normal (to
 * the right of the way the road runs: side 1's way into its lots).
 */
interface Side { ts: Float64Array; ss: Float64Array; px: Float64Array; py: Float64Array; nx: Float64Array; ny: Float64Array; len: number }
function measure(net: RoadNetwork, seg: RSeg): Side {
  const c = net.cubic(seg), n = Math.max(8, Math.ceil(dist(c.p0, c.p3) / STEP));
  const m: Side = { ts: new Float64Array(n + 1), ss: new Float64Array(n + 1), px: new Float64Array(n + 1), py: new Float64Array(n + 1), nx: new Float64Array(n + 1), ny: new Float64Array(n + 1), len: 0 };
  let s = 0, prev = net.pointAt(seg, 0);
  for (let i = 0; i <= n; i++) {
    const t = i / n, p = net.pointAt(seg, t), r = right(tangent(c, t));
    s += dist(prev, p);
    prev = p;
    m.ts[i] = t; m.ss[i] = s; m.px[i] = p.x; m.py[i] = p.y; m.nx[i] = r.x; m.ny[i] = r.y;
  }
  m.len = s;
  return m;
}
/** The sample at or after arc length s (binary search), and how far s is between it and the one before. */
function at(m: Side, s: number): [number, number] {
  let lo = 0, hi = m.ss.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (m.ss[mid] < s) lo = mid; else hi = mid; }
  const a = m.ss[lo], b = m.ss[hi];
  return [hi, b > a ? Math.max(0, Math.min(1, (s - a) / (b - a))) : 0];
}
const tOf = (m: Side, s: number) => { const [i, f] = at(m, s); return m.ts[i - 1] + (m.ts[i] - m.ts[i - 1]) * f; };
const sOf = (m: Side, t: number) => {
  let lo = 0, hi = m.ts.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (m.ts[mid] < t) lo = mid; else hi = mid; }
  return m.ss[lo] + (m.ss[hi] - m.ss[lo]) * ((t - m.ts[lo]) / (m.ts[hi] - m.ts[lo]));
};
/** The point `off` metres out to this side of the road at arc length s (between samples, in a straight line). */
function offAt(m: Side, s: number, side: 1 | -1, off: number): V2 {
  const [i, f] = at(m, s), j = i - 1, k = off * side;
  return { x: m.px[j] + (m.px[i] - m.px[j]) * f + (m.nx[j] + (m.nx[i] - m.nx[j]) * f) * k, y: m.py[j] + (m.py[i] - m.py[j]) * f + (m.ny[j] + (m.ny[i] - m.ny[j]) * f) * k };
}

function insideQuad(p: V2, q: V2[]): boolean {
  let inside = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    if ((q[i].y > p.y) !== (q[j].y > p.y) && p.x < ((q[j].x - q[i].x) * (p.y - q[i].y)) / (q[j].y - q[i].y) + q[i].x) inside = !inside;
  }
  return inside;
}

/**
 * The runs of free frontage on this side of seg, given the lots near it. With a `cache`, worked out again only when
 * the roads or lots that reach this side's frontage have changed.
 */
export function frontRuns(net: RoadNetwork, seg: RSeg, side: 1 | -1, near: Building[], m = measure(net, seg), cache?: Map<string, { sig: string; runs: Run[] }>): Run[] {
  const off = net.halfWidth(seg) + 2 + PROBE;
  // (the probe line's box: only the roads and lots that reach it are asked about)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const probe = (s: number) => offAt(m, s, side, off);
  for (let i = 0; i < m.ts.length; i++) { const k = off * side, x = m.px[i] + m.nx[i] * k, y = m.py[i] + m.ny[i] * k; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  x0 -= 1; y0 -= 1; x1 += 1; y1 += 1;
  const near0 = [...net.segsIn(x0 - 30, y0 - 30, x1 + 30, y1 + 30)].filter((r) => r.id !== seg.id && !r.tunnel);
  const touching = near.filter((b) => {
    // (first the cheap question: within the lot's reach of the box at all)
    const cx = b.ox + b.vx * b.d / 2, cy = b.oy + b.vy * b.d / 2, r = (b.w + b.d) / 2;
    if (cx + r < x0 || cx - r > x1 || cy + r < y0 || cy - r > y1) return false;
    const l = lotCorners(b);
    return l.some((p) => p.x > x0) && l.some((p) => p.x < x1) && l.some((p) => p.y > y0) && l.some((p) => p.y < y1);
  });
  // (what this side's runs depend on: its own curve, the roads near it and the lots reaching its frontage)
  const c = net.cubic(seg), key = `${seg.id}:${side}`;
  const sig = cache && `${c.p0.x},${c.p0.y},${c.p1.x},${c.p1.y},${c.p2.x},${c.p2.y},${c.p3.x},${c.p3.y}|${near0.map((r) => r.id).join(',')}|${touching.map((b) => `${b.id}:${b.ox}:${b.oy}:${b.w}:${b.d}`).join(',')}`;
  const kept = cache?.get(key);
  if (kept && kept.sig === sig) return kept.runs;
  const roads = near0.map((r) => {
    const hw = net.halfWidth(r) + 2, pts = curveSamples(net.cubic(r)).filter((p) => p.x > x0 - hw && p.x < x1 + hw && p.y > y0 - hw && p.y < y1 + hw);
    return { pts, hw };
  }).filter((r) => r.pts.length);
  const lots = touching.map((b) => lotCorners(b));
  const at = (s: number): 'road' | 'lot' | null => {
    const q = probe(s);
    if (roads.some((r) => r.pts.some((x) => Math.abs(x.x - q.x) < r.hw && Math.abs(x.y - q.y) < r.hw && dist(x, q) < r.hw))) return 'road';
    return lots.some((l) => insideQuad(q, l)) ? 'lot' : null;
  };
  /** Where between a free s and a taken one the frontage stops, to the centimetre. */
  const edge = (free: number, taken: number) => { for (let k = 0; k < 6; k++) { const mid = (free + taken) / 2; if (at(mid)) taken = mid; else free = mid; } return free; };
  const runs: Run[] = [];
  let open: { s0: number; at0: Run['at0'] } | null = null, last = 0, lastWhat: 'road' | 'lot' | null = null;
  for (let s = END; s <= m.len - END + 1e-6; s += STEP) {
    const what = at(s);
    if (!what && !open) open = s === END ? { s0: END, at0: 'end' } : { s0: edge(s, last), at0: lastWhat! };
    else if (what && open) { const s1 = edge(last, s); if (s1 - open.s0 > 0.1) runs.push({ s0: open.s0, s1, len: s1 - open.s0, at0: open.at0, at1: what }); open = null; } // (not a sliver where a sample fell right on a lot's edge)
    last = s; lastWhat = what;
  }
  if (open) runs.push({ s0: open.s0, s1: m.len - END, len: m.len - END - open.s0, at0: open.at0, at1: 'end' });
  if (cache && sig) { if (cache.size > 20_000) cache.clear(); cache.set(key, { sig, runs }); }
  return runs;
}

/** Where packLot would build: the lot's middle along the road, its size, and which of its sides turn a corner. */
export interface PackSite { kind: BuildingKind; seg: RSeg; side: 1 | -1; t: number; w: number; d: number; corners: (1 | -1)[]; variant?: SizeId; /** Its depth still to be worked out (see packSite's `quick`). */ quick?: boolean }

/** Per road network: each road side's runs (see frontRuns' cache) and each road measured (by its curve). */
const caches = new WeakMap<RoadNetwork, { runs: Map<string, { sig: string; runs: Run[] }>; measures: Map<number, { at: string; m: Side }> }>();

/**
 * Where a new lot of this kind goes on the run of free frontage nearest t (on this side of seg), packed against
 * the end of the run nearer t; undefined where no run is wide enough for it (the side is full), null where one
 * is but the lot fits no depth (something else in the way: a road at a sharp angle, the water). Lot frames only,
 * no layout (cheap enough to ask at every candidate site): see buildPacked. `cache`: keep each road side's free
 * frontage, worked out again only when the roads or lots along it change (`near` must then hold every lot along the
 * whole side, as Growth.alongside does). With a
 * `variant` (a zone that builds only another size of the kind: see sizes.ts), that size's own lot, not stretched,
 * but still packed against its neighbour. `ok`: anything else a lot must pass (all of it on one player's land).
 * `quick`: only whether the shallowest lot fits, leaving how deep it goes (the dear question: see depthFor) to
 * buildPacked, for the one site chosen.
 */
export function packSite(net: RoadNetwork, kind: BuildingKind, seg: RSeg, t: number, side: 1 | -1, near: Building[], cache = false, variant?: SizeId, ok: (lot: Building) => boolean = () => true, quick = false): PackSite | null | undefined {
  let c = caches.get(net);
  if (!c) caches.set(net, c = { runs: new Map(), measures: new Map() });
  const cu = net.cubic(seg), at = `${cu.p0.x},${cu.p0.y},${cu.p1.x},${cu.p1.y},${cu.p2.x},${cu.p2.y},${cu.p3.x},${cu.p3.y}`;
  let mm = c.measures.get(seg.id);
  if (!mm || mm.at !== at) { if (c.measures.size > 20_000) c.measures.clear(); c.measures.set(seg.id, mm = { at, m: measure(net, seg) }); }
  const m = mm.m, all = frontRuns(net, seg, side, near, m, cache ? c.runs : undefined);
  const fixed = variant && variant !== 'medium' ? lotOf(kind, variant) : null;
  const r = fixed ? { minW: fixed.w, maxW: fixed.w, minD: fixed.d, maxD: fixed.d } : rangeOf(kind), std = KINDS[kind], s = sOf(m, t);
  const runs = all.filter((x) => x.len >= r.minW - 0.01);
  if (!runs.length) return undefined;
  const run = runs.reduce((a, b) => (gapTo(b, s) < gapTo(a, s) ? b : a));
  // How wide: the whole run if the kind comes that wide, or an even share of it (the next lot then takes the next share).
  let w = fixed ? fixed.w + 0.02 : run.len;
  if (w > r.maxW && !fixed) {
    let k = Math.max(2, Math.round(run.len / std.w));
    while (run.len / k > r.maxW) k++;
    while (k > 1 && run.len / k < r.minW) k--;
    w = run.len / k;
  }
  w = Math.floor(w * 100) / 100 - 0.02; // (a hair narrower than the run: neighbours meet, they don't overlap)
  if (w < r.minW - 0.05) return null;
  const fromStart = Math.abs(s - run.s0) <= Math.abs(run.s1 - s);
  const sc = fromStart ? run.s0 + 0.01 + w / 2 : run.s1 - 0.01 - w / 2, tc = tOf(m, sc);
  if (tc <= 0 || tc >= 1) return null;
  const d = quick && !fixed ? (fitsAt(net, kind, seg, tc, side, w, r.minD, near, ok) ? r.minD : undefined) : depthOf(net, kind, seg, side, tc, w, near, ok, fixed?.d);
  if (d === undefined) return null;
  // The ends of the lot at a cross street (a lot as wide as its run touches both of the run's ends). (u runs against t on side 1, with it on side -1.)
  const whole = w >= run.len - 0.1, corners: (1 | -1)[] = [];
  if (run.at0 === 'road' && (fromStart || whole)) corners.push(side === 1 ? 1 : -1);
  if (run.at1 === 'road' && (!fromStart || whole)) corners.push(side === 1 ? -1 : 1);
  return fixed ? { kind, seg, side, t: tc, w: fixed.w, d: fixed.d, corners, variant } : { kind, seg, side, t: tc, w, d, corners, quick: quick || undefined };
}

const fitsAt = (net: RoadNetwork, kind: BuildingKind, seg: RSeg, t: number, side: 1 | -1, w: number, d: number, near: Building[], ok: (lot: Building) => boolean) => {
  const lot = lotAt(net, kind, seg, t, side, w, d);
  return ok(lot) && !blocked(net, lot, near);
};

/** How deep a packed lot goes: to meet the lots from the street behind (the block's middle), within what the kind comes in; the deepest that fits. */
function depthOf(net: RoadNetwork, kind: BuildingKind, seg: RSeg, side: 1 | -1, t: number, w: number, near: Building[], ok: (lot: Building) => boolean, fixed?: number): number | undefined {
  if (fixed !== undefined) return fitsAt(net, kind, seg, t, side, w, fixed, near, ok) ? fixed : undefined;
  const r = rangeOf(kind), std = KINDS[kind];
  // (looking across the whole block for the road behind: past twice the deepest lot, a lot doesn't reach its middle anyway)
  const reach = depthFor(net, seg, side, t, w, 2 * r.maxD + 2 * net.halfWidth(seg) + 12);
  // (no road behind within reach: open country, or a block deep enough for the deepest lot, as deepLot has it)
  const want = Math.max(r.minD, Math.min(r.maxD, reach ?? (DEEP[kind] ? r.maxD : std.d)));
  const depths = [...new Set([want, Math.min(want, std.d), r.minD].map((d) => Math.round(d * 10) / 10))].sort((a, b) => b - a);
  return depths.find((d) => fitsAt(net, kind, seg, t, side, w, d, near, ok));
}

/** The building for a packed site, laid out (null if, laid out, it is in the way of something after all). */
export function buildPacked(net: RoadNetwork, p: PackSite, near: Building[], seed: number, ok: (lot: Building) => boolean = () => true): Building | null {
  const { kind, w } = p, std = KINDS[kind];
  const d = p.quick ? depthOf(net, kind, p.seg, p.side, p.t, w, near, ok) : p.d;
  if (d === undefined) return null;
  const b = p.variant ? planBuilding(net, kind, p.seg, p.t, p.side, seed, undefined, p.variant) : planBuilding(net, kind, p.seg, p.t, p.side, seed, { w, d });
  if (blocked(net, b, near)) return null;
  // (as deepLot: a bigger lot of a deep kind is a bigger building, if not in proportion)
  if (DEEP[kind] && !FLEXIBLE[kind] && !p.variant) {
    const area = (w * d) / (std.w * std.d);
    if (area > 1.04) { b.jobs = Math.round(b.jobs * Math.sqrt(area)); b.households = Math.round(b.households * area ** 0.3); }
  }
  // A corner lot turns the corner: a wing along the side street. (Not a house: the side street's houses start behind it.)
  if (kind !== 'house') for (const su of p.corners) cornerWing(b, su);
  return b;
}

/** packSite and buildPacked in one: the building, laid out, not placed. */
export function packLot(net: RoadNetwork, kind: BuildingKind, seg: RSeg, t: number, side: 1 | -1, near: Building[], seed: number): Building | null {
  const p = packSite(net, kind, seg, t, side, near);
  return p ? buildPacked(net, p, near, seed) : null;
}
const gapTo = (r: Run, s: number) => (s < r.s0 ? r.s0 - s : s > r.s1 ? s - r.s1 : 0);

/** Blocks standing on the ground (not stoops, fences, awnings or parked cars). */
const standing = (k: Block) => (k.y0 ?? 0) === 0 && k.h >= 2.5 && Math.min(k.w, k.d) >= 1;

/**
 * Turn a corner lot's building round the corner: its end unit brought forward to the corner, and a wing along its
 * side `su` (-1 left, 1 right, facing the lot) from behind the main building to the back of the lot, as tall as
 * the end unit, so the side street has a wall all along too. What stood in front of that unit (a stoop, a bay, a
 * cornice) and the parking and paving the wing stands on give way.
 */
export function cornerWing(b: Building, su: 1 | -1): void {
  // (its body: what stands on the ground, or on posts or a podium a storey or so up; not a post, a pier or a fence)
  const body = (k: Block) => k.h >= 2.5 && Math.min(k.w, k.d) >= 4 && (k.y0 ?? 0) <= 6;
  const main = b.blocks.filter((k) => body(k) && (k.y0 ?? 0) === 0).length ? b.blocks.filter(body) : b.blocks.filter(standing);
  if (!main.length) return;
  const end = main.reduce((a, k) => (su * (k.u + su * k.w / 2) > su * (a.u + su * a.w / 2) ? k : a));
  // The storeys that stand on the end unit (a body over its base, a tower over its podium, a slab over its posts): with any, the unit is
  // a base and stays as it is; brought forward, it was what they were taken away for (24 November: a whole slab, tower or set of floors
  // went, as everything raised in front of the base's back was, and the corner building stood as a stump).
  const top = (k: Block) => (k.y0 ?? 0) + k.h;
  const overEnd = (k: Block) => Math.abs(k.u - end.u) < (k.w + end.w) / 2 - 0.05 && Math.abs(k.v - end.v) < (k.d + end.d) / 2 - 0.05;
  const storeys = b.blocks.filter((k) => k !== end && overEnd(k) && (k.y0 ?? 0) >= top(end) - 0.5 && k.h >= 2.5 && k.w * k.d >= 0.25 * end.w * end.d);
  // (nor is it brought forward past another part of the building standing in front of it: a podium, the main block before a back wing)
  const front = end.v - end.d / 2, to = 0.3;
  const behind = b.blocks.some((k) => k !== end && body(k) && Math.abs(k.u - end.u) < (k.w + end.w) / 2 - 0.05 && k.v - k.d / 2 < front - 0.5);
  if (!end.taper && (end.y0 ?? 0) === 0 && !storeys.length && !behind) {
    if (front > to + 0.5) { // (not for a few centimetres: brought that little way, its front met a turret's or a bay's, and they fought)
      // (what stood in front of it, and only that: a stoop, a bay, a cornice; nothing reaching back past its front)
      const over = (k: Block) => k !== end && Math.abs(k.u - end.u) < (k.w + end.w) / 2 - 0.05 && k.v + k.d / 2 < front + 1.2 && ((k.y0 ?? 0) > 0 || !standing(k));
      b.blocks = b.blocks.filter((k) => !over(k));
      end.d += front - to;
      end.v -= (front - to) / 2;
      // (and the trees of the front garden it now stands in go)
      if (b.trees) b.trees = b.trees.filter((t) => !(Math.abs(t.u - end.u) < end.w / 2 + 0.5 && Math.abs(t.v - end.v) < end.d / 2 + 0.5));
    }
  }
  const ww = Math.min(9, Math.max(6, b.w * 0.3)), u = su * (b.w / 2 - ww / 2 - 0.1);
  const inWing = (k: { u: number; w: number }) => Math.abs(k.u - u) < (k.w + ww) / 2 - 0.05;
  const v0 = Math.max(...main.filter(inWing).map((k) => k.v + k.d / 2), end.v - end.d / 2), v1 = b.d - 0.1;
  if (v1 - v0 < 4) return;
  // (as tall as the building at that end: the end unit and what stands on it)
  const h = Math.max(3.2, Math.floor(Math.max(top(end), ...storeys.map(top)) / 3.2) * 3.2);
  b.blocks.push({ u, v: (v0 + v1) / 2, w: ww, d: v1 - v0, h, color: end.color, roof: 'flat' });
  // (the paving it stands on is cut back to beside it, and the parked cars there go)
  const edge = su * (b.w / 2 - ww - 0.2);
  b.paved = b.paved.flatMap((p) => {
    if (p.v + p.d / 2 <= v0 || !inWing(p)) return [p];
    const near = p.u - p.w / 2, far = p.u + p.w / 2, keep = su > 0 ? [near, Math.min(far, edge)] : [Math.max(near, edge), far];
    return keep[1] - keep[0] < 3 ? [] : [{ ...p, u: (keep[0] + keep[1]) / 2, w: keep[1] - keep[0] }];
  });
  const cos = b.ux, sin = b.uy;
  b.spaces = b.spaces.filter((sp) => { const lu = (sp.x - b.ox) * cos + (sp.y - b.oy) * sin; return !(Math.abs(lu - u) < ww / 2 + 1.5); });
  const floors = Math.max(1, Math.round(h / 3.2)), area = ww * (v1 - v0);
  if (b.households > 0) b.households += Math.max(1, Math.round((area / 90) * floors * 0.5));
  else if (b.jobs > 0) b.jobs += Math.max(1, Math.round((area / 60) * floors * 0.5));
}
