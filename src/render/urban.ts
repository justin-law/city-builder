import * as THREE from 'three';
import { isCityBlock, isCityInfill, type Building } from '../world/buildings';
import { MeshBuilder } from './meshBuilder';
import { terrainVersion, waterDepth } from '../world/water';

/**
 * Downtown ground. Wherever three or more dense lots (towers, apartments, shop
 * rows) sit within 66 m, the ground is paved: block interiors, corners and the
 * gaps between plazas, so towers stand in a city instead of on a lawn. Built on
 * an 8 m grid with per-lot stamping, a few milliseconds per edit.
 */
export const URBAN_CELL = 8;
const REACH = 66; // (far enough to reach the middle of a 150 m block from the lots round its edge)
const MIN_LOTS = 3;
const PAVING = '#cbc3b2';

// Shop rows get their own plazas but don't pave the neighbourhood around them.
const isUrban = (b: Building) => isCityBlock(b.kind);
// (rowhouses among towers are city terraces: their back yards are paved courts like everything round them)
const isYard = (b: Building) => b.kind === 'house';
const key = (i: number, j: number) => (i + 4096) * 8192 + (j + 4096);

/** Paved cells (keys of i, j on the 8 m grid). */
export function urbanCells(buildings: Iterable<Building>): Set<number> {
  return new UrbanGround().update(buildings);
}

/** What one building does to the paving: city lots count towards it round about, house lots keep it off their own ground. */
interface Stamp { sig: string; ci: number; cj: number; weight: number; big: boolean; yard: [number, number, number, number] | null }

/**
 * The paved cells, kept up to date as the city changes: each edit stamps only the buildings that came or went,
 * and looks again only at the cells those touch (on Manhattan, working the whole thing out again took 300 ms
 * of every change to the world). Moving the shoreline looks at every cell again.
 */
export class UrbanGround {
  private count = new Map<number, number>();
  private big = new Map<number, number>();
  private yard = new Map<number, number>();
  private stamps = new Map<number, Stamp>();
  private terrain = -1;
  /** The paved cells: the same set, changed in place. */
  readonly cells = new Set<number>();
  /** Goes up whenever `cells` changes. */
  version = 0;
  /** False after an update that ran out of time (see `update`): call it again for the rest. */
  done = true;
  /** The cells the stamps changed since they were last looked at. */
  private dirty = new Set<number>();

  /** Start again (the ground has been renumbered: world/plane.ts). */
  reset(): void {
    this.count.clear(); this.big.clear(); this.yard.clear(); this.stamps.clear(); this.cells.clear(); this.dirty.clear();
    this.terrain = -1;
    this.version++;
  }

