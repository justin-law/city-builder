/** The worst junctions on a player's land in a saved region. node --import tsx scripts/playtest/junctions.mts region.json player */
import { Host } from './host';
const [file, who] = process.argv.slice(2);
const host = new Host({ save: file });
host.advance(2 * 3600);
const sim = host.sim, w = host.world;
const rows = sim.g.junctions.map((j, ji) => {
  const n = w.net.nodes.get(j.node)!;
  const roads = w.net.segsAt(j.node).map((x) => { const s = typeof x === "number" ? w.net.segs.get(x)! : (x as { type: string; lanes: number }); return `${s.type}${s.lanes}`; }).join('+');
  return { ji, at: `(${Math.round(n.x)},${Math.round(n.y)})`, control: j.control, roads, delay: sim.jDelay[ji], queue: sim.jQueue[ji], own: host.plots.ownerAt(n) ?? '-' };
}).filter((r) => !who || r.own === who).sort((a, b) => b.queue - a.queue);
for (const r of rows.slice(0, 15)) console.log(r.at.padEnd(14), String(r.control).padEnd(10), r.roads.padEnd(28), `delay ${r.delay.toFixed(0)}s queue ${r.queue}`);
