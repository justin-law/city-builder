import * as THREE from 'three';
import { joinChunks, type Chunk } from './meshBuilder';
import { toonMaterial } from './toon';
import { waterDepth } from '../world/water';

/**
 * Demolition effects. When a building or road disappears from the world, its
 * last mesh stays behind for a moment: buildings shudder, then drop into the
 * ground in a cloud of dust with debris flying off; roads crack, and bridges
 * fall into the water. Purely cosmetic: the world has already changed.
 */
const MAX_PARTICLES = 3000;
const DUST = ['#d8cdb4', '#c9bc9f', '#e6dcc6', '#b7aa90'].map((c) => new THREE.Color(c));
const SPLASH = ['#e8f6ff', '#9fdcf5', '#ffffff'].map((c) => new THREE.Color(c));
const DEBRIS = ['#7d766b', '#9a8f7e', '#5e5a55', '#a8553f'].map((c) => new THREE.Color(c));

interface Wreck {
  mesh: THREE.Mesh;
  t0: number;
  dur: number;
  kind: 'building' | 'road';
  height: number;
  /** Footprint size, metres (drives how much dust it makes). */
  size: number;
  /** Vertex positions (local to the mesh) to emit particles from. */
  pts: Float32Array;
  lifted: boolean; // a bridge or viaduct: falls instead of sinking
  /** Half extents of the footprint, for the dust cloud at the base. */
  hx: number;
  hz: number;
}

export class Demolitions {
  readonly group = new THREE.Group();
  private wrecks: Wreck[] = [];
  // The same paving colours as the standing meshes (see toonMaterial), so nothing changes colour as it comes down.
  private mats = { building: toonMaterial({ paving: 'ground' }), road: toonMaterial({ paving: 'all' }) };
  private parts: THREE.InstancedMesh;
  // Particle state: position, velocity, age, life, size, kind (0 dust, 1 debris).
  private px = new Float32Array(MAX_PARTICLES); private py = new Float32Array(MAX_PARTICLES); private pz = new Float32Array(MAX_PARTICLES);
  private vx = new Float32Array(MAX_PARTICLES); private vy = new Float32Array(MAX_PARTICLES); private vz = new Float32Array(MAX_PARTICLES);
  private age = new Float32Array(MAX_PARTICLES); private life = new Float32Array(MAX_PARTICLES);
  private size = new Float32Array(MAX_PARTICLES); private kind = new Uint8Array(MAX_PARTICLES);
  private spin = new Float32Array(MAX_PARTICLES);
  private n = 0;
  private last = 0;
  private m4 = new THREE.Matrix4(); private q = new THREE.Quaternion(); private v = new THREE.Vector3(); private s = new THREE.Vector3();
  private e = new THREE.Euler();

