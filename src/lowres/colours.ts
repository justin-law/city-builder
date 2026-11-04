import * as THREE from 'three';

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
