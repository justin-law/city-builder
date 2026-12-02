import * as THREE from 'three';
import type { NetSnapshot, RoadNetwork, RSeg } from '../net/network';
import { ROAD_TYPES, type RoadTypeId } from '../net/roadTypes';
import { indexNet, sampleShape, segShape, type NetIndex } from '../net/shape';
import { MeshBuilder } from './meshBuilder';
import { glowing, LOOK, toonMaterial } from './toon';
import { regionById, worldRegion } from '../world/regions';

/**
 * Streetlights: a pole with an arm over the road every few dozen metres, on
 * every road but in tunnels. By day they are just poles; after dark the lamps
 * shine and each throws a warm pool of light onto the road beneath it.
 *
 * Two instanced draws (poles, pools), rebuilt when the roads change.
 */
const SPACING: Record<RoadTypeId, number> = { street: 34, avenue: 30, stroad: 30, highway: 46, ramp: 36, ring: 22 };
const POLE_H: Record<RoadTypeId, number> = { street: 6.5, avenue: 8, stroad: 8.5, highway: 11, ramp: 9, ring: 7 };
/** How far the arm reaches out over the road. */
const ARM = 1.8;
const POOL_R = 9;
/** The squares of ground the lamps are drawn by, in metres. */
const SQUARE = 512;

/**
 * Utility poles with power and phone lines strung overhead along every street, where that is what a street looks like (the real-places
 * check, 20 November: Japan and Korea, Latin America, South and Southeast Asia). A concrete pole with a crossarm every UTIL_SPACING m on
 * one side of streets and avenues, and three wires from each to the next along the same road (not across a junction). The poles show
 * as near as the streetlights do; the wires only up close (WIRE_ZOOM). Both are left out at Low graphics, as the streetlights are.
 */
const WIRED = new Set<string>(['japanKorea', 'latinAmerica', 'southAsia', 'southeastAsia']);
const UTIL_SPACING = 30, UTIL_H = 9, WIRE_ZOOM = 120;
/** The wires' places on a pole: [across the road from it, height], the crossarm's two ends and a phone line lower down. */
const WIRE_AT: [number, number][] = [[-0.75, 0.97], [0.75, 0.97], [0, 0.8]];
const wiredHere = () => WIRED.has(regionById(worldRegion().id)?.key ?? '');

/** A utility pole, 1 m tall (scaled to UTIL_H), at the origin, its crossarm across +x (across the road). */
function utilityPoleGeometry(): THREE.BufferGeometry {
  const m = new MeshBuilder(), CONCRETE = '#8f9094';
  m.box(0, 0, 0.03, 0.03, 0, 1, 1, 0, CONCRETE); // the pole
  m.box(0, 0, 0.19, 0.012, 0.955, 0.012, 1, 0, '#5b5a57'); // the crossarm
  m.box(0.04, 0, 0.028, 0.028, 0.7, 0.07, 1, 0, '#6b6e72'); // a transformer
  return m.build();
}
/** A wire: a flat ribbon 8 cm wide from x 0 to 1 (stretched to the span), seen from above and below: four triangles. */
function wireGeometry(): THREE.BufferGeometry {
  const m = new MeshBuilder(), w = 0.04;
  m.quad([0, 0, w], [1, 0, w], [1, 0, -w], [0, 0, -w], '#2b2d30', [0, 1, 0]);
  m.quad([0, 0, -w], [1, 0, -w], [1, 0, w], [0, 0, w], '#2b2d30', [0, -1, 0]);
  return m.build();
}

type Samples = {
  pts: ReturnType<typeof sampleShape>; width: number; key: string;
  /** Worked out from the above, by those who walk along it: the lamps (see Streetlights.update), and the people on the sidewalks (see Life.update). */
  lamps?: number[]; people?: { crowd: number; rows: number[] };
  /** Its utility poles, where streets are wired (x, y, height, across x, across y per pole, in order along it). */
  poles?: number[];
};
const samples = new Map<string, Samples>();
let samplesUsed = new Set<string>();
/** The same by segment, for roads an edit from the server can't have reached (see changedSince): making their keys takes a while too. */
const byId = { log: null as RoadNetwork | null, at: -1, rows: new Map<number, Samples>() };
/** Before a pass over the roads: `log` is the network they are from, if there's more to know than the snapshot says. */
export function samplesFor(log?: RoadNetwork): void {
  const reached = log && byId.log === log ? log.changedSince(byId.at) : null;
  if (!reached) byId.rows.clear();
  else for (const id of reached) byId.rows.delete(id);
  byId.log = log ?? null;
  byId.at = log?.version ?? -1;
}

