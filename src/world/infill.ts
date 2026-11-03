import type { RoadNetwork, RSeg } from '../net/network';
import { indexNet, sampleShape, segShape } from '../net/shape';
import { blocked, curveSamples, DEEP, FLEXIBLE, KINDS, localPoint, lotAt, lotOf, lotsOverlap, planBuilding, type Building, type BuildingKind } from './buildings';
import { SIZE_ORDER, type SizeId } from './sizes';
import { dist } from '../net/geometry';
import type { ZoneId } from './zoning';
import { WEDGE_KINDS, type Wedge } from './wedge';

/**
 * Infill: building on the frontage that standard lots leave over. A few kinds
 * of building come in any width (see FLEXIBLE in buildings.ts); this finds the
 * widest one that fits a gap. The region's downtown uses it to leave no vacant
 * lots, and growth uses it to finish off a zoned street.
 */
const WIDTHS = [38, 32, 27, 22, 18, 16, 14, 12, 11];
/** Lots keep this far from the ends of a road when filling gaps (the junction and its corner). */
export const GAP_EDGE = 12;

/** How a road side is measured: where frontage starts and ends along the segment's curve. */
export interface Frontage { t0: number; t1: number; len: number }
export function frontageOf(net: RoadNetwork, seg: RSeg, idx = indexNet(net.snapshot())): Frontage {
  const sh = segShape(idx, seg);
  return { t0: sh.t0, t1: sh.t1, len: sampleShape(sh, 1).length };
}

/**
 * The widest building of this (flexible) kind that fits with its near edge `d`
 * metres along the frontage, no wider than `maxW`, or null. `near` are the
 * buildings it must not overlap.
 */
export function widestFit(net: RoadNetwork, kind: BuildingKind, seg: RSeg, side: 1 | -1, f: Frontage, d: number, seed: number, near: Iterable<Building>, maxW = Infinity): Building | null {
  const flex = FLEXIBLE[kind];
  const widths = flex ? WIDTHS.filter((w) => w >= flex.minW && w <= flex.maxW && w <= maxW) : [KINDS[kind].w];
  const depths = flex ? [26, 19, 14].filter((x) => x >= flex.minD).concat(flex.minD > 26 ? [KINDS[kind].d] : []) : [KINDS[kind].d];
  const plan = (width: number, depth: number) => planBuilding(net, kind, seg, f.t0 + (f.t1 - f.t0) * ((d + width / 2) / f.len), side, seed, { w: width, d: depth });
  const shallow = depths[depths.length - 1], narrow = widths[widths.length - 1];
  // Most places nothing fits at all: ask the cheapest question first (the smallest there is).
  if (narrow === undefined || d + narrow > f.len - GAP_EDGE || blocked(net, plan(narrow, shallow), near)) return null;
  // City kinds that can take a deep lot try one reaching back to meet the lots behind first (see deepLot).
  const reach = flex && DEEP[kind] ? depthFor(net, seg, side, f.t0 + (f.t1 - f.t0) * ((d + narrow / 2) / f.len), narrow) : null;
  if (reach !== null && Math.min(DEEP[kind]!.maxD, reach) > depths[0]) depths.unshift(Math.min(DEEP[kind]!.maxD, reach));
  for (const width of widths) {
    if (d + width > f.len - GAP_EDGE) continue;
    if (width !== narrow && blocked(net, plan(width, shallow), near)) continue; // too wide even at its shallowest
    for (const depth of depths) {
      const b = plan(width, depth);
      if (depth === shallow || !blocked(net, b, near)) return b;
    }
  }
  return null;
}

/** What a full-size lot on this zone is, and what fills the gaps between them (null: nothing does). */
export const GAP_FILLER: Record<ZoneId, { standard: BuildingKind; filler: BuildingKind } | null> = {
  'res-low': { standard: 'house', filler: 'house' }, // (a narrower house)
  'res-med': { standard: 'rowhouse', filler: 'walkup' },
  'res-high': { standard: 'apartments', filler: 'walkup' },
  'res-tower': null, // (a tower's own lot is narrower than the gaps a filler would take)
  'com-low': { standard: 'shops', filler: 'storefront' },
  'com-med': { standard: 'shops', filler: 'storefront' },
  'com-high': null,
  'com-tower': null,
  office: null,
  farm: null,
  industrial: null,
};

