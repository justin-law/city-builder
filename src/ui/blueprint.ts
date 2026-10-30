import * as THREE from 'three';
import { bez, cubicLength, tangent, type Cubic, type V2 } from '../net/geometry';
import { RoadNetwork } from '../net/network';
import { ROAD_TYPES, roadWidth } from '../net/roadTypes';
import { applyBlueprint, type BlueprintOutcome } from '../online/blueprint';
import type { Command } from '../online/commands';
import { blueprintCost, blueprintPiece, BLUEPRINT_MAX } from '../online/shared';
import { buildingChunk } from '../render/buildingMesh';
import { joinChunks } from '../render/meshBuilder';
import { toonMaterial } from '../render/toon';
import type { View } from '../render/view';
import { lotCorners, type Building } from '../world/buildings';
import type { World } from '../world/world';
import { zoneable, ZONE_DEPTH, ZONES } from '../world/zoning';

/**
 * The blueprint being drafted in the shared world (online/blueprint.ts builds it): the pieces drawn so far, kept
 * in this browser until they are placed, and shown on the map as a plan.
 *
 * While it is open the map shows the roads as they will be: the server's network with the blueprint built on
 * a copy of it (so the tools snap to drafted roads and zone along them, as they would to real ones), tinted
 * blue, with what placing it would bulldoze in red. The server's roads stay in `base`; online/session.ts
 * hands every update to setBase, and the copy is made again.
 */
const KEY = 'oml.blueprint';
const BLUE = 0x2f7ff0, RED = 0xff4a3a;

