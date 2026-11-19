import { afterEach, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { planBuilding, planBuildingFacing } from '../src/world/buildings';
import { flavourAt } from '../src/world/climate';
import { isMapRecord, MAPS, setMap } from '../src/world/maps';
import { bandRegion, COUNTRY_REGION, forceRegion, localShare, pickStyle, regionById, regionIdOf, regionOf, REGIONS, STYLES, SUBDIVISIONS, worldRegion } from '../src/world/regions';
import { fromSave, toSave } from '../src/world/save';
import { World } from '../src/world/world';

const key = (id: number) => regionById(id)?.key;

describe('architecture regions', () => {
  afterEach(() => { forceRegion(null); setMap('region'); });

  it('keeps every id for good: the numbers never change or repeat', () => {
    // (append-only: a saved world or building holds these numbers)
    expect(REGIONS.map((r) => `${r.id}:${r.key}`)).toEqual([
      '1:northAmerica', '2:usNortheast', '3:latinAmerica', '4:mediterranean', '5:westernEurope', '6:centralEurope', '7:nordic', '8:britishIsles',
      '9:easternEurope', '10:mena', '11:southAsia', '12:china', '13:japanKorea', '14:southeastAsia', '15:subSaharan', '16:oceania', '17:sunBelt']);
    // (those there are keep their numbers; new ones only come after)
    expect(STYLES.map((s) => `${s.id}:${s.kind}:${s.key}`).slice(0, 19)).toEqual(['1:rowhouse:terrace', '2:rowhouse:brownstone', '3:walkup:walkup', '4:walkup:brickWalkup', '5:walkup:tripleDecker',
      '6:house:suburban', '7:house:nordicHouse', '8:house:medHouse', '9:house:whiteCube', '10:rowhouse:nordicRow', '11:rowhouse:medRow', '12:walkup:nordicWalkup',
      '13:walkup:medWalkup', '14:apartments:period', '15:apartments:nordicBlock', '16:apartments:medBlock', '17:storefront:mainStreet', '18:storefront:nordicFront', '19:storefront:medFront']);
    expect(new Set(STYLES.map((s) => s.id)).size).toBe(STYLES.length);
    // (every country and subdivision names a region there is)
    for (const k of [...Object.values(COUNTRY_REGION), ...Object.values(SUBDIVISIONS)]) expect(regionIdOf(k)).toBeGreaterThan(0);
    expect(Object.keys(COUNTRY_REGION).length).toBeGreaterThan(190);
  });

  it('goes by the subdivision where a country splits, the country otherwise, and latitude without either', () => {
    const at = { lat: 40, lon: -75 };
    expect(key(regionOf('US', 'US-NY', at).id)).toBe('usNortheast');
    expect(key(regionOf('US', 'US-IL', at).id)).toBe('usNortheast');
    expect(key(regionOf('US', 'US-AZ', at).id)).toBe('sunBelt');
    expect(key(regionOf('US', 'US-WY', at).id)).toBe('northAmerica');
    expect(key(regionOf('IT', 'IT-25', at).id)).toBe('westernEurope'); // Lombardy
    expect(key(regionOf('IT', 'IT-62', at).id)).toBe('mediterranean'); // Lazio
    expect(key(regionOf('CN', 'CN-GD', at).id)).toBe('southeastAsia');
    expect(key(regionOf('CN', 'CN-BJ', at).id)).toBe('china');
    expect(key(regionOf('NO', 'NO-03', at).id)).toBe('nordic');
    expect(regionOf('NO', undefined, at).from).toBe('survey');
    expect(regionOf(undefined, undefined, at).from).toBe('band');
    expect(regionOf('ZZ', undefined, { lat: 60, lon: 10 })).toMatchObject({ id: regionIdOf('nordic'), country: 'ZZ', from: 'band' });
    expect(bandRegion({ lat: 40.7, lon: -74 })).toBe('northAmerica');
    expect(bandRegion({ lat: -23, lon: -46 })).toBe('latinAmerica');
    expect(bandRegion({ lat: 48.8, lon: 2.3 })).toBe('westernEurope');
    expect(bandRegion({ lat: 35.7, lon: 139.7 })).toBe('japanKorea');
    expect(bandRegion({ lat: 19, lon: 73 })).toBe('southAsia');
    expect(bandRegion({ lat: -33.9, lon: 151.2 })).toBe('oceania');
  });

  it("a world's region: its map's, New York's from before regions, The Region's North America, or a forced one", () => {
    expect(worldRegion()).toMatchObject({ id: regionIdOf('northAmerica'), from: 'default' });
    setMap('nyc');
    expect(key(worldRegion().id)).toBe('usNortheast');
    const { region: _, ...old } = MAPS.nyc; // (a New York saved before regions)
    setMap({ ...old, name: 'Old New York' });
    expect(key(worldRegion().id)).toBe('usNortheast');
    setMap({ ...MAPS.region, id: 'oslo', onGlobe: true, origin: { lat: 59.9, lon: 10.7 } });
    expect(worldRegion()).toMatchObject({ id: regionIdOf('nordic'), from: 'band' });
    forceRegion('mediterranean');
    expect(key(worldRegion().id)).toBe('mediterranean');
    expect(forceRegion('atlantis')).toBeNull(); // (an unknown one forces nothing)
    expect(key(worldRegion().id)).toBe('nordic');
  });

  it('a map record may carry a region, and one from a file that is not one is refused', () => {
    expect(isMapRecord({ ...MAPS.region, region: { id: 7, country: 'NO', from: 'survey' } })).toBe(true);
    expect(isMapRecord({ ...MAPS.region, region: { id: 'seven', from: 'survey' } })).toBe(false);
    expect(isMapRecord({ ...MAPS.region, region: { id: 7, from: 'guess' } })).toBe(false);
  });

  it('a building takes its style by its seed, more local at the outskirts than downtown, and keeps it saved', () => {
    const w = new World();
    w.addRoad(straight({ x: -4000, y: 0 }, { x: 4000, y: 0 }), 'street', 0);
    w.commit();
    const seg = [...w.net.segs.values()][0];
    forceRegion('usNortheast');
    const share = (x: number) => {
      let brown = 0;
      for (let seed = 1; seed <= 400; seed++) if ([2, 90].includes(planBuildingFacing('rowhouse', { x, y: 10 }, { x: 0, y: 1 }, null, seed).style!)) brown++; // (brownstones and Philadelphia's rows)
      return brown / 400;
    };
    const core = share(-500), out = share(3500); // (downtown is at x -500)
    expect(core).toBeGreaterThan(0.2); expect(core).toBeLessThan(0.42);
    expect(out).toBeGreaterThan(0.6); expect(out).toBeLessThan(0.8);
    expect(localShare({ x: -500, y: 0 })).toBeCloseTo(0.3);
    // The same seed, the same style, every time.
    const a = planBuilding(w.net, 'walkup', seg, 0.1, 1, 77, { w: 14, d: 30 }), b = planBuilding(w.net, 'walkup', seg, 0.1, 1, 77, { w: 14, d: 30 });
    expect(a.style).toBeDefined();
    expect(a.style).toBe(b.style);
    // A kind with no styles yet has none.
    expect(planBuilding(w.net, 'tower', seg, 0.5, 1, 3).style).toBeUndefined();
    // Saved and loaded, a building keeps its style (and what was built in it), whatever region the world is in later.
    w.place(a);
    w.commit();
    forceRegion(null);
    const again = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(w, 'blank', 0))), again);
    const back = [...again.buildings.values()].find((x) => x.kind === 'walkup')!;
    expect(back.style).toBe(a.style);
    expect(back.blocks.length).toBe(a.blocks.length);
    // (outside the region, its own styles are never picked)
    for (let seed = 1; seed < 200; seed++) { expect(pickStyle(a, 'rowhouse', seed)).toBe(1); expect(pickStyle(a, 'walkup', seed)).toBe(3); }
  });

  it("bare ground's flavour by country where one is known, the boxes otherwise", () => {
    expect(flavourAt({ lat: -42, lon: 147 }, 'AU')).toBe(0.5); // (Tasmania: Australia's, though south of the box)
    expect(flavourAt({ lat: -25, lon: 134 })).toBe(0.5);
    expect(flavourAt({ lat: -15.8, lon: -47.9 }, 'BR')).toBe(1); // (not one flavour all over: the box)
  });
});
