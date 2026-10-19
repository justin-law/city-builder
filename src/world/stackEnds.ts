import { arcTable, dist, tAtLength, type V2 } from '../net/geometry';
import type { RNode, RoadNetwork } from '../net/network';

/**
 * The ends of a stacked road. Where a stack stops (or meets ordinary road) its upper decks come down onto the
 * bottom deck: the last stretch of each upper deck is a "merge" piece that slopes down to the bottom deck's end
 * node, within the road's own width, so the stack ends as one road at the bottom deck's height and traffic
 * from the road beyond can get onto (and off) every deck there.
 *
 *     deck 2  ═════════════╗
 *     deck 1  ═══════════╗  ╲
 *     deck 0  ════════════╲══╲══●───── the road beyond
 *
 * Where another stack carries on from the end instead, the decks carry on through it (see unmergeAt).
 */

/** Metres of road a merge piece comes down per level. */
export const mergeRun = (type: string) => (type === 'highway' ? 160 : 100);

const levelOf = (net: RoadNetwork, n: number) => net.nodes.get(n)!.level;

/** The node below n (at the same spot) that the stack's bottom deck of this kind ends at, if any. */
function bottomUnder(net: RoadNetwork, n: RNode, type: string): RNode | null {
  let best: RNode | null = null;
  for (const o of net.nodes.values()) {
    if (o.id === n.id || o.level >= n.level || dist(o, n) > 0.5) continue;
    if (!net.segsAt(o.id).some((s) => s.type === type && !s.link && !s.merge && !s.deck)) continue;
    if (!best || o.level < best.level) best = o;
  }
  return best;
}

/**
 * Bring the open ends of the upper decks among `ids` down onto the bottom deck. An open end is a deck's end
 * that nothing else joins at its height. Returns the merge pieces' ids.
 */
export function mergeEnds(net: RoadNetwork, ids: Iterable<number>): number[] {
  const made: number[] = [];
  for (const id of [...ids]) {
    const u = net.segs.get(id);
    if (!u || !u.deck || u.link || u.merge) continue;
    let cur = id;
    for (const end of ['a', 'b'] as const) {
      const s = net.segs.get(cur);
      if (!s) break;
      const e = net.nodes.get(s[end])!;
      if (net.segsAt(e.id).length !== 1 || levelOf(net, s.a) !== levelOf(net, s.b)) continue; // (joined there, or already sloping)
      const bottom = bottomUnder(net, e, s.type);
      if (!bottom) continue;
      // Where the slope starts: a fitting run back from the end, or less on a short piece (both ends must fit).
      const c = net.cubic(s), table = arcTable(c), len = table[table.length - 1];
      const run = Math.min(mergeRun(s.type) * (e.level - bottom.level), len * 0.45);
      s.whole ??= { c, t0: 0, t1: 1 }; // (to put it back as it was if a stack carries on from here: unmergeAt)
      let piece = s;
      if (len - run > 5) {
        const r = net.splitAt(s.id, tAtLength(table, end === 'b' ? len - run : run));
        if (!r) continue;
        piece = net.segs.get(end === 'b' ? r[1] : r[0])!;
        cur = end === 'b' ? r[0] : r[1]; // (the rest of the deck, for its other end)
      }
      net.moveEnd(piece.id, end, bottom.id);
      piece.merge = true;
      made.push(piece.id);
    }
  }
  return made;
}

/**
 * Before a stack of this kind is drawn on from p: the upper decks that come down to an end there go back up to
 * their own heights (and are joined up again), so the new stack's decks carry straight on from them.
 */
export function unmergeAt(net: RoadNetwork, p: V2, type: string): void {
  for (const m of [...net.segs.values()]) {
    if (!m.merge || m.type !== type) continue;
    const low = levelOf(net, m.a) < levelOf(net, m.b) ? 'a' : 'b', node = net.nodes.get(m[low])!;
    if (dist(node, p) > 6) continue;
    const high = net.nodes.get(m[low === 'a' ? 'b' : 'a'])!;
    const up = net.resolveFree({ x: node.x, y: node.y }, high.level);
    net.moveEnd(m.id, low, up.id);
    delete m.merge;
    net.join(high.id);
  }
}

