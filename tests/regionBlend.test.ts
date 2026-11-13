import { afterEach, describe, expect, it } from 'vitest';
import { lookUpRegion } from '../server/terrain/regionLookup';
import type { Building } from '../src/world/buildings';
import { MAPS, setMap, type MapRecord } from '../src/world/maps';
import { cellOf } from '../src/world/plane';
import { BLEND, pickStyle, regionAt, regionIdOf } from '../src/world/regions';

const c = cellOf({ lat: 49.5, lon: 6.8 }); // (a cell on the Saarland's border with France)
const german = regionIdOf('centralEurope'), french = regionIdOf('westernEurope');
const map: MapRecord = { ...MAPS.region, id: 'border', name: 'border', onGlobe: true, origin: { lat: c.lat, lon: c.lon }, cell: { row: c.row, col: c.col }, half: c.half,
  region: { id: german, country: 'DE', from: 'survey', edges: [german, french, german, german] } }; // (France across the east edge)
const house = (x: number, y: number): Building => ({ id: 1, kind: 'house', ox: x, oy: y, ux: 1, uy: 0, vx: 0, vy: 1, w: 18, d: 32, access: null, spaces: [], blocks: [], paved: [], households: 1, jobs: 0 });
/** Of the houses at x along a stretch of y, how many take the French region's styles. */
const french_ = (x: number, y0: number, y1: number, n = 400) => {
  let k = 0;
  for (let i = 0; i < n; i++) { const y = y0 + ((y1 - y0) * i) / n; if (regionAt({ x, y }, i * 7919 + 13) === french) k++; }
  return k / n;
};

describe('blending at region borders', () => {
  afterEach(() => { setMap('region'); });

  it("near a border with another region, buildings take the neighbour's styles too: about half at the border, none 5 km in", () => {
    setMap(map);
    const h = c.half;
    const atBorder = french_(h - 100, -h + 6000, h - 6000), halfIn = french_(h - BLEND / 2, -h + 6000, h - 6000), deep = french_(h - BLEND - 500, -h + 6000, h - 6000);
    expect(atBorder).toBeGreaterThan(0.3); expect(atBorder).toBeLessThan(0.7);
    expect(halfIn).toBeGreaterThan(0.05); expect(halfIn).toBeLessThan(atBorder);
    expect(deep).toBe(0);
    // The other edges have Germany across them: nothing French there.
    expect(french_(-h + 100, -h + 6000, h - 6000)).toBe(0);
    expect(french_(0, h - 100, h - 50)).toBe(0);
  });

  it('in patches along the border, not a stripe of even mixing; and by the seed, the same every time', () => {
    setMap(map);
    const h = c.half, shares: number[] = [];
    for (let y = -h + 6000; y < h - 6000; y += 2500) shares.push(french_(h - 300, y, y + 400, 120));
    expect(Math.max(...shares)).toBeGreaterThan(0.6);
    expect(Math.min(...shares)).toBeLessThan(0.35);
    expect(regionAt({ x: h - 300, y: 1234 }, 42)).toBe(regionAt({ x: h - 300, y: 1234 }, 42));
  });

  it("the global styles ignore the border: only the local ones are the neighbour's", () => {
    setMap(map);
    const h = c.half, picks = Array.from({ length: 600 }, (_, i) => pickStyle(house(h - 200, -h + 6000 + i * 50), 'house', i * 31 + 5));
    const suburban = picks.filter((s) => s === 6).length / picks.length;
    expect(suburban).toBeGreaterThan(0.18); expect(suburban).toBeLessThan(0.42); // (30% global at the outskirts, wherever)
    expect(picks.some((s) => s === 20)).toBe(true); // a French pavillon
    expect(picks.some((s) => s === 21)).toBe(true); // a German house
  });

  it('a map with no edges (single player, New York) never blends', () => {
    setMap('region');
    expect(regionAt({ x: 4900, y: 0 }, 3)).toBe(regionIdOf('northAmerica'));
  });

  it("a cell's survey looks up the regions across its four edges, and keeps what it has", async () => {
    const asked: { lat: number; lon: number }[] = [];
    const ask = async (at: { lat: number; lon: number }) => { asked.push(at); return at.lon > c.lon + 0.2 ? { country: 'FR' } : { country: 'DE' }; };
    const { region: _, ...bare } = map;
    const r = await lookUpRegion(bare, ask);
    expect(asked).toHaveLength(5);
    expect(r).toMatchObject({ id: german, country: 'DE', from: 'survey', edges: [german, french, german, german] });
    // (a region looked up before borders were: only its edges are asked)
    asked.length = 0;
    const again = await lookUpRegion({ ...bare, region: { id: german, country: 'DE', from: 'survey' } }, ask);
    expect(asked).toHaveLength(4);
    expect(again.edges).toEqual([german, french, german, german]);
    // (nothing to ask with: by latitude and longitude)
    expect((await lookUpRegion(bare, false)).from).toBe('band');
  });
});
