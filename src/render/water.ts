import * as THREE from 'three';
import { MAP_HALF } from '../config';
import { coarseWater, takeDirty, terrainVersion, waterGrid } from '../world/water';
import { MeshBuilder } from './meshBuilder';

/**
 * Rivers, lakes and sea as flat bands by depth (sandy bank, shallows, open
 * water, deep channel), traced with marching squares so shorelines are smooth.
 *
 * Two levels of detail. Close up, square tiles of the 8 m grid, built as they come into view (a few
 * milliseconds' worth a frame, nearest first) and kept; terraforming redraws only the tiles it touches,
 * and tiles off screen aren't drawn. From far away, one mesh of the whole map from the coarse 64 m copy
 * of the water. So the cost of the water follows what is on screen, not the size of the map: the 40 km
 * New York map has 6,000 tiles, and a view sees a hundred or two of them at most.
 */
const BANDS: { th: number; y: number; color: string }[] = [
  { th: -7, y: 0.012, color: '#e3d29a' }, // sand and mud banks
  { th: 0, y: 0.022, color: '#6ccbe6' }, // shallows
  { th: 9, y: 0.028, color: '#3fa6dc' },
  { th: 28, y: 0.034, color: '#2c82c6' }, // deep channel and open sea
];
/**
 * The water's colour by the climate it is in (multiplying its bands' own): a cold sea a darker steel blue, a tropical one turquoise, a
 * dry land's water teal, a temperate one as it always was. Shared by the water's material and the creeks' (render/trees.ts).
 */
export const WATER_TINT = { value: new THREE.Color(1, 1, 1) };
/** Set the water's tint for a climate (null: as it always was); true if it changed. */
export function setWaterClimate(c: { dryness: number; warmth: number } | null): boolean {
  const ss = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  let r = 1, g = 1, b = 1;
  if (c) {
    const cold = ss(0.45, 0.2, c.warmth), tropic = ss(0.7, 0.95, c.warmth) * (1 - ss(0.4, 0.7, c.dryness)), dry = ss(0.5, 0.85, c.dryness) * ss(0.5, 0.8, c.warmth);
    r = 1 - 0.3 * cold - 0.6 * tropic - 0.4 * dry;
    g = 1 - 0.22 * cold + 0.04 * tropic;
    b = 1 - 0.15 * cold - 0.3 * tropic - 0.22 * dry;
  }
  const t = WATER_TINT.value;
  if (Math.abs(t.r - r) + Math.abs(t.g - g) + Math.abs(t.b - b) < 0.004) return false;
  t.setRGB(r, g, b);
  return true;
}

/** Grid cells per tile side (8 m cells: 512 m tiles). */
const TILE = 64;
/** Metres per screen pixel beyond which the whole-map mesh is drawn instead of the tiles. */
export const FAR_MPP = 5;
/** Milliseconds a frame may spend building tiles that have come into view. */
const BUDGET_MS = 4;

