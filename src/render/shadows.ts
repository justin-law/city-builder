import * as THREE from 'three';
import { SUN, SUN_ELEVATION } from './toon';

/**
 * Ground shadows without shadow maps. Every caster is drawn a second time,
 * squashed onto a plane just above the ground along the sun's direction. The
 * squashed copy writes nothing but alpha = 0 into the picture; the final pass
 * darkens wherever alpha is 0. Because it only sets a flag, overlapping
 * shadows never darken twice, and the depth test hides shadows behind
 * buildings. Shadows land on the ground only (not on other buildings' walls).
 */
const elevation = THREE.MathUtils.degToRad(SUN_ELEVATION);
export const SHADOW = {
  /** Direction the light travels (unit vector, pointing down). */
  uLight: { value: new THREE.Vector3(-SUN.x * Math.cos(elevation), -Math.sin(elevation), -SUN.y * Math.cos(elevation)).normalize() },
  /** Height of the plane shadows land on: above kerbs, markings and parking paint. */
  uPlane: { value: 0.3 },
};

const project = /* glsl */ `
  uniform vec3 uLight;
  uniform float uPlane;
  varying float vH;
  vec4 onGround(vec4 w) {
    vH = w.y;
    w.xyz += uLight * (max(0.0, w.y - uPlane) / max(0.05, -uLight.y));
    w.y = uPlane;
    return w;
  }`;

// Only what stands above the plane casts: flat paving, roads and markings are discarded.
const fragment = /* glsl */ `
  uniform float uPlane;
  varying float vH;
  void main() { if (vH < uPlane + 0.15) discard; gl_FragColor = vec4(0.0); }`;

const blend = {
  transparent: true, // drawn after everything solid
  depthWrite: false,
  side: THREE.DoubleSide,
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.OneFactor, // colour: untouched
  blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.ZeroFactor, // alpha: 0
} as const;

/**
 * For ordinary meshes, and (a twin of it) for instanced ones. One material drawn both ways makes three.js
 * work out which shader to use afresh at every switch between the two, many times a frame.
 */
const shadowMaterialFor = () => new THREE.ShaderMaterial({
  uniforms: SHADOW,
  vertexShader: /* glsl */ `${project}
    void main() {
      vec4 p = vec4(position, 1.0);
      #ifdef USE_INSTANCING
        p = instanceMatrix * p;
      #endif
      gl_Position = projectionMatrix * viewMatrix * onGround(modelMatrix * p);
    }`,
  fragmentShader: fragment,
  ...blend,
});
export const shadowMaterial = shadowMaterialFor(), instancedShadowMaterial = shadowMaterialFor();

/** For the car meshes, which place and turn each instance in their own vertex shader (`styles`: several body shapes, see carMesh.ts). */
export function carShadowMaterial(uAlpha: { value: number }, styles = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...SHADOW, uAlpha },
    defines: styles ? { STYLES: '' } : {},
    vertexShader: /* glsl */ `${project}
      attribute vec4 aPrev;
      attribute vec4 aCurr;
      #ifdef STYLES
        attribute vec4 aColor;
        attribute vec3 aPos1, aPos2;
      #endif
      uniform float uAlpha;
      void main() {
        vec3 q = position;
        #ifdef STYLES
          if (aColor.w > 1.5) q = aPos2; else if (aColor.w > 0.5) q = aPos1; else if (aColor.w > 0.1) q *= vec3(0.84, 0.97, 0.93);
        #endif
        vec3 p = mix(aPrev.xyz, aCurr.xyz, uAlpha);
        float d = mod(aCurr.w - aPrev.w + 3.14159265, 6.28318531) - 3.14159265;
        float ang = aPrev.w + d * uAlpha;
        if (distance(aPrev.xyz, aCurr.xyz) > 25.0) { p = aCurr.xyz; ang = aCurr.w; }
        float c = cos(ang), s = sin(ang);
        vec3 lp = vec3(q.x * c + q.z * s, q.y, -q.x * s + q.z * c);
        gl_Position = projectionMatrix * viewMatrix * onGround(vec4(lp + p, 1.0));
      }`,
    fragmentShader: fragment,
    ...blend,
  });
}

/** A shadow-casting twin of a mesh (shares its geometry; for instanced meshes, its instance matrices too). */
export function shadowOf(mesh: THREE.Mesh): THREE.Mesh {
  let s: THREE.Mesh;
  if ((mesh as THREE.InstancedMesh).isInstancedMesh) {
    const im = mesh as THREE.InstancedMesh, twin = new THREE.InstancedMesh(im.geometry, instancedShadowMaterial, im.count);
    twin.instanceMatrix = im.instanceMatrix;
    twin.count = im.count;
    s = twin;
  } else s = new THREE.Mesh(mesh.geometry, shadowMaterial);
  s.frustumCulled = false;
  s.renderOrder = 1;
  return s;
}
