import * as THREE from 'three';
import { FAR_LAYER } from '../render/view';
import { LOOK, MUTE_GLSL } from '../render/toon';
import { HIGHWAY, type OverviewLod } from '../world/overview';
import { cellNamed, ROUND, type PlaneCell, type PlaneWindow } from '../world/plane';

/** The map's own road colours, in linear colour (render/roadMesh.ts). */
const ROAD = new THREE.Color('#4a4e5c'), MOTORWAY = new THREE.Color('#424655');
/** How wide each class is drawn, in CSS pixels, and how strongly: a street thinner than a pixel is as good as fainter. */
const WIDTH = [2.4, 1.5, 1], STRENGTH = [1, 0.95, 0.6];

/** How many of them to keep to hand for the map and the globe to share. */
const KEEP_PICTURES = 24;

/** A cell there is something to show of from far off. `rev`: of its roads, if it has any; `real`: of its picture. `noWater`: the picture has none yet (server/paintJob.ts). */
export interface CellEntry { id: string; cell: PlaneCell; rev: string; real: string; built: boolean; city: { x: number; y: number; area: number } | null; noWater?: boolean }

/** Which cells have an overview, and each one's levels as they are fetched. Shared by the map and the globe. */
export class Overviews {
  private index: CellEntry[] = [];
  private pictures = new Map<string, { rev: string; at: Promise<ImageBitmap | null> }>();
  private loaded = new Map<string, { rev: string; at: Promise<OverviewLod | null> }>();
  private indexAt = -Infinity;
  private asking = false;
  /** What has been fetched and how long it took to make meshes of, for the figures. */
  readonly stats = { bytes: 0, requests: 0, meshMs: 0, meshes: 0, tris: 0 };

  constructor(private readonly api: string) {}

  /** The cells to draw; looks again every so often, only as long as they are being drawn. */
  cells(): CellEntry[] {
    if (performance.now() - this.indexAt > 45000 && !this.asking) {
      this.asking = true;
      void fetch(`${this.api}/api/overview`).then((r) => (r.ok ? r.json() as Promise<Omit<CellEntry, 'cell'>[]> : [])).then((list) => {
        this.index = list.map((e) => ({ ...e, cell: cellNamed(e.id)! })).filter((e) => e.cell);
      }).catch(() => {}).finally(() => { this.asking = false; this.indexAt = performance.now(); });
    }
    return this.index;
  }

  /** A size of a cell's picture, once for the map and the globe between them. */
  picture(id: string, rev: string, lod: number): Promise<ImageBitmap | null> {
    const key = `${id}/${lod}`, had = this.pictures.get(key);
    if (had && had.rev === rev) return had.at;
    const at = fetch(`${this.api}/api/real/${id}?lod=${lod}`).then(async (r) => {
      if (!r.ok) return null;
      const blob = await r.blob();
      this.stats.bytes += blob.size;
      this.stats.requests++;
      return createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    }).catch(() => null);
    this.pictures.delete(key);
    this.pictures.set(key, { rev, at });
    if (this.pictures.size > KEEP_PICTURES) this.pictures.delete(this.pictures.keys().next().value as string);
    return at;
  }

  /** A level of a cell, once. */
  lod(id: string, rev: string, lod: number): Promise<OverviewLod | null> {
    const key = `${id}/${lod}`, had = this.loaded.get(key);
    if (had && had.rev === rev) return had.at;
    const at = fetch(`${this.api}/api/overview/${id}?lod=${lod}`).then(async (r) => {
      if (!r.ok) return null;
      const text = await r.text();
      this.stats.bytes += text.length;
      this.stats.requests++;
      return JSON.parse(text) as OverviewLod;
    }).catch(() => null);
    this.loaded.set(key, { rev, at });
    return at;
  }
}

type Vec3 = readonly [number, number, number];

/**
 * One merged mesh of a cell's roads, widest last. `place` puts a point (plane metres from the cell's
 * middle) in the mesh's own coordinates, and `up` is the way out of the ground there: a line's width comes from these in the vertex shader, in
 * pixels, whatever the zoom.
 */
