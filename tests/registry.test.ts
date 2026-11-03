import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Registry, savePath, seamTolerance, seedRegistry, squareGap, squareOverlap, type ShardEntry } from '../server/registry';
import { EARTH_RADIUS, fromLocal, greatCircle, toLocal } from '../src/world/geo';
import { cell, CELL, columns, MAX_LAT, nearestCell, ROW_MAX, ROW_MIN } from '../src/world/grid';
import { cell as planeCell } from '../src/world/plane';
import { MAPS, setMap, type MapRecord } from '../src/world/maps';
import { buildNYC } from '../src/world/region';
import { toSave, type SaveData } from '../src/world/save';
import { World } from '../src/world/world';

const dirs: string[] = [];
const temp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'registry-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

/** A map at exactly this place, on the grid or not. */
const raw = (id: string, lat: number, lon: number, half = 25000, scale = 1): MapRecord => ({ id, name: id.toUpperCase(), origin: { lat, lon }, onGlobe: true, scale, half, downtown: { x: 0, y: 0 }, rings: { core: 700, inner: 2000 }, water: id, shared: 'none', sea: 'none' });
/** A city in the cell this place falls in. */
const map = (id: string, lat: number, lon: number): MapRecord => { const c = nearestCell({ lat, lon }); return raw(id, c.lat, c.lon); };
const inCell = (id: string, row: number, col: number): MapRecord => { const c = cell(row, col); return raw(id, c.lat, c.lon); };
const entry = (m: MapRecord): ShardEntry => ({ id: m.id, name: m.name, map: m, save: savePath(m.id), terrain: `shards/${m.id}/terrain.json` });
/** Rows across the whole grid, north and south. */
const ROWS = [0, 1, -1, 30, -30, 60, ROW_MAX, -90, -150, -250, ROW_MIN];

describe('the grid', () => {
  it('has New York at its anchor, exactly, and at the size it is', () => {
    expect(nearestCell(MAPS.nyc.origin)).toEqual({ row: 0, col: 0, lat: MAPS.nyc.origin.lat, lon: MAPS.nyc.origin.lon });
    expect((2 * MAPS.nyc.half) / MAPS.nyc.scale).toBe(CELL);
  });

  it('snaps a place to the cell it falls in, within half a cell or so', () => {
    for (const [lat, lon] of [[48.8566, 2.3522], [35.68, 139.69], [-33.87, 151.21], [-23.55, -46.63], [51.5, -0.12], [64.1, -21.9], [0.1, 179.99], [0.1, -179.99]]) {
      const c = nearestCell({ lat, lon });
      expect(greatCircle(c, { lat, lon })).toBeLessThan(CELL * 0.75);
    }
  });

  it('gives a cell back as itself', () => {
    for (const row of ROWS) for (const col of [0, 1, 7, columns(row) >> 1, columns(row) - 1]) {
      const c = cell(row, col), again = nearestCell(c);
      expect([again.row, again.col]).toEqual([row, col]);
      expect(greatCircle(again, c)).toBeLessThan(0.01);
    }
  });

  it('spaces rows and columns a cell apart on the ground', () => {
    for (const row of ROWS) {
      const c = cell(row, 3), n = columns(row);
      expect(Math.abs(greatCircle(c, cell(row, 4)) - CELL)).toBeLessThan(CELL / (2 * n) + 5);
      if (row < ROW_MAX) expect(Math.abs(greatCircle(cell(row, 0), { lat: cell(row + 1, 0).lat, lon: cell(row, 0).lon }) - CELL)).toBeLessThan(1);
    }
  });

  it('goes all the way round: the last column meets the first', () => {
    for (const row of ROWS) {
      const n = columns(row);
      expect(cell(row, n).col).toBe(0);
      expect(cell(row, -1).col).toBe(n - 1);
      expect(Math.abs(greatCircle(cell(row, n - 1), cell(row, 0)) - greatCircle(cell(row, 0), cell(row, 1)))).toBeLessThan(0.01);
    }
  });

  it('has no cells near the poles', () => {
    expect(nearestCell({ lat: 89.9, lon: 0 }).lat).toBeLessThanOrEqual(MAX_LAT);
    expect(nearestCell({ lat: -89.9, lon: 0 }).lat).toBeGreaterThanOrEqual(-MAX_LAT);
    expect(() => cell(5000, 0)).toThrow();
    expect(() => cell(0.5, 0)).toThrow();
  });

  it('knows how far rows are apart', () => {
    expect(greatCircle(cell(0, 0), cell(1, 0))).toBeCloseTo((CELL / EARTH_RADIUS) * EARTH_RADIUS, 0);
  });
});

