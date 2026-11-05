import { describe, expect, it } from 'vitest';
import { toWorld } from './helpers';
import { straight } from '../src/net/geometry';
import { buildLaneGraph, forgetLaneGraph, projectOnPiece, type LaneGraph } from '../src/net/lanes';
import { RoadNetwork } from '../src/net/network';
import { TrafficSim } from '../src/sim/traffic';
import type { SimRoute } from '../src/sim/types';
import { planBuilding, type Building } from '../src/world/buildings';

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