  /**
   * `budgetMs`: stamp new buildings for about so long, and leave the rest for the next call (`done` says whether there is
   * any): a zoom-out online brings thousands at once, most of a second's stamping on a phone. The cells are right for what
   * has been stamped so far.
   */
  update(buildings: Iterable<Building>, budgetMs = Infinity): Set<number> {
    const r = Math.ceil(REACH / URBAN_CELL), dirty = this.dirty, t0 = performance.now();
    const add = (m: Map<number, number>, k: number, v: number) => { const n = (m.get(k) ?? 0) + v; if (Math.abs(n) < 1e-9) m.delete(k); else m.set(k, n); dirty.add(k); };
    const apply = (s: Stamp, sign: number) => {
      if (s.weight) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        if (di * di + dj * dj > r * r) continue;
        const k = key(s.ci + di, s.cj + dj);
        add(this.count, k, sign * s.weight);
        if (s.big) add(this.big, k, sign);
      }
      if (s.yard) for (let j = s.yard[2]; j <= s.yard[3]; j++) for (let i = s.yard[0]; i <= s.yard[1]; i++) add(this.yard, key(i, j), sign);
    };
    const seen = new Set<number>();
    let stamped = 0, done = true;
    for (const b of buildings) {
      seen.add(b.id);
      const sig = `${b.kind}:${b.ox}:${b.oy}:${b.vx}:${b.vy}:${b.w}:${b.d}`, old = this.stamps.get(b.id);
      if (old?.sig === sig) continue;
      if (++stamped % 32 === 0 && performance.now() - t0 > budgetMs) { done = false; break; }
      if (old) apply(old, -1);
      const s = stampOf(b, sig);
      this.stamps.set(b.id, s);
      apply(s, 1);
    }
    // (only once every building has been looked at is one not seen known to be gone)
    if (done) for (const [id, s] of this.stamps) if (!seen.has(id)) { apply(s, -1); this.stamps.delete(id); }
    this.done = done;
    // (the shoreline moved: every cell is looked at again)
    const look = terrainVersion !== this.terrain ? new Set([...this.cells, ...this.count.keys()]) : dirty;
    this.terrain = terrainVersion;
    let changed = false;
    for (const k of look) {
      const paved = this.paved(k);
      if (paved === this.cells.has(k)) continue;
      if (paved) this.cells.add(k); else this.cells.delete(k);
      changed = true;
    }
    dirty.clear();
    if (changed) this.version++;
    return this.cells;
  }

  private paved(k: number): boolean {
    // Small city buildings (terraces, shop rows, offices over shops) count for half, and only beside something big:
    // a street of rowhouses in a suburb keeps its grass. Homes keep their gardens: no paving over house lots.
    if ((this.count.get(k) ?? 0) < MIN_LOTS - 1e-9 || !this.big.has(k) || this.yard.has(k)) return false;
    const i = Math.floor(k / 8192) - 4096, j = (k % 8192) - 4096;
    return waterDepth((i + 0.5) * URBAN_CELL, (j + 0.5) * URBAN_CELL) <= -4; // the waterfront stops at the bank
  }
}

function stampOf(b: Building, sig: string): Stamp {
  const small = isCityInfill(b.kind), city = isUrban(b) || small;
  const cx = b.ox + b.vx * b.d / 2, cy = b.oy + b.vy * b.d / 2;
  let yard: Stamp['yard'] = null;
  if (isYard(b)) {
    const x0 = Math.min(b.ox, b.ox + b.vx * b.d) - b.w / 2, x1 = Math.max(b.ox, b.ox + b.vx * b.d) + b.w / 2;
    const y0 = Math.min(b.oy, b.oy + b.vy * b.d) - b.w / 2, y1 = Math.max(b.oy, b.oy + b.vy * b.d) + b.w / 2;
    yard = [Math.floor(x0 / URBAN_CELL), Math.floor(x1 / URBAN_CELL), Math.floor(y0 / URBAN_CELL), Math.floor(y1 / URBAN_CELL)];
  }
  return { sig, ci: Math.floor(cx / URBAN_CELL), cj: Math.floor(cy / URBAN_CELL), weight: city ? (small ? 0.5 : 1) : 0, big: city && !small, yard };
}

export function isUrbanCell(cells: Set<number>, x: number, y: number): boolean {
  return cells.has(key(Math.floor(x / URBAN_CELL), Math.floor(y / URBAN_CELL)));
}

/** One flat mesh of the paved cells, merged into horizontal runs. */
export function buildUrbanGround(cells: Set<number>): THREE.BufferGeometry {
  const m = new MeshBuilder();
  const rows = new Map<number, number[]>();
  for (const k of cells) {
    const i = Math.floor(k / 8192) - 4096, j = (k % 8192) - 4096;
    (rows.get(j) ?? rows.set(j, []).get(j)!).push(i);
  }
  const y = 0.02, S = URBAN_CELL;
  for (const [j, is] of rows) {
    is.sort((a, b) => a - b);
    for (let a = 0; a < is.length;) {
      let b = a;
      while (b + 1 < is.length && is[b + 1] === is[b] + 1) b++;
      const x0 = is[a] * S, x1 = (is[b] + 1) * S, y0 = j * S, y1 = (j + 1) * S;
      m.quad([x0, y, -y0], [x1, y, -y0], [x1, y, -y1], [x0, y, -y1], PAVING, [0, 1, 0]);
      a = b + 1;
    }
  }
  return m.build();
}
