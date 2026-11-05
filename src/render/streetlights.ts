import * as THREE from 'three';
import type { NetSnapshot, RoadNetwork, RSeg } from '../net/network';
import { ROAD_TYPES, type RoadTypeId } from '../net/roadTypes';
import { indexNet, sampleShape, segShape, type NetIndex } from '../net/shape';
import { MeshBuilder } from './meshBuilder';
import { glowing, LOOK, toonMaterial } from './toon';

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

type Samples = {
  pts: ReturnType<typeof sampleShape>; width: number; key: string;
  /** Worked out from the above, by those who walk along it: the lamps (see Streetlights.update), and the people on the sidewalks (see Life.update). */
  lamps?: number[]; people?: { crowd: number; rows: number[] };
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
  private poles: THREE.InstancedMesh | null = null;
  private pools: THREE.InstancedMesh | null = null;
  private readonly poleGeo = poleGeometry();
  private readonly poolGeo = new THREE.PlaneGeometry(POOL_R * 2, POOL_R * 2).rotateX(-Math.PI / 2);
  private readonly poleMat = toonMaterial();

  /** Place the lamps along the roads (call when the network changes). */
  update(net: NetSnapshot, log?: RoadNetwork): void {
    for (const m of [this.poles, this.pools]) if (m) { this.group.remove(m); m.dispose(); }
    samplesFor(log);
    const idx = indexNet(net);
    const at: number[] = []; // x, y (2D), height, pole height, arm direction (x, y)
    for (const s of net.segs) {
      if (s.tunnel) continue;
      const road = roadSamples(idx, s);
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
    const n = at.length / 6;
    this.poles = new THREE.InstancedMesh(this.poleGeo, this.poleMat, Math.max(1, n));
    this.pools = new THREE.InstancedMesh(this.poolGeo, poolMaterial, Math.max(1, n));
    this.poles.count = this.pools.count = n;
    const m = new THREE.Matrix4(), r = new THREE.Matrix4(), sc = new THREE.Matrix4();
    for (let k = 0; k < n; k++) {
      const j = k * 6, x = at[j], y = at[j + 1], h = at[j + 2], H = at[j + 3], dx = at[j + 4], dy = at[j + 5];
      // Turn the arm (+x) to point along (dx, dy) on the map: three.js direction (dx, -dy).
      r.makeRotationY(Math.atan2(dy, dx));
      sc.makeScale(H, H, H);
      m.multiplyMatrices(r, sc).setPosition(x, h, -y);
      this.poles.setMatrixAt(k, m);
      const reach = ARM * H / 10;
      m.makeTranslation(x + dx * reach, h + 0.12, -(y + dy * reach));
      this.pools.setMatrixAt(k, m);
    }
    for (const mesh of [this.poles, this.pools]) { mesh.frustumCulled = false; mesh.instanceMatrix.needsUpdate = true; }
    this.pools.renderOrder = 2; // after the ground shadows: light falls on shadow too
    this.group.add(this.poles, this.pools);
  }

  /** Per frame: pools only while it is dark; poles only near enough to see. */
  frame(zoom: number): void {
    if (this.pools) this.pools.visible = LOOK.uNight.value > 0.05;
    if (this.poles) this.poles.visible = zoom < 700;
  }
}
