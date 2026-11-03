import * as THREE from 'three';
import { TICK_MS } from '../config';
import { carShadowMaterial } from './shadows';
import { LOOK, TONE_GLSL } from './toon';
import { ambulanceTris, BUS_LOD, busTris, TRAM_LOD, tramTris, CAR_LOD, CAR_STYLES, carTris, fineCarTris, fineHearseTris, finePoliceCarTris, fireEngineTris, garbageTruckTris, hearseTris, policeCarTris, SERVICE_LOD, TRUCK_LOD, truckTris, type VTri } from './vehicle';

// Mostly white, silver and grey, as on any real road, with some colour.
const COLORS = ['#d2473b', '#f4f2ec', '#34373d', '#c3c7cb', '#3b6cb8', '#eebf3f', '#3f9163', '#3a8f9a', '#e3803a', '#66788a', '#f4f2ec', '#c3c7cb', '#d9cdb5', '#8a2f3a'];

/** Flat-shaded geometry from triangle lists: `shapes[0]` is the base shape, the rest are alternates the shader can switch to. */
function vehicleGeometry(shapes: VTri[][], lod: number[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  shapes.forEach((tris, k) => {
    const pos: number[] = [], nor: number[] = [], tint: number[] = [];
    for (const t of tris) {
      const [a, b, c] = t.p;
      const n = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2])).normalize();
      for (const p of t.p) {
        pos.push(p[0], p[1], p[2]);
        nor.push(n.x, n.y, n.z);
        tint.push(...(t.color ?? [0, 0, 0]), t.color ? 1 : 0);
      }
    }
    geo.setAttribute(k ? `aPos${k}` : 'position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute(k ? `aNor${k}` : 'normal', new THREE.Float32BufferAttribute(nor, 3));
    if (!k) geo.setAttribute('aTint', new THREE.Float32BufferAttribute(tint, 4));
  });
  geo.userData.lod = lod.map((n) => n * 3); // vertex counts for the simpler levels of detail
  return geo;
}

/** A vehicle with a close-up model as well: it follows the map's model in the same buffers, and only one or the other is drawn (see setDetail). */
function withCloseUp(far: VTri[][], near: VTri[][], lod: number[]): THREE.BufferGeometry {
  return vehicleGeometry(far.map((tris, k) => [...tris, ...near[k]]), [...lod, far[0].length, far[0].length + near[0].length]);
}

/** Cars: a sedan, an SUV and a pickup in one geometry (each car picks one). */
function carGeometry(): THREE.BufferGeometry {
  const styles = Array.from({ length: CAR_STYLES }, (_, k) => k);
  return withCloseUp(styles.map(carTris), styles.map(fineCarTris), CAR_LOD);
}

/** A 12 m city bus. */
export function busGeometry(): THREE.BufferGeometry {
  return vehicleGeometry([busTris()], BUS_LOD);
}

/** A 24 m two-car tram. */
export function tramGeometry(): THREE.BufferGeometry {
  return vehicleGeometry([tramTris()], TRAM_LOD);
}

/** A truck: a white trailer behind a cab in the haulier's colour. */
export function truckGeometry(): THREE.BufferGeometry {
  return vehicleGeometry([truckTris()], TRUCK_LOD);
}
/** The services' vehicles, in fleet order (see sim/fleets.ts): what each looks like, and the paint it comes in. */
export const SERVICE_VEHICLES: { geometry(): THREE.BufferGeometry; colors: string[] }[] = [
  { geometry: () => vehicleGeometry([garbageTruckTris()], SERVICE_LOD), colors: ['#2f7d4f', '#3b8a5c', '#2f6f8f'] },
  { geometry: () => withCloseUp([policeCarTris()], [finePoliceCarTris()], SERVICE_LOD), colors: ['#f4f4f2'] },
  { geometry: () => vehicleGeometry([fireEngineTris()], SERVICE_LOD), colors: ['#c8201c'] },
  { geometry: () => vehicleGeometry([ambulanceTris()], SERVICE_LOD), colors: ['#f4f4f2'] },
  { geometry: () => withCloseUp([hearseTris()], [fineHearseTris()], SERVICE_LOD), colors: ['#17181c'] },
];
export const TRUCK_COLORS = ['#c8443a', '#2f5fa8', '#e9ebec', '#2f8a5b', '#e3a02c', '#3a3f48', '#e9ebec', '#7a4a9a'];

