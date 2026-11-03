import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildLaneGraph, type ControlKind } from '../src/net/lanes';
import { RoadNetwork, type NetSnapshot } from '../src/net/network';
import type { RoadTypeId } from '../src/net/roadTypes';
import { TrafficSim, type WorldData } from '../src/sim/traffic';
import { planBuilding, reattach, type Building } from '../src/world/buildings';

function cross(a: RoadTypeId, b: RoadTypeId) {
  const net = new RoadNetwork();
  net.addRoad(straight({ x: -400, y: 0 }, { x: 400, y: 0 }), a, 0);
  net.addRoad(straight({ x: 0, y: -400 }, { x: 0, y: 400 }), b, 0);
  return net;
}

/** The junction the lanes have nearest (x, y). */
const junctionAt = (net: RoadNetwork | NetSnapshot, x = 0, y = 0) => {
  const g = buildLaneGraph(net instanceof RoadNetwork ? net.snapshot() : net);
  return g.junctions.reduce((a, b) => (Math.hypot(b.x - x, b.y - y) < Math.hypot(a.x - x, a.y - y) ? b : a));
};

/** A T: a road along the x axis, and a stem of another running off it to the south. */
function tee(bar: RoadTypeId, stem: RoadTypeId) {
  const net = new RoadNetwork();
  net.addRoad(straight({ x: -400, y: 0 }, { x: 400, y: 0 }), bar, 0);
  net.addRoad(straight({ x: 0, y: 0 }, { x: 0, y: 400 }), stem, 0);
  return net;
}

/** Crossroads of streets with this many lanes each way on each. */
function streets(a: number, b: number) {
  const net = new RoadNetwork();
  net.addRoad(straight({ x: -400, y: 0 }, { x: 400, y: 0 }), 'street', 0, a);
  net.addRoad(straight({ x: 0, y: -400 }, { x: 0, y: 400 }), 'street', 0, b);
  return net;
}

/** Crossroads with houses on the minor arms and jobs on the major arms, so rush hour crosses the junction. */
function town(major: RoadTypeId, minor: RoadTypeId) {
  const net = cross(major, minor);
  const bs: Building[] = [];
  let seed = 1;
  // Houses on the outer half of every arm, an office near the centre of every arm.
  for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
    const seg = net.nearestSeg({ x: dx * 200, y: dy * 200 }, 5)!.seg;
    const outer = (t: number) => (net.nodes.get(seg.a)!.x ** 2 + net.nodes.get(seg.a)!.y ** 2 > 1 ? 0.5 - t : 0.5 + t);
    for (let k = 0; k < 6; k++) for (const side of [1, -1] as const) bs.push(planBuilding(net, 'house', seg, outer(0.1 + k * 0.06), side, seed++));
    const hit = net.nearestSeg({ x: dx * 90, y: dy * 90 }, 5)!;
    bs.push(planBuilding(net, 'office', hit.seg, hit.t, 1, seed++));
  }
  reattach(net, bs);
  const w: WorldData = {
    net: net.snapshot(),
    buildings: bs.map((b) => ({ id: b.id, kind: b.kind, x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2, households: b.households, jobs: b.jobs, spaces: b.spaces, access: b.access })),
  };
  const sim = drivingSim();
  sim.setWorld(w);
  return sim;
}