/**
 * One building for a gap on this side of a zoned road, or null if the side has
 * no gap worth filling. A gap is frontage where the zone's standard lot no
 * longer fits but something narrower does; frontage that still takes a
 * standard lot is left for one.
 */
export function fillGap(net: RoadNetwork, seg: RSeg, side: 1 | -1, zone: ZoneId, seed: number, near: Building[], idx?: ReturnType<typeof indexNet>): Building | null {
  const g = GAP_FILLER[zone];
  if (!g) return null;
  const f = frontageOf(net, seg, idx), std = KINDS[g.standard];
  for (let d = GAP_EDGE; d < f.len - GAP_EDGE - 10;) {
    // Room for a full lot here: not a gap. Step past it.
    if (d + std.w <= f.len - GAP_EDGE) {
      const t = f.t0 + (f.t1 - f.t0) * ((d + std.w / 2) / f.len);
      if (!blocked(net, planBuilding(net, g.standard, seg, t, side, 1), near)) { d += std.w; continue; }
    }
    const b = widestFit(net, g.filler, seg, side, f, d, seed, near, std.w - 1);
    if (b) return b;
    d += 4;
  }
  return null;
}

/**
 * How deep a lot at t on this side of seg can reach (m): half way to the road behind it, so that it meets
 * the lots coming the other way. Measured along three lines into the land (across a lot `w` wide); null if
 * there is no road behind within `reach` metres.
 */
export function depthFor(net: RoadNetwork, seg: RSeg, side: 1 | -1, t: number, w: number, reach = 150): number | null {
  const probe = lotAt(net, 'tower', seg, t, side, w, reach);
  const o = { x: probe.ox, y: probe.oy }, R = reach + w;
  const roads: { pts: { x: number; y: number }[]; hw: number; x0: number; x1: number; y0: number; y1: number }[] = [];
  for (const s of net.segsIn(o.x - R, o.y - R, o.x + R, o.y + R)) {
    if (s.id === seg.id || s.tunnel) continue;
    const c = net.cubic(s), xs = [c.p0.x, c.p1.x, c.p2.x, c.p3.x], ys = [c.p0.y, c.p1.y, c.p2.y, c.p3.y], hw = net.halfWidth(s);
    const x0 = Math.min(...xs) - hw, x1 = Math.max(...xs) + hw, y0 = Math.min(...ys) - hw, y1 = Math.max(...ys) + hw;
    if (x1 < o.x - R || x0 > o.x + R || y1 < o.y - R || y0 > o.y + R) continue;
    roads.push({ pts: curveSamples(c), hw, x0, x1, y0, y1 });
  }
  const onRoad = (u: number, v: number) => {
    const q = localPoint(probe, u, v);
    return roads.some((r) => q.x > r.x0 && q.x < r.x1 && q.y > r.y0 && q.y < r.y1 && r.pts.some((p) => dist(p, q) < r.hw));
  };
  if (!roads.length) return null; // (open country)
  let hit = Infinity;
  for (const u of [-w / 2 + 2, 0, w / 2 - 2]) {
    for (let v = 4; v <= Math.min(reach, hit); v += 2) {
      if (!onRoad(u, v)) continue;
      let lo = v - 2; // (and to the nearest 10 cm: the lots from either side must meet, not overlap)
      for (let hi = v; hi - lo > 0.1;) { const mid = (lo + hi) / 2; if (onRoad(u, mid)) hi = mid; else lo = mid; }
      hit = Math.min(hit, lo);
      break;
    }
  }
  // (the lots across the way start 2 m short of that road's edge, as this one does)
  return hit === Infinity ? null : Math.floor((hit - 2) / 2);
}

