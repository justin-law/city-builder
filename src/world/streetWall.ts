import type { RoadNetwork, RSeg } from '../net/network';
import { dist, straight, type V2 } from '../net/geometry';
import type { RoadTypeId } from '../net/roadTypes';
import { World } from './world';
import { setZone, type ZoneId } from './zoning';
import { curveSamples, type Building } from './buildings';
import { footprint } from './wedge';

/**
 * How continuous a street wall is: walking along one side of a road a few metres inside the lot line, from the
 * cross street at one end to the cross street at the other (the junctions and their sidewalks left out), which
 * stretches have a building standing on them and which are open ground. For measuring lot packing (growth.ts,
 * infill.ts) and in its tests; nothing in the game asks it.
 */
export interface StreetWall { length: number; built: number; gaps: number[] }

/** Inside a block standing on the ground (a building, not a stoop, fence or parked car)? */
function standingAt(b: Building, p: V2): boolean {
  const u = (p.x - b.ox) * b.ux + (p.y - b.oy) * b.uy, v = (p.x - b.ox) * b.vx + (p.y - b.oy) * b.vy;
  if (u < -b.w / 2 - 0.5 || u > b.w / 2 + 0.5 || v < -0.5 || v > b.d + 0.5) return false;
  for (const k of b.blocks) {
    if ((k.y0 ?? 0) !== 0 || k.h < 2.5 || Math.min(k.w, k.d) < 1) continue;
    if (!k.taper) { if (Math.abs(u - k.u) <= k.w / 2 + 0.05 && Math.abs(v - k.v) <= k.d / 2 + 0.05) return true; continue; }
    const c = footprint(k.u, k.v, k.w, k.d, k.taper);
    let inside = true;
    for (let i = 0; i < 4 && inside; i++) {
      const [u0, v0] = c[i], [u1, v1] = c[(i + 1) % 4];
      if (Math.hypot(u1 - u0, v1 - v0) < 1e-6) continue;
      inside = (u1 - u0) * (v - v0) - (v1 - v0) * (u - u0) >= -0.05;
    }
    if (inside) return true;
  }
  return false;
}

/** The street wall `inset` metres inside the lot line of this side of seg, sampled every `step` metres. */
export function streetWall(net: RoadNetwork, seg: RSeg, side: 1 | -1, buildings: Iterable<Building>, inset = 6, step = 0.5): StreetWall {
  const pts = curveSamples(net.cubic(seg)), hw = net.halfWidth(seg), off = hw + 2 + inset;
  const others = [...net.segs.values()].filter((s) => s.id !== seg.id && !s.tunnel).map((s) => ({ pts: curveSamples(net.cubic(s)), hw: net.halfWidth(s) }));
  const near = [...buildings];
  const out: StreetWall = { length: 0, built: 0, gaps: [] };
  let gap = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], len = dist(a, b), tx = (b.x - a.x) / len, ty = (b.y - a.y) / len;
    const nx = ty * side, ny = -tx * side; // (right of the road's way for side 1: as lotAt)
    for (let s = 0; s < len; s += step) {
      const p = { x: a.x + tx * s + nx * off, y: a.y + ty * s + ny * off };
      // (the cross streets and their sidewalks are not frontage)
      if (others.some((o) => o.pts.some((q) => dist(q, p) < o.hw + 2))) { if (gap) out.gaps.push(gap); gap = 0; continue; }
      out.length += step;
      if (near.some((o) => standingAt(o, p))) { out.built += step; if (gap) out.gaps.push(gap); gap = 0; } else gap += step;
    }
  }
  if (gap) out.gaps.push(gap);
  return out;
}

// ---- a test bed: a zoned grid grown out (scripts/measure-street-wall.mts, tests/packing.test.ts)

/** A grid of n x n blocks B metres apart, every side zoned `zone`. */
export function zonedGrid(zone: ZoneId, B = 120, type: RoadTypeId = 'street', n = 3): World {
  const w = new World(), X0 = -1500, Y0 = -400;
  for (let k = 0; k <= n; k++) {
    w.addRoad(straight({ x: X0 + k * B, y: Y0 }, { x: X0 + k * B, y: Y0 + n * B }), type, 0);
    w.addRoad(straight({ x: X0, y: Y0 + k * B }, { x: X0 + n * B, y: Y0 + k * B }), type, 0);
  }
  w.commit();
  for (const s of w.net.segs.values()) setZone(s, 0, zone);
  w.commit();
  return w;
}

/** Grow the zone out: its kinds placed until a run of tries finds nothing, then the gap filling, until neither adds anything. */
export function growOut(w: World, zone: ZoneId): number {
  const g = w.growth, place = zone === 'res-med' || zone === 'res-low' ? () => g.placeHome()
    : zone === 'res-high' ? () => g.placeCommercial('apartments') : () => g.placeCommercial(w.buildings.size % 3 ? 'storefront' : 'shops');
  g.demand.r = g.demand.c = 1;
  let n = 0;
  for (let round = 0; round < 12; round++) {
    let added = 0;
    for (let miss = 0; miss < 30;) { if (place()) { added++; miss = 0; w.commit(); } else miss++; }
    for (let miss = 0; miss < 12;) { if (g.infill()) { added++; miss = 0; w.commit(); } else miss++; }
    n += added;
    if (!added) break;
  }
  return n;
}

/** The middle block's four sides, measured. */
export function middleBlock(w: World, B = 120, n = 3) {
  const X0 = -1500, Y0 = -400, cx = X0 + B * Math.floor(n / 2) + B / 2, cy = Y0 + B * Math.floor(n / 2) + B / 2;
  const out: { side: string; length: number; built: number; maxGap: number; gaps: number[] }[] = [];
  for (const s of w.net.segs.values()) {
    const m = w.net.pointAt(s, 0.5);
    if (Math.abs(Math.abs(m.x - cx) - B / 2) + Math.abs(m.y - cy) > 1 && Math.abs(Math.abs(m.y - cy) - B / 2) + Math.abs(m.x - cx) > 1) continue;
    // (the side of it facing the block's middle)
    const c = w.net.cubic(s), tx = c.p3.x - c.p0.x, ty = c.p3.y - c.p0.y, side: 1 | -1 = ty * (cx - m.x) - tx * (cy - m.y) > 0 ? 1 : -1;
    const wall = streetWall(w.net, s, side, w.buildings.values());
    out.push({ side: Math.abs(m.x - cx) > 1 ? (m.x > cx ? 'east' : 'west') : m.y > cy ? 'north' : 'south', length: wall.length, built: Math.round((wall.built / wall.length) * 1000) / 10, maxGap: Math.max(0, ...wall.gaps), gaps: wall.gaps.filter((g) => g > 1) });
  }
  return out;
}
