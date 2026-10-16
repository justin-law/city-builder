import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { TrafficSim } from '../src/sim/traffic';
import { centreOf } from '../src/world/buildings';
import { at, CROSSINGS, frameOf, MANHATTAN_DESIGN, onManhattan, PARKS } from '../src/world/manhattan';
import { setMap } from '../src/world/maps';
import { fromLonLat, NYC_OLD_MANHATTAN_ROADS } from '../src/world/nyc';
import { nycLines } from '../src/world/nycTransit';
import { buildNYC, rebuildManhattan } from '../src/world/region';
import { fromSave, toSave } from '../src/world/save';
import { STATION_CLEAR } from '../src/world/trams';
import { waterDepth } from '../src/world/water';
import { World } from '../src/world/world';

describe('Manhattan on the New York map', () => {
  // (built once: it takes a while)
  let w: World;
  beforeAll(() => { setMap('nyc'); w = new World(); buildNYC(w); }, 180_000);
  afterAll(() => { setMap('region'); });

  /** The road segments along street n (both ends on it), as [v0, v1] across, west to east. */
  const along = (n: number) => [...w.net.segs.values()].filter((s) => !s.tunnel && !s.bridge).map((s) => { const c = w.net.cubic(s), a = frameOf(c.p0), b = frameOf(c.p3); return { a, b, s }; })
    .filter(({ a, b }) => Math.abs(a.n - n) < 0.15 && Math.abs(b.n - n) < 0.15).map(({ a, b }) => [Math.min(a.v, b.v), Math.max(a.v, b.v)] as [number, number]).sort((p, q) => p[0] - q[0]);
  const covered = (pieces: [number, number][]) => pieces.reduce((m, [a, b]) => m + b - a, 0);

  it('lays the 1811 grid: numbered streets across the island, avenues up it, Broadway on the diagonal', () => {
    // 42nd and 86th Streets run (nearly) shore to shore; 86th stops at Central Park, as it does.
    expect(covered(along(42))).toBeGreaterThan(2800);
    const e86 = along(86);
    expect(covered(e86)).toBeGreaterThan(2000);
    expect(e86.some(([a, b]) => a < -400 && b > -400)).toBe(false); // (not through the park)
    // The avenues: Fifth, Park and Lexington run from below 30th Street to Harlem; side streets are one-way.
    for (const v of [0, 300, 450]) {
      const segs = [...w.net.segs.values()].filter((s) => { const c = w.net.cubic(s), a = frameOf(c.p0), b = frameOf(c.p3); return Math.abs(a.v - v) < 3 && Math.abs(b.v - v) < 3; });
      const ns = segs.flatMap((s) => { const c = w.net.cubic(s); return [frameOf(c.p0).n, frameOf(c.p3).n]; });
      expect(Math.min(...ns)).toBeLessThan(30);
      expect(Math.max(...ns)).toBeGreaterThan(120);
    }
    const streets = [...w.net.segs.values()].filter((s) => s.type === 'street' && onManhattan(w.net.pointAt(s, 0.5)));
    expect(streets.filter((s) => s.oneWay).length / streets.length).toBeGreaterThan(0.8);
    // Broadway crosses Seventh Avenue at Times Square (45th Street) and Eighth at Columbus Circle: junctions there.
    for (const [v, n] of [[-590, 45], [-850, 59], [0, 23]]) {
      const p = at(v, n), node = w.net.nearestNode(p, 8);
      expect(node, `${v},${n}`).not.toBeNull();
      expect(w.net.segsAt(node!.id).length).toBeGreaterThanOrEqual(5);
    }
    // Nothing but the transverse roads crosses Central Park, and no building stands in it.
    const cp = PARKS.find((p) => p.name === 'Central Park')!;
    for (const s of w.net.segs.values()) {
      const f = frameOf(w.net.pointAt(s, 0.5));
      if (f.v > cp.v0 + 20 && f.v < cp.v1 - 20 && f.n > cp.n0 + 0.5 && f.n < cp.n1 - 0.5) expect([65.5, 79.5, 85.5, 97].some((t) => Math.abs(f.n - t) < 0.3)).toBe(true);
    }
    for (const b of w.buildings.values()) { const f = frameOf(centreOf(b)); if (b.kind !== 'park') expect(f.v > cp.v0 + 30 && f.v < cp.v1 - 30 && f.n > cp.n0 + 1 && f.n < cp.n1 - 1).toBe(false); }
  });

  it('is dense: towers in Midtown and the Financial District, homes everywhere else, and zoned', () => {
    const on = [...w.buildings.values()].filter((b) => onManhattan(centreOf(b)));
    expect(on.length).toBeGreaterThan(9000);
    const towers = on.filter((b) => b.kind === 'tower').map((b) => frameOf(centreOf(b)));
    expect(towers.length).toBeGreaterThan(300);
    // (all but a few of them in Midtown, Hudson Yards and below Chambers Street)
    expect(towers.filter((f) => (f.n > 28 && f.n < 62) || f.n < -18).length / towers.length).toBeGreaterThan(0.95);
    const homes = on.filter((b) => b.households > 0);
    expect(homes.filter((b) => frameOf(centreOf(b)).n > 62).length).toBeGreaterThan(3000);
    // Schools on their own campuses, and every bit of frontage built on zoned.
    expect(on.filter((b) => b.kind === 'primary' || b.kind === 'school').length).toBeGreaterThan(20);
    const zoned = [...w.net.segs.values()].filter((s) => s.zones && onManhattan(w.net.pointAt(s, 0.5)));
    expect(zoned.length).toBeGreaterThan(2000);
    // Utilities and schools enough for it all (they are shared by every player online).
    w.living.survey(new Map());
    for (const k of ['power', 'water', 'sewage', 'waste'] as const) expect(w.living.coverage(k)).toBeGreaterThanOrEqual(1);
    expect(w.living.education.primary).toBeGreaterThanOrEqual(1);
    expect(w.living.education.high).toBeGreaterThanOrEqual(0.95);
  });

  it('crosses to the other boroughs and New Jersey by bridge and tunnel, with highways along the shore', () => {
    const tunnels = [...w.net.segs.values()].filter((s) => s.tunnel);
    expect(tunnels.length).toBeGreaterThanOrEqual(CROSSINGS.filter((c) => c.tunnel).length);
    const bridgeNear = (lon: number, lat: number) => { const p = fromLonLat(lon, lat); return [...w.net.segs.values()].some((s) => s.bridge && Math.hypot(w.net.pointAt(s, 0.5).x - p.x, w.net.pointAt(s, 0.5).y - p.y) < 900); };
    expect(bridgeNear(-73.9969, 40.7061)).toBe(true); // the Brooklyn Bridge
    expect(bridgeNear(-73.9545, 40.7570)).toBe(true); // the Queensboro
    expect(bridgeNear(-73.9536, 40.8517)).toBe(true); // the George Washington
    const highway = [...w.net.segs.values()].filter((s) => s.type === 'highway' && onManhattan(w.net.pointAt(s, 0.5)));
    expect(highway.length).toBeGreaterThan(80);
    const ramps = [...w.net.segs.values()].filter((s) => s.type === 'ramp' && onManhattan(w.net.pointAt(s, 0.5)));
    expect(ramps.length).toBeGreaterThan(20);
  });

  it('runs the subway and the railroads, every station beside the road and the lines meeting at their stations', () => {
    const lines = w.routes.filter((r) => r.metro);
    const names = lines.map((r) => r.name);
    for (const want of ['1 ', '2 ', '3 ', '4 ', '5 ', '6 ', '7 ', 'A ', 'C ', 'E ', 'B ', 'D ', 'F ', 'N ', 'Q ', 'L ', 'S 42', 'PATH', 'Metro-North', 'LIRR', 'NJ Transit', 'Staten Island Railway']) expect(names.some((n) => n.startsWith(want) || n.includes(want)), want).toBe(true);
    expect(lines.find((r) => r.name.startsWith('6 '))!.color).toBe('#00933C');
    expect(lines.find((r) => r.name.startsWith('A '))!.color).toBe('#0039A6');
    expect(lines.filter((r) => r.rail).length).toBeGreaterThanOrEqual(7);
    for (const r of lines) {
      for (const s of r.stops) {
        const hit = w.net.nearestSeg(s, 50);
        expect(hit ? hit.d : Infinity, `${r.name} at ${Math.round(s.x)},${Math.round(s.y)}`).toBeGreaterThanOrEqual(STATION_CLEAR - 1);
        expect(waterDepth(s.x, s.y)).toBeLessThan(0);
      }
      // (out and back: the loop is the line both ways)
      const n = r.stops.length;
      if (n > 2) expect(r.stops[n - 1]).toEqual(r.stops[1]);
    }
    // Times Square: the 1, 2, 3, 7, N, Q and the shuttle stop within a short walk of one another.
    const ts = at(-590, 42);
    const atTimes = lines.filter((r) => r.stops.some((s) => Math.hypot(s.x - ts.x, s.y - ts.y) < 400)).map((r) => r.name[0]);
    for (const l of ['1', '2', '3', '7', 'N', 'Q', 'S']) expect(atTimes).toContain(l);
    // Every line in the data made it (none lost to the map's edge or the water).
    expect(lines.length).toBe(nycLines().length);
    // No building stands on an entrance.
    const entrances = lines.flatMap((r) => r.stops).filter((s) => onManhattan(s));
    for (const b of w.buildings.values()) {
      for (const s of entrances) {
        const dx = s.x - b.ox, dy = s.y - b.oy, u = dx * b.ux + dy * b.uy, v = dx * b.vx + dy * b.vy;
        if (Math.abs(u) < b.w / 2 && v > 0 && v < b.d) throw new Error(`${b.kind} ${b.id} stands on a station`);
      }
    }
  });

  it('carries riders on the subway', () => {
    const sim = new TrafficSim();
    sim.setWorld(w.simData());
    sim.gameTime = 7 * 3600;
    for (let k = 0; k < 6000; k++) sim.step();
    expect(sim.rides).toBeGreaterThan(50);
  }, 120_000);

  it('saves and loads with its lines, their tunnels, and its design', () => {
    const d = JSON.parse(JSON.stringify(toSave(w, 'region', 7 * 3600)));
    const back = new World();
    fromSave(d, back);
    expect(back.manhattanDesign).toBe(MANHATTAN_DESIGN);
    expect(back.routes.length).toBe(w.routes.length);
    expect(back.routes.find((r) => r.name.startsWith('LIRR Main'))!.under!.length).toBeGreaterThan(0);
    expect(rebuildManhattan(back)).toBe(false); // (already current)
  });
});

