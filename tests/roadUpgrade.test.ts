import { describe, expect, it } from 'vitest';
import { cubicLength, straight, subCurve, type Cubic, type V2 } from '../src/net/geometry';
import { buildLaneGraph } from '../src/net/lanes';
import { applyCommand, type Command } from '../src/online/commands';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';
import { drySite } from '../scripts/lab/scenarios';
import type { RoadTypeId } from '../src/net/roadTypes';

/**
 * An avenue drawn over a street (or a stroad over either) upgrades it in place, however the drag lies on it: a
 * little aslant, or straight over a gently curving street, it used to be built again beside it, the two overlapping.
 */
describe('drawing an avenue over a street, single player', () => {
  const o = drySite(), Q = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
  /** A street along c, with streets across it at x = 150 and 300, zoned on both sides. */
  const town = (c: Cubic = straight(Q(0, 0), Q(400, 0)), type: RoadTypeId = 'street') => {
    const w = new World();
    w.addRoad(c, type, 0);
    for (const x of [150, 300]) w.addRoad(straight(Q(x, -150), Q(x, 150)), 'street', 0);
    for (const s of w.net.segs.values()) if (Math.abs(w.net.pointAt(s, 0.5).x - o.x - 150) > 2 && Math.abs(w.net.pointAt(s, 0.5).x - o.x - 300) > 2) s.zones = { l: 'res-low', r: 'com-med' };
    return w;
  };
  /** The pieces of road along the line from x = 0 to 400 (not the streets across it). */
  const along = (w: World) => [...w.net.segs.values()].filter((s) => Math.abs(w.net.pointAt(s, 0.5).x - o.x - 150) > 2 && Math.abs(w.net.pointAt(s, 0.5).x - o.x - 300) > 2);
  const build = (w: World, c: Cubic, type: RoadTypeId = 'avenue') => {
    const share = w.newRoadShare(c, type, 0);
    return share > 0 ? { share, ids: w.addRoad(c, type, 0) } : { share, ids: [] };
  };

  it('keeps the same pieces, junctions, connections and zoning when drawn from end to end', () => {
    const w = town();
    const segs = new Set(w.net.segs.keys()), nodes = new Set(w.net.nodes.keys());
    expect(build(w, straight(Q(0, 0), Q(400, 0))).share).toBeCloseTo(1, 1);
    expect(w.lastMerged).toBeGreaterThan(390);
    expect(new Set(w.net.segs.keys())).toEqual(segs);
    expect(new Set(w.net.nodes.keys())).toEqual(nodes);
    expect(along(w).map((s) => s.type)).toEqual(['avenue', 'avenue', 'avenue']);
    expect(along(w).every((s) => s.zones?.l === 'res-low' && s.zones?.r === 'com-med')).toBe(true);
    for (const x of [150, 300]) expect(w.net.segsAt(w.net.nearestNode(Q(x, 0), 1)!.id).map((s) => s.type).sort()).toEqual(['avenue', 'avenue', 'street', 'street']);
  });

  const drags: [string, () => Cubic, () => Cubic][] = [
    ['a little aslant (0 to 6 m off)', () => straight(Q(0, 0), Q(400, 0)), () => straight(Q(0, 0), Q(400, 6))],
    ['3 m to one side', () => straight(Q(0, 0), Q(400, 0)), () => straight(Q(0, 3), Q(400, 3))],
    ['straight, over a gently curving street', () => ({ p0: Q(0, 0), p1: Q(130, 8), p2: Q(270, 8), p3: Q(400, 0) }), () => straight(Q(0, 0), Q(400, 0))],
    ['past both of its ends', () => straight(Q(0, 0), Q(400, 0)), () => straight(Q(-100, 0), Q(500, 0))],
  ];
  for (const [name, street, drag] of drags) {
    it(`upgrades it in place, drawn ${name}: no second road beside it`, () => {
      const w = town(street());
      const segs = new Set(w.net.segs.keys()), length = along(w).reduce((m, s) => m + cubicLength(w.net.cubic(s)), 0);
      build(w, drag());
      const kept = along(w).filter((s) => segs.has(s.id));
      expect(kept.length).toBe(3); // (the street's own pieces, made avenue)
      expect(kept.every((s) => s.type === 'avenue' && s.zones?.l === 'res-low')).toBe(true);
      expect(kept.reduce((m, s) => m + cubicLength(w.net.cubic(s)), 0)).toBeCloseTo(length, 0);
      // Anything new is only what runs beyond the street's ends, carrying straight on from them.
      for (const s of along(w).filter((x) => !segs.has(x.id))) {
        const m = w.net.pointAt(s, 0.5);
        expect(m.x < o.x || m.x > o.x + 400).toBe(true);
      }
    });
  }

  it('upgrades the part on the street and builds the rest, joined to it, when the drag starts part way and bends off', () => {
    const w = town();
    const c = { p0: Q(50, 0), p1: Q(200, 0), p2: Q(330, 0), p3: Q(380, 120) };
    const { ids } = build(w, c);
    expect(w.lastMerged).toBeGreaterThan(150);
    expect(along(w).some((s) => s.type === 'street')).toBe(true); // (from 0 to 50 it is still a street)
    const fresh = ids.map((id) => w.net.segs.get(id)!).filter((s) => s && s.type === 'avenue');
    expect(fresh.length).toBeGreaterThan(0);
    // The new piece starts on the avenue it leaves (a junction, not a road beside it), and is driven both ways.
    const joined = fresh.some((s) => [s.a, s.b].some((n) => w.net.segsAt(n).some((x) => x.type === 'avenue' && !ids.includes(x.id))));
    expect(joined).toBe(true);
    const g = buildLaneGraph(w.net.snapshot());
    expect(g.edges.filter((e) => fresh.some((s) => s.id === e.seg)).every((e) => e.out.length > 0)).toBe(true);
    // And no avenue lies along the street beside it.
    for (const s of along(w)) if (s.type === 'avenue' && Math.abs(w.net.pointAt(s, 0.5).y - o.y) < 1) expect(w.net.nearestSeg(w.net.pointAt(s, 0.5), 12, (x) => x.id !== s.id && Math.abs(w.net.pointAt(x, 0.5).y - o.y) < 12 && x.type === 'street' && Math.abs(w.net.pointAt(x, 0.5).x - o.x - 150) > 2 && Math.abs(w.net.pointAt(x, 0.5).x - o.x - 300) > 2)).toBeFalsy();
  });

  it('upgrades an avenue to a stroad the same way', () => {
    const w = town(straight(Q(0, 0), Q(400, 0)), 'avenue');
    build(w, straight(Q(0, 0), Q(400, 8)), 'stroad');
    expect(along(w).map((s) => s.type)).toEqual(['stroad', 'stroad', 'stroad']);
  });

  it('still refuses the same kind or a smaller one, drawn aslant too', () => {
    const w = town(straight(Q(0, 0), Q(400, 0)), 'avenue');
    expect(w.newRoadShare(straight(Q(0, 0), Q(400, 6)), 'avenue', 0)).toBe(0);
    expect(w.newRoadShare(straight(Q(0, 0), Q(400, 6)), 'street', 0)).toBe(0);
    // (and a street 40 m away is a street of its own)
    expect(w.newRoadShare(straight(Q(0, 40), Q(400, 40)), 'street', 0)).toBe(1);
  });
});

