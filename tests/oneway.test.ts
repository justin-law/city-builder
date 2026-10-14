import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildLaneGraph } from '../src/net/lanes';
import { TrafficSim } from '../src/sim/traffic';
import { planBuilding, reattach, type Building } from '../src/world/buildings';
import { World } from '../src/world/world';

/** A ladder: two long avenues joined by two streets, so a one-way street has a way in and out. */
function ladder() {
  const w = new World();
  w.addRoad(straight({ x: -400, y: 0 }, { x: 400, y: 0 }), 'avenue', 0);
  w.addRoad(straight({ x: -400, y: 300 }, { x: 400, y: 300 }), 'avenue', 0);
  w.addRoad(straight({ x: -200, y: 0 }, { x: -200, y: 300 }), 'street', 0);
  w.addRoad(straight({ x: 200, y: 0 }, { x: 200, y: 300 }), 'street', 0);
  return w;
}

describe('one-way roads', () => {
  it('cycles a road one-way, turned round, and two-way again, all its lanes going one way', () => {
    const w = ladder();
    const hit = w.net.nearestSeg({ x: 200, y: 150 }, 5)!;
    // Split it, as a driveway or a later road would: the whole street still changes together.
    w.net.splitSeg(hit.seg.id, 0.4);
    const pieces = () => [...w.net.segs.values()].filter((s) => s.type === 'street' && Math.abs(w.net.pointAt(s, 0.5).x - 200) < 1);
    expect(pieces()).toHaveLength(2);
    const one = pieces()[0];

    const r1 = w.cycleOneWay(one.id);
    expect('text' in r1).toBe(true);
    expect(pieces().every((s) => s.oneWay)).toBe(true);
    let g = buildLaneGraph(w.net.snapshot());
    for (const s of pieces()) {
      const [f, b] = g.segEdges.get(s.id)!;
      expect([f, b].filter((e) => e >= 0)).toHaveLength(1);
      expect(g.edges[f >= 0 ? f : b].lanes).toHaveLength(2); // a street's one lane each way: two lanes one way
    }
    // Every piece runs the same way down the street.
    const dirY = (s: (typeof pieces extends () => (infer T)[] ? T : never)) => {
      const a = w.net.nodes.get(s.a)!, b = w.net.nodes.get(s.b)!;
      return Math.sign((b.y - a.y) * s.oneWay!);
    };
    expect(new Set(pieces().map(dirY)).size).toBe(1);
    const before = dirY(pieces()[0]);

    w.cycleOneWay(one.id);
    expect(dirY(pieces()[0])).toBe(-before);
    g = buildLaneGraph(w.net.snapshot());
    expect(g.edges.filter((e) => pieces().some((s) => s.id === e.seg))).toHaveLength(2);

    w.cycleOneWay(one.id);
    expect(pieces().every((s) => !s.oneWay)).toBe(true);
    expect(w.cycleOneWay(w.net.nearestSeg({ x: 0, y: 0 }, 5)!.seg.id)).toHaveProperty('text'); // between two junctions
  });

  it('refuses dead ends and roads that are one-way already, and undoes', () => {
    const w = ladder();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 0, y: -200 }), 'street', 0);
    const dead = w.net.nearestSeg({ x: 0, y: -100 }, 5)!.seg;
    expect(w.cycleOneWay(dead.id)).toHaveProperty('error');
    const st = w.net.nearestSeg({ x: -200, y: 150 }, 5)!.seg;
    const r = w.cycleOneWay(st.id);
    if (!('undo' in r)) throw new Error('expected a change');
    expect(st.oneWay).toBe(1);
    expect(r.undo()).toBeNull();
    expect(st.oneWay).toBeUndefined();
  });

  it('lets people drive to and from homes on a one-way street, both ways round', () => {
    for (const turns of [1, 2]) {
      const w = ladder();
      const st = w.net.nearestSeg({ x: 200, y: 150 }, 5)!.seg;
      for (let k = 0; k < turns; k++) w.cycleOneWay(st.id);
      const bs: Building[] = [];
      let seed = 1;
      for (let k = 0; k < 5; k++) for (const side of [1, -1] as const) bs.push(planBuilding(w.net, 'house', w.net.segs.get(st.id)!, 0.2 + k * 0.14, side, seed++));
      for (const x of [-300, 0, 300]) {
        const h = w.net.nearestSeg({ x, y: 0 }, 5)!;
        bs.push(planBuilding(w.net, 'office', h.seg, h.t, 1, seed++));
      }
      reattach(w.net, bs);
      const sim = new TrafficSim();
      sim.walking = false;
      sim.setWorld({ net: w.net.snapshot(), buildings: bs.map((b) => ({ id: b.id, kind: b.kind, x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2, households: b.households, jobs: b.jobs, spaces: b.spaces, access: b.access })) });
      sim.gameTime = 7 * 3600;
      for (let k = 0; k < 5000; k++) sim.step();
      expect(sim.stats().tripsToday).toBeGreaterThan(sim.nPeople * 0.6);
      // Nobody drove the wrong way: every car on the street is on its one edge.
      const g = sim.g, [f, b] = g.segEdges.get(st.id)!;
      expect((turns === 1 ? b : f)).toBe(-1);
    }
  });
});