/**
 * The biggest lot a city building (one of the DEEP kinds) can have on a slot of frontage `slot` metres wide
 * centred at t: as wide as the slot (neighbours share a lot line, as city buildings do) and deep enough to
 * meet the lots from the road behind, within the kind's limits. If that is in the way of something (a corner
 * lot from the cross street, a neighbour), smaller ones are tried: standard depth, then standard width at
 * either end of the slot. Returns the lot planned (with its layout and fill), or null if even a standard one
 * is blocked. `near` are the buildings it must not overlap.
 */
export function deepLot(net: RoadNetwork, kind: BuildingKind, seg: RSeg, t: number, side: 1 | -1, slot: number, seed: number, near: Building[]): Building | null {
  const std = KINDS[kind], big = DEEP[kind];
  if (!big) { const b = planBuilding(net, kind, seg, t, side, seed); return blocked(net, b, near) ? null : b; }
  const free = (w: number, d: number, dt: number) => t + dt > 0 && t + dt < 1 && !blocked(net, lotAt(net, kind, seg, t + dt, side, w, d), near);
  // Where a lot of standard depth is in the way of something, a deeper one is too: ask that first (the cheap
  // question), and measure how deep the block is (the dear one) only for a place that is free.
  for (const p of slotPlaces(net, kind, seg, slot)) {
    if (!free(p.w, std.d, p.dt)) continue;
    // (no road behind within twice the deepest lot: the block is deep enough for one)
    const D = Math.max(std.d, Math.min(big.maxD, depthFor(net, seg, side, t + p.dt, p.w, 2 * big.maxD + 4) ?? big.maxD));
    // As deep as that goes; if something stands in the way (the corner lot of the cross street), the deepest that fits.
    let d = std.d;
    if (D > std.d && free(p.w, D, p.dt)) d = D;
    else for (let lo = std.d, hi = D, n = 0; n < 4 && hi - lo > 2; n++) { const mid = Math.floor((lo + hi) / 2); if (free(p.w, mid, p.dt)) d = lo = mid; else hi = mid; }
    const k = { w: p.w, d }, tt = t + p.dt;
    const size = k.w === std.w && k.d === std.d ? undefined : { w: k.w, d: k.d };
    const b = planBuilding(net, kind, seg, tt, side, seed, size);
    // A bigger lot is a bigger building (its podium or back wings are floor space too): more jobs and homes, if not
    // in proportion (the main block is the same size).
    // (homes less so: an apartment block's back wings are lower than the block)
    const area = (k.w * k.d) / (std.w * std.d);
    if (area > 1.04) { b.jobs = Math.round(b.jobs * Math.sqrt(area)); b.households = Math.round(b.households * area ** 0.3); }
    return b;
  }
  return null;
}

/** Where in a slot of frontage a city lot can go: the whole slot, or a standard lot at either end of it (dt: the shift in t). */
function slotPlaces(net: RoadNetwork, kind: BuildingKind, seg: RSeg, slot: number): { w: number; dt: number }[] {
  const std = KINDS[kind], big = DEEP[kind], W = big ? Math.max(std.w, Math.min(big.maxW, slot - 0.2)) : std.w, len = cubicLen(net, seg);
  return [{ w: W, dt: 0 }, ...(W > std.w + 1 ? [-1, 1].map((s) => ({ w: std.w, dt: (s * (W - std.w)) / 2 / len })) : [])];
}

/** Whether deepLot would find a lot in this slot (the quick test: a lot of standard depth, without its layout). */
export function slotFree(net: RoadNetwork, kind: BuildingKind, seg: RSeg, t: number, side: 1 | -1, slot: number, near: Building[]): boolean {
  return slotPlaces(net, kind, seg, slot).some((p) => t + p.dt > 0 && t + p.dt < 1 && !blocked(net, lotAt(net, kind, seg, t + p.dt, side, p.w, KINDS[kind].d), near));
}

