import type { V2 } from './geometry';
import { buildLaneGraph } from './lanes';
import type { NetSnapshot } from './network';
import { ROAD_TYPES } from './roadTypes';

export interface MovementReport {
  /** Road legs crossing the check circle, e.g. "Highway northbound". */
  legs: string[];
  possible: number;
  total: number;
  missing: string[];
}

const compass = (x: number, y: number) => {
  const a = (Math.atan2(y, x) * 180) / Math.PI; // 0 = east, 90 = north
  return a >= 45 && a < 135 ? 'northbound' : a >= -45 && a < 45 ? 'eastbound' : a >= -135 && a < -45 ? 'southbound' : 'westbound';
};

/**
 * Which ways through an interchange work? Every edge crossing a circle of
 * radius r around `center` is an inbound or outbound leg; a movement is
 * possible if the lane graph connects them without leaving the area.
 */
export function checkMovements(net: NetSnapshot, center: V2, r = 500): MovementReport {
  const g = buildLaneGraph(net);
  const type = new Map(net.segs.map((s) => [s.id, s.type]));
  const d = (x: number, y: number) => Math.hypot(x - center.x, y - center.y);
  const ends = g.edges.map((e) => {
    const p = g.pieces[e.lanes[0]], n = p.x.length - 1;
    return { sx: p.x[0], sy: p.y[0], ex: p.x[n], ey: p.y[n] };
  });
  const legName = (e: number) => {
    const q = ends[e];
    return `${ROAD_TYPES[type.get(g.edges[e].seg)!].name} ${compass(q.ex - q.sx, q.ey - q.sy)}`;
  };
  // Every place a lane crosses the circle is a leg: entering (inbound) or leaving (outbound).
  // An edge that passes straight through contributes one of each.
  const ins: { e: number; name: string; at: V2 }[] = [], outs: { e: number; name: string; at: V2 }[] = [];
  g.edges.forEach((_, e) => {
    const p = g.pieces[g.edges[e].lanes[0]];
    let inside = d(p.x[0], p.y[0]) < r;
    for (let k = 1; k < p.x.length; k++) {
      const now = d(p.x[k], p.y[k]) < r;
      if (now !== inside) (now ? ins : outs).push({ e, name: legName(e), at: { x: p.x[k], y: p.y[k] } });
      inside = now;
    }
  });
  // (and where one piece of road ends inside the circle and the next starts outside it, or the other way round:
  // a road can be split right on it)
  g.edges.forEach((ed, a) => {
    const end = d(ends[a].ex, ends[a].ey) < r;
    for (const b of ed.out) {
      if (d(ends[b].sx, ends[b].sy) < r === end) continue;
      (end ? outs : ins).push({ e: b, name: legName(b), at: { x: ends[b].sx, y: ends[b].sy } });
    }
  });
  // A road leg pairs an inbound and outbound edge that cross the circle close together (U-turns don't count).
  const sameLeg = (a: V2, b: V2) => Math.hypot(a.x - b.x, a.y - b.y) < 80;
  const local = (e: number) => { const q = ends[e]; return d(q.sx, q.sy) < r * 1.4 || d(q.ex, q.ey) < r * 1.4; };
  let possible = 0, total = 0;
  const missing: string[] = [];
  for (const i of ins) {
    const seen = new Set([i.e]), stack = [i.e];
    while (stack.length) {
      const e = stack.pop()!;
      const q = ends[e];
      if (e !== i.e && d(q.ex, q.ey) >= r) continue; // left the interchange: no sneaking back via a far-off U-turn
      for (const o of g.edges[e].out) if (!seen.has(o) && local(o)) { seen.add(o); stack.push(o); }
    }
    for (const o of outs) {
      if (sameLeg(i.at, o.at)) continue;
      total++;
      if (seen.has(o.e)) possible++;
      else missing.push(`${i.name} → ${o.name}`);
    }
  }
  const legs = [...new Set([...ins.map((x) => x.name), ...outs.map((x) => x.name)])];
  return { legs, possible, total, missing };
}
