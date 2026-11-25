import type { RoadNetwork, RSeg } from '../net/network';
import { planBuilding, type Building } from './buildings';
import { cornerWing, PARTY_WALL } from './packing';

/**
 * Corner buildings left as stumps (24 November, Santo Domingo). A packed lot on a corner gets a wing down the side street (packing.ts
 * cornerWing), and until 25 November that took away everything raised in front of the back of the building's outermost ground-floor
 * block: the slab over its posts, the tower over its podium, the storeys over a stone base. Glass flats, stucco and brick blocks, slabs on
 * pilotis, the Southeast Asian condos and more stood on corners as a ground floor, or a podium with plant rooms floating over it.
 *
 * Buildings hold no seed, so a stump is laid out again: on its own lot (the same road, place and size, the frame checked to the
 * centimetre), in its own style, from seeds of its id until one gives that style, with its wings as cornerWing turns them now. Only a
 * building that has a corner wing and has lost a fifth or more of what stands over 4 m is changed, and only its blocks, paving, trees and
 * open courts: its households, jobs, parking and owner stay as they are. Running it again changes nothing.
 */
export function repairCornerStumps(w: { net: RoadNetwork; buildings: Map<number, Building> }): number[] {
  const out: number[] = [];
  for (const b of w.buildings.values()) {
    if (!PARTY_WALL.has(b.kind) || b.handPlaced || !b.access || b.style === undefined || b.blocks.some((k) => k.taper)) continue;
    const sides = wings(b);
    if (!sides.length) continue;
    const seg = w.net.segs.get(b.access.seg);
    if (!seg) continue;
    const again = layOutAgain(w.net, b, seg, sides);
    if (!again || mass(b) >= 0.8 * mass(again)) continue;
    b.blocks = again.blocks;
    b.paved = again.paved;
    b.trees = again.trees;
    b.clear = again.clear;
    out.push(b.id);
  }
  return out;
}

/** What stands over 4 m (m³). */
export const mass = (b: Building): number => b.blocks.filter((k) => k.h >= 2).reduce((s, k) => s + k.w * k.d * Math.max(0, (k.y0 ?? 0) + k.h - Math.max(4, k.y0 ?? 0)), 0);

/** The sides a corner wing went down (cornerWing's wing: on the ground, flat, at the lot's side, to its back). */
function wings(b: Building): (1 | -1)[] {
  const ww = Math.min(9, Math.max(6, b.w * 0.3)), near = (a: number, c: number) => Math.abs(a - c) < 0.03;
  return ([-1, 1] as const).filter((su) => b.blocks.some((k) => !(k.y0 ?? 0) && k.roof === 'flat' && near(k.w, ww) && near(k.u, su * (b.w / 2 - ww / 2 - 0.1)) && near(k.v + k.d / 2, b.d - 0.1)));
}

/** The building laid out again on its lot, in its style, its wings turned (null if the lot isn't where it was, or no seed gives the style). */
function layOutAgain(net: RoadNetwork, b: Building, seg: RSeg, sides: (1 | -1)[]): Building | null {
  const a = b.access!, side = a.side as 1 | -1, variant = b.size && b.size !== 'medium' ? b.size : undefined;
  for (let k = 0; k < 400; k++) {
    const seed = (Math.imul(b.id, 2654435761) + Math.imul(k + 1, 40503)) >>> 0;
    const n = variant ? planBuilding(net, b.kind, seg, a.t, side, seed, undefined, variant) : planBuilding(net, b.kind, seg, a.t, side, seed, { w: b.w, d: b.d });
    if (Math.hypot(n.ox - b.ox, n.oy - b.oy) > 0.05 || Math.abs(n.w - b.w) > 0.05 || Math.abs(n.d - b.d) > 0.05 || Math.abs(n.ux - b.ux) > 1e-3 || Math.abs(n.uy - b.uy) > 1e-3) return null;
    if (n.style !== b.style) continue;
    for (const su of sides) cornerWing(n, su);
    return n;
  }
  return null;
}