describe('the registry', () => {
  it('keeps its cities in a file', () => {
    const d = temp();
    new Registry(d).add(entry(map('tokyo', 35.68, 139.69)));
    const again = new Registry(d);
    expect(again.list().map((e) => e.id)).toEqual(['tokyo']);
    expect(again.first?.save).toBe('shards/tokyo/region.json');
  });

  it('lists the cities on the globe, and only those', () => {
    const r = new Registry(temp()), tokyo = map('tokyo', 35.68, 139.69);
    r.add(entry(tokyo));
    r.add({ id: 'region', name: 'The Region', map: MAPS.region, save: savePath('region') });
    expect(r.cities()).toEqual([{ id: 'tokyo', name: 'TOKYO', ...tokyo.origin }]);
  });

  it('puts a city on the list where its downtown is, as that is where a player arrives', () => {
    const r = new Registry(temp()), real = { lat: 51.507, lon: -0.128 }, c = nearestCell(real);
    r.add(entry({ ...raw('london', c.lat, c.lon), downtown: toLocal(c, real) }));
    r.add({ id: 'nyc', name: 'New York', map: MAPS.nyc, save: savePath('nyc') });
    const [london, nyc] = r.cities();
    expect(greatCircle(london, real)).toBeLessThan(0.01);
    expect(greatCircle(london, c)).toBeGreaterThan(1000);
    // (New York's map is at 0.8 scale: what's on the list is Midtown, near Times Square)
    expect(greatCircle(nyc, { lat: 40.758, lon: -73.9855 })).toBeLessThan(300);
    expect(greatCircle(nyc, fromLocal(MAPS.nyc.origin, MAPS.nyc.downtown, MAPS.nyc.scale))).toBeLessThan(0.01);
  });

  it('refuses ids that would not make a safe folder name, and ids it has', () => {
    const r = new Registry(temp());
    r.add(entry(map('tokyo', 35.68, 139.69)));
    expect(() => r.add(entry(map('../evil', 0, 0)))).toThrow(/id/);
    expect(() => r.add(entry(map('Big City', 0, 0)))).toThrow(/id/);
    expect(() => r.add(entry(map('tokyo', 0, 0)))).toThrow(/already/);
  });

  it('refuses a map this build could not play', () => {
    const r = new Registry(temp());
    expect(() => r.add({ id: 'bad', name: 'Bad', map: { ...map('bad', 0, 0), half: 1e7 }, save: savePath('bad') })).toThrow(/not one/);
    expect(() => r.add({ id: 'nowater', name: 'No water', map: map('nowater', 0, 0), save: savePath('nowater') })).toThrow(/not one/); // (a water name with no outlines to go with it)
  });

  describe('on the grid', () => {
    it('takes New York where it is', () => {
      const r = new Registry(temp());
      expect(() => r.add({ id: 'nyc', name: 'New York', map: MAPS.nyc, save: savePath('nyc') })).not.toThrow();
    });

    it('refuses a city off the grid, and says where to put it', () => {
      const r = new Registry(temp()), c = nearestCell({ lat: 48.8566, lon: 2.3522 });
      expect(r.problem(entry(raw('paris', 48.8566, 2.3522)))).toContain(`lat ${c.lat}, lon ${c.lon}`);
      expect(() => r.add(entry(raw('paris', c.lat, c.lon)))).not.toThrow();
    });

    it('refuses a city that would not fill its cell', () => {
      const r = new Registry(temp()), c = nearestCell({ lat: 48.8566, lon: 2.3522 });
      expect(r.problem(entry(raw('small', c.lat, c.lon, 6000)))).toMatch(/50 km across/);
      expect(r.problem(entry(raw('right', c.lat, c.lon)))).toBeNull();
    });

    it('refuses a city at another scale, even one the right size on the ground', () => {
      const r = new Registry(temp()), c = nearestCell({ lat: 48.8566, lon: 2.3522 });
      expect(r.problem(entry(raw('stretched', c.lat, c.lon, 20000, 0.8)))).toMatch(/scale 1/);
    });

    it('lets a made-up map go anywhere', () => {
      const r = new Registry(temp());
      r.add(entry(map('tokyo', 35.68, 139.69)));
      expect(() => r.add({ ...entry(raw('fantasy', 35.68, 139.69, 6000)), map: { ...raw('fantasy', 35.68, 139.69, 6000), onGlobe: false } })).not.toThrow();
    });

    it('refuses a second city in a cell', () => {
      const r = new Registry(temp());
      r.add(entry(map('tokyo', 35.68, 139.69)));
      expect(() => r.add(entry(map('shinjuku', 35.69, 139.7)))).toThrow(/too close.*overlap/);
    });

    it('takes neighbours on every side, all over the grid: edge to edge, no gap asked for', () => {
      for (const row of ROWS) {
        const r = new Registry(temp()), n = 3;
        r.add(entry(inCell('middle', row, n)));
        r.add(entry(inCell('east', row, n + 1)));
        r.add(entry(inCell('west', row, n - 1)));
        // The row to the north and to the south have other columns: every one that touches this one.
        for (const dr of [1, -1]) {
          if (row + dr > ROW_MAX || row + dr < ROW_MIN) continue;
          const c = nearestCell({ lat: cell(row + dr, 0).lat, lon: cell(row, n).lon });
          for (const k of [-1, 0, 1]) r.add(entry(inCell(`r${dr < 0 ? 'm' : 'p'}${k + 1}`, row + dr, c.col + k)));
        }
        expect(r.list().length).toBeGreaterThanOrEqual(5);
      }
    });

    it('sits neighbours nearly flush: the overlap and the wedge are small', () => {
      const a = inCell('a', 0, 0), b = inCell('b', 0, 1), north = inCell('n', 1, 0);
      expect(squareOverlap(a, b)).toBeLessThan(400);
      expect(squareOverlap(a, b)).toBeLessThan(seamTolerance(a, b));
      expect(squareGap(a, b)).toBe(0); // (overlapping at one end, so not apart)
      expect(squareOverlap(a, north)).toBeLessThan(seamTolerance(a, north));
    });

    it('still refuses a real overlap, even when it is only a little more than a seam needs', () => {
      const a = inCell('a', 0, 0), tol = seamTolerance(a, inCell('b', 0, 1));
      const p = fromLocal(a.origin, { x: CELL - tol - 1000, y: 0 }), over = raw('c', p.lat, p.lon);
      expect(squareOverlap(a, over)).toBeGreaterThan(seamTolerance(a, over));
    });

    it('allows no more than a sliver at New York\'s latitude', () => {
      expect(seamTolerance(inCell('a', 0, 0), inCell('b', 0, 1))).toBeLessThan(500);
      expect(seamTolerance(inCell('a', 0, 0), inCell('b', 1, 0))).toBeLessThan(500);
    });
  });

  describe('measuring squares', () => {
    it('measures the true gap between neighbours', () => {
      const a = raw('a', 40.7, -74, 20000, 1);
      // b's middle due east of a's, by a's own frame: two half widths and the gap.
      const at = (gap: number) => { const p = fromLocal(a.origin, { x: 40000 + gap, y: 0 }); return raw('b', p.lat, p.lon, 20000, 1); };
      for (const gap of [500, 5000, 30000]) expect(squareGap(a, at(gap))).toBeGreaterThan(gap - 200); // (a little less: b is turned, and its corner reaches out)
      for (const gap of [500, 5000, 30000]) expect(squareGap(a, at(gap))).toBeLessThan(gap + 1);
      expect(squareGap(a, at(-500))).toBe(0);
    });

    it('measures nothing between squares that are apart', () => {
      expect(squareOverlap(raw('a', 35, 139), raw('b', -33, 151))).toBe(0);
    });

    it('sees the turn of the frames at high latitude', () => {
      // At 75 N a's flat square and b's are turned by some degrees: side by side with a small gap, b's corner reaches over.
      const a = raw('a', 75, 20, 20000, 1), p = fromLocal(a.origin, { x: 40100, y: 0 }), b = raw('b', p.lat, p.lon, 20000, 1);
      expect(squareGap(a, b)).toBeLessThan(100);
    });

    it('gives the same answer either way round, and near the far side of the Earth', () => {
      const a = raw('a', 10, 20, 20000, 1), b = raw('b', 10.3, 20.5, 20000, 1), c = raw('c', -10, -160, 20000, 1);
      expect(squareGap(a, b)).toBeCloseTo(squareGap(b, a), -1);
      expect(squareGap(a, c)).toBeGreaterThan(1e7);
    });

    it('takes a map\'s scale into account', () => {
      // New York: 40 km of map at 0.8 is a 50 km square on the ground.
      const nyc = MAPS.nyc, p = fromLocal(nyc.origin, { x: 25000 + 20000 + 500, y: 0 });
      expect(squareGap(nyc, raw('n', p.lat, p.lon, 20000, 1))).toBeLessThan(600);
    });
  });
});

