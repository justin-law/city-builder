import * as THREE from 'three';
import { LEVEL_H } from '../../src/config';
import { buildLaneGraph, type LaneGraph } from '../../src/net/lanes';
import type { V2 } from '../../src/net/geometry';
import { planConnection } from '../../src/world/autoInterchange';
import type { World } from '../../src/world/world';
import { inspect } from './check';
import { drySite, SCENARIOS } from './scenarios';

/**
 * The lab, in the game page: `const lab = await import('/scripts/lab/page.ts')`
 * in a blank sandbox, then `lab.build('stack')` puts that scenario on the map
 * (clearing the last one) and returns what the checks say and where its ramps
 * meet their roads, for taking pictures; `lab.trace(k)` draws the path a car
 * takes for the k-th movement as a bright line.
 */
type Game = { world: World; view: { scene: THREE.Scene; invalidate(): void } };
const game = (window as unknown as { game: Game }).game;
let mine: number[] = [];
const lines = new THREE.Group();

export const site = drySite();
export const names = SCENARIOS.map((s) => s.name);

export function clear(): void {
  const w = game.world;
  for (const id of mine) w.net.removeSeg(id);
  mine = [];
  for (const c of [...lines.children]) { (c as THREE.Mesh).geometry.dispose(); lines.remove(c); }
  w.commit();
  // (in a hidden tab nothing runs the wrecking animations: finish them, or the old roads stay in the picture)
  (game as unknown as { demolitions?: { tick(now: number): unknown } }).demolitions?.tick(performance.now() + 1e7);
}

export function build(name: string, opts: { loops?: boolean; scale?: number } = {}) {
  clear();
  const sc = SCENARIOS.find((s) => s.name === name);
  if (!sc) return { error: `no scenario ${name}` };
  const w = game.world, before = new Set(w.net.segs.keys());
  for (const r of sc.roads(site)) for (const id of w.addRoad(r.c, r.type, r.level)) if (r.lanes) w.net.setLanes(id, r.lanes);
  const drawn = new Set(w.net.segs.keys());
  const c = planConnection(w.net, sc.picks(site), opts.loops ?? !!sc.loops, opts.scale ?? sc.scale ?? 1);
  if (typeof c !== 'string') w.buildInterchange(c.plan, false);
  mine = [...w.net.segs.keys()].filter((id) => !before.has(id));
  w.commit();
  const snap = w.net.snapshot(), near = (n: { x: number; y: number }) => Math.hypot(n.x - site.x, n.y - site.y) < 4000;
  const local = { nodes: snap.nodes.filter(near), segs: snap.segs.filter((s) => mine.includes(s.id)) };
  // Where ramps meet other roads: the places worth a close look.
  const joints: (V2 & { level: number; kind: string })[] = [];
  for (const n of local.nodes) {
    const at = local.segs.filter((s) => s.a === n.id || s.b === n.id);
    if (at.some((s) => s.type === 'ramp') && at.some((s) => s.type !== 'ramp')) joints.push({ x: Math.round(n.x), y: Math.round(n.y), level: n.level, kind: at.map((s) => s.type[0]).sort().join('') });
  }
  return { about: sc.about, said: typeof c === 'string' ? c : { ramps: c.plan.ramps.length, skipped: c.skipped }, checks: inspect(local), joints, drawn: drawn.size - before.size };
}

let graph: LaneGraph | null = null;
/** Every way through: pairs of an edge entering and an edge leaving the circle round the site, with the lanes between. */
export function movements(radius = 700): { from: number; to: number; len: number }[] {
  const w = game.world, snap = w.net.snapshot();
  const g = (graph = buildLaneGraph(snap));
  const d = (x: number, y: number) => Math.hypot(x - site.x, y - site.y);
  const ins: number[] = [], outs: number[] = [];
  g.edges.forEach((e) => {
    const p = g.pieces[e.lanes[0]], n = p.x.length - 1, a = d(p.x[0], p.y[0]) < radius, b = d(p.x[n], p.y[n]) < radius;
    if (!a && b) ins.push(e.id);
    if (a && !b) outs.push(e.id);
  });
  const out: { from: number; to: number; len: number }[] = [];
  for (const i of ins) for (const o of outs) { const r = route(g, i, o); if (r) out.push({ from: i, to: o, len: Math.round(r.reduce((m, e) => m + g.edges[e].len, 0)) }); }
  return out;
}

/** The shortest way from one edge to another, as edges. */
function route(g: LaneGraph, from: number, to: number): number[] | null {
  const dist = new Map<number, number>([[from, 0]]), prev = new Map<number, number>(), open = [from];
  while (open.length) {
    open.sort((a, b) => dist.get(a)! - dist.get(b)!);
    const e = open.shift()!;
    if (e === to) break;
    for (const o of g.edges[e].out) {
      const nd = dist.get(e)! + g.edges[o].len;
      if (nd < (dist.get(o) ?? Infinity) && nd < 4000) { dist.set(o, nd); prev.set(o, e); if (!open.includes(o)) open.push(o); }
    }
  }
  if (!dist.has(to)) return null;
  const path = [to];
  while (path[0] !== from) path.unshift(prev.get(path[0])!);
  return path;
}

