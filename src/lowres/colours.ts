import * as THREE from 'three';
import { ROUND } from '../world/plane';

/**
 * The low-resolution world's colours, the same on the map and the globe: a tile is a coded picture (lowres/worker.ts), and these are what its
 * codes come to in linear colour, before the light and the final pass. The sea is the map's own open water (render/water.ts).
 */
export const WATER = new THREE.Color('#2c82c6'), WOOD = new THREE.Color('#4f8a3c'), ICE = new THREE.Color('#eef3f6'), SAND = new THREE.Color('#e3d29a');

/** GLSL: what lies on the grass from a tile's picture: its colour, and how much of it. */
export const COVER_GLSL = /* glsl */ `
  uniform vec3 uWood, uIce, uSand;
  vec4 coverOf(vec3 t) {
    float ice = smoothstep(0.75, 1.0, t.b), sand = smoothstep(0.2, 0.6, t.b) * (1.0 - ice);
    return vec4(mix(mix(uWood, uSand, sand), uIce, ice), max(t.g * 0.55, max(sand, ice) * 0.7));
  }`;
export const coverUniforms = () => ({ uWater: { value: WATER }, uWood: { value: WOOD }, uIce: { value: ICE }, uSand: { value: SAND } });

/** GLSL: where a tile leaves out its own water, for a real cell's picture to draw (lowres/realLook.ts). */
export const IN_REAL_GLSL = /* glsl */ `
  uniform vec4 uReal[8];
  /** Is this point of a tile (0 to 1 across it, row 0 at the north) in a cell whose picture says where the water is? */
  bool inReal(vec2 p) {
    for (int i = 0; i < 8; i++) { vec4 r = uReal[i]; if (r.z > r.x && p.x > r.x && p.x < r.z && p.y > r.y && p.y < r.w) return true; }
    return false;
  }`;
const REAL_TILE_BOXES = 8;
/** Boxes of the plane as the tile's own coordinates, those that touch it first. */
export function realBoxesIn(z: number, x: number, y: number, boxes: { x0: number; y0: number; x1: number; y1: number }[], out: THREE.Vector4[]): void {
  const n = 2 ** z;
  let k = 0;
  for (const b of boxes) {
    if (k >= REAL_TILE_BOXES) break;
    let u0 = (b.x0 / ROUND + 0.5) * n - x;
    const v0 = (0.5 - b.y1 / ROUND) * n - y, v1 = (0.5 - b.y0 / ROUND) * n - y, wide = ((b.x1 - b.x0) / ROUND) * n;
    // (round the Earth: whichever way is nearer)
    u0 -= Math.round((u0 + wide / 2 - 0.5) / n) * n;
    const u1 = u0 + wide;
    if (u1 <= 0 || u0 >= 1 || v1 <= 0 || v0 >= 1) continue;
    out[k++].set(u0, v0, u1, v1);
  }
  for (; k < REAL_TILE_BOXES; k++) out[k].set(0, 0, -1, -1);
}
export const newRealBoxes = (): THREE.Vector4[] => Array.from({ length: REAL_TILE_BOXES }, () => new THREE.Vector4(0, 0, -1, -1));
