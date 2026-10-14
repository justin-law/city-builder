import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildLaneGraph } from '../src/net/lanes';
import { RoadNetwork } from '../src/net/network';

describe('road network editing', () => {
  it('adds a straight road with two nodes', () => {
    const n = new RoadNetwork();
    const ids = n.addRoad(straight({ x: 0, y: 0 }, { x: 200, y: 0 }), 'street', 0);
    expect(ids).toHaveLength(1);
    expect(n.nodes.size).toBe(2);
  });

  it('snaps to existing nodes and splits segments', () => {
    const n = new RoadNetwork();
    n.addRoad(straight({ x: 0, y: 0 }, { x: 200, y: 0 }), 'street', 0);
    n.addRoad(straight({ x: 200.5, y: 1 }, { x: 200, y: 150 }), 'street', 0); // snaps to the end node
    expect(n.nodes.size).toBe(3);
    n.addRoad(straight({ x: 100, y: 0.5 }, { x: 100, y: -150 }), 'street', 0); // T-junction mid-segment
    expect(n.nodes.size).toBe(5);
    expect(n.segs.size).toBe(4);
  });

  it('creates a junction where roads cross at the same height', () => {
    const n = new RoadNetwork();
    n.addRoad(straight({ x: -100, y: 0 }, { x: 100, y: 0 }), 'avenue', 0);
    n.addRoad(straight({ x: 0, y: -100 }, { x: 0, y: 100 }), 'avenue', 0);
    expect(n.nodes.size).toBe(5);
    expect(n.segs.size).toBe(4);
    const centre = n.nearestNode({ x: 0, y: 0 }, 2)!;
    expect(n.segsAt(centre.id)).toHaveLength(4);
  });

  it('passes over roads at a different elevation', () => {
    const n = new RoadNetwork();
    n.addRoad(straight({ x: -100, y: 0 }, { x: 100, y: 0 }), 'avenue', 0);
    n.addRoad(straight({ x: 0, y: -100 }, { x: 0, y: 100 }), 'highway', 1);
    expect(n.segs.size).toBe(2);
  });

  it('removes segments and orphaned nodes', () => {
    const n = new RoadNetwork();
    const [id] = n.addRoad(straight({ x: 0, y: 0 }, { x: 100, y: 0 }), 'street', 0);
    n.removeSeg(id);
    expect(n.nodes.size).toBe(0);
  });
});

describe('lane graph', () => {
  it('gives two-way roads two directed edges and one-way roads one', () => {
    const n = new RoadNetwork();
    n.addRoad(straight({ x: 0, y: 0 }, { x: 200, y: 0 }), 'avenue', 0);
    n.addRoad(straight({ x: 0, y: 50 }, { x: 200, y: 50 }), 'highway', 1);
    const g = buildLaneGraph(n.snapshot());
    expect(g.edges).toHaveLength(3);
    const hw = g.edges.find((e) => e.lanes.length === 3)!;
    expect(hw.lanes).toHaveLength(3);
  });

  it('connects every movement at a crossroads, with conflicts between crossing paths', () => {
    const n = new RoadNetwork();
    n.addRoad(straight({ x: -100, y: 0 }, { x: 100, y: 0 }), 'street', 0);
    n.addRoad(straight({ x: 0, y: -100 }, { x: 0, y: 100 }), 'street', 0);
    const g = buildLaneGraph(n.snapshot());
    const conns = g.pieces.filter((p) => p.kind === 1);
    // 4 approaches × 3 movements, plus U-turns at the 4 dead ends
    expect(conns.length).toBe(16);
    const centreConns = conns.filter((c) => Math.hypot(c.x[0], c.y[0]) < 20);
    expect(centreConns.length).toBe(12);
    expect(centreConns.some((c) => c.conflicts.length > 0)).toBe(true);
    // every edge into the centre can reach the three other directions
    for (const e of g.edges) if (Math.hypot(e.ex, e.ey) < 20) expect(e.out).toHaveLength(3);
  });

  it('lets cars U-turn at dead ends', () => {
    const n = new RoadNetwork();
    n.addRoad(straight({ x: 0, y: 0 }, { x: 100, y: 0 }), 'street', 0);
    const g = buildLaneGraph(n.snapshot());
    expect(g.edges[0].out).toContain(1);
    expect(g.edges[1].out).toContain(0);
  });

  it('feeds an on-ramp into the outside highway lane', () => {
    const n = new RoadNetwork();
    n.addRoad(straight({ x: 0, y: 0 }, { x: 400, y: 0 }), 'highway', 1);
    const mid = n.splitSeg([...n.segs.keys()][0], 0.5);
    // ramp joining from the right side (south) of an eastbound highway
    n.addRoad(straight({ x: 50, y: -60 }, { x: mid.x, y: mid.y }), 'ramp', 0);
    const g = buildLaneGraph(n.snapshot());
    const ramp = g.edges.find((e) => e.lanes.length === 1)!;
    const conn = g.pieces[g.pieces[ramp.lanes[0]].out[0]];
    const target = g.pieces[conn.to];
    expect(target.lane).toBe(2); // outermost of three
  });
});

