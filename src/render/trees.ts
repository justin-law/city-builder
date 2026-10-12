import * as THREE from 'three';
import { MAP_HALF } from '../config';
import { bez } from '../net/geometry';
import type { RoadNetwork } from '../net/network';
import { lotCorners, type Building } from '../world/buildings';
import { MeshBuilder } from './meshBuilder';
import { blob, cone, trunk, type Emit } from './foliage';
import { shadowOf } from './shadows';
import { toonMaterial } from './toon';
import { isUrbanCell } from './urban';
import { waterDepth } from '../world/water';
import { TUNNEL_RAMP } from '../net/bridges';

/**
 * Scenery on land that isn't road or lot. As in real Sun Belt suburbs, the
 * woods survive along meandering creek greenbelts (the land too wet to build
 * on) while the rest is open grass with scattered trees and the odd copse.
 * Positions come from a hashed, jittered grid, so trees stay put when the city
 * changes.
 *
 * Two levels of detail. Zoomed out, every tree is a dozen triangles in three
 * instanced draws. Zoomed in, the map is cut into tiles of fuller trees and
 * only the tiles in view are drawn; a tile is rebuilt only when its own trees
 * change.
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

const TILE = 500; // metres: near-view trees are grouped (and culled) by tile
const TN = Math.ceil((MAP_HALF * 2) / TILE);
const KINDS = 3; // 0 = spreading broadleaf, 1 = conifer, 2 = tall broadleaf

const BARK = new THREE.Color('#7d5c3e');

/**
 * Flat-shaded geometry from triangles. Leaf colours are brightnesses that multiply
 * the tree's own (instance) colour; the trunk keeps its bark colour (see the toon shader).
 */
function treeGeometry(build: (leaf: Emit, bark: Emit) => void): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [];
  const put = (own: boolean): Emit => (a, b, c, shade) => {
    for (const q of [a, b, c]) {
      pos.push(q[0], q[1], q[2]);
      if (own) col.push(2 + BARK.r * shade, 2 + BARK.g * shade, 2 + BARK.b * shade); else col.push(shade, shade, shade);
    }
  };
  build(put(false), put(true));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals(); // non-indexed: per-face normals, i.e. flat shading
  return g;
}

/** The trees seen up close: a few leafy blobs or tiers each, 30 to 70 triangles. */
function fullTrees(): THREE.BufferGeometry[] {
  return [
    treeGeometry((leaf, bark) => {
      trunk(0, 0, 0.45, 0.3, 2.8, 5, bark);
      blob(0, 4.7, 0, 2.7, 0.86, 11, leaf);
      blob(1.5, 4.2, 0.7, 1.8, 0.9, 12, leaf);
      blob(-0.9, 6.0, -0.6, 1.75, 0.9, 13, leaf);
    }),
    treeGeometry((leaf, bark) => {
      trunk(0, 0, 0.36, 0.28, 1.6, 5, bark);
      const tier: Emit = (a, b, c) => leaf(a, b, c, 0.8 + 0.04 * a[1]); // lower tiers sit in the shade of the ones above
      cone(0, 0, 2.5, 1.2, 4.3, 7, 0.2, tier);
      cone(0, 0, 1.95, 3.1, 6.0, 7, 0.65, tier);
      cone(0, 0, 1.35, 4.9, 7.9, 7, 0.1, tier);
    }),
    treeGeometry((leaf, bark) => {
      trunk(0, 0, 0.4, 0.28, 2.6, 5, bark);
      blob(0, 4.3, 0, 2.3, 1.1, 21, leaf);
      blob(0.35, 6.5, 0.25, 1.7, 1.15, 22, leaf);
      blob(-1.1, 3.6, 0.8, 1.4, 0.9, 23, leaf);
    }),
  ];
}