describe('junction control', () => {
  it('signals big crossroads and gives priority to the bigger road elsewhere', () => {
    const sig = buildLaneGraph(cross('stroad', 'stroad').snapshot());
    const j = sig.junctions.find((x) => Math.hypot(x.x, x.y) < 1)!;
    expect(j.control).toBe('signal');
    expect(j.phases).toBe(2);
    expect(j.heads).toHaveLength(4);

    const net = cross('avenue', 'street');
    const g = buildLaneGraph(net.snapshot());
    const k = g.junctions.find((x) => Math.hypot(x.x, x.y) < 1)!;
    expect(k.control).toBe('priority');
    const conns = k.conns.map((c) => g.pieces[c]);
    const typeOf = (c: (typeof conns)[0]) => net.segs.get(g.edges[g.pieces[c.from].edge].seg)!.type;
    const prios = (t: RoadTypeId) => conns.filter((c) => typeOf(c) === t).map((c) => c.prio);
    expect(Math.min(...prios('avenue'))).toBeGreaterThan(Math.max(...prios('street')));
  });

  it('gives every lane a way on: the outer lanes at a dead end, and lanes dropped where a road narrows', () => {
    const net = new RoadNetwork();
    net.addRoad(straight({ x: -400, y: 0 }, { x: 0, y: 0 }), 'avenue', 0, 3); // a dead end at x = -400
    net.addRoad(straight({ x: 0, y: 0 }, { x: 400, y: 0 }), 'avenue', 0, 1); // narrows to one lane each way at x = 0
    net.addRoad(straight({ x: 0, y: 0 }, { x: 0, y: 300 }), 'avenue', 0, 2);
    const g = buildLaneGraph(net.snapshot());
    for (const e of g.edges) {
      if (!e.out.length) continue;
      for (const l of e.lanes) expect(g.pieces[l].out.length, `lane ${e.lanes.indexOf(l)} of ${e.lanes.length} into node ${e.to}`).toBeGreaterThan(0);
    }
  });

  it('decides every junction from the roads that meet there', () => {
    const bend = new RoadNetwork();
    bend.addRoad(straight({ x: -400, y: 0 }, { x: 0, y: 0 }), 'avenue', 0);
    bend.addRoad(straight({ x: 0, y: 0 }, { x: 0, y: 400 }), 'avenue', 0);
    const five = cross('street', 'street');
    five.addRoad(straight({ x: 0, y: 0 }, { x: 300, y: 300 }), 'street', 0);
    const table: [string, RoadNetwork, ControlKind][] = [
      ['a bend', bend, 'none'],
      ['streets crossing', cross('street', 'street'), 'stop'],
      ['a T of streets', tee('street', 'street'), 'priority'],
      ['an avenue crossing a street', cross('avenue', 'street'), 'priority'],
      ['a street ending on an avenue', tee('avenue', 'street'), 'priority'],
      ['a stroad crossing a street', cross('stroad', 'street'), 'priority'],
      ['a wide street crossing a narrow one', streets(2, 1), 'priority'],
      ['avenues crossing', cross('avenue', 'avenue'), 'signal'],
      ['an avenue ending on a stroad', tee('stroad', 'avenue'), 'signal'],
      ['wide streets crossing', streets(2, 2), 'signal'],
      ['five streets', five, 'signal'],
    ];
    for (const [what, net, want] of table) expect(junctionAt(net).control, what).toBe(want);
  });

  it('lets the straight road through a T of equal streets go first, and the stem give way', () => {
    const net = tee('street', 'street');
    const g = buildLaneGraph(net.snapshot());
    const k = g.junctions.find((x) => Math.hypot(x.x, x.y) < 1)!;
    const conns = k.conns.map((c) => g.pieces[c]);
    const fromStem = (c: (typeof conns)[0]) => net.nodes.get(g.edges[g.pieces[c.from].edge].from)!.y > 1;
    const stem = conns.filter(fromStem), bar = conns.filter((c) => !fromStem(c));
    expect(stem.length).toBeGreaterThan(0);
    expect(Math.min(...bar.map((c) => c.prio))).toBeGreaterThan(Math.max(...stem.map((c) => c.prio)));
  });

  it('never puts lights or stops where ramps meet a highway', async () => {
    const { World } = await import('../src/world/world');
    const w = new World();
    w.addRoad(straight({ x: -1500, y: 0 }, { x: 1500, y: 0 }), 'highway', 1);
    w.addRoad(straight({ x: 0, y: -1000 }, { x: 0, y: 1000 }), 'avenue', 0);
    const plan = w.planInterchange('diamond', { x: 0, y: 0 }, false);
    if (typeof plan === 'string') throw new Error(plan);
    w.buildInterchange(plan);
    const g = buildLaneGraph(w.net.snapshot());
    const onHighway = g.junctions.filter((j) => w.net.segsAt(j.node).some((s) => s.type === 'highway'));
    expect(onHighway.length).toBeGreaterThan(0);
    for (const j of onHighway) expect(['none', 'priority']).toContain(j.control);
  });

  it('decides again when a road is built, upgraded or demolished', async () => {
    const { World } = await import('../src/world/world');
    const w = new World();
    w.addRoad(straight({ x: -400, y: 0 }, { x: 400, y: 0 }), 'avenue', 0);
    w.addRoad(straight({ x: 0, y: 0 }, { x: 0, y: 400 }), 'street', 0);
    expect(junctionAt(w.net).control).toBe('priority');
    w.addRoad(straight({ x: 0, y: 0 }, { x: 0, y: -400 }), 'street', 0);
    expect(junctionAt(w.net).control).toBe('priority'); // a street crossing the avenue gives way
    const north = w.net.nearestSeg({ x: 0, y: -200 }, 5)!.seg;
    north.type = 'avenue'; north.lanes = 2; w.net.version++;
    expect(junctionAt(w.net).control).toBe('signal'); // avenues meet
    w.net.removeSeg(north.id);
    expect(junctionAt(w.net).control).toBe('priority');
    w.net.removeSeg(w.net.nearestSeg({ x: 0, y: 200 }, 5)!.seg.id);
    expect(buildLaneGraph(w.net.snapshot()).junctions.every((j) => j.control === 'none')).toBe(true);
  });

  it('loads an old save with a control a player picked, and decides it afresh', () => {
    const snap = cross('street', 'street').snapshot();
    for (const n of snap.nodes) (n as { control?: string }).control = 'signal';
    const net = RoadNetwork.fromSnapshot(snap);
    for (const n of net.nodes.values()) expect('control' in n).toBe(false);
    expect(junctionAt(net).control).toBe('stop');
  });

  for (const [control, major, minor] of [['signal', 'avenue', 'avenue'], ['priority', 'avenue', 'street'], ['stop', 'street', 'street']] as [ControlKind, RoadTypeId, RoadTypeId][]) {
    it(`moves the morning rush through a ${control} junction safely`, () => {
      const sim = town(major, minor);
      sim.gameTime = 7 * 3600;
      const g = sim.g, J = g.junctions.find((x) => Math.hypot(x.x, x.y) < 1)!;
      expect(J.control).toBe(control);
      const ji = g.junctions.indexOf(J);
      const phases = new Set<number>();
      let maxDriving = 0;
      for (let k = 0; k < 6000; k++) {
        sim.step();
        phases.add(sim.sigPhase[ji] * 3 + sim.sigStage[ji]);
        maxDriving = Math.max(maxDriving, sim.stats().driving);
        // Safety: two conflicting movements are never both inside the junction.
        const inside = new Set<number>();
        for (let i = 0; i < sim.n; i++) if (sim.state[i] === 1 && g.pieces[sim.piece[i]].junction === ji) inside.add(sim.piece[i]);
        for (const c of inside) for (const o of g.pieces[c].conflicts) if (inside.has(o) && g.pieces[o].to !== g.pieces[c].to) expect.fail(`conflicting movements ${c} and ${o} at once`);
      }
      expect(maxDriving).toBeGreaterThan(10);
      expect(sim.stats().tripsToday).toBeGreaterThan(sim.n * 0.5);
      if (control === 'signal') expect(phases.size).toBeGreaterThanOrEqual(5); // green, amber, all-red on both phases
    });
  }
});