describe('ramps', () => {
  it('join an elevated highway from the ground and climb to it', () => {
    const n = new RoadNetwork();
    n.addRoad(straight({ x: 0, y: -300 }, { x: 0, y: 300 }), 'highway', 1);
    n.addRoad(straight({ x: -200, y: 0 }, { x: 200, y: 0 }), 'avenue', 0); // passes under
    expect(n.segs.size).toBe(2);
    n.addRoad(straight({ x: 1, y: -150 }, { x: 60, y: 0 }), 'ramp', 0);
    const top = n.nearestNode({ x: 0, y: -150 }, 3)!;
    expect(top.level).toBe(1);
    const g = buildLaneGraph(n.snapshot());
    const ramp = g.edges.find((e) => e.lanes.length === 1)!;
    const lane = g.pieces[ramp.lanes[0]];
    expect(lane.h[0]).toBeGreaterThan(7); // starts up on the viaduct
    expect(lane.h[lane.h.length - 1]).toBeLessThan(1); // ends at street level
  });
});

describe('highway extension', () => {
  it('joins each carriageway to its own direction when extending from an open end, even at an angle', async () => {
    const { World } = await import('../src/world/world');
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 400, y: 0 }), 'highway', 0);
    // Extend from (roughly) the end, bending off to the north-east.
    w.addRoad(straight({ x: 404, y: 3 }, { x: 700, y: 250 }), 'highway', 0);
    const deadEnds = [...w.net.nodes.values()].filter((n) => w.net.segsAt(n.id).length === 1);
    expect(deadEnds.length).toBe(4); // only the two far ends of the whole highway
    // Every joint node passes traffic straight through: one segment arrives, one departs.
    for (const n of w.net.nodes.values()) {
      const segs = w.net.segsAt(n.id);
      if (segs.length !== 2) continue;
      expect(segs.filter((s) => s.b === n.id).length).toBe(1);
    }
  });
});

describe('grade separation', () => {
  it('lifts a ground-level highway over the roads it crosses instead of making junctions, and an interchange fits there', async () => {
    const { World } = await import('../src/world/world');
    const w = new World();
    w.addRoad(straight({ x: -600, y: -400 }, { x: -600, y: 400 }), 'avenue', 0);
    const nodesBefore = w.net.nodes.size;
    w.addRoad(straight({ x: -950, y: 30 }, { x: -250, y: 30 }), 'highway', 0); // drawn at ground level, clear of the river
    // No junction with the avenue: each carriageway only adds nodes at its ends and its overpass split points.
    for (const n of w.net.nodes.values()) {
      const types = new Set(w.net.segsAt(n.id).map((s) => s.type));
      expect(types.has('highway') && types.has('avenue')).toBe(false);
    }
    expect(w.net.nodes.size).toBeGreaterThan(nodesBefore);
    expect([...w.net.segs.values()].filter((s) => s.type === 'highway' && s.bridge).length).toBe(2);
    const fit = w.fitInterchange('diamond', { x: -600, y: 30 }, false, 1);
    expect('plan' in fit).toBe(true);
  });
});

