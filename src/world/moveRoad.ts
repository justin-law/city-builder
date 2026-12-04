// The Move tool: grab a road and drag it somewhere else, with what joins it, its zoning and what stands along it.
import { bez, closest, cubicLength, curveIntersections, isStraight, reverse, straight, tangent, type Cubic, type V2 } from '../net/geometry';
import { followEnds, MIN_SEG, type RNode, type RSeg } from '../net/network';
import { ROAD_TYPES, type RoadTypeId } from '../net/roadTypes';
import { NetWatch, undoNet } from '../net/netWatch';
import { blocked, handPlacedInWay, reattach, type Building } from './buildings';
import { waterDepth } from './water';
import type { BusRoute, World } from './world';

/** The kinds of road the Move tool takes: ordinary roads on the ground (highways, ramps and rings have rules of their own). */
const MOVABLE = new Set<RoadTypeId>(['street', 'avenue', 'stroad']);
/** How far a road may be dragged at once (m). */
export const MOVE_MAX = 400;
/** How near a junction or dead end a press takes that point rather than the road (m, beyond the road's half width). */
export const NODE_GRAB = 4;

/** What is grabbed: the road between two junctions (a segment of it), or one node (a junction, a bend or a dead end). */
export type MoveGrab = { seg: number } | { node: number };

export interface MovePlan {
  grab: MoveGrab;
  /** How far it is dragged. */
  d: V2;
  /** The stretch being moved, in order end to end (flip: drawn the other way round), and where each piece goes. */
  pieces: { seg: RSeg; flip: boolean; c: Cubic }[];
  /** Nodes that stay and move (junctions at the stretch's ends, or the node grabbed), and where to. */
  moves: Map<number, V2>;
  /** The other roads meeting those nodes, and the shape each is bent to. */
  bent: { seg: RSeg; c: Cubic }[];
  /** Junctions it leaves behind for others. */
  left: number[];
  /** What stands along the stretch and the roads bent: each, and as it would be, gone with its road (where it still fits). */
  follow: [Building, Building][];
  /** Bus and tram lines with stops along them, and their stops as they would be. */
  lines: { route: BusRoute; stops: V2[] }[];
  /** What the road lands on, or a road bent to follow runs over: cleared. */
  victims: Building[];
}

const movable = (n: { level: number } | undefined) => !!n && n.level === 0;
/** May the Move tool take this road? Why not, or null. */
export function moveRefusal(s: RSeg, nodeAt: (id: number) => RNode | undefined): string | null {
  if (!MOVABLE.has(s.type)) return s.type === 'ring' ? 'Roundabouts stay where they are: bulldoze and build one again.' : 'Move works on streets, avenues and stroads. Highways and ramps stay where they are.';
  if (s.tunnel) return 'Tunnels stay where they are.';
  if (s.deck || s.link || s.merge) return 'Stacked roads stay where they are.';
  if (!movable(nodeAt(s.a)) || !movable(nodeAt(s.b))) return 'Only roads on the ground can be moved for now.';
  return null;
}

/** What a press at p takes hold of: a node (junction or end) within reach, or else the road under it. */
export function grabAt(w: World, p: V2, r = 6): MoveGrab | null {
  const net = w.net, hit = net.nearestSeg(p, r, (s) => !s.tunnel);
  if (!hit) return null;
  for (const id of [hit.seg.a, hit.seg.b]) {
    const n = net.nodes.get(id)!;
    if (Math.hypot(n.x - p.x, n.y - p.y) <= net.halfWidth(hit.seg) + NODE_GRAB) return { node: id };
  }
  return { seg: hit.seg.id };
}

/** Which way a stretch-end at `node` slides: along the straight road it meets in the middle of, or null (it goes with the stretch). */
export function slideDir(w: World, node: RNode, others: RSeg[]): V2 | null {
  if (others.length !== 2 || others[0].type !== others[1].type) return null;
  const net = w.net, dir = (s: RSeg) => { const c = net.cubic(s), t = tangent(c, s.a === node.id ? 0 : 1); return s.a === node.id ? t : { x: -t.x, y: -t.y }; };
  const u = dir(others[0]), v = dir(others[1]);
  return u.x * v.x + u.y * v.y < -0.97 ? u : null;
}

