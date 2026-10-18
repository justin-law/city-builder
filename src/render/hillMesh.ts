import * as THREE from 'three';
import { MAP_HALF } from '../config';
import { hillGrid, hillStamps, shore, takeHillDirty } from '../world/hills';
import { waterGrid } from '../world/water';
import { MeshBuilder } from './meshBuilder';

/**
 * Hills: the raised ground as faceted grass, a little darker and drier with
 * height and turning to bare earth and rock on the steep sides. Drawn in
 * square tiles like the water: raising or lowering redraws only the tiles it
 * touches, and flat tiles draw nothing at all (nor are they ever looked at: only tiles that have
 * been raised hold anything, see tiles.ts).
 */
const TILE = 64;
const GRASS: [number, number, number] = [0.47, 0.67, 0.34], HIGH: [number, number, number] = [0.42, 0.58, 0.3], EARTH: [number, number, number] = [0.6, 0.53, 0.38], ROCK: [number, number, number] = [0.55, 0.54, 0.5];
const lin = (c: [number, number, number]) => c.map((v) => Math.pow(v, 2.2)) as [number, number, number];
const mix = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** The ground plane sits just below zero (see view.ts): a hill's foot meets it there. */
const BASE = -0.05;

function buildPatch(i0: number, j0: number, i1: number, j1: number): THREE.BufferGeometry | null {
  const { f, cell } = hillGrid();
  if (!f) return null;
  const m = new MeshBuilder();
  const wet = waterGrid(); // (the same grid: hills taper away to nothing at the shore, see hills.ts)
  const h = (i: number, j: number) => f.get(i, j) * shore(wet.at(i, j));
  const X = (i: number) => -MAP_HALF + i * cell;
  const P = (i: number, j: number) => [X(i), BASE + h(i, j), -X(j)];
  for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
    const a = h(i, j), b = h(i + 1, j), c = h(i + 1, j + 1), d = h(i, j + 1);
    if (a < 0.02 && b < 0.02 && c < 0.02 && d < 0.02) continue;
    const top = Math.max(a, b, c, d), slope = (top - Math.min(a, b, c, d)) / cell;
    let col = mix(GRASS, HIGH, Math.min(1, top / 30));
    if (slope > 0.8) col = mix(col, slope > 1.3 ? ROCK : EARTH, Math.min(1, (slope - 0.8) / 0.5));
    const rgb = lin(col);
    // (split along the shorter diagonal, so ridges follow the ground)
    if (Math.abs(a - c) <= Math.abs(b - d)) {
      m.tri(P(i, j), P(i + 1, j), P(i + 1, j + 1), rgb);
      m.tri(P(i, j), P(i + 1, j + 1), P(i, j + 1), rgb);
    } else {
      m.tri(P(i, j), P(i + 1, j), P(i, j + 1), rgb);
      m.tri(P(i + 1, j), P(i + 1, j + 1), P(i, j + 1), rgb);
    }
  }
  return m.n ? m.build() : null;
}

export class HillMesh {
  readonly group = new THREE.Group();
  private tiles = new Map<number, THREE.Mesh>();
  private across = 0;

  constructor(private readonly material: THREE.Material) {
    this.reset();
  }

  /** Start again (another map, or a world loaded): draw the tiles that have hills on them. */
  reset(): void {
    for (const m of this.tiles.values()) { this.group.remove(m); m.geometry.dispose(); }
    this.tiles.clear();
    this.across = Math.ceil((hillGrid().n - 1) / TILE);
    takeHillDirty();
    for (const [tx, ty] of hillGrid().f?.varied() ?? []) this.build(tx, ty);
  }

  private build(tx: number, ty: number): void {
    const key = ty * this.across + tx, old = this.tiles.get(key), max = hillGrid().n - 1;
    if (old) { this.group.remove(old); old.geometry.dispose(); this.tiles.delete(key); }
    const g = buildPatch(tx * TILE, ty * TILE, Math.min(max, (tx + 1) * TILE), Math.min(max, (ty + 1) * TILE));
    if (!g) return;
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, this.material);
    this.tiles.set(key, m);
    this.group.add(m);
  }

  /** The water moved (dug or filled): redraw every tile with a hill on it, since hills taper at the shore. */
  shoreMoved(): void {
    const todo = new Set<number>();
    const T = TILE * hillGrid().cell;
    for (const s of hillStamps()) {
      for (let ty = Math.floor((s.y - s.r + MAP_HALF) / T); ty <= Math.floor((s.y + s.r + MAP_HALF) / T); ty++)
        for (let tx = Math.floor((s.x - s.r + MAP_HALF) / T); tx <= Math.floor((s.x + s.r + MAP_HALF) / T); tx++)
          if (tx >= 0 && ty >= 0 && tx < this.across && ty < this.across) todo.add(ty * this.across + tx);
    }
    for (const k of todo) this.build(k % this.across, Math.floor(k / this.across));
  }

  /** Redraw the tiles raising or lowering has touched. Returns true if anything changed. */
  update(): boolean {
    const todo = new Set<number>();
    for (const [i0, j0, i1, j1] of takeHillDirty()) {
      for (let ty = Math.max(0, Math.floor((j0 - 1) / TILE)); ty <= Math.min(this.across - 1, Math.floor(j1 / TILE)); ty++)
        for (let tx = Math.max(0, Math.floor((i0 - 1) / TILE)); tx <= Math.min(this.across - 1, Math.floor(i1 / TILE)); tx++) todo.add(ty * this.across + tx);
    }
    for (const k of todo) this.build(k % this.across, Math.floor(k / this.across));
    return todo.size > 0;
  }
}
