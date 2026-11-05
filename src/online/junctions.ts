import { add, arcTable, bez, closest, cubicLength, curveIntersections, dist, dot, mul, smoothstep, straight, sub, subCurve, tangent, tAtLength, type Cubic, type V2 } from '../net/geometry';
import { MAX_LEVEL } from '../config';
import type { RNode, RoadNetwork, RSeg } from '../net/network';
import { ROAD_TYPES, roadWidth, type RoadTypeId } from '../net/roadTypes';
import { planConnection, type LoopMode } from '../world/autoInterchange';
import { blocked, lotCorners, roadOverLot, type Building } from '../world/buildings';
import type { Plan, PlannedRamp } from '../world/interchange';
import type { World } from '../world/world';
import type { Command, Result } from './commands';
import { applyShared, buildingOwner, mayClear, STAYS_DOWN, STROKE_MAX, STROKE_TOO_LONG } from './shared';

/**
 * Highway junctions in the shared world: ramps where a highway crosses a road or another highway, made by the
 * planners solo play has (the Interchange tool's diamond, the Connect tool's flyovers and loops), never new ramp
 * geometry. Two ways in:
 *
 *   drawing a highway   with Ramps on (the default), every street, avenue or stroad it crosses gets a diamond, and
 *                       every highway it crosses flyovers; one that stops on a road joins it by ramps if they fit.
 *                       All of it is one undo step with the highway (highwayWithRamps).
 *   a junction's pin    with the Highway tool in hand: one of JUNCTION_STYLES (Bridge only, Diamond, Roundabout,
 *                       loops in some or all corners...), the 'junction' command (applyJunction).
 *
 * Whatever is in the way of the ramps (buildings, and the roads they would cross at their own height) is knocked
 * down when they are built, and shown in red before. Only what the player may bulldoze, though (mayClear): ramps
 * that would knock down someone else's work, or the map's own, are left out (drawing) or refused (a pin).
 *
 * The client runs the same planning on a copy of the roads round the spot (scratchWorld) for its preview.
 */

const SURFACE = new Set<RoadTypeId>(['street', 'avenue', 'stroad']);

export type JunctionKind = 'road' | 'highway' | 'end' | 'tee';
export type JunctionStyle = 'bridge' | 'diamond' | 'roundabout' | 'flyovers' | 'oneloop' | 'parclo' | 'cloverleaf' | 'trumpet'
  /** (what Cloverleaf, and at a T Trumpet, used to be called: still taken from older clients) */
  | 'loops';
/** What draws the ramps for a highway that ends on a road (the Connect planner, with the end taken back off the road). */
type PlanStyle = JunctionStyle | 'end';
/** At the crossings of a highway being drawn: ramps, or the highway passing over with none. */
export type RampChoice = 'ramps' | 'bridge';

/** The choices a junction's sheet offers. */
export const JUNCTION_STYLES: Record<Exclude<JunctionKind, 'end'>, JunctionStyle[]> = {
  road: ['bridge', 'diamond', 'roundabout', 'parclo', 'cloverleaf'],
  highway: ['bridge', 'flyovers', 'oneloop', 'parclo', 'cloverleaf'],
  // (a T: Flyovers is a directional T; no Bridge only, as nothing passes over)
  tee: ['flyovers', 'trumpet'],
};
/** Names and blurbs, for a highway crossing a road and (`hw`, where it differs) another highway. */
const INFO: Record<JunctionStyle, { name: string; blurb: string; hw?: string }> = {
  bridge: { name: 'Bridge only', blurb: 'The highway passes over. No ramps: yours here are taken away.' },
  diamond: { name: 'Diamond', blurb: 'Four ramps, meeting the road at two junctions.' },
  roundabout: { name: 'Roundabout', blurb: 'A diamond whose ramps meet the road at two roundabouts.' },
  flyovers: { name: 'Flyovers', blurb: 'Every turn on ramps of its own; the left turns climb over.' },
  oneloop: { name: 'One loop', blurb: 'One left turn goes round a loop in a corner; the other three climb over.' },
  parclo: { name: 'Partial cloverleaf', blurb: 'A diamond with a loop on-ramp each side: no left turn across the road onto the highway.',
    hw: 'Two left turns go round loops in opposite corners, the other two climb over. No weaving.' },
  cloverleaf: { name: 'Cloverleaf', blurb: 'Four loops and four ramps, no junctions at all. Traffic weaves between the loops.',
    hw: 'Every left turn goes round a loop in a corner: low and cheap, but traffic weaves between the loops.' },
  trumpet: { name: 'Trumpet', blurb: 'One loop and one bridge: the left turns of a T share a level.' },
  loops: { name: 'Loops', blurb: 'The left turns go round loops in the corners.' },
};
/** A style's name and blurb at a junction of this kind. */
export function styleInfo(style: JunctionStyle, kind: JunctionKind = 'road'): { name: string; blurb: string } {
  const i = INFO[style] ?? INFO.loops;
  return { name: i.name, blurb: kind === 'highway' && i.hw ? i.hw : i.blurb };
}
/** What an older client's 'loops' is now. */
export const currentStyle = (style: JunctionStyle, kind: JunctionKind): JunctionStyle => (style === 'loops' ? (kind === 'tee' ? 'trumpet' : 'cloverleaf') : style);
/** How many left turns the Connect planner sends round loops, for each style that uses it. */
const LOOPS: Partial<Record<JunctionStyle | 'end', LoopMode>> = { flyovers: 'none', end: 'none', oneloop: 'one', parclo: 'two', cloverleaf: 'all', trumpet: 'all', loops: 'all' };

/**
 * A T between highways: how far back from the through highway the ending one stops, so the ramps have room
 * (the Connect tool's T, drawn by hand: stop 200 to 400 m short). TEE_PICK: where on it the planner is pointed.
 */