describe('the first start', () => {
  it('is a new New York on an empty server', () => {
    const d = temp(), r = new Registry(d);
    seedRegistry(r, d, 'nyc');
    expect(r.list().map((e) => [e.id, e.name, e.save])).toEqual([['nyc', 'New York', 'shards/nyc/region.json']]);
    expect(r.get('nyc')?.map.origin.lat).toBeCloseTo(MAPS.nyc.origin.lat);
    expect(r.first!.map.scale).toBe(1);
    expect(r.first!.map.half).toBe(planeCell(0, 0).half);
  });

  it('moves an existing New York to the Earth\'s scale with its records, and leaves the old files', () => {
    const d = temp(), r = new Registry(d);
    setMap(MAPS.nyc);
    const w = new World();
    buildNYC(w);
    const save = JSON.parse(JSON.stringify(toSave(w, 'region', 77))) as SaveData & { towerZones?: number };
    // (as the live server has it: format 11, tower zones, no record)
    save.version = 11; save.towerZones = 1;
    delete (save as Partial<SaveData>).mapRecord;
    const text = JSON.stringify({ save, players: [['p1', 'Pat']], seen: [['p1', 5]] }), log = JSON.stringify({ at: 1, who: 'p1', t: 'road', x: -1000, y: 5000 }) + '\n';
    const mod = JSON.stringify({ reports: [{ id: 1, at: 1, x: -1000, y: 5000, note: '', by: '', byName: '', suspects: [] }], nextId: 2, ips: [], devices: [], seen: [] });
    for (const [f, c] of [['region.json', text], ['actions.log', log], ['moderation.json', mod]]) fs.writeFileSync(path.join(d, f), c);
    seedRegistry(r, d, 'region');

    expect(r.first?.map.scale).toBe(1);
    const moved = JSON.parse(fs.readFileSync(path.join(d, 'shards/nyc/region.json'), 'utf8')) as { save: SaveData & { towerZones?: number }; players: string[][]; seen: unknown[] };
    expect(moved.save.mapRecord.half).toBe(25000);
    expect(moved.save.buildings.length).toBe(save.buildings.length);
    expect(moved.save.towerZones).toBe(1);
    expect(moved.save.clock).toBe(77);
    expect(moved.players).toEqual([['p1', 'Pat']]);
    expect(moved.seen).toEqual([['p1', 5]]);
    expect((JSON.parse(fs.readFileSync(path.join(d, 'shards/nyc/actions.log'), 'utf8')) as { y: number }).y).toBeGreaterThan(6000);
    expect((JSON.parse(fs.readFileSync(path.join(d, 'shards/nyc/moderation.json'), 'utf8')) as { reports: { y: number }[] }).reports[0].y).toBeGreaterThan(6000);
    // The rollback copy, untouched.
    expect(fs.readFileSync(path.join(d, 'region.json'), 'utf8')).toBe(text);
    expect(fs.readFileSync(path.join(d, 'moderation.json'), 'utf8')).toBe(mod);
    // (but not the log: the moved one has it all, and two would waste a small disk)
    expect(fs.existsSync(path.join(d, 'actions.log'))).toBe(false);
    // And it happens once.
    const again = new Registry(d);
    fs.writeFileSync(path.join(d, 'region.json'), '{not read}');
    seedRegistry(again, d);
    expect(again.first?.map.scale).toBe(1);
  }, 60000);

  it('stops with the old files as they were if there isn\'t room', () => {
    const d = temp(), r = new Registry(d), text = JSON.stringify({ save: { version: 11, map: 'nyc', net: { nodes: [], segs: [] }, buildings: [] }, pad: 'x'.repeat(2_000_000) }), log = '{"x":1,"y":2}\n';
    fs.writeFileSync(path.join(d, 'region.json'), text);
    fs.writeFileSync(path.join(d, 'actions.log'), log);
    process.env.DISK_LIMIT_MB = '1';
    try { expect(() => seedRegistry(r, d)).toThrow(/Not enough disk/); } finally { delete process.env.DISK_LIMIT_MB; }
    expect(r.first).toBeUndefined();
    expect(fs.readFileSync(path.join(d, 'region.json'), 'utf8')).toBe(text);
    expect(fs.readFileSync(path.join(d, 'actions.log'), 'utf8')).toBe(log);
    expect(fs.existsSync(path.join(d, 'shards.json'))).toBe(false);
  });

  it('compresses and thins the old backups before it moves anything', () => {
    const d = temp(), r = new Registry(d), small = JSON.stringify({ save: { version: 11, map: 'region', mapRecord: MAPS.region, net: { nodes: [], segs: [] }, buildings: [] } });
    fs.writeFileSync(path.join(d, 'region.json'), small);
    for (let k = 1; k <= 8; k++) { const p = path.join(d, `backups/2026-01-0${k}_daily`); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, 'region.json'), small); }
    seedRegistry(r, d);
    const left = fs.readdirSync(path.join(d, 'backups'));
    expect(left).toEqual(['2026-01-06_daily', '2026-01-07_daily', '2026-01-08_daily']);
    expect(fs.existsSync(path.join(d, 'backups/2026-01-08_daily/region.json.gz'))).toBe(true);
  });

  it('carries on a world on another map as it is', () => {
    const d = temp(), r = new Registry(d), text = JSON.stringify({ save: { version: 11, map: 'region', mapRecord: MAPS.region, net: { nodes: [], segs: [] }, buildings: [] }, players: [] });
    fs.writeFileSync(path.join(d, 'region.json'), text);
    seedRegistry(r, d, 'nyc');
    expect(r.first?.id).toBe('region');
    expect(fs.readFileSync(path.join(d, 'shards/region/region.json'), 'utf8')).toBe(text);
  });

  it('starts again if it stopped half way: nothing is written down until it is all done', () => {
    const d = temp();
    fs.mkdirSync(path.join(d, 'shards/nyc'), { recursive: true });
    fs.writeFileSync(path.join(d, 'shards/nyc/region.json'), 'half a file');
    expect(fs.existsSync(path.join(d, 'shards.json'))).toBe(false);
    const r = new Registry(d);
    expect(r.first).toBeUndefined();
  });

  it('touches nothing when the registry has cities', () => {
    const d = temp(), r = new Registry(d);
    r.add(entry(map('tokyo', 35.68, 139.69)));
    fs.writeFileSync(path.join(d, 'region.json'), '{not read}');
    seedRegistry(r, d);
    expect(r.list().length).toBe(1);
  });

  it('stops rather than start afresh over a file it cannot read', () => {
    const d = temp(), r = new Registry(d);
    fs.writeFileSync(path.join(d, 'region.json'), '{not json');
    expect(() => seedRegistry(r, d)).toThrow();
    expect(r.list().length).toBe(0);
    expect(fs.existsSync(path.join(d, 'shards.json'))).toBe(false);
  });
});
