import * as THREE from 'three';
import { toonMaterial } from './toon';

const RED = new THREE.Color('#e5322d'), AMBER = new THREE.Color('#f4b000'), GREEN = new THREE.Color('#32c45a');

/** Traffic signal poles and lamps: two instanced draws, lamp colours updated only when lights change. */
export class SignalMesh {
  readonly group = new THREE.Group();
  private poles: THREE.InstancedMesh | null = null;
  private lamps: THREE.InstancedMesh | null = null;
  private last = new Uint8Array(0);
  private readonly poleGeo = new THREE.BoxGeometry(0.35, 5, 0.35).translate(0, 2.5, 0);
  private readonly lampGeo = new THREE.BoxGeometry(0.9, 1.4, 0.9).translate(0, 5.4, 0);
  private readonly poleMat = toonMaterial({ color: '#3a3d42' });
  private readonly lampMat = new THREE.MeshBasicMaterial();

  /** heads: x, y, height, angle per signal head (world coordinates). */
  setHeads(heads: Float32Array): void {
    for (const m of [this.poles, this.lamps]) if (m) { this.group.remove(m); m.dispose(); }
    const n = heads.length / 4;
    this.poles = new THREE.InstancedMesh(this.poleGeo, this.poleMat, Math.max(1, n));
    this.lamps = new THREE.InstancedMesh(this.lampGeo, this.lampMat, Math.max(1, n));
    this.poles.count = this.lamps.count = n;
    const m = new THREE.Matrix4();
    for (let k = 0; k < n; k++) {
      m.makeRotationY(heads[k * 4 + 3]);
      m.setPosition(heads[k * 4], heads[k * 4 + 2], -heads[k * 4 + 1]);
      this.poles.setMatrixAt(k, m);
      this.lamps.setMatrixAt(k, m);
      this.lamps.setColorAt(k, RED);
    }
    this.poles.frustumCulled = this.lamps.frustumCulled = false;
    this.group.add(this.poles, this.lamps);
    this.last = new Uint8Array(n);
  }

  /** Returns true if any lamp changed colour. */
  setLights(lights: Uint8Array): boolean {
    const lamps = this.lamps;
    if (!lamps || lights.length !== this.last.length) return false;
    let changed = false;
    for (let k = 0; k < lights.length; k++) {
      if (lights[k] === this.last[k]) continue;
      this.last[k] = lights[k];
      lamps.setColorAt(k, lights[k] === 2 ? GREEN : lights[k] === 1 ? AMBER : RED);
      changed = true;
    }
    if (changed && lamps.instanceColor) lamps.instanceColor.needsUpdate = true;
    return changed;
  }
}
