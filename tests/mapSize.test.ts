import { describe, expect, it } from 'vitest';
import { clampMap, dragMap, loadMap, MAP_BIG, MAP_MIN, mapMax, saveMap, setMap, toggleMap } from '../src/ui/mapSize';
import type { Store } from '../src/ui/windowPos';

const view = { w: 1280, h: 800 };

function memory(): Store & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe('map size: limits', () => {
  it('never smaller than the small map, never bigger than six tenths of the shorter side', () => {
    expect(mapMax(view)).toBe(480);
    expect(clampMap(100, view)).toBe(MAP_MIN);
    expect(clampMap(300.4, view)).toBe(300);
    expect(clampMap(2000, view)).toBe(480);
    expect(clampMap(NaN, view)).toBe(MAP_MIN);
  });

  it('a screen too small for anything bigger keeps the small map', () => {
    expect(mapMax({ w: 400, h: 200 })).toBe(MAP_MIN);
    expect(clampMap(420, { w: 400, h: 200 })).toBe(MAP_MIN);
  });
});

describe('map size: the grip', () => {
  it('out to the left or down makes it bigger, whichever way went further', () => {
    expect(dragMap(200, -50, 10, view)).toBe(250);
    expect(dragMap(200, -5, 40, view)).toBe(240);
    expect(dragMap(300, 60, -10, view)).toBe(240);
    expect(dragMap(300, 0, -40, view)).toBe(260);
  });

  it('stops at the limits', () => {
    expect(dragMap(200, 500, 0, view)).toBe(MAP_MIN);
    expect(dragMap(200, -2000, 0, view)).toBe(480);
  });
});

describe('map size: M and the green light', () => {
  it('flips between small and the last bigger size', () => {
    let s = { size: MAP_MIN, big: MAP_BIG };
    s = toggleMap(s, view);
    expect(s.size).toBe(MAP_BIG);
    s = setMap(s, 333);
    expect(s).toEqual({ size: 333, big: 333 });
    s = toggleMap(s, view);
    expect(s).toEqual({ size: MAP_MIN, big: 333 });
    s = toggleMap(s, view);
    expect(s.size).toBe(333);
  });

  it('dragging down to small keeps the bigger size to go back to', () => {
    expect(setMap({ size: 300, big: 300 }, MAP_MIN)).toEqual({ size: MAP_MIN, big: 300 });
  });

  it('the bigger size fits the screen it is shown on', () => {
    expect(toggleMap({ size: MAP_MIN, big: 900 }, view).size).toBe(480);
  });
});

describe('map size: remembered', () => {
  it('saves and loads both sizes', () => {
    const s = memory();
    saveMap({ size: 260, big: 360 }, s);
    expect(loadMap(s)).toEqual({ size: 260, big: 360 });
  });

  it('reads the old three sizes, and shrugs off nothing, rubbish or a store that throws', () => {
    const s = memory();
    s.data.set('mapSize', '280');
    expect(loadMap(s)).toEqual({ size: 280, big: MAP_BIG });
    expect(loadMap(memory())).toEqual({ size: MAP_MIN, big: MAP_BIG });
    s.data.set('mapSize', 'huge');
    expect(loadMap(s).size).toBe(MAP_MIN);
    const bad: Store = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); } };
    expect(loadMap(bad)).toEqual({ size: MAP_MIN, big: MAP_BIG });
    expect(() => saveMap({ size: 200, big: 300 }, bad)).not.toThrow();
    expect(loadMap(null)).toEqual({ size: MAP_MIN, big: MAP_BIG });
  });
});