/** The node a stretch-end at `node` goes to: a junction in the middle of a straight road slides along it rather than kinking it. */
function slide(w: World, node: RNode, others: RSeg[], d: V2): V2 {
  const u = slideDir(w, node, others);
  if (u) { const k = d.x * u.x + d.y * u.y; return { x: node.x + u.x * k, y: node.y + u.y * k }; }
  return { x: node.x + d.x, y: node.y + d.y };
}

/** Work out moving what `grab` takes by d: the plan, or why it can't be done. Changes nothing. */
export function planMove(w: World, grab: MoveGrab, d: V2): MovePlan | string {
  const net = w.net;
  const len = Math.hypot(d.x, d.y);
  if (!(len >= 1)) return 'Drag it to where it should go.';
  if (len > MOVE_MAX) return `Too far: move it up to ${MOVE_MAX} m at a time.`;
  const at = (id: number) => net.nodes.get(id);
  const pieces: MovePlan['pieces'] = [], moves = new Map<number, V2>(), left: number[] = [];
  if ('seg' in grab) {
    const s = net.segs.get(grab.seg);
    if (!s) return 'That road has gone.';
    const run = net.stretch(s.id);
    for (const p of run) { const why = moveRefusal(p.seg, at); if (why) return why; }
    const first = run[0], last = run[run.length - 1];
    const start = first.flip ? first.seg.b : first.seg.a, end = last.flip ? last.seg.a : last.seg.b;
    if (start === end) return 'That road comes back round to where it starts: move its junctions instead.';
    const mine = new Set(run.map((p) => p.seg.id)), to = new Map<number, V2>();
    for (const id of [start, end]) {
      const n = net.nodes.get(id)!, others = net.segsAt(id).filter((o) => !mine.has(o.id));
      const q = others.length ? slide(w, n, others, d) : { x: n.x + d.x, y: n.y + d.y };
      // (slid onto a junction of the road it meets: it joins that one, and where it was is left as plain road)
      const onto = others.length && slideDir(w, n, others) ? net.nearestNode(q, 1, undefined, (o) => o.id !== id && net.mayJoin(s.type, o) && net.reachable(o)) : null;
      to.set(id, onto ? { x: onto.x, y: onto.y } : q);
      if (others.length && !onto) moves.set(id, q);
      if (onto) left.push(id);
    }
    for (const p of run) {
      const was = p.flip ? reverse(net.cubic(p.seg)) : net.cubic(p.seg);
      const c: Cubic = { p0: add(was.p0, d), p1: add(was.p1, d), p2: add(was.p2, d), p3: add(was.p3, d) };
      pieces.push({ seg: p.seg, flip: p.flip, c });
    }
    // (its ends go where the junctions they meet go: a straight piece stays straight)
    const fit = (k: number, a: V2 | null, b: V2 | null) => { const was = pieces[k].c; pieces[k].c = isStraight(was) ? straight(a ?? was.p0, b ?? was.p3) : followEnds(was, a, b); };
    if (pieces.length === 1) fit(0, to.get(start)!, to.get(end)!);
    else { fit(0, to.get(start)!, null); fit(pieces.length - 1, null, to.get(end)!); }
    if (pieces.reduce((t, p) => t + cubicLength(p.c), 0) < MIN_SEG) return 'Too short: a road has to be at least 8 m long.';
  } else {
    const n = net.nodes.get(grab.node);
    if (!n) return 'That junction has gone.';
    if (!movable(n)) return 'Only roads on the ground can be moved for now.';
    const q = { x: n.x + d.x, y: n.y + d.y }, at1 = net.segsAt(n.id);
    if (at1.length === 1) {
      // (a dead end: its road is laid again to there, so that it joins what it comes to)
      const s = at1[0], why = moveRefusal(s, at);
      if (why) return why;
      const c = followEnds(net.cubic(s), s.a === n.id ? q : null, s.b === n.id ? q : null);
      if (cubicLength(c) < MIN_SEG) return 'Too short: a road has to be at least 8 m long.';
      pieces.push({ seg: s, flip: false, c });
    } else moves.set(n.id, q);
  }
  // The roads meeting what moves, bent to follow.
  const moving = new Set(pieces.map((p) => p.seg.id)), bent: MovePlan['bent'] = [];
  for (const id of moves.keys()) for (const o of net.segsAt(id)) {
    if (moving.has(o.id) || bent.some((b) => b.seg === o)) continue;
    const why = moveRefusal(o, at);
    if (why) return `${why} (One meets this one where it would move.)`;
    const was = net.cubic(o), c = followEnds(was, moves.get(o.a) ?? null, moves.get(o.b) ?? null);
    const chord = (k: Cubic) => ({ x: k.p3.x - k.p0.x, y: k.p3.y - k.p0.y }), a = chord(was), b = chord(c);
    if (cubicLength(c) < MIN_SEG || a.x * b.x + a.y * b.y <= 0) return 'That would squash the road next to it: move it a shorter way.';
    bent.push({ seg: o, c });
  }
  if (!pieces.length && !bent.length) return 'Nothing joins there.';
  // A road bent to follow mustn't run across another (it would cross it with no junction).
  const ends = new Set([...moves.keys(), ...pieces.flatMap((p) => [p.seg.a, p.seg.b])]);
  for (const b of bent) {
    const c = b.c, xs = [c.p0.x, c.p1.x, c.p2.x, c.p3.x], ys = [c.p0.y, c.p1.y, c.p2.y, c.p3.y];
    for (const o of net.segsIn(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys))) {
      if (o === b.seg || moving.has(o.id) || o.tunnel || ends.has(o.a) || ends.has(o.b) || o.a === b.seg.a || o.a === b.seg.b || o.b === b.seg.a || o.b === b.seg.b) continue;
      if (net.levelAt(o, 0.5) > 0.6) continue; // (passes over it)
      if (curveIntersections(c, net.cubic(o)).some(([t]) => t > 0.02 && t < 0.98)) return 'That would bend a road joined to it across another road: move it a shorter way, or bulldoze one first.';
    }
  }
  for (const p of pieces) { const hill = w.hillError(p.c, 0); if (hill) return hill; }
  for (const b of bent) {
    const hill = w.hillError(b.c, 0);
    if (hill) return hill;
    if (b.seg.bridge) return 'A bridge joins it there, and bridges stay where they are.';
    if (along(b.c).some((q) => waterDepth(q.x, q.y) > -1)) return 'That would bend a road joined to it into the water.';
  }
  // What stands along each road goes with it, turned as the road turns there; along a road whose junction only slid along it, it stays put.
  const shapes = new Map<number, { was: Cubic; to: Cubic }>();
  for (const p of pieces) shapes.set(p.seg.id, { was: net.cubic(p.seg), to: p.flip ? reverse(p.c) : p.c });
  for (const b of bent) shapes.set(b.seg.id, { was: net.cubic(b.seg), to: b.c });
  const news = [...shapes.values()].map((s) => s.to), follow: MovePlan['follow'] = [];
  for (const b of w.buildings.values()) {
    const s = b.access && shapes.get(b.access.seg);
    if (!s) continue;
    const at = closest(s.was, b.access!);
    if (news.some((c) => closest(c, at.pt).d < 0.5)) { follow.push([b, carried(b, at.pt, at.pt, 0)]); continue; }
    const ta = tangent(s.was, at.t), tb = tangent(s.to, at.t);
    follow.push([b, carried(b, at.pt, bez(s.to, at.t), Math.atan2(ta.x * tb.y - ta.y * tb.x, ta.x * tb.x + ta.y * tb.y))]);
  }
  // (so do the bus and tram stops on it; stations of other lines stand where they are)
  const lines: MovePlan['lines'] = [];
  for (const route of w.routes) {
    if (route.metro) continue;
    let gone = false;
    const stops = route.stops.map((p) => {
      let best: { was: Cubic; to: Cubic } | null = null, at = { t: 0, pt: p, d: 2 };
      for (const s of shapes.values()) { const h = closest(s.was, p); if (h.d < at.d) { at = h; best = s; } }
      if (!best || news.some((c) => closest(c, p).d < 0.5)) return p;
      gone = true;
      return bez(best.to, at.t);
    });
    if (!gone) continue;
    if (route.span) return 'A line that runs on across the map stops there: move its stops first.';
    lines.push({ route, stops });
  }
  const going = new Set(follow.map(([b]) => b.id)), victims = new Map<number, Building>();
  for (const p of pieces) for (const v of w.roadVictims(p.c, p.seg.type)) if (!going.has(v.id)) victims.set(v.id, v);
  for (const b of bent) for (const v of w.roadVictims(b.c, b.seg.type)) if (!going.has(v.id)) victims.set(v.id, v);
  return { grab, d, pieces, moves, bent, left, follow, lines, victims: [...victims.values()] };
}