/** (as the tools' ghosts: see-through, and leaving the shadow mask alone) */
function keepAlpha<M extends THREE.Material>(m: M): M {
  Object.assign(m, {
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  return m;
}

export class Blueprint {
  items: Command[] = [];
  /** The server's roads, as last sent. */
  base: RoadNetwork;
  /** What building the blueprint on the roads there are now comes to (null when closed or empty). */
  outcome: BlueprintOutcome | null = null;
  /** Drafting: the plan is on the map, and the building tools add to it instead of building. */
  private open = false;
  private readonly group = new THREE.Group();
  private readonly flatMat = keepAlpha(new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
  private readonly parkMat = keepAlpha(toonMaterial({ color: '#7fb6ff', opacity: 0.7 }));
  private readonly doomMat = keepAlpha(toonMaterial({ color: '#ff5a48', opacity: 0.6 }));
  private readonly lineMat = keepAlpha(new THREE.LineBasicMaterial({ color: BLUE, transparent: true, opacity: 0.95, depthTest: false }));

  constructor(private readonly world: World, private readonly view: View, private readonly me: () => string) {
    this.base = world.net;
    this.group.renderOrder = 12;
    view.scene.add(this.group);
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Command[];
      if (Array.isArray(saved)) this.items = saved.filter((c) => c && typeof c === 'object' && blueprintPiece(c)).slice(0, BLUEPRINT_MAX);
    } catch { /* (no storage, or something else in it) */ }
  }

  get drafting(): boolean { return this.open; }
  /** The map shows a plan that isn't on the server: the traffic it sends is for other roads. */
  get showing(): boolean { return this.open && this.items.length > 0; }
  /** Its energy cost: every piece's, added up. */
  get cost(): number { return blueprintCost(this.items) ?? 0; }

  setOpen(open: boolean): void {
    if (open === this.open) return;
    this.open = open;
    this.rebuild();
  }

  /** New roads from the server: the plan goes on them again. (The caller commits.) */
  setBase(net: RoadNetwork): void {
    this.base = net;
    this.rebuild(false);
  }

  /** Add a piece: why it can't go there (and it is left out), or null. */
  add(cmd: Command): string | null {
    if (this.items.length >= BLUEPRINT_MAX) return `A blueprint holds up to ${BLUEPRINT_MAX} pieces. Place this one first.`;
    this.items.push(cmd);
    this.rebuild();
    const bad = this.outcome?.failed.find((f) => f.k === this.items.length - 1);
    if (bad) { this.items.pop(); this.rebuild(); return bad.why; }
    this.save();
    return null;
  }

  /** Take the last piece off. */
  removeLast(): boolean {
    if (!this.items.length) return false;
    this.items.pop();
    this.save();
    this.rebuild();
    return true;
  }

  clear(): void {
    this.items = [];
    this.save();
    this.rebuild();
  }

  private save(): void {
    try { localStorage.setItem(KEY, JSON.stringify(this.items)); } catch { /* (private browsing: it lasts as long as the page) */ }
  }

  /** Make the copy of the roads with the plan built on it, and draw the plan. */
  private rebuild(commit = true): void {
    const w = this.world;
    if (!this.showing) {
      this.outcome = null;
      w.net = this.base;
    } else {
      const net = RoadNetwork.fromSnapshot(this.base.snapshot());
      net.version = this.base.version;
      w.net = net;
      // (built for real on the copy, then the buildings put back: what it would bulldoze is drawn in red instead)
      const keep = new Map(w.buildings);
      this.outcome = applyBlueprint(w, this.items, this.me(), { atomic: false });
      w.buildings.clear();
      for (const [id, b] of keep) w.buildings.set(id, b);
    }
    this.draw();
    if (commit) w.commit();
  }

  private draw(): void {
    for (const c of [...this.group.children]) { (c as THREE.Mesh).geometry?.dispose(); this.group.remove(c); }
    this.view.invalidate();
    const o = this.outcome;
    if (!o) return;
    const bad = new Set(o.failed.map((f) => f.k)), net = this.world.net;
    const flat: Record<string, number[]> = {};
    const tri = (color: number, opacity: number, ...pts: number[][]) => (flat[`${color}:${opacity}`] ??= []).push(...pts.flat());
    // A strip along a curve, from `a` to `b` metres to the right of it (negative: the left).
    const strip = (c: Cubic, a: number, b: number, color: number, opacity: number, h = 0.5) => {
      const n = Math.max(6, Math.ceil(cubicLength(c) / 5));
      const at = (t: number, d: number) => { const q = bez(c, t), tg = tangent(c, t); return [q.x + tg.y * d, h, -(q.y - tg.x * d)]; };
      for (let i = 0; i < n; i++) {
        const t0 = i / n, t1 = (i + 1) / n;
        tri(color, opacity, at(t0, a), at(t0, b), at(t1, b), at(t0, a), at(t1, b), at(t1, a));
      }
    };
    this.items.forEach((it, k) => {
      if (it.t === 'road') {
        const hw = roadWidth(ROAD_TYPES[it.type], ROAD_TYPES[it.type].lanes) / 2 + 1.5;
        strip(it.c, -hw, hw, bad.has(k) ? RED : BLUE, bad.has(k) ? 0.5 : 0.32, 0.6);
      } else if (it.t === 'zone' && it.zone && !bad.has(k)) {
        const hit = net.nearestSeg(it.p, 30, zoneable);
        if (!hit) return;
        const c = net.cubic(hit.seg), tg = tangent(c, hit.t), hw = net.halfWidth(hit.seg);
        const d = (it.p.x - hit.pt.x) * tg.y - (it.p.y - hit.pt.y) * tg.x;
        const sides = Math.abs(d) < hw ? [1, -1] : [d > 0 ? 1 : -1];
        const color = new THREE.Color(ZONES[it.zone].color).getHex();
        for (const s of sides) strip(c, s * (hw + 1), s * (hw + ZONE_DEPTH), color, 0.42, 0.45);
      } else if (it.t === 'place' && bad.has(k)) {
        this.ring(it.p, RED);
      }
    });
    for (const [key, pos] of Object.entries(flat)) {
      const [color, opacity] = key.split(':').map(Number);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const m = this.flatMat.clone();
      m.color.set(color);
      m.opacity = opacity;
      const mesh = new THREE.Mesh(g, m);
      mesh.renderOrder = 12;
      this.group.add(mesh);
    }
    this.lots(o.parks, this.parkMat, true);
    this.lots(o.doomed, this.doomMat, false);
  }

  /** Buildings drawn see-through over the map: the parks it makes (outlined), or what it would bulldoze. */
  private lots(bs: Building[], mat: THREE.Material, outline: boolean): void {
    if (!bs.length) return;
    const m = new THREE.Mesh(joinChunks(bs.map((b) => buildingChunk(b))), mat);
    m.position.y = 0.08;
    m.renderOrder = 13;
    this.group.add(m);
    if (!outline) return;
    for (const b of bs) {
      const g = new THREE.BufferGeometry().setFromPoints(lotCorners(b).map((q) => new THREE.Vector3(q.x, 0.6, -q.y)));
      const l = new THREE.LineLoop(g, this.lineMat);
      l.renderOrder = 14;
      this.group.add(l);
    }
  }

  private ring(p: V2, color: number): void {
    const m = this.flatMat.clone();
    m.color.set(color);
    m.opacity = 0.6;
    const r = new THREE.Mesh(new THREE.RingGeometry(10, 14, 32), m);
    r.rotation.x = -Math.PI / 2;
    r.position.set(p.x, 0.6, -p.y);
    r.renderOrder = 12;
    this.group.add(r);
  }
}
