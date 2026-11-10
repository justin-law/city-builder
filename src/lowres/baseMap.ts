import * as THREE from 'three';
import { FAR_LAYER } from '../render/view';
import { GRASS_GLSL, GRASS_UNIFORMS, LOOK, MUTE_GLSL } from '../render/toon';
import type { PlaneWindow } from '../world/plane';
import { ROUND } from '../world/plane';
import { COVER_GLSL, coverUniforms, IN_REAL_GLSL, newRealBoxes, realBoxesIn } from './colours';
import { furthestFirst, MAX_TEXTURES, MOST_IN_VIEW, tileSide, tilesAt, tilesOver, TILE_PX, worldU, worldV, type LowRes } from './lowRes';

/** How long the zoom has to stay at a level before its tiles are fetched (zooming through them, the coarser ones will do). */
const SETTLE_MS = 180;
/** How many levels coarser the tiles are that always lie under the view, so that nothing is ever bare. */
const UNDER = 3;
const Z_MAX = 12;
/** A tile that couldn't be had is asked for again after this long. */
const RETRY_MS = 20000;

/**
 * The low-resolution world on the map: wherever the detailed water of a cell isn't, the tiles' water and woods lie on the grass, in the game's
 * own colours and through its own final pass. So however far out the map zooms, and over land nobody has surveyed, you can see where you are.
 */
/** Cells of detailed water to leave a hole for (a window overlaps at most four). */
const HOLES = 4;

interface Tile { key: string; z: number; x: number; y: number; tex: THREE.Texture | null; mesh: THREE.Mesh | null; going: boolean; dead: boolean; used: number; real?: THREE.Vector4[] }

