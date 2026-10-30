import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { ENERGY, energyCost, energyMax, energyStart, SHARED_PLACE, SHARED_PLACE_COST, SHARED_ZONES } from '../src/online/shared';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';
import { ZONE_ORDER, zoneOf, type ZoneId } from '../src/world/zoning';
import { centreOf, type BuildingKind } from '../src/world/buildings';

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
      const s = w.net.nearestSeg({ x, y: 150 }, 4)!.seg;
      expect([zoneOf(s, 1), zoneOf(s, -1)]).toContain(z);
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
    // (not on top of something already there)
    const tower = [...w.buildings.values()].find((o) => o.kind === 'tower' && o.owner === 'ann')!;
    expect(run(w, 'bob', { t: 'place', kind: 'house', p: centreOf(tower) }).ok).toBe(false);
  });

  it('still refuses the transit terminals', () => {
    const w = sharedWorld();
    run(w, 'ann', road(-3750, 0, -3750, 300));
    for (const kind of ['airport', 'seaport', 'railyard'] as BuildingKind[]) {
      expect(SHARED_PLACE).not.toContain(kind);
      expect(energyCost({ t: 'place', kind, p: { x: -3710, y: 150 } })).toBeNull();
      expect(run(w, 'ann', { t: 'place', kind, p: { x: -3710, y: 150 } }).ok).toBe(false);
    }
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
