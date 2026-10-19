import { LANE_W } from '../config';
import { arcTable, bez, closest, cubicLength, offsetCubic, reverse, subCurve, tAtLength, tangent, type Cubic } from '../net/geometry';
import type { RoadNetwork, RSeg } from '../net/network';
import { canStack, dirLanes, LINK_LANES, ROAD_TYPES } from '../net/roadTypes';

/**
 * Links between the decks of a stacked road. Where a stacked street, avenue or highway has more than
 * LINK_LANES lanes each way, traffic can change deck without a ramp of its own taking up land beside the road:
 * along the stack, an inner lane of one deck climbs to the deck above (or drops to the one below) inside the
 * road's own width, like a weave. Each is a one-lane ramp marked `link`, from a node on one deck to a node on
 * the next, its ends offset onto the inner lanes (RSeg.port).
 *
 * On a stretch of stack (one direction shown; the other runs the same way back on its own inner lane):
 *
 *     deck k+1  ─────────x1════════════x2───────────
 *                       ╱  up            ╲  down
 *     deck k    ───────x0                 x3───────
 */

/** Length of one link (metres): one level's climb at a gentle grade. */
export const LINK_LEN = 120;
/** The gap between the up and the down link. */
const LINK_GAP = 40;
/** Shortest piece of stacked road that gets links: an up and a down link, with room either side. */
export const LINK_MIN = 2 * LINK_LEN + LINK_GAP + 60;

const levelOf = (net: RoadNetwork, s: RSeg) => net.nodes.get(s.a)!.level;
const flat = (net: RoadNetwork, s: RSeg) => net.nodes.get(s.a)!.level === net.nodes.get(s.b)!.level;
/** A deck piece that can carry links: a stackable kind, flat, with more than LINK_LANES lanes each way. */
const linkable = (net: RoadNetwork, s: RSeg) => canStack(s.type) && !s.link && !s.tunnel && flat(net, s) && dirLanes(s) > LINK_LANES;

/**
 * The deck at level `lv` (of the same kind) right above or below piece p, covering all of p's middle (the part
 * the links would use), or null. For a one-way road it must carry traffic the same way.
 */
function partner(net: RoadNetwork, p: RSeg, lv: number): RSeg | null {
  const c = net.cubic(p), xs = [c.p0.x, c.p1.x, c.p2.x, c.p3.x], ys = [c.p0.y, c.p1.y, c.p2.y, c.p3.y];
  const probes = [0.08, 0.3, 0.5, 0.7, 0.92].map((t) => ({ pt: bez(c, t), tg: tangent(c, t) }));
  for (const q of net.segsIn(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys))) {
    if (q.id === p.id || q.type !== p.type || !linkable(net, q) || levelOf(net, q) !== lv) continue;
    const k = net.cubic(q);
    if (!probes.every(({ pt }) => { const h = closest(k, pt); return h.d < 1.5 && h.t > 0.002 && h.t < 0.998; })) continue;
    const h = closest(k, probes[2].pt), tq = tangent(k, h.t), same = tq.x * probes[2].tg.x + tq.y * probes[2].tg.y > 0;
    if (ROAD_TYPES[p.type].oneWay || p.oneWay || q.oneWay) {
      const dp = p.oneWay === -1 ? -1 : 1, dq = q.oneWay === -1 ? -1 : 1;
      if ((same ? dq : -dq) !== dp) continue; // (traffic on the two decks runs opposite ways)
    }
    return q;
  }
  return null;
}

/** Split segment `id` at each of `ts` (its own parameter), returning the node at each, in the order given. */
function splitMany(net: RoadNetwork, id: number, ts: number[]): number[] | null {
  const order = ts.map((t, i) => ({ t, i })).sort((a, b) => b.t - a.t), out: number[] = [];
  let cur = id, scale = 1;
  for (const { t, i } of order) {
    const r = net.splitAt(cur, t / scale);
    if (!r) return null;
    out[i] = net.segs.get(r[0])!.b;
    cur = r[0];
    scale = t;
  }
  return out;
}

/**
 * Lateral offset (to the right of p's a→b direction) of the inner lane of traffic going forward (a→b) or back.
 * Two-way: beside the median on each side. One-way: the lane on the left of the way it goes.
 */
function innerLane(p: RSeg, forward: boolean): number {
  const t = ROAD_TYPES[p.type];
  if (!t.oneWay && !p.oneWay) return (forward ? 1 : -1) * (t.median / 2 + LANE_W / 2);
  const w = dirLanes(p) * LANE_W, shift = p.type === 'highway' ? ((p.lanes - ROAD_TYPES.highway.lanes) * LANE_W) / 2 : 0;
  return shift + (forward ? -1 : 1) * (w / 2 - LANE_W / 2);
}