const TEE_BACK = 260, TEE_PICK = 380;
/** A highway end this far short of another highway, pointing at it, is a T (one not joined to it yet). */
const TEE_REACH = 450;

/** Where a highway crosses a road or another highway, ends on a road, or ends at another highway (a T). */
export interface Junction {
  kind: JunctionKind;
  at: V2;
  /** The road the highway meets. */
  other: RoadTypeId;
  /** The highway passes over or under it (the ramps need that; a level crossing can have none). */
  over: boolean;
  /** Points on each road near the junction, for the Connect planner. */
  picks: V2[];
  /** A highway that ends on the road (or at another highway): its end nodes there. */
  nodes?: number[];
  /** A T whose ending highway was drawn onto the through one (joined to it flat), not stopped short of it. */
  joined?: boolean;
  key: string;
}

const boxOf = (c: Cubic): [number, number, number, number] => [
  Math.min(c.p0.x, c.p1.x, c.p2.x, c.p3.x), Math.min(c.p0.y, c.p1.y, c.p2.y, c.p3.y),
  Math.max(c.p0.x, c.p1.x, c.p2.x, c.p3.x), Math.max(c.p0.y, c.p1.y, c.p2.y, c.p3.y),
];
const around = (cs: Cubic[], m: number): [number, number, number, number] => {
  const b = cs.map(boxOf);
  return [Math.min(...b.map((x) => x[0])) - m, Math.min(...b.map((x) => x[1])) - m, Math.max(...b.map((x) => x[2])) + m, Math.max(...b.map((x) => x[3])) + m];
};
const at = (p: V2, m: number): [number, number, number, number] => [p.x - m, p.y - m, p.x + m, p.y + m];

/** How a junction is named in the messages: "a street", "an avenue", "a highway". */
export function junctionName(j: Junction): string {
  if (j.kind === 'tee') return 'a T with a highway';
  const n = ROAD_TYPES[j.other].name.toLowerCase();
  return `${/^[aeiou]/.test(n) ? 'an' : 'a'} ${n}`;
}

/**
 * The junctions of these highway pieces (every highway, if none are given): crossings with streets, avenues and
 * stroads, with other highways, and the ends that stop on a road. The two carriageways' crossings are one junction.
 */
export function findJunctions(net: RoadNetwork, along?: Iterable<RSeg>): Junction[] {
  const hits: Omit<Junction, 'key'>[] = [];
  const seen = new Set<string>();
  for (const h of along ?? net.segs.values()) {
    if (h.type !== 'highway' || h.tunnel || net.segs.get(h.id) !== h) continue; // (a tunnel passes under everything)
    const c = net.cubic(h), b = boxOf(c);
    for (const s of net.segsIn(b[0] - 1, b[1] - 1, b[2] + 1, b[3] + 1)) {
      const road = SURFACE.has(s.type), hw = s.type === 'highway';
      if (s.id === h.id || (!road && !hw) || s.tunnel) continue;
      if (hw) { const k = h.id < s.id ? `${h.id}:${s.id}` : `${s.id}:${h.id}`; if (seen.has(k)) continue; seen.add(k); }
      if (hw && [s.a, s.b].some((n) => n === h.a || n === h.b)) continue; // (end to end: one highway carrying on, or merging)
      const cs = net.cubic(s);
      for (const [th, ts] of curveIntersections(c, cs)) {
        const dh = tangent(c, th), ds = tangent(cs, ts);
        if (hw && Math.abs(dot(dh, ds)) > 0.8) continue; // (side by side, not across)
        if (hw && (th < 0.02 || th > 0.98) && (ts < 0.02 || ts > 0.98)) continue; // (where two pieces' ends touch)
        const p = bez(c, th);
        hits.push({ kind: road ? 'road' : 'highway', at: p, other: s.type, over: Math.abs(net.levelAt(h, th) - net.levelAt(s, ts)) >= 0.5, picks: [add(p, mul(dh, 60)), add(bez(cs, ts), mul(ds, 60))] });
      }
    }
    for (const n of [h.a, h.b]) {
      const road = net.segsAt(n).find((o) => SURFACE.has(o.type));
      if (!road) { const t = teeAt(net, h, n); if (t) hits.push(t); continue; }
      const node = net.nodes.get(n)!, back = n === h.a ? tangent(c, 0) : mul(tangent(c, 1), -1);
      const rc = net.cubic(road), along = tangent(rc, road.a === n ? 0 : 1);
      hits.push({ kind: 'end', at: { x: node.x, y: node.y }, other: road.type, over: false, picks: [add(node, mul(back, 250)), add(node, mul(along, road.a === n ? 40 : -40))], nodes: [n] });
    }
  }
  const out: (Junction & { n: number })[] = [];
  for (const h of hits) {
    const j = out.find((o) => o.kind === h.kind && dist(o.at, h.at) < 90);
    if (!j) { out.push({ ...h, key: '', n: 1 }); continue; }
    j.at = { x: (j.at.x * j.n + h.at.x) / (j.n + 1), y: (j.at.y * j.n + h.at.y) / (j.n + 1) };
    j.n++;
    j.over &&= h.over;
    if (h.nodes) j.nodes = [...(j.nodes ?? []), ...h.nodes.filter((n) => !j.nodes?.includes(n))];
    if (h.joined) j.joined = true;
  }
  return out.map(({ n: _, ...j }) => ({ ...j, key: `${j.kind}@${Math.round(j.at.x)},${Math.round(j.at.y)}` }));
}

/**
 * Is highway carriageway h's end at node n a T onto another highway? Either it was drawn onto the other highway
 * and joined to its carriageway flat (n carries on straight along the other highway, and h comes in across it),
 * or it stops short of it, pointing at it, within TEE_REACH (a T, or one whose ramps are built).
 */
