import { describe, expect, it } from 'vitest';
import { type Building, centreOf } from '../src/world/buildings';
import { AMENITIES, nearOf, PERKS, perksAt } from '../src/world/living';
import { cellState, coverage, coverAt, homesOf, isRanged, REACH_KINDS, serviceKinds, sourcesOf, type Source } from '../src/world/serviceCoverage';

describe('service coverage', () => {
  it('knows which kinds reach homes by distance', () => {
    for (const k of ['school', 'primary', 'college', 'police', 'fire', 'hospital', 'park', 'stadium', 'storefront', 'megamart']) expect(isRanged(k)).toBe(true);
    for (const k of ['house', 'power', 'factory', 'road', 'zone', 'nonsense']) expect(isRanged(k)).toBe(false);
    for (const k of REACH_KINDS) expect(isRanged(k)).toBe(true);
    expect(serviceKinds('strip')).toContain('storefront');
    expect(serviceKinds('school')).toEqual(['school']);
  });

  it('is full near a building, fades to nothing at its reach, and takes the best of several', () => {
    const s: Source[] = [{ x: 0, y: 0, r: 1000 }];
    expect(coverAt({ x: 400, y: 0 }, s)).toBe(1);
    expect(coverAt({ x: 750, y: 0 }, s)).toBeCloseTo(0.5);
    expect(coverAt({ x: 1000, y: 0 }, s)).toBe(0);
    expect(coverAt({ x: 750, y: 0 }, [...s, { x: 1200, y: 0, r: 1000 }])).toBe(1);
  });

  it('marks the squares in reach, the homes reached, and the homes out of reach as deserts', () => {
    const c = coverage([{ x: 0, y: 0, r: 1000 }], [{ x: 100, y: 100, n: 10 }, { x: 800, y: 0, n: 4 }, { x: 5000, y: 5000, n: 7 }], 100);
    expect(c.households).toEqual({ full: 10, part: 4, none: 7 });
    const at = (x: number, y: number) => [...c.cells.values()].find((q) => q.i === Math.floor(x / 100) && q.j === Math.floor(y / 100));
    expect(cellState(at(50, 50)!)).toBe('full');
    expect(cellState(at(850, 50)!)).toBe('part');
    expect(cellState(at(5000, 5000)!)).toBe('desert');
    expect(at(3000, 3000)).toBeUndefined(); // (empty land out of reach is left neutral)
    // A disc of radius 1000 m in 100 m squares: about pi * 100 of them.
    const reached = [...c.cells.values()].filter((q) => q.cover > 0).length;
    expect(reached).toBeGreaterThan(290);
    expect(reached).toBeLessThan(340);
  });

  it('with no building of the service at all, every home is in a desert', () => {
    const c = coverage([], [{ x: 0, y: 0, n: 3 }, { x: 900, y: 900, n: 2 }]);
    expect(c.households).toEqual({ full: 0, part: 0, none: 5 });
    expect([...c.cells.values()].every((q) => cellState(q) === 'desert')).toBe(true);
  });

  /** A building of `kind` standing at (x, y) (only what the reach rules look at). */
  const at = (kind: string, x: number, y: number, more: Partial<Building> = {}) =>
    ({ kind, ox: x, oy: y, vx: 0, vy: 1, d: 0, w: 20, households: kind === 'house' ? 3 : 0, ...more }) as unknown as Building;

  it('agrees with the simulation, home by home, for police', () => {
    const all: Building[] = [at('police', 0, 0), at('school', 300, -2600), at('police', -2600, 400)];
    for (let n = 0; n < 60; n++) all.push(at('house', -3000 + (n % 10) * 500, -2800 + Math.floor(n / 10) * 900));
    const near = nearOf(all), police = sourcesOf(all, 'police'), schools = sourcesOf(all, 'school');
    expect(police).toHaveLength(2);
    expect(police[0].r).toBe(PERKS.police!.within);
    expect(schools[0].r).toBe(AMENITIES.school.within);
    let some = 0;
    for (const b of all.filter((q) => q.households > 0)) {
      // The sim: a police station's points, faded by distance, among the home's services.
      const pts = perksAt(centreOf(b), near).list.find((l) => l.label === PERKS.police!.label)?.points ?? 0;
      if (pts > 0) some++;
      expect(Math.round(coverAt(centreOf(b), police) * PERKS.police!.points * 10) / 10).toBeCloseTo(pts, 5);
    }
    expect(some).toBeGreaterThan(3);
    // And the households counted add up to every home's.
    const c = coverage(police, homesOf(all));
    expect(c.households.full + c.households.part + c.households.none).toBe(60 * 3);
    expect(c.households.none).toBeGreaterThan(0);
  });

  it('a bigger hospital reaches further, as in the simulation; shops count as one service', () => {
    expect(sourcesOf([at('hospital', 0, 0, { scale: 2 })], 'hospital')[0].r).toBeCloseTo(PERKS.hospital!.within * Math.SQRT2);
    expect(sourcesOf([at('storefront', 0, 0), at('megamart', 500, 0), at('school', 0, 0)], 'strip')).toHaveLength(2);
  });
});
