/**
 * How much of a heap snapshot each named thing holds on its own: for every object reached by an edge of one of these
 * names (a variable a closure keeps, `undos`, `laneCache`; or a property, `lastBuild`), the size of what would go if it
 * went (what can no longer be reached from the roots without passing through it).
 *
 *   node --max-old-space-size=12000 --import tsx scripts/heap-retained.mts end.heapsnapshot undos laneCache connCache ...
 */
import fs from 'node:fs';

interface Snapshot { snapshot: { meta: { node_fields: string[]; node_types: [string[], ...unknown[]]; edge_fields: string[]; edge_types: [string[], ...unknown[]] }; root_index?: number }; nodes: number[]; edges: number[]; strings: string[] }
const s = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) as Snapshot;
const names = new Set(process.argv.slice(3));
const m = s.snapshot.meta, NF = m.node_fields.length, EF = m.edge_fields.length;
const nEdges = m.node_fields.indexOf('edge_count'), nSize = m.node_fields.indexOf('self_size');
const eType = m.edge_fields.indexOf('type'), eName = m.edge_fields.indexOf('name_or_index'), eTo = m.edge_fields.indexOf('to_node');
const etypes = m.edge_types[0], N = s.nodes.length / NF;
const first = new Uint32Array(N + 1);
for (let n = 0; n < N; n++) first[n + 1] = first[n] + s.nodes[n * NF + nEdges];
const strong = (e: number) => { const t = etypes[s.edges[e * EF + eType]]; return t !== 'weak' && t !== 'shortcut'; };
const root = s.snapshot.root_index ?? 0;

function reach(skip: number): Uint8Array {
  const seen = new Uint8Array(N), stack = [root];
  seen[root] = 1;
  if (skip >= 0) seen[skip] = 1;
  while (stack.length) {
    const n = stack.pop()!;
    for (let e = first[n]; e < first[n + 1]; e++) {
      if (!strong(e)) continue;
      const to = s.edges[e * EF + eTo] / NF;
      if (!seen[to]) { seen[to] = 1; stack.push(to); }
    }
  }
  if (skip >= 0) seen[skip] = 0;
  return seen;
}
const all = reach(-1);
let total = 0;
for (let n = 0; n < N; n++) if (all[n]) total += s.nodes[n * NF + nSize];
console.log(`reachable: ${(total / 1048576).toFixed(1)} MB`);
const targets = new Map<number, string>();
for (let n = 0; n < N; n++) for (let e = first[n]; e < first[n + 1]; e++) {
  const t = etypes[s.edges[e * EF + eType]];
  if (t !== 'context' && t !== 'property' && t !== 'internal') continue;
  const nm = s.strings[s.edges[e * EF + eName]];
  if (names.has(nm)) targets.set(s.edges[e * EF + eTo] / NF, nm);
}
const rows: [string, number][] = [];
for (const [t, nm] of targets) {
  if (!all[t]) continue;
  const without = reach(t);
  let kept = 0;
  for (let n = 0; n < N; n++) if (all[n] && !without[n]) kept += s.nodes[n * NF + nSize];
  rows.push([nm, kept]);
}
for (const [nm, kept] of rows.sort((a, b) => b[1] - a[1]).slice(0, 30)) console.log(`${nm.padEnd(24)} ${(kept / 1048576).toFixed(2).padStart(8)} MB`);
