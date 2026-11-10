import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { cleanName, ENERGY, energyCost, energyMax, energyStart, NAME_MAX, SHARED_PLACE, SHARED_PLACE_COST, SHARED_ZONES } from '../src/online/shared';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';
import { fromSave, toSave } from '../src/world/save';
import { ZONE_ORDER, zoneOf, type ZoneId } from '../src/world/zoning';
import { centreOf, type BuildingKind } from '../src/world/buildings';
import { MAX_LEVEL } from '../src/config';

/** The shared world's full build options: every zone density, and the services and utilities a city needs. */
function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}
const road = (x0: number, y0: number, x1: number, y1: number): Command => ({ t: 'road', c: straight({ x: x0, y: y0 }, { x: x1, y: y1 }), type: 'street', level: 0, bridge: 'auto' });

function sharedWorld(): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  return w;
}

describe('building in the shared world', () => {
  it('zones at every density, homes, shops, offices and industry', () => {
    expect(SHARED_ZONES).toEqual(expect.arrayContaining(['res-med', 'res-high', 'com-med', 'com-high', 'office', 'industrial']));
    const zones: ZoneId[] = ['res-high', 'com-high', 'office', 'industrial'];
    const w = sharedWorld();
    zones.forEach((z, k) => {
      const x = -3750 + k * 120;
      expect(run(w, 'ann', road(x, 0, x, 300)).ok).toBe(true);
      const r = run(w, 'ann', { t: 'zone', p: { x: x + 15, y: 150 }, zone: z });
      expect(r.ok, r.text).toBe(true);
      // (the office street starts 11 m from a junction on the avenue and snaps onto it: one straight line, a little aslant;
      // the zone splits it where it was zoned, so look at both pieces)
      const near = [...w.net.segs.values()].filter((s) => w.net.nearestSeg({ x, y: 150 }, 8, (o) => o === s));
      expect(near.flatMap((s) => [zoneOf(s, 1), zoneOf(s, -1)])).toContain(z);
    });
    expect(SHARED_ZONES).toEqual(ZONE_ORDER);
  });

  it('places services and utilities beside a street, and only their builder bulldozes them', () => {
    const w = sharedWorld();
    const kinds: BuildingKind[] = ['fire', 'police', 'school', 'hospital', 'power', 'waterworks', 'sewage', 'landfill'];
    kinds.forEach((kind, k) => {
      const x = -3750 + k * 200;
      expect(run(w, 'ann', road(x, -100, x, 300)).ok).toBe(true);
      const before = w.buildings.size;
      const r = run(w, 'ann', { t: 'place', kind, p: { x: x + 40, y: 100 } });
      expect(r.ok, `${kind}: ${r.text}`).toBe(true);
      expect(w.buildings.size).toBe(before + 1);
      const b = [...w.buildings.values()].find((o) => o.kind === kind && o.owner === 'ann')!;
      expect(b.made).toBeGreaterThan(0);
    });
    const fire = [...w.buildings.values()].find((o) => o.kind === 'fire' && o.owner === 'ann')!;
    const at = centreOf(fire);
    expect(run(w, 'bob', { t: 'bulldoze', p: at }).text).toMatch(/Someone else made that/);
    expect(run(w, 'ann', { t: 'bulldoze', p: at }).ok).toBe(true);
  });

  it('places single homes, shops, offices, industry and attractions by hand, on empty land', () => {
    const w = sharedWorld();
    const kinds: BuildingKind[] = ['house', 'apartments', 'storefront', 'megamart', 'smalloffice', 'tower', 'factory', 'cinema', 'garage'];
    kinds.forEach((kind, k) => {
      const x = -3750 + k * 200;
      expect(run(w, 'ann', road(x, -100, x, 300)).ok).toBe(true);
      const r = run(w, 'ann', { t: 'place', kind, p: { x: x + 40, y: 100 } });
      expect(r.ok, `${kind}: ${r.text}`).toBe(true);
      expect([...w.buildings.values()].some((o) => o.kind === kind && o.owner === 'ann')).toBe(true);
    });
    // A stadium, out on its own (its lot is deep: the tap goes further back from the street).
    const v = sharedWorld();
    expect(run(v, 'ann', road(-3750, -200, -3750, 180)).ok).toBe(true);
    expect(run(v, 'ann', { t: 'place', kind: 'stadium', p: { x: -3650, y: 0 } }).ok).toBe(true);
    // (not on top of something already there: a house tapped onto the tower stands beside it, and the tower stays)
    const tower = [...w.buildings.values()].find((o) => o.kind === 'tower' && o.owner === 'ann')!;
    if (run(w, 'bob', { t: 'place', kind: 'house', p: centreOf(tower) }).ok) {
      const house = [...w.buildings.values()].find((o) => o.kind === 'house' && o.owner === 'bob')!;
      expect(Math.hypot(centreOf(house).x - centreOf(tower).x, centreOf(house).y - centreOf(tower).y)).toBeGreaterThan(tower.w / 2);
    }
    expect(w.buildings.get(tower.id)).toBe(tower);
  });

  it('places a building at the size picked, with its look, and refuses a size it does not come in', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road(-3750, -100, -3750, 300)).ok).toBe(true);
    expect(run(w, 'ann', road(-3350, -100, -3350, 300)).ok).toBe(true);
    const placed = (x: number, size?: string, seed?: number) => {
      const before = new Set(w.buildings.keys());
      const r = run(w, 'ann', { t: 'place', kind: 'apartments', p: { x, y: 100 }, ...(size ? { size } : {}), ...(seed !== undefined ? { seed } : {}) } as Command);
      return { r, b: [...w.buildings.values()].find((o) => !before.has(o.id)) };
    };
    const small = placed(-3725, 'small', 1), large = placed(-3325, 'large', 1);
    expect(small.r.ok, small.r.text).toBe(true);
    expect(large.r.ok, large.r.text).toBe(true);
    expect(small.b!.size).toBe('small');
    expect(large.b!.size).toBe('large');
    expect(large.b!.w * large.b!.d).toBeGreaterThan(small.b!.w * small.b!.d);
    expect(run(w, 'ann', { t: 'place', kind: 'office', p: { x: -3725, y: 260 }, size: 'tall' } as Command).text).toMatch(/does not come in that size/);
    expect(energyCost({ t: 'place', kind: 'apartments', p: { x: 0, y: 0 }, size: 'large' } as Command)!).toBeGreaterThan(energyCost({ t: 'place', kind: 'apartments', p: { x: 0, y: 0 }, size: 'small' } as Command)!);
  });

  it('slides a big lot along the street when a tap by a junction would run it into the cross street', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road(-3750, -200, -3750, 180)).ok).toBe(true);
    // (there is an old road along y = 0: a stadium centred on a tap at x + 60 used to overlap this street)
    const r = run(w, 'ann', { t: 'place', kind: 'stadium', p: { x: -3690, y: 0 } });
    expect(r.ok, r.text).toBe(true);
  });

  it('places the terminals: a rail yard and an airport', () => {
    for (const kind of ['railyard', 'airport'] as BuildingKind[]) {
      const w = sharedWorld();
      // (out in open country: an airport is 520 m by 300)
      expect(run(w, 'ann', road(-3950, -1500, -3550, -1500)).ok).toBe(true);
      const r = run(w, 'ann', { t: 'place', kind, p: { x: -3750, y: kind === 'airport' ? -1300 : -1440 } });
      expect(r.ok, `${kind}: ${r.text}`).toBe(true);
      const b = [...w.buildings.values()].find((o) => o.kind === kind && o.owner === 'ann')!;
      expect(run(w, 'bob', { t: 'bulldoze', p: centreOf(b) }).ok).toBe(false);
    }
    expect(energyCost({ t: 'place', kind: 'airport', p: { x: 0, y: 0 } })).toBe(20);
    expect(energyCost({ t: 'place', kind: 'seaport', p: { x: 0, y: 0 } })).toBe(15);
  });

  it('builds stroads and highways, on the ground or raised, up to the highest level', () => {
    const w = sharedWorld();
    const hw = (x: number, level: number): Command => ({ t: 'road', c: straight({ x, y: -200 }, { x, y: 180 }), type: 'highway', level, bridge: 'auto' });
    expect(run(w, 'ann', { ...road(-3750, -200, -3750, 180), type: 'stroad' } as Command).ok).toBe(true);
    expect(run(w, 'ann', hw(-3550, 1)).ok).toBe(true);
    expect(run(w, 'ann', hw(-3400, 0)).ok).toBe(true);
    expect(run(w, 'ann', hw(-3250, 2)).ok).toBe(true);
    expect(run(w, 'ann', hw(-3100, MAX_LEVEL + 1)).ok).toBe(false);
  });

  it('opens tram, subway and railway lines; only their owner changes them', () => {
    const w = sharedWorld();
    run(w, 'ann', road(-3750, -200, -3750, 180));
    const stops = [{ x: -3750, y: -150 }, { x: -3750, y: 150 }];
    const tram = run(w, 'ann', { t: 'route', stops, tram: true });
    expect(tram.ok, tram.text).toBe(true);
    const sub = run(w, 'ann', { t: 'route', stops: [{ x: -3720, y: -150 }, { x: -3720, y: 150 }], metro: true });
    expect(sub.ok, sub.text).toBe(true);
    const rail = run(w, 'ann', { t: 'route', stops: [{ x: -3700, y: -170 }, { x: -3700, y: 170 }], rail: true });
    expect(rail.ok, rail.text).toBe(true);
    expect(w.routes.filter((r) => r.owner === 'ann').map((r) => [!!r.tram, !!r.metro, !!r.rail])).toEqual([[true, false, false], [false, true, false], [false, true, true]]);
    const line = w.routes.find((r) => r.owner === 'ann' && r.rail)!;
    expect(run(w, 'bob', { t: 'bus', route: line.id, act: 'delete' }).ok).toBe(false);
    expect(run(w, 'ann', { t: 'bus', route: line.id, act: 'delete' }).ok).toBe(true);
    expect(energyCost({ t: 'route', stops, tram: true })).toBe(3);
    expect(energyCost({ t: 'route', stops: [...stops, ...stops], metro: true })).toBe(8);
  });

  it('subdivides a street: the houses are the player\'s, and only theirs to bulldoze', () => {
    const w = sharedWorld();
    run(w, 'ann', road(-3750, 0, -3750, 300));
    const r = run(w, 'ann', { t: 'subdivide', p: { x: -3750, y: 150 } });
    expect(r.ok, r.text).toBe(true);
    const houses = [...w.buildings.values()].filter((b) => b.kind === 'house' && b.owner === 'ann');
    expect(houses.length).toBeGreaterThan(4);
    expect(energyCost({ t: 'subdivide', p: { x: 0, y: 0 } })).toBe(3);
    expect(run(w, 'bob', { t: 'bulldoze', p: centreOf(houses[0]) }).ok).toBe(false);
    expect(run(w, 'ann', { t: 'bulldoze', p: centreOf(houses[0]) }).ok).toBe(true);
    // Bob's street beside it: he may not subdivide sides Ann zoned.
    expect(run(w, 'bob', { t: 'subdivide', p: { x: -3750, y: 150 } }).ok).toBe(false);
  });

  it('greys out nothing in the Build menu', async () => {
    const { buildCategories } = await import('../src/ui/buildMenu');
    const dimmed = buildCategories().flatMap((c) => c.items.filter((i) => !i.allowed).map((i) => i.id));
    expect(dimmed).toEqual([]);
  });

  it('charges more energy for bigger places', () => {
    const cost = (kind: BuildingKind) => energyCost({ t: 'place', kind, p: { x: 0, y: 0 } });
    expect(cost('park')).toBe(2);
    expect(cost('fire')!).toBeLessThan(cost('hospital')!);
    expect(cost('wind')!).toBeLessThan(cost('power')!);
    expect(cost('primary')!).toBeLessThan(cost('college')!);
    expect(cost('house')!).toBeLessThan(cost('apartments')!);
    expect(cost('smalloffice')!).toBeLessThan(cost('tower')!);
    expect(cost('cinema')!).toBeLessThan(cost('stadium')!);
    for (const kind of SHARED_PLACE) expect(SHARED_PLACE_COST[kind]).toBeGreaterThan(0);
  });
});

