import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { landFromCover, Spawns } from '../server/spawn';
import { greatCircle, type LatLon } from '../src/world/geo';
import { inland, landAt, pickSpawn, randomPlace, SPAWN_GAP, SPAWN_MAX_LAT, type LandGrid } from '../src/world/spawn';

/** A seeded random, so a failure comes back the same. */
const seeded = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

/** An 8 x 4 Earth that is sea but for the texels listed (column, row). */
function grid(landTexels: [number, number][]): LandGrid {
  const g: LandGrid = { width: 8, height: 4, land: new Uint8Array(32) };
  for (const [i, j] of landTexels) g.land[j * 8 + i] = 255;
  return g;
}

describe('guest spawn picker', () => {
  it('reads the grid by latitude and longitude, wrapping round the date line', () => {
    const g = grid([[0, 1]]); // (180 W to 135 W, 0 to 45 N)
    expect(landAt(g, { lat: 20, lon: -170 })).toBe(1);
    expect(landAt(g, { lat: 20, lon: 190 })).toBe(1);
    expect(landAt(g, { lat: -20, lon: -170 })).toBe(0);
  });

  it('counts only land with land all round it', () => {
    // A block of 3 x 3 land: only its middle texel is inland; the date line wraps.
    const g = grid([[7, 0], [0, 0], [1, 0], [7, 1], [0, 1], [1, 1], [7, 2], [0, 2], [1, 2]]);
    expect(inland(g, { lat: 20, lon: -160 })).toBe(true);
    expect(inland(g, { lat: 20, lon: -120 })).toBe(false); // (the block's east edge: the sea is next door)
    expect(inland(g, { lat: 60, lon: -160 })).toBe(false); // (the top row: nothing to the north of it counts)
  });

  it('picks only land', () => {
    const land = (at: LatLon) => at.lon > 0 && at.lon < 40 && at.lat > 0;
    for (let s = 1; s < 30; s++) {
      const r = pickSpawn({ land, taken: [], fallback: { lat: 40.7, lon: -74 }, random: seeded(s) });
      expect(r.found).toBe(true);
      expect(land(r.at)).toBe(true);
    }
  });

  it('keeps clear of what is taken', () => {
    const taken: LatLon[] = [];
    for (let lat = 1; lat < 10; lat += 0.5) for (let lon = 1; lon < 10; lon += 0.5) taken.push({ lat, lon });
    const land = (at: LatLon) => at.lat > 0 && at.lat < 12 && at.lon > 0 && at.lon < 12;
    for (let s = 1; s < 20; s++) {
      const r = pickSpawn({ land, taken, fallback: { lat: 40.7, lon: -74 }, random: seeded(s), tries: 20_000 });
      expect(r.found).toBe(true);
      expect(Math.min(...taken.map((t) => greatCircle(t, r.at)))).toBeGreaterThanOrEqual(SPAWN_GAP);
    }
  });

  it('falls back when nowhere will do', () => {
    const fallback = { lat: 40.7, lon: -74 };
    expect(pickSpawn({ land: () => false, taken: [], fallback, random: seeded(3) })).toEqual({ at: fallback, found: false });
    // (all land, but taken: one place every degree leaves no gap of 60 km)
    const taken: LatLon[] = [];
    for (let lat = -61; lat <= 61; lat += 0.4) for (let lon = -180; lon < 180; lon += 0.4) taken.push({ lat, lon });
    expect(pickSpawn({ land: () => true, taken, fallback, random: seeded(4), tries: 50 })).toEqual({ at: fallback, found: false });
  });

  it('spreads its tries evenly over the sphere, inside the latitude limit', () => {
    const random = seeded(9);
    let north = 0;
    for (let k = 0; k < 2000; k++) {
      const p = randomPlace(random);
      expect(Math.abs(p.lat)).toBeLessThanOrEqual(SPAWN_MAX_LAT);
      if (p.lat > 30) north++;
    }
    // (sin 60 - sin 30 over 2 sin 60: 21% of the band lies north of 30 N)
    expect(north / 2000).toBeGreaterThan(0.17);
    expect(north / 2000).toBeLessThan(0.25);
  });
});

describe('guest spawns on the real Earth', () => {
  const g = landFromCover(fs.readFileSync('src/globe/ground-cover-2048.png'));

  it('knows land from sea and ice', () => {
    expect(inland(g, { lat: 38.5, lon: -98 })).toBe(true); // Kansas
    expect(inland(g, { lat: 48, lon: 30 })).toBe(true); // Ukraine
    expect(inland(g, { lat: 30, lon: -40 })).toBe(false); // the mid-Atlantic
    expect(inland(g, { lat: 0, lon: -150 })).toBe(false); // the Pacific
    expect(inland(g, { lat: 74, lon: -40 })).toBe(false); // Greenland's ice
  });

  it('puts guests on land, apart, and away from what is built', () => {
    const fallback = { lat: 40.7, lon: -74 }, taken = [{ lat: 40.78, lon: -73.97 }, { lat: 51.5, lon: -0.1 }];
    const s = new Spawns(), got: LatLon[] = [];
    for (let k = 0; k < 40; k++) {
      const at = s.pick(taken, fallback);
      expect(at).not.toEqual(fallback);
      expect(inland(g, at)).toBe(true);
      for (const t of [...taken, ...got]) expect(greatCircle(t, at)).toBeGreaterThanOrEqual(SPAWN_GAP);
      got.push(at);
    }
  });

  it('falls back to the first city if the land can not be read', () => {
    const fallback = { lat: 40.7, lon: -74 };
    expect(new Spawns('no-such-file.png').pick([], fallback)).toEqual(fallback);
  });
});
