import * as THREE from 'three';
import { MAP_HALF } from '../config';
import { bez } from '../net/geometry';
import type { RoadNetwork } from '../net/network';
import { lotCorners, type Building } from '../world/buildings';
import { toonMaterial } from './toon';
import { isUrbanCell } from './urban';

/**
 * RollerCoaster Tycoon-style scenery: trees fill every bit of land that isn't
 * road or lot. Positions come from a hashed, jittered grid (so trees stay put
 * when the city changes) with forest patches from value noise. Two instanced
 * draws, rebuilt only when the world changes.
 */
const CELL = 7; // metres between tree candidates
const N = Math.ceil((MAP_HALF * 2) / CELL);

const hash = (x: number, y: number, k = 0) => {
  let h = Math.imul(x * 374761393 + y * 668265263 + k * 2246822519, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

function valueNoise(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const s = (t: number) => t * t * (3 - 2 * t);
  const a = hash(xi, yi, 9), b = hash(xi + 1, yi, 9), c = hash(xi, yi + 1, 9), d = hash(xi + 1, yi + 1, 9);
  return a + (b - a) * s(xf) + (c - a) * s(yf) + (a - b - c + d) * s(xf) * s(yf);
}

// Low-poly on purpose (the outline pass does the rest): ~16 triangles a tree.
function trunk(w: number, h: number): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(w, w, h, 4, 1, true).translate(0, h / 2, 0).toNonIndexed();
}

function broadleaf(): THREE.BufferGeometry {
  const crown = new THREE.OctahedronGeometry(2.7, 0).scale(1, 0.85, 1).translate(0, 4.3, 0).toNonIndexed();
  return merge([[trunk(0.4, 2.4), [0.42, 0.29, 0.18]], [crown, [1, 1, 1]]]);
}

function conifer(): THREE.BufferGeometry {
  const cone = new THREE.ConeGeometry(2.3, 6.2, 4, 1, true).translate(0, 4.5, 0).toNonIndexed();
  return merge([[trunk(0.35, 1.6), [0.4, 0.27, 0.17]], [cone, [1, 1, 1]]]);
}

/** Merge parts into one flat-shaded geometry; part colours multiply the per-tree instance colour. */
function merge(parts: [THREE.BufferGeometry, number[]][]): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [];
  for (const [g, c] of parts) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); col.push(c[0], c[1], c[2]); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals(); // non-indexed: per-face normals, i.e. flat shading
  return g;
}

const GREENS = ['#2c8a2c', '#3f9c32', '#24793a', '#55aa3a', '#1e6a33', '#64b03d'].map((c) => new THREE.Color(c));
const AUTUMN = ['#f0a020', '#e2582a'].map((c) => new THREE.Color(c));

export class Trees {
  readonly group = new THREE.Group();
  private geos = [broadleaf(), conifer()];
  private mat = toonMaterial();
  private meshes: THREE.InstancedMesh[] = [];
  private key = '';
  /** Every potential tree (fixed for the whole game): cell index, kind, 16-float matrix, colour. */
  private cand: { cell: Int32Array; kind: Uint8Array; mat: Float32Array; col: Float32Array } | null = null;