const add = (p: V2, d: V2): V2 => ({ x: p.x + d.x, y: p.y + d.y });

/** A building taken from `from` to `to` and turned by `r` round it (a new object: undo snapshots share buildings, so one is never changed in place). */
function carried(b: Building, from: V2, to: V2, r: number): Building {
  const cs = Math.cos(r), sn = Math.sin(r);
  const at = (p: V2): V2 => ({ x: to.x + (p.x - from.x) * cs - (p.y - from.y) * sn, y: to.y + (p.x - from.x) * sn + (p.y - from.y) * cs });
  const sp = <T extends { x: number; y: number; a: number }>(s: T): T => ({ ...s, ...at(s), a: s.a + r });
  const o = at({ x: b.ox, y: b.oy });
  return {
    ...b, ox: o.x, oy: o.y, ux: b.ux * cs - b.uy * sn, uy: b.ux * sn + b.uy * cs, vx: b.vx * cs - b.vy * sn, vy: b.vx * sn + b.vy * cs,
    spaces: b.spaces.map(sp), ...(b.queue ? { queue: b.queue.map(sp) } : {}),
    access: b.access ? { ...b.access, ...at(b.access), seg: -1 } : null, // (to be found again by place: see reattach)
  };
}

export interface MoveResult {
  /** The road's new pieces (its own, not the halves of roads it now cuts). */
  made: number[];
  /** Buildings that moved with it (the new objects), and the ones they replaced. */
  moved: [Building, Building][];
  /** Buildings cleared: in the way, or along it with no room where it went. */
  cleared: Building[];
  /** Take it all back, or why not (refused whole once anything has changed along it). */
  undo: () => string | null;
}