/** Chord length of a segment (what growth's frontage measures lots along). */
function cubicLen(net: RoadNetwork, seg: RSeg): number {
  const c = net.cubic(seg);
  return dist(c.p0, c.p3);
}

/** How far a wedge lot narrows on one side at most, as shares of its width (a triangle at 1), tried least first. */
const TAPERS = [0.3, 0.55, 0.8, 1];
/** And how much shallower than its standard depth it may be, where even a triangle runs into the road beside it. */
const WEDGE_DEPTHS = [1, 0.8, 0.62];

/**
 * A wedge lot (see wedge.ts) for a building of this kind with a w x d lot at t on this side of seg, where a
 * rectangular one runs into a road (or the water's edge, or a hill) beside or behind it: between two roads that
 * meet at a sharp angle, narrowing on the side of the other road as little as it needs to clear it, to a
 * triangle if it must, and a little shallower if even that is not enough. Null where a rectangle fits (nothing
 * to do), where something else is in the way (a neighbour: a wedge is for the lie of the land, not for
 * squeezing in), or where no wedge fits either. Lot frames only, no layouts.
 */
export function wedgeFit(net: RoadNetwork, kind: BuildingKind, seg: RSeg, t: number, side: 1 | -1, near: Iterable<Building>, w: number, d: number): Wedge | null {
  if (!WEDGE_KINDS.has(kind) || t <= 0 || t >= 1) return null;
  const lot = lotAt(net, kind, seg, t, side, w, d), list = [...near];
  // Every wedge narrowing on one side holds the shallowest triangle there is on that side: where that one is in
  // the way of something, so are they all. Neighbours first (the cheap question: on a built-up street that is
  // nearly always the answer), then roads.
  const least = (l: number, r: number) => ({ ...lot, d: Math.max(10, 0.4 * d), taper: { l, r } });
  let sides = ([[w, 0], [0, w]] as const).filter(([l, r]) => !lotsOverlap(least(l, r), list));
  if (!sides.length) return null;
  if (!blocked(net, lot, [])) return null; // (no road in the way: a rectangle fits, or a neighbour stands there)
  // (its front strip must be clear: a wedge narrows towards the back, so a road across the front is a junction, not a wedge)
  if (blocked(net, { ...lot, d: Math.min(4, d) }, [])) return null;
  sides = sides.filter(([l, r]) => !blocked(net, least(l, r), []));
  const fits = (g: Wedge) => sides.some(([l]) => (l > 0) === (g.l > 0)) && !lotsOverlap({ ...lot, d: g.d, taper: g }, list) && !blocked(net, { ...lot, d: g.d, taper: g }, []);
  // Best, a lot whose slanted side runs parallel to the road beside it (a trapezoid, or where that narrows to a point
  // before the back, a shallower triangle): the building's wall then follows that road too.
  if (sides.length) for (const g of parallelWedges(net, seg, lot)) if (fits(g)) return g;
  for (const k of WEDGE_DEPTHS) {
    const dd = Math.round(d * k * 10) / 10;
    if (dd < 10) break;
    for (const f of TAPERS) for (const [l, r] of sides) { const g = { l: l && f * w, r: r && f * w, d: dd }; if (fits(g)) return g; }
  }
  return null;
}

/**
 * Wedges for a lot (a rectangle, w x d) whose sides run parallel to each road near it that closes in on it from
 * one side towards its back: that road's slope across the lot, from its nearest point to the lot's back.
 */
