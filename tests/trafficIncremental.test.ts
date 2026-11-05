import { describe, expect, it } from 'vitest';
import { toWorld } from './helpers';
import { straight } from '../src/net/geometry';
import { projectOnPiece, type LaneGraph } from '../src/net/lanes';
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

