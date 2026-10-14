import fs from 'node:fs';
import { buildLaneGraph } from './src/net/lanes';
import { layPieces, type RoadPiece } from './src/world/repair';
import { fromSave } from './src/world/save';
import { World } from './src/world/world';
const j = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const w = new World(); fromSave(j.save, w);
const net = w.net, N = (id: number) => net.nodes.get(id)!;
const seg = (id: number) => net.segs.get(id);
for (const id of [1599, 1612, 1614, 1603, 1562, 1564, 1418, 1398]) if (!seg(id)) throw new Error(`segment ${id} is no longer there: the world has changed, look again`);
// Westbound: from the end of 1603, through the end of ramp 1398, to the start of 1562. Eastbound: from the end of 1564 to the start of 1418.
const wbFrom = N(seg(1603)!.b), rampEnd = N(seg(1398)!.b), wbTo = N(seg(1562)!.a), ebFrom = N(seg(1564)!.b), ebTo = N(seg(1418)!.a);
const pt = (n: { x: number; y: number }): [number, number] => [n.x, n.y];
const pieces: RoadPiece[] = [
  { type: 'highway', lanes: 3, from: pt(wbFrom), to: pt(rampEnd), l0: 1, l1: 1 },
  { type: 'highway', lanes: 3, from: pt(rampEnd), to: pt(wbTo), l0: 1, l1: 1 },
  { type: 'highway', lanes: 3, from: pt(ebFrom), to: pt(ebTo), l0: 1, l1: 1 },
];
const body = { act: 'roads', remove: [1599, 1612, 1614], pieces, owner: '591c1c3e-bf8b-41ef-8b7f-fb78ce903ee8', claim: [-1900, 1450, 450, 1900] };
fs.writeFileSync('repair-justin.json', JSON.stringify(body, null, 1));
const segs0 = net.segs.size, b0 = w.buildings.size;
const ids = layPieces(w, pieces, body.remove);
console.log('segs', segs0, '->', net.segs.size, 'buildings', b0, '->', w.buildings.size, 'laid', ids.length);
for (const id of ids) { const s = seg(id)!; console.log(' ', `${Math.round(N(s.a).x)},${Math.round(N(s.a).y)} [${net.segsAt(s.a).map((o) => o.type[0] + o.id).join(' ')}] -> ${Math.round(N(s.b).x)},${Math.round(N(s.b).y)} [${net.segsAt(s.b).map((o) => o.type[0] + o.id).join(' ')}]`); }
const g = buildLaneGraph(net.snapshot());
const edge = (x: number, east: boolean) => g.edges.find((e) => { const q = g.pieces[e.lanes[0]], n = q.x.length - 1; return net.segs.get(e.seg)!.type === 'highway' && Math.abs(q.y[0] - 1700) < 120 && (q.x[n] > q.x[0]) === east && Math.min(q.x[0], q.x[n]) <= x && Math.max(q.x[0], q.x[n]) >= x; })?.id ?? -1;
const reach = (from: number, to: number) => { const seen = new Set([from]), st = [from]; while (st.length) for (const o of g.edges[st.pop()!].out) if (!seen.has(o)) { seen.add(o); st.push(o); } return from >= 0 && seen.has(to); };
console.log('eastbound, west end to east end:', reach(edge(-1500, true), edge(200, true)), '| westbound, east end to west end:', reach(edge(200, false), edge(-1500, false)));
