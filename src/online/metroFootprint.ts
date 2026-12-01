import type { V2 } from '../net/geometry';
import { alongCurve } from '../world/metroLock';
import type { World } from '../world/world';
import type { Command } from './commands';

/**
 * Where a command would build, for the metro check (world/metroLock.ts): every place it names, every few metres along a road, and
 * the edge of a brush. What it builds that can't be told from the command (ramps, a roundabout's ring, a building's lot) is looked
 * at once it stands (shared.ts applyShared). A bulldozer is looked at in shared.ts too: you may still clear your own work.
 * `w`: the world, for a command naming something by its number; without it (a browser, before sending) those are left out.
 */
export function commandFootprint(cmd: Command, w?: World | null): V2[] {
  if (!cmd || typeof cmd !== 'object') return [];
  switch (cmd.t) {
    case 'road': return [cmd.c, ...(Array.isArray(cmd.then) ? cmd.then : [])].flatMap((c) => (c && c.p0 && c.p3 ? alongCurve(c) : []));
    case 'connect': return Array.isArray(cmd.picks) ? cmd.picks : [];
    case 'route': {
      // (a line's stops, and its stops in each of its runs here, not where it crosses a border)
      const runs = Array.isArray(cmd.runs) ? cmd.runs.flatMap((r) => (r && Array.isArray(r.stops) ? r.stops.filter((_, k) => !(Array.isArray(r.edges) && r.edges[k])) : [])) : [];
      const pts = [...(Array.isArray(cmd.stops) ? cmd.stops : []), ...runs];
      // (a line changed: only its new stops. Those it had stay where they were, metro or not)
      const d = cmd.drop, old = d && w ? w.routes.filter((r) => (typeof d.key === 'string' ? r.span?.key === d.key : !r.span && r.id === d.id)) : [];
      const had = [...(Array.isArray(cmd.was) ? cmd.was : []), ...old.flatMap((r) => [...r.stops, ...(r.span?.stops ?? [])])];
      return had.length ? pts.filter((p) => !p || !had.some((q) => q && Math.hypot(q.x - p.x, q.y - p.y) < 15)) : pts;
    }
    case 'sculpt': case 'plants': {
      const r = Math.min(500, Math.max(0, Number(cmd.r) || 0)), out: V2[] = [];
      for (const p of Array.isArray(cmd.pts) ? cmd.pts : []) {
        out.push(p);
        if (r > 0 && p) for (let k = 0; k < 8; k++) out.push({ x: p.x + r * Math.cos((k * Math.PI) / 4), y: p.y + r * Math.sin((k * Math.PI) / 4) });
      }
      return out;
    }
    case 'blueprint': return Array.isArray(cmd.items) ? cmd.items.flatMap((it) => commandFootprint(it, w)) : [];
    case 'bulldoze': case 'bus': return [];
    // (clearing zoning builds nothing: like a bulldozer, it is looked at in shared.ts, where clearing is always yours to do. Its tap point
    // used to be checked here first, and refused beside the metro owner's lots: docs/permissions-audit.md 10)
    case 'zone': return cmd.zone && cmd.p ? [cmd.p] : [];
    case 'move': return cmd.p && cmd.d ? [cmd.p, { x: cmd.p.x + cmd.d.x, y: cmd.p.y + cmd.d.y }] : [];
    case 'restyle': { const s = w?.net.segs.get(cmd.seg); return s && w ? w.bridgeCrossing(s.id).flatMap((p) => alongCurve(w.net.cubic(p), 20)) : []; }
    default: return 'p' in cmd && cmd.p ? [cmd.p] : [];
  }
}
