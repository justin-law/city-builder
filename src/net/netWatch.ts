// Taking back an edit to the roads whole: one undo step, or a build that turned out wrong.
import type { RNode, RoadNetwork, RSeg } from './network';

/** What an edit did to the roads: enough to take it back exactly. */
export interface NetEdit {
  added: RSeg[];
  gone: RSeg[];
  goneNodes: RNode[];
  /** Segments and nodes still there that changed, with how they were. */
  changed: [RSeg, RSeg][];
  nodes: [RNode, RNode][];
  /** What met the new segments when the edit was done (anything else meeting them later was built onto them since). */
  around: Set<number>;
}

/** Watches the network while an edit is made, round a box (segments changed in place are noticed there only). */
export class NetWatch {
  private segs0: Map<number, RSeg>;
  private nodes0: Map<number, RNode>;
  private was = new Map<RSeg, RSeg>();
  private nodeWas = new Map<RNode, RNode>();
  constructor(private net: RoadNetwork, box: [number, number, number, number]) {
    this.segs0 = new Map(net.segs);
    this.nodes0 = new Map(net.nodes);
    for (const s of net.segsIn(...box)) {
      this.was.set(s, structuredClone(s));
      for (const n of [s.a, s.b]) { const node = net.nodes.get(n); if (node && !this.nodeWas.has(node)) this.nodeWas.set(node, { ...node }); }
    }
  }

  done(): NetEdit {
    const net = this.net, same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);
    const added = [...net.segs.values()].filter((s) => this.segs0.get(s.id) !== s), gone = [...this.segs0.values()].filter((s) => net.segs.get(s.id) !== s);
    const around = new Set<number>();
    for (const s of added) for (const n of [s.a, s.b]) for (const o of net.segsAt(n)) around.add(o.id);
    return {
      added,
      gone,
      // (and the nodes the segments taken away stood on, which may go when the new ones are taken away)
      goneNodes: [...new Set([...this.nodes0.values()].filter((n) => net.nodes.get(n.id) !== n).concat(gone.flatMap((s) => [this.nodes0.get(s.a)!, this.nodes0.get(s.b)!])))],
      changed: [...this.was].filter(([s, w]) => !same(s, w)),
      nodes: [...this.nodeWas].filter(([n, w]) => !same(n, w)),
      around,
    };
  }
}

/** Put a segment's fields back as they were. */
function reset<T extends object>(o: T, was: T): void {
  for (const k of Object.keys(o)) if (!(k in was)) delete (o as Record<string, unknown>)[k];
  Object.assign(o, structuredClone(was));
}

/**
 * Take an edit back: its new segments go, what it took away comes back, what it changed is as it was. Refused if
 * its roads have been changed or built onto since (unless `force`: an edit being taken back at once).
 */
export function undoNet(net: RoadNetwork, e: NetEdit, force = false): string | null {
  if (!force) {
    if (e.added.some((s) => net.segs.get(s.id) !== s)) return 'That road has been changed since. Bulldoze it instead.';
    for (const s of e.added) for (const n of [s.a, s.b]) if (net.segsAt(n).some((o) => !e.around.has(o.id))) return 'Someone has built onto it since. Bulldoze it instead.';
  }
  for (const s of e.added) if (net.segs.get(s.id) === s) net.removeSeg(s.id);
  const was = new Map(e.changed);
  for (const s of e.gone) { const w = was.get(s); if (w) reset(s, w); }
  net.putBack(e.goneNodes, e.gone);
  for (const [s, w] of e.changed) reset(s, w);
  for (const [n, w] of e.nodes) reset(n, w);
  net.putBack([], []); // (the index again: ends may have moved)
  return null;
}
