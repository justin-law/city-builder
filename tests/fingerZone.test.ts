import { describe, expect, it } from 'vitest';
import { FingerGate, GRACE_MS } from '../src/input/fingerZone';

describe('zoning with a finger', () => {
  it('holds back the first moments of a stroke, then paints them and carries on as it goes', () => {
    const g = new FingerGate<number>(1000);
    expect(g.move(1, 1020)).toEqual([]);
    expect(g.move(2, 1060)).toEqual([]);
    expect(g.live).toBe(false);
    expect(g.move(3, 1000 + GRACE_MS)).toEqual([1, 2, 3]);
    expect(g.live).toBe(true);
    expect(g.move(4, 1300)).toEqual([4]);
    expect(g.lift()).toEqual([]);
  });

  it('a second finger landing in the grace paints nothing: the hand was moving the map', () => {
    const g = new FingerGate<number>(0);
    g.move(1, 30);
    g.move(2, 60);
    expect(g.second()).toBe(false);
    expect(g.lift()).toEqual([]);
    expect(g.tick(1000)).toEqual([]);
  });

  it('a second finger after the stroke began keeps what was painted, and says so', () => {
    const g = new FingerGate<number>(0);
    g.move(1, GRACE_MS + 1);
    expect(g.second()).toBe(true);
  });

  it('a quick flick, lifted inside the grace, is still painted', () => {
    const g = new FingerGate<number>(0);
    g.move(1, 20);
    g.move(2, 40);
    expect(g.lift()).toEqual([1, 2]);
  });

  it('a finger that slid and stopped is painted once the grace runs out', () => {
    const g = new FingerGate<number>(0);
    g.move(1, 20);
    expect(g.tick(GRACE_MS - 1)).toEqual([]);
    expect(g.tick(GRACE_MS)).toEqual([1]);
    expect(g.live).toBe(true);
  });
});
