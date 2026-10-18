import * as THREE from 'three';
import { centreOf, type Building } from '../world/buildings';
import { terrainVersion, waterDepth } from '../world/water';
import { LOOK } from './toon';

/**
 * The water round a data center: its warm outflow turns rivers and lakes
 * near it murky, an olive-brown film with patches of scum, strongest close by
 * and fading out over a few hundred metres. Drawn as a see-through skin just
 * above the water, on the water's own grid; rebuilt when a data center comes
 * or goes or the shoreline moves.
 */
export const MURK_R = 500;
const CELL = 8;

const material = new THREE.ShaderMaterial({
  uniforms: {
    uToneTop: LOOK.uToneTop,
    uMurk: { value: new THREE.Color('#6f7434') }, uScum: { value: new THREE.Color('#8f7840') }, uFoam: { value: new THREE.Color('#d2cc98') },
  },
  vertexShader: /* glsl */ `
    attribute float aA;
    varying float vA;
    varying vec2 vW;
    void main() {
      vA = aA;
      vec4 w = modelMatrix * vec4(position, 1.0);
      vW = w.xz;
      gl_Position = projectionMatrix * viewMatrix * w;
    }`,
  fragmentShader: /* glsl */ `
    uniform vec3 uToneTop, uMurk, uScum, uFoam;
    varying float vA;
    varying vec2 vW;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float vnoise(vec2 p) {
      vec2 i = floor(p), f = p - i, u = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
    }
    void main() {
      float n = vnoise(vW / 26.0) * 0.65 + vnoise(vW / 7.0 + 31.0) * 0.35;
      vec3 c = mix(uMurk, uScum, smoothstep(0.45, 0.75, n));
      c = mix(c, uFoam, smoothstep(0.78, 0.86, n) * smoothstep(0.35, 0.8, vA)); // scum gathers where it is worst
      gl_FragColor = vec4(c * uToneTop, min(0.92, vA * (0.8 + 0.25 * n)));
    }`,
  transparent: true,
  depthWrite: false,
  // Blend the colour; leave the alpha channel (the ground-shadow mask, see shadows.ts) alone.
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
});

export class MurkMesh {
  readonly mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
  private key = '';

  constructor() {
    this.mesh.renderOrder = 1;
    this.mesh.frustumCulled = false;
  }

  /** Bring the murk in line with the data centers standing (cheap when nothing changed). */
  update(buildings: Iterable<Building>): void {
    const sources = [...buildings].filter((b) => b.kind === 'datacenter').map(centreOf);
    const key = `${terrainVersion}|${sources.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(';')}`;
    if (key === this.key) return;
    this.key = key;
    // How murky each grid corner is: the worst of the data centers near it, faded out at the shore.
    const corners = new Map<string, number>();
    const at = (x: number, y: number) => {
      const k = `${x},${y}`;
      let a = corners.get(k);
      if (a === undefined) {
        const depth = waterDepth(x, y);
        a = 0;
        if (depth > -1) for (const p of sources) {
          const d = Math.hypot(x - p.x, y - p.y);
          if (d < MURK_R) a = Math.max(a, Math.min(1, 1.7 * (1 - d / MURK_R)));
        }
        a *= Math.min(1, Math.max(0, (depth + 1) / 3));
        corners.set(k, a);
      }
      return a;
    };
    const pos: number[] = [], alpha: number[] = [];
    const done = new Set<string>();
    for (const p of sources) {
      const x0 = Math.floor((p.x - MURK_R) / CELL) * CELL, y0 = Math.floor((p.y - MURK_R) / CELL) * CELL;
      for (let y = y0; y < p.y + MURK_R; y += CELL) for (let x = x0; x < p.x + MURK_R; x += CELL) {
        const k = `${x},${y}`;
        if (done.has(k)) continue;
        done.add(k);
        const a = [at(x, y), at(x + CELL, y), at(x + CELL, y + CELL), at(x, y + CELL)];
        if (Math.max(...a) < 0.01) continue;
        const q = [[x, y], [x + CELL, y], [x + CELL, y + CELL], [x, y + CELL]];
        for (const i of [0, 1, 2, 0, 2, 3]) { pos.push(q[i][0], 0.05, -q[i][1]); alpha.push(a[i]); }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aA', new THREE.Float32BufferAttribute(alpha, 1));
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
    this.mesh.visible = pos.length > 0;
  }
}