const vertex = /* glsl */ `
  attribute vec4 aPrev;
  attribute vec4 aCurr;
  attribute vec4 aColor; // paint colour, and which body style
  attribute vec4 aTint; // a fixed colour for glass, tyres and lights (w = 1), or the paint (w = 0)
  #ifdef STYLES
    attribute vec3 aPos1, aNor1, aPos2, aNor2;
  #endif
  uniform float uAlpha;
  ${TONE_GLSL}
  varying vec3 vColor;
  void main() {
    vec3 q = position, m = normal;
    #ifdef STYLES
      if (aColor.w > 1.5) { q = aPos2; m = aNor2; } else if (aColor.w > 0.5) { q = aPos1; m = aNor1; }
    #endif
    vec3 p = mix(aPrev.xyz, aCurr.xyz, uAlpha);
    float d = mod(aCurr.w - aPrev.w + 3.14159265, 6.28318531) - 3.14159265;
    float ang = aPrev.w + d * uAlpha;
    if (distance(aPrev.xyz, aCurr.xyz) > 25.0) { p = aCurr.xyz; ang = aCurr.w; } // teleports (parking) snap
    float c = cos(ang), s = sin(ang);
    vec3 lp = vec3(q.x * c + q.z * s, q.y, -q.x * s + q.z * c);
    vec3 n = vec3(m.x * c + m.z * s, m.y, -m.x * s + m.z * c);
    vColor = mix(aColor.rgb, aTint.rgb, aTint.a) * toneFor(n);
    // Head and tail lights (see vehicle.ts) shine after dark.
    vec3 t = aTint.rgb;
    bool head = t.r > 0.99 && t.g > 0.9 && t.b > 0.75 && t.b < 0.85, tail = t.r > 0.7 && t.r < 0.85 && t.g < 0.2 && t.b < 0.15;
    if (aTint.a > 0.5 && (head || tail)) vColor = mix(vColor, head ? vec3(1.0, 0.95, 0.75) : vec3(1.0, 0.12, 0.08), smoothstep(0.25, 0.9, uNight));
    vColor = mute(vColor);
    gl_Position = projectionMatrix * viewMatrix * vec4(lp + p, 1.0);
  }
`;

const fragment = /* glsl */ `
  varying vec3 vColor;
  void main() { gl_FragColor = vec4(vColor, 1.0); }
`;

/**
 * Every car in one instanced draw call. Positions arrive from the worker at
 * the sim tick rate; the vertex shader interpolates between the last two ticks
 * so motion is smooth at any frame rate with no per-car work on the main thread.
 */
export class CarMesh {
  readonly mesh: THREE.Mesh;
  /** Ground-shadow twin (same instances; body and cabin only). */
  readonly shadow: THREE.Mesh;
  private geo = new THREE.InstancedBufferGeometry();
  private shadowGeo = new THREE.InstancedBufferGeometry();
  private prev!: THREE.InstancedBufferAttribute;
  private curr!: THREE.InstancedBufferAttribute;
  private capacity = 0;
  private received = 0;
  private material: THREE.ShaderMaterial;
  private lod: number[];
  private styles: number;
  count = 0;

