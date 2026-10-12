import * as THREE from 'three';
import { TICK_MS } from '../config';
import { carShadowMaterial } from './shadows';
import { LOOK } from './toon';

const COLORS = ['#d63a2f', '#f2f2ee', '#26282c', '#b9bdc2', '#2f5fb3', '#f2c230', '#2f8f5b', '#7a2f8f', '#e8742a', '#5a6b7a'];

type Part = [THREE.BoxGeometry, number, number, number];

/** Car body + cabin as one non-indexed geometry, with a per-vertex "glass" flag. */
function carGeometry(): THREE.BufferGeometry {
  return partsGeometry([
    [new THREE.BoxGeometry(4.4, 1.0, 1.8), 0, 0.65, 0],
    [new THREE.BoxGeometry(2.3, 0.75, 1.6), -0.3, 1.5, 1],
  ]);
}

/** A 12 m city bus: body with a window band. */
export function busGeometry(): THREE.BufferGeometry {
  return partsGeometry([
    [new THREE.BoxGeometry(11.6, 1.6, 2.5), 0, 1.15, 0],
    [new THREE.BoxGeometry(11.0, 0.9, 2.55), 0, 2.4, 1],
    [new THREE.BoxGeometry(11.6, 0.35, 2.5), 0, 3.0, 0],
  ]);
}

function partsGeometry(parts: Part[]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], glass: number[] = [];
  for (const [g, ox, oy, isGlass] of parts) {
    const ng = g.toNonIndexed();
    const p = ng.attributes.position, n = ng.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i) + ox, p.getY(i) + oy, p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      glass.push(isGlass);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('aGlass', new THREE.Float32BufferAttribute(glass, 1));
  return geo;
}

const vertex = /* glsl */ `
  attribute vec4 aPrev;
  attribute vec4 aCurr;
  attribute vec3 aColor;
  attribute float aGlass;
  uniform float uAlpha;
  uniform vec2 uSun;
  uniform vec3 uToneTop, uToneSun, uToneShade;
  varying vec3 vColor;
  void main() {
    vec3 p = mix(aPrev.xyz, aCurr.xyz, uAlpha);
    float d = mod(aCurr.w - aPrev.w + 3.14159265, 6.28318531) - 3.14159265;
    float ang = aPrev.w + d * uAlpha;
    if (distance(aPrev.xyz, aCurr.xyz) > 25.0) { p = aCurr.xyz; ang = aCurr.w; } // teleports (parking) snap
    float c = cos(ang), s = sin(ang);
    vec3 lp = vec3(position.x * c + position.z * s, position.y, -position.x * s + position.z * c);
    vec3 n = vec3(normal.x * c + normal.z * s, normal.y, -normal.x * s + normal.z * c);
    vec3 light = n.y > 0.8 ? uToneTop : (dot(n.xz, uSun) > 0.0 ? uToneSun : uToneShade); // the art style's tones (see toon.ts)
    vColor = mix(aColor, vec3(0.16, 0.2, 0.26), aGlass) * light;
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
  /** Ground-shadow twin (same instances), shown by art styles with shadows. */
  readonly shadow: THREE.Mesh;
  private geo: THREE.InstancedBufferGeometry;
  private prev!: THREE.InstancedBufferAttribute;
  private curr!: THREE.InstancedBufferAttribute;
  private capacity = 0;
  private received = 0;
  private material: THREE.ShaderMaterial;
  count = 0;

  constructor(geometry: THREE.BufferGeometry = carGeometry(), private readonly palette: string[] = COLORS) {
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.copy(geometry as unknown as THREE.InstancedBufferGeometry);
    this.material = new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms: { ...LOOK, uAlpha: { value: 1 } } });
    this.mesh = new THREE.Mesh(this.geo, this.material);
    this.mesh.frustumCulled = false;
    this.shadow = new THREE.Mesh(this.geo, carShadowMaterial(this.material.uniforms.uAlpha));
    this.shadow.frustumCulled = false;
    this.shadow.renderOrder = 1;
    this.ensure(1024);
  }

  private ensure(n: number): void {
    if (n <= this.capacity) return;
    const cap = Math.ceil(n * 1.5);
    const prev = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    const curr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    const color = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    for (const a of [prev, curr]) a.setUsage(THREE.DynamicDrawUsage);
    const c = new THREE.Color();
    for (let i = 0; i < cap; i++) {
      c.set(this.palette[(Math.imul(i + 1, 2654435761) >>> 0) % this.palette.length]);
      color.setXYZ(i, c.r, c.g, c.b);
    }
    if (this.curr) { prev.array.set(this.curr.array as Float32Array); curr.array.set(this.curr.array as Float32Array); }
    this.geo.setAttribute('aPrev', prev);
    this.geo.setAttribute('aCurr', curr);
    this.geo.setAttribute('aColor', color);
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
    this.prev.addUpdateRange(0, n * 4);
    this.curr.addUpdateRange(0, n * 4);
    this.prev.needsUpdate = true;
    this.curr.needsUpdate = true;
    this.count = n;
    this.geo.instanceCount = n;
    this.received = performance.now();
  }

  /** Level of detail: far away, draw only each vehicle's first box (the body). */
  private low = false;
  setLowDetail(low: boolean): void {
    if (low === this.low) return;
    this.low = low;
    this.geo.setDrawRange(0, low ? 36 : Infinity);
  }

  /** Advance the interpolation factor; returns true while cars are still moving between ticks. */
  tick(now: number): boolean {
    const a = Math.min(1, (now - this.received) / TICK_MS);
    this.material.uniforms.uAlpha.value = a;
    return a < 1;
  }
}
