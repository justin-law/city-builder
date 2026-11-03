import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { playerStats, sortStats, topStats, type PlayerStat } from '../src/online/playerStats';
import type { Building } from '../src/world/buildings';
import { World } from '../src/world/world';
import { setZone } from '../src/world/zoning';

/** A building as far as the stats look at it. */
const building = (id: number, over: Partial<Building>): Building => ({ id, kind: 'house', households: 0, jobs: 0, access: null, ...over }) as Building;

function world() {
  const w = new World();
  const [ann] = w.net.addRoad(straight({ x: 0, y: 0 }, { x: 300, y: 0 }), 'street', 0);
  const [bob] = w.net.addRoad(straight({ x: 0, y: 600 }, { x: 100, y: 600 }), 'street', 0);
  const a = w.net.segs.get(ann)!, b = w.net.segs.get(bob)!;
  a.owner = 'ann'; a.made = 1000;
  b.owner = 'bob'; b.made = 2000;
  // Cat zoned the right side of Ann's street; the left is Ann's own, zoned and later cleared.
  setZone(a, 1, 'res-low'); a.zoneBy = { r: ['cat', 3000], l: ['ann', 500] };
  const acc = (seg: number, side: 1 | -1) => ({ seg, t: 0.5, side, x: 0, y: 0 });
  w.buildings.set(1, building(1, { households: 4, access: acc(ann, 1) })); // (grown on Cat's zoning)
  w.buildings.set(2, building(2, { households: 2, access: acc(ann, -1) })); // (no zoning credit: the street's builder)
  w.buildings.set(3, building(3, { kind: 'shop' as Building['kind'], jobs: 9, owner: 'bob', made: 5000, access: acc(ann, -1) }));
  w.buildings.set(4, building(4, { households: 1 })); // (the map's own)
  w.routes.push({ id: 1, stops: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }], buses: 1, owner: 'bob' } as World['routes'][number]);
  return w;
}

const get = (rows: PlayerStat[], id: string) => rows.find((r) => r.id === id)!;

describe('player stats', () => {
  it('credits roads, zoning, buildings and lines to whoever made them', () => {
    const rows = playerStats(world(), { nameOf: (id) => id.toUpperCase(), online: new Set(['dan']) });
    const ann = get(rows, 'ann'), bob = get(rows, 'bob'), cat = get(rows, 'cat');
    expect(ann).toMatchObject({ name: 'ANN', population: 2, buildings: 1, zoned: 0, lines: 0, last: 1000 });
    expect(ann.road).toBeCloseTo(300, -1);
    expect(bob).toMatchObject({ jobs: 9, population: 0, buildings: 1, lines: 1, stops: 3, last: 5000 });
    expect(bob.road).toBeCloseTo(100, -1);
    expect(cat).toMatchObject({ population: 4, buildings: 1, road: 0, last: 3000 });
    expect(cat.zoned).toBeCloseTo(300, -1);
    // Online with nothing built yet: listed, all noughts. Nobody's buildings are nobody's.
    expect(get(rows, 'dan')).toMatchObject({ online: true, population: 0, road: 0, buildings: 0 });
    expect(rows.map((r) => r.id).sort()).toEqual(['ann', 'bob', 'cat', 'dan']);
  });

  it('starts with the most populous, leaves out the skipped, and keeps those online and me within a limit', () => {
    const w = world();
    const rows = playerStats(w, { nameOf: (id) => id, online: new Set(['dan']), skip: (id) => id === 'cat' });
    expect(rows.map((r) => r.id)).toEqual(['ann', 'bob', 'dan']);
    expect(topStats(rows, 1, 'bob').map((r) => r.id)).toEqual(['ann', 'bob', 'dan']);
    expect(topStats(rows, 1, 'ann').map((r) => r.id)).toEqual(['ann', 'dan']);
    expect(topStats(rows, 5, 'x')).toBe(rows);
  });

  it('sorts by any column either way, ties by name', () => {
    const rows = playerStats(world(), { nameOf: (id) => id, online: new Set() });
    expect(sortStats(rows, 'population', -1).map((r) => r.id)).toEqual(['cat', 'ann', 'bob']);
    expect(sortStats(rows, 'road', 1).map((r) => r.id)).toEqual(['cat', 'bob', 'ann']);
    expect(sortStats(rows, 'name', -1).map((r) => r.id)).toEqual(['cat', 'bob', 'ann']);
    expect(sortStats(rows, 'lines', -1).map((r) => r.id)).toEqual(['bob', 'ann', 'cat']);
  });
});