describe('the energy bar', () => {
  it('holds 50 for a guest and 100 for an account, full from the start', () => {
    expect(energyMax(true)).toBe(50);
    expect(energyMax(false)).toBe(100);
    expect(energyStart(true)).toBe(50);
    expect(energyStart(false)).toBe(100);
    expect(ENERGY.refillMs).toBe(60_000);
  });

  it('has room for the biggest single thing a guest may place', () => {
    for (const kind of SHARED_PLACE) expect(SHARED_PLACE_COST[kind]!).toBeLessThanOrEqual(energyMax(true));
  });
});

describe('naming what you made', () => {
  /** A fire station of ann's beside a street of hers, and the spot to tap it. */
  function station() {
    const w = sharedWorld();
    expect(run(w, 'ann', road(-3750, -100, -3750, 300)).ok).toBe(true);
    expect(run(w, 'ann', { t: 'place', kind: 'fire', p: { x: -3710, y: 100 } }).ok).toBe(true);
    const b = [...w.buildings.values()].find((o) => o.kind === 'fire' && o.owner === 'ann')!;
    return { w, b, at: centreOf(b) };
  }

  it('lets the owner rename it, and nobody else', () => {
    const { w, b, at } = station();
    expect(energyCost({ t: 'rename', p: at, name: 'x' })).toBe(0);
    const r = run(w, 'bob', { t: 'rename', p: at, name: 'Bob was here' });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/Someone else made that/);
    expect(b.name).toBeUndefined();
    expect(run(w, 'ann', { t: 'rename', p: at, name: '  Station   No. 9 ' }).ok).toBe(true);
    expect(b.name).toBe('Station No. 9');
  });

  it('checks the name: text, not too long, no slurs; empty gives the usual name back', () => {
    const { w, b, at } = station();
    expect(cleanName('a\u0000b\nc')).toBe('a b c');
    expect(cleanName(42)).toBeNull();
    expect(run(w, 'ann', { t: 'rename', p: at, name: 42 as unknown as string }).ok).toBe(false);
    expect(run(w, 'ann', { t: 'rename', p: at, name: 'x'.repeat(NAME_MAX + 1) }).text).toMatch(/Too long/);
    expect(run(w, 'ann', { t: 'rename', p: at, name: '🚒'.repeat(NAME_MAX) }).ok).toBe(true); // (letters, not UTF-16 units)
    expect(run(w, 'ann', { t: 'rename', p: at, name: 'heil hitler' }).ok).toBe(false);
    expect(run(w, 'ann', { t: 'rename', p: at, name: '   ' }).ok).toBe(true);
    expect(b.name).toBeUndefined();
    expect(run(w, 'ann', { t: 'rename', p: { x: -3000, y: 2000 }, name: 'Nothing' }).text).toMatch(/Nothing to name/);
  });

  it('can be undone, and is kept with the world and sent as part of the building', () => {
    const { w, b, at } = station();
    const r = run(w, 'ann', { t: 'rename', p: at, name: 'Old Number Nine' });
    expect(r.ok && r.undo).toBeTruthy();
    if (r.ok) expect(r.undo!()).toBeNull();
    expect(b.name).toBeUndefined();
    expect(run(w, 'ann', { t: 'rename', p: at, name: 'Old Number Nine' }).ok).toBe(true);
    // (the server saves and sends buildings whole, as JSON)
    const again = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(w, 'region', 0))), again);
    expect(again.buildings.get(b.id)!.name).toBe('Old Number Nine');
  });
});

