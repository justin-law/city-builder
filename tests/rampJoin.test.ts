import { describe, expect, it } from 'vitest';
import { bez, closest, straight, tangent, type Cubic, type V2 } from '../src/net/geometry';
import { highwayRun } from '../src/net/rampJoin';
import { ROAD_TYPES, roadWidth } from '../src/net/roadTypes';
import { checkMovements } from '../src/net/movements';
import type { Command } from '../src/online/commands';
import { buildJunction, junctionNear, type JunctionPlan } from '../src/online/junctions';
import { applyShared } from '../src/online/shared';
import { planConnection } from '../src/world/autoInterchange';
import { RAMP_LEFT_LOOSE, type InterchangeKind, type Plan } from '../src/world/interchange';
import { World } from '../src/world/world';
import { drySite } from '../scripts/lab/scenarios';

/** Every ramp meets the highway it was laid out on: right carriageway, right height, never just something near by. */
const LEN = 2400, o = drySite();

/** A highway along an arc turning `deg` degrees over LEN metres, with an avenue square across it at the middle. */
function curving(deg: number, single: boolean, level = 1) {
  const w = new World(), r = deg ? LEN / ((deg * Math.PI) / 180) : 0;
  const at = (s: number): V2 => (deg ? { x: o.x + r * Math.sin(s / r), y: o.y + r - r * Math.cos(s / r) } : { x: o.x + s, y: o.y });
  const dir = (s: number): V2 => (deg ? { x: Math.cos(s / r), y: Math.sin(s / r) } : { x: 1, y: 0 });
  const piece = (s: number, L: number): Cubic => { const a = at(s), b = at(s + L), k = L / 3, ta = dir(s), tb = dir(s + L); return { p0: a, p1: { x: a.x + ta.x * k, y: a.y + ta.y * k }, p2: { x: b.x - tb.x * k, y: b.y - tb.y * k }, p3: b }; };
  for (let s = -LEN / 2; s < LEN / 2 - 1; s += 120) w.addStacked(piece(s, 120), 'highway', level, 1, undefined, single);
  const X = at(0);
  w.addRoad(straight({ x: X.x, y: X.y - 700 }, { x: X.x, y: X.y + 700 }), 'avenue', level === 1 ? 0 : 1);
  return { w, X, at, dir };
}

interface End { p: V2; heading: V2; onHighway: boolean }

/** Where a plan's ramps say they meet their roads, read before they are built (a highway under the point, running that way). */
function rampEnds(w: World, plan: Plan): End[] {
  const net = w.net, out: End[] = [];
  const end = (p: V2, heading: V2): End => {
    const onHighway = [...net.segs.values()].some((s) => {
      if (s.type !== 'highway') return false;
      const c = net.cubic(s), h = closest(c, p), t = tangent(c, h.t);
      return h.d < 4 && t.x * heading.x + t.y * heading.y > 0.5;
    });
    return { p, heading, onHighway };
  };
  for (const r of plan.ramps) {
    if (r.type !== 'ramp') continue;
    const f = r.pieces[0], l = r.pieces[r.pieces.length - 1];
    if (!f.free0) out.push(end(f.c.p0, tangent(f.c, 0)));
    if (!l.free1) out.push(end(l.c.p3, tangent(l.c, 1)));
  }
  return out;
}

/** The node a built ramp has at this planned end (ends may move a few metres onto a node, none further). */
const rampNode = (w: World, p: V2) => w.net.nearestNode(p, 12, undefined, (q) => w.net.segsAt(q.id).some((s) => s.type === 'ramp'));

/** After building: no ramp end is loose, and each one planned onto a highway shares a node with that carriageway. */
function joined(w: World, ends: End[]) {
  const net = w.net;
  expect(ends.some((e) => e.onHighway)).toBe(true);
  for (const e of ends) {
    const n = rampNode(w, e.p);
    expect(n, `a ramp end at ${e.p.x.toFixed(0)},${e.p.y.toFixed(0)}`).not.toBeNull();
    const others = net.segsAt(n!.id).filter((s) => s.type !== 'ramp');
    expect(others.length, 'a ramp end joined to no road').toBeGreaterThan(0);
    if (!e.onHighway) continue;
    const way = others.filter((s) => { if (s.type !== 'highway') return false; const t = tangent(net.cubic(s), s.a === n!.id ? 0 : 1); return t.x * e.heading.x + t.y * e.heading.y > 0.5; });
    expect(way.length, 'a ramp end not on the carriageway running its way').toBeGreaterThan(0);
  }
  // Nowhere else: a ramp meeting a highway part way along would be it clipping through.
  for (const n of net.nodes.values()) {
    const at = net.segsAt(n.id);
    expect(at.some((s) => s.type === 'highway') && at.filter((s) => s.type === 'ramp').length > 1).toBe(false);
  }
}

