import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Career } from '../src/world/career';
import { buildDemoTown } from '../src/world/demo';
import { mapId, setMap, type MapId } from '../src/world/maps';
import { buildModelCity } from '../src/world/modelCity';
import { buildOldCity } from '../src/world/oldCity';
import { buildNYC, buildRegion } from '../src/world/region';
import { fromSave, infoOf, parseSave, SAVE_VERSION, toSave, worldName, type SaveData } from '../src/world/save';
import { buildTutorialTown } from '../src/world/tutorialTown';
import { World } from '../src/world/world';

/**
 * Every kind of world saved and loaded again: written out as the game writes it (toSave, JSON, as a file
 * or into the browser), read back into a fresh world on whatever map the page happened to be on, and saved
 * again. The second save must say exactly what the first did.
 */
function roundTrip(w: World, mode: string, clock = 9 * 3600): { w2: World; d: SaveData; again: SaveData } {
  const d = toSave(w, mode, clock);
  const text = JSON.stringify(d);
  setMap(mapId() === 'nyc' ? 'region' : 'nyc'); // (the page was on the other map: loading must move it)
  const w2 = new World();
  const back = parseSave(text);
  fromSave(back, w2);
  const again = toSave(w2, back.mode, back.clock);
  return { w2, d, again };
}

/** A save without the moment it was written. */
const body = (d: SaveData) => JSON.parse(JSON.stringify({ ...d, savedAt: 0 })) as SaveData;

describe('save and load, for every kind of world', () => {
  beforeEach(() => { setMap('region'); });
  afterAll(() => { setMap('region'); });

  const cases: [string, MapId, (w: World) => void][] = [
    ['sandbox', 'region', (w) => buildDemoTown(w)],
    ['model', 'region', (w) => { buildModelCity(w); }],
    ['tutorial', 'region', (w) => { buildTutorialTown(w); }],
    ['blank', 'region', (w) => w.commit()],
    ['moses', 'region', (w) => { buildOldCity(w); w.career = new Career(6 * 3600); w.career.ribbon(1.5); w.economy.cash = 2_500_000; }],
    ['region', 'region', (w) => buildRegion(w)],
    ['nyc', 'nyc', (w) => { setMap('nyc'); buildNYC(w); }],
    ['blank', 'nyc', (w) => { setMap('nyc'); buildNYC(w); w.plots = null; w.commit(); }],
  ];
  for (const [mode, map, build] of cases) {
    it(`${worldName(mode, map)} comes back as it was saved, on its own map`, () => {
      const w = new World();
      build(w);
      // Something of the player's own: a bus line, money, and (where there are plots) a scenario under way.
      const stops = [...w.net.segs.values()].filter((s) => s.type !== 'highway' && s.type !== 'ramp').slice(0, 3).map((s) => { const n = w.net.nodes.get(s.a)!; return { x: n.x, y: n.y }; });
      if (!['blank', 'tutorial'].includes(mode) || map === 'nyc') expect(stops.length).toBeGreaterThanOrEqual(2);
      if (stops.length >= 2) w.addRoute(stops, 2);
      w.economy.cash = 777_777;
      w.scenario = { id: 'test', start: 6 * 3600, base: { households: 1, jobs: 2, approval: 50, tripMin: 10, speedKmh: 30, cash: 1, desire: 0, tier: 0, highwayKm: 0, displaced: 0 } };
      expect(mapId()).toBe(map);
      const { w2, d, again } = roundTrip(w, mode);
      expect(d.map).toBe(map);
      expect(mapId()).toBe(map); // (the load put the page back on the save's map)
      expect(again.mode).toBe(mode);
      expect(w2.net.segs.size).toBe(w.net.segs.size);
      expect(w2.buildings.size).toBe(w.buildings.size);
      expect(w2.routes).toHaveLength(w.routes.length);
      expect(w2.economy.cash).toBe(777_777);
      expect(w2.scenario?.id).toBe('test');
      expect(!!w2.plots).toBe(!!w.plots);
      expect(!!w2.career).toBe(!!w.career);
      // ...and in every detail.
      expect(body(again)).toEqual(body(d));
    }, 120_000);
  }

  it("keeps a copy of an online player's region to play alone: their plots stay theirs", () => {
    const w = new World();
    buildRegion(w);
    const plots = w.plots!;
    plots.as('alice');
    const k = plots.at({ x: -500, y: 1500 });
    plots.owner.set(k, 'alice');
    plots.owner.set(k + 1, 'bob');
    const { w2 } = roundTrip(w, 'region');
    expect(w2.plots!.me).toBe('alice');
    expect(w2.plots!.owner.get(k)).toBe('alice');
    expect(w2.plots!.owner.get(k + 1)).toBe('bob');
  }, 60_000);
});

describe('save files', () => {
  beforeEach(() => { setMap('region'); });

  it('names what each save holds', () => {
    expect(worldName('sandbox', 'region')).toBe('Sprawlville');
    expect(worldName('nyc', 'nyc')).toBe('New York');
    expect(worldName('blank', 'nyc')).toBe('Blank map · New York');
    const w = new World();
    w.commit();
    const d = toSave(w, 'blank', 3600);
    expect(infoOf('autosave', d).name).toBe('Autosave');
    d.name = 'My town';
    expect(infoOf('city-x', d)).toMatchObject({ slot: 'city-x', name: 'My town', mode: 'blank', map: 'region', clock: 3600 });
  });

  it('turns away a file that is not a save, or is from a newer game, with a reason', () => {
    expect(() => parseSave('<html>')).toThrow(/not JSON/);
    expect(() => parseSave('{"hello": 1}')).toThrow(/not a One More Lane save/);
    const w = new World();
    w.commit();
    const d = toSave(w, 'blank', 0);
    expect(() => parseSave(JSON.stringify({ ...d, version: SAVE_VERSION + 1 }))).toThrow(/newer version/);
    expect(() => parseSave(JSON.stringify({ ...d, map: 'atlantis' }))).toThrow(/map this build does not know/);
  });

  it('brings an old save (before maps) up to date, on the region', () => {
    const w = new World();
    buildDemoTown(w);
    const d = toSave(w, 'sandbox', 0) as Partial<SaveData>;
    delete d.map;
    d.version = 8;
    const back = parseSave(JSON.stringify(d));
    expect(back.version).toBe(SAVE_VERSION);
    expect(back.map).toBe('region');
    setMap('nyc');
    const w2 = new World();
    fromSave(back, w2);
    expect(mapId()).toBe('region');
    expect(w2.buildings.size).toBe(w.buildings.size);
  });
});
