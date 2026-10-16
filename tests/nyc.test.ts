import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAP_HALF } from '../src/config';
import { centreOf, isSchool, isUtility } from '../src/world/buildings';
import { mapId, seaEntries, setMap } from '../src/world/maps';
import { fromLonLat, toLonLat } from '../src/world/nyc';
import { PLOT, plotsOnSharedRoads } from '../src/world/plots';
import { buildNYC, buildRegion, DOWNTOWN } from '../src/world/region';
import { MANHATTAN_DESIGN, onManhattan } from '../src/world/manhattan';
import { fromSave, migrate, toSave, type SaveData } from '../src/world/save';
import { coarseWater, waterDepth, waterTiles } from '../src/world/water';
import { World } from '../src/world/world';
import { linksOf, seaRoute, setOutsideLinks } from '../src/world/outside';

const depth = (lon: number, lat: number) => { const p = fromLonLat(lon, lat); return waterDepth(p.x, p.y); };

describe('the New York map', () => {
  // (New York on day one takes a while to build: once, for the tests that look at it, and only when one does,
  // so the tests of the water's laziness see it untouched)
  let built: World | null = null;
  const nycWorld = () => { if (!built) { built = new World(); buildNYC(built); } return built; };
  beforeAll(() => { setMap('nyc'); });
  afterAll(() => { setMap('region'); });

  it('is 40 km across, sixteen times the region, at 0.8 scale', () => {
    expect(MAP_HALF).toBe(20000);
    expect(mapId()).toBe('nyc');
    // Midtown is downtown; the Battery to Inwood is about 17 km of game.
    expect(Math.hypot(DOWNTOWN.x - fromLonLat(-73.985, 40.756).x, DOWNTOWN.y - fromLonLat(-73.985, 40.756).y)).toBeLessThan(150);
    const battery = fromLonLat(-74.017, 40.7003), inwood = fromLonLat(-73.927, 40.878);
    expect(Math.hypot(inwood.x - battery.x, inwood.y - battery.y)).toBeGreaterThan(15000);
    const back = toLonLat(fromLonLat(-73.9, 40.8));
    expect(back.lon).toBeCloseTo(-73.9, 6);
    expect(back.lat).toBeCloseTo(40.8, 6);
  });

  it('has the land and the water where New York has them', () => {
    const land: [string, number, number][] = [
      ['Times Square', -73.9855, 40.758], ['Central Park', -73.968, 40.775], ['Brooklyn', -73.95, 40.65], ['Queens', -73.82, 40.72], ['the Bronx', -73.87, 40.85],
      ['Staten Island', -74.15, 40.58], ['Newark', -74.2, 40.74], ['Jersey City', -74.07, 40.72], ['Governors Island', -74.017, 40.689],
      ['Roosevelt Island', -73.95, 40.762], ['the Rockaways', -73.8, 40.588], ['Coney Island', -73.98, 40.576],
    ];
    const water: [string, number, number][] = [
      ['the Hudson', -74.015, 40.76], ['the East River', -73.968, 40.735], ['the Harlem River', -73.934, 40.829], ['the Upper Bay', -74.04, 40.67],
      ['the Narrows', -74.045, 40.608], ['the Lower Bay', -74.0, 40.53], ['Jamaica Bay', -73.85, 40.62], ['the Kill van Kull', -74.11, 40.6425],
      ['the Arthur Kill', -74.2125, 40.59], ['Newark Bay', -74.13, 40.68], ['Long Island Sound', -73.75, 40.87], ['the Central Park Reservoir', -73.9625, 40.7855],
    ];
    for (const [name, lon, lat] of land) expect(depth(lon, lat), name).toBeLessThan(0);
    for (const [name, lon, lat] of water) expect(depth(lon, lat), name).toBeGreaterThan(0);
  });

  it('works out its water only where it is asked about, in tiles', () => {
    const before = waterTiles();
    expect(before.total).toBeGreaterThan(6000);
    depth(-73.9855, 40.758);
    const after = waterTiles();
    // A handful of 512 m tiles, not the map: and tiles far from any shore are a single number each.
    expect(after.ready).toBeLessThan(before.total / 10);
    expect(after.arrays).toBeLessThanOrEqual(after.ready);
  });

  it('has the open sea at its edges, and ships from every entry can reach the harbour', () => {
    const entries = seaEntries();
    expect(entries.length).toBeGreaterThanOrEqual(3);
    const { f, n, step } = coarseWater();
    const cell = (x: number, y: number) => Math.round((y + MAP_HALF) / step) * n + Math.round((x + MAP_HALF) / step);
    for (const e of entries) {
      expect(waterDepth(e.x, e.y), e.name).toBeGreaterThan(20);
      expect(Math.min(MAP_HALF - Math.abs(e.x), MAP_HALF - Math.abs(e.y)), e.name).toBeLessThan(500);
    }
    // Flood the water from the first entry, on the coarse grid.
    const seen = new Uint8Array(n * n), todo = [cell(entries[0].x, entries[0].y)];
    seen[todo[0]] = 1;
    while (todo.length) {
      const k = todo.pop()!, i = k % n, j = Math.floor(k / n);
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ii = i + a, jj = j + b, kk = jj * n + ii;
        if (ii < 0 || jj < 0 || ii >= n || jj >= n || seen[kk] || f[kk] <= 0) continue;
        seen[kk] = 1;
        todo.push(kk);
      }
    }
    for (const e of entries) expect(seen[cell(e.x, e.y)], e.name).toBe(1);
    for (const [name, lon, lat] of [['the Upper Bay', -74.04, 40.67], ['Port Newark', -74.13, 40.68], ['the Hudson piers', -74.015, 40.76], ['the East River at the UN', -73.962, 40.749], ['Jamaica Bay', -73.85, 40.62]] as const) {
      const p = fromLonLat(lon, lat);
      expect(seen[cell(p.x, p.y)], name).toBe(1);
    }
  });

  it('starts with Manhattan built up, regional avenues across the boroughs, and land to claim along them', () => {
    const w = nycWorld();
    expect(w.buildings.size).toBeGreaterThan(5000);
    expect(w.manhattanDesign).toBe(MANHATTAN_DESIGN); // (already the current design: the once-only rebuild of an older Manhattan never runs on it)
    for (const b of w.buildings.values()) {
      const c = centreOf(b);
      expect(waterDepth(c.x, c.y)).toBeLessThan(0);
      if (!isUtility(b.kind) && !isSchool(b.kind)) expect(onManhattan(c)).toBe(true);
    }
    expect(w.buildings.size - [...w.buildings.values()].filter((b) => isUtility(b.kind) || isSchool(b.kind)).length).toBeGreaterThan(200);
    expect([...w.buildings.values()].filter((b) => isUtility(b.kind)).length).toBeGreaterThanOrEqual(4);
    const bridges = [...w.net.segs.values()].filter((s) => s.bridge);
    expect(bridges.length).toBeGreaterThan(5); // the Hudson, the East River, the Harlem, the Narrows, the Kill, the Hackensack...
    const xs = [...w.net.nodes.values()].map((n) => n.x), ys = [...w.net.nodes.values()].map((n) => n.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(25000);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(25000);

    const plots = w.plots!;
    const shared = [...plotsOnSharedRoads()];
    expect(shared.length).toBeGreaterThan(100);
    plots.as('ann');
    // A dry plot on a shared road out in Queens can be claimed; one in the middle of the Upper Bay cannot.
    const queens = fromLonLat(-73.87, 40.735), k = plots.at(queens);
    expect(shared).toContain(k);
    expect(plots.claimError(k)).toBeNull();
    const bay = fromLonLat(-74.045, 40.665);
    expect(plots.claimError(plots.at(bay))).toMatch(/water/);
    expect(plots.corner(k).x % PLOT).toBe(0);
  }, 180_000);

  it('saves which map it is on, and loads back onto it', () => {
    const w = nycWorld();
    const d = JSON.parse(JSON.stringify(toSave(w, 'region', 7 * 3600))) as SaveData;
    expect(d.map).toBe('nyc');
    setMap('region');
    const back = new World();
    fromSave(d, back);
    expect(mapId()).toBe('nyc');
    expect(MAP_HALF).toBe(20000);
    expect(back.buildings.size).toBe(w.buildings.size);
  });
});

