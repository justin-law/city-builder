import type { V2 } from '../../src/net/geometry';
import { buildLaneGraph, type LaneGraph } from '../../src/net/lanes';
import { checkMovements } from '../../src/net/movements';
import type { NetSnapshot } from '../../src/net/network';
import { indexNet, laneFade, sampleShape, segShape } from '../../src/net/shape';
import { LANE_W } from '../../src/config';
import { planConnection, type Connection } from '../../src/world/autoInterchange';
import { World } from '../../src/world/world';
import { RAMP_RULES } from '../../src/net/rampRules';
import type { Scenario } from './scenarios';

/**
 * What the lab checks about a built interchange. Each check is something a
 * driver, or somebody looking at the picture, would call broken:
 *
 *   movements   every way through that ought to exist can be driven
 *   dead ends   no ramp that leads nowhere or starts from nowhere
 *   kinks       no sudden change of heading or sideways jump where pieces join
 *   steps       no jump in height where pieces join, no slope a car could not climb
 *   overlaps    no two decks in the same place at the same height
 *   weaving     no entry followed at once by an exit on the same carriageway
 */
export interface Report {
  name: string;
  ok: boolean;
  problems: string[];
  /** Numbers worth watching from one run to the next. */
  info: Record<string, number | string>;
}

const deg = (r: number) => Math.round((r * 180) / Math.PI);
const fast = (t: string) => t === 'highway' || t === 'ramp';

export function buildScenario(sc: Scenario, o: V2, w = new World(), rampLanes = 1): { w: World; connection: Connection | string; before: Set<number> } {
  for (const r of sc.roads(o)) for (const id of w.addRoad(r.c, r.type, r.level)) if (r.lanes) w.net.setLanes(id, r.lanes);
  const before = new Set(w.net.segs.keys());
  const connection = planConnection(w.net, sc.picks(o), !!sc.loops, sc.scale ?? 1, rampLanes);
  if (typeof connection !== 'string') w.buildInterchange(connection.plan, false);
  return { w, connection, before };
}

export function checkScenario(sc: Scenario, o: V2, rampLanes = 1): Report {
  const problems: string[] = [], info: Report['info'] = {};
  const { w, connection } = buildScenario(sc, o, undefined, rampLanes);
  if (sc.refuse) {
    const ok = typeof connection === 'string' && sc.refuse.test(connection);
    return { name: sc.name, ok, problems: ok ? [] : [`expected a refusal like ${sc.refuse}, got ${typeof connection === 'string' ? connection : 'a plan'}`], info: { said: typeof connection === 'string' ? connection : '' } };
  }
  if (typeof connection === 'string') return { name: sc.name, ok: false, problems: [`no plan: ${connection}`], info };
  for (const s of connection.skipped) problems.push(`left out: ${s}`);
  info.ramps = connection.plan.ramps.length;
  info.cost = Math.round(connection.plan.cost / 1000) + 'k';
  info.top = Math.max(...connection.plan.ramps.flatMap((r) => r.pieces.flatMap((p) => [p.l0, p.l1])));
  const snap = w.net.snapshot();
  const net = inspect(snap);
  problems.push(...net.problems);
  Object.assign(info, net.info);
  const mv = checkMovements(snap, o, sc.radius ?? 700);
  const missing = mv.missing.filter((m) => !sc.allow?.test(m));
  info.movements = `${mv.possible}/${mv.total - (mv.missing.length - missing.length)}`;
  for (const m of missing.slice(0, 4)) problems.push(`cannot drive: ${m}`);
  if (missing.length > 4) problems.push(`...and ${missing.length - 4} more movements`);
  return { name: sc.name, ok: !problems.length, problems, info };
}