/** The water over grid cells [i0, i1) x [j0, j1) of a grid (value at a point, x or y of an index), or null if that patch is dry. */
function buildPatch(v: (i: number, j: number) => number, X: (i: number) => number, i0: number, j0: number, i1: number, j1: number): THREE.BufferGeometry | null {
  const m = new MeshBuilder();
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

/** A tile all one depth: a square of each band it is under, or nothing on dry land. */
function uniformPatch(d: number, x0: number, y0: number, x1: number, y1: number): THREE.BufferGeometry | null {
  const m = new MeshBuilder();
  for (const { th, y, color } of BANDS) if (d > th) m.quad([x0, y, -y0], [x1, y, -y0], [x1, y, -y1], [x0, y, -y1], color, [0, 1, 0]);
  return m.n ? m.build() : null;
}

export class WaterMesh {
  readonly group = new THREE.Group();
  /** The close-up tiles built so far (null: built, and dry). */
  private tiles = new Map<number, THREE.Mesh | null>();
  private near = new THREE.Group();
  private far: THREE.Mesh | null = null;
  private farVersion = -1;
  private across = 0;
  /** Tiles built so far, and milliseconds spent on them (for the performance readout). */
  readonly built = { tiles: 0, ms: 0 };

  constructor(private readonly material: THREE.Material) {
    this.group.add(this.near);
    this.reset();
  }

  /** Start again (another map): every tile is built afresh as it comes into view. */
  reset(): void {
    for (const m of this.tiles.values()) if (m) { this.near.remove(m); m.geometry.dispose(); }
    this.tiles.clear();
    if (this.far) { this.group.remove(this.far); this.far.geometry.dispose(); this.far = null; }
    this.farVersion = -1;
    this.across = Math.ceil((waterGrid().n - 1) / TILE);
    takeDirty();
  }

  /** The ground has been renumbered by this much, in whole tiles (world/plane.ts): what is drawn stays where it is on the ground. */
  shift(dx: number, dy: number): void {
    const T = TILE * waterGrid().cell, di = Math.round(dx / T), dj = Math.round(dy / T), A = this.across, tiles = new Map<number, THREE.Mesh | null>();
    for (const [k, m] of this.tiles) {
      const x = (k % A) - di, y = Math.floor(k / A) - dj;
      if (x < 0 || y < 0 || x >= A || y >= A) { if (m) { this.near.remove(m); m.geometry.dispose(); } continue; }
      if (m) { m.position.x -= dx; m.position.z += dy; }
      tiles.set(y * A + x, m);
    }
    this.tiles = tiles;
    if (this.far) { this.far.position.x -= dx; this.far.position.z += dy; this.farVersion = terrainVersion; }
    takeDirty();
  }

  private build(tx: number, ty: number): void {
    const key = ty * this.across + tx, old = this.tiles.get(key), grid = waterGrid(), max = grid.n - 1;
    if (old) { this.near.remove(old); old.geometry.dispose(); }
    const X = (i: number) => -MAP_HALF + i * grid.cell;
    const i0 = tx * TILE, j0 = ty * TILE, i1 = Math.min(max, (tx + 1) * TILE), j1 = Math.min(max, (ty + 1) * TILE);
    // A tile all one value whose far edges (on the next tiles) are that value too: open sea or dry land, drawn as squares.
    const t = grid.tile(tx, ty);
    const alike = typeof t === 'number' && grid.at(i1, j0) === t && grid.at(i0, j1) === t && grid.at(i1, j1) === t && grid.at(i1, (j0 + j1) >> 1) === t && grid.at((i0 + i1) >> 1, j1) === t;
    const g = alike ? uniformPatch(t, X(i0), X(j0), X(i1), X(j1)) : buildPatch(grid.at, X, i0, j0, i1, j1);
    if (!g) { this.tiles.set(key, null); return; }
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, this.material);
    this.tiles.set(key, m);
    this.near.add(m);
  }

  /** The whole map from the coarse copy, for far views. */
  private buildFar(): void {
    if (this.far) { this.group.remove(this.far); this.far.geometry.dispose(); this.far = null; }
    const { f, n, step } = coarseWater();
    const g = buildPatch((i, j) => f[j * n + i], (i) => -MAP_HALF + i * step, 0, 0, n - 1, n - 1);
    this.farVersion = terrainVersion;
    if (!g) return;
    g.computeBoundingSphere();
    this.far = new THREE.Mesh(g, this.material);
    this.group.add(this.far);
  }

  /**
   * Each frame: pick the detail for the zoom, and build the tiles coming into view (nearest the middle of
   * the screen first, for a few milliseconds). Returns true if the picture changed.
   */
  frame(view: { metresPerPixel: number; target: { x: number; y: number }; groundBounds(): { x0: number; x1: number; y0: number; y1: number } }): boolean {
    const far = view.metresPerPixel > FAR_MPP;
    let changed = this.near.visible === far;
    this.near.visible = !far;
    if (far) {
      if (this.farVersion !== terrainVersion) { this.buildFar(); changed = true; }
      if (this.far && !this.far.visible) { this.far.visible = true; changed = true; }
      return changed;
    }
    if (this.far?.visible) { this.far.visible = false; changed = true; }
    const b = view.groundBounds(), T = TILE * waterGrid().cell, pad = 100;
    const c = (v: number) => Math.max(0, Math.min(this.across - 1, Math.floor((v + MAP_HALF) / T)));
    const todo: [number, number, number][] = [];
    for (let ty = c(b.y0 - pad); ty <= c(b.y1 + pad); ty++) for (let tx = c(b.x0 - pad); tx <= c(b.x1 + pad); tx++) {
      if (this.tiles.has(ty * this.across + tx)) continue;
      todo.push([tx, ty, Math.hypot(-MAP_HALF + (tx + 0.5) * T - view.target.x, -MAP_HALF + (ty + 0.5) * T - view.target.y)]);
    }
    if (!todo.length) return changed;
    todo.sort((p, q) => p[2] - q[2]);
    const t0 = performance.now(), grid = waterGrid(), spent = () => performance.now() - t0 > BUDGET_MS;
    for (const [tx, ty] of todo) {
      // (working a tile's water out is most of the work, and it needs its neighbours' edges too: one at a time, as the budget allows)
      let ready = true;
      for (const [i, j] of [[tx, ty], [tx + 1, ty], [tx, ty + 1], [tx + 1, ty + 1]]) {
        if (i >= this.across || j >= this.across) continue;
        if (spent()) { ready = false; break; }
        grid.tile(i, j);
      }
      if (!ready) break;
      this.build(tx, ty);
      this.built.tiles++;
      if (spent()) break;
    }
    this.built.ms += performance.now() - t0;
    return true;
  }

  /** Build every tile in a box at once (a loading screen, or a test), rather than a few a frame. */
  buildAll(b: { x0: number; x1: number; y0: number; y1: number }): void {
    const T = TILE * waterGrid().cell, c = (v: number) => Math.max(0, Math.min(this.across - 1, Math.floor((v + MAP_HALF) / T)));
    for (let ty = c(b.y0); ty <= c(b.y1); ty++) for (let tx = c(b.x0); tx <= c(b.x1); tx++) if (!this.tiles.has(ty * this.across + tx)) this.build(tx, ty);
  }

  /** Redraw the tiles terraforming has touched (those built already; the rest are drawn when they come into view). Returns true if anything changed. */
  update(): boolean {
    const todo = new Set<number>();
    for (const [i0, j0, i1, j1] of takeDirty()) {
      for (let ty = Math.max(0, Math.floor((j0 - 1) / TILE)); ty <= Math.min(this.across - 1, Math.floor(j1 / TILE)); ty++)
        for (let tx = Math.max(0, Math.floor((i0 - 1) / TILE)); tx <= Math.min(this.across - 1, Math.floor(i1 / TILE)); tx++) todo.add(ty * this.across + tx);
    }
    for (const k of todo) if (this.tiles.has(k)) this.build(k % this.across, Math.floor(k / this.across));
    return todo.size > 0;
  }
}