describe('drawing an avenue over a street, shared world', () => {
  function sharedWorld(): World {
    const w = new World();
    buildRegion(w);
    w.plots!.sharedWorld = true;
    w.plots!.isGuest = (id) => id.startsWith('guest-');
    return w;
  }
  function run(w: World, who: string, cmd: Command) {
    w.plots!.as(who);
    w.plots!.actorGuest = w.plots!.isGuest(who);
    const r = applyCommand(w, cmd);
    if (r.ok) w.commit();
    return r;
  }
  const X = -4400, Y = 2300, pt = (x: number, y: number): V2 => ({ x: X + x, y: Y + y });
  const road = (type: RoadTypeId, dy = 0): Command => ({ t: 'road', c: straight(pt(0, 0), pt(380, dy)), type, level: 0, bridge: 'auto' });
  const kinds = (w: World) => [...new Set([...w.net.segs.values()].filter((s) => Math.abs(w.net.pointAt(s, 0.5).y - Y) < 6 && w.net.pointAt(s, 0.5).x > X && w.net.pointAt(s, 0.5).x < X + 380).map((s) => s.type))].sort();

  it('upgrades your own street, drawn a little aslant, in place', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road('street')).ok).toBe(true);
    const segs = new Set(w.net.segs.keys());
    const r = run(w, 'ann', road('avenue', 6));
    expect(r.ok, r.text).toBe(true);
    expect(kinds(w)).toEqual(['avenue']);
    expect([...w.net.segs.values()].filter((s) => !segs.has(s.id) && Math.abs(w.net.pointAt(s, 0.5).y - Y) < 20)).toEqual([]);
  });

  it('refuses the same kind or a smaller one, as before', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road('avenue')).ok).toBe(true);
    expect(run(w, 'ann', road('avenue', 6)).text).toMatch(/already an avenue there/);
    expect(run(w, 'ann', road('street', 6)).text).toMatch(/already a street there/);
  });

  it('upgrades only a road you could bulldoze: not another account\'s, and a guest only their own', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road('street')).ok).toBe(true);
    for (const who of ['bob', 'guest-gus']) {
      const r = run(w, who, road('avenue', 6));
      expect(r.ok).toBe(false);
      expect(r.text).toMatch(/someone else built/);
    }
    expect(kinds(w)).toEqual(['street']);
    const g = sharedWorld();
    expect(run(g, 'guest-gus', road('street')).ok).toBe(true);
    expect(run(g, 'guest-hal', road('avenue', 6)).text).toMatch(/someone else built/);
    expect(run(g, 'bob', road('avenue', 6)).ok).toBe(true);
    expect(kinds(g)).toEqual(['avenue']);
  });

  it('upgrades the map\'s own roads as a guest\'s: signed in, not as a guest', () => {
    const w = sharedWorld();
    // (one with open land beside it: a stroad is wider, and nothing in its way)
    const map = [...w.net.segs.values()].find((s) => !s.owner && s.type === 'avenue' && !s.tunnel && cubicLength(w.net.cubic(s)) > 100 && !w.roadVictims(subCurve(w.net.cubic(s), 0.2, 0.6), 'stroad').length)!;
    const c = subCurve(w.net.cubic(map), 0.2, 0.6), at = w.net.pointAt(map, 0.4);
    const g = run(w, 'guest-gus', { t: 'road', c, type: 'stroad', level: 0, bridge: 'auto' });
    expect(g.ok).toBe(false);
    expect(w.net.segs.get(map.id)?.type).toBe('avenue');
    const r = run(w, 'ann', { t: 'road', c, type: 'stroad', level: 0, bridge: 'auto' });
    expect(r.ok, r.text).toBe(true);
    expect(w.net.nearestSeg(at, 2)?.seg.type).toBe('stroad');
  });
});