/** The checks that need only the network (so they can be run on anything built by hand, too). */
export function inspect(snap: NetSnapshot, g: LaneGraph = buildLaneGraph(snap)): { problems: string[]; info: Report['info'] } {
  const problems: string[] = [], info: Report['info'] = {};
  const idx = indexNet(snap), type = new Map(snap.segs.map((s) => [s.id, s.type]));
  const where = (x: number, y: number) => `(${Math.round(x)}, ${Math.round(y)})`;
  const once = new Set<string>();
  const say = (kind: string, text: string) => { if ((once.has(kind) ? 0 : (once.add(kind), 1)) || problems.filter((p) => p.startsWith(kind)).length < 3) problems.push(`${kind}: ${text}`); };

  // ---- dead ends: every ramp edge leads somewhere and is fed from somewhere
  const fed = new Set<number>();
  for (const e of g.edges) for (const o of e.out) fed.add(o);
  for (const e of g.edges) {
    if (type.get(e.seg) !== 'ramp') continue;
    if (!e.out.length) say('dead end', `a ramp leads nowhere at ${where(e.ex, e.ey)}`);
    if (!fed.has(e.id)) say('dead end', `nothing feeds the ramp that ends at ${where(e.ex, e.ey)}`);
  }

  // ---- kinks and steps where one piece of fast road hands over to the next
  let worstKink = 0, worstStep = 0, worstSlide = 0;
  for (const j of g.junctions) {
    const segs = idx.segsAt.get(j.node) ?? [];
    if (!segs.length || !segs.every((s) => fast(s.type))) continue;
    for (const id of j.conns) {
      const c = g.pieces[id], a = g.pieces[c.from], b = g.pieces[c.to];
      if (c.uturn) continue; // (turning round at a highway's open end is meant to)
      const n = a.x.length - 1;
      const da = Math.atan2(a.y[n] - a.y[n - 1], a.x[n] - a.x[n - 1]), db = Math.atan2(b.y[1] - b.y[0], b.x[1] - b.x[0]);
      let turn = Math.abs(db - da);
      if (turn > Math.PI) turn = 2 * Math.PI - turn;
      // Sideways distance between where one lane ends and the next begins, measured across the first lane's heading.
      const slide = Math.abs(-(b.x[0] - a.x[n]) * Math.sin(da) + (b.y[0] - a.y[n]) * Math.cos(da));
      const step = Math.abs(b.h[0] - a.h[n]);
      worstKink = Math.max(worstKink, turn); worstStep = Math.max(worstStep, step); worstSlide = Math.max(worstSlide, slide);
      const room = Math.hypot(b.x[0] - a.x[n], b.y[0] - a.y[n]);
      if (turn > 0.3) say('kink', `the road turns ${deg(turn)} degrees on the spot at ${where(j.x, j.y)}`);
      if (slide > 1 && slide > room * 0.3) say('kink', `lanes jump ${slide.toFixed(1)} m sideways within ${room.toFixed(0)} m at ${where(j.x, j.y)}`);
      if (step > 0.5 && step > room * 0.12) say('step', `${step.toFixed(1)} m step in height within ${room.toFixed(0)} m at ${where(j.x, j.y)}`);
    }
  }
  info.kink = deg(worstKink) + '°';
  info.slide = worstSlide.toFixed(1);

  // ---- slopes, and the slowest bend on a ramp
  const bridged = new Set(snap.segs.filter((s) => s.bridge || s.tunnel).map((s) => s.id));
  let steepest = 0, slowest = Infinity;
  for (const p of g.pieces) {
    if (p.kind !== 0) continue;
    const t = type.get(g.edges[p.edge].seg)!;
    if (!fast(t)) continue;
    if (bridged.has(g.edges[p.edge].seg)) continue; // (a bridge over water has its own hump)
    for (let i = 1; i < p.x.length; i++) {
      const run = Math.hypot(p.x[i] - p.x[i - 1], p.y[i] - p.y[i - 1]);
      if (run < 1) continue;
      const slope = Math.abs(p.h[i] - p.h[i - 1]) / run;
      if (slope > steepest) steepest = slope;
      if (slope > RAMP_RULES.steepest) { say('steep', `${Math.round(slope * 100)}% grade at ${where(p.x[i], p.y[i])}`); break; }
    }
    if (t === 'ramp') slowest = Math.min(slowest, p.speed);
  }
  info.grade = Math.round(steepest * 100) + '%';
  if (Number.isFinite(slowest)) info.slowest = Math.round(slowest * 3.6) + ' km/h';

  // ---- overlaps: two decks in the same place at the same height
  // (a highway losing lanes towards an end narrows there: its deck is measured as drawn, the outer edge closing in)
  const decks = snap.segs.map((s) => {
    const sh = segShape(idx, s), raw = sampleShape(sh, 5), hw = sh.width / 2;
    if (!sh.grow[0] && !sh.grow[1]) return { s, hw, pts: raw, hws: null as number[] | null };
    const along = [0];
    for (let i = 1; i < raw.length; i++) along.push(along[i - 1] + Math.hypot(raw[i].x - raw[i - 1].x, raw[i].y - raw[i - 1].y));
    const total = along[along.length - 1], hws: number[] = [];
    const pts = raw.map((p, i) => {
      const narrow = LANE_W * (sh.grow[0] * laneFade(along[i], total) + sh.grow[1] * laneFade(total - along[i], total));
      hws.push(hw - narrow / 2);
      return { ...p, x: p.x - (p.ty * narrow) / 2, y: p.y + (p.tx * narrow) / 2 };
    });
    return { s, hw, pts, hws };
  });
  const CELL = 24, grid = new Map<string, { d: number; i: number }[]>();
  decks.forEach((dk, d) => dk.pts.forEach((p, i) => { const k = `${Math.floor(p.x / CELL)},${Math.floor(p.y / CELL)}`; (grid.get(k) ?? grid.set(k, []).get(k)!).push({ d, i }); }));
  const nodesOf = (s: NetSnapshot['segs'][number]) => [s.a, s.b];
  /** Nodes through which two segments are joined, directly or by one segment between them. */
  const links = (a: NetSnapshot['segs'][number], b: NetSnapshot['segs'][number]): number[] => {
    const shared = nodesOf(a).filter((n) => nodesOf(b).includes(n));
    if (shared.length) return shared;
    const out: number[] = [];
    for (const n of nodesOf(a)) for (const k of idx.segsAt.get(n) ?? []) { if (k.id === a.id) continue; const far = k.a === n ? k.b : k.a; if (nodesOf(b).includes(far)) out.push(n, far); }
    return out;
  };
  const clash = new Map<string, { x: number; y: number; dh: number; n: number }>();
  decks.forEach((A, d) => A.pts.forEach((p) => {
    const cx = Math.floor(p.x / CELL), cy = Math.floor(p.y / CELL);
    for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) for (const o of grid.get(`${gx},${gy}`) ?? []) {
      if (o.d <= d) continue;
      const B = decks[o.d], q = B.pts[o.i];
      if (!fast(A.s.type) && !fast(B.s.type)) continue; // (ordinary roads meeting each other is the street grid's business)
      if (Math.abs(p.h - q.h) > 4.6) continue;
      if (Math.hypot(p.x - q.x, p.y - q.y) > (A.hws ? A.hws[A.pts.indexOf(p)] : A.hw) + (B.hws ? B.hws[o.i] : B.hw) - 0.4) continue;
      const lk = links(A.s, B.s);
      if (lk.some((n) => { const nd = idx.nodes.get(n)!; return Math.hypot(nd.x - p.x, nd.y - p.y) < 130; })) continue;
      const key = `${A.s.id}|${B.s.id}`, c = clash.get(key);
      if (c) c.n++; else clash.set(key, { x: p.x, y: p.y, dh: Math.abs(p.h - q.h), n: 1 });
    }
  }));
  for (const [key, c] of clash) {
    const [a, b] = key.split('|').map((id) => type.get(+id));
    say('overlap', `a ${a} and a ${b} share the same space near ${where(c.x, c.y)} (${c.dh.toFixed(1)} m apart in height, ${c.n} places)`);
  }
  info.overlaps = clash.size;

  // ---- weaving: an entry followed too soon by an exit on the same carriageway
  let tightest = Infinity;
  for (const s of snap.segs) {
    if (s.type !== 'highway') continue;
    const joins = (idx.segsAt.get(s.a) ?? []).some((o) => o.type === 'ramp' && o.b === s.a), leaves = (idx.segsAt.get(s.b) ?? []).some((o) => o.type === 'ramp' && o.a === s.b);
    if (!joins || !leaves) continue;
    const a = idx.nodes.get(s.a)!, b = idx.nodes.get(s.b)!, len = Math.hypot(a.x - b.x, a.y - b.y);
    tightest = Math.min(tightest, len);
    if (len < RAMP_RULES.weave) say('weave', `only ${Math.round(len)} m between an entry and the next exit at ${where(a.x, a.y)}`);
  }
  if (Number.isFinite(tightest)) info.weave = Math.round(tightest) + ' m';

  // ---- gores: no ramp end lies on its highway (each has its speed-change lane, and starts beside it)
  let onTop = 0, shortest = Infinity;
  for (const n of snap.nodes) {
    const at = idx.segsAt.get(n.id) ?? [], hw = at.filter((s) => s.type === 'highway');
    const r = at.find((s) => s.type === 'ramp');
    if (!r || hw.length !== 2 || at.length !== 3) continue;
    // (counted, not yet a failure: where a flyover climbs right beside the gore there is no room for the lane, and
    // the ramp keeps the old form; the planners are to keep flyovers clear of it)
    if (!r.port?.[r.a === n.id ? 'a' : 'b'] && hw[0].lanes === hw[1].lanes) onTop++;
  }
  info.onTop = onTop;
  // ---- speed-change lanes long enough to use
  for (const s of snap.segs) {
    if (!s.aux) continue;
    // (the run this piece belongs to: pieces with auxiliary lanes carrying on through plain nodes)
    let len = 0;
    const seen = new Set<number>();
    const walk = (p: typeof s, back: boolean) => {
      let q: typeof s | undefined = p;
      while (q && !seen.has(q.id) && q.aux) {
        const cur: typeof s = q;
        seen.add(cur.id);
        const c = segShape(idx, cur).full, a = c.p0, b = c.p3;
        len += Math.hypot(b.x - a.x, b.y - a.y);
        const node: number = back ? cur.a : cur.b, at: typeof snap.segs = idx.segsAt.get(node) ?? [];
        q = at.length === 2 ? at.find((o) => o.id !== cur.id && o.type === 'highway') : undefined;
      }
    };
    walk(s, true);
    seen.delete(s.id); len -= Math.hypot(segShape(idx, s).full.p3.x - segShape(idx, s).full.p0.x, segShape(idx, s).full.p3.y - segShape(idx, s).full.p0.y);
    walk(s, false);
    shortest = Math.min(shortest, len);
    if (len < RAMP_RULES.shortestLane - 1) say('short lane', `a speed-change lane only ${Math.round(len)} m long near ${where(segShape(idx, s).full.p0.x, segShape(idx, s).full.p0.y)}`);
  }
  if (Number.isFinite(shortest)) info.lane = Math.round(shortest) + ' m';
  // ---- ramps meet ordinary roads at a junction, not at a glancing angle
  let shallow = 90;
  for (const n of snap.nodes) {
    const at = idx.segsAt.get(n.id) ?? [], ramps = at.filter((s) => s.type === 'ramp'), roads = at.filter((s) => s.type === 'street' || s.type === 'avenue' || s.type === 'stroad');
    if (!ramps.length || roads.length < 2) continue; // (a road that ends in ramps, like a trumpet's, is a fork by design)
    const dirOut = (s: typeof at[number]) => { const c = segShape(idx, s).full, t = s.a === n.id ? { x: c.p1.x - c.p0.x, y: c.p1.y - c.p0.y } : { x: c.p2.x - c.p3.x, y: c.p2.y - c.p3.y }, l = Math.hypot(t.x, t.y) || 1; return { x: t.x / l, y: t.y / l }; };
    for (const r of ramps) {
      const d = dirOut(r);
      const ang = Math.min(...roads.map((o) => { const e = dirOut(o); return Math.acos(Math.min(1, Math.abs(d.x * e.x + d.y * e.y))) * 180 / Math.PI; }));
      shallow = Math.min(shallow, ang);
      if (ang < RAMP_RULES.terminalAngle - 1) say('terminal', `a ramp meets the road at only ${Math.round(ang)} degrees at ${where(n.x, n.y)}`);
    }
  }
  info.terminal = Math.round(shallow) + '°';
  return { problems, info };
}
