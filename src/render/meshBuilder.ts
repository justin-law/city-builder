import * as THREE from 'three';

type RGB = [number, number, number];

/** A cached block of triangles. */
export interface Chunk {
  P: Float32Array;
  C: Float32Array;
  N: Float32Array;
}

/** Concatenate cached chunks into one geometry. */
export function joinChunks(chunks: Chunk[]): THREE.BufferGeometry {
  let n = 0;
  for (const c of chunks) n += c.P.length;
  const P = new Float32Array(n), C = new Float32Array(n), N = new Float32Array(n);
  let o = 0;
  for (const c of chunks) { P.set(c.P, o); C.set(c.C, o); N.set(c.N, o); o += c.P.length; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('color', new THREE.BufferAttribute(C, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  return g;
}
/** Boxes starting this high (m) are off the ground and get a bottom face by default (see MeshBuilder.box). */
export const RAISED = 0.5;

const colorCache = new Map<string, RGB>();

function rgb(color: string | THREE.Color): RGB {
  if (typeof color !== 'string') return [color.r, color.g, color.b];
  let c = colorCache.get(color);
  if (!c) {
    const t = new THREE.Color(color);
    c = [t.r, t.g, t.b];
    colorCache.set(color, c);
  }
  return c;
}

/** Accumulates coloured triangles into one geometry (positions in Three.js space). */
export class MeshBuilder {
  private P = new Float32Array(1 << 16);
  private C = new Float32Array(1 << 16);
  private N = new Float32Array(1 << 16);
  /** Floats written so far (3 per vertex). */
  n = 0;

  private grow(): void {
    const cap = this.P.length * 2;
    for (const k of ['P', 'C', 'N'] as const) {
      const next = new Float32Array(cap);
      next.set(this[k]);
      this[k] = next;
    }
  }

  tri(a: number[], b: number[], c: number[], color: string | THREE.Color | RGB, n?: number[]): void {
    const [r, g, bl] = Array.isArray(color) ? color : rgb(color);
    let nx: number, ny: number, nz: number;
    if (n) { nx = n[0]; ny = n[1]; nz = n[2]; }
    else {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      nx = uy * vz - uz * vy; ny = uz * vx - ux * vz; nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
    }
    if (this.n + 9 > this.P.length) this.grow();
    const P = this.P, C = this.C, N = this.N, o = this.n;
    P[o] = a[0]; P[o + 1] = a[1]; P[o + 2] = a[2];
    P[o + 3] = b[0]; P[o + 4] = b[1]; P[o + 5] = b[2];
    P[o + 6] = c[0]; P[o + 7] = c[1]; P[o + 8] = c[2];
    for (let k = 0; k < 9; k += 3) { C[o + k] = r; C[o + k + 1] = g; C[o + k + 2] = bl; N[o + k] = nx; N[o + k + 1] = ny; N[o + k + 2] = nz; }
    this.n = o + 9;
  }

  /** Quad a-b-c-d (counter-clockwise seen from the outside). */
  quad(a: number[], b: number[], c: number[], d: number[], color: string | THREE.Color | RGB, n?: number[]): void {
    const col = Array.isArray(color) ? color : rgb(color);
    this.tri(a, b, c, col, n);
    this.tri(a, c, d, col, n);
  }

  /**
   * Box in a rotated local frame: centre (cx, cy) in 2D world (y north), base height y0, local +u = (ux, uy). `under`: give it a
   * bottom face, so that it isn't hollow seen from below (balconies, canopies, beams: Street View looks up at them); by default
   * anything raised clear of the ground has one. Pass false for what sits on something (roof clutter, a tier on a podium).
   */
  box(cx: number, cy: number, w: number, d: number, y0: number, h: number, ux: number, uy: number, color: string | RGB, top?: string, under = y0 >= RAISED): void {
    const vx = -uy, vy = ux;
    const corner = (su: number, sv: number, y: number) => [cx + ux * su * w / 2 + vx * sv * d / 2, y, -(cy + uy * su * w / 2 + vy * sv * d / 2)];
    const y1 = y0 + h;
    const p = [corner(-1, -1, y0), corner(1, -1, y0), corner(1, 1, y0), corner(-1, 1, y0)];
    const q = [corner(-1, -1, y1), corner(1, -1, y1), corner(1, 1, y1), corner(-1, 1, y1)];
    const base = Array.isArray(color) ? color : rgb(color);
    this.quad(q[0], q[1], q[2], q[3], top ? rgb(top) : base, [0, 1, 0]);
    if (under) this.quad(p[0], p[3], p[2], p[1], base, [0, -1, 0]);
    if (h < 0.1) return; // flat pads need no sides
    // Walls take the base colour; the toon shader picks the light or shaded tone from the normal.
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.quad(p[i], p[j], q[j], q[i], base);
    }
  }

  /** Upright prism on a convex quad (corners in 2D world, y north, either way round), as box draws its box. */
  prism(pts: { x: number; y: number }[], y0: number, h: number, color: string, top?: string, under = y0 >= RAISED): void {
    let area = 0;
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; area += a.x * b.y - b.x * a.y; }
    const ring = area >= 0 ? pts : [...pts].reverse(), y1 = y0 + h;
    const p = ring.map((c) => [c.x, y0, -c.y]), q = ring.map((c) => [c.x, y1, -c.y]);
    const base = rgb(color);
    this.quad(q[0], q[1], q[2], q[3], top ? rgb(top) : base, [0, 1, 0]);
    if (under) this.quad(p[0], p[3], p[2], p[1], base, [0, -1, 0]);
    if (h < 0.1) return;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      if (Math.hypot(p[j][0] - p[i][0], p[j][2] - p[i][2]) > 0.01) this.quad(p[i], p[j], q[j], q[i], base);
    }
  }

  /** The triangles written so far, as compact arrays (for caching). */
  take(): Chunk {
    return { P: this.P.slice(0, this.n), C: this.C.slice(0, this.n), N: this.N.slice(0, this.n) };
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.P.slice(0, this.n), 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.C.slice(0, this.n), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.N.slice(0, this.n), 3));
    return g;
  }
}
