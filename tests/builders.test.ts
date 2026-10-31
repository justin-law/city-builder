import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { BUILDER_PALETTE, builderColours, builderKey, buildsOnMap, colourFor, idHash, ME_COLOUR, NOBODY_COLOUR, zonedBy } from '../src/online/builders';
import { playerStats } from '../src/online/playerStats';
import type { Building } from '../src/world/buildings';
import { World } from '../src/world/world';
import { setZone } from '../src/world/zoning';

const building = (id: number, over: Partial<Building>): Building => ({ id, kind: 'house', households: 0, jobs: 0, access: null, ...over }) as Building;

/** Ann's street, its right side zoned by Cat (two houses grown there), its left zoned once by Ann and cleared; Bob's shop on it; a house of the map's own. */
function world() {
  const w = new World();
  const [ann] = w.net.addRoad(straight({ x: 0, y: 0 }, { x: 300, y: 0 }), 'street', 0);
  const [start] = w.net.addRoad(straight({ x: 0, y: 600 }, { x: 100, y: 600 }), 'street', 0);
  const a = w.net.segs.get(ann)!;
  a.owner = 'ann';
  setZone(a, 1, 'res-low'); a.zoneBy = { r: ['cat', 3000], l: ['ann', 500] };
  const acc = (seg: number, side: 1 | -1) => ({ seg, t: 0.5, side, x: 0, y: 0 });
  w.buildings.set(1, building(1, { households: 9, access: acc(ann, 1) }));
  w.buildings.set(2, building(2, { households: 9, access: acc(ann, 1) }));
  w.buildings.set(3, building(3, { jobs: 5, owner: 'bob', access: acc(ann, -1) }));
  w.buildings.set(4, building(4, { households: 1, access: acc(start, 1) }));
  return w;
}

describe('player builds map', () => {
  it('credits what is on the map as the stats do', () => {
    const w = world();
    const a = [...w.net.segs.values()].find((s) => s.owner === 'ann')!;
    expect(zonedBy(a, 'r')).toBe('cat');
    expect(zonedBy(a, 'l')).toBeUndefined(); // (zoned once, cleared since)
    // Ann: her street. Cat: the zoned side and the two houses on it. Bob: his shop. The map's own house: nobody's.
    expect(Object.fromEntries(buildsOnMap(w))).toEqual({ ann: 1, cat: 3, bob: 1 });
  });

  it('gives you your blue, everyone else a distinct colour that stays theirs', () => {
    const ids = ['p1', 'p2', 'p3', 'p4', 'me', 'p5'];
    const c = builderColours(ids, 'me');
    expect(c.get('me')).toBe(ME_COLOUR);
    const others = ids.filter((id) => id !== 'me').map((id) => c.get(id)!);
    expect(new Set(others).size).toBe(others.length);
    for (const col of others) { expect(BUILDER_PALETTE).toContain(col); expect(col).not.toBe(ME_COLOUR); }
    // The first in the list gets their hashed colour, whoever else is about.
    expect(c.get('p1')).toBe(BUILDER_PALETTE[idHash('p1') % BUILDER_PALETTE.length]);
    expect(builderColours(['p1', 'zz'], 'me').get('p1')).toBe(c.get('p1'));
    // More players than colours: no one goes without, colours repeat.
    const many = builderColours(Array.from({ length: 30 }, (_, k) => `q${k}`), 'me');
    expect(many.size).toBe(30);
    expect(new Set(many.values()).size).toBe(BUILDER_PALETTE.length);
  });

  it('keys you first, then the most populous, and counts the rest', () => {
    const w = world();
    const stats = playerStats(w, { nameOf: (id) => id.toUpperCase(), online: new Set() });
    const key = builderKey(buildsOnMap(w), stats, 'me', 2);
    expect(key.rows.map((r) => r.id)).toEqual(['me', 'cat', 'ann']);
    expect(key.rows.map((r) => r.name)).toEqual(['You', 'CAT', 'ANN']);
    expect(key.rows.find((r) => r.mine)?.colour).toBe(ME_COLOUR);
    expect(key.others).toBe(1); // (Bob)
    expect(key.colours.has('bob')).toBe(true);
    // Before the stats list comes: by how much of theirs is on the map.
    expect(builderKey(buildsOnMap(w), null, 'me', 1).rows.map((r) => r.id)).toEqual(['me', 'cat']);
  });

  it('greys out nobody, and everyone but the player picked out', () => {
    const colours = builderColours(['ann', 'bob'], 'bob');
    expect(colourFor(undefined, colours, null)).toBe(NOBODY_COLOUR);
    expect(colourFor('ann', colours, null)).toBe(colours.get('ann'));
    expect(colourFor('ann', colours, 'bob')).toBe(NOBODY_COLOUR);
    expect(colourFor('bob', colours, 'bob')).toBe(ME_COLOUR);
    expect(colourFor('stranger', colours, null)).toBe(NOBODY_COLOUR);
  });
});
