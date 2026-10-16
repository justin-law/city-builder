import { afterAll, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand } from '../src/online/commands';
import { centreOf } from '../src/world/buildings';
import { mapId, setMap } from '../src/world/maps';
import { onStatenIsland } from '../src/world/nyc';
import { PLOT } from '../src/world/plots';
import { buildRegion, DOWNTOWN } from '../src/world/region';
import { fromSave, toSave, type SaveData } from '../src/world/save';
import { transplantToNYC } from '../src/world/transplant';
import { waterDepth } from '../src/world/water';
import { World } from '../src/world/world';

/** How many of a player's buildings have road all the way to downtown. */
function joinedUp(w: World, id: string): number {
  const adj = new Map<number, number[]>();
  for (const s of w.net.segs.values()) { (adj.get(s.a) ?? adj.set(s.a, []).get(s.a)!).push(s.b); (adj.get(s.b) ?? adj.set(s.b, []).get(s.b)!).push(s.a); }
  const start = [...w.net.nodes.values()].sort((a, b) => Math.hypot(a.x - DOWNTOWN.x, a.y - DOWNTOWN.y) - Math.hypot(b.x - DOWNTOWN.x, b.y - DOWNTOWN.y))[0];
  const reached = new Set([start.id]), todo = [start.id];
  while (todo.length) for (const q of adj.get(todo.pop()!) ?? []) if (!reached.has(q)) { reached.add(q); todo.push(q); }
  return [...w.buildings.values()].filter((b) => w.plots!.ownerAt(centreOf(b)) === id && b.access && w.net.segs.has(b.access.seg) && (reached.has(w.net.segs.get(b.access.seg)!.a) || reached.has(w.net.segs.get(b.access.seg)!.b))).length;
}

/** A region with two towns: Ann's, in one piece on the north avenue, and Bob's, in two pieces apart. */
function twoTowns(): { save: SaveData; count: (id: string) => number; joined: (id: string) => number } {
  setMap('region');
  const w = new World();
  buildRegion(w);
  const plots = w.plots!;
  const town = (id: string, plot: number, more: number[]) => {
    plots.as(id);
    plots.grant(id, 500);
    plots.pay(id, 10_000_000);
    expect(applyCommand(w, { t: 'claim', plot }).ok).toBe(true);
    for (const k of more) expect(applyCommand(w, { t: 'claim', plot: k }).ok).toBe(true);
    const c = plots.corner(plot);
    // (right across the plot: where its edge is one of the region's avenues, the streets join it)
    for (const dy of [150, 350]) applyCommand(w, { t: 'road', c: straight({ x: c.x + 2, y: c.y + dy }, { x: c.x + 498, y: c.y + dy }), type: 'street', level: 0, bridge: 'auto' });
    w.commit();
    for (const dx of [120, 300]) for (const dy of [150, 350]) applyCommand(w, { t: 'subdivide', p: { x: c.x + dx, y: c.y + dy } });
    w.commit();
  };
  // (the north avenue runs up x = DOWNTOWN.x: plots either side of it, well north of downtown)
  const at = (x: number, y: number) => plots.at({ x, y });
  town('ann', at(DOWNTOWN.x + 250, 2250), [at(DOWNTOWN.x + 750, 2250), at(DOWNTOWN.x + 250, 2750)]);
  town('bob', at(DOWNTOWN.x - 250, 3250), []);
  town('bob', at(-3250, 250), [at(-3250, -250)]);
  plots.as('ann');
  w.goals.setTier('ann', 2);
  const count = (id: string) => [...w.buildings.values()].filter((b) => plots.ownerAt(centreOf(b)) === id).length;
  return { save: JSON.parse(JSON.stringify(toSave(w, 'region', 9 * 3600))) as SaveData, count, joined: (id: string) => joinedUp(w, id) };
}

describe('moving towns onto Staten Island', () => {
  afterAll(() => { setMap('region'); });

  it('brings each player\'s land, roads, buildings, money and standing, onto dry Staten Island land joined to an avenue', () => {
    const { save: src, count, joined } = twoTowns();
    const before = { ann: count('ann'), bob: count('bob') }, wasJoined = { ann: joined('ann'), bob: joined('bob') };
    expect(wasJoined.ann).toBeGreaterThan(0);
    expect(before.ann).toBeGreaterThan(10);
    expect(before.bob).toBeGreaterThan(10);
    const srcPlots = new Map(src.world.plots!.owner);
    const cash = new Map(src.world.plots!.cashes), influence = new Map(src.world.plots!.influences);

    const { save, report } = transplantToNYC(src, ['ann', 'bob']);
    expect(mapId()).toBe('nyc');
    expect(save.map).toBe('nyc');
    expect(report.players.find((p) => p.id === 'bob')!.groups).toHaveLength(2);
    for (const p of report.players) expect(p.left.buildings).toBe(0);

    // Loaded as the server would load it: each player, by the same id, holds the same number of plots, all on Staten Island.
    const w = new World();
    fromSave(JSON.parse(JSON.stringify(save)) as SaveData, w);
    const plots = w.plots!;
    for (const id of ['ann', 'bob']) {
      plots.as(id);
      expect(plots.owned.size).toBe([...srcPlots.values()].filter((o) => o === id).length);
      for (const k of plots.owned) { const c = plots.corner(k); expect(onStatenIsland({ x: c.x + PLOT / 2, y: c.y + PLOT / 2 })).toBe(true); }
      expect(plots.cashOf(id)).toBe(cash.get(id));
      expect(plots.influenceOf(id)).toBe(influence.get(id));
      // Every building came, on dry land, on the player's land.
      const mine = [...w.buildings.values()].filter((b) => plots.ownerAt(centreOf(b)) === id);
      expect(mine.length).toBe(before[id as 'ann' | 'bob']);
      for (const b of mine) { const c = centreOf(b); expect(waterDepth(c.x, c.y)).toBeLessThan(0); expect(b.access && w.net.segs.has(b.access.seg)).toBeTruthy(); }
    }
    expect(w.goals.tierOf('ann')).toBe(2);
    // Nobody else's land came.
    expect(new Set(plots.owner.values())).toEqual(new Set(['ann', 'bob']));
    // Whatever had road to downtown before still does, to Midtown now (and the pieces' new avenues may join more).
    for (const id of ['ann', 'bob'] as const) expect(joinedUp(w, id)).toBeGreaterThanOrEqual(wasJoined[id]);
  }, 180_000); // (it builds a region and a New York world, Manhattan and all)
});
