import { describe, expect, it } from 'vitest';
import { SHARED_TOUR, SOLO_TOUR, TOUR_KEY, tourDue, tourSeen, type TourSense } from '../src/ui/firstSteps';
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
  it('alone: welcome, roads, zones, buildings, each pointing at a real button after the welcome', () => {
    expect(SOLO_TOUR).toHaveLength(4);
    expect(SOLO_TOUR.slice(1).map((s) => s.title)).toEqual(['Draw a road', 'Zone beside it', 'Place a building']);
    for (const s of SOLO_TOUR.slice(1)) expect(s.spots?.length).toBeGreaterThan(0);
  });

  it('shared: five steps, each one watched for, each after the welcome pointing at a real button', () => {
    expect(SHARED_TOUR.map((s) => s.title)).toEqual(['Welcome', 'Draw a street', 'Zone homes beside it', 'Watch people move in', 'Add a park']);
    for (const s of SHARED_TOUR) expect(typeof s.done).toBe('function');
    for (const s of SHARED_TOUR.slice(1)) expect(s.spots?.length).toBeGreaterThan(0);
    expect(SHARED_TOUR[1].action?.id).toBe('street');
  });

  it('shared: each step is done by doing it, and not before', () => {
    const base: TourSense = { x: 0, y: 0, zoom: 200, roads: 0, homesZoned: false, homes: 0, parks: 0 };
    const [look, street, zone, homes, park] = SHARED_TOUR.map((s) => s.done!);
    expect(look(base, base)).toBe(false);
    expect(look({ ...base, x: 10 }, base)).toBe(false); // (a nudge as the camera settles)
    expect(look({ ...base, x: 60 }, base)).toBe(true);
    expect(look({ ...base, zoom: 150 }, base)).toBe(true);
    expect(street(base, base)).toBe(false);
    expect(street({ ...base, roads: 1 }, base)).toBe(true);
    expect(zone({ ...base, homesZoned: true }, base)).toBe(true);
    expect(homes(base, base)).toBe(false);
    expect(homes({ ...base, homes: 3 }, base)).toBe(true);
    expect(SHARED_TOUR[3].minMs).toBeGreaterThan(0); // (the first homes are seen going up before the tour says so)
    expect(park({ ...base, parks: 1 }, { ...base, parks: 1 })).toBe(false);
    expect(park({ ...base, parks: 2 }, { ...base, parks: 1 })).toBe(true);
  });
});
