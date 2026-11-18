import * as THREE from 'three';
import { localPoint, type Building } from '../world/buildings';
import { footprint } from '../world/wedge';
import { joinChunks, MeshBuilder, type Chunk } from './meshBuilder';
import { toonMaterial } from './toon';

/**
 * Construction. A new building is not simply there: scaffolding goes up round
 * its footprint and the building rises inside it, storey by storey, with a
 * tower crane beside anything tall. Purely cosmetic, like the demolition dust:
 * the world already has the building, and the lot's own mesh takes over when
 * it is finished.
 *
 * While a building is going up it is left out of the lots' chunk meshes
 * (`building`, passed to buildingParts) and drawn here, cut off at the height
 * it has reached.
 */
const SCAFFOLD = '#e0a238', NET = '#8fa7b8', CRANE = '#f2c230', CRANE_DARK = '#3d4048';
/** More new buildings at once than this (a town loading, a big paste) appear without the show. */
const MAX_AT_ONCE = 60;

/**
 * The building in hand, before it is placed, as the site it will be: each of its blocks as a plain netted
 * volume of its true footprint and height (so its size and how it sits by its neighbours are exact, but not
 * its finished look), scaffold poles at the corners and a tower crane beside it. `chunk` is the finished
 * mesh, for the very top (roof plant, spires).
 */
export function siteGhost(b: Building, chunk: Chunk): Chunk {
  const m = new MeshBuilder();
  const solid = b.blocks.filter((k) => k.h >= 0.05 && !(k.plain && k.w === 1.9 && k.d === 4.4)); // not the parked cars
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity, top = 0;
  for (const k of solid) {
    const y0 = k.y0 ?? 0, h = k.h + (k.roof === 'gable' || k.roof === 'hip' || k.roof === 'mansard' ? k.rise ?? 2.6 : 0);
    const c = localPoint(b, k.u, k.v);
    if (k.taper) m.prism(footprint(k.u, k.v, k.w, k.d, k.taper).map(([u, v]) => localPoint(b, u, v)), y0, h, NET, SCAFFOLD); // (on a wedge lot)
    else m.box(c.x, c.y, k.w, k.d, y0, h, b.ux, b.uy, NET, SCAFFOLD);
    u0 = Math.min(u0, k.u - k.w / 2); u1 = Math.max(u1, k.u + k.w / 2);
    v0 = Math.min(v0, k.v - k.d / 2); v1 = Math.max(v1, k.v + k.d / 2);
    top = Math.max(top, y0 + h);
  }
  if (!solid.length) { u0 = -b.w / 2; u1 = b.w / 2; v0 = 0; v1 = b.d; } // (a park, a car park: just the crane by the lot)
  for (let i = 1; i < chunk.P.length; i += 3) top = Math.max(top, chunk.P[i]);
  const P = (u: number, v: number) => localPoint(b, u, v);
  const pad = 1.1, U0 = u0 - pad, U1 = u1 + pad, V0 = v0 - pad, V1 = v1 + pad;
  if (solid.length) for (const [u, v] of [[U0, V0], [U0, V1], [U1, V0], [U1, V1]]) { const p = P(u, v); m.box(p.x, p.y, 0.4, 0.4, 0, top + 1.5, b.ux, b.uy, SCAFFOLD); }
  // The crane: its mast a storey or two above the top, its jib reaching back over the site.
  const H = Math.max(top, 6) + 10, reach = Math.max(14, Math.hypot(U1 - U0, V1 - V0) * 0.7), vm = (V0 + V1) / 2;
  const at = P(U1 + 3, vm), jib = P(U1 + 3 - (reach / 2 - 4), vm), weight = P(U1 + 3 + 6, vm);
  m.box(at.x, at.y, 3.4, 3.4, 0, 0.6, b.ux, b.uy, CRANE_DARK);
  m.box(at.x, at.y, 1.6, 1.6, 0, H, b.ux, b.uy, CRANE);
  m.box(jib.x, jib.y, reach + 8, 1.2, H, 1.3, b.ux, b.uy, CRANE); // jib and counter-jib
  m.box(weight.x, weight.y, 4, 2.2, H - 0.6, 1.6, b.ux, b.uy, CRANE_DARK); // counterweight
  m.box(at.x, at.y, 2.4, 2.4, H, 2.6, b.ux, b.uy, CRANE_DARK); // cab
  m.box(at.x, at.y, 0.6, 0.6, H + 2.6, 4, b.ux, b.uy, CRANE); // apex
  const hook = P(U1 + 3 - reach * 0.6, vm);
  m.box(hook.x, hook.y, 0.12, 0.12, Math.max(top, 2) + 2, H - Math.max(top, 2) - 2, b.ux, b.uy, CRANE_DARK); // the hook's cable
  return m.take();
}