/** The same trees from far away: one shape each, about a dozen triangles. */
function simpleTrees(): THREE.BufferGeometry[] {
  const crown = (y: number, r: number, h: number): ((leaf: Emit) => void) => (leaf) => {
    const g = new THREE.OctahedronGeometry(1, 0).scale(r, h, r).translate(0, y, 0).toNonIndexed().attributes.position;
    for (let i = 0; i < g.count; i += 3) {
      const v = [0, 1, 2].map((k) => [g.getX(i + k), g.getY(i + k), g.getZ(i + k)]);
      leaf(v[0], v[1], v[2], 0.95 + 0.1 * Math.sign((v[0][1] + v[1][1] + v[2][1]) / 3 - y));
    }
  };
  return [
    treeGeometry((leaf, bark) => { trunk(0, 0, 0.45, 0.3, 2.8, 3, bark); crown(4.9, 3, 2.6)(leaf); }),
    treeGeometry((leaf, bark) => { trunk(0, 0, 0.36, 0.28, 1.6, 3, bark); cone(0, 0, 2.3, 1.3, 7.8, 5, 0.2, (a, b, c) => leaf(a, b, c, 0.95)); }),
    treeGeometry((leaf, bark) => { trunk(0, 0, 0.4, 0.28, 2.6, 3, bark); crown(5.3, 2.4, 3)(leaf); }),
  ];
}

const GREENS = ['#3a8a35', '#4a9a3b', '#2c7a40', '#5ea544', '#286b3a', '#6fae49'].map((c) => new THREE.Color(c));
const AUTUMN = ['#e8a23a', '#d9623a'].map((c) => new THREE.Color(c));

interface Tile { sig: number; meshes: THREE.InstancedMesh[]; shadows: THREE.Mesh[] }

export class Trees {
  readonly group = new THREE.Group();
  /** Ground-shadow twins of the tree meshes. */
  readonly shadows = new THREE.Group();
  private full = fullTrees();
  private simple = simpleTrees();
  private mat = toonMaterial();
  // Far view: every tree, in one mesh per kind. Near view: tiles of fuller trees.
  private far = new THREE.Group();
  private farShadows = new THREE.Group();
  private near = new THREE.Group();
  private nearShadows = new THREE.Group();
  private meshes: THREE.InstancedMesh[] = [];
  private tiles: (Tile | undefined)[] = [];
  private key = '';
  /** Every potential tree (fixed for the whole game): cell index, kind, 16-float matrix, colour; and which trees each tile holds. */
  private cand: { cell: Int32Array; kind: Uint8Array; mat: Float32Array; col: Float32Array; water: Int32Array; tiles: Int32Array[] } | null = null;
  private water = new THREE.Mesh(new THREE.BufferGeometry(), toonMaterial());

  constructor() {
    this.group.add(this.far, this.near);
    this.shadows.add(this.farShadows, this.nearShadows);
    this.setNear(false);
  }

  /** Show the fuller trees (when zoomed in) or the simple ones. */
  setNear(near: boolean): boolean {
    if (this.near.visible === near) return false;
    this.near.visible = this.nearShadows.visible = near;
    this.far.visible = this.farShadows.visible = !near;
    return true;
  }

