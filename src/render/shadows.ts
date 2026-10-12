import * as THREE from 'three';

/**
 * Ground shadows without shadow maps. Every caster is drawn a second time,
 * squashed onto a plane just above the ground along the sun's direction. The
 * squashed copy writes nothing but alpha = 0 into the picture; the final pass
 * darkens wherever alpha is 0. Because it only sets a flag, overlapping
 * shadows never darken twice, and the depth test hides shadows behind
 * buildings. Shadows land on the ground only (not on other buildings' walls).
 */
export const SHADOW = {
  /** Direction the light travels (unit vector, pointing down). */
  uLight: { value: new THREE.Vector3(-0.4, -0.8, -0.4).normalize() },
  /** Height of the plane shadows land on: above kerbs, markings and parking paint. */
  uPlane: { value: 0.3 },
};

/** Aim the shadows: `sun` points towards the light on the ground (x, z), elevation in degrees above the horizon. */
export function setSun(sun: THREE.Vector2, elevation: number): void {
  const e = THREE.MathUtils.degToRad(elevation);
  SHADOW.uLight.value.set(-sun.x * Math.cos(e), -Math.sin(e), -sun.y * Math.cos(e)).normalize();
}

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

/** For ordinary and instanced meshes. */
export const shadowMaterial = new THREE.ShaderMaterial({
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

/** For the car meshes, which place and turn each instance in their own vertex shader. */
export function carShadowMaterial(uAlpha: { value: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...SHADOW, uAlpha },
    vertexShader: /* glsl */ `${project}
      attribute vec4 aPrev;
      attribute vec4 aCurr;
      uniform float uAlpha;
      void main() {
        vec3 p = mix(aPrev.xyz, aCurr.xyz, uAlpha);
        float d = mod(aCurr.w - aPrev.w + 3.14159265, 6.28318531) - 3.14159265;
        float ang = aPrev.w + d * uAlpha;
        if (distance(aPrev.xyz, aCurr.xyz) > 25.0) { p = aCurr.xyz; ang = aCurr.w; }
        float c = cos(ang), s = sin(ang);
        vec3 lp = vec3(position.x * c + position.z * s, position.y, -position.x * s + position.z * c);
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
    const im = mesh as THREE.InstancedMesh, twin = new THREE.InstancedMesh(im.geometry, shadowMaterial, im.count);
    twin.instanceMatrix = im.instanceMatrix;
    twin.count = im.count;
    s = twin;
  } else s = new THREE.Mesh(mesh.geometry, shadowMaterial);
  s.frustumCulled = false;
  s.renderOrder = 1;
  return s;
}
