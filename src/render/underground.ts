import * as THREE from 'three';
import { bez, cubicLength, type V2 } from '../net/geometry';
import type { RoadNetwork } from '../net/network';
import { tunnelPortal } from '../net/bridges';
import type { View } from './view';
import type { World } from '../world/world';

/** How dim the surface goes, and what tunnels and their ends are drawn in (the draft of a tunnel is in the same purple: see tools.ts). */
const VEIL = '#14171f', VEIL_OPACITY = 0.72;
const TUNNEL = new THREE.Color('#c79dff'), PORTAL = new THREE.Color('#7dff9e'), END = new THREE.Color('#ffffff');
/** How wide lines and how big dots are drawn at the least, in screen pixels: from far out, a road's true width is nothing. */
const LINE_PX = 4, DOT_PX = 7;

/** Triangles to draw, in one mesh: a position (x, up, -y) and a colour for every corner. */
class Tris {
  pos: number[] = [];
  col: number[] = [];
  private corner(p: number[], c: THREE.Color): void {
    this.pos.push(p[0], 0.4, p[1]);
    this.col.push(c.r, c.g, c.b);
  }
  tri(a: number[], b: number[], d: number[], c: THREE.Color): void {
    this.corner(a, c); this.corner(b, c); this.corner(d, c);
  }
  /** A band along these points. */
  line(pts: V2[], width: number, c: THREE.Color): void {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], l = Math.hypot(b.x - a.x, b.y - a.y) || 1, ox = ((b.y - a.y) / l) * width / 2, oy = ((a.x - b.x) / l) * width / 2;
      const p = (q: V2, s: number) => [q.x + ox * s, -(q.y + oy * s)];
      this.tri(p(a, 1), p(b, 1), p(b, -1), c);
      this.tri(p(a, 1), p(b, -1), p(a, -1), c);
    }
  }
  dot(q: V2, r: number, c: THREE.Color): void {
    const n = 14, at = (k: number) => [q.x + Math.cos((k / n) * Math.PI * 2) * r, -(q.y + Math.sin((k / n) * Math.PI * 2) * r)];
    for (let k = 0; k < n; k++) this.tri([q.x, -q.y], at(k + 1), at(k), c);
  }
}

/** The tunnels: a band along each, with a dot where one comes up (green) and at an open end, to carry on from (white). */
function drawTunnels(t: Tris, net: RoadNetwork, mPerPx: number): void {
  const ends = new Set<number>();
  for (const s of net.segs.values()) {
    if (!s.tunnel) continue;
    const c = net.cubic(s), n = Math.max(1, Math.ceil(cubicLength(c) / 24));
    t.line(Array.from({ length: n + 1 }, (_, k) => bez(c, k / n)), Math.max(net.halfWidth(s) * 2, LINE_PX * mPerPx), TUNNEL);
    ends.add(s.a); ends.add(s.b);
  }
  for (const id of ends) {
    const at = net.segsAt(id), q = net.nodes.get(id)!, r = DOT_PX * mPerPx;
    if (tunnelPortal(at)) t.dot(q, r, PORTAL);
    else if (at.length === 1) { t.dot(q, r * 1.2, TUNNEL); t.dot(q, r * 0.8, END); }
  }
}

/** The lines that run below ground: every leg of a subway, and a railway's legs in tunnel, with their stations. */
function drawLines(t: Tris, w: World, mPerPx: number): void {
  for (const r of w.routes) {
    if (!r.metro) continue;
    const c = new THREE.Color(r.color), under = r.rail ? new Set(r.under ?? []) : null, count = r.stops.length;
    r.stops.forEach((a, k) => {
      const b = r.stops[(k + 1) % count], down = !under || under.has(k);
      // (a Line ends at its last station: no leg from there back to the first)
      if (down && count > 1 && !(r.shuttle && k === count - 1)) t.line([a, b], Math.max(5, LINE_PX * mPerPx), c);
      if (down || under?.has((k - 1 + count) % count)) { t.dot(a, DOT_PX * mPerPx * 1.2, c); t.dot(a, DOT_PX * mPerPx * 0.7, END); }
    });
  }
}

/** How strongly tunnels show through the ground with a road or the bulldozer in hand. */
const FAINT = 0.7;

/**
 * The underground view, while a road is drawn below ground: the surface dimmed under a veil over the whole picture,
 * and on it, in plan, the tunnels and the lines below ground, wherever they run under what can be seen. Costs nothing
 * until it is on (nothing is built or drawn); then a veil and a single mesh, rebuilt when the network or the zoom changes.
 */
export class UndergroundView {
  /** Drawn after the rest of the scene, and before the road tool's preview (a group's renderOrder sorts all that is in it). */
  readonly group = new THREE.Group();
  on = false;
  private readonly veil = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(VEIL) }, opacity: { value: VEIL_OPACITY } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'uniform vec3 color; uniform float opacity; void main() { gl_FragColor = vec4(color, opacity); }',
    transparent: true, depthTest: false, depthWrite: false,
  }));
  private readonly mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
  private key = '';
  private faint = false;

  constructor() {
    this.group.renderOrder = 8;
    this.group.visible = false;
    this.veil.frustumCulled = this.mesh.frustumCulled = false;
    this.veil.renderOrder = 0;
    this.mesh.renderOrder = 1;
    this.group.add(this.veil, this.mesh);
  }

  /** Each frame: show it or not, and bring it up to date when on. */
  frame(on: boolean, w: World, view: View, faint = false): void {
    if (on !== this.on) {
      this.on = this.group.visible = on;
      view.invalidate();
    }
    if (!on) return;
    // (faint: the ground as it is, with its tunnels showing through it. Not the veil, nor the lines below)
    if (faint !== this.faint) {
      this.faint = faint;
      this.veil.visible = !faint;
      (this.mesh.material as THREE.MeshBasicMaterial).opacity = faint ? FAINT : 1;
      this.key = '';
      view.invalidate();
    }
    const mPerPx = view.metresPerPixel;
    const key = `${w.net.version}|${Math.round(Math.log2(mPerPx) * 2)}|${w.routes.map((r) => `${r.id}:${r.stops.length}:${r.metro ? 1 : 0}${r.shuttle ? 's' : ''}`).join()}`;
    if (key === this.key) return;
    this.key = key;
    const t = new Tris();
    if (!faint) drawLines(t, w, mPerPx);
    drawTunnels(t, w.net, mPerPx);
    const g = this.mesh.geometry;
    g.setAttribute('position', new THREE.Float32BufferAttribute(t.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(t.col, 3));
    view.invalidate();
  }
}