  constructor(geometry: THREE.BufferGeometry = carGeometry(), private readonly palette: string[] = COLORS) {
    this.styles = geometry.getAttribute('aPos1') ? CAR_STYLES : 1;
    this.lod = geometry.userData.lod;
    for (const [name, attr] of Object.entries(geometry.attributes)) {
      this.geo.setAttribute(name, attr);
      if (name !== 'aTint' && !name.startsWith('aNor') && name !== 'normal') this.shadowGeo.setAttribute(name, attr);
    }
    this.shadowGeo.setDrawRange(0, this.lod[1]);
    const defines: Record<string, string> = this.styles > 1 ? { STYLES: '' } : {};
    this.material = new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, defines, uniforms: { ...LOOK, uAlpha: { value: 1 } } });
    this.mesh = new THREE.Mesh(this.geo, this.material);
    this.mesh.frustumCulled = false;
    this.shadow = new THREE.Mesh(this.shadowGeo, carShadowMaterial(this.material.uniforms.uAlpha, this.styles > 1));
    this.shadow.frustumCulled = false;
    this.shadow.renderOrder = 1;
    this.ensure(1024);
  }

  private ensure(n: number): void {
    if (n <= this.capacity) return;
    const cap = Math.ceil(n * 1.5);
    const prev = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    const curr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    const color = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    for (const a of [prev, curr]) a.setUsage(THREE.DynamicDrawUsage);
    const c = new THREE.Color();
    for (let i = 0; i < cap; i++) {
      const h = Math.imul(i + 1, 2654435761) >>> 0;
      c.set(this.palette[h % this.palette.length]);
      // Half the fleet are sedans, the rest SUVs and pickups.
      const k = ((Math.imul(i + 7, 40503) >>> 4) % 100) / 100;
      color.setXYZW(i, c.r, c.g, c.b, this.styles > 1 ? (k < 0.5 ? 0 : k < 0.8 ? 1 : 2) : 0);
    }
    if (this.curr) { prev.array.set(this.curr.array as Float32Array); curr.array.set(this.curr.array as Float32Array); }
    for (const g of [this.geo, this.shadowGeo]) {
      g.setAttribute('aPrev', prev);
      g.setAttribute('aCurr', curr);
      g.setAttribute('aColor', color);
      // three.js notes the instance capacity the first time a geometry is drawn and never looks again:
      // without this, cars beyond that first capacity would never appear.
      (g as unknown as { _maxInstanceCount?: number })._maxInstanceCount = cap;
    }
    this.prev = prev;
    this.curr = curr;
    this.capacity = cap;
  }

  /** New positions from the worker: shift current → previous and start interpolating. */
  update(data: Float32Array, n: number): void {
    this.ensure(n);
    const prev = this.prev.array as Float32Array, curr = this.curr.array as Float32Array;
    if (n !== this.count) prev.set(data.subarray(0, n * 4)); // first frame / size change: no interpolation
    else prev.set(curr.subarray(0, n * 4));
    curr.set(data.subarray(0, n * 4));
    // (the same range each time: replaced rather than added to, or they pile up while the cars are hidden and not drawn)
    this.prev.clearUpdateRanges();
    this.curr.clearUpdateRanges();
    this.prev.addUpdateRange(0, n * 4);
    this.curr.addUpdateRange(0, n * 4);
    this.prev.needsUpdate = true;
    this.curr.needsUpdate = true;
    this.count = n;
    this.geo.instanceCount = n;
    this.shadowGeo.instanceCount = n;
    this.received = performance.now();
  }

  /** The ground has been renumbered by this much (the window has moved on): the vehicles are where they were. */
  shiftBy(dx: number, dy: number): void {
    for (const b of [this.prev, this.curr]) {
      const a = b.array as Float32Array;
      for (let v = 0; v < this.count; v++) { if (a[v * 4 + 1] < -100) continue; a[v * 4] -= dx; a[v * 4 + 2] += dy; }
      b.clearUpdateRanges();
      b.addUpdateRange(0, this.count * 4);
      b.needsUpdate = true;
    }
  }

  /**
   * Level of detail: 0 = close up (the close-up model, for vehicles that have one), 1 = everything on the map's model,
   * 2 = body and cabin (wheels and lights are too small to see), 3 = the body alone.
   */
  private detail = -1;
  setDetail(level: number): void {
    if (level === this.detail) return;
    this.detail = level;
    const [, , whole, fine] = this.lod;
    if (level === 0 && fine) this.geo.setDrawRange(whole, fine - whole);
    else this.geo.setDrawRange(0, level <= 1 ? whole ?? Infinity : this.lod[3 - level]);
  }

  /** Advance the interpolation factor; returns true while cars are still moving between ticks. */
  tick(now: number): boolean {
    const a = Math.min(1, (now - this.received) / TICK_MS);
    this.material.uniforms.uAlpha.value = a;
    return a < 1;
  }
}
