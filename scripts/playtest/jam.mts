/** Where a saved region's traffic is stuck. node --import tsx scripts/playtest/jam.mts region.json [player] */
import { Host } from './host';
const [file, who] = process.argv.slice(2);
const host = new Host({ save: file });
host.advance(1800);
const sim = host.sim, w = host.world, plots = host.plots;
const P0 = new Float32Array(sim.n * 4); sim.writePositions(P0);
host.advance(600);
const P1 = new Float32Array(sim.n * 4); sim.writePositions(P1);
let still = 0, moving = 0;
for (let i = 0; i < sim.n; i++) { const d = Math.hypot(P1[i*4]-P0[i*4], P1[i*4+1]-P0[i*4+1]); if (P1[i*4]===0&&P1[i*4+1]===0) continue; if (d < 1) still++; else moving++; }
console.log(`cars ${sim.nCars}, n ${sim.n}; over 10 game min: ${still} did not move, ${moving} moved`);
const rows: [number, number, string][] = [];
sim.g.edges.forEach((e, i) => {
  const s = w.net.segs.get(e.seg); if (!s) return;
  const a = w.net.nodes.get(s.a)!, b = w.net.nodes.get(s.b)!;
  const own = plots.ownerAt(w.net.pointAt(s, 0.5)) ?? '-';
  if (who && own !== who) return;
  rows.push([sim.edgeVol[i], sim.edgeSpeed[i] / e.speed, `${s.type} ${s.lanes}L (${Math.round(a.x)},${Math.round(a.y)})->(${Math.round(b.x)},${Math.round(b.y)}) ${own}`]);
});
rows.sort((x, y) => y[0] - x[0]);
for (const r of rows.slice(0, 25)) console.log(r[0].toFixed(1).padStart(6), (r[1] * 100).toFixed(0).padStart(4) + '%', r[2]);
const s = sim.stats() as unknown as Record<string, unknown>;
console.log(JSON.stringify(Object.fromEntries(Object.entries(s).filter(([, v]) => typeof v === 'number'))));
// Cars that stay put for a whole game hour while driving: a gridlock, not just a slow road.
const S = sim as unknown as { state: Uint8Array; piece: Int32Array; s: Float32Array; stuck: Float32Array; g: { pieces: { edge: number; kind: number }[] } };
const before = Array.from({ length: sim.n }, (_, i) => `${S.state[i]}:${S.piece[i]}:${S.s[i].toFixed(1)}`);
host.advance(3600);
const jammed = new Map<string, number>();
for (let i = 0; i < Math.min(sim.n, before.length); i++) {
  if (S.state[i] !== 1 || `${S.state[i]}:${S.piece[i]}:${S.s[i].toFixed(1)}` !== before[i]) continue;
  const pc = S.g.pieces[S.piece[i]], e = pc ? sim.g.edges[pc.edge] : undefined, sg = e && w.net.segs.get(e.seg);
  const key = sg ? (() => { const a = w.net.nodes.get(sg.a)!, b = w.net.nodes.get(sg.b)!; return `${sg.type} (${Math.round(a.x)},${Math.round(a.y)})->(${Math.round(b.x)},${Math.round(b.y)}) piece kind ${pc.kind}`; })() : `piece ${S.piece[i]}`;
  jammed.set(key, (jammed.get(key) ?? 0) + 1);
}
console.log(`driving cars that did not move for a game hour: ${[...jammed.values()].reduce((a, b) => a + b, 0)}`);
for (const [k, n] of [...jammed].sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(String(n).padStart(4), k);
