import * as THREE from 'three';
import type { CellEntry, Overviews } from '../lowres/farRoads';
import { levelFor, REAL_GLSL, realUniforms, textureOf, waterBoxes } from '../lowres/realLook';
import { MUTE_GLSL } from '../render/toon';
import { unmerc } from '../world/plane';
import { GRADE_GLSL, GRADE_UNIFORMS } from './globeTiles';
import { fromSphere, toSphere, type Vec3 } from './globeMath';
import { FLAT_GLSL, FLAT_UNIFORMS } from './globeFlat';

const VERT = /* glsl */ `
  varying vec2 vUv;
  ${FLAT_GLSL}
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(onGlobe(position), 1.0); }`;
export const REAL_GLOBE_FRAG = /* glsl */ `
  uniform sampler2D tMap;
  ${MUTE_GLSL}
  ${GRADE_GLSL}
  ${REAL_GLSL}
  varying vec2 vUv;
  void main() {
    vec4 c = realOf(texture2D(tMap, vUv).rgb);
    if (c.a < 0.004) discard;
    gl_FragColor = vec4(graded(c.rgb), c.a);
  }`;

const EARTH_R = 6371008, GRID = 12;
/** Cells with nothing built only matter close up: from further out, the tiles say the same. */
const SURVEYS_BELOW = 0.12;
/** How far round the Earth from the middle of the view they are drawn, for the camera's height (radians for each Earth radius up). */
const SURVEY_REACH = 1.2;
/** From this high, a city is a few pixels: its strength is turned up by this much at most, so that a big one reads from space. A few roads have nothing to turn up. */
const BOOST_FROM = 0.05, BOOST_TO = 1, BOOST = 2.2;