describe('a New York saved with the first Manhattan', () => {
  afterAll(() => { setMap('region'); });

  it('has its Manhattan rebuilt once, leaving a player\'s Staten Island town exactly as it was', () => {
    setMap('nyc');
    const w = new World();
    buildNYC(w);
    // A town on Staten Island: a plot held, with roads and zoning on it.
    const plots = w.plots!, home = fromLonLat(-74.12, 40.598), k = plots.at(home);
    plots.as('ann');
    plots.claim(k);
    const c = plots.corner(k);
    for (const dx of [125, 250, 375]) w.addRoad(straight({ x: c.x + dx, y: c.y + 15 }, { x: c.x + dx, y: c.y + 485 }), 'street', 0);
    for (const s of w.net.segs.values()) if (plots.ownerAt(w.net.pointAt(s, 0.5))) s.zones = { l: 'res-low' };
    w.commit();
    // ...in a world saved before this Manhattan: the old crossings still there, and no Manhattan design.
    for (const line of NYC_OLD_MANHATTAN_ROADS) { const pts = line.map(([lon, lat]) => fromLonLat(lon, lat)); for (let i = 0; i < pts.length - 1; i++) w.addRoad(straight(pts[i], pts[i + 1]), 'avenue', 0); }
    w.manhattanDesign = 0;
    const d = JSON.parse(JSON.stringify(toSave(w, 'region', 7 * 3600)));
    const old = new World();
    fromSave(d, old);
    const held = (wd: World) => JSON.stringify([...wd.net.segs.values()].filter((s) => wd.plots!.ownerAt(wd.net.pointAt(s, 0.5))).map((s) => { const m = wd.net.pointAt(s, 0.5); return [s.type, s.lanes, Math.round(m.x), Math.round(m.y), s.zones]; }).sort());
    const before = held(old);
    expect(rebuildManhattan(old)).toBe(true);
    expect(held(old)).toBe(before);
    expect(old.plots!.ownerAt(home)).toBe('ann');
    expect(old.manhattanDesign).toBe(MANHATTAN_DESIGN);
    // The old straight Broadway down the middle of the island is gone.
    const oldBway = fromLonLat(-73.9848, 40.735);
    expect([...old.net.segs.values()].some((s) => { const m = old.net.pointAt(s, 0.5), c2 = old.net.cubic(s); return Math.abs(m.x - oldBway.x) < 3 && Math.abs(c2.p3.x - c2.p0.x) < 3 && Math.abs(m.y - oldBway.y) < 300; })).toBe(false);
    expect(old.buildings.size).toBeGreaterThan(5000);
    expect(rebuildManhattan(old)).toBe(false); // (once)
  }, 240_000);
});
