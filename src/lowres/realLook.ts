import * as THREE from 'three';
import { FAR_LAYER } from '../render/view';
import { LOOK, MUTE_GLSL } from '../render/toon';
import { ROUND, type PlaneCell, type PlaneWindow } from '../world/plane';
import { WATER } from './colours';
import type { CellEntry, Overviews } from './farRoads';

/** How many pixels of screen a cell has to cover for each size of its picture to be worth it. */
export const levelFor = (pixels: number, built: boolean): number => (built && pixels > 900 ? 0 : !built && pixels > 700 ? 0 : pixels > 160 ? 1 : 2);
/** What a picture costs the graphics card with its mipmaps, in bytes. */
const costOf = (size: number) => size * size * 4 * 1.34;
/** The most pictures of real cells held at once: about the same again as the tiles. */
const MOST_BYTES = 64 * 1024 * 1024;

/** The colours of what is built, in linear colour, by the class in the picture's green. */
const HOMES = new THREE.Color('#b9ab96'), SHOPS = new THREE.Color('#9aa0aa'), WORKS = new THREE.Color('#8f857a'), GLOW = new THREE.Color('#ffc477');

/** GLSL: what a pixel of a cell's picture shows: its colour in linear light, before the final pass, and how much of it. (Wants uHaze declared before it.) */
export const REAL_GLSL = /* glsl */ `
  uniform vec3 uWater, uHomes, uShops, uWorks, uGlow, uToneTop; uniform float uBuiltAlpha, uBoost;
  vec4 realOf(vec3 t) {
    float b = clamp(t.b * uBoost, 0.0, 1.0) * uBuiltAlpha;
    vec3 built = t.g < 0.5 ? mix(uHomes, uShops, t.g * 2.0) : mix(uShops, uWorks, t.g * 2.0 - 1.0);
    vec3 c = mix(mute(built * uToneTop), mute(uWater * uToneTop), t.r);
    // (after dark, a city's lights: haze goes from 0.2 by day to 0.3 at night in daylight.ts)
    float night = clamp((uHaze - 0.2) / 0.1, 0.0, 1.0);
    c += uGlow * b * night * 0.55 * (1.0 - t.r);
    return vec4(c, max(t.r, b));
  }`;
export const realUniforms = (post: Record<string, { value: unknown }>) => ({
  uWater: { value: WATER }, uHomes: { value: HOMES }, uShops: { value: SHOPS }, uWorks: { value: WORKS }, uGlow: { value: GLOW },
  uToneTop: LOOK.uToneTop, uMute: LOOK.uMute, uHaze: post.uHaze, uBuiltAlpha: { value: 1 }, uBoost: { value: 1 },
});

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
export const REAL_MAP_FRAG = /* glsl */ `
  uniform sampler2D tMap; uniform float uHaze;
  ${MUTE_GLSL}
  ${REAL_GLSL}
  varying vec2 vUv;
  void main() {
    // (a picture of this kind comes as it is, whatever it is told: its top row at the bottom of the texture)
    vec4 c = realOf(texture2D(tMap, vec2(vUv.x, 1.0 - vUv.y)).rgb);
    if (c.a < 0.004) discard;
    gl_FragColor = c;
  }`;

/** A box of the plane holding a cell, for the tiles to keep their water out of: there, the survey says where it is. */
export const boxOf = (c: PlaneCell): { x0: number; y0: number; x1: number; y1: number } => {
  // (a little inside the cell: a survey says land at its very edge, and in its smallest picture that is most of a pixel. The tile's water goes on to here, with no line between them.)
  const h = (c.half / c.k) * 0.98;
  return { x0: c.x - h, y0: c.y - h, x1: c.x + h, y1: c.y + h };
};

/** The boxes the tiles keep their water out of, for the pictures drawn: not where a picture has no water yet, or the tiles' rivers would go and leave a square of land. */
export const waterBoxes = (drawn: CellEntry[]): { x0: number; y0: number; x1: number; y1: number }[] => drawn.filter((e) => !e.noWater).map((e) => boxOf(e.cell));

interface Held { e: CellEntry; lod: number; going: number; tex: THREE.Texture | null; mesh: THREE.Mesh | null; size: number; used: number }

export const textureOf = (image: ImageBitmap, anisotropy = 1): THREE.Texture => {
  const t = new THREE.Texture(image as unknown as HTMLImageElement);
  t.colorSpace = THREE.NoColorSpace;
  t.flipY = false;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
};

/**
 * Cells on the map as they really are, where there is a picture of them, over the tiles and under the far roads. Land it leaves showing through, so
 * that the woods go on across a cell's edge and there is no join; the tiles leave out their own water there, and it draws the survey's.
 */
export class RealMap {
  readonly group = new THREE.Group();
  private held = new Map<string, Held>();
  private clock = 0;
  private geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  private boxes = '';
  private fresh = false;
  /** Told what boxes of the plane have a picture drawn in them. */
  onBoxes?: (boxes: { x0: number; y0: number; x1: number; y1: number }[]) => void;

  constructor(private readonly store: Overviews, private readonly post: Record<string, { value: unknown }>) {}

