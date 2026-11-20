import { afterEach, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { SHARED_ZONES } from '../src/online/shared';
import { planBuilding, previewSize, setTowerScale, type Block, type Building, type BuildingKind } from '../src/world/buildings';
import { buildRegion } from '../src/world/region';
import { fromSave, migrate, parseSave, SAVE_VERSION, toSave, type SaveData } from '../src/world/save';
import { densityOf, heightOf, modelName, sizeOf, sizesOf, TOWER_CAP } from '../src/world/sizes';
import { World } from '../src/world/world';
import { setZone, ZONE_KEYS, ZONE_ORDER, zoneAllows, zoneOf, zoneNote, ZONES, type ZoneId } from '../src/world/zoning';

/** A grid of avenues, every side of every road on it in this zone (an open block: 200 m a side). */
function grid(zone: ZoneId, n = 3): World {
  const w = new World(), X0 = -1500, Y0 = -400, B = 200;
  for (let k = 0; k <= n; k++) {
    w.addRoad(straight({ x: X0 + k * B, y: Y0 }, { x: X0 + k * B, y: Y0 + n * B }), 'avenue', 0);
    w.addRoad(straight({ x: X0, y: Y0 + k * B }, { x: X0 + n * B, y: Y0 + k * B }), 'avenue', 0);
  }
  w.commit();
  for (const s of w.net.segs.values()) setZone(s, 0, zone);
  w.commit();
  return w;
}

/** Everything of these kinds that the zone will take, at this tower scale, grown to a standstill. */
function saturate(w: World, kinds: BuildingKind[], scale: number): Building[] {
  for (let misses = 0; misses < 20;) {
    setTowerScale(scale);
    const b = w.growth.placeCommercial(kinds[misses % kinds.length]);
    if (b) { misses = 0; w.commit(); } else misses++;
  }
  return [...w.buildings.values()];
}

const SEEDS = Array.from({ length: 300 }, (_, k) => k * 7919 + 3);
const asOld = (w: World, version = 9) => { const d = JSON.parse(JSON.stringify(toSave(w, 'sandbox', 0))) as SaveData; d.version = version; delete d.towerZones; return d; };

/** A building as an old save has it: on this side of this road, with its roof at height `h`. */
function standing(w: World, kind: BuildingKind, segId: number, side: 1 | -1, h: number, more: Partial<Building> = {}): Building {
  const b = planBuilding(w.net, kind, w.net.segs.get(segId)!, 0.5, side, 7);
  const mass: Block = { u: 0, v: 20, w: 20, d: 20, h, color: '#888888', roof: 'flat' };
  Object.assign(b, { blocks: [mass] }, more);
  w.buildings.set(b.id, b);
  return b;
}

/** Two long roads in a world: their segments' ids. */
function twoRoads(zones: [ZoneId, ZoneId, ZoneId, ZoneId]): { w: World; a: number; b: number } {
  const w = new World();
  w.addRoad(straight({ x: -1500, y: 300 }, { x: -800, y: 300 }), 'avenue', 0);
  w.addRoad(straight({ x: -1500, y: 800 }, { x: -800, y: 800 }), 'avenue', 0);
  w.commit();
  const [sa, sb] = [...w.net.segs.values()];
  setZone(sa, 1, zones[0]); setZone(sa, -1, zones[1]); setZone(sb, 1, zones[2]); setZone(sb, -1, zones[3]);
  return { w, a: sa.id, b: sb.id };
}

describe('tower zones', () => {
  afterEach(() => setTowerScale(1));

  it('are zones like any other: named, coloured, offered, with the older zones keeping their number keys', () => {
    for (const z of ['res-tower', 'com-tower'] as const) {
      expect(ZONE_ORDER).toContain(z);
      expect(SHARED_ZONES).toContain(z);
      expect(ZONES[z].color).toMatch(/^#/);
      expect(zoneNote(z)).toMatch(/nothing else/);
    }
    expect(ZONE_ORDER.indexOf('res-tower')).toBe(ZONE_ORDER.indexOf('res-high') + 1);
    expect(ZONE_ORDER.indexOf('com-tower')).toBe(ZONE_ORDER.indexOf('com-high') + 1);
    expect(ZONE_KEYS).toEqual(['res-low', 'res-med', 'res-high', 'com-low', 'com-med', 'office', 'com-high', 'industrial', 'farm']);
  });

  it('each builds its own skyscraper and nothing else, and no other zone builds one', () => {
    for (const kind of ['apartments', 'tower'] as const) {
      expect(sizesOf(kind)).toContain('tall');
      expect(densityOf(kind, 'tall')).toBe('tower');
      expect(modelName(kind, 'tall')).not.toBe('Tall');
    }
    expect(zoneAllows('res-tower', 'apartments', 'tall')).toBe(true);
    expect(zoneAllows('com-tower', 'tower', 'tall')).toBe(true);
    for (const size of ['small', 'medium', 'large'] as const) {
      expect(zoneAllows('res-tower', 'apartments', size), size).toBe(false);
      expect(zoneAllows('com-tower', 'tower', size), size).toBe(false);
    }
    for (const kind of ['house', 'rowhouse', 'walkup', 'tower', 'office', 'shops', 'smalloffice'] as const) expect(zoneAllows('res-tower', kind), kind).toBe(false);
    for (const kind of ['apartments', 'office', 'shops', 'smalloffice', 'storefront', 'megamart'] as const) expect(zoneAllows('com-tower', kind), kind).toBe(false);
    for (const z of ZONE_ORDER.filter((x) => x !== 'res-tower' && x !== 'com-tower')) {
      for (const kind of ['apartments', 'tower'] as const) expect(zoneAllows(z, kind, 'tall'), `${kind} on ${z}`).toBe(false);
    }
  });

  it('nothing laid out for high-density land stands over the cap, however big the city', () => {
    for (const scale of [0.7, 1, 1.5, 2.2]) {
      setTowerScale(scale);
      for (const kind of ['tower', 'apartments', 'office', 'walkup'] as const) for (const size of ['small', 'medium', 'large'] as const) {
        for (const seed of SEEDS) {
          const b = previewSize(kind, size, seed);
          expect(heightOf(b), `${kind} ${size} seed ${seed} at scale ${scale}`).toBeLessThanOrEqual(TOWER_CAP);
        }
      }
    }
  });

  it('high-density and office land, grown to a standstill in a big city, stays under the cap and grows no skyscraper model', () => {
    for (const [zone, kinds] of [['res-high', ['apartments']], ['com-high', ['tower', 'office']], ['office', ['tower', 'office']]] as [ZoneId, BuildingKind[]][]) {
      const built = saturate(grid(zone), kinds, 2.2);
      expect(built.length, zone).toBeGreaterThan(10);
      for (const b of built) {
        expect(heightOf(b), `${b.kind} on ${zone}`).toBeLessThanOrEqual(TOWER_CAP);
        expect(sizeOf(b), `${b.kind} on ${zone}`).not.toBe('tall');
      }
    }
  }, 60_000);

  it('the CBD towers zone fills with skyscrapers over the cap, in a small city too', () => {
    for (const scale of [1, 2.2]) {
      const built = saturate(grid('com-tower'), ['tower'], scale);
      expect(built.length).toBeGreaterThan(20); // (a tower on most of 2.4 km of each side)
      for (const b of built) {
        expect(b.kind).toBe('tower');
        expect(sizeOf(b)).toBe('tall');
        expect(heightOf(b)).toBeGreaterThanOrEqual(TOWER_CAP);
        expect(b.jobs).toBeGreaterThan(200);
      }
    }
  }, 60_000);

  it('the residential towers zone fills with towers of flats, some over the cap', () => {
    const built = saturate(grid('res-tower'), ['apartments'], 2.2);
    expect(built.length).toBeGreaterThan(20);
    for (const b of built) {
      expect(b.kind).toBe('apartments');
      expect(sizeOf(b)).toBe('tall');
      expect(b.households).toBeGreaterThan(50);
    }
    expect(built.filter((b) => heightOf(b) > TOWER_CAP).length).toBeGreaterThan(built.length / 4);
  }, 60_000);

  it('they grow of themselves, online and in single player, wherever they are zoned', () => {
    const input = (drivers: number) => ({ drivers, employed: drivers, approval: 60, segVolume: new Map<number, number>() });
    for (const zone of ['res-tower', 'com-tower'] as const) {
      const online = grid(zone);
      online.growth.boom = true; // (the shared world: every meter full)
      for (let k = 0; k < 40; k++) online.growth.pulse(input(0), 0.17);
      const grown = [...online.buildings.values()];
      expect(grown.length, `${zone} online`).toBeGreaterThan(5);
      expect(grown.every((b) => sizeOf(b) === 'tall'), `${zone} online`).toBe(true);
    }
    const solo = grid('com-tower');
    solo.growth.demand = { r: 1, c: 1, o: 1, i: 1 };
    const before = solo.buildings.size;
    for (let h = 0; h < 48; h++) solo.growth.hour(h, input(4000));
    expect(solo.buildings.size).toBeGreaterThan(before);
    expect([...solo.buildings.values()].some((b) => b.kind === 'tower' && sizeOf(b) === 'tall')).toBe(true);
  }, 60_000);

  it('the shared world takes them from a player, and the inspector says what they are waiting for', () => {
    const w = new World();
    buildRegion(w);
    w.plots!.sharedWorld = true;
    const run = (cmd: Command) => { w.plots!.as('ann'); const r = applyCommand(w, cmd); if (r.ok) w.commit(); return r; };
    expect(run({ t: 'road', c: straight({ x: -3750, y: 0 }, { x: -3750, y: 300 }), type: 'street', level: 0, bridge: 'auto' }).ok).toBe(true);
    const r = run({ t: 'zone', p: { x: -3735, y: 150 }, zone: 'com-tower' });
    expect(r, r.text).toMatchObject({ ok: true });
    expect(r.text).toMatch(/office towers/);
    const seg = [...w.net.segs.values()].find((s) => zoneOf(s, 1) === 'com-tower' || zoneOf(s, -1) === 'com-tower')!;
    w.growth.demand = { r: 1, c: 1, o: 1, i: 1 };
    expect(w.growth.frontageReport(seg).find((f) => f.zone === 'com-tower')!.note).toMatch(/tower/);
  });
});

describe('saves from before tower zones', () => {
  it('go by the mark, not the version: a version 10 save from another branch migrates, and keeps what that branch wrote', () => {
    const { w, a } = twoRoads(['com-high', 'res-high', 'res-low', 'res-low']);
    standing(w, 'tower', a, 1, 300);
    standing(w, 'apartments', a, -1, 200, { size: 'tall' });
    const d = asOld(w, 10) as SaveData;
    (d as unknown as { mapRecord: unknown }).mapRecord = { id: 'region' }; // (the global-map branch's version 10, as it first was)
    const again = new World();
    fromSave(d, again);
    expect(d.version).toBe(SAVE_VERSION);
    expect(d.towerZones).toBe(1);
    expect(d.mapRecord).toEqual({ id: 'region' });
    expect([zoneOf(again.net.segs.get(a)!, 1), zoneOf(again.net.segs.get(a)!, -1)]).toEqual(['com-tower', 'res-tower']);
  });

  it('a save with the mark is left alone, at any version', () => {
    const { w, a } = twoRoads(['com-high', 'res-high', 'res-low', 'res-low']);
    standing(w, 'tower', a, 1, 300);
    standing(w, 'apartments', a, -1, 200, { size: 'tall' });
    for (const version of [10, SAVE_VERSION]) {
      const d = asOld(w, version);
      d.towerZones = 1;
      const zones = JSON.stringify(d.net.segs.map((s) => s.zones));
      migrate(d);
      expect(JSON.stringify(d.net.segs.map((s) => s.zones)), `version ${version}`).toBe(zones);
    }
  });

  it('migrating twice changes nothing, even with the mark lost in between', () => {
    const { w, a } = twoRoads(['com-high', 'res-high', 'res-low', 'res-low']);
    standing(w, 'tower', a, 1, 300);
    standing(w, 'apartments', a, -1, 200, { size: 'tall' });
    const d = migrate(asOld(w)), once = JSON.stringify(d);
    expect(JSON.stringify(migrate(d))).toBe(once);
    delete d.towerZones;
    expect(JSON.stringify(migrate(d))).toBe(once);
  });

  it('a side of a road with a skyscraper on it becomes the matching tower zone; everything else stays', () => {
    const { w, a, b } = twoRoads(['res-high', 'com-high', 'res-high', 'com-high']);
    standing(w, 'apartments', a, 1, 200, { size: 'tall' }); // residential tower, as growth built them
    standing(w, 'tower', a, -1, TOWER_CAP + 50);
    standing(w, 'apartments', b, 1, 50); // an apartment block
    standing(w, 'tower', b, -1, TOWER_CAP - 10); // a downtown tower under the cap
    const kept = JSON.stringify([...w.buildings.values()]);
    const again = new World();
    fromSave(asOld(w), again);
    expect([zoneOf(again.net.segs.get(a)!, 1), zoneOf(again.net.segs.get(a)!, -1)]).toEqual(['res-tower', 'com-tower']);
    expect([zoneOf(again.net.segs.get(b)!, 1), zoneOf(again.net.segs.get(b)!, -1)]).toEqual(['res-high', 'com-high']);
    expect(JSON.stringify([...again.buildings.values()])).toBe(kept); // (every building stands as it was)
  });

  it('a residential tower of any height moves: high-density land no longer grows the model', () => {
    const { w, a } = twoRoads(['res-high', 'res-high', 'res-low', 'res-low']);
    standing(w, 'apartments', a, 1, 60, { size: 'tall' });
    const again = new World();
    fromSave(asOld(w), again);
    expect([zoneOf(again.net.segs.get(a)!, 1), zoneOf(again.net.segs.get(a)!, -1)]).toEqual(['res-tower', 'res-high']);
  });

  it('leaves alone other zones, hand-placed towers, and towers on land they have nothing to do with', () => {
    const { w, a, b } = twoRoads(['office', 'com-med', 'com-high', 'res-high']);
    standing(w, 'tower', a, 1, 300); // office land: capped from now on, but what stands there is no reason to rezone it
    standing(w, 'tower', a, -1, 300);
    standing(w, 'tower', b, 1, 300, { handPlaced: true });
    standing(w, 'tower', b, -1, 300); // (an office tower on homes' land: a leftover of a rezoning)
    const again = new World();
    fromSave(asOld(w), again);
    expect([zoneOf(again.net.segs.get(a)!, 1), zoneOf(again.net.segs.get(a)!, -1)]).toEqual(['office', 'com-med']);
    expect([zoneOf(again.net.segs.get(b)!, 1), zoneOf(again.net.segs.get(b)!, -1)]).toEqual(['com-high', 'res-high']);
  });

  it('keeps side and road straight, and still reads a much older save, as the server and a file import both do', () => {
    const { w, a } = twoRoads(['com-high', 'com-high', 'res-low', 'res-low']);
    standing(w, 'tower', a, -1, 300);
    const one = asOld(w, 8);
    const again = new World();
    fromSave(one, again); // (what server/main.ts does with its world file)
    expect(one.version).toBe(SAVE_VERSION);
    expect([zoneOf(again.net.segs.get(a)!, 1), zoneOf(again.net.segs.get(a)!, -1)]).toEqual(['com-high', 'com-tower']);
    const read = parseSave(JSON.stringify(asOld(w)));
    expect(read.version).toBe(SAVE_VERSION);
    expect(read.net.segs.find((s) => s.id === a)!.zones).toEqual({ r: 'com-high', l: 'com-tower' });
    expect(SAVE_VERSION).toBe(11);
  });

  it('a migrated save saves and loads again unchanged, and a new save is not migrated', () => {
    const { w, a } = twoRoads(['com-high', 'res-tower', 'res-low', 'res-low']);
    standing(w, 'tower', a, 1, 300);
    const first = new World();
    fromSave(asOld(w), first);
    const second = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(first, 'sandbox', 0))), second);
    expect([zoneOf(second.net.segs.get(a)!, 1), zoneOf(second.net.segs.get(a)!, -1)]).toEqual(['com-tower', 'res-tower']);
    // (a tall tower saved since, on land rezoned CBD by hand, is that player's business)
    standing(first, 'tower', a, 1, 300);
    setZone(first.net.segs.get(a)!, 1, 'com-high');
    const third = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(first, 'sandbox', 0))), third);
    expect(zoneOf(third.net.segs.get(a)!, 1)).toBe('com-high');
  });
});
