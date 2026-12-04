// Where a road being dragged by the Move tool settles: onto a road or junction it could join, or where the roads meet straight or square.
import { isStraight, tangent, type V2 } from '../net/geometry';
import { mayCut, type RNode, type RSeg } from '../net/network';
import { slideDir, type MoveGrab } from './moveRoad';
import type { World } from './world';

export interface MoveSnap {
  /** How far to move it. */
  d: V2;
  /** Why there (for the player), or '' where nothing was near. */
  note: string;
  /** The lines it was lined up with. */
  guides: [V2, V2][];
}

/** A line the drag may settle on: a point of it and its direction (as drags, not places), what for, and where to draw it. */
interface Line { p: V2; dir: V2; note: string; guide: [V2, V2] }

const sub = (a: V2, b: V2): V2 => ({ x: a.x - b.x, y: a.y - b.y });
const unit = (v: V2): V2 => { const l = Math.hypot(v.x, v.y) || 1; return { x: v.x / l, y: v.y / l }; };
const cross = (a: V2, b: V2) => a.x * b.y - a.y * b.x;
const dot = (a: V2, b: V2) => a.x * b.x + a.y * b.y;
const apart = (a: V2, b: V2) => Math.hypot(a.x - b.x, a.y - b.y);

/** A drag of `grab` by d, settled on what is within `tol` metres of it. */
export function snapMove(w: World, grab: MoveGrab, d: V2, tol: number): MoveSnap {
  const net = w.net, free: MoveSnap = { d, note: '', guides: [] };
  // What moves: the ends, and the road's own line where it is one straight piece.
  const ends: RNode[] = [], moving = new Set<number>();
  let own: V2 | null = null, type: RSeg['type'] | undefined;
  if ('node' in grab) {
    const n = net.nodes.get(grab.node);
    if (!n) return free;
    ends.push(n);
    type = net.segsAt(n.id)[0]?.type;
  } else {
    if (!net.segs.has(grab.seg)) return free;
    const run = net.stretch(grab.seg), first = run[0], last = run[run.length - 1];
    for (const r of run) moving.add(r.seg.id);
    ends.push(net.nodes.get(first.flip ? first.seg.b : first.seg.a)!, net.nodes.get(last.flip ? last.seg.a : last.seg.b)!);
    if (ends[0] === ends[1]) return free;
    type = first.seg.type;
    const u = unit(sub(ends[1], ends[0]));
    if (run.every((r) => isStraight(net.cubic(r.seg)) && Math.abs(cross(tangent(net.cubic(r.seg), 0.5), u)) < 0.02)) own = u;
  }
  const touched = new Set(moving);
  for (const n of ends) for (const s of net.segsAt(n.id)) touched.add(s.id);
  const joins: { d: V2; off: number; note: string }[] = [], lines: Line[] = [];
  for (const n of ends) {
    const arms = net.segsAt(n.id).filter((s) => !moving.has(s.id));
    const q = { x: n.x + d.x, y: n.y + d.y };
    const loose = 'seg' in grab ? !arms.length : arms.length === 1; // (a dead end)
    if (loose) {
      const m = net.nearestNode(q, tol * 1.3, undefined, (o) => !ends.includes(o) && !net.segsAt(o.id).every((s) => touched.has(s.id)) && net.mayJoin(type, o) && net.reachable(o));
      if (m) joins.push({ d: sub(m, n), off: apart(m, q), note: 'joins the junction there' });
      else {
        const hit = net.nearestSeg(q, tol, (s) => !touched.has(s.id) && !s.tunnel && mayCut(type, s));
        if (hit) {
          // (along it, the drag may still line up with something: below)
          const t = tangent(net.cubic(hit.seg), hit.t);
          joins.push({ d: sub(hit.pt, n), off: apart(hit.pt, q), note: 'joins the road there' });
          if (isStraight(net.cubic(hit.seg))) lines.push({ p: sub(hit.pt, n), dir: t, note: 'joins the road there', guide: [hit.pt, hit.pt] });
        }
      }
    }
    const u = 'seg' in grab ? slideDir(w, n, arms) : null;
    if (u) {
      // It slides along the road it meets: level with a junction of that road already there, say the side street opposite.
      const at = { x: n.x + u.x * dot(d, u), y: n.y + u.y * dot(d, u) };
      const m = net.nearestNode(at, tol * 1.3, undefined, (o) => o !== n && !ends.includes(o) && arms.some((s) => s.a === o.id || s.b === o.id || net.stretch(s.id).some((r) => r.seg.a === o.id || r.seg.b === o.id)));
      if (m) lines.push({ p: { x: u.x * dot(sub(m, n), u), y: u.y * dot(sub(m, n), u) }, dir: { x: -u.y, y: u.x }, note: 'joins the junction there', guide: [m, m] });
      continue;
    }
    const fars: V2[] = [];
    for (const s of arms) {
      if (!isStraight(net.cubic(s))) continue;
      const far = net.nodes.get(s.a === n.id ? s.b : s.a)!;
      if (ends.includes(far)) continue;
      fars.push(far);
      const add = (dir: V2, note: string) => { if (dot(sub(q, far), dir) ** 2 > 25) lines.push({ p: sub(far, n), dir, note, guide: [far, q] }); };
      for (const o of net.segsAt(far.id)) {
        if (o === s || moving.has(o.id)) continue;
        const t = tangent(net.cubic(o), o.a === far.id ? 0 : 1);
        add(t, 'straight on');
        add({ x: -t.y, y: t.x }, '90°');
      }
      if (own) add(own, 'in line');
      add({ x: 1, y: 0 }, 'east-west, on the grid');
      add({ x: 0, y: 1 }, 'north-south, on the grid');
    }
    for (let i = 0; i < fars.length; i++) for (let j = 0; j < i; j++) {
      if (dot(unit(sub(fars[i], n)), unit(sub(fars[j], n))) < -0.5) lines.push({ p: sub(fars[i], n), dir: unit(sub(fars[j], fars[i])), note: 'straight through', guide: [fars[i], fars[j]] });
    }
  }
  if (own) {
    // (pushed straight along itself or straight out sideways)
    const m = { x: (ends[0].x + ends[1].x) / 2, y: (ends[0].y + ends[1].y) / 2 }, to = { x: m.x + d.x, y: m.y + d.y };
    lines.push({ p: { x: 0, y: 0 }, dir: { x: -own.y, y: own.x }, note: 'straight out', guide: [m, to] }, { p: { x: 0, y: 0 }, dir: own, note: 'along itself', guide: [m, to] });
  }
  const foot = (l: Line): V2 => { const k = dot(sub(d, l.p), l.dir); return { x: l.p.x + l.dir.x * k, y: l.p.y + l.dir.y * k }; };
  const near = lines.map((l) => ({ l, at: foot(l) })).map((e) => ({ ...e, off: apart(e.at, d) })).filter((e) => e.off <= tol).sort((a, b) => a.off - b.off);
  joins.sort((a, b) => a.off - b.off);
  const join = joins[0];
  const pair = (one: { l: Line }, others: { l: Line }[]): MoveSnap | null => {
    for (const { l } of others) {
      const den = cross(one.l.dir, l.dir);
      if (Math.abs(den) < 0.3) continue;
      const k = cross(sub(l.p, one.l.p), l.dir) / den, at = { x: one.l.p.x + one.l.dir.x * k, y: one.l.p.y + one.l.dir.y * k };
      if (apart(at, d) <= tol * 1.5) return { d: at, note: one.l.note === l.note ? l.note : `${one.l.note}, ${l.note}`, guides: [one.l.guide, l.guide] };
    }
    return null;
  };
  if (join) {
    const on = join.note === 'joins the road there' ? near.find((e) => e.l.note === join.note) : undefined;
    return (on && pair(on, near)) ?? { d: join.d, note: join.note, guides: [] };
  }
  // (joining a junction along the way comes before lining up)
  const first = near.find((e) => e.l.note === 'joins the junction there') ?? near[0];
  if (!first) return free;
  return pair(first, near) ?? { d: first.at, note: first.l.note, guides: [first.l.guide] };
}
