import { describe, expect, it } from 'vitest';
import { bez, straight, type V2 } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { fromLocal, greatCircle } from '../src/world/geo';
import { currentMap, setMap } from '../src/world/maps';
import { NYC_ORIGIN } from '../src/world/nyc';
import { moveToPlane, nycCell, planePlace, planeRecord } from '../src/world/nycPlane';
import { trueRecord } from '../src/world/nycScale';
import { cell, cellId, cellToCell, fromCell } from '../src/world/plane';
import { fromSave, toSave, type SaveData } from '../src/world/save';
import { addStamp, waterDepth } from '../src/world/water';
import { World } from '../src/world/world';

/** A New York at the Earth's scale with a town in Midtown, and streets and a shop across the east border. */
function world(): SaveData {
  setMap(trueRecord());
  const w = new World();
  w.addRoad(straight({ x: 0, y: 5000 }, { x: 1000, y: 5000 }), 'avenue', 0);
  w.addRoad(straight({ x: 500, y: 5000 }, { x: 500, y: 5400 }), 'street', 0);
  // (well past the border on the far side, whichever frame says where the border is)
  w.addRoad(straight({ x: 24000, y: 100 }, { x: 25800, y: 100 }), 'avenue', 0);
  w.addRoad(straight({ x: 25400, y: 100 }, { x: 25400, y: 900 }), 'street', 0);
  const plan = w.planAt('storefront', { x: 25420, y: 500 }, 1, true);
  if (plan?.ok) w.place(plan.b);
  addStamp({ x: 100, y: 5100, r: 30, fill: true });
  w.commit();
  const d = JSON.parse(JSON.stringify(toSave(w, 'region', 1000))) as SaveData & { unknownToThisBuild?: number };
  d.unknownToThisBuild = 7;
  d.routes = [{ id: 1, name: 'Line', stops: [{ x: 100, y: 5000 }, { x: 900, y: 5000 }], buses: 1 } as SaveData['routes'][number]];
  return d;
}

