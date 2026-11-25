import * as THREE from 'three';
import { COVER_GLSL, coverUniforms, IN_REAL_GLSL, newRealBoxes, realBoxesIn } from '../lowres/colours';
import { furthestFirst, MAX_TEXTURES, MOST_IN_VIEW, tilesAt, TILE_PX, type LowRes } from '../lowres/lowRes';
import { loadGroundWorld } from '../render/groundWorld';
import { GRASS_MEAN, GROUND_WORLD_GLSL, GROUND_WORLD_UNIFORMS, LOOK, MUTE_GLSL } from '../render/toon';
import { FOV } from './globeView';
import { fromSphere, toSphere, type Vec3 } from './globeMath';
import { FLAT_GLSL, FLAT_UNIFORMS } from './globeFlat';

type Uniforms = Record<string, { value: unknown }>;

const EARTH_R = 6371008, ROUND_M = 40075016;
/** How many tiles of the coarsest zoom always lie under the rest: the whole Earth, at once. */
const BASE_Z = 1;
const LAT_MAX = 85.05;

/** GLSL: the map's final pass, for a colour on the globe (render/toon.ts). */
export const GRADE_GLSL = /* glsl */ `
  uniform vec3 uHazeColor; uniform vec2 uRes; uniform float uSat, uContrast, uBright, uHaze, uVignette;
  vec3 graded(vec3 c) {
    c = pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    c = mix(vec3(l), c, uSat);
    c = clamp((c - 0.5) * uContrast + 0.5 + uBright, 0.0, 1.0);
    c = mix(c, uHazeColor, uHaze * 0.198);
    return c * (1.0 - uVignette * smoothstep(0.3, 0.8, distance(gl_FragCoord.xy / uRes, vec2(0.5))));
  }`;
export const GRADE_UNIFORMS = (post: Uniforms): Uniforms => ({ uSat: post.uSat, uContrast: post.uContrast, uBright: post.uBright, uHaze: post.uHaze, uHazeColor: post.uHazeColor, uVignette: post.uVignette });

const VERT = /* glsl */ `
  attribute vec2 aEarth; varying vec2 vUv; varying vec2 vEarth; varying float vFace;
  ${FLAT_GLSL}
  void main() {
    vUv = uv; vEarth = aEarth;
    vec4 mv = modelViewMatrix * vec4(onGlobe(position), 1.0);
    vFace = dot(normalize(normalMatrix * position), normalize(-mv.xyz));
    gl_Position = projectionMatrix * mv;
  }`;
// (the same sums as the map: its grass and water, its light and its final pass (render/toon.ts), so nothing changes at the handover)
const FRAG = /* glsl */ `
  uniform sampler2D tMap, tEarth; uniform vec3 uWater, uGrass, uToneTop;
  uniform float uRelief;
  ${MUTE_GLSL}
  ${GRADE_GLSL}
  ${COVER_GLSL}
  ${IN_REAL_GLSL}
  ${GROUND_WORLD_GLSL}
  varying vec2 vUv; varying vec2 vEarth; varying float vFace;
  void main() {
    vec3 t = texture2D(tMap, vUv).rgb;
    if (inReal(vUv)) t.r = 0.0;
    vec4 cover = coverOf(t);
    // (the Earth's own ground, as the map draws it at every zoom (render/toon.ts groundAtLL); not the tiles' woods and sand over it, or it would change as they come)
    float landShare;
    vec3 ground = uGroundWorldOn > 0.5 ? groundFar(vEarth, landShare) * uToneTop : uGrass;
    vec3 land = mix(ground, cover.rgb * uToneTop, cover.a * (1.0 - uGroundWorldOn));
    // (from high up, the lie of the land from the picture of the Earth, if the Earth's ground hasn't come: none of it by the time this is the map)
    if (uRelief > 0.0 && uGroundWorldOn < 0.5) land = mix(land, pow(texture2D(tEarth, vEarth).rgb, vec3(2.2)) * uToneTop, uRelief);
    vec3 c = graded(mute(mix(land, uWater * uToneTop, t.r)));
    float rim = 1.0 - clamp(vFace, 0.0, 1.0), rim3 = rim * rim * rim;
    gl_FragColor = vec4(mix(c * (1.0 - 0.3 * rim3), vec3(0.45, 0.68, 0.98), rim3 * 0.55), 1.0);
  }`;