export function overviewGeometry(o: OverviewLod, place: (x: number, y: number) => Vec3, up: (p: Vec3) => Vec3): THREE.BufferGeometry {
  const pos: number[] = [], side: number[] = [], width: number[] = [], colour: number[] = [], alpha: number[] = [], index: number[] = [];
  const vertex = (p: Vec3, s: Vec3, w: number, c: THREE.Color, a: number) => { pos.push(p[0], p[1], p[2]); side.push(s[0], s[1], s[2]); width.push(w); colour.push(c.r, c.g, c.b); alpha.push(a); };
  // ---- roads: streets first, so that the bigger roads lie over them
  const lines = o.roads.slice().sort((a, b) => b[0] - a[0]);
  for (const l of lines) {
    const cls = l[0], pts: Vec3[] = [];
    let x = 0, y = 0;
    for (let i = 1; i < l.length; i += 2) { x += l[i]; y += l[i + 1]; pts.push(place(x * o.q, y * o.q)); }
    const first = pos.length / 3, c = cls === HIGHWAY ? MOTORWAY : ROAD, w = WIDTH[cls] ?? 1, a = STRENGTH[cls] ?? 1;
    pts.forEach((p, i) => {
      const from = pts[Math.max(0, i - 1)], to = pts[Math.min(pts.length - 1, i + 1)], u = up(p), dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
      let s: Vec3 = [u[1] * dz - u[2] * dy, u[2] * dx - u[0] * dz, u[0] * dy - u[1] * dx];
      const m = Math.hypot(s[0], s[1], s[2]) || 1;
      s = [s[0] / m, s[1] / m, s[2] / m];
      vertex(p, s, w, c, a);
      vertex(p, [-s[0], -s[1], -s[2]], w, c, a);
      if (i) { const f = first + (i - 1) * 2; index.push(f, f + 1, f + 2, f + 1, f + 3, f + 2); }
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aSide', new THREE.BufferAttribute(new Float32Array(side), 3));
  g.setAttribute('aWidth', new THREE.BufferAttribute(new Float32Array(width), 1));
  g.setAttribute('aColour', new THREE.BufferAttribute(new Float32Array(colour), 3));
  g.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(alpha), 1));
  g.setIndex(index);
  return g;
}

const VERT = /* glsl */ `
  attribute vec3 aSide, aColour; attribute float aWidth, aAlpha; uniform float uPerPx;
  varying vec3 vC; varying float vA;
  void main() {
    vC = aColour; vA = aAlpha;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position + aSide * aWidth * 0.5 * uPerPx, 1.0);
  }`;
const FRAG = /* glsl */ `
  uniform vec3 uToneTop; uniform float uAlpha;
  ${MUTE_GLSL}
  varying vec3 vC; varying float vA;
  void main() { gl_FragColor = vec4(mute(vC * uToneTop), vA * uAlpha); }`;

/** Between these zooms (half height, metres): the overview comes in over the detailed city, and hands from its first level to its second. */
export const IN_FROM = 9000, IN_AT = 15000;
const NEXT_FROM = 24000, NEXT_AT = 34000;
const KEEP = 8;

interface Held { key: string; rev: string; lod: number; cell: PlaneCell; mesh: THREE.Mesh | null; going: boolean; used: number }

/**
 * The cells that have been built, from far off, on the map. The window's own roads stop being drawn at 16 km of half height (View.groundOnlyFrom);
 * these have faded in by then, in the same places and colours, and they go on past the window's edge. Costs one draw call per cell in view.
 */
export class FarRoads {
  readonly group = new THREE.Group();
  private held = new Map<string, Held>();
  private clock = 0;
  private materials = [0, 1].map(() => new THREE.ShaderMaterial({
    uniforms: { uPerPx: { value: 1 }, uAlpha: { value: 0 }, uToneTop: LOOK.uToneTop, uMute: LOOK.uMute },
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthTest: false, depthWrite: false,
    // (the picture's alpha is the shadow mask: nothing here may touch it)
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  }));
  private was = [0, 0];

  constructor(private readonly store: Overviews) {}

  /** Each frame. `view`: the box on screen, in the window's metres. Returns whether the picture changed. */
  frame(view: { x0: number; x1: number; y0: number; y1: number }, zoom: number, mpp: number, w: PlaneWindow): boolean {
    this.clock++;
    let changed = false;
    const next = THREE.MathUtils.smoothstep(zoom, NEXT_FROM, NEXT_AT), first = THREE.MathUtils.smoothstep(zoom, IN_FROM, IN_AT) * (1 - next), alphas = [first, next];
    this.materials.forEach((m, lod) => {
      m.uniforms.uAlpha.value = alphas[lod];
      m.uniforms.uPerPx.value = mpp / w.k;
      if (this.was[lod] !== alphas[lod]) { this.was[lod] = alphas[lod]; changed = true; }
    });
    const off = alphas[0] === 0 && alphas[1] === 0;
    this.group.visible = !off;
    if (off) return changed;
    const x0 = w.x + view.x0 / w.k, x1 = w.x + view.x1 / w.k, y0 = w.y + view.y0 / w.k, y1 = w.y + view.y1 / w.k;
    for (const e of this.store.cells()) {
      if (!e.rev) continue;
      const half = e.cell.half / e.cell.k;
      let dx = e.cell.x - (x0 + x1) / 2;
      dx -= Math.round(dx / ROUND) * ROUND;
      const seen = Math.abs(dx) < (x1 - x0) / 2 + half && e.cell.y > y0 - half && e.cell.y < y1 + half;
      for (const lod of [0, 1]) {
        if (!seen || alphas[lod] === 0) continue;
        const h = this.get(e, lod);
        h.used = this.clock;
        if (h.mesh) {
          if (!h.mesh.visible) { h.mesh.visible = true; changed = true; }
          const cx = ((x0 + x1) / 2 + dx - w.x) * w.k, cy = (e.cell.y - w.y) * w.k;
          h.mesh.position.set(cx, 0.02, -cy);
          h.mesh.scale.set(w.k, 1, w.k);
          h.mesh.updateMatrixWorld();
        }
      }
    }
    for (const h of this.held.values()) if (h.used !== this.clock && h.mesh?.visible) { h.mesh.visible = false; changed = true; }
    if (this.fresh) { this.fresh = false; changed = true; }
    if (this.held.size > KEEP) {
      const old = [...this.held.values()].filter((h) => h.used !== this.clock && !h.going).sort((a, b) => a.used - b.used);
      for (const h of old.slice(0, this.held.size - KEEP)) this.drop(h);
    }
    return changed;
  }
  private fresh = false;

  private get(e: CellEntry, lod: number): Held {
    const key = `${e.id}/${lod}`;
    let h = this.held.get(key);
    if (h && h.rev !== e.rev && !h.going) { this.drop(h); h = undefined; }
    if (h) return h;
    const made: Held = { key, rev: e.rev, lod, cell: e.cell, mesh: null, going: true, used: this.clock };
    this.held.set(key, made);
    void this.store.lod(e.id, e.rev, lod).then((o) => {
      made.going = false;
      if (!o || this.held.get(key) !== made) return;
      const t0 = performance.now(), g = overviewGeometry(o, (x, y) => [x, 0, -y], () => [0, 1, 0]);
      this.store.stats.meshMs += performance.now() - t0;
      this.store.stats.meshes++;
      this.store.stats.tris += (g.index?.count ?? 0) / 3;
      made.mesh = new THREE.Mesh(g, this.materials[lod]);
      made.mesh.frustumCulled = false;
      made.mesh.visible = false;
      made.mesh.renderOrder = lod;
      made.mesh.layers.enable(FAR_LAYER);
      this.group.add(made.mesh);
      this.fresh = true;
    });
    return made;
  }

  private drop(h: Held): void {
    if (h.mesh) { this.group.remove(h.mesh); h.mesh.geometry.dispose(); }
    this.held.delete(h.key);
  }

  /** Draw calls and triangles on show, for the figures. */
  get shown(): { calls: number; tris: number } {
    let calls = 0, tris = 0;
    for (const h of this.held.values()) if (h.mesh?.visible) { calls++; tris += (h.mesh.geometry.index?.count ?? 0) / 3; }
    return { calls, tris };
  }
}
