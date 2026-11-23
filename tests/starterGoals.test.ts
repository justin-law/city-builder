import { describe, expect, it } from 'vitest';
import { GOALS_KEY, goalsDone, goalsPutAway, HOMES_GOAL, putGoalsAway, resetGoals, STARTER_GOALS, type GoalSense } from '../src/ui/starterGoals';
import { chipLabel } from '../src/ui/layerClear';
import { lookOnly, pinRow } from '../src/ui/searchRows';
import { buildCategories, categoryGrid, itemList, START_HERE } from '../src/ui/buildMenu';
import { ZONE_ORDER } from '../src/world/zoning';
import type { Pin } from '../src/world/settlements';

function memory() {
  const data = new Map<string, string>();
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
}

describe('starter goals', () => {
  const none: GoalSense = { homes: 0, shopsZoned: false, jobsZoned: false, schools: 0, lines: 0 };
  it('tick off one at a time, from what the player has made', () => {
    expect(goalsDone(none)).toBe(0);
    expect(goalsDone({ ...none, homes: HOMES_GOAL })).toBe(1);
    expect(goalsDone({ homes: HOMES_GOAL, shopsZoned: true, jobsZoned: true, schools: 1, lines: 1 })).toBe(STARTER_GOALS.length);
  });
  it('stay put away once put away, until the tour is asked for again', () => {
    const s = memory();
    expect(goalsPutAway(s)).toBe(false);
    putGoalsAway('dismissed', s);
    expect(goalsPutAway(s)).toBe(true);
    expect(s.data.get(GOALS_KEY)).toBe('dismissed');
    resetGoals(s);
    expect(goalsPutAway(s)).toBe(false);
  });
});

describe('a newcomer-sized Build menu', () => {
  const cats = buildCategories();
  it('starts with a street, homes, shops, jobs and a park, one tap each', () => {
    const html = categoryGrid(cats);
    expect(html.indexOf('Start here')).toBeLessThan(html.indexOf('Build a city'));
    for (const q of START_HERE) expect(html).toContain(`data-t="${q.id}"`);
  });
  it('folds the expert road tools under More, and shows every zone under its heading', () => {
    const roads = itemList(cats.find((c) => c.id === 'roads')!, null);
    const [basic, more] = roads.split('<details class="sw-more"');
    expect(basic).toContain('data-t="road:street"');
    expect(basic).not.toContain('data-t="digTunnel"');
    expect(more).toContain('data-t="digTunnel"');
    const zones = cats.find((c) => c.id === 'zones')!;
    for (const z of ZONE_ORDER) expect(zones.items.find((i) => i.zone === z)?.more).toBeUndefined();
    const html = itemList(zones, null);
    expect(html).not.toContain('sw-more');
    expect([...html.matchAll(/<h5 class="sw-group">([^<]+)<\/h5>/g)].map((m) => m[1])).toEqual(['Homes', 'Shops', 'Offices', 'Industry and farms']);
  });
  it('opens More while one of its tools is in hand', () => {
    expect(itemList(cats.find((c) => c.id === 'roads')!, 'oneWay')).toContain('<details class="sw-more" open>');
  });
});

describe('plain words', () => {
  it('the layer chip names a single layer', () => {
    expect(chipLabel(['Zones'])).toBe('Hide Zones');
    expect(chipLabel(['Zones', 'Photos'])).toBe('Clear (2)');
  });
  it('search says "look only" of another signed-in player\'s grown town', () => {
    const pin: Pin = { id: 'p', name: 'Annville', lat: 0, lon: 0, size: 1200, owner: 'ann', by: 'Ann' };
    expect(lookOnly(pin, 'me')).toBe(true);
    expect(pinRow(pin, false, 'me')).toContain('Look only');
    expect(lookOnly(pin, 'ann')).toBe(false);
    expect(lookOnly({ ...pin, by: 'Guest 1234' }, 'me')).toBe(false);
    expect(lookOnly({ ...pin, size: 0 }, 'me')).toBe(false);
  });
});