  private candidates() {
    if (this.cand) return this.cand;
    const cell: number[] = [], kind: number[] = [], mat: number[] = [], col: number[] = [];
    const tiles: number[][] = Array.from({ length: TN * TN }, () => []);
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
      // Conifer stands and broadleaf woods; a third of the broadleaves are the tall kind.
      const k = valueNoise(x / 400 + 50, y / 400) > 0.55 ? 1 : hash(i, j, 8) < 0.35 ? 2 : 0;
      const s = 0.75 + hash(i, j, 4) * 0.6;
      q.setFromAxisAngle(up, hash(i, j, 5) * Math.PI * 2);
      m.compose(pos.set(x, 0, -y), q, sc.set(s, s * (0.9 + hash(i, j, 6) * 0.3), s));
      const h = hash(i, j, 7);
      const c = k !== 1 && h < 0.06 ? AUTUMN[h < 0.03 ? 0 : 1] : GREENS[Math.floor(h * GREENS.length)];
      tiles[Math.min(TN - 1, Math.floor((y + MAP_HALF) / TILE)) * TN + Math.min(TN - 1, Math.floor((x + MAP_HALF) / TILE))].push(cell.length);
      cell.push(j * N + i); kind.push(k); mat.push(...m.elements); col.push(c.r, c.g, c.b);
    }
    const water: number[] = [];
    for (let j = 0; j < WN; j++) for (let i = 0; i < WN; i++) {
      const x = -MAP_HALF + (i + 0.5) * WCELL, y = -MAP_HALF + (j + 0.5) * WCELL;
      if (creekField(x, y) < 2.6 + 1.2 * valueNoise(x / 90, y / 90) && waterDepth(x, y) < -2) water.push(j * WN + i);
    }
    this.cand = { cell: Int32Array.from(cell), kind: Uint8Array.from(kind), mat: Float32Array.from(mat), col: Float32Array.from(col), water: Int32Array.from(water), tiles: tiles.map((t) => Int32Array.from(t)) };
    return this.cand;
  }

  /** Instanced meshes (one per kind of tree) for the given trees, with their shadow twins. */
  private build(geos: THREE.BufferGeometry[], trees: ArrayLike<number>, culled: boolean): { meshes: THREE.InstancedMesh[]; shadows: THREE.Mesh[] } {
    const cd = this.candidates(), counts = new Array<number>(KINDS).fill(0);
    for (let t = 0; t < trees.length; t++) counts[cd.kind[trees[t]]]++;
    const meshes = geos.map((g, k) => {
      const m = new THREE.InstancedMesh(g, this.mat, Math.max(1, counts[k]));
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, counts[k]) * 3), 3);
      m.count = 0;
      m.frustumCulled = culled;
      return m;
    });
    for (let t = 0; t < trees.length; t++) {
      const c = trees[t], m = meshes[cd.kind[c]], i = m.count++;
      (m.instanceMatrix.array as Float32Array).set(cd.mat.subarray(c * 16, c * 16 + 16), i * 16);
      (m.instanceColor!.array as Float32Array).set(cd.col.subarray(c * 3, c * 3 + 3), i * 3);
    }
    const used = meshes.filter((m) => m.count > 0);
    const shadows = used.map((m) => {
      const s = shadowOf(m) as THREE.InstancedMesh;
      if (culled) {
        // A tile is skipped when off screen; its shadows reach a little further than its trees.
        m.computeBoundingSphere();
        s.boundingSphere = m.boundingSphere!.clone();
        s.boundingSphere.radius += 25;
        s.frustumCulled = true;
      }
      return s;
    });
    return { meshes: used, shadows };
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
    // Paved downtown cells count as occupied too.
    if (urban) for (let t = 0; t < total; t++) { const c = cd.cell[t], x = -MAP_HALF + ((c % N) + 0.5) * CELL, y = -MAP_HALF + (Math.floor(c / N) + 0.5) * CELL; if (isUrbanCell(urban, x, y)) free[c] = 0; }

    // Far view: every standing tree.
    const all: number[] = [];
    for (let t = 0; t < total; t++) if (free[cd.cell[t]]) all.push(t);
    for (const m of this.meshes) m.dispose();
    const far = this.build(this.simple, all, false);
    this.meshes = far.meshes;
    this.far.clear();
    this.farShadows.clear();
    if (far.meshes.length) { this.far.add(...far.meshes); this.farShadows.add(...far.shadows); }

    // Near view: only the tiles whose trees changed.
    cd.tiles.forEach((list, ti) => {
      const standing: number[] = [];
      let sig = 17;
      for (let k = 0; k < list.length; k++) if (free[cd.cell[list[k]]]) { standing.push(list[k]); sig = (Math.imul(sig, 31) + list[k]) | 0; }
      const old = this.tiles[ti];
      if (old && old.sig === sig) return;
      if (old) {
        for (const m of old.meshes) { this.near.remove(m); m.dispose(); }
        for (const s of old.shadows) this.nearShadows.remove(s);
      }
      const t = this.build(this.full, standing, true);
      this.tiles[ti] = { sig, ...t };
      if (t.meshes.length) { this.near.add(...t.meshes); this.nearShadows.add(...t.shadows); }
    });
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