const VERT = /* glsl */ `
  varying vec2 vUv; varying vec2 vW;
  void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const FRAG = /* glsl */ `
  uniform sampler2D tMap; uniform vec3 uWater, uToneTop; uniform vec4 uHoles[${HOLES}]; varying vec2 vUv; varying vec2 vW;
  ${MUTE_GLSL}
  ${GRASS_GLSL}
  ${COVER_GLSL}
  ${IN_REAL_GLSL}
  void main() {
    for (int i = 0; i < ${HOLES}; i++) { vec4 h = uHoles[i]; if (h.z > h.x && vW.x > h.x && vW.x < h.z && vW.y > h.y && vW.y < h.w) discard; }
    // (a picture of this kind comes as it is, whatever it is told: its top row at the bottom of the texture)
    vec3 t = texture2D(tMap, vec2(vUv.x, 1.0 - vUv.y)).rgb;
    if (inReal(vec2(vUv.x, 1.0 - vUv.y))) t.r = 0.0;
    vec4 cover = coverOf(t);
    // (its land is the grass itself: the tiles lie one on another, finer on coarser, and the coarser mustn't show through)
    // (once the Earth's ground is in, it is the land's colour at every zoom: the tiles' own woods and sand would change it as they come)
    vec3 land = mix(grassAt(vW), cover.rgb, cover.a * (1.0 - uGroundWorldOn));
    gl_FragColor = vec4(mute(mix(land, uWater, t.r) * uToneTop), 1.0);
  }`;

export class BaseMap {
  readonly group = new THREE.Group();
  private tiles = new Map<string, Tile>();
  private clock = 0;
  private geo = new THREE.PlaneGeometry(1, 1);
  private holes = Array.from({ length: HOLES }, () => new THREE.Vector4(0, 0, -1, -1));
  private window: PlaneWindow | null = null;
  /** Tiles fetching now. */
  private going = 0;

  constructor(private readonly low: LowRes) {
    this.geo.rotateX(-Math.PI / 2);
  }

  /** Where the detailed water is, as boxes of the map (x0, y0, x1, y1, y north): the tiles keep out of them. */
  setHoles(boxes: { x0: number; y0: number; x1: number; y1: number }[]): void {
    this.holes.forEach((h, k) => { const b = boxes[k]; if (b) h.set(b.x0, -b.y1, b.x1, -b.y0); else h.set(0, 0, -1, -1); });
  }

  /** Boxes of the plane with a real cell's picture in them: the tiles' own water keeps out. */
  setReal(boxes: { x0: number; y0: number; x1: number; y1: number }[]): void {
    this.realBoxes = boxes;
    for (const t of this.tiles.values()) if (t.real) realBoxesIn(t.z, t.x, t.y, boxes, t.real);
  }
  private realBoxes: { x0: number; y0: number; x1: number; y1: number }[] = [];

  private material(tex: THREE.Texture, real: THREE.Vector4[]): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: { ...coverUniforms(), ...GRASS_UNIFORMS, uReal: { value: real }, tMap: { value: tex }, uHoles: { value: this.holes }, uToneTop: LOOK.uToneTop, uMute: LOOK.uMute },
      vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false,
    });
  }

  private place(t: Tile, col: number): void {
    const w = this.window, m = t.mesh;
    if (!w || !m) return;
    const side = tileSide(t.z), cx = ((col + 0.5) / tilesAt(t.z) - 0.5) * ROUND, cy = (0.5 - (t.y + 0.5) / tilesAt(t.z)) * ROUND;
    m.position.set((cx - w.x) * w.k, 0, -(cy - w.y) * w.k);
    m.scale.set(side * w.k, 1, side * w.k);
    m.updateMatrix();
    m.updateMatrixWorld();
  }

  /**
   * Each frame: the tiles over the view at the zoom it needs, and until they come, the coarser ones there are. `view`: the box of the map on
   * screen, in the window's metres; `mpp` a screen pixel in metres. Returns whether the picture changed.
   */
  frame(view: { x0: number; x1: number; y0: number; y1: number }, mpp: number, w: PlaneWindow, pixelsHigh = 1): boolean {
    this.window = w;
    this.clock++;
    let changed = false;
    // A painted pixel to about a screen pixel (two on a sharp screen is more than these tiles have in them).
    const planePerPx = (mpp / w.k) / pixelsHigh;
    let z = Math.max(1, Math.min(Z_MAX, Math.ceil(Math.log2(ROUND / (TILE_PX * planePerPx)))));
    const x0 = w.x + view.x0 / w.k, x1 = w.x + view.x1 / w.k, y0 = w.y + view.y0 / w.k, y1 = w.y + view.y1 / w.k;
    let wanted = tilesOver(x0, y0, x1, y1, z);
    while (wanted.length > MOST_IN_VIEW && z > 1) wanted = tilesOver(x0, y0, x1, y1, --z);
    const shown = new Set<Tile>();
    this.missing = 0;
    // (all of the view has detailed water: nothing of this shows, and nothing need be fetched)
    const covered = this.allHoles(view);
    const now = performance.now();
    if (z !== this.zWas) { this.zWas = z; this.zSince = now; }
    const settled = now - this.zSince > SETTLE_MS;
    if (!covered) {
      const under = Math.max(1, z - UNDER);
      for (const q of tilesOver(x0, y0, x1, y1, under)) {
        const t = this.get(under, q.x, q.y);
        t.used = this.clock;
        if (t.mesh) this.showAt(t, q.col, shown); else if (!t.going && !t.dead && this.going < 6) this.fetch(t);
      }
    }
    for (const q of covered ? [] : wanted) {
      const t = this.get(z, q.x, q.y);
      t.used = this.clock;
      if (t.mesh) { this.showAt(t, q.col, shown); continue; }
      if (t.dead) continue;
      this.missing++;
      if (!t.going && this.going < 6 && settled) this.fetch(t);
      // Until it comes, its nearest ancestor that has.
      for (let up = 1; up <= 6 && z - up >= 0; up++) {
        const a = this.tiles.get(`${z - up}/${q.x >> up}/${q.y >> up}`);
        if (a?.mesh) { a.used = this.clock; this.showAt(a, q.col >> up, shown); break; }
      }
    }
    for (const t of this.tiles.values()) if (t.mesh && t.mesh.visible !== shown.has(t)) { t.mesh.visible = shown.has(t); changed = true; }
    // Lower zooms underneath higher ones, so a tile coming in covers its stand-in cleanly.
    for (const t of shown) if (t.mesh) t.mesh.renderOrder = -1.5 + t.z * 0.001;
    if (this.fresh) { this.fresh = false; changed = true; }
    this.trim(worldU((x0 + x1) / 2), worldV((y0 + y1) / 2));
    this.peak = Math.max(this.peak, this.held);
    return changed;
  }
  private fresh = false;
  private zWas = -1;
  private zSince = 0;

  private allHoles(v: { x0: number; x1: number; y0: number; y1: number }): boolean {
    for (let j = 0; j <= 4; j++) for (let i = 0; i <= 4; i++) {
      const x = v.x0 + ((v.x1 - v.x0) * i) / 4, z = -(v.y0 + ((v.y1 - v.y0) * j) / 4);
      if (!this.holes.some((h) => h.z > h.x && x >= h.x && x <= h.z && z >= h.y && z <= h.w)) return false;
    }
    return true;
  }
  /** Tiles wanted in the last frame that haven't come. */
  missing = 0;

  private showAt(t: Tile, col: number, shown: Set<Tile>): void {
    this.place(t, col);
    shown.add(t);
  }

  private get(z: number, x: number, y: number): Tile {
    const key = `${z}/${x}/${y}`;
    return this.tiles.get(key) ?? this.tiles.set(key, { key, z, x, y, tex: null, mesh: null, going: false, dead: false, used: 0 }).get(key)!;
  }

  private fetch(t: Tile): void {
    t.going = true;
    this.going++;
    void this.low.tile(t.z, t.x, t.y).then((image) => {
      this.going--;
      t.going = false;
      if (!image) { t.dead = true; setTimeout(() => { t.dead = false; }, RETRY_MS); return; }
      if (!this.tiles.has(t.key)) return;
      const tex = new THREE.Texture(image as unknown as HTMLImageElement);
      tex.colorSpace = THREE.NoColorSpace;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.generateMipmaps = true;
      tex.flipY = false;
      tex.needsUpdate = true;
      t.tex = tex;
      t.real = newRealBoxes();
      realBoxesIn(t.z, t.x, t.y, this.realBoxes, t.real);
      t.mesh = new THREE.Mesh(this.geo, this.material(tex, t.real));
      t.mesh.matrixAutoUpdate = false;
      t.mesh.frustumCulled = false;
      t.mesh.visible = false;
      t.mesh.layers.enable(FAR_LAYER);
      this.group.add(t.mesh);
      this.fresh = true;
    });
  }

  private trim(u: number, v: number): void {
    for (const t of furthestFirst(this.tiles.values(), this.clock, MAX_TEXTURES, u, v)) {
      if (t.mesh) { this.group.remove(t.mesh); (t.mesh.material as THREE.Material).dispose(); }
      t.tex?.dispose();
      this.tiles.delete(t.key);
    }
    // (asked for once, gone from the view, and never come: no need to remember those)
    for (const t of this.tiles.values()) if (!t.tex && !t.going && t.used < this.clock - 600) this.tiles.delete(t.key);
  }

  /** The most there have been, once each frame's trim is done (a texture only reaches the graphics card when it is drawn, after that). */
  peak = 0;
  /** How many tiles are on the graphics card. */
  get held(): number { let n = 0; for (const t of this.tiles.values()) if (t.tex) n++; return n; }
}