describe('height changes along a road', () => {
  it('a highway continued at another height stays one road and takes its time over the climb', async () => {
    const { World } = await import('../src/world/world');
    const { straight } = await import('../src/net/geometry');
    const w = new World(), at = { x: 2000, y: 200 }; // (dry land)
    w.addRoad(straight({ x: at.x - 200, y: at.y }, { x: at.x + 300, y: at.y }), 'highway', 1);
    w.addRoad(straight({ x: at.x + 300, y: at.y }, { x: at.x + 1000, y: at.y }), 'highway', 3); // two levels up
    w.addRoad(straight({ x: at.x + 1000, y: at.y }, { x: at.x + 1400, y: at.y }), 'highway', 0); // and down to the ground, in less room than it would like
    const net = w.net, hw = [...net.segs.values()];
    expect(hw.every((s) => Number.isFinite(net.nodes.get(s.a)!.level) && Number.isFinite(net.nodes.get(s.b)!.level))).toBe(true);
    // One road: only the two far ends of each carriageway are open.
    const degree = new Map<number, number>();
    for (const s of hw) for (const n of [s.a, s.b]) degree.set(n, (degree.get(n) ?? 0) + 1);
    expect([...degree.values()].filter((d) => d === 1)).toHaveLength(4);
    // The climb of two levels takes 320 m, not the whole 700 m piece and not a wall at its start.
    const up = hw.find((s) => net.nodes.get(s.a)!.level === 1 && net.nodes.get(s.b)!.level === 3)!;
    expect(Math.abs(net.nodes.get(up.b)!.x - net.nodes.get(up.a)!.x)).toBeCloseTo(320, -1);
    // Nowhere steeper than a car can climb, and no step where pieces meet.
    for (const s of hw) for (let k = 0; k < 20; k++) {
      const a = net.levelAt(s, k / 20), b = net.levelAt(s, (k + 1) / 20), len = Math.hypot(net.nodes.get(s.b)!.x - net.nodes.get(s.a)!.x, net.nodes.get(s.b)!.y - net.nodes.get(s.a)!.y) / 20;
      expect((Math.abs(b - a) * 8) / len).toBeLessThan(0.12);
    }
  });

  it('an open highway end is found from anywhere on it', async () => {
    const { World } = await import('../src/world/world');
    const { straight } = await import('../src/net/geometry');
    const w = new World(), at = { x: 2000, y: 200 };
    w.addRoad(straight({ x: at.x - 200, y: at.y }, { x: at.x + 300, y: at.y }), 'highway', 1);
    for (const off of [-10, 0, 10, 24, -24]) expect(w.highwayEnd({ x: at.x + 300, y: at.y + off }), `${off} m off the middle`).not.toBeNull();
    expect(w.highwayEnd({ x: at.x + 300, y: at.y + 40 })).toBeNull();
  });
});

describe('joining two highways end to end', () => {
  it('finds an end that has ramps on it, and a highway drawn between two ends joins both carriageways', async () => {
    const { World } = await import('../src/world/world');
    const { straight } = await import('../src/net/geometry');
    const { buildLaneGraph } = await import('../src/net/lanes');
    const w = new World(), y = 200;
    w.addRoad(straight({ x: 1400, y }, { x: 1900, y }), 'highway', 1);
    w.addRoad(straight({ x: 2200, y }, { x: 2700, y }), 'highway', 1);
    // A ramp leaving from the very end of one carriageway, as an interchange at a highway's end does.
    const end = w.highwayEnd({ x: 1900, y })!;
    w.net.addRoad(straight({ x: end.arrive.x, y: end.arrive.y }, { x: end.arrive.x + 60, y: end.arrive.y - 80 }), 'ramp', 1, 1, { levelEnd: 0 });
    expect(w.highwayEnd({ x: 1900, y })).not.toBeNull();
    w.addRoad(straight({ x: 1900, y }, { x: 2200, y }), 'highway', 1);
    const g = buildLaneGraph(w.net.snapshot());
    const edge = (x: number, east: boolean) => g.edges.find((e) => { const q = g.pieces[e.lanes[0]], n = q.x.length - 1; return (q.x[n] > q.x[0]) === east && Math.min(q.x[0], q.x[n]) <= x && Math.max(q.x[0], q.x[n]) >= x; })!.id;
    const reach = (from: number, to: number) => { const seen = new Set([from]), st = [from]; while (st.length) for (const o of g.edges[st.pop()!].out) if (!seen.has(o)) { seen.add(o); st.push(o); } return seen.has(to); };
    expect(reach(edge(1500, true), edge(2600, true))).toBe(true);
    expect(reach(edge(2600, false), edge(1500, false))).toBe(true);
  });
});

describe('roads that stop just short of each other', () => {
  it('are joined: a small gap by stretching the road, a longer one by a short piece', async () => {
    const { World } = await import('../src/world/world');
    const { closeGaps } = await import('../src/world/repair');
    const { straight } = await import('../src/net/geometry');
    const w = new World();
    w.net.addRoad(straight({ x: 0, y: 0 }, { x: 400, y: 0 }), 'street', 0);
    w.net.addRoad(straight({ x: 100, y: 7 }, { x: 100, y: 200 }), 'street', 0); // stops 7 m short of the first street's centre, just off its kerb
    w.net.addRoad(straight({ x: 300, y: 18 }, { x: 300, y: 200 }), 'street', 0); // 18 m short
    w.net.addRoad(straight({ x: 200, y: 60 }, { x: 200, y: 200 }), 'street', 0); // 60 m: a real dead end, left alone
    const deadEnds = () => [...w.net.nodes.values()].filter((n) => w.net.segsAt(n.id).length === 1 && n.y < 100).length;
    expect(deadEnds()).toBe(5); // three streets and the first one's two ends
    expect(closeGaps(w)).toBe(2);
    expect(deadEnds()).toBe(3);
    expect(closeGaps(w)).toBe(0);
  });
});