/**
 * A road's centreline every 3 m and its paved width, cached between edits (streetlights and the people on the
 * sidewalks both walk along them; working them out for every road on every change is too slow on a big map).
 * Call `forgetUnusedSamples` after a pass over the network.
 */
export function roadSamples(idx: NetIndex, s: RSeg): Samples {
  const held = byId.log && byId.rows.get(s.id);
  if (held) { samplesUsed.add(held.key); return held; }
  const a = idx.nodes.get(s.a)!, b = idx.nodes.get(s.b)!;
  const key = [s.id, s.type, s.lanes, s.oneWay ?? 0, s.tunnel ? 1 : 0, a.x, a.y, a.level, b.x, b.y, b.level, s.c1.x, s.c1.y, s.c2.x, s.c2.y,
    (idx.segsAt.get(s.a) ?? []).map((o) => o.id + o.type + o.lanes).join(), (idx.segsAt.get(s.b) ?? []).map((o) => o.id + o.type + o.lanes).join()].join('|');
  samplesUsed.add(key);
  let got = samples.get(key);
  if (!got) {
    const sh = segShape(idx, s);
    got = { pts: sampleShape(sh, 3), width: sh.width, key };
    samples.set(key, got);
  }
  if (byId.log) byId.rows.set(s.id, got);
  return got;
}

export function forgetUnusedSamples(): void {
  for (const k of samples.keys()) if (!samplesUsed.has(k)) samples.delete(k);
  samplesUsed = new Set();
}

/** One lamp's pole, 1 m tall and wide (scaled per road type), standing at the origin with its arm out along +x. */
function poleGeometry(): THREE.BufferGeometry {
  const m = new MeshBuilder();
  const GREY = '#59606a';
  m.box(0, 0, 0.022, 0.022, 0, 1, 1, 0, GREY); // pole
  m.box(ARM / 2 / 10, 0, ARM / 10, 0.016, 0.97, 0.016, 1, 0, GREY); // arm (in tenths of the height)
  m.box(ARM / 10, 0, 0.07, 0.035, 0.955, 0.02, 1, 0, '#3c4049'); // lamp housing
  // The lamp's face, underneath: lit all night.
  const y = 0.954, x0 = ARM / 10 - 0.032, x1 = ARM / 10 + 0.032, z = 0.014;
  m.quad([x0, y, -z], [x1, y, -z], [x1, y, z], [x0, y, z], glowing('#e8e2cf', 0), [0, -1, 0]);
  return m.build();
}

