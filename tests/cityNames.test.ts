import { describe, expect, it } from 'vitest';
import { randomCityName, seededRng } from '../src/world/cityNames';
import { NAME_MAX } from '../src/online/shared';

describe('randomCityName', () => {
  it('is repeatable with a seeded rng', () => {
    const a = Array.from({ length: 20 }, ((r) => () => randomCityName(r))(seededRng(7)));
    const b = Array.from({ length: 20 }, ((r) => () => randomCityName(r))(seededRng(7)));
    expect(a).toEqual(b);
    expect(new Set(a).size).toBeGreaterThan(15); // (and varied)
  });

  it('gives capitalised, sensible-length names', () => {
    const rng = seededRng(42);
    for (let i = 0; i < 2000; i++) {
      const n = randomCityName(rng);
      expect(n.length).toBeGreaterThanOrEqual(4);
      expect(n.length).toBeLessThanOrEqual(24);
      expect(n.length).toBeLessThanOrEqual(NAME_MAX);
      expect(n).toMatch(/^[A-Z][a-z]+( [A-Z][a-z]+)?$/);
      expect(n).not.toMatch(/(.)\1\1/); // (no "Hillleigh")
    }
  });

  it('gives some two-word names', () => {
    const rng = seededRng(3);
    const names = Array.from({ length: 300 }, () => randomCityName(rng));
    expect(names.some((n) => n.includes(' '))).toBe(true);
    expect(names.some((n) => !n.includes(' '))).toBe(true);
  });

  it('never gives the famous ones', () => {
    const rng = seededRng(11);
    for (let i = 0; i < 5000; i++) expect(['Springfield', 'Portland', 'Oakland', 'Greenville', 'Fort Worth']).not.toContain(randomCityName(rng));
  });

  it('differs from the current name when asked', () => {
    const rng = seededRng(5);
    let cur = randomCityName(rng);
    for (let i = 0; i < 500; i++) {
      const next = randomCityName(rng, cur);
      expect(next.toLowerCase()).not.toBe(cur.toLowerCase());
      cur = next;
    }
    // (even with an rng stuck on one answer)
    const stuck = () => 0;
    const first = randomCityName(stuck);
    expect(randomCityName(stuck, first)).not.toBe(first);
  });

  it('uses Math.random by default', () => {
    expect(randomCityName()).toMatch(/^[A-Z]/);
  });
});
