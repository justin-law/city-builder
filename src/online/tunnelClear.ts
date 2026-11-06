import { bez, type V2 } from '../net/geometry';
import type { RSeg } from '../net/network';
import { cutSpans, roadLength, tunnelRun, tunnelSpans, whole } from '../net/tunnelCut';
import type { World } from '../world/world';
import { NetWatch, undoNet } from '../net/netWatch';

/**
 * The bulldozer underground: everything else above and around stays, whatever is built over the tunnel. At a point,
 * all of the tunnel there; with `area`, an outline on the map, the parts of tunnels inside it. All one edit, with an
 * undo. `may`: the pieces of tunnel this player may take (what is someone else's is left as it is).
 */
export function clearTunnels(w: World, p: V2, area: V2[] | undefined, may: (s: RSeg) => boolean): { text: string; undo: () => string | null } | { refused: string } {
  const net = w.net;
  let spans;
  if (area !== undefined) {
    if (!Array.isArray(area) || area.length < 3 || area.length > 8 || !area.every((q) => Number.isFinite(q?.x) && Number.isFinite(q?.y))) return { refused: 'Nowhere to do that.' };
    spans = tunnelSpans(net, area, may);
    if (!spans.length) return { refused: 'No tunnel of yours in the box.' };
  } else {
    // (your own first, where another runs in the same place)
    const hit = net.nearestSeg(p, 4, (s) => !!s.tunnel && may(s)) ?? net.nearestSeg(p, 4, (s) => !!s.tunnel);
    if (!hit) return { refused: 'No tunnel there.' };
    if (!may(hit.seg)) return { refused: hit.seg.owner ? 'Someone else built that tunnel. You can bulldoze only your own work (and, signed in, a guest\'s).' : 'That tunnel came with the map: sign in to bulldoze it. A guest bulldozes only their own work.' };
    spans = whole(tunnelRun(net, hit.seg, may));
  }
  const xs: number[] = [], ys: number[] = [];
  for (const s of spans) for (const t of [s.t0, s.t1]) { const q = bez(net.cubic(s.seg), t); xs.push(q.x); ys.push(q.y); }
  const M = 40, watch = new NetWatch(net, [Math.min(...xs) - M, Math.min(...ys) - M, Math.max(...xs) + M, Math.max(...ys) + M]), len = roadLength(net, spans);
  cutSpans(net, spans);
  const edit = watch.done();
  return { text: `${Math.round(len).toLocaleString()} m of tunnel removed. Undo brings it back.`, undo: () => undoNet(net, edit) };
}
