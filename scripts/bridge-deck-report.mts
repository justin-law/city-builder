/**
 * The bridges in a copy of a world file, near a place: how each deck ran as separate humps before net/bridges.ts made its
 * pieces one deck, how it runs now, and anything in the data that the new heights can't smooth by themselves. Reads a file
 * on this machine and talks to no server. Only with --fix does it write, and then only a new file beside it, for a person
 * to look at and put back by hand.
 *
 *   node --import tsx scripts/bridge-deck-report.mts <region.json> <lat> <lon> [radius m] [--all] [--fix <out.json>]
 */
import fs from 'node:fs';
import { LEVEL_H } from '../src/config';
import { BRIDGES, bridgeLift, type BridgeStyle } from '../src/net/bridges';
import { cubicLength } from '../src/net/geometry';
import { RoadNetwork, type NetSnapshot, type RSeg } from '../src/net/network';
import { cell as planeCell, toCell } from '../src/world/plane';

const args = process.argv.slice(2), flag = (k: string) => { const i = args.indexOf(k); return i < 0 ? null : args.splice(i, 2)[1]; };
const fixTo = flag('--fix'), all = args.includes('--all');
const [file, lat, lon, radius] = args.filter((a) => a !== '--all');
if (!file || !lat || !lon) { console.error('usage: bridge-deck-report.mts <region.json> <lat> <lon> [radius m] [--all] [--fix <out.json>]'); process.exit(1); }

interface Saved { net: NetSnapshot; mapRecord?: { cell?: { row: number; col: number }; origin?: { lat: number; lon: number }; scale?: number } }
const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { save?: Saved } & Saved;
const save: Saved = raw.save ?? raw;
const net = RoadNetwork.fromSnapshot(save.net), map = save.mapRecord, cell = map?.cell;
// (a world file from before the plane is flat, from its origin at its scale)
const here = cell ? toCell(planeCell(cell.row, cell.col), { lat: +lat, lon: +lon })
  : map?.origin ? { x: (+lon - map.origin.lon) * 111320 * Math.cos((map.origin.lat * Math.PI) / 180) * (map.scale ?? 1), y: (+lat - map.origin.lat) * 110950 * (map.scale ?? 1) } : null;
const R = +(radius ?? 1500);

/** The runs of bridge: pieces of one road meeting end to end, as the deck now treats them. */
function runs(): RSeg[][] {
  const seen = new Set<number>(), out: RSeg[][] = [];
  for (const s of net.segs.values()) {
    if (!s.bridge || seen.has(s.id)) continue;
    seen.add(s.id);
    const run = [s];
    for (const end of [s.a, s.b]) {
      let at = s, n = end;
      for (;;) {
        const next = net.segsAt(n).filter((o) => o.id !== at.id && o.bridge && !seen.has(o.id) && o.type === at.type && (o.deck ?? 0) === (at.deck ?? 0));
        if (next.length !== 1) break;
        seen.add(next[0].id);
        if (end === s.b) run.push(next[0]); else run.unshift(next[0]);
        n = next[0].a === n ? next[0].b : next[0].a;
        at = next[0];
      }
    }
    out.push(run);
  }
  return out;
}

const heights = (s: RSeg, f: (t: number) => number) => Array.from({ length: 41 }, (_, k) => f(k / 40));
/** The height before: each piece a bridge of its own, on the ground at both its ends. */
const oldAt = (s: RSeg, t: number) => { const base = net.levelAt(s, t, false) * LEVEL_H; return base + bridgeLift(s.bridge!, base - (s.deck ?? 0) * LEVEL_H, t, cubicLength(net.cubic(s))); };
const flipped = (run: RSeg[], i: number) => { const s = run[i], o = run[i + 1] ?? run[i - 1]; if (!o) return false; return run[i + 1] ? s.a === o.a || s.a === o.b : s.b === o.a || s.b === o.b; };
const along = (run: RSeg[], f: (s: RSeg, t: number) => number) => run.flatMap((s, i) => { const h = heights(s, (t) => f(s, t)); return flipped(run, i) ? h.reverse() : h; });
function turns(hs: number[]): number {
  let n = 0, was = 0;
  for (let i = 1; i < hs.length; i++) { const d = hs[i] - hs[i - 1]; if (Math.abs(d) < 0.02) continue; if (was && Math.sign(d) !== was) n++; was = Math.sign(d); }
  return n;
}