/** Past where it peels off, no ramp's deck touches a highway's at its own height. */
function clear(w: World, plan: Plan) {
  const net = w.net, highways = [...net.segs.values()].filter((s) => s.type === 'highway');
  const half = roadWidth(ROAD_TYPES.ramp, 1) / 2;
  for (const r of plan.ramps) {
    if (r.type !== 'ramp') continue;
    const a = r.pieces[0].c.p0, b = r.pieces[r.pieces.length - 1].c.p3;
    for (const pc of r.pieces) for (let k = 0; k <= 16; k++) {
      const p = bez(pc.c, k / 16), lv = pc.l0 + (pc.l1 - pc.l0) * (k / 16);
      if (Math.hypot(p.x - a.x, p.y - a.y) < 110 || Math.hypot(p.x - b.x, p.y - b.y) < 110) continue;
      for (const s of highways) {
        const h = closest(net.cubic(s), p);
        if (Math.abs(net.levelAt(s, h.t) - lv) < 0.4) expect(h.d, `a ramp clips the highway at ${p.x.toFixed(0)},${p.y.toFixed(0)}`).toBeGreaterThan(half + net.halfWidth(s));
      }
    }
  }
}

const KINDS: InterchangeKind[] = ['diamond', 'parclo', 'cloverleaf'];

describe('ramps on a curving highway are allowed and join it', () => {
  for (const single of [false, true]) for (const deg of [0, 5, 10, 15, 20]) for (const kind of KINDS) for (const flip of [false, true]) {
    it(`${kind}${flip ? ' flipped' : ''}, ${deg}°, ${single ? 'one carriageway' : 'two'}`, () => {
      const { w, X } = curving(deg, single);
      const plan = w.planInterchange(kind, X, flip);
      expect(typeof plan === 'string' ? plan : 'ok').toBe('ok');
      const ends = rampEnds(w, plan as Plan);
      clear(w, plan as Plan);
      expect(typeof w.buildInterchange(plan as Plan, false)).toBe('number');
      joined(w, ends);
    });
  }

  for (const single of [false, true]) for (const deg of [0, 10, 20]) for (const loops of [false, true]) {
    it(`Connect${loops ? ' with loops' : ''}, ${deg}°, ${single ? 'one carriageway' : 'two'}`, () => {
      const { w, X, dir } = curving(deg, single), d = dir(0);
      const c = planConnection(w.net, [{ x: X.x - d.x * 60, y: X.y - d.y * 60 }, { x: X.x, y: X.y + 300 }], loops);
      if (typeof c === 'string') throw new Error(c);
      expect(c.skipped).toEqual([]);
      const ends = rampEnds(w, c.plan);
      expect(typeof w.buildInterchange(c.plan, false)).toBe('number');
      joined(w, ends);
    });
  }

  it('one carriageway gets only the ramps on and off it', () => {
    const { w, X } = curving(10, true);
    expect((w.planInterchange('diamond', X, false) as Plan).ramps.length).toBe(2);
  });

  it('ground-level highway, road over it: the same', () => {
    const { w, X } = curving(15, false, 0);
    const plan = w.planInterchange('diamond', X, false) as Plan, ends = rampEnds(w, plan);
    expect(typeof w.buildInterchange(plan, false)).toBe('number');
    joined(w, ends);
  });
});

