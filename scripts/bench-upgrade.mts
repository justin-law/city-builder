/**
 * What upgrading a street through a built-up city costs: an avenue drawn over the longest straight run of streets
 * with buildings along it, as the shared world applies it (applyShared, commit), then the simulation rebuilt round
 * it and the world message. Loads a server data file (region.json). Player data: never commit what it loads.
 *
 *   node --import tsx scripts/bench-upgrade.mts <dataDir/shards/nyc/region.json> [runs]
 */
import fs from 'node:fs';
import inspector from 'node:inspector/promises';
import { cubicLength, straight, type V2 } from '../src/net/geometry';
import type { RSeg } from '../src/net/network';
import { TrafficSim } from '../src/sim/traffic';
import { SIM_DT } from '../src/config';
import { applyShared } from '../src/online/shared';
import { fromSave, type SaveData } from '../src/world/save';
import { ZONING_RULES } from '../src/world/rules';
import { ONLINE_UNLOCKS } from '../src/world/unlocks';
import { World } from '../src/world/world';

const file = process.argv[2], runs = Number(process.argv[3] ?? 3);
const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as { save: SaveData };
const w = new World();
w.zoningRules = ZONING_RULES.online;
w.unlocks = ONLINE_UNLOCKS;
fromSave(saved.save, w);
w.plots!.sharedWorld = true;
w.plots!.isGuest = (id) => id.startsWith('guest-');
w.growth.boom = true;
let rebuilds = 0;
w.onChange = () => rebuilds++;
w.commit();
const sim = new TrafficSim();
let t = performance.now();
sim.setWorld(w.simData());
console.log(`${w.buildings.size} buildings, ${w.net.segs.size} segments, ${sim.n} vehicles; first setWorld ${Math.round(performance.now() - t)} ms`);
for (let k = 0; k < 50; k++) sim.step(SIM_DT);

// Straight runs of streets, junction to junction, ranked by the buildings along them.
const along = new Map<number, number>();
for (const b of w.buildings.values()) if (b.access) along.set(b.access.seg, (along.get(b.access.seg) ?? 0) + 1);
const net = w.net, dir = (s: RSeg, from: number): V2 => { const a = net.nodes.get(from)!, o = net.nodes.get(s.a === from ? s.b : s.a)!, l = Math.hypot(o.x - a.x, o.y - a.y) || 1; return { x: (o.x - a.x) / l, y: (o.y - a.y) / l }; };
const used = new Set<number>(), chains: { from: V2; to: V2; segs: number[]; homes: number }[] = [];
for (const s of net.segs.values()) {
  if (s.type !== 'street' || used.has(s.id) || s.tunnel) continue;
  const segs = [s.id];
  for (const start of [s.b, s.a]) {
    let cur = s, node = start;
    for (;;) {
      const d = dir(cur, cur.a === node ? cur.b : cur.a);
      const next = net.segsAt(node).filter((o) => o.id !== cur.id && o.type === 'street' && !used.has(o.id) && !segs.includes(o.id)).map((o) => ({ o, d: dir(o, node) })).filter((x) => x.d.x * d.x + x.d.y * d.y > 0.995)[0];
      if (!next) break;
      segs.push(next.o.id);
      cur = next.o; node = cur.a === node ? cur.b : cur.a;
    }
  }
  for (const id of segs) used.add(id);
  const pts = segs.flatMap((id) => { const g = net.segs.get(id)!; return [net.nodes.get(g.a)!, net.nodes.get(g.b)!]; });
  // the two points furthest apart
  let best = [pts[0], pts[0]], bd = 0;
  for (const p of pts) for (const q of pts) { const dd = Math.hypot(p.x - q.x, p.y - q.y); if (dd > bd) { bd = dd; best = [p, q]; } }
  const homes = segs.reduce((m, id) => m + (along.get(id) ?? 0), 0);
  if (bd > 150 && bd < 1000) chains.push({ from: { x: best[0].x, y: best[0].y }, to: { x: best[1].x, y: best[1].y }, segs, homes });
}
chains.sort((a, b) => b.homes - a.homes);
console.log(`${chains.length} straight street runs; best: ${chains.slice(0, runs).map((c) => `${c.segs.length} pieces, ${c.homes} buildings, ${Math.round(Math.hypot(c.to.x - c.from.x, c.to.y - c.from.y))} m`).join('; ')}`);