/** Move it, as planned (planMove, just now: nothing has changed since), or why it can't be after all (then nothing has). Doesn't commit: the caller does. */
export function applyMove(w: World, plan: MovePlan): MoveResult | string {
  const kept0 = handPlacedInWay(plan.victims);
  if (kept0) return kept0;
  const net = w.net, cleared: Building[] = [...plan.victims], nodesAt = [...plan.moves.keys()].map((id) => net.nodes.get(id)!).map((n) => ({ p0: n, p1: n, p2: n, p3: n }));
  const watch = new NetWatch(net, boxOf([...plan.pieces.flatMap((p) => [p.c, net.cubic(p.seg)]), ...plan.bent.flatMap((b) => [b.c, net.cubic(b.seg)]), ...nodesAt], 150));
  for (const b of plan.victims) w.buildings.delete(b.id);
  // The stretch comes up, the junctions it leaves move (bending what else meets them), and it goes down again where it was taken.
  const kept = plan.pieces.map((p) => ({ ...p, was: { ...p.seg } }));
  for (const p of plan.pieces) net.removeSeg(p.seg.id);
  // (a junction left with only the two pieces of one road, which it now carries on through, still moves: the pieces were bent with it)
  const moves = new Map([...plan.moves].filter(([id]) => net.nodes.has(id)));
  if (moves.size) net.moveNodes(moves);
  const before = new Set(net.segs.keys());
  net.halves = new Map();
  const made: number[] = [];
  try {
    for (const p of kept) {
      const ids = w.addRoad(p.c, p.seg.type, 0, 'auto', false, undefined, p.seg.lanes), halves = net.halves!;
      for (const id of ids) {
        const s = net.segs.get(id), root = halves.get(id);
        if (!s || before.has(id) || made.includes(id) || s.type !== p.seg.type || (root !== undefined && before.has(root))) continue;
        made.push(id);
      }
    }
  } finally { net.halves = null; }
  // (a piece made for one stretch and then tidied into the next one's is gone: docs/permissions-audit.md 14)
  for (let k = made.length - 1; k >= 0; k--) if (!net.segs.has(made[k])) made.splice(k, 1);
  // Each new piece is what it came from: zoning, one-way, owner (turned round where it was drawn the other way).
  for (const id of made) {
    const s = net.segs.get(id)!, m = net.pointAt(s, 0.5);
    let best = kept[0], bd = Infinity, bt = 0;
    for (const p of kept) { const h = closest(p.c, m); if (h.d < bd) { bd = h.d; best = p; bt = h.t; } }
    const tg = tangent(net.cubic(s), 0.5), tw = tangent(best.c, bt), turned = (tg.x * tw.x + tg.y * tw.y < 0) !== best.flip;
    const was = best.was;
    if (was.zones) s.zones = turned ? swap(was.zones) : { ...was.zones };
    if (was.zoneBy) s.zoneBy = turned ? swap(was.zoneBy) : { ...was.zoneBy };
    if (was.oneWay) s.oneWay = (turned ? -was.oneWay : was.oneWay) as 1 | -1;
    if (was.owner) s.owner = was.owner;
    if (was.made) s.made = was.made;
  }
  for (const id of plan.left) if (net.nodes.has(id)) net.join(id);
  net.version++;
  // What stood along it goes with it, where it still fits; the rest is cleared (but not a building placed by hand: then it all stays as it was).
  const moved: [Building, Building][] = [], placed: Building[] = [], mine = new Set(plan.follow.map(([b]) => b.id));
  const box = boxOf([...plan.pieces.map((p) => p.c), ...plan.bent.map((b) => b.c)], 300);
  const near = [...w.buildings.values()].filter((b) => b.ox > box[0] && b.ox < box[2] && b.oy > box[1] && b.oy < box[3] && !mine.has(b.id));
  for (const [b] of plan.follow) w.buildings.delete(b.id);
  let stuck: Building | null = null;
  for (const [b, nb] of plan.follow) {
    reattach(net, [nb]);
    if (!nb.access || blocked(net, nb, [...near, ...placed])) { cleared.push(b); if (b.handPlaced) stuck ??= b; continue; }
    w.buildings.set(nb.id, nb);
    placed.push(nb);
    moved.push([nb, b]);
  }
  const edit = watch.done(), had = new Set(w.buildings.keys());
  if (stuck) {
    undoNet(net, edit, true);
    for (const [, b] of moved) w.buildings.set(b.id, b);
    for (const b of cleared) w.buildings.set(b.id, b);
    return 'There is no room there for a building along it that was placed by hand. Move it somewhere else, or bulldoze that first.';
  }
  for (const b of cleared) w.economy.demolished(b);
  const lines = plan.lines.map((l) => { const was = l.route.stops; l.route.stops = l.stops; return { ...l, was }; });
  const undo = (): string | null => {
    if (moved.some(([nb]) => w.buildings.get(nb.id) !== nb)) return 'What went with it has changed since, so it stays where it is.';
    const ids = new Set([...edit.added.map((s) => s.id), ...edit.changed.map(([s]) => s.id)]);
    for (const b of w.buildings.values()) if (b.access && ids.has(b.access.seg) && !had.has(b.id)) return 'Buildings have gone up along it since. Move it back by hand instead.';
    const err = undoNet(net, edit);
    if (err) return err;
    for (const l of lines) if (l.route.stops === l.stops) l.route.stops = l.was;
    for (const [, b] of moved) w.buildings.set(b.id, b);
    for (const b of cleared) if (!w.buildings.has(b.id) && !blocked(net, b, w.buildings.values())) w.buildings.set(b.id, b);
    return null;
  };
  return { made, moved, cleared, undo };
}