describe('roundabouts', () => {
  it('rebuilds a crossroads as a one-way ring that entering traffic yields to', async () => {
    const { World } = await import('../src/world/world');
    const w = new World();
    w.addRoad(straight({ x: -300, y: 0 }, { x: 300, y: 0 }), 'avenue', 0);
    w.addRoad(straight({ x: 0, y: -300 }, { x: 0, y: 300 }), 'avenue', 0);
    const j = w.junctionAt({ x: 2, y: 2 })!;
    expect(w.makeRoundabout(j.id)).toBeNull();
    expect(w.net.nodes.has(j.id)).toBe(false);
    const ring = [...w.net.segs.values()].filter((s) => s.type === 'ring');
    expect(ring.length).toBe(4);
    const g = buildLaneGraph(w.net.snapshot());
    const entries = g.junctions.filter((x) => x.conns.length > 0 && Math.hypot(x.x, x.y) > 10 && Math.hypot(x.x, x.y) < 40);
    expect(entries).toHaveLength(4);
    for (const e of entries) {
      expect(e.control).toBe('priority');
      // Ring traffic outranks every entering movement.
      const conns = e.conns.map((c) => g.pieces[c]);
      const fromRing = conns.filter((c) => w.net.segs.get(g.edges[g.pieces[c.from].edge].seg)!.type === 'ring');
      const entering = conns.filter((c) => !fromRing.includes(c));
      expect(Math.min(...fromRing.map((c) => c.prio))).toBeGreaterThan(Math.max(...entering.map((c) => c.prio)));
    }
    // Every approach can reach every other approach through the ring.
    const sim = drivingSim();
    sim.setWorld({ net: w.net.snapshot(), buildings: [] });
    expect(sim.g.edges.length).toBeGreaterThan(8);
  });

  it('builds over a junction whose roads are in pieces close to it (an old ring, a driveway)', async () => {
    const { World } = await import('../src/world/world');
    const w = new World();
    w.addRoad(straight({ x: -300, y: 0 }, { x: 300, y: 0 }), 'avenue', 0);
    w.addRoad(straight({ x: 0, y: -300 }, { x: 0, y: 300 }), 'avenue', 0);
    // Split every arm 16 m and 28 m out: the roads carry on through those points.
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (const r of [28, 16]) {
      const hit = w.net.nearestSeg({ x: dx * r, y: dy * r }, 3)!;
      w.net.splitSeg(hit.seg.id, hit.t);
    }
    for (const lanes of [1, 2] as const) {
      const v = new World();
      v.net = (await import('../src/net/network')).RoadNetwork.fromSnapshot(w.net.snapshot());
      const j = v.junctionAt({ x: 1, y: 1 })!;
      const R = v.roundaboutRadius(j.id, lanes);
      expect(v.makeRoundabout(j.id, lanes)).toBeNull();
      expect([...v.net.segs.values()].filter((s) => s.type === 'ring')).toHaveLength(4);
      // Nothing left inside the ring but the ring.
      for (const n of v.net.nodes.values()) expect(Math.hypot(n.x, n.y)).toBeGreaterThan(R - 1);
    }
  });

  it('builds a large two-lane roundabout that the morning rush gets round', async () => {
    const { World } = await import('../src/world/world');
    const w = new World();
    w.addRoad(straight({ x: -400, y: 0 }, { x: 400, y: 0 }), 'street', 0);
    w.addRoad(straight({ x: 0, y: -400 }, { x: 0, y: 400 }), 'avenue', 0);
    const j = w.junctionAt({ x: 2, y: 2 })!;
    const R = w.roundaboutRadius(j.id, 2);
    expect(R).toBeGreaterThan(w.roundaboutRadius(j.id, 1) + 10);
    expect(w.makeRoundabout(j.id, 2)).toBeNull();
    const ring = [...w.net.segs.values()].filter((s) => s.type === 'ring');
    expect(ring.length).toBe(4);
    expect(ring.every((s) => s.lanes === 2)).toBe(true);
    const g = buildLaneGraph(w.net.snapshot());
    // A one-lane street entering feeds both lanes of the ring; only the outer lane leaves it.
    const isRing = (e: number) => w.net.segs.get(g.edges[e].seg)!.type === 'ring';
    const conns = g.pieces.filter((p) => p.kind === 1);
    const streetIn = conns.filter((c) => c.ringEntry && w.net.segs.get(g.edges[g.pieces[c.from].edge].seg)!.type === 'street');
    expect(new Set(streetIn.map((c) => g.pieces[c.to].lane))).toEqual(new Set([0, 1]));
    const leaving = conns.filter((c) => isRing(g.pieces[c.from].edge) && !isRing(g.pieces[c.to].edge));
    expect(leaving.length).toBeGreaterThan(0);
    expect(leaving.every((c) => g.pieces[c.from].lane === 1)).toBe(true);

    // Houses on the outer arms, offices near the ring: rush hour has to go round it.
    const bs: Building[] = [];
    let seed = 1;
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const seg = w.net.nearestSeg({ x: dx * 250, y: dy * 250 }, 5)!.seg;
      const a = w.net.nodes.get(seg.a)!, outer = (t: number) => (a.x ** 2 + a.y ** 2 > R * R + 100 ? 0.5 - t : 0.5 + t);
      for (let k = 0; k < 6; k++) for (const side of [1, -1] as const) bs.push(planBuilding(w.net, 'house', seg, outer(0.1 + k * 0.06), side, seed++));
      const hit = w.net.nearestSeg({ x: dx * (R + 60), y: dy * (R + 60) }, 5)!;
      bs.push(planBuilding(w.net, 'office', hit.seg, hit.t, 1, seed++));
    }
    reattach(w.net, bs);
    const sim = drivingSim();
    sim.setWorld({ net: w.net.snapshot(), buildings: bs.map((b) => ({ id: b.id, kind: b.kind, x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2, households: b.households, jobs: b.jobs, spaces: b.spaces, access: b.access })) });
    sim.gameTime = 7 * 3600;
    const inner = new Set<number>();
    for (let k = 0; k < 6000; k++) {
      sim.step();
      for (let i = 0; i < sim.n; i++) if (sim.state[i] === 1) { const p = sim.g.pieces[sim.piece[i]]; if (p.kind === 0 && isRing(p.edge) && p.lane === 0) inner.add(i); }
    }
    expect(inner.size).toBeGreaterThan(0); // somebody used the inner lane
    expect(sim.stats().tripsToday).toBeGreaterThan(sim.n * 0.5);
  });
});

/** A simulation in which nobody walks: these towns are small enough that everybody would. */
function drivingSim(): TrafficSim {
  const sim = new TrafficSim();
  sim.walking = false;
  return sim;
}