describe('maps and old saves', () => {
  afterAll(() => { setMap('region'); });

  it('reads a save from before maps as the region', () => {
    setMap('region');
    const w = new World();
    buildRegion(w);
    const d = JSON.parse(JSON.stringify(toSave(w, 'region', 0))) as SaveData;
    d.version = 8;
    delete (d as { map?: string }).map;
    expect(migrate(d).map).toBe('region');
    setMap('nyc');
    fromSave(JSON.parse(JSON.stringify(d)) as SaveData, new World());
    expect(mapId()).toBe('region');
    expect(MAP_HALF).toBe(5000);
  });
});

describe('ships into New York', () => {
  afterAll(() => { setOutsideLinks(null); setMap('region'); });

  it('come in from the map\'s four ocean entries and sail on open water to berths all round the harbour', () => {
    setMap('nyc');
    setOutsideLinks(null);
    const sea = linksOf('sea');
    expect(sea.map((l) => l.name).sort()).toEqual(seaEntries().map((e) => e.name).sort());
    expect(sea).toHaveLength(4);
    const berths: [string, number, number][] = [
      ['Port Newark', -74.145, 40.69], ['the Hudson piers', -74.012, 40.762], ['Red Hook', -74.022, 40.68],
      ['the East River at the UN', -73.963, 40.749], ['the Kill van Kull', -74.11, 40.6425], ['Jamaica Bay', -73.85, 40.62],
    ];
    for (const [name, lon, lat] of berths) {
      const p = fromLonLat(lon, lat);
      expect(waterDepth(p.x, p.y), name).toBeGreaterThan(0);
      const r = seaRoute(p);
      expect(r, name).not.toBeNull();
      // From an entry...
      expect(Math.min(...sea.map((l) => Math.hypot(l.x - r![0].x, l.y - r![0].y))), name).toBeLessThan(200);
      // ...to the berth, over water all the way.
      expect(Math.hypot(r![r!.length - 1].x - p.x, r![r!.length - 1].y - p.y), name).toBeLessThan(160);
      for (let k = 0; k < r!.length - 1; k++) {
        const a = r![k], b = r![k + 1], n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 20);
        for (let q = 1; q < n; q++) expect(waterDepth(a.x + ((b.x - a.x) * q) / n, a.y + ((b.y - a.y) * q) / n), name).toBeGreaterThan(0);
      }
    }
    // Inland water the sea does not reach: the Central Park Reservoir.
    const pond = fromLonLat(-73.9625, 40.7855);
    expect(seaRoute(pond)).toBeNull();
  });
});
