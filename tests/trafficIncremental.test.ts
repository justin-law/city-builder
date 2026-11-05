import { describe, expect, it } from 'vitest';
import { toWorld } from './helpers';
import { straight } from '../src/net/geometry';
import { buildLaneGraph, forgetLaneGraph, projectOnPiece, type LaneGraph } from '../src/net/lanes';
import { RoadNetwork } from '../src/net/network';
import { TrafficSim } from '../src/sim/traffic';
import type { SimRoute } from '../src/sim/types';
import { planBuilding, type Building } from '../src/world/buildings';

const DRIVING = 1;

/** A grid of streets, with houses and workplaces along them. */
function town(houses = 120) {
  const net = new RoadNetwork();
  for (let k = 0; k <= 4; k++) {
    net.addRoad(straight({ x: 0, y: k * 200 }, { x: 800, y: k * 200 }), k === 2 ? 'avenue' : 'street', 0);
    net.addRoad(straight({ x: k * 200, y: 0 }, { x: k * 200, y: 800 }), k === 2 ? 'avenue' : 'street', 0);
  }
  const segs = [...net.segs.values()].filter((s) => net.pointAt(s, 0.5).x !== 800 && net.pointAt(s, 0.5).y !== 800);
  const bs: Building[] = [];
  for (let k = 0; k < houses; k++) bs.push(planBuilding(net, 'house', segs[k % segs.length], 0.2 + 0.6 * ((k * 7) % 10) / 10, k % 2 ? 1 : -1, k));
  for (let k = 0; k < 12; k++) bs.push(planBuilding(net, 'office', segs[(k * 5) % segs.length], 0.5, k % 2 ? 1 : -1, 500 + k));
  return { net, bs };
}

/** The simulation's insides, for looking at what it kept. */
type Inside = {
  g: LaneGraph; key: string[]; route: (Int32Array | null)[]; ri: Int32Array; dest: Int32Array; carAt: Int32Array; spaceOcc: Int32Array;
  destLane: Int32Array; plan: Int32Array; pending: unknown[]; legs: { dest: number }[][]; lines: { stops: { goals: { edge: number; lane: number; s: number; penalty: number }[] }[]; waiting: number[][] }[];
  busPax: number[][]; segTypes: Map<number, string>;
};
const inside = (sim: TrafficSim) => sim as unknown as Inside;

/** Everything a vehicle on the road has to say about the roads names something that is there, and joins up. */
function expectConsistent(sim: TrafficSim, buildings: number) {
  const S = inside(sim), P = S.g.pieces, E = S.g.edges;
  for (let i = 0; i < sim.n; i++) {
    if (i < sim.nPeople) {
      expect(sim.home[i]).toBeLessThan(buildings);
      expect(sim.at[i]).toBeLessThan(buildings);
      expect(sim.work[i]).toBeLessThan(buildings);
      for (const l of S.legs[i]) expect(l.dest).toBeLessThan(buildings);
    }
    if (sim.state[i] !== DRIVING) continue;
    expect(S.dest[i]).toBeLessThan(buildings);
    const p = P[sim.piece[i]], route = S.route[i]!;
    expect(p).toBeDefined();
    expect(S.ri[i]).toBeLessThan(route.length);
    // (a lane of the edge the route is on now, or a path out of a lane of it)
    expect(p.kind === 0 ? p.edge : P[p.from].edge).toBe(route[S.ri[i]]);
    for (let k = S.ri[i]; k < route.length; k++) {
      expect(E[route[k]]).toBeDefined();
      if (k > S.ri[i]) expect(E[route[k - 1]].out).toContain(route[k]);
    }
    expect(P[S.destLane[i]].edge).toBe(route[route.length - 1]);
    expect(S.plan[i] < 0 || P[S.plan[i]].kind === 1).toBe(true);
  }
  for (let sp = 0; sp < S.spaceOcc.length; sp++) expect(S.spaceOcc[sp]).toBeLessThan(sim.n);
}

function rushHour(world: () => ReturnType<typeof toWorld>) {
  const sim = new TrafficSim();
  sim.walking = false;
  sim.setWorld(world());
  sim.gameTime = 7 * 3600;
  for (let k = 0; k < 900 && sim.stats().driving < 30; k++) sim.step();
  expect(sim.stats().driving).toBeGreaterThan(10);
  return sim;
}

