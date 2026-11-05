/**
 * Once only: a highway in Brooklyn (near 40.6948, -73.9708) built twice on 5 November 2026, before that was refused. Ten of the second stroke's pieces
 * came out with no owner, so nobody could bulldoze them or build over them; one of those still lies right along the piece it copies. The player who drew it
 * gets the nine that are the only road there, as the piece that kept its owner says, and the tenth goes.
 *
 * These numbers are New York's alone. Each step looks first and does nothing unless the piece is still as it was left, so running it again changes nothing.
 */
import type { RoadNetwork, RSeg } from '../src/net/network';
import type { Building } from '../src/world/buildings';

/** The piece that kept its owner: whose all this is, and when it was made. */
const KEPT = 27551;
/** The copy lying along it, on the same two nodes. */
const COPY = 27553;
/** The rest of the second stroke, each the only road where it is. */
const ALONE = [27526, 27530, 27534, 27538, 27539, 27549, 27557, 27561, 27562];
const LEVEL = 3;

export interface BrooklynRepair { owned: number[]; removed: number[]; owner?: string; /** Why nothing could be done, though some of it is still there to do. */ why?: string }

export function repairBrooklyn(w: { net: RoadNetwork; buildings: Map<number, Building> }): BrooklynRepair {
  const net = w.net, out: BrooklynRepair = { owned: [], removed: [] };
  const atLevel = (s: RSeg) => [s.a, s.b].every((n) => Math.abs((net.nodes.get(n)?.level ?? NaN) - LEVEL) < 0.01);
  const stray = (id: number) => { const s = net.segs.get(id); return s && s.type === 'highway' && !s.owner && !s.tunnel && atLevel(s) ? s : null; };
  const kept = net.segs.get(KEPT);
  if (!kept || kept.type !== 'highway' || !kept.owner || !atLevel(kept)) {
    if ([COPY, ...ALONE].some(stray)) out.why = `road ${KEPT} is not the owned highway it was, so whose this is can't be told`;
    return out;
  }
  out.owner = kept.owner;
  for (const id of ALONE) {
    const s = stray(id);
    if (!s) continue;
    s.owner = kept.owner;
    if (kept.made) s.made = kept.made;
    out.owned.push(id);
  }
  const copy = stray(COPY);
  // (only with the road it copies right there, and nothing depending on it: the road stays whole, and nobody is cut off)
  if (copy && copy.a === kept.a && copy.b === kept.b && ![...w.buildings.values()].some((b) => b.access?.seg === COPY)) {
    net.removeSeg(COPY);
    out.removed.push(COPY);
  } else if (copy) out.why = `road ${COPY} no longer simply copies road ${KEPT}, so it stays`;
  if (out.owned.length) net.version++;
  return out;
}
