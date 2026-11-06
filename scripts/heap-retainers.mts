/**
 * What holds on to the objects of one constructor in a heap snapshot: for a sample of them, the chain of retainers
 * (edge names and constructors) up towards the roots, and how many of the sample share each chain.
 *
 *   node --max-old-space-size=8000 --import tsx scripts/heap-retainers.mts end.heapsnapshot Float32Array [sample=300] [depth=10]
 */
import fs from 'node:fs';

interface Snapshot { snapshot: { meta: { node_fields: string[]; node_types: [string[], ...unknown[]]; edge_fields: string[]; edge_types: [string[], ...unknown[]] } }; nodes: number[]; edges: number[]; strings: string[] }
const s = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) as Snapshot;
const want = process.argv[3], SAMPLE = Number(process.argv[4] ?? 300), DEPTH = Number(process.argv[5] ?? 10);
const m = s.snapshot.meta, NF = m.node_fields.length, EF = m.edge_fields.length;
const nType = m.node_fields.indexOf('type'), nName = m.node_fields.indexOf('name'), nEdges = m.node_fields.indexOf('edge_count');
const eType = m.edge_fields.indexOf('type'), eName = m.edge_fields.indexOf('name_or_index'), eTo = m.edge_fields.indexOf('to_node');
const ntypes = m.node_types[0], etypes = m.edge_types[0];
const N = s.nodes.length / NF;
const name = (n: number) => { const t = ntypes[s.nodes[n * NF + nType]]; return t === 'object' || t === 'native' || t === 'closure' ? s.strings[s.nodes[n * NF + nName]] : `(${t})`; };
// Who points at whom (weak edges left out: they hold nothing).
const retainers: number[][] = Array.from({ length: N }, () => []), via: string[][] = Array.from({ length: N }, () => []);
for (let n = 0, e = 0; n < N; n++) {
  for (let k = 0; k < s.nodes[n * NF + nEdges]; k++, e += EF) {
    const et = etypes[s.edges[e + eType]];
    if (et === 'weak' || et === 'shortcut') continue;
    const to = s.edges[e + eTo] / NF;
    retainers[to].push(n);
    via[to].push(et === 'element' || et === 'hidden' ? `[${s.edges[e + eName]}]` : String(s.strings[s.edges[e + eName]]));
  }
}
const of = [...Array(N).keys()].filter((n) => name(n) === want);
console.log(`${of.length} ${want}`);
const chains = new Map<string, number>();
for (let k = 0; k < Math.min(SAMPLE, of.length); k++) {
  let n = of[Math.floor((k * of.length) / Math.min(SAMPLE, of.length))];
  const path: string[] = [], seen = new Set<number>([n]);
  for (let d = 0; d < DEPTH; d++) {
    // (the first retainer not already on the path, preferring one that isn't a system object)
    const rs = retainers[n].map((r, i) => [r, i] as const).filter(([r]) => !seen.has(r));
    if (!rs.length) break;
    const [r, i] = rs.find(([q]) => !name(q).startsWith('(system') && !name(q).startsWith('system')) ?? rs[0];
    path.push(`${name(r)}.${via[n][i]}`);
    seen.add(r); n = r;
  }
  const key = path.join(' <- ');
  chains.set(key, (chains.get(key) ?? 0) + 1);
}
for (const [c, n] of [...chains].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`${n}x  ${c}\n`);