describe('moving New York to its cell of the plane', () => {
  it('puts everything at its true place, and moves nothing far', () => {
    const before = world(), d = structuredClone(before), r = moveToPlane(d);
    expect(d.mapRecord.cell).toEqual({ row: 0, col: 0 });
    expect(d.mapRecord.half).toBe(nycCell().half);
    expect(r.largestShift).toBeGreaterThan(0);
    expect(r.largestShift).toBeLessThan(90);
    expect(r.worstStretch).toBeLessThan(0.004);
    // A node is the same place on Earth as it was, to well under a millimetre.
    const c = nycCell(), was = new Map(before.net.nodes.map((n) => [n.id, n]));
    for (const n of d.net.nodes) {
      const old = was.get(n.id);
      if (old) expect(greatCircle(fromLocal(NYC_ORIGIN, old, 1), fromCell(c, n))).toBeLessThan(1e-3);
    }
    expect((d as SaveData & { unknownToThisBuild?: number }).unknownToThisBuild).toBe(7);
    expect(d.routes[0].stops[0].x).toBeCloseTo(planePlace({ x: 100, y: 5000 }).x, 6);
    expect((d.world.terrain as V2[])[0].x).toBeCloseTo(planePlace({ x: 100, y: 5100 }).x, 6);
  });

  it('gives the same answer for the same save', () => {
    const a = world(), b = structuredClone(a), ra = moveToPlane(a), rb = moveToPlane(b);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(JSON.stringify([...ra.out])).toBe(JSON.stringify([...rb.out]));
  });

  it('cuts a road at the border, the two ends meeting exactly, and gives the far side to the next cell', () => {
    const d = world(), r = moveToPlane(d), c = nycCell(), east = cell(0, 1), out = r.out.get(cellId(east))!;
    expect(r.cut).toBeGreaterThan(0);
    expect(out.segs.length).toBeGreaterThan(0);
    const here = RoadNetwork.fromSnapshot(d.net), there = RoadNetwork.fromSnapshot({ nodes: out.nodes, segs: out.segs });
    for (const s of here.segs.values()) for (const t of [0.01, 0.5, 0.99]) expect(Math.abs(bez(here.cubic(s), t).x)).toBeLessThanOrEqual(c.half + 1e-6);
    for (const s of there.segs.values()) for (const t of [0.01, 0.5, 0.99]) expect(Math.abs(bez(there.cubic(s), t).x)).toBeLessThanOrEqual(east.half + 1e-6);
    const ends = [...here.nodes.values()].filter((n) => n.border), theirs = [...there.nodes.values()].filter((n) => n.border);
    expect(ends.length).toBeGreaterThan(0);
    expect(theirs.length).toBe(ends.length);
    for (const n of ends) {
      const q = cellToCell(n, c, east), m = theirs.find((o) => o.id === n.id)!;
      expect(Math.hypot(q.x - m.x, q.y - m.y)).toBeLessThan(1e-3);
      expect(n.x).toBeCloseTo(c.half, 3);
    }
  });

  it('gives a building to the cell its middle is in, keeping the road it fronts', () => {
    const d = world(), r = moveToPlane(d), out = r.out.get(cellId(cell(0, 1)))!;
    expect(r.buildingsMoved).toBe(out.buildings.length);
    const segs = new Map(out.segs.map((s) => [s.id, s]));
    for (const b of out.buildings) if (b.access) expect(segs.has(b.access.seg)).toBe(true);
    for (const b of d.buildings) expect(Math.abs(b.ox)).toBeLessThan(nycCell().half);
  });

  it('builds its water in the plane frame: the shore is where it was', () => {
    const d = world(), probes: V2[] = [];
    for (let x = -20000; x <= 20000; x += 1000) for (let y = -20000; y <= 20000; y += 1000) probes.push({ x, y });
    setMap(trueRecord());
    const was = probes.map((p) => waterDepth(p.x, p.y));
    moveToPlane(d);
    fromSave(d, new World());
    expect(currentMap().water).toBe('nyc-plane');
    let shore = 0;
    probes.forEach((p, k) => {
      const q = planePlace(p), now = waterDepth(q.x, q.y);
      if (Math.abs(was[k]) < 55) { shore++; expect(Math.abs(now - was[k])).toBeLessThan(2.5); } else expect(Math.sign(now)).toBe(Math.sign(was[k]));
    });
    expect(shore).toBeGreaterThan(5);
  }, 60000);

  it('carries bridges, tunnels and heights over as they are, on both sides of a cut', () => {
    const d = world();
    const byNode = (n: number) => d.net.nodes.find((x) => x.id === n)!;
    const across = d.net.segs.find((s) => byNode(s.a).x < 25000 && byNode(s.b).x > 25000)!;
    across.bridge = 'beam' as typeof across.bridge;
    const tunnel = d.net.segs.find((s) => s !== across)!;
    tunnel.tunnel = true;
    byNode(tunnel.b).level = -1;
    const raised = d.net.segs.find((s) => s !== across && s !== tunnel && s.a !== tunnel.b && s.b !== tunnel.b && byNode(s.a).x < 20000);
    if (raised) byNode(raised.b).level = 2;
    const before = new Map(d.net.segs.map((s) => [s.id, s])), levels = new Map(d.net.nodes.map((n) => [n.id, n.level]));
    const r = moveToPlane(d), out = r.out.get(cellId(cell(0, 1)))!;
    for (const s of d.net.segs) { const was = before.get(s.id); if (was) { expect(s.tunnel).toBe(was.tunnel); expect(s.bridge).toBe(was.bridge); expect(s.lanes).toBe(was.lanes); expect(s.type).toBe(was.type); } }
    for (const n of d.net.nodes) if (levels.has(n.id)) expect(n.level).toBe(levels.get(n.id));
    // The road that was cut is a bridge on both sides of the border.
    expect(d.net.segs.filter((s) => s.bridge).length).toBeGreaterThan(0);
    expect(out.segs.filter((s) => s.bridge).length).toBeGreaterThan(0);
  });

  it('has a record for a new New York', () => {
    const m = planeRecord();
    expect(m.water).toBe('nyc-plane');
    expect(m.half).toBe(nycCell().half);
    expect(m.downtown.y).toBeGreaterThan(5000);
  });
});