/**
 * Link the decks of a stacked road along piece p's middle: p and every deck right above and below it, each pair of
 * neighbours (a triple-decker: bottom to middle and middle to top). All of them are split at the same four points.
 */
function linkColumn(net: RoadNetwork, p: RSeg): number[] {
  const lv = levelOf(net, p), column: RSeg[] = [p];
  for (let k = lv + 1; ; k++) { const q = partner(net, p, k); if (!q) break; column.push(q); }
  for (let k = lv - 1; k >= 0; k--) { const q = partner(net, p, k); if (!q) break; column.unshift(q); }
  if (column.length < 2) return [];
  const c = net.cubic(p), table = arcTable(c), len = table[table.length - 1];
  const start = (len - (2 * LINK_LEN + LINK_GAP)) / 2;
  const at = [start, start + LINK_LEN, start + LINK_LEN + LINK_GAP, start + 2 * LINK_LEN + LINK_GAP].map((d) => tAtLength(table, d));
  // (from here on the decks are in pieces, with a node at each of the four points on each)
  const nodes: number[][] = [];
  for (const q of column) {
    q.whole ??= { c: net.cubic(q), t0: 0, t1: 1 }; // (to join it up again when the links go: RoadNetwork.join)
    const k = net.cubic(q), n = splitMany(net, q.id, q === p ? at : at.map((t) => closest(k, bez(c, t)).t));
    if (!n) return [];
    nodes.push(n);
  }
  const piece = (i: number, j: number, off: number, back: boolean): Cubic => {
    const sub = offsetCubic(subCurve(c, Math.min(at[i], at[j]), Math.max(at[i], at[j])), off);
    return back ? reverse(sub) : sub;
  };
  const made: number[] = [];
  const ways = ROAD_TYPES[p.type].oneWay || p.oneWay ? [p.oneWay !== -1] : [true, false];
  for (let d = 0; d + 1 < column.length; d++) {
    const lo = nodes[d], hi = nodes[d + 1];
    for (const forward of ways) {
      const off = innerLane(p, forward);
      // Going forward (a→b): up from x0 to x1, down from x2 to x3. Going back: up from x3 to x2, down from x1 to x0.
      if (forward) made.push(net.addLink(lo[0], hi[1], piece(0, 1, off, false)).id, net.addLink(hi[2], lo[3], piece(2, 3, off, false)).id);
      else made.push(net.addLink(lo[3], hi[2], piece(2, 3, off, true)).id, net.addLink(hi[1], lo[0], piece(0, 1, off, true)).id);
    }
  }
  return made;
}

/**
 * Add links wherever a stacked road among `ids` (and the decks above and below them) has room and lanes for them.
 * Long stacks get a set of links every LINK_MIN metres or so. Returns the new links' ids.
 */
export function linkStacks(net: RoadNetwork, ids: Iterable<number>): number[] {
  const made: number[] = [], todo = [...ids];
  for (let guard = 0; todo.length && guard < 500; guard++) {
    const p = net.segs.get(todo.pop()!);
    if (!p || !linkable(net, p) || cubicLength(net.cubic(p)) < LINK_MIN) continue;
    const before = new Set(net.segs.keys());
    made.push(...linkColumn(net, p));
    // (the pieces left either side of the links may be long enough for more)
    for (const id of net.segs.keys()) if (!before.has(id) && !net.segs.get(id)!.link) todo.push(id);
  }
  return made;
}

/**
 * Take out links that no longer have decks to join: a deck gone, or narrowed to LINK_LANES lanes or fewer each
 * way. The pieces of deck they were cut into are joined up again where nothing else meets them. Returns how
 * many links went.
 */
export function unlinkStale(net: RoadNetwork): number {
  let gone = 0;
  for (const s of [...net.segs.values()]) {
    if (!s.link) continue;
    const ok = [s.a, s.b].every((n) => net.segsAt(n).some((o) => !o.link && linkable(net, o)));
    if (!ok) { net.removeSeg(s.id); gone++; }
  }
  // (every point a deck was cut at for links: those a link still joins stay, as do any other road's junctions)
  if (gone) {
    const cuts = new Set<number>();
    for (const s of net.segs.values()) if (s.whole) cuts.add(s.a).add(s.b);
    for (const n of cuts) if (net.nodes.has(n) && !net.segsAt(n).some((o) => o.link)) net.join(n);
  }
  return gone;
}

/**
 * Why a stacked road can't be built over `victims` buildings (null if none): adding decks never knocks anything
 * down. Its decks and their supports stay within the road's own width, so along a road already there nothing
 * beside it is touched; only something standing where the road itself would go stops it.
 */
export function stackBlocked(victims: number): string | null {
  return victims ? `A stacked road knocks nothing down: ${victims} building${victims > 1 ? 's stand' : ' stands'} in its way. Draw it along the road there, or clear the way first.` : null;
}