/** Draw the way a car drives one movement (lane by lane, as the simulation would), as a line above the road. */
export function trace(from: number, to: number, color = 0xff2bd6): { len: number; turns: number } | null {
  const g = graph ?? buildLaneGraph(game.world.net.snapshot());
  const path = route(g, from, to);
  if (!path) return null;
  if (!lines.parent) game.view.scene.add(lines);
  // Lane by lane: stay in a lane that connects to the next edge, preferring the outer one.
  const pts: THREE.Vector3[] = [];
  let lane = -1, turns = 0;
  path.forEach((e, k) => {
    const E = g.edges[e], next = path[k + 1];
    const ok = (l: number) => next === undefined || g.pieces[l].out.some((c) => g.edges[g.pieces[g.pieces[c].to].edge].id === next);
    let l = E.lanes.find((x) => x === lane && ok(x)) ?? [...E.lanes].reverse().find(ok) ?? E.lanes[E.lanes.length - 1];
    const p = g.pieces[l];
    for (let i = 0; i < p.x.length; i++) pts.push(new THREE.Vector3(p.x[i], p.h[i] + 1.2, -p.y[i]));
    if (next !== undefined) {
      const c = p.out.map((id) => g.pieces[id]).find((q) => g.edges[g.pieces[q.to].edge].id === next);
      if (c) { for (let i = 0; i < c.x.length; i++) pts.push(new THREE.Vector3(c.x[i], c.h[i] + 1.2, -c.y[i])); lane = c.to; turns++; }
    }
    void l;
  });
  // A ribbon 2.4 m wide along the way (a line a pixel wide cannot be seen from any height).
  const pos: number[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz);
    if (l < 0.01) continue;
    const nx = (-dz / l) * 1.2, nz = (dx / l) * 1.2;
    pos.push(a.x - nx, a.y, a.z - nz, a.x + nx, a.y, a.z + nz, b.x + nx, b.y, b.z + nz, a.x - nx, a.y, a.z - nz, b.x + nx, b.y, b.z + nz, b.x - nx, b.y, b.z - nz);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const line = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.9, side: THREE.DoubleSide }));
  line.renderOrder = 999;
  lines.add(line);
  game.view.invalidate();
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += pts[i].distanceTo(pts[i - 1]);
  return { len: Math.round(len), turns };
}

export function untrace(): void {
  for (const c of [...lines.children]) { (c as THREE.Mesh).geometry.dispose(); lines.remove(c); }
  game.view.invalidate();
}
void LEVEL_H;

/**
 * A contact sheet: each named scenario built and photographed from above (or
 * at `yaw`), tiled into one picture and sent to the capture receiver as `out`.
 * Needs scripts/capture/helper.js loaded (for `look`).
 */
export async function gallery(list: string[], out: string, opts: { zoom?: number; yaw?: number; cols?: number; loops?: boolean; at?: (r: ReturnType<typeof build>) => V2 | null } = {}): Promise<string[]> {
  const look = (window as unknown as { look(x: number, y: number, z: number, yaw?: number): void }).look;
  const cv = (game.view as unknown as { renderer: { domElement: HTMLCanvasElement } }).renderer.domElement;
  const cols = opts.cols ?? 3, rows = Math.ceil(list.length / cols), tw = Math.round(cv.width / cols), th = Math.round((cv.height / cv.width) * tw);
  const sheet = document.createElement('canvas');
  sheet.width = tw * cols; sheet.height = th * rows;
  const ctx = sheet.getContext('2d')!;
  const notes: string[] = [];
  list.forEach((name, k) => {
    const r = build(name, opts.loops === undefined ? {} : { loops: opts.loops });
    const sc = SCENARIOS.find((s) => s.name === name);
    const p = opts.at?.(r) ?? site;
    look(p.x, p.y, opts.zoom ?? ((sc?.radius ?? 700) * 0.36), opts.yaw ?? 0);
    const x = (k % cols) * tw, y = Math.floor(k / cols) * th;
    ctx.drawImage(cv, x, y, tw, th);
    const bad = 'checks' in r && r.checks ? r.checks.problems.length : -1;
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(x, y, tw, 26);
    ctx.fillStyle = bad ? '#ffd84a' : '#fff'; ctx.font = '600 17px sans-serif';
    ctx.fillText(`${name}${bad > 0 ? `  (${bad} flagged)` : ''}${'said' in r && typeof r.said === 'string' ? '  ' + r.said : ''}`, x + 8, y + 19);
    if ('checks' in r && r.checks) notes.push(...r.checks.problems.map((q) => `${name}: ${q}`));
  });
  await fetch('http://localhost:5199/?name=' + out, { method: 'POST', body: sheet.toDataURL('image/png') });
  return notes;
}