  /** Each frame, while the map shows the far water. `builtAlpha`: how far the buildings have faded in. */
  frame(view: { x0: number; x1: number; y0: number; y1: number }, mpp: number, w: PlaneWindow, dpr: number, builtAlpha: number): boolean {
    this.clock++;
    let changed = false;
    const x0 = w.x + view.x0 / w.k, x1 = w.x + view.x1 / w.k, y0 = w.y + view.y0 / w.k, y1 = w.y + view.y1 / w.k, cx = (x0 + x1) / 2;
    for (const e of this.store.cells()) {
      if (!e.real) continue;
      const half = e.cell.half / e.cell.k;
      let dx = e.cell.x - cx;
      dx -= Math.round(dx / ROUND) * ROUND;
      if (Math.abs(dx) > (x1 - x0) / 2 + half || e.cell.y < y0 - half || e.cell.y > y1 + half) continue;
      const pixels = ((e.cell.half * 2) / mpp) * dpr, lod = levelFor(pixels, e.built), h = this.get(e);
      h.used = this.clock;
      if (h.lod !== lod && h.going !== lod) this.fetch(h, lod);
      if (h.mesh) {
        if (!h.mesh.visible) { h.mesh.visible = true; changed = true; }
        h.mesh.position.set((cx + dx - w.x) * w.k, 0.01, -(e.cell.y - w.y) * w.k);
        h.mesh.scale.set(half * 2 * w.k, 1, half * 2 * w.k);
        h.mesh.updateMatrixWorld();
        const m = h.mesh.material as THREE.ShaderMaterial;
        if (m.uniforms.uBuiltAlpha.value !== builtAlpha) { m.uniforms.uBuiltAlpha.value = builtAlpha; changed = true; }
      }
    }
    for (const h of this.held.values()) if (h.used !== this.clock && h.mesh?.visible) { h.mesh.visible = false; changed = true; }
    this.trim(cx, (y0 + y1) / 2);
    // (only the pictures drawn now: a picture held but not drawn leaves the tiles' water where it is, or that cell is a square of land)
    if (this.tell(waterBoxes([...this.held.values()].filter((h) => h.mesh?.visible).map((h) => h.e)))) changed = true;
    if (this.fresh) { this.fresh = false; changed = true; }
    return changed;
  }

  /**
   * Each frame while the map doesn't show the pictures (zoomed in from far off): none is drawn, so the tiles keep all their water. They used
   * to go on leaving it out where the pictures had last been, and an atoll's cell, all sea, showed as a square of grass. True if that changed.
   */
  off(): boolean {
    return this.tell([]);
  }

  private tell(boxes: { x0: number; y0: number; x1: number; y1: number }[]): boolean {
    const key = JSON.stringify(boxes);
    if (key === this.boxes) return false;
    this.boxes = key;
    this.onBoxes?.(boxes);
    return true;
  }

  private get(e: CellEntry): Held {
    let h = this.held.get(e.id);
    if (h && h.e.real !== e.real) h.lod = -1;
    // (and the latest of what is known of it: whether it has water can change while the picture doesn't)
    if (h) h.e = e;
    else { h = { e, lod: -1, going: -1, tex: null, mesh: null, size: 0, used: this.clock }; this.held.set(e.id, h); }
    return h;
  }

  private fetch(h: Held, lod: number): void {
    h.going = lod;
    void this.store.picture(h.e.id, h.e.real!, lod).then((image) => {
      if (h.going === lod) h.going = -1;
      if (!image || this.held.get(h.e.id) !== h) return;
      h.tex?.dispose();
      h.tex = textureOf(image);
      h.lod = lod;
      h.size = image.width;
      if (h.mesh) (h.mesh.material as THREE.ShaderMaterial).uniforms.tMap.value = h.tex;
      else {
        h.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({
          uniforms: { ...realUniforms(this.post), tMap: { value: h.tex } }, vertexShader: VERT, fragmentShader: REAL_MAP_FRAG, depthTest: false, depthWrite: false,
          // (with the opaque things, after the tiles, and the picture's alpha is the shadow mask: nothing here may touch it)
          blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
        }));
        h.mesh.renderOrder = -1.3;
        h.mesh.frustumCulled = false;
        h.mesh.matrixAutoUpdate = false;
        h.mesh.visible = false;
        h.mesh.layers.enable(FAR_LAYER);
        this.group.add(h.mesh);
      }
      h.mesh.matrixAutoUpdate = true;
      this.fresh = true;
    });
  }

  private trim(cx: number, cy: number): void {
    let bytes = 0;
    for (const h of this.held.values()) bytes += h.tex ? costOf(h.size) : 0;
    if (bytes <= MOST_BYTES) return;
    const spare = [...this.held.values()].filter((h) => h.tex && h.used !== this.clock).sort((a, b) => Math.hypot(b.e.cell.x - cx, b.e.cell.y - cy) - Math.hypot(a.e.cell.x - cx, a.e.cell.y - cy));
    for (const h of spare) {
      if (bytes <= MOST_BYTES) break;
      bytes -= costOf(h.size);
      h.tex?.dispose();
      if (h.mesh) { this.group.remove(h.mesh); (h.mesh.material as THREE.Material).dispose(); }
      this.held.delete(h.e.id);
    }
  }

  /** What is held, for the figures. */
  get figures(): { cells: number; megabytes: number; shown: number } {
    let bytes = 0, shown = 0, cells = 0;
    for (const h of this.held.values()) if (h.tex) { cells++; bytes += costOf(h.size); if (h.mesh?.visible) shown++; }
    return { cells, megabytes: Math.round(bytes / 1048576), shown };
  }
}