function teeAt(net: RoadNetwork, h: RSeg, n: number): Omit<Junction, 'key'> | null {
  const c = net.cubic(h), node = net.nodes.get(n)!;
  const out = n === h.b ? tangent(c, 1) : mul(tangent(c, 0), -1); // (out of h's end, towards the other highway)
  const dirAt = (s: RSeg) => tangent(net.cubic(s), s.a === n ? 0 : 1);
  const hws = net.segsAt(n).filter((o) => o.type === 'highway' && o.id !== h.id);
  let hit: { p: V2; d: V2 } | null = null, joined = false;
  if (hws.length >= 2) {
    // Joined flat: the others carry on along one line, and h meets that line across it.
    const d0 = dirAt(hws[0]);
    if (!hws.every((o) => Math.abs(dot(dirAt(o), d0)) > 0.9) || Math.abs(dot(out, d0)) > 0.8) return null;
    hit = { p: { x: node.x, y: node.y }, d: d0 };
    joined = true;
  } else if (hws.length === 0) {
    // Stopped short, pointing at it.
    const ray = straight(node, add(node, mul(out, TEE_REACH)));
    let best = Infinity;
    for (const s of net.segsIn(...around([ray], 2))) {
      if (s.type !== 'highway' || s.id === h.id) continue;
      const cs = net.cubic(s);
      for (const [tr, ts] of curveIntersections(ray, cs)) {
        const d = tangent(cs, ts);
        if (Math.abs(dot(out, d)) > 0.8 || tr * TEE_REACH >= best) continue;
        best = tr * TEE_REACH;
        hit = { p: bez(cs, ts), d };
      }
    }
  }
  if (!hit) return null;
  // (a stroke ended right beside the other highway, between its carriageways say, was meant to join it)
  if (!joined && dist(node, hit.p) < 40) joined = true;
  const back = Math.max(TEE_PICK, joined ? 0 : dist(node, hit.p) + 60);
  return { kind: 'tee', at: hit.p, other: 'highway', over: false, picks: [sub(hit.p, mul(out, back)), add(hit.p, mul(hit.d, 60))], nodes: [n], joined };
}

/**
 * Bring a T's ending highway back off the through one, from its end node n0, to TEE_BACK metres short of `at`
 * (ending flat on it, or too near it for ramps). An end already as far back as that stays as it is.
 */
function pullBack(net: RoadNetwork, n0: number, at: V2): void {
  let n = n0;
  // (the piece leaving n that is not the through highway: the one meeting it across)
  const stem = (node: number, from?: RSeg): RSeg | undefined => {
    const hws = net.segsAt(node).filter((o) => o.type === 'highway' && o !== from);
    if (hws.length <= 1) return hws[0];
    const c = (s: RSeg) => tangent(net.cubic(s), s.a === node ? 0 : 1);
    return hws.find((s) => hws.filter((o) => o !== s).every((o) => Math.abs(dot(c(o), c(s))) < 0.8));
  };
  let s = stem(n);
  for (let guard = 0; s && guard < 24; guard++) {
    const fn = net.nodes.get(n)!;
    if (dist(fn, at) >= TEE_BACK - 5) return;
    const far = s.a === n ? s.b : s.a, fp = net.nodes.get(far)!;
    if (dist(fp, at) > TEE_BACK + 5) {
      // (cut the piece where it is TEE_BACK out, and take the near part away)
      const c = net.cubic(s), towards = s.a === n; // (t from n's end)
      let lo = 0, hi = 1;
      for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (dist(bez(c, towards ? m : 1 - m), at) < TEE_BACK) lo = m; else hi = m; }
      const parts = net.splitAt(s.id, towards ? lo : 1 - lo);
      if (!parts) { net.removeSeg(s.id); return; }
      const near = parts.map((id) => net.segs.get(id)).find((o) => o && (o.a === n || o.b === n));
      if (near) net.removeSeg(near.id);
      return;
    }
    net.removeSeg(s.id);
    if (net.segsAt(far).filter((o) => o.type === 'highway').length !== 1) return;
    n = far;
    s = stem(far);
  }
}

/** The crossing (not an end) nearest p, within r. */
export function junctionNear(net: RoadNetwork, p: V2, r = 120): Junction | null {
  const hws = net.segsIn(...at(p, r + TEE_REACH + 50)).filter((s) => s.type === 'highway');
  let best: Junction | null = null;
  for (const j of findJunctions(net, hws)) if (j.kind !== 'end' && dist(j.at, p) < r && (!best || dist(j.at, p) < dist(best.at, p))) best = j;
  return best;
}

/** The ramps there now (each piece). */
export function rampsNear(net: RoadNetwork, j: Junction): RSeg[] {
  const r = j.kind === 'highway' ? 420 : j.kind === 'tee' ? 480 : 260;
  return net.segsIn(...at(j.at, r + 100)).filter((s) => s.type === 'ramp' && dist(net.pointAt(s, 0.5), j.at) < r);
}

/**
 * The level each piece of a highway with ramps is built at: the height it was drawn at (`level`), but one up, not
 * on the ground, where it crosses roads (a diamond needs the highway over the road), and a level above (or else
 * below) a highway it crosses at its own height (flyovers need one over the other). A piece near such a crossing
 * takes that height too, so the highway is there by the time it gets there (climbing a level takes a while).
 * A tunnel stays a tunnel.
 */
