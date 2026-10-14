import { describe, expect, it } from 'vitest';
import { cubicLength, straight, type V2 } from '../src/net/geometry';
import { buildLaneGraph } from '../src/net/lanes';
import { RoadNetwork } from '../src/net/network';
import { mergeOverlaps } from '../src/world/overlaps';
import { World } from '../src/world/world';
import { drySite } from '../scripts/lab/scenarios';

describe('roads drawn on top of roads', () => {
  const o = drySite(), Q = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
  /** An avenue from -400 to 400 with a cross street at 0. */
  const town = () => {
    const w = new World();
    w.addRoad(straight(Q(-400, 0), Q(400, 0)), 'avenue', 0);
    w.addRoad(straight(Q(0, -200), Q(0, 200)), 'street', 0);
    return w;
  };
  const along = (w: World, y = 0) => [...w.net.segs.values()].filter((s) => { const m = w.net.pointAt(s, 0.5); return Math.abs(m.y - (o.y + y)) < 3; });

  it('builds nothing where the same road is already there', () => {
    const w = town(), before = w.net.segs.size;
    expect(w.newRoadShare(straight(Q(-400, 0), Q(0, 0)), 'avenue', 0)).toBe(0);
    expect(w.addRoad(straight(Q(-400, 0), Q(0, 0)), 'avenue', 0)).toEqual([]);
    expect(w.lastMerged).toBe(0);
    expect(w.net.segs.size).toBe(before);
  });

  it('merges a bigger road drawn over a smaller one: that stretch is upgraded', () => {
    const w = new World();
    w.addRoad(straight(Q(-400, 0), Q(400, 0)), 'street', 0);
    const st = [...w.net.segs.values()][0];
    st.zones = { l: 'res-low', r: 'commercial' };
    // An avenue drawn over the middle of it, 300 m of 800.
    const c = straight(Q(-150, 0), Q(150, 0));
    expect(w.newRoadShare(c, 'avenue', 0)).toBeCloseTo(1, 1); // (paid for: it is new avenue, all of it)
    expect(w.mergeShare(c, 'avenue', 0)).toBeCloseTo(1, 1);
    w.addRoad(c, 'avenue', 0);
    expect(w.lastMerged).toBeGreaterThan(280);
    const kinds = [...w.net.segs.values()].map((s) => ({ type: s.type, len: Math.round(cubicLength(w.net.cubic(s))), zones: s.zones })).sort((a, b) => a.len - b.len);
    expect(kinds.map((k) => k.type).sort()).toEqual(['avenue', 'street', 'street']);
    expect(kinds.find((k) => k.type === 'avenue')!.len).toBeCloseTo(300, -1);
    expect(kinds.every((k) => k.zones?.l === 'res-low' && k.zones?.r === 'commercial')).toBe(true); // (zoning kept)
    expect([...w.net.segs.values()].find((s) => s.type === 'avenue')!.lanes).toBe(2);
    // A street drawn back over the avenue just joins it: no downgrade.
    expect(w.mergeShare(c, 'street', 0)).toBe(0);
    expect(w.newRoadShare(c, 'street', 0)).toBe(0);
  });

  it('builds only the part off the road, joined to it where it leaves', () => {
    const w = town();
    // Along the avenue from the junction at 0 to 200, then off to the north-east.
    const share = w.newRoadShare(straight(Q(0, 0), Q(200, 0)), 'street', 0);
    expect(share).toBe(0);
    const c = { p0: Q(-300, 0), p1: Q(-150, 0), p2: Q(-60, 0), p3: Q(-40, 120) }; // runs along, then bends away
    const s = w.newRoadShare(c, 'street', 0);
    expect(s).toBeGreaterThan(0.2);
    expect(s).toBeLessThan(0.95);
    const ids = w.addRoad(c, 'street', 0);
    expect(ids.length).toBeGreaterThan(0);
    // No street lies along the avenue, and the new one joins it (a junction, not a road in the air).
    expect(along(w).every((x) => x.type === 'avenue')).toBe(true);
    const fresh = w.net.segs.get(ids[0])!;
    expect([fresh.a, fresh.b].some((n) => w.net.segsAt(n).some((x) => x.type === 'avenue'))).toBe(true);
    // Drivable both ways onto it.
    const g = buildLaneGraph(w.net.snapshot());
    expect(g.edges.filter((e) => e.seg === fresh.id).every((e) => e.out.length > 0)).toBe(true);
  });

  it('leaves alone a road drawn on from a dead end, across one, or beside one', () => {
    const w = town();
    expect(w.newRoadShare(straight(Q(400, 0), Q(700, 0)), 'stroad', 0)).toBe(1); // carrying straight on from the end
    expect(w.newRoadShare(straight(Q(-200, -300), Q(-200, 300)), 'street', 0)).toBe(1); // across
    expect(w.newRoadShare(straight(Q(-400, 40), Q(400, 40)), 'street', 0)).toBe(1); // a parallel street 40 m away
  });

  it('merges roads already on top of each other (old saves), keeping the wider and its connections', () => {
    const net = new RoadNetwork();
    net.addRoad(straight(Q(-300, 0), Q(300, 0)), 'stroad', 0);
    // A street drawn along it the old way: from one end to a point part way, then on beyond, with a side street joining part way.
    const a = net.nodes.get([...net.segs.values()][0].a)!;
    const mid = net.splitSeg([...net.segs.values()][0].id, 0.5);
    net.addRoad(straight({ x: a.x, y: a.y }, Q(-100, 0)), 'street', 0, 1, { freeEnd: true });
    const joint = net.nearestNode(Q(-100, 0), 1)!;
    net.addRoad(straight(Q(-100, 0), { x: mid.x, y: mid.y }), 'street', 0);
    net.addRoad(straight(Q(-100, 0), Q(-100, 200)), 'street', 0); // the side street, joined at the street's joint
    const zoned = [...net.segs.values()].find((s) => s.type === 'street' && net.pointAt(s, 0.5).y < o.y + 3)!;
    zoned.zones = { l: 'res-low', r: 'res-low' };
    expect(mergeOverlaps(net)).toBe(2);
    expect([...net.segs.values()].filter((s) => s.type === 'street')).toHaveLength(1); // only the side street is left
    const side = [...net.segs.values()].find((s) => s.type === 'street')!;
    const at = [side.a, side.b].map((n) => net.segsAt(n).map((s) => s.type).sort().join('+'));
    expect(at).toContain('street+stroad+stroad'); // joined into the stroad, not left hanging
    expect([...net.segs.values()].some((s) => s.type === 'stroad' && s.zones?.l === 'res-low')).toBe(true);
    expect(net.nodes.has(joint.id)).toBe(false);
    for (const s of net.segs.values()) expect(cubicLength(net.cubic(s))).toBeGreaterThan(5);
  });
});