  private candidates() {
    if (this.cand) return this.cand;
    const cell: number[] = [], kind: number[] = [], mat: number[] = [], col: number[] = [];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), sc = new THREE.Vector3(), pos = new THREE.Vector3();
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = -MAP_HALF + (i + 0.15 + 0.7 * hash(i, j, 1)) * CELL, y = -MAP_HALF + (j + 0.15 + 0.7 * hash(i, j, 2)) * CELL;
      const forest = valueNoise(x / 260, y / 260);
      const p = forest > 0.64 ? 0.55 : forest > 0.52 ? 0.16 : 0.02;
      if (hash(i, j, 3) > p) continue;
      const k = valueNoise(x / 400 + 50, y / 400) > 0.55 ? 1 : 0; // conifer stands and broadleaf woods
      const s = 0.75 + hash(i, j, 4) * 0.6;
      q.setFromAxisAngle(up, hash(i, j, 5) * Math.PI * 2);
      m.compose(pos.set(x, 0, -y), q, sc.set(s, s * (0.9 + hash(i, j, 6) * 0.3), s));
      const h = hash(i, j, 7);
      const c = k === 0 && h < 0.06 ? AUTUMN[h < 0.03 ? 0 : 1] : GREENS[Math.floor(h * GREENS.length)];
      cell.push(j * N + i); kind.push(k); mat.push(...m.elements); col.push(c.r, c.g, c.b);
    }
    this.cand = { cell: Int32Array.from(cell), kind: Uint8Array.from(kind), mat: Float32Array.from(mat), col: Float32Array.from(col) };
    return this.cand;
  }

  /** Rebuild tree cover for the current roads and lots (skipped when nothing changed). */
  update(net: RoadNetwork, buildings: Map<number, Building>, buildingVersion: number, urban?: Set<number>): void {
    const key = `${net.version}:${buildingVersion}:${buildings.size}`;
    if (key === this.key) return;
    this.key = key;
    const free = new Uint8Array(N * N).fill(1);
    const mark = (x: number, y: number, r: number) => {
      const i0 = Math.floor((x - r + MAP_HALF) / CELL), i1 = Math.floor((x + r + MAP_HALF) / CELL);
      const j0 = Math.floor((y - r + MAP_HALF) / CELL), j1 = Math.floor((y + r + MAP_HALF) / CELL);
      for (let j = Math.max(0, j0); j <= Math.min(N - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(N - 1, i1); i++) free[j * N + i] = 0;
    };
    for (const s of net.segs.values()) {
      const c = net.cubic(s), r = net.halfWidth(s) + 4;
      const n = Math.max(2, Math.ceil(Math.hypot(c.p3.x - c.p0.x, c.p3.y - c.p0.y) / 3));
      for (let k = 0; k <= n; k++) { const p = bez(c, k / n); mark(p.x, p.y, r); }
    }
    for (const b of buildings.values()) {
      const q = lotCorners(b);
      const xs = q.map((p) => p.x), ys = q.map((p) => p.y);
      // The lot's bounding box (slightly generous; a few yard trees go missing, nothing grows through a roof).
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      // Downtown lots are paved well past their edges (see the plaza in buildingMesh): no woodland there.
      const urban = b.kind === 'tower' || b.kind === 'apartments' || b.kind === 'shops';
      const r = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2 + (urban ? 12 : 2);
      mark(cx, cy, r);
    }
    const cd = this.candidates(), total = cd.cell.length;
    const counts = [0, 0];
    // Paved downtown cells count as occupied too.
    if (urban) for (let t = 0; t < total; t++) { const c = cd.cell[t], x = -MAP_HALF + ((c % N) + 0.5) * CELL, y = -MAP_HALF + (Math.floor(c / N) + 0.5) * CELL; if (isUrbanCell(urban, x, y)) free[c] = 0; }
    for (let t = 0; t < total; t++) if (free[cd.cell[t]]) counts[cd.kind[t]]++;
    for (const m of this.meshes) { this.group.remove(m); m.dispose(); }
    this.meshes = [0, 1].map((k) => {
      const m = new THREE.InstancedMesh(this.geos[k], this.mat, Math.max(1, counts[k]));
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, counts[k]) * 3), 3);
      m.count = counts[k];
      m.frustumCulled = false;
      return m;
    });
    const fill = [0, 0];
    for (let t = 0; t < total; t++) {
      if (!free[cd.cell[t]]) continue;
      const k = cd.kind[t], i = fill[k]++, m = this.meshes[k];
      (m.instanceMatrix.array as Float32Array).set(cd.mat.subarray(t * 16, t * 16 + 16), i * 16);
      (m.instanceColor!.array as Float32Array).set(cd.col.subarray(t * 3, t * 3 + 3), i * 3);
    }
    this.group.add(...this.meshes);
  }

  get count(): number {
    return this.meshes.reduce((n, m) => n + m.count, 0);
  }
}
