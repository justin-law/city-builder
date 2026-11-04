import * as THREE from 'three';
import { LANE_W, LEVEL_H } from '../config';
import { bez, tangent } from '../net/geometry';
import type { NetSnapshot } from '../net/network';
import { ROAD_TYPES } from '../net/roadTypes';
import { highwayUturns, uturnCurve } from '../net/uturns';
import { MeshBuilder } from './meshBuilder';

/** The highway's paving colour (as roadMesh.ts draws highways and ramps). */
const HIGHWAY = '#424655';

/**
 * The paved turnaround at each open end of a highway (see net/uturns.ts): a
 * loop as wide as the carriageway, out past the end and back. One mesh.
 */
export function buildUturns(net: NetSnapshot, material: THREE.Material): THREE.Mesh | null {
  const m = new MeshBuilder();
  for (const u of highwayUturns(net)) {
    if (u.arrive.tunnel) continue; // (traffic still turns there, out of sight: nothing to pave on the grass above)
    const c = uturnCurve(u), half = (u.arrive.lanes * LANE_W) / 2 + ROAD_TYPES.highway.shoulder, n = 24;
    const ha = u.a.level * LEVEL_H, hb = u.b.level * LEVEL_H;
    const edge = (k: number, side: number) => {
      const p = bez(c, k / n), t = tangent(c, k / n), l = Math.hypot(t.x, t.y) || 1;
      return [p.x + (t.y / l) * half * side, ha + (hb - ha) * (k / n) + 0.01, -(p.y - (t.x / l) * half * side)];
    };
    for (let k = 0; k < n; k++) m.quad(edge(k, -1), edge(k, 1), edge(k + 1, 1), edge(k + 1, -1), HIGHWAY, [0, 1, 0]);
  }
  return m.n ? new THREE.Mesh(m.build(), material) : null;
}
