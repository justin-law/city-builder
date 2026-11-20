/**
 * Low-poly foliage shared by the woodland trees (trees.ts) and the yard and
 * street trees baked into lots (buildingMesh.ts).
 */
import * as THREE from 'three';

const T = (1 + Math.sqrt(5)) / 2, L = Math.hypot(1, T);
const ICO_V = [[-1, T, 0], [1, T, 0], [-1, -T, 0], [1, -T, 0], [0, -1, T], [0, 1, T], [0, -1, -T], [0, 1, -T], [T, 0, -1], [T, 0, 1], [-T, 0, -1], [-T, 0, 1]].map((v) => v.map((x) => x / L));
const ICO_F = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];

/** Something that collects coloured triangles (see MeshBuilder). */
interface TriSink { tri(a: number[], b: number[], c: number[], color: [number, number, number]): void }
const colours = new Map<string, THREE.Color>();

/** A tree crown baked into a lot or road mesh: a leafy blob of radius r centred at height y over the 2D point (x, y2d), `tall` times as high as wide. */
export function crown(m: TriSink, x: number, y2d: number, y: number, r: number, color: string, tall = 0.9): void {
  const c = colours.get(color) ?? colours.set(color, new THREE.Color(color)).get(color)!;
  blob(x, y, -y2d, r * 1.08, tall, Math.round(x * 31 + y2d * 17), (p, q, s, shade) => m.tri(p, q, s, [c.r * shade, c.g * shade, c.b * shade]));
}

const rand = (seed: number) => { let s = (seed * 2654435761) >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };

/** A palm's head baked into a lot mesh: fronds r long from the top of its trunk, y high over the 2D point (x, y2d). */
export function palmHead(m: TriSink, x: number, y2d: number, y: number, r: number, color: string): void {
  const c = colours.get(color) ?? colours.set(color, new THREE.Color(color)).get(color)!;
  fronds(x, y, -y2d, r, 5, Math.round(x * 31 + y2d * 17), (p, q, s, shade) => m.tri(p, q, s, [c.r * shade, c.g * shade, c.b * shade]));
}

/**
 * A palm's head of fronds: n arched leaves out from the top of its trunk at (x, y, z), r long, drooping at their tips. Each is drawn
 * from above and from below (two triangles a side, the lower pair a hair under the upper), each side in its own shade: four triangles a frond.
 */
export function fronds(x: number, y: number, z: number, r: number, n: number, seed: number, emit: Emit): void {
  const rnd = rand(seed);
  for (let i = 0; i < n; i++) {
    const a = ((i + rnd() * 0.4) / n) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), w = r * 0.17;
    const base = [x, y, z], tip = [x + c * r, y - r * 0.45, z + s * r], mid = [x + c * r * 0.5, y + r * 0.12, z + s * r * 0.5];
    const l = [mid[0] - s * w, mid[1], mid[2] + c * w], rr = [mid[0] + s * w, mid[1], mid[2] - c * w];
    emit(base, l, tip, 1); emit(base, tip, rr, 1);
    // (the underside 3 cm below: the material draws both sides of every face, so in the same plane as the top the two would fight)
    const dn = (p: number[]) => [p[0], p[1] - 0.03, p[2]];
    emit(dn(base), dn(tip), dn(l), 0.7); emit(dn(base), dn(rr), dn(tip), 0.7);
  }
}

/** Called with one triangle (three.js coordinates) and a brightness for its face. */
export type Emit = (a: number[], b: number[], c: number[], shade: number) => void;

/**
 * A leafy blob: a 20-sided ball of radius r centred at (x, y, z), squashed
 * vertically by `sy`, its corners pushed in and out a little and turned at
 * random, so no two crowns match. Faces lower on the blob are darker.
 */
export function blob(x: number, y: number, z: number, r: number, sy: number, seed: number, emit: Emit): void {
  const rnd = rand(seed), turn = rnd() * Math.PI * 2, cs = Math.cos(turn), sn = Math.sin(turn);
  const v = ICO_V.map((p) => {
    const k = r * (0.84 + rnd() * 0.3);
    return [x + (p[0] * cs + p[2] * sn) * k, y + p[1] * k * sy, z + (-p[0] * sn + p[2] * cs) * k];
  });
  for (let f = 0; f < ICO_F.length; f += 3) {
    const a = v[ICO_F[f]], b = v[ICO_F[f + 1]], c = v[ICO_F[f + 2]];
    emit(a, b, c, 0.95 + 0.14 * ((a[1] + b[1] + c[1]) / 3 - y) / (r * sy));
  }
}

/** A cone of `sides` faces: base radius r at height y0, tip at y1 (open underneath). */
export function cone(x: number, z: number, r: number, y0: number, y1: number, sides: number, turn: number, emit: Emit): void {
  for (let i = 0; i < sides; i++) {
    const a0 = turn + (i / sides) * Math.PI * 2, a1 = turn + ((i + 1) / sides) * Math.PI * 2;
    // Counter-clockwise seen from outside.
    emit([x + Math.cos(a1) * r, y0, z + Math.sin(a1) * r], [x + Math.cos(a0) * r, y0, z + Math.sin(a0) * r], [x, y1, z], 1);
  }
}

/** A tapering trunk of `sides` faces from the ground up to height h. */
export function trunk(x: number, z: number, r0: number, r1: number, h: number, sides: number, emit: Emit): void {
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2, a1 = ((i + 1) / sides) * Math.PI * 2;
    const b0 = [x + Math.cos(a0) * r0, 0, z + Math.sin(a0) * r0], b1 = [x + Math.cos(a1) * r0, 0, z + Math.sin(a1) * r0];
    const t0 = [x + Math.cos(a0) * r1, h, z + Math.sin(a0) * r1], t1 = [x + Math.cos(a1) * r1, h, z + Math.sin(a1) * r1];
    emit(b1, b0, t0, 1);
    emit(b1, t0, t1, 1);
  }
}