export function rampLevels(net: RoadNetwork, pieces: Cubic[], level: number): number[] {
  const highways: { p: V2; lv: number }[] = [];
  const ends = pieces.length ? [pieces[0].p0, pieces[pieces.length - 1].p3] : [];
  const roads = pieces.map((c) => {
    const b = boxOf(c);
    let road = false;
    for (const s of net.segsIn(b[0], b[1], b[2], b[3])) {
      const hw = s.type === 'highway';
      if ((!hw && !SURFACE.has(s.type)) || s.tunnel) continue;
      for (const [ta, tb] of curveIntersections(c, net.cubic(s))) {
        if (!hw) { if (net.levelAt(s, tb) < 0.5) road = true; continue; }
        const p = bez(c, ta);
        // (not where the stroke ends on it: a T, whose ending highway comes back off it, so stays as drawn)
        if (Math.abs(dot(tangent(c, ta), tangent(net.cubic(s), tb))) < 0.8 && !ends.some((e) => dist(e, p) < 60)) highways.push({ p, lv: Math.round(net.levelAt(s, tb)) });
      }
    }
    return road;
  });
  return pieces.map((c, k) => {
    if (level < 0) return level;
    let lv = level === 0 && roads[k] ? 1 : level;
    const clash = highways.filter((h) => closest(c, h.p).d < 250).map((h) => h.lv);
    if (clash.includes(lv)) lv = [lv + 1, lv - 1, lv + 2].find((x) => x >= 0 && x <= MAX_LEVEL && !clash.includes(x) && !(x === 0 && roads[k])) ?? lv;
    return lv;
  });
}

/**
 * A stroke's pieces with no joint on a road. Where two pieces meet over a road, the highway would join that road
 * there (a joint snaps onto whatever is under it) instead of passing over it with ramps. A straight run of pieces is
 * cut again, as one line, where every joint is clear of the roads; a curve is left as it is.
 */
export function clearJoints(net: RoadNetwork, pieces: Cubic[]): Cubic[] {
  const line = (c: Cubic) => dist(c.p1, add(c.p0, mul(sub(c.p3, c.p0), 1 / 3))) < 0.5 && dist(c.p2, add(c.p0, mul(sub(c.p3, c.p0), 2 / 3))) < 0.5;
  const dir = (c: Cubic) => mul(sub(c.p3, c.p0), 1 / Math.max(1e-9, dist(c.p0, c.p3)));
  const onRoad = (p: V2) => !!net.nearestSeg(p, 45, (s) => SURFACE.has(s.type) || s.type === 'highway');
  const out: Cubic[] = [];
  for (let i = 0; i < pieces.length;) {
    let k = i + 1;
    while (k < pieces.length && line(pieces[i]) && line(pieces[k]) && dist(pieces[k - 1].p3, pieces[k].p0) < 0.5 && dot(dir(pieces[i]), dir(pieces[k])) > 0.9995) k++;
    const run = pieces.slice(i, k);
    i = k;
    if (run.length < 2 || !run.slice(1).some((c) => onRoad(c.p0))) { out.push(...run); continue; }
    const A = run[0].p0, B = run[run.length - 1].p3, L = dist(A, B), u = dir(straight(A, B)), n = Math.max(run.length, Math.ceil(L / 290));
    const at = (d: number) => add(A, mul(u, d));
    let best: number[] | null = null;
    for (const s of [0, 30, -30, 60, -60, 90, -90]) {
      const cuts = Array.from({ length: n - 1 }, (_, j) => ((j + 1) * L) / n + s);
      if (cuts.every((d) => !onRoad(at(d)))) { best = cuts; break; }
    }
    if (!best) { out.push(...run); continue; }
    const ds = [0, ...best, L];
    for (let j = 0; j < ds.length - 1; j++) out.push(straight(at(ds[j]), at(ds[j + 1])));
  }
  return out;
}

// ------------------------------------------------------------------ what is in the way

/** A stretch of road a ramp crosses at its own height: it is cut out. */
export interface RoadCut { type: RoadTypeId; pt: V2; reach: number; c: Cubic; level: number; owner?: string }

/** Roads a ramp would cross at its own height, away from where it joins its roads. */
export function rampCuts(net: RoadNetwork, ramps: PlannedRamp[]): RoadCut[] {
  const out: RoadCut[] = [];
  for (const r of ramps) {
    const half = roadWidth(ROAD_TYPES[r.type], r.lanes) / 2;
    for (const pc of r.pieces) {
      const b = boxOf(pc.c);
      for (const s of net.segsIn(b[0] - 30, b[1] - 30, b[2] + 30, b[3] + 30)) {
        if (!SURFACE.has(s.type)) continue;
        const cs = net.cubic(s);
        for (const [tr, ts] of curveIntersections(pc.c, cs)) {
          const lv = pc.l0 + (pc.l1 - pc.l0) * smoothstep(tr);
          if (Math.abs(lv - net.levelAt(s, ts)) >= 0.5) continue;
          const p = bez(pc.c, tr);
          if ((!pc.free0 && dist(p, pc.c.p0) < 25) || (!pc.free1 && dist(p, pc.c.p3) < 25)) continue; // (where it joins its road)
          if (out.some((o) => dist(o.pt, p) < 10)) continue;
          const reach = 2 * half + net.halfWidth(s) + 6, table = arcTable(cs), L = table[table.length - 1], d = L * ts;
          const d0 = d - reach < 15 ? 0 : d - reach, d1 = L - (d + reach) < 15 ? L : d + reach;
          out.push({ type: s.type, pt: bez(cs, ts), reach, c: subCurve(cs, d0 > 0 ? tAtLength(table, d0) : 0, d1 < L ? tAtLength(table, d1) : 1), level: net.levelAt(s, ts), owner: s.owner });
        }
      }
    }
  }
  return out;
}