function parallelWedges(net: RoadNetwork, seg: RSeg, lot: Building): Wedge[] {
  const { w, d } = lot, back = localPoint(lot, 0, d), R = Math.hypot(w, d) + 30, out: Wedge[] = [];
  for (const s of net.segsIn(back.x - R, back.y - R, back.x + R, back.y + R)) {
    if (s.id === seg.id || s.tunnel) continue;
    const pts = curveSamples(net.cubic(s));
    let i = 0;
    for (let k = 1; k < pts.length; k++) if (dist(pts[k], back) < dist(pts[i], back)) i = k;
    if (dist(pts[i], back) > R) continue;
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], tx = b.x - a.x, ty = b.y - a.y;
    const tu = tx * lot.ux + ty * lot.uy, tv = tx * lot.vx + ty * lot.vy, len = Math.hypot(tu, tv);
    if (len < 1e-6 || Math.abs(tv) / len < 0.15) continue; // (a road behind the lot, along it: not a wedge)
    const slope = tu / tv, u = (pts[i].x - lot.ox) * lot.ux + (pts[i].y - lot.oy) * lot.uy, v = (pts[i].x - lot.ox) * lot.vx + (pts[i].y - lot.oy) * lot.vy;
    // (which side it comes from: where its line meets the lot's front; it closes in from the left if, going back,
    // it moves right, and from the right if it moves left)
    const left = u - slope * v < 0;
    if ((left ? slope : -slope) < 0.15) continue;
    const cut = Math.abs(slope) * d, dd = Math.floor((w / Math.abs(slope)) * 10) / 10;
    if (cut <= w) out.push(left ? { l: cut, r: 0, d } : { l: 0, r: cut, d });
    else if (dd >= Math.max(10, 0.4 * d)) out.push(left ? { l: w, r: 0, d: dd } : { l: 0, r: w, d: dd });
  }
  return out;
}

/** Deepest a house lot's back garden reaches (m): past that a block's middle is left as it is. */
export const HOUSE_DEPTH_MAX = 80;

/** How far behind a site fitSize looks for the road at the back of its block (m): past that it is open country. */
const BLOCK_REACH = 320;

/**
 * The model of a building that best fits the land at t on this side of seg, for zoned growth (see sizes.ts), of
 * the sizes the zone builds (`sizes`). Where there is a road behind, the block is shared with the lots coming
 * the other way (see depthFor): the deepest model that fits the half of it that is this lot's, so a deep block
 * is built on rather than left empty behind a standard lot; in a block too shallow for any model to share, the
 * deepest that fits it whole, and the small one where only it fits. Not the large one with `byDepth` false, as for houses, whose gardens
 * fill a block instead. In open country, the standard one (or the smallest the zone builds). Lot frames only,
 * no layouts: cheap enough to ask at every site. Null when none fits.
 */
export function fitSize(net: RoadNetwork, kind: BuildingKind, seg: RSeg, t: number, side: 1 | -1, near: Building[], sizes: SizeId[] = SIZE_ORDER, byDepth = true): { size: SizeId; w: number; d: number } | null {
  const free = (l: { w: number; d: number }) => !blocked(net, lotAt(net, kind, seg, t, side, l.w, l.d), near);
  const models = (['small', 'medium', 'large', 'tall'] as SizeId[]).filter((z) => sizes.includes(z) && ((z !== 'tall' && (byDepth || z !== 'large')) || sizes.length === 1)).map((z) => ({ size: z, ...lotOf(kind, z) }));
  // (most sites on a built-up street take nothing at all: ask that of the smallest, which any other model's lot
  // covers, before measuring the block, the dear question; with one model there is nothing to choose)
  if (!models.length || !free(models[0])) return null;
  if (models.length === 1) return models[0];
  // (without the large model, open country and a block deep enough for the standard one come to the same: look no further)
  const top = models[models.length - 1];
  const depth = depthFor(net, seg, side, t, KINDS[kind].w, top.size === 'large' ? BLOCK_REACH : Math.min(BLOCK_REACH, 2 * top.d + 4));
  // (deepest first, of those that fit the block's half; then the rest, deepest first too: a block too shallow for
  // two lots back to back is one lot deep, and the deeper that one is the more of it is built on)
  const order = depth === null
    ? [...models.filter((m) => m.size === 'medium'), ...models.filter((m) => m.size !== 'medium')]
    : [...models.filter((m) => m.d <= depth + 2).reverse(), ...models.filter((m) => m.d > depth + 2).reverse()];
  return order.find(free) ?? null;
}