/** Where every vehicle is, by name. */
function where(sim: TrafficSim) {
  const S = inside(sim), out = new Map<string, { state: number; x: number; y: number; v: number; left: number[] | null; space: number; home: number }>();
  for (let i = 0; i < sim.n; i++) {
    const p = S.g.pieces[sim.piece[i]], k = p ? Math.min(p.x.length - 1, Math.round(sim.s[i] / 2)) : 0, st = sim.state[i];
    out.set(S.key[i], {
      state: st, x: st === DRIVING ? p.x[k] : 0, y: st === DRIVING ? p.y[k] : 0, v: st === DRIVING ? sim.v[i] : 0,
      left: st === DRIVING ? Array.from(S.route[i]!.subarray(S.ri[i]), (e) => S.g.edges[e].seg) : null,
      space: st === DRIVING ? -1 : sim.space[i], home: sim.buildings[sim.home[i]]?.id ?? -1,
    });
  }
  return out;
}

describe('stops find their roads', () => {
  it('the same goals, in the same order, as looking at every road', () => {
    const { net, bs } = town(10);
    const routes: SimRoute[] = [
      { id: 1, buses: 2, stops: [{ x: 3, y: 100 }, { x: 203, y: 300 }, { x: 410, y: 397 }, { x: 790, y: 600 }, { x: 5000, y: 5000 }] },
      { id: 2, buses: 1, stops: [{ x: 197, y: 22 }, { x: 600, y: 410 }, { x: 201, y: 201 }] },
    ];
    const sim = new TrafficSim();
    sim.setWorld({ ...toWorld(net, bs), routes });
    const S = inside(sim), g = S.g;
    routes.forEach((r, li) => {
      const found = r.stops.flatMap((st) => {
        // (what makeLine used to do)
        let bestD = Infinity;
        const cands: { goal: { edge: number; lane: number }; d: number; s: number }[] = [];
        for (const e of g.edges) {
          const lane = e.lanes[e.lanes.length - 1], p = g.pieces[lane], sAt = projectOnPiece(p, st.x, st.y), k = Math.min(p.x.length - 1, Math.round(sAt / 2)), d = Math.hypot(p.x[k] - st.x, p.y[k] - st.y);
          if (d > 25) continue;
          cands.push({ goal: { edge: e.id, lane }, d, s: Math.max(2, Math.min(p.len - 2, sAt)) });
          bestD = Math.min(bestD, d);
        }
        const goals = cands.filter((c) => c.d < bestD + 8).map((c) => ({ edge: c.goal.edge, lane: c.goal.lane, s: c.s, penalty: 0 }));
        return goals.length ? [goals] : [];
      });
      expect(found.length).toBeGreaterThan(1);
      expect(S.lines[li].stops.map((st) => st.goals)).toEqual(found);
    });
  });

  it('leaves highways and ramps out, as ever', () => {
    const net = new RoadNetwork();
    net.addRoad(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'street', 0);
    net.addRoad(straight({ x: 0, y: 10 }, { x: 600, y: 10 }), 'highway', 0);
    const sim = new TrafficSim();
    sim.setWorld({ net: net.snapshot(), buildings: [], routes: [{ id: 1, buses: 1, stops: [{ x: 100, y: 5 }, { x: 400, y: 5 }] }] });
    const S = inside(sim);
    for (const st of S.lines[0].stops) for (const go of st.goals) expect(S.segTypes.get(S.g.edges[go.edge].seg)).toBe('street');
  });
});