let wavy = 0, shown = 0, bumps = 0, mixed = 0, single = 0;
for (const run of runs()) {
  if (run.length === 1) single++;
  const mid = net.pointAt(run[run.length >> 1], 0.5);
  const near = !!here && run.some((s) => Math.hypot(net.pointAt(s, 0.5).x - here.x, net.pointAt(s, 0.5).y - here.y) < R);
  const before = turns(along(run, oldAt)), now = turns(along(run, (s, t) => net.levelAt(s, t) * LEVEL_H));
  if (before > 1) wavy++;
  // A node inside the run whose level isn't the road's own: the deck would still step there. (None comes of cutting a piece.)
  const inner: number[] = [];
  for (const s of run) for (const n of [s.a, s.b]) if (run.filter((o) => o.a === n || o.b === n).length === 2 && !inner.includes(n)) inner.push(n);
  const levels = [...new Set(run.flatMap((s) => [s.a, s.b]))].map((n) => net.nodes.get(n)!.level);
  const flat = Math.min(...levels) === Math.max(...levels), odd = flat ? [] : inner.filter((n) => { const l = net.nodes.get(n)!.level; return l < Math.min(...levels) + 1e-6 || l > Math.max(...levels) - 1e-6; });
  const styles = new Set(run.map((s) => s.bridge!));
  if (styles.size > 1) mixed++;
  if (odd.length) bumps++;
  if (!near && !all) continue;
  if (all && run.length === 1 && !near) continue;
  shown++;
  console.log(`\nA ${run[0].type} bridge at ${Math.round(mid.x)}, ${Math.round(mid.y)}: ${run.length} piece${run.length > 1 ? 's' : ''}, ${Math.round(run.reduce((m, s) => m + cubicLength(net.cubic(s)), 0))} m, styles ${[...styles].join(' + ')}; the deck turned ${before} times, now ${now}`);
  for (const n of inner) {
    const at = net.segsAt(n), inRun = at.filter((s) => run.includes(s)), other = at.filter((s) => !run.includes(s));
    const end = (s: RSeg) => (s.a === n ? 0 : 1), q = net.nodes.get(n)!;
    console.log(`  node ${n} at ${Math.round(q.x)}, ${Math.round(q.y)} level ${q.level.toFixed(2)}: deck was ${oldAt(inRun[0], end(inRun[0])).toFixed(1)} m, is ${(net.levelAt(inRun[0], end(inRun[0])) * LEVEL_H).toFixed(1)} m${other.length ? `; also here: ${other.map((s) => `${s.type} ${s.id} now at ${(net.levelAt(s, end(s)) * LEVEL_H).toFixed(1)} m`).join(', ')}` : ''}`);
  }
  if (odd.length) console.log(`  nodes not on the road's own grade: ${odd.join(', ')}`);
}

console.log(`\n${single} bridges of one piece; ${runs().length - single} of several, of which ${wavy} had a wavy deck; ${mixed} of mixed styles; ${bumps} with a node off the road's grade${here ? `; ${shown} within ${R} m of ${lat}, ${lon} (${Math.round(here.x)}, ${Math.round(here.y)})` : ''}.`);

if (fixTo) {
  // The only thing worth writing: one style for one deck, so that its towers and its card agree with its height.
  const styleOf = new Map<number, BridgeStyle>();
  for (const run of runs()) { const tallest = run.map((s) => s.bridge!).reduce((a, b) => (BRIDGES[b].clearance > BRIDGES[a].clearance ? b : a)); for (const s of run) if (s.bridge !== tallest) styleOf.set(s.id, tallest); }
  for (const s of save.net.segs) { const st = styleOf.get(s.id); if (st) s.bridge = st; }
  fs.writeFileSync(fixTo, JSON.stringify(raw));
  console.log(`Wrote ${fixTo}: ${styleOf.size} pieces given their deck's style.`);
}