const tileLat = (y: number, n: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;

/** A tile's piece of the sphere, its rows straight in Mercator so that the picture lies true on it. */
function patch(z: number, x: number, y: number): THREE.BufferGeometry {
  const n = tilesAt(z), k = z <= 3 ? 32 : z <= 6 ? 16 : 8, pos = new Float32Array((k + 1) * (k + 1) * 3), uv = new Float32Array((k + 1) * (k + 1) * 2), earth = new Float32Array((k + 1) * (k + 1) * 2), index: number[] = [];
  for (let j = 0; j <= k; j++) for (let i = 0; i <= k; i++) {
    const lon = ((x + i / k) / n) * 360 - 180, lat = tileLat(y + j / k, n), at = j * (k + 1) + i;
    pos.set(toSphere({ lat, lon }), at * 3);
    uv.set([i / k, j / k], at * 2);
    earth.set([(lon + 180) / 360, (lat + 90) / 180], at * 2);
    if (i < k && j < k) index.push(at, at + k + 1, at + 1, at + 1, at + k + 1, at + k + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aEarth', new THREE.BufferAttribute(earth, 2));
  g.setIndex(index);
  return g;
}

interface Tile { key: string; z: number; x: number; y: number; mesh: THREE.Mesh | null; tex: THREE.Texture | null; going: boolean; dead: boolean; used: number; real?: THREE.Vector4[] }

/**
 * The same tiles as the map's, draped on the sphere: sharp at every height, in the map's colours. It has its own drawing context, so it
 * makes its own textures, from the pictures the map's context was given.
 */
export class GlobeTiles {
  private tiles = new Map<string, Tile>();
  private going = 0;
  private clock = 0;
  private shared: Uniforms;
  /** Tiles wanted in the last frame that haven't come. */
  missing = 0;
  /** The drawing's size in pixels, shared with what else draws with the final pass. */
  get resolution(): THREE.Vector2 { return this.shared.uRes.value as THREE.Vector2; }
  /** How many textures this context holds. */
  get held(): number { let n = 0; for (const t of this.tiles.values()) if (t.tex) n++; return n; }
  constructor(private scene: THREE.Scene, private low: LowRes, post: Uniforms, private kick: () => void, private anisotropy: number) {
    this.shared = {
      ...coverUniforms(), uToneTop: LOOK.uToneTop, uMute: LOOK.uMute,
      uGrass: { value: GRASS_MEAN().multiply(LOOK.uToneTop.value) }, ...GRADE_UNIFORMS(post),
      uRes: { value: new THREE.Vector2(1, 1) }, uRelief: { value: 0 }, tEarth: { value: null }, ...FLAT_UNIFORMS, ...GROUND_WORLD_UNIFORMS,
    };
    void loadGroundWorld().then((ok) => { if (ok) this.kick(); });
  }

  /** Boxes of the plane with a real cell's picture in them: the tiles' own water keeps out. */
  setReal(boxes: { x0: number; y0: number; x1: number; y1: number }[]): void {
    this.realBoxes = boxes;
    for (const t of this.tiles.values()) if (t.real) realBoxesIn(t.z, t.x, t.y, boxes, t.real);
  }
  private realBoxes: { x0: number; y0: number; x1: number; y1: number }[] = [];

  /** The picture of the Earth, for the lie of the land from high up. */
  setEarth(t: THREE.Texture): void { this.shared.tEarth.value = t; }

  private get(z: number, x: number, y: number): Tile {
    const key = `${z}/${x}/${y}`;
    return this.tiles.get(key) ?? this.tiles.set(key, { key, z, x, y, mesh: null, tex: null, going: false, dead: false, used: 0 }).get(key)!;
  }

  private fetch(t: Tile): void {
    t.going = true;
    this.going++;
    void this.low.tile(t.z, t.x, t.y).then((image) => {
      this.going--;
      t.going = false;
      if (!image) { t.dead = true; setTimeout(() => { t.dead = false; }, 20000); this.kick(); return; }
      if (!this.tiles.has(t.key)) return;
      const tex = new THREE.Texture(image as unknown as HTMLImageElement);
      tex.colorSpace = THREE.NoColorSpace;
      tex.flipY = false; // (a picture of this kind comes as it is, whatever it is told: see the patch's uv)
      tex.anisotropy = this.anisotropy;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.generateMipmaps = true;
      tex.needsUpdate = true;
      t.tex = tex;
      t.real = newRealBoxes();
      realBoxesIn(t.z, t.x, t.y, this.realBoxes, t.real);
      t.mesh = new THREE.Mesh(patch(t.z, t.x, t.y), new THREE.ShaderMaterial({ uniforms: { ...this.shared, uReal: { value: t.real }, tMap: { value: tex } }, vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false }));
      t.mesh.frustumCulled = false;
      t.mesh.renderOrder = 1 + t.z * 0.001;
      t.mesh.visible = false;
      this.scene.add(t.mesh);
      this.kick();
    });
  }

  /** Which tiles of a zoom are on screen, from the points of the Earth drawn under a grid over it. */
  private seen(grid: readonly Vec3[], z: number): Set<number> | null {
    const n = tilesAt(z), out = new Set<number>();
    for (const p of grid) {
      const g = fromSphere(p);
      if (Math.abs(g.lat) > LAT_MAX) continue;
      const x = Math.floor(((g.lon + 180) / 360) * n), y = Math.floor(((1 - Math.log(Math.tan(Math.PI / 4 + (g.lat * Math.PI) / 360)) / Math.PI) / 2) * n);
      // (the samples are closer than a tile is wide, except near the rim, where low zooms show)
      const by = z <= 4 ? 1 : 0;
      for (let dy = -by; dy <= by; dy++) for (let dx = -by; dx <= by; dx++) {
        const yy = y + dy;
        if (yy >= 0 && yy < n) out.add(yy * n + ((x + dx + n) % n));
      }
      if (out.size > MOST_IN_VIEW) return null;
    }
    return out;
  }

  /** Each frame: the tiles this view needs, and until they come the coarser ones there are. */
  frame(under: (sx: number, sy: number) => Vec3 | null, dir: Vec3, alt: number, w: number, h: number, dpr: number): void {
    (this.shared.uRes.value as THREE.Vector2).set(w * dpr, h * dpr);
    this.shared.uRelief.value = 0.35 * THREE.MathUtils.smoothstep(alt, 0.12, 0.6);
    this.clock++;
    const lat = fromSphere(dir).lat, mpp = (2 * alt * EARTH_R * Math.tan((FOV * Math.PI) / 360)) / h;
    const ideal = Math.log2((ROUND_M * Math.max(0.1, Math.cos((lat * Math.PI) / 180))) / (TILE_PX * (mpp / Math.min(2, window.devicePixelRatio || 1))));
    // (as the map chooses, close to the ground; it is the same tile, already to hand, at the handover)
    let z = Math.max(BASE_Z, Math.min(12, alt < 0.15 ? Math.ceil(ideal) : Math.floor(ideal + 0.7)));
    // (the points of the Earth drawn under a grid over the screen: the same for every zoom tried)
    const grid: Vec3[] = [];
    for (let a = 0; a <= 16; a++) for (let b = 0; b <= 16; b++) { const p = under((a / 16) * w, (b / 16) * h); if (p) grid.push(p); }
    let seen = this.seen(grid, z);
    while (!seen && z > BASE_Z) seen = this.seen(grid, --z);
    const shown = new Set<Tile>(), n = tilesAt(z);
    this.missing = 0;
    const base = tilesAt(BASE_Z);
    for (let y = 0; y < base; y++) for (let x = 0; x < base; x++) {
      const t = this.get(BASE_Z, x, y);
      t.used = this.clock;
      if (t.mesh) shown.add(t); else if (!t.going && !t.dead) this.fetch(t);
    }
    for (const k of seen ?? []) {
      const x = k % n, y = Math.floor(k / n), t = this.get(z, x, y);
      t.used = this.clock;
      if (t.mesh) { shown.add(t); continue; }
      if (t.dead) continue;
      this.missing++;
      if (!t.going && this.going < 8) this.fetch(t);
      for (let up = 1; z - up > BASE_Z; up++) {
        const a = this.tiles.get(`${z - up}/${x >> up}/${y >> up}`);
        if (a?.mesh) { a.used = this.clock; shown.add(a); break; }
      }
    }
    for (const t of this.tiles.values()) if (t.mesh) t.mesh.visible = shown.has(t);
    const u = (fromSphere(dir).lon + 180) / 360, v = (1 - Math.log(Math.tan(Math.PI / 4 + (Math.max(-LAT_MAX, Math.min(LAT_MAX, lat)) * Math.PI) / 360)) / Math.PI) / 2;
    for (const t of furthestFirst(this.tiles.values(), this.clock, MAX_TEXTURES, u, v)) this.drop(t);
  }

  private drop(t: Tile): void {
    if (t.mesh) { this.scene.remove(t.mesh); t.mesh.geometry.dispose(); (t.mesh.material as THREE.Material).dispose(); }
    t.tex?.dispose();
    this.tiles.delete(t.key);
  }

  dispose(): void { for (const t of [...this.tiles.values()]) this.drop(t); }
  /** A material like a tile's, to compile its shader ahead of the first tile (globeView.ts). */
  primers(): THREE.Material[] {
    return [new THREE.ShaderMaterial({ uniforms: { ...this.shared, uReal: { value: newRealBoxes() }, tMap: { value: null } }, vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false })];
  }
}
