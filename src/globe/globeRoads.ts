import * as THREE from 'three';
import { overviewGeometry, type Overviews } from '../lowres/farRoads';
import { LOOK, MUTE_GLSL } from '../render/toon';
import { unmerc, type PlaneCell } from '../world/plane';
import { GRADE_GLSL, GRADE_UNIFORMS } from './globeTiles';
import { toSphere, type Vec3 } from './globeMath';

const VERT = /* glsl */ `
  attribute vec3 aSide, aColour; attribute float aWidth, aAlpha; uniform float uPerPx, uRoads, uBuilt;
  varying vec3 vC; varying float vA;
  void main() {
    vC = aColour; vA = aAlpha * (aWidth > 0.0 ? uRoads : uBuilt);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    // (a pixel is further across the further off it is)
    if (aWidth > 0.0) mv.xy += normalize((modelViewMatrix * vec4(aSide, 0.0)).xy + vec2(1e-6)) * aWidth * 0.5 * uPerPx * -mv.z;
    gl_Position = projectionMatrix * mv;
  }`;
const FRAG = /* glsl */ `
  uniform vec3 uToneTop;
  ${MUTE_GLSL}
  ${GRADE_GLSL}
  varying vec3 vC; varying float vA;
  void main() {
    gl_FragColor = vec4(graded(mute(vC * uToneTop)), vA);
  }`;

/** Which level for how high (Earth radii): the same as the map's at the handover. */
const SECOND_BELOW = 0.06;
/** Above this only the places that are built up are left, and the city dots. */
const ROADS_FADE_FROM = 0.25, ROADS_FADE_TO = 0.5;
/** And above this those have gone too. */
const BUILT_FADE_FROM = 0.8, BUILT_FADE_TO = 1.6;

interface Held { mesh: THREE.Mesh | null; going: boolean }

/** The built cells on the sphere: what the map's FarRoads draws, so that nothing changes at the handover. One draw call a cell. */
export class GlobeRoads {
  private held = new Map<string, Held>();
  private material: THREE.ShaderMaterial;

  constructor(private scene: THREE.Scene, private store: Overviews, post: Record<string, { value: unknown }>, private kick: () => void) {
    this.material = new THREE.ShaderMaterial({
      uniforms: { ...GRADE_UNIFORMS(post), uPerPx: { value: 1 }, uRoads: { value: 1 }, uBuilt: { value: 1 }, uRes: { value: new THREE.Vector2(1, 1) }, uToneTop: LOOK.uToneTop, uMute: LOOK.uMute },
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
    });
  }

  frame(alt: number, h: number, w: number, dpr: number, fov: number): void {
    const lod = alt < SECOND_BELOW ? 1 : 2, u = this.material.uniforms;
    u.uPerPx.value = (2 * Math.tan((fov * Math.PI) / 360)) / h;
    (u.uRes.value as THREE.Vector2).set(w * dpr, h * dpr);
    const fade = 1 - THREE.MathUtils.smoothstep(alt, BUILT_FADE_FROM, BUILT_FADE_TO);
    u.uBuilt.value = fade;
    u.uRoads.value = 1 - THREE.MathUtils.smoothstep(alt, ROADS_FADE_FROM, ROADS_FADE_TO);
    for (const e of this.store.cells()) {
      const key = `${e.id}/${lod}`;
      let held = this.held.get(key);
      if (!held) {
        const made: Held = { mesh: null, going: true };
        held = made;
        this.held.set(key, made);
        void this.store.lod(e.id, e.rev, lod).then((o) => {
          made.going = false;
          if (!o) return;
          const c: PlaneCell = e.cell, g = overviewGeometry(o, (x, y) => toSphere(unmerc({ x: c.x + x, y: c.y + y }), 1.00002), (p: Vec3) => p);
          made.mesh = new THREE.Mesh(g, this.material);
          made.mesh.frustumCulled = false;
          made.mesh.renderOrder = 1.5;
          made.mesh.visible = false;
          this.scene.add(made.mesh);
          this.kick();
        });
      }
    }
    for (const [key, held] of this.held) {
      if (!held.mesh) continue;
      held.mesh.visible = key.endsWith(`/${lod}`) && fade > 0;
    }
  }

  dispose(): void {
    for (const h of this.held.values()) if (h.mesh) { this.scene.remove(h.mesh); h.mesh.geometry.dispose(); }
    this.material.dispose();
  }
}
