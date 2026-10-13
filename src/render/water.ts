import * as THREE from 'three';
import { MAP_HALF } from '../config';
import { takeDirty, waterGrid } from '../world/water';
import { MeshBuilder } from './meshBuilder';

/**
 * Rivers, lakes and sea as flat bands by depth (sandy bank, shallows, open
 * water, deep channel), traced with marching squares so shorelines are smooth.
 * Drawn in square tiles: terraforming redraws only the tiles it touches, and
 * tiles off screen aren't drawn.
 */
const BANDS: { th: number; y: number; color: string }[] = [
  { th: -7, y: 0.012, color: '#e3d29a' }, // sand and mud banks
  { th: 0, y: 0.022, color: '#6ccbe6' }, // shallows
  { th: 9, y: 0.028, color: '#3fa6dc' },
  { th: 28, y: 0.034, color: '#2c82c6' }, // deep channel and open sea
];
/** Grid cells per tile side (8 m cells: 512 m tiles). */
const TILE = 64;

/** The water over grid cells [i0, i1) x [j0, j1), or null if that patch is dry. */
function buildPatch(i0: number, j0: number, i1: number, j1: number): THREE.BufferGeometry | null {
  const { f, n, cell } = waterGrid();
  const m = new MeshBuilder();
  const v = (i: number, j: number) => f[j * n + i];
  const X = (i: number) => -MAP_HALF + i * cell;
  for (const band of BANDS) {
    const { th, y, color } = band;
    const P = (x: number, yy: number) => [x, y, -yy];
    for (let j = j0; j < j1; j++) {
      let run = -1; // start of a run of fully-covered cells
      for (let i = i0; i <= i1; i++) {
        const c = i < i1 ? [v(i, j), v(i + 1, j), v(i + 1, j + 1), v(i, j + 1)] : null;
        const full = c !== null && c.every((x) => x > th);
        if (full) { if (run < 0) run = i; continue; }
        if (run >= 0) { m.quad(P(X(run), X(j)), P(X(i), X(j)), P(X(i), X(j + 1)), P(X(run), X(j + 1)), color, [0, 1, 0]); run = -1; }
        if (!c || c.every((x) => x <= th)) continue;
        // Partly covered: the covered part of the cell as a polygon (corners in counter-clockwise order).
        const cx = [X(i), X(i + 1), X(i + 1), X(i)], cy = [X(j), X(j), X(j + 1), X(j + 1)];
        const poly: number[][] = [];
        for (let k = 0; k < 4; k++) {
          const k1 = (k + 1) % 4, a = c[k] > th, b = c[k1] > th;
          if (a) poly.push(P(cx[k], cy[k]));
          if (a !== b) {
            const t = (th - c[k]) / (c[k1] - c[k]);
            poly.push(P(cx[k] + (cx[k1] - cx[k]) * t, cy[k] + (cy[k1] - cy[k]) * t));
          }
        }
        for (let k = 1; k < poly.length - 1; k++) m.tri(poly[0], poly[k], poly[k + 1], color, [0, 1, 0]);
      }
    }
  }
  return m.n ? m.build() : null;
}

export class WaterMesh {
  readonly group = new THREE.Group();
  private tiles = new Map<number, THREE.Mesh>();
  private readonly across: number;

  constructor(private readonly material: THREE.Material) {
    this.across = Math.ceil((waterGrid().n - 1) / TILE);
    takeDirty();
    for (let ty = 0; ty < this.across; ty++) for (let tx = 0; tx < this.across; tx++) this.build(tx, ty);
  }

  private build(tx: number, ty: number): void {
    const key = ty * this.across + tx, old = this.tiles.get(key), max = waterGrid().n - 1;
    if (old) { this.group.remove(old); old.geometry.dispose(); this.tiles.delete(key); }
    const g = buildPatch(tx * TILE, ty * TILE, Math.min(max, (tx + 1) * TILE), Math.min(max, (ty + 1) * TILE));
    if (!g) return;
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, this.material);
    this.tiles.set(key, m);
    this.group.add(m);
  }

  /** Redraw the tiles terraforming has touched. Returns true if anything changed. */
  update(): boolean {
    const todo = new Set<number>();
    for (const [i0, j0, i1, j1] of takeDirty()) {
      for (let ty = Math.max(0, Math.floor((j0 - 1) / TILE)); ty <= Math.min(this.across - 1, Math.floor(j1 / TILE)); ty++)
        for (let tx = Math.max(0, Math.floor((i0 - 1) / TILE)); tx <= Math.min(this.across - 1, Math.floor(i1 / TILE)); tx++) todo.add(ty * this.across + tx);
    }
    for (const k of todo) this.build(k % this.across, Math.floor(k / this.across));
    return todo.size > 0;
  }
}