interface Site {
  id: number;
  t0: number;
  dur: number;
  top: number;
  clip: { value: number };
  group: THREE.Group;
  poles: THREE.Mesh;
  ring: THREE.Mesh;
  jib: THREE.Mesh | null;
}

export class Constructions {
  readonly group = new THREE.Group();
  /** Buildings going up right now (left out of the lot meshes). */
  readonly building = new Set<number>();
  private sites: Site[] = [];
  private scaffoldMat = toonMaterial();
  /** Called when buildings are finished, so the lot meshes can take them back. */
  onDone: (() => void) | null = null;

  get active(): boolean {
    return this.sites.length > 0;
  }

  /** Start building these (their lot meshes come from `mesh`). Returns whether any were taken on. */
  add(list: Building[], mesh: (b: Building) => Chunk, now = performance.now()): boolean {
    if (!list.length || list.length > MAX_AT_ONCE) return false;
    list.forEach((b, k) => this.start(b, mesh(b), now + k * 90)); // a few at a time, not all in step
    return true;
  }

  private start(b: Building, chunk: Chunk, now: number): void {
    const solid = b.blocks.filter((k) => k.h >= 2 && !(k.plain && k.w === 1.9 && k.d === 4.4)); // not the parked cars
    if (!solid.length || !chunk.P.length) return;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity, top = 0;
    for (const k of solid) {
      u0 = Math.min(u0, k.u - k.w / 2); u1 = Math.max(u1, k.u + k.w / 2);
      v0 = Math.min(v0, k.v - k.d / 2); v1 = Math.max(v1, k.v + k.d / 2);
      top = Math.max(top, (k.y0 ?? 0) + k.h + (k.roof === 'gable' || k.roof === 'hip' || k.roof === 'mansard' ? k.rise ?? 2.6 : 0));
    }
    for (let i = 1; i < chunk.P.length; i += 3) top = Math.max(top, chunk.P[i]); // roof plant, spires
    const clip = { value: 0.3 };
    const group = new THREE.Group();
    const body = new THREE.Mesh(joinChunks([chunk]), toonMaterial({ paving: 'ground', clip, snow: true }));
    body.frustumCulled = false;
    group.add(body);

    // Scaffolding a metre out from the walls: corner and side poles (scaled to the height reached), and a walkway with netting at the top.
    const P = (u: number, v: number) => localPoint(b, u, v);
    const pad = 1.1, U0 = u0 - pad, U1 = u1 + pad, V0 = v0 - pad, V1 = v1 + pad;
    const pm = new MeshBuilder();
    const spots: [number, number][] = [];
    for (const [a0, a1, fixed, alongU] of [[U0, U1, V0, true], [U0, U1, V1, true], [V0, V1, U0, false], [V0, V1, U1, false]] as const) {
      const n = Math.max(1, Math.round((a1 - a0) / 6));
      for (let i = 0; i < n; i++) { const a = a0 + ((a1 - a0) * i) / n; spots.push(alongU ? [a, fixed] : [fixed, a]); }
    }
    for (const [u, v] of spots) { const p = P(u, v); pm.box(p.x, p.y, 0.22, 0.22, 0, 1, b.ux, b.uy, SCAFFOLD); }
    const poles = new THREE.Mesh(pm.build(), this.scaffoldMat);
    const rm = new MeshBuilder();
    const mid = P((U0 + U1) / 2, (V0 + V1) / 2);
    const w = U1 - U0, d = V1 - V0;
    for (const s of [-1, 1]) {
      const f = P((U0 + U1) / 2, (V0 + V1) / 2 + (s * d) / 2), e = P((U0 + U1) / 2 + (s * w) / 2, (V0 + V1) / 2);
      rm.box(f.x - mid.x, f.y - mid.y, w + 0.3, 0.3, -1.6, 0.25, b.ux, b.uy, SCAFFOLD); // walkway
      rm.box(e.x - mid.x, e.y - mid.y, 0.3, d, -1.6, 0.25, b.ux, b.uy, SCAFFOLD);
      rm.box(f.x - mid.x, f.y - mid.y, w, 0.08, -1.4, 1.5, b.ux, b.uy, NET); // netting
      rm.box(e.x - mid.x, e.y - mid.y, 0.08, d, -1.4, 1.5, b.ux, b.uy, NET);
    }
    const ring = new THREE.Mesh(rm.build(), this.scaffoldMat);
    ring.position.set(mid.x, 0, -mid.y);
    group.add(poles, ring);

    // A tower crane beside anything tall: the mast stands from the start, the jib slews round.
    let jib: THREE.Mesh | null = null;
    if (top > 22) {
      const H = top + 12, reach = Math.max(18, Math.hypot(w, d) * 0.7);
      const c = P(U1 + 3, (V0 + V1) / 2);
      const cm = new MeshBuilder();
      cm.box(c.x, c.y, 1.6, 1.6, 0, H, b.ux, b.uy, CRANE);
      cm.box(c.x, c.y, 3.4, 3.4, 0, 0.6, b.ux, b.uy, CRANE_DARK);
      group.add(new THREE.Mesh(cm.build(), this.scaffoldMat));
      const jm = new MeshBuilder();
      jm.box(reach / 2 - 4, 0, reach + 8, 1.2, H, 1.3, 1, 0, CRANE); // jib and counter-jib
      jm.box(-6, 0, 4, 2.2, H - 0.6, 1.6, 1, 0, CRANE_DARK); // counterweight
      jm.box(0, 0, 2.4, 2.4, H, 2.6, 1, 0, CRANE_DARK); // cab and slewing ring
      jm.box(0, 0, 0.6, 0.6, H + 2.6, 4, 1, 0, CRANE); // apex
      jib = new THREE.Mesh(jm.build(), this.scaffoldMat);
      jib.position.set(c.x, 0, -c.y);
      jib.rotation.y = Math.atan2(-b.uy, -b.ux); // starts reaching over the site
      group.add(jib);
    }
    for (const m of group.children) m.frustumCulled = false;
    this.group.add(group);
    // Houses go up in a couple of seconds; towers take a while longer.
    const dur = 1800 + Math.min(3200, top * 30);
    this.sites.push({ id: b.id, t0: now, dur, top, clip, group, poles, ring, jib });
    this.building.add(b.id);
    this.place(this.sites[this.sites.length - 1], 0);
  }

