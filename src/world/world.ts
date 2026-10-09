import { offsetCubic, reverse, tangent, right, type Cubic, type V2 } from '../net/geometry';
import { RoadNetwork, type RSeg } from '../net/network';
import { ROAD_TYPES, highwaySpacing, type RoadTypeId } from '../net/roadTypes';
import { indexNet, sampleShape, segShape } from '../net/shape';
import type { WorldData } from '../sim/traffic';
import { KINDS, blocked, lotCorners, planBuilding, reattach, type Building, type BuildingKind } from './buildings';

/** Everything the player builds: roads and buildings (main thread). */
export class World {
  net = new RoadNetwork();
  buildings = new Map<number, Building>();
  version = 0;
  onChange: (() => void) | null = null;
  private seed = 1;

  /** Call after any edit: re-attach buildings to roads and notify listeners. */
  commit(): void {
    reattach(this.net, this.buildings.values());
    this.version++;
    this.onChange?.();
  }

  simData(): WorldData {
    return {
      net: this.net.snapshot(),
      buildings: [...this.buildings.values()].map((b) => ({
        id: b.id, kind: b.kind, x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2,
        households: b.households, jobs: b.jobs, spaces: b.spaces, access: b.access,
      })),
    };
  }

  // ------------------------------------------------------------ roads

  /** Add a road; highways become two one-way carriageways either side of the drawn line. */
  addRoad(c: Cubic, type: RoadTypeId, level: number): number[] {
    if (type !== 'highway') return this.net.addRoad(c, type, level);
    const gap = highwaySpacing(ROAD_TYPES.highway.lanes) / 2;
    return [...this.net.addRoad(offsetCubic(c, gap), type, level), ...this.net.addRoad(reverse(offsetCubic(c, -gap)), type, level)];
  }

  // ------------------------------------------------------------ buildings

  /** Plan a building near point p, facing the nearest road that allows access. */
  planAt(kind: BuildingKind, p: V2): { b: Building; ok: boolean } | null {
    const info = KINDS[kind];
    const hit = this.net.nearestSeg(p, Math.max(info.d, 40), (s) => ROAD_TYPES[s.type].access);
    if (!hit) return null;
    const c = this.net.cubic(hit.seg);
    const r = right(tangent(c, hit.t));
    const side: 1 | -1 = r.x * (p.x - hit.pt.x) + r.y * (p.y - hit.pt.y) >= 0 ? 1 : -1;
    const b = planBuilding(this.net, kind, hit.seg, hit.t, side, this.seed);
    return { b, ok: !blocked(this.net, b, this.buildings.values()) };
  }

  place(b: Building): void {
    this.buildings.set(b.id, b);
    this.seed++;
  }

  /** Line both sides of an access road with houses. Returns how many were placed. */
  subdivide(seg: RSeg): number {
    if (!ROAD_TYPES[seg.type].access) return 0;
    const idx = indexNet(this.net.snapshot());
    const sh = segShape(idx, seg);
    const total = sampleShape(sh, 1).length;
    const len = total; // ~1 m samples
    let placed = 0;
    for (let s = 14; s < len - 14; s += 22) {
      const t = sh.t0 + (sh.t1 - sh.t0) * (s / len);
      for (const side of [1, -1] as const) {
        const b = planBuilding(this.net, 'house', seg, t, side, this.seed++);
        if (!blocked(this.net, b, this.buildings.values())) {
          this.buildings.set(b.id, b);
          placed++;
        }
      }
    }
    return placed;
  }

  buildingAt(p: V2): Building | null {
    for (const b of this.buildings.values()) {
      const c = lotCorners(b);
      if (pointInQuad(p, c)) return b;
    }
    return null;
  }

  removeBuilding(id: number): void {
    this.buildings.delete(id);
  }

  /** Houses and drivers: rough population figures for the HUD. */
  census(): { houses: number; jobs: number } {
    let houses = 0, jobs = 0;
    for (const b of this.buildings.values()) { if (b.kind === 'house') houses++; jobs += b.jobs; }
    return { houses, jobs };
  }
}

function pointInQuad(p: V2, q: V2[]): boolean {
  let inside = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    if ((q[i].y > p.y) !== (q[j].y > p.y) && p.x < ((q[j].x - q[i].x) * (p.y - q[i].y)) / (q[j].y - q[i].y) + q[i].x) inside = !inside;
  }
  return inside;
}