describe('an edit touches only what it changes', () => {
  it('a road built somewhere else: every vehicle carries on exactly as it was', () => {
    const { net, bs } = town();
    const sim = rushHour(() => toWorld(net, bs));
    const before = where(sim), keys = sim.keys;
    net.addRoad(straight({ x: 3000, y: 3000 }, { x: 3200, y: 3000 }), 'street', 0);
    sim.setWorld(toWorld(net, bs));
    // (the same vehicles in the same arrays: nothing even had to move)
    expect(sim.keys).toBe(keys);
    expect(where(sim)).toEqual(before);
    expectConsistent(sim, bs.length);
    for (let k = 0; k < 200; k++) sim.step();
    expectConsistent(sim, bs.length);
    expect(sim.stats().tripsToday).toBeGreaterThanOrEqual(0);
  });

  it("a road's drivers get another way round, and everyone else's route stands", () => {
    const { net, bs } = town();
    const sim = rushHour(() => toWorld(net, bs));
    const before = where(sim), S = inside(sim);
    // The most used stretch of road goes, with no car on it right now.
    const count = new Map<number, number>();
    for (const c of before.values()) for (const s of c.left ?? []) count.set(s, (count.get(s) ?? 0) + 1);
    const gone = [...count].filter(([s]) => [...before.values()].every((c) => c.left?.[0] !== s)).sort((a, b) => b[1] - a[1])[0]?.[0];
    expect(gone).toBeDefined();
    const crossed = [...before].filter(([, c]) => c.left?.includes(gone));
    expect(crossed.length).toBeGreaterThan(0);
    // (anyone bound for a building on it has somewhere else to pull in: not a route that stands)
    const boundFor = new Map(S.key.map((k, i) => [k, sim.state[i] === DRIVING ? sim.buildings[S.dest[i]].access?.seg : undefined]));
    net.removeSeg(gone);
    sim.setWorld(toWorld(net, bs));
    expectConsistent(sim, bs.length);
    const after = where(sim);
    for (const [key, c] of crossed) {
      const now = after.get(key)!;
      // Still on the road where it was, on its way some other way, or (no other way) already got there.
      if (now.state === DRIVING) { expect(now.left).not.toContain(gone); expect(Math.hypot(now.x - c.x, now.y - c.y)).toBeLessThan(10); }
    }
    expect(crossed.some(([key]) => after.get(key)!.state === DRIVING)).toBe(true);
    let stood = 0;
    for (const [key, c] of before) {
      if (!c.left || c.left.includes(gone) || boundFor.get(key) === gone) continue;
      expect(after.get(key)!.left).toEqual(c.left);
      stood++;
    }
    expect(stood).toBeGreaterThan(0);
    for (let k = 0; k < 400; k++) sim.step();
    expectConsistent(sim, bs.length);
  });

  it('a car mid-junction stays on its path if the junction is as it was', () => {
    const { net, bs } = town();
    const sim = rushHour(() => toWorld(net, bs));
    for (let k = 0; k < 400; k++) {
      sim.step();
      const S = inside(sim), i = Array.from({ length: sim.n }, (_, j) => j).find((j) => sim.state[j] === DRIVING && S.g.pieces[sim.piece[j]].kind === 1);
      if (i === undefined) continue;
      const p = S.g.pieces[sim.piece[i]], s = sim.s[i];
      net.addRoad(straight({ x: 3000, y: 3000 + k }, { x: 3200, y: 3000 + k }), 'street', 0);
      sim.setWorld(toWorld(net, bs));
      expect(sim.state[i]).toBe(DRIVING);
      expect(sim.s[i]).toBe(s);
      expect(S.g.pieces[sim.piece[i]].x).toBe(p.x);
      return;
    }
    throw new Error('nobody went through a junction');
  });

  it('a new building: its people come along, and nobody else notices', () => {
    const { net, bs } = town();
    const sim = rushHour(() => toWorld(net, bs));
    const before = where(sim), n = sim.n;
    const seg = [...net.segs.values()][3];
    bs.push(planBuilding(net, 'house', seg, 0.5, 1, 900));
    sim.setWorld(toWorld(net, bs));
    const after = where(sim), id = bs[bs.length - 1].id;
    expect(sim.n).toBeGreaterThan(n);
    const theirs = [...after].filter(([, c]) => c.home === id);
    expect(theirs.length).toBe(sim.n - n);
    for (const [, c] of theirs) expect(c.state).toBe(0); // (parked at home)
    expect(after.size).toBe(before.size + theirs.length);
    for (const [key, c] of before) expect(after.get(key)).toEqual(c);
    expectConsistent(sim, bs.length);
    // They go about their day like anyone else.
    const S = inside(sim), i = S.key.findIndex((k) => k.startsWith(`${id}:`));
    expect(sim.nextT[i]).toBeLessThan(Infinity);
    for (let k = 0; k < 400; k++) sim.step();
    expectConsistent(sim, bs.length);
  });

  it('a building taken away: its people go, nobody is left bound for it, and the others are put right', () => {
    const { net, bs } = town();
    const sim = rushHour(() => toWorld(net, bs));
    const office = bs.findIndex((b) => b.kind === 'office'), home = 5, ids = [bs[office].id, bs[home].id];
    const before = where(sim), homeKeys = inside(sim).key.filter((k) => k.startsWith(`${ids[1]}:`));
    expect(homeKeys.length).toBeGreaterThan(0);
    const left = bs.filter((_, k) => k !== office && k !== home);
    sim.setWorld(toWorld(net, left));
    const after = where(sim);
    for (const k of homeKeys) expect(after.has(k)).toBe(false);
    expect(sim.n).toBe(before.size - homeKeys.length);
    expect(sim.buildings.map((b) => b.id)).not.toContain(ids[0]);
    expectConsistent(sim, left.length);
    // (each vehicle still drives where it did, unless it was going there)
    const S = inside(sim);
    for (let i = 0; i < sim.n; i++) if (sim.state[i] === DRIVING) expect(after.get(S.key[i])!.left).toEqual(before.get(S.key[i])!.left);
    for (let k = 0; k < 800; k++) sim.step();
    expectConsistent(sim, left.length);
  });

  it('riders stay on board and at their stops when something is built', () => {
    // (a tower with hardly any parking: a good bus is the way to get there)
    const net = new RoadNetwork();
    net.addRoad(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'avenue', 0);
    net.addRoad(straight({ x: 300, y: 0 }, { x: 300, y: 400 }), 'street', 0);
    const bs: Building[] = [];
    for (let k = 0; k < 24; k++) bs.push(planBuilding(net, 'house', net.nearestSeg({ x: 300, y: 200 }, 5)!.seg, 0.1 + (k % 12) * (0.8 / 12), k < 12 ? 1 : -1, k));
    const hit = net.nearestSeg({ x: 520, y: 0 }, 5)!, tower = planBuilding(net, 'tower', hit.seg, hit.t, 1, 3);
    tower.spaces = tower.spaces.filter((sp) => !sp.hidden).slice(0, 12);
    bs.push(tower);
    const routes: SimRoute[] = [{ id: 7, buses: 2, stops: [{ x: 303, y: 360 }, { x: 303, y: 180 }, { x: 330, y: 3 }, { x: 520, y: 3 }] }];
    const world = () => ({ ...toWorld(net, bs), routes });
    const sim = new TrafficSim();
    sim.walking = false;
    sim.setWorld(world());
    sim.gameTime = 6.5 * 3600;
    for (let k = 0; k < 8000 && !(sim.lineLoads().onBoard[0] > 0); k++) sim.step();
    const loads = sim.lineLoads(), S = inside(sim), bus = S.key.findIndex((k) => k.startsWith('bus:')), name = (p: number) => S.key[p];
    expect(loads.onBoard[0]).toBeGreaterThan(0);
    const pax = S.busPax.map((list) => list.map(name)), wait = S.lines[0].waiting.map((w) => w.map(name)), driving = sim.state[bus];
    // A house: everyone after the new building's people are renumbered.
    bs.push(planBuilding(net, 'house', net.nearestSeg({ x: 100, y: 0 }, 5)!.seg, 0.2, 1, 901));
    sim.setWorld(world());
    expect(S.busPax.map((list) => list.map(name))).toEqual(pax);
    expect(S.lines[0].waiting.map((w) => w.map(name))).toEqual(wait);
    // A road somewhere else.
    net.addRoad(straight({ x: 3000, y: 3000 }, { x: 3200, y: 3000 }), 'street', 0);
    sim.setWorld(world());
    expect(S.busPax.map((list) => list.map(name))).toEqual(pax);
    expect(S.lines[0].waiting.map((w) => w.map(name))).toEqual(wait);
    expect(sim.state[S.key.findIndex((k) => k.startsWith('bus:'))]).toBe(driving);
    expectConsistent(sim, bs.length);
    for (let k = 0; k < 400; k++) sim.step();
    expectConsistent(sim, bs.length);
  });

  it('keeps trips and last trip times, which only a day ending should clear', () => {
    const { net, bs } = town();
    const sim = rushHour(() => toWorld(net, bs));
    for (let k = 0; k < 4000 && !sim.homeTrips().size; k++) sim.step();
    const trips = sim.homeTrips();
    expect(trips.size).toBeGreaterThan(0);
    bs.push(planBuilding(net, 'house', [...net.segs.values()][3], 0.5, 1, 902));
    sim.setWorld(toWorld(net, bs));
    expect(sim.homeTrips()).toEqual(trips);
  });
});