  /** The site at stage t (0..1): scaffolding leads, the building follows a storey behind, then the scaffolding comes down. */
  private place(s: Site, t: number): void {
    const rise = (x: number) => x * x * (3 - 2 * x);
    const up = rise(Math.min(1, t / 0.75)); // the building, as a share of its height
    const scaffold = t < 0.85 ? Math.min(1, up * 1.06 + 0.08) : Math.max(0, 1 - (t - 0.85) / 0.15); // then struck, top down
    const top = Math.max(0.3, s.top * up);
    s.clip.value = t >= 1 ? 1e6 : top;
    const sh = Math.max(0.01, (s.top + 1.5) * scaffold);
    s.poles.scale.y = sh;
    s.ring.position.y = sh;
    s.ring.visible = sh > 1.8;
    if (s.jib) s.jib.rotation.y += 0.012;
  }

  /** Advance the building sites; returns true while any is still going up (so the view keeps drawing). */
  tick(now: number): boolean {
    if (!this.sites.length) return false;
    let done = false;
    for (let i = this.sites.length - 1; i >= 0; i--) {
      const s = this.sites[i], t = (now - s.t0) / s.dur;
      if (t < 0) { this.place(s, 0); continue; }
      if (t >= 1) {
        this.group.remove(s.group);
        s.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); if (m.material !== this.scaffoldMat) (m.material as THREE.Material).dispose(); } });
        this.building.delete(s.id);
        this.sites.splice(i, 1);
        done = true;
        continue;
      }
      this.place(s, t);
    }
    if (done) this.onDone?.();
    return true;
  }

  /** A building was removed before it was finished (undo, bulldozer): stop its site at once. */
  cancel(ids: Iterable<number>): void {
    for (const id of ids) {
      const i = this.sites.findIndex((s) => s.id === id);
      if (i < 0) continue;
      this.sites[i].t0 = -1e9; // finishes on the next tick
    }
  }
}