const swap = <T>(z: { l?: T; r?: T }): { l?: T; r?: T } => ({ ...(z.r !== undefined ? { l: z.r } : {}), ...(z.l !== undefined ? { r: z.l } : {}) });

function boxOf(cs: Cubic[], m: number): [number, number, number, number] {
  const ps = cs.flatMap((c) => [c.p0, c.p1, c.p2, c.p3]);
  if (!ps.length) return [0, 0, 0, 0];
  return [Math.min(...ps.map((p) => p.x)) - m, Math.min(...ps.map((p) => p.y)) - m, Math.max(...ps.map((p) => p.x)) + m, Math.max(...ps.map((p) => p.y)) + m];
}

/** What a move says when it's done. */
export function moveText(plan: MovePlan, r: MoveResult): string {
  const what = plan.pieces.length && 'node' in plan.grab ? 'Road end moved.' : plan.pieces.length ? `${ROAD_TYPES[plan.pieces[0].seg.type].name} moved ${Math.round(Math.hypot(plan.d.x, plan.d.y))} m.` : 'Junction moved.';
  const went = r.moved.filter(([nb, b]) => Math.hypot(nb.ox - b.ox, nb.oy - b.oy) > 0.5).length;
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`;
  return [what, went ? `${n(went, 'building')} went with it.` : '', r.cleared.length ? `${n(r.cleared.length, 'building')} made way.` : ''].filter(Boolean).join(' ');
}

/** The points of a road's curve every few metres (the preview, and the shared world's metro look). */
export function along(c: Cubic, step = 10): V2[] {
  const n = Math.max(2, Math.ceil(cubicLength(c) / step));
  return Array.from({ length: n + 1 }, (_, k) => bez(c, k / n));
}