// PROFILE=file: a CPU profile of the upgrades only (not the loading)
const prof = process.env.PROFILE ? new inspector.Session() : null;
if (prof) { prof.connect(); await prof.post('Profiler.enable'); await prof.post('Profiler.start'); }
for (const ch of chains.slice(0, runs)) {
  const owner = net.segs.get(ch.segs[0])!.owner ?? 'someone';
  // OWN=1: the player's own city (every road and building near the run theirs)
  if (process.env.OWN) { const m = { x: (ch.from.x + ch.to.x) / 2, y: (ch.from.y + ch.to.y) / 2 }; for (const b of w.buildings.values()) if (Math.hypot(b.ox - m.x, b.oy - m.y) < 800) b.owner = owner; for (const g of net.segs.values()) if (Math.hypot(net.nodes.get(g.a)!.x - m.x, net.nodes.get(g.a)!.y - m.y) < 800) g.owner = owner; }
  const c = straight(ch.from, ch.to), L = Math.hypot(ch.to.x - ch.from.x, ch.to.y - ch.from.y), n = Math.ceil(L / 200), at = (k: number): V2 => ({ x: ch.from.x + ((ch.to.x - ch.from.x) * k) / n, y: ch.from.y + ((ch.to.y - ch.from.y) * k) / n });
  const pieces = Array.from({ length: n }, (_, k) => straight(at(k), at(k + 1))), before = w.buildings.size, segsBefore = net.segs.size;
  // What the road tool works out on every move of the mouse while the drag is drawn (tools.ts refresh): the share paid for and the buildings in the way.
  t = performance.now();
  for (const p of pieces) { w.newRoadShare(p, 'avenue', 0); w.roadVictims(p, 'avenue'); }
  const previewMs = (performance.now() - t) / pieces.length;
  rebuilds = 0;
  t = performance.now();
  let r;
  try { r = applyShared(w, { t: 'road', c: pieces[0], ...(n > 1 ? { then: pieces.slice(1) } : {}), type: 'avenue', level: 0, bridge: 'auto' }, owner); } catch (e) { console.log('THREW', e); continue; }
  const applyMs = performance.now() - t;
  t = performance.now();
  if (r.ok) w.commit();
  const commitMs = performance.now() - t;
  t = performance.now();
  const data = w.simData();
  const dataMs = performance.now() - t;
  t = performance.now();
  try { sim.setWorld(data); } catch (e) { console.log('setWorld THREW', e); }
  const setMs = performance.now() - t;
  t = performance.now();
  try { for (let k = 0; k < 20; k++) sim.step(SIM_DT); } catch (e) { console.log('step THREW', e); }
  const stepMs = (performance.now() - t) / 20;
  const avenues = ch.segs.filter((id) => net.segs.get(id)?.type === 'avenue').length;
  console.log(`preview ${previewMs.toFixed(1)} ms a move; ${Math.round(cubicLength(c))} m by ${owner}: ${r.ok ? 'ok' : 'refused'} "${r.text.slice(0, 120)}"; apply ${applyMs.toFixed(0)} ms, commit ${commitMs.toFixed(0)} ms (${rebuilds} onChange), simData ${dataMs.toFixed(0)} ms, setWorld ${setMs.toFixed(0)} ms, step ${stepMs.toFixed(1)} ms; buildings ${before} -> ${w.buildings.size}, segments ${segsBefore} -> ${net.segs.size}, ${avenues}/${ch.segs.length} pieces now avenue`);
}
if (prof) { const { profile } = await prof.post('Profiler.stop'); fs.writeFileSync(process.env.PROFILE!, JSON.stringify(profile)); }