/** Cut a road out where a ramp crosses it (as the bulldozer would, a short stretch). */
function cutRoad(net: RoadNetwork, cut: RoadCut): void {
  const hit = net.nearestSeg(cut.pt, 1, (s) => s.type === cut.type);
  if (!hit) return;
  const c = net.cubic(hit.seg), table = arcTable(c), L = table[table.length - 1], d = L * hit.t;
  const d0 = d - cut.reach < 15 ? 0 : d - cut.reach, d1 = L - (d + cut.reach) < 15 ? L : d + cut.reach;
  let id = hit.seg.id;
  if (d1 < L) id = net.splitAt(id, tAtLength(table, d1))?.[0] ?? id;
  if (d0 > 0) id = net.splitAt(id, tAtLength(table, d0) / (d1 < L ? tAtLength(table, d1) : 1))?.[1] ?? id;
  net.removeSeg(id);
}

/** Buildings a roundabout at p would run over (as World.roundaboutVictims, for a junction not built yet). */
function ringVictims(real: World, p: V2, R: number): Building[] {
  const ring = Array.from({ length: 49 }, (_, k) => ({ x: p.x + Math.cos((k / 48) * Math.PI * 2) * R, y: p.y + Math.sin((k / 48) * Math.PI * 2) * R }));
  const hw = roadWidth(ROAD_TYPES.ring, 1) / 2, out: Building[] = [];
  for (const b of real.buildings.values()) {
    if (Math.hypot(b.ox - p.x, b.oy - p.y) > R + 150) continue;
    const corners = lotCorners(b);
    if (corners.some((c) => dist(c, p) < R) || roadOverLot(corners, ring, hw)) out.push(b);
  }
  return out;
}

// ------------------------------------------------------------------ planning

/** One junction worked out: the ramps, what makes way for them, and how much of that isn't the player's. */
export interface JunctionPlan {
  j: Junction;
  style: PlanStyle;
  plan: Plan | null;
  /** Roundabouts to make on the road where the ramps meet it. */
  rings: V2[];
  /** Ramps of the player's that were there, taken away (drawn in red: they go too). */
  removed: Cubic[];
  victims: Building[];
  cuts: RoadCut[];
  /** What is in the way that the player may not knock down (someone else's, or the map's own). */
  theirs: { buildings: Building[]; cuts: RoadCut[] };
  note?: string;
}

/** How far round a ramp turns, in degrees. */
function turning(r: PlannedRamp): number {
  let total = 0, prev: V2 | null = null;
  for (const pc of r.pieces) for (let i = 0; i <= 16; i++) {
    const d = tangent(pc.c, i / 16);
    if (prev) total += Math.atan2(prev.x * d.y - prev.y * d.x, dot(prev, d));
    prev = d;
  }
  return Math.abs((total * 180) / Math.PI);
}
/** How many of these ramps are loops (turning well past a right angle: a loop on-ramp off a road turns about 210°). */
export const loopsOf = (rs: PlannedRamp[]): number => rs.filter((r) => turning(r) > 180).length;

/** Would any of these cuts be in the road the highway crosses here (within a few pieces of it either side)? */
function cutsOwnRoad(net: RoadNetwork, j: Junction, cuts: RoadCut[]): boolean {
  const start = net.nearestSeg(j.picks[1], 30, (s) => s.type === j.other);
  if (!start || !cuts.length) return false;
  const road = new Set<RSeg>([start.seg]);
  let edge = [start.seg];
  for (let k = 0; k < 6 && edge.length; k++) {
    const next: RSeg[] = [];
    for (const s of edge) for (const n of [s.a, s.b]) for (const o of net.segsAt(n)) if (o.type === j.other && !road.has(o)) { road.add(o); next.push(o); }
    edge = next;
  }
  return cuts.some((c) => [...road].some((s) => closest(net.cubic(s), c.pt).d < 2));
}

/** Ramp pieces of a plan (to draw). */
export const planRamps = (jp: JunctionPlan): PlannedRamp[] => jp.plan?.ramps ?? [];

/**
 * Work out a junction in world `w` (the real one, on the server; a scratch copy, for a preview), with the
 * buildings and the rules of world `real`. Takes away the player's own ramps there first (in `w`), and refuses if
 * someone else's are there. Returns the plan, or why not.
 */