/** A lane graph as data: everything in it but its functions. */
function plain(g: LaneGraph) {
  return {
    pieces: g.pieces.map((p) => ({ ...p, x: Array.from(p.x), y: Array.from(p.y), h: Array.from(p.h) })),
    edges: g.edges, segEdges: [...g.segEdges], junctions: g.junctions,
    shapes: [...g.shapes].map(([id, s]) => ({ id, t0: s.t0, t1: s.t1, full: s.full, curve: s.curve, width: s.width, shift: s.shift, taper: s.taper, grow: s.grow, sig: s.sig, seg: s.seg, at: s.heightAt(0.5) })),
  };
}

describe('the lane graph after an edit', () => {
  it('comes out exactly as if it were built whole, edit after edit', () => {
    const { net } = town(0);
    net.addRoad(straight({ x: -600, y: 300 }, { x: 1400, y: 300 }), 'highway', 1);
    net.addRoad(straight({ x: 0, y: 1000 }, { x: 800, y: 1000 }), 'avenue', 0);
    const segAt = (x: number, y: number) => net.nearestSeg({ x, y }, 10)!.seg.id;
    const edits: (() => void)[] = [
      () => { net.addRoad(straight({ x: 100, y: 100 }, { x: 300, y: 100 }), 'street', 0); }, // (across a street: cuts it, and makes a junction)
      () => { net.addRoad(straight({ x: 3000, y: 3000 }, { x: 3200, y: 3000 }), 'street', 0); }, // (nowhere near anything)
      () => net.removeSeg(segAt(100, 400)),
      () => net.setLanes(segAt(100, 800), 3),
      () => net.setLanes(segAt(400, 1000), 2),
      () => { net.addRoad(straight({ x: 200, y: 1000 }, { x: 200, y: 1200 }), 'avenue', 0); }, // (a T onto the avenue)
      () => { net.splitSeg(segAt(400, 1000), 0.5); },
      () => net.removeSeg(segAt(-400, 300)), // (the highway's end moves: its U-turn, if any)
      () => { net.addRoad(straight({ x: 1000, y: 0 }, { x: 1000, y: 300 }), 'street', 0); },
      () => net.removeSeg(segAt(1000, 100)),
    ];
    forgetLaneGraph();
    buildLaneGraph(net.snapshot());
    for (const edit of edits) {
      edit();
      const snap = net.snapshot();
      const quick = plain(buildLaneGraph(snap));
      forgetLaneGraph();
      const whole = plain(buildLaneGraph(snap));
      expect(quick).toEqual(whole);
      // (and on from the last whole one, so the next edit builds on a quick one: built twice, the second is all reused)
      expect(plain(buildLaneGraph(net.snapshot()))).toEqual(whole);
    }
  });

  it('a change at one end of a bridge reaches every piece of it, however many', () => {
    // (a bridge is one deck, however many pieces: its height at any piece follows from the length of the whole run)
    const net = new RoadNetwork();
    const piece = (x0: number, x1: number, bridge = true) => { for (const id of net.addRoad(straight({ x: x0, y: 0 }, { x: x1, y: 0 }), 'avenue', 1)) if (bridge) net.segs.get(id)!.bridge = 'truss'; };
    for (let k = 0; k < 6; k++) piece(k * 200, (k + 1) * 200);
    // (a road meeting the deck half way, at the deck's height)
    net.addRoad(straight({ x: 600, y: -300 }, { x: 600, y: 0 }), 'street', 1);
    const same = () => {
      const snap = net.snapshot(), quick = plain(buildLaneGraph(snap));
      forgetLaneGraph();
      expect(quick).toEqual(plain(buildLaneGraph(snap)));
    };
    forgetLaneGraph();
    buildLaneGraph(net.snapshot());
    // Longer at one end: every piece's place in the run has changed.
    piece(1200, 1400);
    same();
    // Shorter at the other.
    net.removeSeg(net.nearestSeg({ x: 100, y: 0 }, 10)!.seg.id);
    same();
    // No longer a bridge at one end.
    net.removeSeg(net.nearestSeg({ x: 1300, y: 0 }, 10)!.seg.id);
    piece(1200, 1400, false);
    same();
    // Cut in two, by a road joining half way.
    net.splitSeg(net.nearestSeg({ x: 700, y: 0 }, 10)!.seg.id, 0.5);
    same();
  });

  it('the calmed road gets its new speed, though its shape has not changed', () => {
    const { net } = town(0);
    buildLaneGraph(net.snapshot());
    const snap = net.snapshot();
    snap.segs[0].calm = true;
    const quick = plain(buildLaneGraph(snap));
    forgetLaneGraph();
    expect(quick).toEqual(plain(buildLaneGraph(snap)));
  });
});
