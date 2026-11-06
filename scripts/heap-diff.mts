/**
 * What grew between two heap snapshots (from scripts/soak.mts, or v8.writeHeapSnapshot): objects counted and their own
 * sizes summed by constructor (or by kind for strings, arrays, closures, code), then the biggest differences.
 *
 *   node --import tsx scripts/heap-diff.mts base.heapsnapshot end.heapsnapshot [rows=25]
 */
import fs from 'node:fs';

interface Snapshot { snapshot: { meta: { node_fields: string[]; node_types: [string[], ...unknown[]] } }; nodes: number[]; strings: string[] }

function tally(file: string): Map<string, { n: number; size: number }> {
  const s = JSON.parse(fs.readFileSync(file, 'utf8')) as Snapshot;
  const f = s.snapshot.meta.node_fields, types = s.snapshot.meta.node_types[0], W = f.length;
  const iType = f.indexOf('type'), iName = f.indexOf('name'), iSize = f.indexOf('self_size');
  const out = new Map<string, { n: number; size: number }>();
  for (let i = 0; i < s.nodes.length; i += W) {
    const type = types[s.nodes[i + iType]];
    // (objects by constructor; everything else by its kind, as names of strings and code are the strings themselves)
    const key = type === 'object' || type === 'native' ? s.strings[s.nodes[i + iName]] : `(${type})`;
    const t = out.get(key) ?? out.set(key, { n: 0, size: 0 }).get(key)!;
    t.n++; t.size += s.nodes[i + iSize];
  }
  return out;
}

const [a, b] = [tally(process.argv[2]), tally(process.argv[3])], rows = Number(process.argv[4] ?? 25);
const keys = new Set([...a.keys(), ...b.keys()]);
const diff = [...keys].map((k) => ({ k, dn: (b.get(k)?.n ?? 0) - (a.get(k)?.n ?? 0), ds: (b.get(k)?.size ?? 0) - (a.get(k)?.size ?? 0), n: b.get(k)?.n ?? 0, size: b.get(k)?.size ?? 0 }));
const sum = (m: Map<string, { size: number }>) => [...m.values()].reduce((x, t) => x + t.size, 0);
console.log(`total self size: ${(sum(a) / 1048576).toFixed(1)} MB -> ${(sum(b) / 1048576).toFixed(1)} MB`);
console.log('constructor'.padEnd(40), 'count +/-'.padStart(10), 'KB +/-'.padStart(10), 'count'.padStart(10), 'KB'.padStart(10));
for (const d of diff.sort((x, y) => y.ds - x.ds).slice(0, rows)) console.log(d.k.slice(0, 40).padEnd(40), String(d.dn).padStart(10), (d.ds / 1024).toFixed(1).padStart(10), String(d.n).padStart(10), (d.size / 1024).toFixed(1).padStart(10));