export function junctionOn(w: World, real: World, j: Junction, style: PlanStyle, who: string, lanes: 1 | 2 = 1): JunctionPlan | string {
  const net = w.net, near = j.kind === 'end' ? [] : rampsNear(net, j);
  const own = near.filter((s) => mayClear(real, s.owner, who)), others = near.length - own.length;
  const removed = own.map((s) => net.cubic(s));
  const base: JunctionPlan = { j, style, plan: null, rings: [], removed, victims: [], cuts: [], theirs: { buildings: [], cuts: [] } };
  if (style === 'bridge') {
    if (!own.length) return others ? 'Those ramps are someone else\'s, so they stay.' : 'There are no ramps here to take away.';
    for (const s of own) net.removeSeg(s.id);
    return base;
  }
  if (others) return 'Someone else built ramps here, so they stay as they are.';
  for (const s of own) net.removeSeg(s.id);
  let plan: Plan, note: string | undefined;
  if (style === 'diamond' || style === 'roundabout') {
    const fit = w.fitInterchange('diamond', j.at, false, 1, lanes);
    if (!('plan' in fit)) return fit.error;
    plan = fit.plan;
  } else if (j.kind === 'road' && (style === 'parclo' || style === 'cloverleaf')) {
    // Loops on a road. A partial cloverleaf from the Connect planner if both its loop on-ramps fit (it lays them
    // against the road as it bends); otherwise, and for a cloverleaf, the Interchange tool's template, which is
    // square to the highway: at a sharp angle its ramps would cross the road itself, and then it does not fit.
    const c = style === 'parclo' ? planConnection(net, j.picks, 'two', 1, lanes) : null;
    if (c && typeof c !== 'string' && loopsOf(c.plan.ramps) >= 2) plan = c.plan;
    else {
      const fit = w.fitInterchange(style, j.at, false, 1, lanes);
      if (!('plan' in fit)) return fit.error;
      if (cutsOwnRoad(net, j, rampCuts(net, fit.plan.ramps))) return `The loops don't fit where the road crosses at this angle: their ramps would cut across ${junctionName(j)}. Try Diamond.`;
      plan = fit.plan;
    }
  } else {
    if (style === 'end') {
      // (the highway's end comes back off the road, far enough for ramps to come down beside it)
      for (const n0 of j.nodes ?? []) {
        let n = n0;
        for (let guard = 0; guard < 24; guard++) {
          const s = net.segsAt(n).find((o) => o.type === 'highway');
          if (!s) break;
          const far = s.a === n ? s.b : s.a;
          net.removeSeg(s.id);
          const fn = net.nodes.get(far);
          if (!fn || dist(fn, j.at) >= 150 || net.segsAt(far).length !== 1) break;
          n = far;
        }
      }
    }
    if (j.kind === 'tee') for (const n of j.nodes ?? []) if (net.nodes.has(n)) pullBack(net, n, j.at);
    const c = planConnection(net, j.picks, LOOPS[style] ?? 'none', 1, lanes);
    if (typeof c === 'string') return c;
    if (!c.plan.ramps.length || ((style === 'end' || j.kind === 'tee') && c.failed.length)) return c.skipped[0] ?? (c.failed.length ? `No room for ${c.failed[0].name}` : 'No ramps fit here');
    // (asked for loops in some corners: those many have to fit, or it is just Flyovers)
    const need = style === 'oneloop' ? 1 : style === 'parclo' ? 2 : 0;
    if (loopsOf(c.plan.ramps) < need) return `No room for ${need === 1 ? 'a loop' : 'two loops'} in the corners here. Try Flyovers.`;
    plan = c.plan;
    note = c.note ?? (c.skipped.length ? `left out: ${c.skipped.join('; ')}` : undefined);
  }
  const rings: V2[] = [];
  if (style === 'roundabout') {
    for (const r of plan.ramps) for (const [pc, end] of [[r.pieces[0], 0], [r.pieces[r.pieces.length - 1], 1]] as const) {
      const free = end ? pc.free1 : pc.free0, p = end ? pc.c.p3 : pc.c.p0;
      if (!free && net.nearestSeg(p, 3, (s) => SURFACE.has(s.type)) && !rings.some((q) => dist(q, p) < 25)) rings.push(p);
    }
  }
  const victims = [...new Set([...real.interchangeVictims(plan), ...rings.flatMap((p) => ringVictims(real, p, roadWidth(ROAD_TYPES[j.other], ROAD_TYPES[j.other].lanes) / 2 + 16))])];
  const cuts = rampCuts(net, plan.ramps);
  return {
    ...base, plan, rings, victims, cuts, note,
    theirs: { buildings: victims.filter((b) => !mayClear(real, buildingOwner(real, b), who)), cuts: cuts.filter((c) => !mayClear(real, c.owner, who)) },
  };
}

/** Build a junction worked out by junctionOn, in the same world. `real`: knock the buildings in the way down too (not in a preview). */
export function buildJunction(w: World, jp: JunctionPlan, who: string, now: number, real: boolean): void {
  if (real) for (const b of jp.victims) w.removeBuilding(b.id);
  for (const cut of jp.cuts) cutRoad(w.net, cut);
  if (!jp.plan) return;
  const before = new Set(w.net.segs.keys());
  w.buildInterchange(jp.plan, false);
  for (const p of jp.rings) {
    const n = w.net.nearestNode(p, 8);
    if (n && w.net.segsAt(n.id).length >= 3) w.makeRoundabout(n.id, 1, true);
  }
  for (const s of w.net.segs.values()) if (!before.has(s.id) && (s.type === 'ramp' || s.type === 'ring')) { s.owner = who; s.made = now; }
}

/** How many ramps a plan has. */
const rampCount = (jp: JunctionPlan) => jp.plan?.ramps.length ?? 0;
/** What is in the way, in words ("3 buildings and a road"). */
export function inWay(n: number, roads: number): string {
  const b = n ? `${n} building${n > 1 ? 's' : ''}` : '', r = roads ? `${roads > 1 ? `${roads} roads` : 'a road'}` : '';
  return [b, r].filter(Boolean).join(' and ');
}

/** What came of the junctions along a new highway: those built, those left out, and everything to draw. */
export interface AlongResult {
  built: { j: Junction; ramps: number; note?: string }[];
  left: { j: Junction; why: string }[];
  /** Every plan worked out, built or not (to draw: ramps in amber, what goes in red). */
  plans: JunctionPlan[];
}

/**
 * Ramps at every junction of these new highway pieces, built into `w` one after another (each sees the ones
 * before). On the server `w` is `real`; for a preview it is a scratch copy, and nothing real is touched.
 */
export function rampsAlong(w: World, real: World, mine: RSeg[], who: string, now: number): AlongResult {
  const out: AlongResult = { built: [], left: [], plans: [] };
  for (const j of findJunctions(w.net, mine)) {
    if (j.kind === 'road' && !j.over) { out.left.push({ j, why: 'the highway and the road are at the same height there' }); continue; }
    const watch = new NetWatch(w.net, at(j.at, 1200));
    // (a T is built only where the highway was drawn onto the other one; one stopped short gets its pin)
    if (j.kind === 'tee' && !j.joined) continue;
    const jp = junctionOn(w, real, j, j.kind === 'road' ? 'diamond' : j.kind === 'highway' || j.kind === 'tee' ? 'flyovers' : 'end', who);
    if (typeof jp === 'string') {
      undoNet(w.net, watch.done(), true);
      // (a highway ending on a road it can't come down beside: joined end to end, as it was)
      // (and Connect finding no second road: not a crossing after all)
      if (j.kind !== 'end' && !/^Pick /.test(jp)) out.left.push({ j, why: jp });
      continue;
    }
    out.plans.push(jp);
    const theirs = jp.theirs.buildings.length + jp.theirs.cuts.length;
    if (theirs) {
      undoNet(w.net, watch.done(), true);
      out.left.push({ j, why: `the ramps would knock down ${inWay(jp.theirs.buildings.length, jp.theirs.cuts.length)} that a signed-in player made, or that came with the map` });
      continue;
    }
    buildJunction(w, jp, who, now, w === real);
    out.built.push({ j, ramps: rampCount(jp), note: jp.note });
  }
  return out;
}