describe('a cargo port on the shore, in the shared world', () => {
  it('fills in its ground, and an undo gives the water back', async () => {
    const { coastX, terrainStamps, waterDepth } = await import('../src/world/water');
    const w = sharedWorld();
    const y = 1000, x = coastX(y) - 10;
    expect(run(w, 'ann', { t: 'road', c: straight({ x, y: y - 190 }, { x, y: y + 190 }), type: 'avenue', level: 0, bridge: 'auto' }).text).toMatch(/built/i);
    const yard = { x: x + 80, y }, had = terrainStamps().length, wet = waterDepth(yard.x, yard.y);
    expect(wet).toBeGreaterThan(-3); // (water, or the bank: no lot may stand there)
    const r = run(w, 'ann', { t: 'place', kind: 'seaport', p: { x: x + 60, y } });
    expect(r.ok, r.text).toBe(true);
    expect(terrainStamps().length).toBeGreaterThan(had);
    expect(waterDepth(yard.x, yard.y)).toBeLessThan(-3);
    expect(r.ok && r.undo!()).toBeNull();
    expect(terrainStamps().length).toBe(had);
    expect(waterDepth(yard.x, yard.y)).toBeCloseTo(wet);
  });

  it('in a blueprint refused part way, gives the water back with everything else', async () => {
    const { coastX, terrainStamps, waterDepth } = await import('../src/world/water');
    const w = sharedWorld();
    const y = 1000, x = coastX(y) - 10, yard = { x: x + 80, y }, had = terrainStamps().length, wet = waterDepth(yard.x, yard.y);
    const roads = w.net.segs.size, lots = w.buildings.size;
    // The shore road, the port on it (which fills in its yard), and a road too long to build: none of it stands.
    const r = run(w, 'ann', { t: 'blueprint', items: [
      { t: 'road', c: straight({ x, y: y - 190 }, { x, y: y + 190 }), type: 'avenue', level: 0, bridge: 'auto' },
      { t: 'place', kind: 'seaport', p: { x: x + 60, y } },
      road(x - 900, y, x - 100, y),
    ] });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/Piece 3 of 3/);
    expect(w.net.segs.size).toBe(roads);
    expect(w.buildings.size).toBe(lots);
    expect(terrainStamps().length).toBe(had);
    expect(waterDepth(yard.x, yard.y)).toBeCloseTo(wet);
  });

  it('slides along the shore road, past a road out on the water where it was put', async () => {
    const { coastX, terrainStamps } = await import('../src/world/water');
    const w = sharedWorld();
    const y = 1000, x = coastX(y) - 10;
    expect(run(w, 'ann', { t: 'road', c: straight({ x, y: y - 190 }, { x, y: y + 190 }), type: 'avenue', level: 0, bridge: 'auto' }).ok).toBe(true);
    w.net.addRoad(straight({ x: x + 110, y: y + 50 }, { x: x + 110, y: y + 110 }), 'street', 0); // (a jetty, across where the yard would be)
    const had = terrainStamps().length;
    const r = run(w, 'ann', { t: 'place', kind: 'seaport', p: { x: x + 40, y: y + 60 } });
    expect(r.ok, r.text).toBe(true);
    const port = [...w.buildings.values()].find((b) => b.kind === 'seaport')!;
    expect(port.oy).toBeLessThan(y + 60);
    expect(terrainStamps().length).toBeGreaterThan(had);
  });
});