function patchOf(e: CellEntry): THREE.BufferGeometry {
  const c = e.cell, h = c.half / c.k, n = GRID, pos = new Float32Array((n + 1) * (n + 1) * 3), uv = new Float32Array((n + 1) * (n + 1) * 2), index: number[] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const at = j * (n + 1) + i;
    pos.set(toSphere(unmerc({ x: c.x - h + (2 * h * i) / n, y: c.y + h - (2 * h * j) / n }), 1.00001), at * 3);
    uv.set([i / n, j / n], at * 2);
    if (i < n && j < n) index.push(at, at + n + 1, at + 1, at + 1, at + n + 1, at + n + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

const CITY_VERT = /* glsl */ `
  attribute float aSize; uniform float uDpr, uShow;
  ${FLAT_GLSL}
  void main() {
    vec4 mv = modelViewMatrix * vec4(onGlobe(position), 1.0);
    // (on the ground, where the city is, and drawn a little nearer along its own line of sight so the ground never cuts it: it stays where it is on screen)
    mv.xyz += normalize(-mv.xyz) * 0.002;
    gl_PointSize = aSize * uDpr;
    gl_Position = projectionMatrix * mv;
  }`;
const CITY_FRAG = /* glsl */ `
  uniform vec3 uBuilt, uGlow, uToneTop; uniform float uShow;
  ${MUTE_GLSL}
  ${GRADE_GLSL}
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float night = clamp((uHaze - 0.2) / 0.1, 0.0, 1.0), core = smoothstep(1.0, 0.45, d);
    // (by day a grey patch of city; at night its lights, and a glow round them)
    vec3 c = mix(graded(mute(uBuilt * uToneTop)), uGlow, night);
    gl_FragColor = vec4(c, core * mix(0.9, 0.95, night) * uShow);
  }`;
/** How high up the city marks come in, as the picture of a city gets too small to see. */
const MARK_FROM = 0.03, MARK_AT = 0.16;
/** A place with fewer square metres of buildings than this has no mark: a few roads and a house are no city. */
const MARK_LEAST = 80000;
/** The size of a mark on screen, in pixels, for its square kilometres of buildings: by powers of ten, so that a far bigger city is bigger but not everything. */
export const markPixels = (area: number): number => (area < MARK_LEAST ? 0 : 4 + 5 * Math.log10(1 + area / 1e6));

interface Held { e: CellEntry; lod: number; going: number; mesh: THREE.Mesh | null; tex: THREE.Texture | null; material: THREE.ShaderMaterial | null }

/** Cells on the sphere as they really are: the same pictures as the map's, so a city is there from the street to space, and stands out by how big it is. */
export class GlobeReal {
  private held = new Map<string, Held>();
  private boxes = '';
  private marks: THREE.Points | null = null;
  private marksOf = '';
  private markMaterial: THREE.ShaderMaterial | null = null;
  /** Told what boxes of the plane have a picture drawn in them. */
  onBoxes?: (boxes: { x0: number; y0: number; x1: number; y1: number }[]) => void;

  constructor(private scene: THREE.Scene, private store: Overviews, private post: Record<string, { value: unknown }>, private res: () => THREE.Vector2, private kick: () => void, private anisotropy: number) {}

  frame(dir: Vec3, alt: number, h: number, dpr: number, fov: number): void {
    const boost = 1 + (BOOST - 1) * THREE.MathUtils.smoothstep(alt, BOOST_FROM, BOOST_TO), mppAt = (2 * alt * EARTH_R * Math.tan((fov * Math.PI) / 360)) / h;
    const lat = (fromSphere(dir).lat * Math.PI) / 180;
    for (const e of this.store.cells()) {
      if (!e.real) continue;
      // (what can be seen from here, and no more: there may be a great many cells, and only a few are ever in view)
      const to = toSphere({ lat: e.cell.lat, lon: e.cell.lon }), facing = to[0] * dir[0] + to[1] * dir[1] + to[2] * dir[2], was = this.held.get(e.id);
      const near = facing > 0 && (e.built || (alt < SURVEYS_BELOW && Math.acos(Math.min(1, facing)) < alt * SURVEY_REACH + 0.02));
      if (!near) { if (was) this.drop(was); continue; }
      const pixels = ((e.cell.half * 2) / mppAt) * Math.max(0.3, Math.cos(lat)) * dpr, lod = levelFor(pixels, e.built), g = was ?? this.add(e);
      if (g.e.real !== e.real) g.lod = -1;
      g.e = e;
      if (g.lod !== lod && g.going !== lod) this.fetch(g, lod);
      if (g.mesh) g.mesh.visible = true;
      if (g.material) g.material.uniforms.uBoost.value = boost;
    }
    this.markCities(alt, dpr);
    const boxes = waterBoxes([...this.held.values()].filter((g) => g.mesh && g.mesh.visible).map((g) => g.e)), key = JSON.stringify(boxes);
    if (key !== this.boxes) { this.boxes = key; this.onBoxes?.(boxes); }
  }

  /** Cities from far off, each a soft mark by how much of it there is. Merged: one draw call, whatever their number. */
  private markCities(alt: number, dpr: number): void {
    const cities = this.store.cells().filter((e) => e.city && markPixels(e.city.area) > 0), key = cities.map((e) => `${e.id}:${e.city!.area}`).join();
    if (key !== this.marksOf) {
      this.marksOf = key;
      if (this.marks) { this.scene.remove(this.marks); this.marks.geometry.dispose(); this.marks = null; }
      if (cities.length) {
        const pos = new Float32Array(cities.length * 3), size = new Float32Array(cities.length);
        cities.forEach((e, i) => {
          const c = e.cell, x = c.x + e.city!.x / c.k, y = c.y + e.city!.y / c.k;
          pos.set(toSphere(unmerc({ x, y })), i * 3);
          size[i] = markPixels(e.city!.area);
        });
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
        this.markMaterial ??= new THREE.ShaderMaterial({
          uniforms: { ...GRADE_UNIFORMS(this.post), uRes: { value: this.res() }, uDpr: { value: dpr }, uShow: { value: 0 }, uBuilt: { value: new THREE.Color('#8c8476') }, uGlow: { value: new THREE.Color().setRGB(1, 0.82, 0.5, THREE.LinearSRGBColorSpace) }, uToneTop: realUniforms(this.post).uToneTop, uMute: realUniforms(this.post).uMute, ...FLAT_UNIFORMS },
          vertexShader: CITY_VERT, fragmentShader: CITY_FRAG, transparent: true, depthWrite: false,
        });
        this.marks = new THREE.Points(g, this.markMaterial);
        this.marks.frustumCulled = false;
        this.marks.renderOrder = 1.6;
        this.scene.add(this.marks);
      }
    }
    if (this.markMaterial) this.markMaterial.uniforms.uShow.value = THREE.MathUtils.smoothstep(alt, MARK_FROM, MARK_AT);
  }

  private drop(g: Held): void {
    if (g.mesh) { this.scene.remove(g.mesh); g.mesh.geometry.dispose(); }
    g.material?.dispose();
    g.tex?.dispose();
    this.held.delete(g.e.id);
  }

  /** How many cells' pictures are held. */
  get count(): number { return this.held.size; }

  private add(e: CellEntry): Held {
    const g: Held = { e, lod: -1, going: -1, mesh: null, tex: null, material: null };
    this.held.set(e.id, g);
    return g;
  }

  private fetch(g: Held, lod: number): void {
    g.going = lod;
    void this.store.picture(g.e.id, g.e.real!, lod).then((image) => {
      if (g.going === lod) g.going = -1;
      if (!image || this.held.get(g.e.id) !== g) return;
      g.tex?.dispose();
      g.tex = textureOf(image, this.anisotropy);
      g.lod = lod;
      if (g.material) g.material.uniforms.tMap.value = g.tex;
      else {
        g.material = new THREE.ShaderMaterial({ uniforms: { ...realUniforms(this.post), ...GRADE_UNIFORMS(this.post), uRes: { value: this.res() }, tMap: { value: g.tex }, ...FLAT_UNIFORMS }, vertexShader: VERT, fragmentShader: REAL_GLOBE_FRAG, transparent: true, depthWrite: false });
        g.mesh = new THREE.Mesh(patchOf(g.e), g.material);
        g.mesh.frustumCulled = false;
        g.mesh.renderOrder = 1.2;
        g.mesh.visible = false;
        this.scene.add(g.mesh);
      }
      this.kick();
    });
  }

  /** Materials like a cell's picture and the city marks, to compile their shaders ahead of the first (globeView.ts). */
  primers(): THREE.Material[] {
    return [
      new THREE.ShaderMaterial({ uniforms: { ...realUniforms(this.post), ...GRADE_UNIFORMS(this.post), uRes: { value: this.res() }, tMap: { value: null }, ...FLAT_UNIFORMS }, vertexShader: VERT, fragmentShader: REAL_GLOBE_FRAG, transparent: true, depthWrite: false }),
      new THREE.ShaderMaterial({
        uniforms: { ...GRADE_UNIFORMS(this.post), uRes: { value: this.res() }, uDpr: { value: 1 }, uShow: { value: 0 }, uBuilt: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() }, uToneTop: realUniforms(this.post).uToneTop, uMute: realUniforms(this.post).uMute, ...FLAT_UNIFORMS },
        vertexShader: CITY_VERT, fragmentShader: CITY_FRAG, transparent: true, depthWrite: false,
      }),
    ];
  }

  dispose(): void {
    if (this.marks) { this.scene.remove(this.marks); this.marks.geometry.dispose(); }
    this.markMaterial?.dispose();
    for (const g of [...this.held.values()]) this.drop(g);
  }
}