/** The sentence about the junctions: "Ramps at a street (4) and a highway (8). Left out at an avenue: why." */
export function alongText(r: AlongResult): string {
  const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0]);
  const built = r.built.length ? ` Ramps at ${list(r.built.map((b) => `${b.j.kind === 'end' ? `the end, onto ${junctionName(b.j)}` : junctionName(b.j)} (${b.ramps})`))}.` : '';
  const gone = r.built.length ? (() => { const p = r.plans.filter((jp) => r.built.some((b) => b.j === jp.j)); const n = inWay(p.reduce((m, jp) => m + jp.victims.length, 0), p.reduce((m, jp) => m + jp.cuts.length, 0)); return n ? ` ${n} made way.` : ''; })() : '';
  const left = r.left.map((l) => ` Left out at ${junctionName(l.j)}: ${l.why.replace(/\.$/, '')}.`).join('');
  return built + gone + left;
}

// ------------------------------------------------------------------ the commands

const no = (text: string): Result => ({ ok: false, text });
const finite = (p: V2 | undefined): p is V2 => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);

/**
 * A highway drawn with its at-crossings choice (the road command's `ramps`): built as ever, its pieces each at
 * rampLevels, then (with 'ramps') ramps at its junctions, all one undo step.
 */
export function highwayWithRamps(w: World, cmd: Extract<Command, { t: 'road' }>, who: string, now: number): Result {
  if (cmd.ramps !== 'ramps' && cmd.ramps !== 'bridge') return no('Ramps, or bridge only?');
  if (cmd.then !== undefined && (!Array.isArray(cmd.then) || cmd.then.length >= STROKE_MAX)) return no(STROKE_TOO_LONG);
  const drawn = [cmd.c, ...(cmd.then ?? [])];
  if (!drawn.every((c) => [c?.p0, c?.p1, c?.p2, c?.p3].every(finite))) return no('That road could not be built there.');
  const pieces = clearJoints(w.net, drawn);
  const net = w.net, watch = new NetWatch(net, around(pieces, 1200)), b0 = new Map(w.buildings);
  const back = () => {
    undoNet(net, watch.done(), true);
    for (const b of b0.values()) if (!w.buildings.has(b.id)) w.buildings.set(b.id, b);
  };
  let len = 0, note = '';
  const levels = rampLevels(net, pieces, cmd.level | 0);
  for (const [k, c] of pieces.entries()) {
    w.strokeJoint = { start: k > 0, end: k < pieces.length - 1 };
    const r = applyShared(w, { ...cmd, c, then: undefined, ramps: undefined, level: cmd.ramps === 'ramps' ? levels[k] : cmd.level }, who, now);
    w.strokeJoint = { start: false, end: false };
    if (!r.ok) { back(); return r; }
    if (r.text.includes(STAYS_DOWN)) note = ` ${STAYS_DOWN}`;
    len += cubicLength(c);
  }
  const mine = watch.done().added.filter((s) => s.type === 'highway' && s.owner === who);
  const along = cmd.ramps === 'ramps' ? rampsAlong(w, w, mine, who, now) : null;
  const edit = watch.done(), gone = [...b0.values()].filter((b) => !w.buildings.has(b.id)), top = Math.max(0, ...w.buildings.keys());
  return {
    ok: true,
    text: `Highway${(cmd.level | 0) < 0 ? ' tunnel' : ''} built: ${Math.round(len)} m.${along ? alongText(along) : ''}${note}`,
    undo: () => {
      const ids = new Set(edit.added.map((s) => s.id));
      for (const b of w.buildings.values()) if (b.id > top && b.access && ids.has(b.access.seg)) return 'Buildings have gone up along it since. Bulldoze it instead.';
      const err = undoNet(net, edit);
      if (err) return err;
      for (const b of gone) if (!blocked(net, b, w.buildings.values())) w.buildings.set(b.id, b);
      return null;
    },
  };
}

/** A junction's pin: one of its JUNCTION_STYLES (Bridge only, Diamond, ... Cloverleaf) at the crossing nearest p. One undo step. */
export function applyJunction(w: World, cmd: Extract<Command, { t: 'junction' }>, who: string, now: number): Result {
  if (!finite(cmd.p)) return no('Nowhere to do that.');
  const j = junctionNear(w.net, cmd.p);
  if (!j) return no('Tap where a highway crosses a road or another highway, or ends at a highway.');
  const style = currentStyle(cmd.style, j.kind);
  if (!JUNCTION_STYLES[j.kind as Exclude<JunctionKind, 'end'>].includes(style)) return no(`${INFO[style] ? styleInfo(style, j.kind).name : 'That'} isn't one of the choices here.`);
  const net = w.net, watch = new NetWatch(net, at(j.at, 1200)), b0 = new Map(w.buildings);
  const jp = junctionOn(w, w, j, style, who, cmd.lanes === 2 ? 2 : 1);
  if (typeof jp === 'string') { undoNet(net, watch.done(), true); return no(jp); }
  const theirs = inWay(jp.theirs.buildings.length, jp.theirs.cuts.length);
  if (theirs) { undoNet(net, watch.done(), true); return no(`Those ramps would knock down ${theirs} that a signed-in player made, or that came with the map (in red). You can bulldoze your own work and, signed in, a guest's.`); }
  buildJunction(w, jp, who, now, true);
  const edit = watch.done(), gone = [...b0.values()].filter((b) => !w.buildings.has(b.id)), top = Math.max(0, ...w.buildings.keys());
  const n = rampCount(jp), made = inWay(jp.victims.length, jp.cuts.length);
  return {
    ok: true,
    text: style === 'bridge' ? `Ramps taken away: the highway passes over ${junctionName(j)}.`
      : `${styleInfo(style, j.kind).name} built: ${n} ramp${n === 1 ? '' : 's'}.${made ? ` ${made} made way.` : ''}${jp.note ? ` (${jp.note})` : ''}`,
    undo: () => {
      const ids = new Set(edit.added.map((s) => s.id));
      for (const b of w.buildings.values()) if (b.id > top && b.access && ids.has(b.access.seg)) return 'Buildings have gone up along it since.';
      const err = undoNet(net, edit);
      if (err) return err;
      for (const b of gone) if (!blocked(net, b, w.buildings.values())) w.buildings.set(b.id, b);
      return null;
    },
  };
}