describe('a ramp joins the highway, not whatever is near', () => {
  it('a leftover copy of the highway lying along it, older than the pieces it is cut into', () => {
    const { w, X } = curving(0, false), net = w.net;
    // A copy of one carriageway round the crossing, joined to nothing.
    const east = [...net.segs.values()].filter((s) => s.type === 'highway' && tangent(net.cubic(s), 0.5).x > 0);
    const y = net.pointAt(east[0], 0.5).y;
    net.addRoad(straight({ x: X.x - 343, y }, { x: X.x + 343, y }), 'highway', 1, ROAD_TYPES.highway.lanes, { freeStart: true, freeEnd: true });
    // (the highway has been cut since, as any highway with anything built on it has: its pieces are newer than the copy)
    for (const s of [...net.segs.values()]) if (s.type === 'highway' && Math.abs(net.pointAt(s, 0.5).x - X.x) < 500 && highwayRun(net, s) > 1000) net.splitSeg(s.id, 0.5);
    expect([...net.segs.values()].filter((s) => s.type === 'highway' && highwayRun(net, s) < 1000).length).toBe(1);
    const plan = w.planInterchange('diamond', X, false);
    if (typeof plan === 'string') throw new Error(plan);
    expect(typeof w.buildInterchange(plan, false)).toBe('number');
    const ramps = [...net.segs.values()].filter((s) => s.type === 'ramp');
    for (const s of ramps) for (const n of [s.a, s.b]) expect(net.segsAt(n).filter((q) => q.type === 'highway' && highwayRun(net, q) < 1000)).toEqual([]);
    expect(new Set(ramps.flatMap((s) => [s.a, s.b]).filter((n) => net.segsAt(n).some((q) => q.type === 'highway'))).size).toBe(4);
  });

  it('Connect, picked on that copy, still takes the highway', () => {
    const { w, X } = curving(0, false), net = w.net;
    const east = [...net.segs.values()].filter((s) => s.type === 'highway' && tangent(net.cubic(s), 0.5).x > 0);
    const y = net.pointAt(east[0], 0.5).y;
    net.addRoad(straight({ x: X.x - 343, y }, { x: X.x + 343, y }), 'highway', 1, ROAD_TYPES.highway.lanes, { freeStart: true, freeEnd: true });
    for (const s of [...net.segs.values()]) if (s.type === 'highway' && highwayRun(net, s) > 1000) net.splitSeg(s.id, 0.5);
    const c = planConnection(net, [{ x: X.x - 60, y }, { x: X.x, y: X.y + 300 }]);
    if (typeof c === 'string') throw new Error(c);
    expect(c.skipped).toEqual([]);
    expect(typeof w.buildInterchange(c.plan, false)).toBe('number');
    for (const s of net.segs.values()) if (s.type === 'ramp') for (const n of [s.a, s.b]) expect(net.segsAt(n).filter((q) => q.type === 'highway' && highwayRun(net, q) < 1000)).toEqual([]);
  });

  it('the node of a street passing underneath', () => {
    const { w, X } = curving(0, false), net = w.net;
    const end = (w.planInterchange('diamond', X, false) as Plan).ramps[0].pieces[0].c.p0;
    // A street ending just below where the ramp leaves.
    net.addRoad(straight({ x: end.x + 2, y: end.y - 200 }, { x: end.x + 2, y: end.y + 2 }), 'street', 0, 1, { freeStart: true, freeEnd: true });
    const plan = w.planInterchange('diamond', X, false) as Plan, ends = rampEnds(w, plan);
    expect(typeof w.buildInterchange(plan, false)).toBe('number');
    joined(w, ends);
    const under = net.nearestNode({ x: end.x + 2, y: end.y + 2 }, 1);
    expect(net.segsAt(under!.id).some((s) => s.type === 'ramp')).toBe(false);
  });

  it('another ramp, running close beside the highway', () => {
    const { w, X } = curving(0, false), net = w.net;
    // A ramp already there, lying over the spot where this one will leave, and older than the highway's new pieces.
    const p = (w.planInterchange('diamond', X, false) as Plan).ramps[0].pieces[0].c.p0;
    net.addRoad({ p0: { x: p.x - 60, y: p.y - 1 }, p1: { x: p.x - 20, y: p.y - 1 }, p2: { x: p.x + 20, y: p.y - 1 }, p3: { x: p.x + 60, y: p.y - 40 } }, 'ramp', 1, 1, { freeStart: true, freeEnd: true });
    for (const s of [...net.segs.values()]) if (s.type === 'highway' && Math.abs(net.pointAt(s, 0.5).x - p.x) < 200) net.splitSeg(s.id, 0.5);
    const plan = w.planInterchange('diamond', X, false) as Plan, ends = rampEnds(w, plan).filter((e) => e.onHighway);
    expect(typeof w.buildInterchange(plan, false)).toBe('number');
    for (const e of ends) expect(net.nearestNode(e.p, 12, undefined, (q) => net.segsAt(q.id).some((s) => s.type === 'ramp') && net.segsAt(q.id).some((s) => s.type === 'highway'))).not.toBeNull();
  });
});

