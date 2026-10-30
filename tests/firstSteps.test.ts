import { describe, expect, it } from 'vitest';
import { SHARED_TOUR, SOLO_TOUR, TOUR_KEY, tourDue, tourSeen } from '../src/ui/firstSteps';
import type { Store } from '../src/ui/windowPos';

function memory(): Store & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe('first-time tour: shown once', () => {
  it('is due in a browser that has never seen it', () => {
    const s = memory();
    expect(tourDue('shared', s)).toBe(true);
    expect(tourDue('solo', s)).toBe(true);
  });

  it('finishing or skipping it puts it away for good, for that way of playing only', () => {
    const s = memory();
    tourSeen('shared', 'done', s);
    expect(tourDue('shared', s)).toBe(false);
    expect(tourDue('solo', s)).toBe(true);
    tourSeen('solo', 'skipped', s);
    expect(tourDue('solo', s)).toBe(false);
    expect(s.data.get(`${TOUR_KEY}:shared`)).toBe('done');
    expect(s.data.get(`${TOUR_KEY}:solo`)).toBe('skipped');
  });

  it('storage that throws or is missing never breaks the game, and a throwing one doesn\'t nag', () => {
    const broken: Store = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(() => tourSeen('shared', 'done', broken)).not.toThrow();
    expect(tourDue('shared', broken)).toBe(false);
    expect(() => tourSeen('shared', 'done', null)).not.toThrow();
    expect(tourDue('shared', null)).toBe(true);
  });
});

describe('first-time tour: the steps', () => {
  it('welcome, roads, zones, buildings, each pointing at a real button after the welcome', () => {
    for (const steps of [SHARED_TOUR, SOLO_TOUR]) {
      expect(steps).toHaveLength(4);
      expect(steps.slice(1).map((s) => s.title)).toEqual(['Draw a road', 'Zone beside it', 'Place a building']);
      for (const s of steps.slice(1)) expect(s.spots?.length).toBeGreaterThan(0);
    }
  });
});
