import type { RoadNetwork, RSeg } from '../net/network';
import { indexNet, sampleShape, segShape } from '../net/shape';
import { blocked, FLEXIBLE, KINDS, planBuilding, type Building, type BuildingKind } from './buildings';
import type { ZoneId } from './zoning';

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
  'com-low': { standard: 'shops', filler: 'storefront' },
  'com-med': { standard: 'shops', filler: 'storefront' },
  'com-high': null,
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