  constructor() {
    this.parts = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.5, 0), toonMaterial(), MAX_PARTICLES);
    this.parts.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3);
    this.parts.count = 0;
    this.parts.frustumCulled = false;
    this.group.add(this.parts);
  }

  get active(): boolean {
    return this.wrecks.length > 0 || this.n > 0;
  }

  /** Start demolishing a mesh chunk (world coordinates). */
  add(chunk: Chunk, kind: 'building' | 'road', now = performance.now()): void {
    if (!chunk.P.length) return;
    const geo = joinChunks([chunk]);
    const P = geo.getAttribute('position').array as Float32Array;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, top = 0, bottom = Infinity;
    for (let i = 0; i < P.length; i += 3) {
      x0 = Math.min(x0, P[i]); x1 = Math.max(x1, P[i]);
      z0 = Math.min(z0, P[i + 2]); z1 = Math.max(z1, P[i + 2]);
      top = Math.max(top, P[i + 1]); bottom = Math.min(bottom, P[i + 1]);
    }
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    geo.translate(-cx, 0, -cz);
    const mesh = new THREE.Mesh(geo, this.mats[kind]);
    mesh.position.set(cx, 0, cz);
    mesh.frustumCulled = false;
    this.group.add(mesh);
    const local = geo.getAttribute('position').array as Float32Array;
    // Emit from the structure, not the flat lot or road surface, where there is one.
    const tall: number[] = [];
    for (let i = 0; i < local.length; i += 9) if (local[i + 1] > 0.8 || kind === 'road') tall.push(local[i], local[i + 1], local[i + 2]);
    const pts = Float32Array.from(tall.length ? tall : Array.from(local.slice(0, 900)));
    const size = Math.hypot(x1 - x0, z1 - z0);
    const lifted = kind === 'road' && top > 5; // a bridge or viaduct deck
    void bottom;
    const dur = kind === 'building' ? 1500 + Math.min(1500, top * 12) : lifted ? 1800 : 900;
    this.wrecks.push({ mesh, t0: now, dur, kind, height: top, size, pts, lifted, hx: (x1 - x0) / 2, hz: (z1 - z0) / 2 });
    // An initial burst.
    this.burst(mesh, pts, kind === 'building' ? Math.min(140, 20 + size * 1.2) : Math.min(90, 10 + size * 0.4), kind === 'building' ? 0.5 : 0.35);
  }

  /** Spawn n particles at random emitter points of a wreck (debrisShare of them as debris). */
  private burst(mesh: THREE.Mesh, pts: Float32Array, n: number, debrisShare: number, splash = false): void {
    const count = pts.length / 3;
    for (let k = 0; k < n && this.n < MAX_PARTICLES; k++) {
      const j = ((Math.random() * count) | 0) * 3, i = this.n++;
      const debris = Math.random() < debrisShare;
      this.px[i] = mesh.position.x + pts[j] * mesh.scale.x;
      this.py[i] = Math.max(0.3, mesh.position.y + pts[j + 1] * mesh.scale.y);
      this.pz[i] = mesh.position.z + pts[j + 2] * mesh.scale.z;
      const a = Math.random() * Math.PI * 2, sp = debris ? 4 + Math.random() * 9 : 1 + Math.random() * 3;
      this.vx[i] = Math.cos(a) * sp; this.vz[i] = Math.sin(a) * sp;
      this.vy[i] = debris ? 5 + Math.random() * 9 : 0.6 + Math.random() * 1.8;
      this.age[i] = 0;
      this.life[i] = debris ? 1.2 + Math.random() * 0.8 : 1.6 + Math.random() * 1.6;
      this.size[i] = debris ? 0.5 + Math.random() * 0.9 : 2 + Math.random() * 3;
      this.kind[i] = debris ? 1 : 0;
      this.spin[i] = Math.random() * 10;
      if (splash && waterDepth(this.px[i], -this.pz[i]) <= 0) { this.n--; continue; } // only over water
      if (splash) { this.py[i] = 0.4; this.vy[i] = 6 + Math.random() * 10; this.size[i] = 0.8 + Math.random() * 1.6; this.kind[i] = 1; }
      const pal = splash ? SPLASH : debris ? DEBRIS : DUST;
      const c = pal[(Math.random() * pal.length) | 0];
      this.parts.instanceColor!.setXYZ(i, c.r, c.g, c.b);
    }
  }

  /** Ground-hugging dust around a wreck's footprint, bigger for taller buildings. */
  private cloud(k: Wreck, n: number): void {
    const big = Math.min(3, 1 + k.height / 40);
    for (let q = 0; q < n && this.n < MAX_PARTICLES; q++) {
      const i = this.n++, a = Math.random() * Math.PI * 2;
      const ex = Math.cos(a) * (k.hx * 0.8 + 2), ez = Math.sin(a) * (k.hz * 0.8 + 2);
      this.px[i] = k.mesh.position.x + ex * Math.random(); this.pz[i] = k.mesh.position.z + ez * Math.random();
      this.py[i] = 0.5 + Math.random() * 3 * big;
      this.vx[i] = Math.cos(a) * (3 + Math.random() * 5) * big; this.vz[i] = Math.sin(a) * (3 + Math.random() * 5) * big;
      this.vy[i] = 0.5 + Math.random() * 2;
      this.age[i] = 0; this.life[i] = 2 + Math.random() * 2;
      this.size[i] = (3 + Math.random() * 4) * big;
      this.kind[i] = 0; this.spin[i] = Math.random() * 4;
      const c = DUST[(Math.random() * DUST.length) | 0];
      this.parts.instanceColor!.setXYZ(i, c.r, c.g, c.b);
    }
  }

  /** Advance the effects. Returns true while anything is still moving (so the view keeps rendering). */
  tick(now: number): boolean {
    const dt = Math.min(0.05, this.last ? (now - this.last) / 1000 : 0);
    this.last = now;
    if (!this.active) return false;
    // Wrecks: shudder, then sink (buildings), drop (bridges) or crumble (roads).
    for (let w = this.wrecks.length - 1; w >= 0; w--) {
      const k = this.wrecks[w], t = (now - k.t0) / k.dur;
      const m = k.mesh;
      if (t >= 1) {
        this.group.remove(m);
        m.geometry.dispose();
        this.wrecks.splice(w, 1);
        continue;
      }
      if (k.kind === 'building') {
        const shake = t < 0.2 ? 1 : Math.max(0, 1 - (t - 0.2) * 1.5);
        const base = m.userData.base ?? (m.userData.base = { x: m.position.x, z: m.position.z });
        m.position.x = base.x + (Math.random() - 0.5) * 0.5 * shake;
        m.position.z = base.z + (Math.random() - 0.5) * 0.5 * shake;
        const c = Math.max(0, (t - 0.15) / 0.85), e = c * c;
        m.position.y = -k.height * 1.05 * e; // straight down, like an implosion
        m.scale.y = 1 - 0.35 * e;
        m.rotation.z = Math.sin(t * 9) * 0.012 * shake;
        if (c > 0 && Math.random() < 0.9) this.burst(m, k.pts, Math.min(14, 2 + k.size * 0.08), 0.2); // dust rolls out as it falls
        if (c > 0 && c < 0.95) this.cloud(k, Math.min(10, 1 + k.height * 0.08)); // and billows out along the ground
      } else if (k.lifted) {
        const c = Math.max(0, (t - 0.12) / 0.88);
        m.position.y = -0.5 * 30 * (c * k.dur / 1000) ** 2; // falls under gravity
        m.rotation.x = Math.sin(c * 2.2) * 0.04;
        if (Math.random() < 0.6) this.burst(m, k.pts, 3, 0.4);
        if (c > 0.35 && c < 0.9) this.burst(m, k.pts, 6, 0, true); // spray where it hits the water
      } else {
        const c = Math.max(0, (t - 0.3) / 0.7);
        m.position.y = -1.5 * c; // breaks up and sinks under the dust
        if (t < 0.5 && Math.random() < 0.7) this.burst(m, k.pts, 3, 0.5);
      }
    }
    // Particles: dust billows and settles; debris arcs and bounces.
    let j = 0;
    const arr = this.parts.instanceMatrix.array as Float32Array, col = this.parts.instanceColor!.array as Float32Array;
    for (let i = 0; i < this.n; i++) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) continue;
      const f = this.age[i] / this.life[i];
      if (this.kind[i] === 0) {
        const damp = Math.exp(-1.8 * dt);
        this.vx[i] *= damp; this.vz[i] *= damp; this.vy[i] *= Math.exp(-0.8 * dt);
      } else {
        this.vy[i] -= 30 * dt;
      }
      this.px[i] += this.vx[i] * dt; this.py[i] += this.vy[i] * dt; this.pz[i] += this.vz[i] * dt;
      if (this.py[i] < 0.2) { this.py[i] = 0.2; this.vy[i] *= -0.3; this.vx[i] *= 0.6; this.vz[i] *= 0.6; }
      const s = this.kind[i] === 0 ? this.size[i] * (0.6 + 1.6 * f) * (f > 0.75 ? (1 - f) / 0.25 : 1) : this.size[i];
      this.e.set(this.spin[i] * f, this.spin[i] * 0.7 * f, 0);
      this.q.setFromEuler(this.e);
      this.m4.compose(this.v.set(this.px[i], this.py[i], this.pz[i]), this.q, this.s.set(s, s * (this.kind[i] ? 0.6 : 0.8), s));
      // Compact live particles to the front.
      if (j !== i) {
        this.px[j] = this.px[i]; this.py[j] = this.py[i]; this.pz[j] = this.pz[i];
        this.vx[j] = this.vx[i]; this.vy[j] = this.vy[i]; this.vz[j] = this.vz[i];
        this.age[j] = this.age[i]; this.life[j] = this.life[i]; this.size[j] = this.size[i]; this.kind[j] = this.kind[i]; this.spin[j] = this.spin[i];
        col[j * 3] = col[i * 3]; col[j * 3 + 1] = col[i * 3 + 1]; col[j * 3 + 2] = col[i * 3 + 2];
      }
      this.m4.toArray(arr, j * 16);
      j++;
    }
    this.n = j;
    this.parts.count = j;
    this.parts.instanceMatrix.needsUpdate = true;
    this.parts.instanceColor!.needsUpdate = true;
    return true;
  }
}
