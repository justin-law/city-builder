import * as THREE from 'three';
import { FLAT_REACH, type FlatFrame } from './globeMath';

/**
 * How flat the globe is drawn (globeMath.ts onGlobe), for every shader that puts something on it: one set of uniforms shared by
 * them all, so that nothing on the Earth can be drawn a little off from the rest. (There is only ever one globe.)
 */
export const FLAT_UNIFORMS = {
  uFlat: { value: 0 },
  uFlatC: { value: new THREE.Vector3(1, 0, 0) },
  uFlatE: { value: new THREE.Vector3(0, 0, -1) },
  uFlatN: { value: new THREE.Vector3(0, 1, 0) },
  /** The middle's longitude, Mercator northing, and the cosine of its latitude. */
  uFlatAt: { value: new THREE.Vector3(0, 0, 1) },
};

export function setFlat(f: FlatFrame, flat: number): void {
  const u = FLAT_UNIFORMS;
  u.uFlat.value = flat;
  u.uFlatC.value.set(...f.c);
  u.uFlatE.value.set(...f.e);
  u.uFlatN.value.set(...f.n);
  u.uFlatAt.value.set(f.lon, f.merc, f.cos);
}

/** GLSL: `onGlobe(p)`, where a point of the Earth (radii) is drawn. The same sums as globeMath.ts onGlobe. */
export const FLAT_GLSL = /* glsl */ `
  uniform float uFlat; uniform vec3 uFlatC, uFlatE, uFlatN, uFlatAt;
  vec3 onGlobe(vec3 p) {
    if (uFlat <= 0.0) return p;
    float r = length(p);
    vec3 u = p / r;
    float lat = clamp(asin(clamp(u.y, -1.0, 1.0)), -1.5, 1.5), dl = atan(-u.z, u.x) - uFlatAt.x;
    dl -= 6.283185307 * floor(dl / 6.283185307 + 0.5);
    float x = dl * uFlatAt.z, y = (log(tan(0.785398163 + lat * 0.5)) - uFlatAt.y) * uFlatAt.z;
    float k = uFlat * (1.0 - smoothstep(${FLAT_REACH[0].toFixed(3)}, ${FLAT_REACH[1].toFixed(3)}, acos(clamp(dot(u, uFlatC), -1.0, 1.0))));
    return mix(p, uFlatC * r + uFlatE * x + uFlatN * y, k);
  }`;
