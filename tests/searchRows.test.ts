import { describe, expect, it } from 'vitest';
import { pinRow, placeGroups, realRow, type RealPlace } from '../src/ui/searchRows';
import type { Pin } from '../src/world/settlements';

const london: RealPlace = { kind: 'town', name: 'London', context: 'England, United Kingdom', lat: 51.5074, lon: -0.1278, reach: 20000 };
const pin = { id: 'p1', name: 'London', by: 'Ana', lat: 40.7, lon: -74, size: 1250 } as Pin;
const text = (html: string) => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

describe('search results for places', () => {
  it('labels a real place as a real-world location, with where it is and nothing about its size', () => {
    const row = realRow(london, 0);
    expect(text(row)).toBe('London Real-world location · England, United Kingdom');
    expect(row).toContain('data-real="0"');
    expect(row).toContain('class="sw-real"');
    expect(row).not.toMatch(/Pop|people|living|\d{3}/);
    expect(row).not.toMatch(/\bcity\b/i);
    // (even if a server sent a population, there is nowhere for it to show)
    expect(realRow({ ...london, people: 8908083 } as RealPlace, 0)).not.toContain('8,908,083');
  });

  it('says what a region, country or neighbourhood is, so a state and its city can be told apart', () => {
    expect(text(realRow({ ...london, kind: 'region', name: 'New York', context: 'United States' }, 1))).toBe('New York Real-world region · United States');
    expect(text(realRow({ ...london, kind: 'country', name: 'Georgia', context: '' }, 2))).toBe('Georgia Real-world country');
    expect(text(realRow({ ...london, kind: 'hood', name: 'Soho', context: 'London, England, United Kingdom' }, 2))).toBe('Soho Real-world neighbourhood · London, England, United Kingdom');
  });

  it('shows a real place\'s own name beside the English one, safely', () => {
    expect(text(realRow({ ...london, name: 'Tokyo', other: '東京都', context: 'Japan' }, 3))).toBe('Tokyo 東京都 Real-world location · Japan');
    expect(realRow({ ...london, name: '<b>x</b>' }, 0)).toContain('&#60;b&#62;x&#60;/b&#62;');
  });

  it('labels a place players named as a player city, by whom, with how many live there in the game', () => {
    expect(text(pinRow(pin, false))).toBe('London Player city · named by Ana · 1,250 living here');
    expect(text(pinRow({ ...pin, size: 0 }, true))).toBe('London Player city · named by Ana · North America');
    expect(pinRow(pin, false)).toContain('class="sw-built"');
  });

  it('puts players\' cities first under "On the map", then real places under "Real-world locations", both when they share a name', () => {
    const html = placeGroups([pinRow(pin, false)], [realRow(london, 0)]);
    expect(text(html)).toBe('On the map London Player city · named by Ana · 1,250 living here Real-world locations London Real-world location · England, United Kingdom');
    expect(html.indexOf('data-pin')).toBeLessThan(html.indexOf('data-real'));
    // (one kind alone: real places keep their header, so they never read as the map's own; players' cities need none)
    expect(text(placeGroups([], [realRow(london, 0)]))).toMatch(/^Real-world locations London/);
    expect(placeGroups([pinRow(pin, false)], [])).not.toContain('sw-rhead');
    expect(placeGroups([], [])).toBe('');
  });
});