describe('a ramp that joins nothing', () => {
  /** A plan whose second ramp stops in the middle of nowhere. */
  const stray = () => {
    const { w, X } = curving(0, false);
    const plan = w.planInterchange('diamond', X, false) as Plan, r = plan.ramps[1], last = r.pieces[r.pieces.length - 1];
    last.c = straight(last.c.p0, { x: X.x + 40, y: X.y + 900 });
    return { w, X, plan };
  };
  const roads = (w: World) => JSON.stringify([[...w.net.segs.values()].sort((a, b) => a.id - b.id), [...w.net.nodes.values()].sort((a, b) => a.id - b.id)]);

  it('takes the whole build back and says why', () => {
    const { w, plan } = stray(), was = roads(w);
    expect(w.buildInterchange(plan, false)).toBe(RAMP_LEFT_LOOSE);
    expect(roads(w)).toBe(was);
  });

  it('puts back ramps it would have replaced', () => {
    const { w, X } = curving(0, false);
    expect(typeof w.buildInterchange(w.planInterchange('diamond', X, false) as Plan)).toBe('number');
    const ramps = [...w.net.segs.values()].filter((s) => s.type === 'ramp').length;
    const plan = w.planInterchange('diamond', X, false) as Plan, r = plan.ramps[1], last = r.pieces[r.pieces.length - 1];
    last.c = straight(last.c.p0, { x: X.x + 40, y: X.y + 900 });
    expect(w.buildInterchange(plan)).toBe(RAMP_LEFT_LOOSE);
    expect([...w.net.segs.values()].filter((s) => s.type === 'ramp').length).toBe(ramps);
  });

  it('a junction refuses too, and its buildings stay', () => {
    const { w, plan } = stray();
    let removed = 0;
    w.removeBuilding = () => { removed++; };
    const jp = { plan, rings: [], cuts: [], victims: [{ id: 12345 }] } as unknown as JunctionPlan;
    expect(buildJunction(w, jp, 'me', 1, true)).toBe(RAMP_LEFT_LOOSE);
    expect(removed).toBe(0);
  });

  it('a check beforehand changes nothing', () => {
    const { w, X } = curving(0, false), was = roads(w);
    expect(w.interchangeProblem(w.planInterchange('diamond', X, false) as Plan, false)).toBeNull();
    expect(roads(w)).toBe(was);
    const bad = stray(), badWas = roads(bad.w);
    expect(bad.w.interchangeProblem(bad.plan, false)).toBe(RAMP_LEFT_LOOSE);
    expect(roads(bad.w)).toBe(badWas);
  });
});

describe('in the shared world, through its commands', () => {
  /** A highway with a gentle bend, drawn as players draw them (over a street), then a junction asked for at the crossing. */
  function bent(deg: number, single = false) {
    const w = new World(), th = (deg * Math.PI) / 180 / 8, pts: V2[] = [{ x: o.x + 110, y: o.y }];
    const P = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
    const street = applyShared(w, { t: 'road', c: straight(P(0, -390), P(0, 0)), then: [straight(P(0, 0), P(0, 390))], type: 'avenue', level: 0, bridge: 'auto' } as Command, 'ann', 1000);
    expect(street.ok, street.text).toBe(true);
    w.commit();
    // Out both ways from a joint near the crossing, turning a little at each of the joints.
    for (const sign of [1, -1]) {
      let p = pts[sign > 0 ? pts.length - 1 : 0], a = 0;
      for (let k = 0; k < 4; k++) {
        a += sign * th;
        p = { x: p.x + sign * 350 * Math.cos(a), y: p.y + sign * 350 * Math.sin(a) };
        if (sign > 0) pts.push(p); else pts.unshift(p);
      }
    }
    const legs = pts.slice(1).map((p, k) => straight(pts[k], p));
    const r = applyShared(w, { t: 'road', c: legs[0], then: legs.slice(1), type: 'highway', level: 1, bridge: 'auto', ...(single ? { single: true } : {}) } as Command, 'ann', 1000);
    expect(r.ok, r.text).toBe(true);
    w.commit();
    // (a joint a little way from the crossing, where one might well be)
    return { w, X: { x: o.x, y: o.y + 110 * Math.tan(th) } };
  }

  /** Every new ramp reaches the highway both on and off, and traffic can actually make the turns. */
  function works(w: World, at: V2, ramps: number) {
    const net = w.net, list = [...net.segs.values()].filter((s) => s.type === 'ramp');
    expect(list.length).toBeGreaterThanOrEqual(ramps);
    for (const s of list) for (const n of [s.a, s.b]) expect(net.segsAt(n).length, 'a ramp piece with a loose end').toBeGreaterThan(1);
    expect(new Set(list.flatMap((s) => [s.a, s.b]).filter((n) => net.segsAt(n).some((q) => q.type === 'highway'))).size).toBe(ramps);
    const mv = checkMovements(net.snapshot(), at, 600);
    expect(mv.missing, 'movements with no way through').toEqual([]);
  }

  for (const deg of [0, 8, 16]) {
    it(`diamond at a highway that bends ${deg}°, and one undo takes it all back`, () => {
      const { w, X } = bent(deg), n = w.net.segs.size;
      const j = junctionNear(w.net, X)!;
      const r = applyShared(w, { t: 'junction', p: j.at, style: 'diamond' } as Command, 'ann', 1000);
      if (!r.ok) throw new Error(r.text);
      works(w, j.at, 4);
      expect(r.undo!()).toBeNull();
      expect(w.net.segs.size).toBe(n);
    });

    it(`Connect at a highway that bends ${deg}°`, () => {
      const { w, X } = bent(deg);
      const r = applyShared(w, { t: 'connect', picks: [{ x: X.x - 80, y: X.y + 10 }, { x: X.x, y: X.y + 300 }] } as Command, 'ann', 1000);
      expect(r.ok, r.text).toBe(true);
      works(w, X, 4);
    });
  }
});
