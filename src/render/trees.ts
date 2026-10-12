import * as THREE from 'three';
import { MAP_HALF } from '../config';
import { bez } from '../net/geometry';
import type { RoadNetwork } from '../net/network';
import { lotCorners, type Building } from '../world/buildings';
import { MeshBuilder } from './meshBuilder';
import { shadowOf } from './shadows';
import { toonMaterial } from './toon';
import { isUrbanCell } from './urban';
import { waterDepth } from '../world/water';
import { TUNNEL_RAMP } from '../net/bridges';

/**
 * RollerCoaster Tycoon-style scenery on land that isn't road or lot. As in real
 * Sun Belt suburbs, the woods survive along meandering creek greenbelts (the
 * land too wet to build on) while the rest is open grass with scattered trees
 * and the odd copse. Positions come from a hashed, jittered grid, so trees stay
 * put when the city changes. Two instanced draws plus one water mesh, rebuilt
 * only when the world changes.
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

/** Distance in metres to the nearest creek: contour lines of a smooth noise field, wiggled. */
function creekField(x: number, y: number): number {
  const f = (px: number, py: number) => valueNoise(px / 900, py / 900) + 0.1 * valueNoise(px / 140 + 17, py / 140 - 9);
  const v = f(x, y), gx = (f(x + 4, y) - v) / 4, gy = (f(x, y + 4) - v) / 4;
  const g = Math.max(1e-5, Math.hypot(gx, gy));
  return Math.min(Math.abs(v - 0.45), Math.abs(v - 0.62)) / g;
}

const WCELL = 3.5; // creek water grid
const WN = Math.ceil((MAP_HALF * 2) / WCELL);
const WATER = '#3d9fd6';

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
  /** Ground-shadow twins of the tree meshes (shown by art styles with shadows). */
  readonly shadows = new THREE.Group();
  private key = '';
  /** Every potential tree (fixed for the whole game): cell index, kind, 16-float matrix, colour. */
  private cand: { cell: Int32Array; kind: Uint8Array; mat: Float32Array; col: Float32Array; water: Int32Array } | null = null;
  private water = new THREE.Mesh(new THREE.BufferGeometry(), toonMaterial());

  private candidates() {
    if (this.cand) return this.cand;
    const cell: number[] = [], kind: number[] = [], mat: number[] = [], col: number[] = [];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), sc = new THREE.Vector3(), pos = new THREE.Vector3();
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = -MAP_HALF + (i + 0.15 + 0.7 * hash(i, j, 1)) * CELL, y = -MAP_HALF + (j + 0.15 + 0.7 * hash(i, j, 2)) * CELL;
      const wd = waterDepth(x, y);
      if (wd > -5) continue; // shore and water
      const creek = creekField(x, y), belt = 26 + 22 * valueNoise(x / 120 - 40, y / 120);
      const copse = valueNoise(x / 160, y / 160);
      // Riverbanks and lakeshores are wooded too (except the sea, which gets a beach).
      const bank = wd > -40 && x < 1150 ? 0.5 : 0;
      const p = creek < 5 ? 0 : Math.max(bank, creek < belt ? 0.6 : creek < belt + 14 ? 0.2 : copse > 0.78 ? 0.45 : 0.025);
      if (hash(i, j, 3) > p) continue;
      const k = valueNoise(x / 400 + 50, y / 400) > 0.55 ? 1 : 0; // conifer stands and broadleaf woods
      const s = 0.75 + hash(i, j, 4) * 0.6;
      q.setFromAxisAngle(up, hash(i, j, 5) * Math.PI * 2);
      m.compose(pos.set(x, 0, -y), q, sc.set(s, s * (0.9 + hash(i, j, 6) * 0.3), s));
      const h = hash(i, j, 7);
      const c = k === 0 && h < 0.06 ? AUTUMN[h < 0.03 ? 0 : 1] : GREENS[Math.floor(h * GREENS.length)];
      cell.push(j * N + i); kind.push(k); mat.push(...m.elements); col.push(c.r, c.g, c.b);
    }
    const water: number[] = [];
    for (let j = 0; j < WN; j++) for (let i = 0; i < WN; i++) {
      const x = -MAP_HALF + (i + 0.5) * WCELL, y = -MAP_HALF + (j + 0.5) * WCELL;
      if (creekField(x, y) < 2.6 + 1.2 * valueNoise(x / 90, y / 90) && waterDepth(x, y) < -2) water.push(j * WN + i);
    }
    this.cand = { cell: Int32Array.from(cell), kind: Uint8Array.from(kind), mat: Float32Array.from(mat), col: Float32Array.from(col), water: Int32Array.from(water) };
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
      for (let k = 0; k <= n; k++) {
        if (s.tunnel && k > n * 0.2 && k < n * 0.8 && n * 3 > 2 * TUNNEL_RAMP) continue; // woods grow over the bore
        const p = bez(c, k / n); mark(p.x, p.y, r);
      }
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
    this.shadows.clear();
    this.shadows.add(...this.meshes.map((m) => shadowOf(m)));
    this.buildWater(cd.water, free);
  }

  /** Creek water wherever no road or lot covers it (roads cross creeks on culverts), merged into runs. */
  private buildWater(cells: Int32Array, free: Uint8Array): void {
    const m = new MeshBuilder(), y = 0.03;
    const ok = (c: number) => {
      const i = c % WN, j = Math.floor(c / WN);
      return free[Math.floor((j * WCELL) / CELL) * N + Math.floor((i * WCELL) / CELL)] === 1;
    };
    for (let a = 0; a < cells.length;) {
      if (!ok(cells[a])) { a++; continue; }
      let b = a;
      while (b + 1 < cells.length && cells[b + 1] === cells[b] + 1 && cells[b + 1] % WN !== 0 && ok(cells[b + 1])) b++;
      const j = Math.floor(cells[a] / WN), x0 = -MAP_HALF + (cells[a] % WN) * WCELL, x1 = -MAP_HALF + ((cells[b] % WN) + 1) * WCELL;
      const y0 = -MAP_HALF + j * WCELL, y1 = y0 + WCELL;
      m.quad([x0, y, -y0], [x1, y, -y0], [x1, y, -y1], [x0, y, -y1], WATER, [0, 1, 0]);
      a = b + 1;
    }
    this.water.geometry.dispose();
    this.water.geometry = m.build();
    if (!this.water.parent) this.group.add(this.water);
  }

  get count(): number {
    return this.meshes.reduce((n, m) => n + m.count, 0);
  }
}