const poolMaterial = new THREE.ShaderMaterial({
  uniforms: { uNight: LOOK.uNight },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform float uNight;
    varying vec2 vUv;
    void main() {
      float r = distance(vUv, vec2(0.5)) * 2.0;
      float k = (1.0 - smoothstep(0.0, 1.0, r)) * smoothstep(0.3, 0.9, uNight);
      gl_FragColor = vec4(vec3(0.55, 0.38, 0.17) * k * k, 0.0);
    }`,
  transparent: true,
  depthWrite: false,
  // Add light; leave the alpha channel (the ground-shadow mask, see shadows.ts) as it is.
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
});

export class Streetlights {
  readonly group = new THREE.Group();
  /** A pair (poles and pools of light) for each square of ground, so only the squares on screen are drawn. */
  private lit: { x: number; y: number; poles: THREE.InstancedMesh; pools: THREE.InstancedMesh }[] = [];
  /** The view the squares in the scene were last picked for ('': pick them again). */
  private picked = '';
  private readonly poleGeo = poleGeometry();
  private readonly poolGeo = new THREE.PlaneGeometry(POOL_R * 2, POOL_R * 2).rotateX(-Math.PI / 2);
  private readonly poleMat = toonMaterial();
  private utility: THREE.InstancedMesh | null = null;
  private wires: THREE.InstancedMesh | null = null;
  private readonly utilityGeo = utilityPoleGeometry();
  private readonly wireGeo = wireGeometry();

  /** Place the lamps along the roads (call when the network changes). */
  update(net: NetSnapshot, log?: RoadNetwork): void {
    for (const m of [...this.lit.flatMap((l) => [l.poles, l.pools]), this.utility, this.wires]) if (m) { this.group.remove(m); m.dispose(); }
    this.utility = this.wires = null;
    this.lit = [];
    this.picked = '';
    samplesFor(log);
    const idx = indexNet(net);
    const at: number[] = []; // x, y (2D), height, pole height, arm direction (x, y)
    const wired = wiredHere(), poles: number[] = [], spans: number[] = []; // (poles: x, y, h, across x, across y; spans: two poles' indices)
    for (const s of net.segs) {
      if (s.tunnel) continue;
      const road = roadSamples(idx, s);
      if (wired && (s.type === 'street' || s.type === 'avenue')) {
        const mine = road.poles ?? (road.poles = utilityPoles(road.pts, road.width / 2)), first = poles.length / 5;
        for (const v of mine) poles.push(v);
        for (let k = first + 1; k < poles.length / 5; k++) spans.push(k - 1, k);
      }
      if (road.lamps) { for (const v of road.lamps) at.push(v); continue; }
      const lamps: number[] = (road.lamps = []);
      const t = ROAD_TYPES[s.type], { pts, width } = road;
      const spacing = SPACING[s.type], hw = width / 2;
      // One-way carriageways (highways, ramps, rings) light from the right; two-way roads stagger the lamps side to side.
      const sides = t.oneWay || s.oneWay ? [1] : [1, -1];
      let along = 0, next = spacing * 0.5, k = 0;
      for (let i = 1; i < pts.length; i++) {
        const p = pts[i - 1], q = pts[i], L = Math.hypot(q.x - p.x, q.y - p.y);
        while (next <= along + L) {
          const f = (next - along) / Math.max(L, 1e-6);
          const x = p.x + (q.x - p.x) * f, y = p.y + (q.y - p.y) * f, h = p.h + (q.h - p.h) * f;
          const side = sides[k++ % sides.length];
          // Right of travel is (ty, -tx); the pole stands just off the edge of the paving, its arm reaching back over it.
          const rx = p.ty * side, ry = -p.tx * side;
          if (h > -0.3) lamps.push(x + rx * (hw + 0.5), y + ry * (hw + 0.5), h, POLE_H[s.type], -rx, -ry);
          next += spacing;
        }
        along += L;
      }
      for (const v of lamps) at.push(v);
    }
    const squares = new Map<string, number[]>(); // (each square's lamps, as places in `at`)
    for (let j = 0; j < at.length; j += 6) {
      const key = `${Math.floor(at[j] / SQUARE)},${Math.floor(at[j + 1] / SQUARE)}`, list = squares.get(key);
      if (list) list.push(j); else squares.set(key, [j]);
    }
    for (const [key, list] of squares) { const [i, j] = key.split(',').map(Number); this.light(at, list, (i + 0.5) * SQUARE, (j + 0.5) * SQUARE); }
    if (poles.length) this.string(poles, spans);
  }

  /** One square's lamps. */
  private light(at: number[], list: number[], cx: number, cy: number): void {
    const n = list.length, poles = new THREE.InstancedMesh(this.poleGeo, this.poleMat, n), pools = new THREE.InstancedMesh(this.poolGeo, poolMaterial, n);
    const m = new THREE.Matrix4(), r = new THREE.Matrix4(), sc = new THREE.Matrix4();
    for (let k = 0; k < n; k++) {
      const j = list[k], x = at[j], y = at[j + 1], h = at[j + 2], H = at[j + 3], dx = at[j + 4], dy = at[j + 5];
      // Turn the arm (+x) to point along (dx, dy) on the map: three.js direction (dx, -dy).
      r.makeRotationY(Math.atan2(dy, dx));
      sc.makeScale(H, H, H);
      m.multiplyMatrices(r, sc).setPosition(x, h, -y);
      poles.setMatrixAt(k, m);
      const reach = ARM * H / 10;
      m.makeTranslation(x + dx * reach, h + 0.12, -(y + dy * reach));
      pools.setMatrixAt(k, m);
    }
    for (const mesh of [poles, pools]) { mesh.instanceMatrix.needsUpdate = true; mesh.matrixAutoUpdate = false; mesh.computeBoundingSphere(); }
    pools.renderOrder = 2; // after the ground shadows: light falls on shadow too
    this.lit.push({ x: cx, y: cy, poles, pools }); // (into the scene when the view comes over it: see frame)
  }

  /** The utility poles and the wires between them (see WIRED). */
  private string(poles: number[], spans: number[]): void {
    const n = poles.length / 5, m = new THREE.Matrix4(), r = new THREE.Matrix4(), sc = new THREE.Matrix4();
    this.utility = new THREE.InstancedMesh(this.utilityGeo, this.poleMat, n);
    for (let k = 0; k < n; k++) {
      const j = k * 5;
      r.makeRotationY(Math.atan2(poles[j + 4], poles[j + 3]));
      sc.makeScale(UTIL_H, UTIL_H, UTIL_H);
      m.multiplyMatrices(r, sc).setPosition(poles[j], poles[j + 2], -poles[j + 1]);
      this.utility.setMatrixAt(k, m);
    }
    const w = spans.length / 2 * WIRE_AT.length;
    this.wires = new THREE.InstancedMesh(this.wireGeo, this.poleMat, Math.max(1, w));
    this.wires.count = w;
    let i = 0;
    for (let k = 0; k < spans.length; k += 2) {
      const a = spans[k] * 5, b = spans[k + 1] * 5;
      for (const [off, y] of WIRE_AT) {
        const ax = poles[a] + poles[a + 3] * off, ay = poles[a + 1] + poles[a + 4] * off, bx = poles[b] + poles[b + 3] * off, by = poles[b + 1] + poles[b + 4] * off;
        const ah = poles[a + 2] + UTIL_H * y, bh = poles[b + 2] + UTIL_H * y, L = Math.hypot(bx - ax, by - ay, bh - ah);
        // (along the span in three.js's frame: x east, y up, z south)
        const d = new THREE.Vector3(bx - ax, bh - ah, -(by - ay)).normalize(), side = new THREE.Vector3(-d.z, 0, d.x).normalize(), up = new THREE.Vector3().crossVectors(side, d);
        m.makeBasis(d.multiplyScalar(L), up, side).setPosition(ax, ah, -ay);
        this.wires.setMatrixAt(i++, m);
      }
    }
    for (const mesh of [this.utility, this.wires]) { mesh.frustumCulled = false; mesh.instanceMatrix.needsUpdate = true; }
    this.group.add(this.utility, this.wires);
  }

  /**
   * Per frame: pools only while it is dark; poles only near enough to see; and only the squares over the ground in view in the scene
   * at all (three.js goes over everything in it every frame, hidden or not, and a city has hundreds of squares).
   */
  frame(zoom: number, view: { x0: number; x1: number; y0: number; y1: number }): void {
    const gx = this.group.position.x, gy = -this.group.position.z, key = `${view.x0},${view.x1},${view.y0},${view.y1},${gx},${gy}`;
    if (key !== this.picked) {
      this.picked = key;
      const h = SQUARE / 2 + 60;
      for (const l of this.lit) {
        const on = l.x + gx + h > view.x0 && l.x + gx - h < view.x1 && l.y + gy + h > view.y0 && l.y + gy - h < view.y1;
        if (on === (l.poles.parent === this.group)) continue;
        if (on) { this.group.add(l.poles, l.pools); l.poles.updateMatrixWorld(true); l.pools.updateMatrixWorld(true); } else this.group.remove(l.poles, l.pools);
      }
    }
    const dark = LOOK.uNight.value > 0.05, near = zoom < 700;
    for (const l of this.lit) { l.pools.visible = dark; l.poles.visible = near; }
    if (this.utility) this.utility.visible = zoom < 700;
    if (this.wires) this.wires.visible = zoom < WIRE_ZOOM;
  }
}

/** A road's utility poles: one every UTIL_SPACING m on its left, just off the paving (x, y, height, across x, across y each). */
function utilityPoles(pts: Samples['pts'], hw: number): number[] {
  const out: number[] = [];
  let along = 0, next = UTIL_SPACING * 0.5;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1], q = pts[i], L = Math.hypot(q.x - p.x, q.y - p.y);
    while (next <= along + L) {
      const f = (next - along) / Math.max(L, 1e-6), h = p.h + (q.h - p.h) * f;
      // (the left of travel is (-ty, tx): opposite the lamps on a one-way road, and clear of the sidewalk's middle)
      const lx = -p.ty, ly = p.tx;
      if (h > -0.3) out.push(p.x + (q.x - p.x) * f + lx * (hw + 1.1), p.y + (q.y - p.y) * f + ly * (hw + 1.1), h, lx, ly);
      next += UTIL_SPACING;
    }
    along += L;
  }
  return out;
}