/**
 * The Connect tool: the ramps worked out for the roads picked, as in single player (world/autoInterchange.ts). They
 * join other people's roads, as a road drawn to meet one may, but go through nobody else's buildings. One undo step.
 */
export function applyConnect(w: World, cmd: Extract<Command, { t: 'connect' }>, who: string, now: number): Result {
  if (!Array.isArray(cmd.picks) || cmd.picks.length < 2 || cmd.picks.length > 8 || !cmd.picks.every(finite)) return no('Pick a highway, then the roads to connect to it.');
  const net = w.net, scale = Math.max(0.7, Math.min(1.6, Number(cmd.scale) || 1));
  const c = planConnection(net, cmd.picks, !!cmd.loops, scale, cmd.lanes === 2 ? 2 : 1);
  if (typeof c === 'string') return no(c);
  if (!c.plan.ramps.length) return no(c.skipped[0] ?? 'No ramps fit here.');
  const victims = w.interchangePrice(c.plan).victims;
  if (victims.some((b) => !mayClear(w, buildingOwner(w, b), who))) return no('Those ramps would go through a building that a signed-in player made, or that came with the map. Pick other roads, or a different spot along them.');
  const xs = cmd.picks.map((p) => p.x), ys = cmd.picks.map((p) => p.y);
  const box: [number, number, number, number] = [Math.min(...xs) - 1200, Math.min(...ys) - 1200, Math.max(...xs) + 1200, Math.max(...ys) + 1200];
  const was = new Map(net.segsIn(...box).map((s) => [s, net.cubic(s)]));
  const watch = new NetWatch(net, box), b0 = new Map(w.buildings);
  w.buildInterchange(c.plan, false);
  const edit = watch.done(), gone = [...b0.values()].filter((b) => !w.buildings.has(b.id)), top = Math.max(0, ...w.buildings.keys());
  // Its own pieces (the ramps, and a road carried across the highway), not the halves of the roads it split where it joined them.
  for (const s of edit.added) {
    const m = net.pointAt(s, 0.5);
    if (s.type !== 'ramp' && edit.gone.some((old) => was.has(old) && closest(was.get(old)!, m).d < 2)) continue;
    s.owner = who; s.made = now;
  }
  const n = c.plan.ramps.length, left = c.skipped.length ? ` Left out: ${c.skipped.join('; ')}.` : '';
  return {
    ok: true,
    text: `${n} ramp${n === 1 ? '' : 's'} built${c.note ? `, ${c.note}` : ''}.${victims.length ? ` ${inWay(victims.length, 0)} made way.` : ''}${left}`,
    undo: () => {
      const ids = new Set(edit.added.map((s) => s.id));
      for (const b of w.buildings.values()) if (b.id > top && b.access && ids.has(b.access.seg)) return 'Buildings have gone up along it since.';
      const err = undoNet(net, edit);
      if (err) return err;
      for (const b of gone) if (!blocked(net, b, w.buildings.values())) w.buildings.set(b.id, b);
      return null;
    },
  };
}

// ------------------------------------------------------------------ previews (the client)

let scratch: World | null = null;
/**
 * A world holding a copy of the roads round the box (same ids) and nothing else: for working a junction out
 * without touching the real roads. One is kept and reused. `make` builds a new World (passed in, so this file
 * does not need the World class itself).
 */
export function scratchWorld(real: World, box: [number, number, number, number], make: () => World): World {
  const s = (scratch ??= make());
  s.net = real.net.excerpt(...box);
  s.buildings = new Map();
  return s;
}

/** A preview of a highway drawn with ramps: what rampsAlong would do, worked out on a scratch copy. */
export function previewRamps(real: World, drawn: Cubic[], level: number, single: boolean, who: string, make: () => World): { result: AlongResult; ramps: PlannedRamp[] } {
  const pieces = clearJoints(real.net, drawn);
  const s = scratchWorld(real, around(pieces, 1200), make), before = new Set(s.net.segs.keys());
  const levels = rampLevels(real.net, pieces, level);
  pieces.forEach((c, k) => s.addStacked(c, 'highway', levels[k], 1, 'auto', single));
  const mine = [...s.net.segs.values()].filter((x) => !before.has(x.id) && x.type === 'highway');
  const result = rampsAlong(s, real, mine, who, 0);
  return { result, ramps: result.plans.flatMap(planRamps) };
}

/** A preview of a junction's choice: its plan, worked out on a scratch copy (or why not). */
export function previewJunction(real: World, j: Junction, style: JunctionStyle, who: string, lanes: 1 | 2, make: () => World): JunctionPlan | string {
  return junctionOn(scratchWorld(real, at(j.at, 1200), make), real, j, style, who, lanes);
}

// ------------------------------------------------------------------ one undo step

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
