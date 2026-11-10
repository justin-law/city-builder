import { describe, expect, it } from 'vitest';
import { reconnectDelay } from '../src/online/client';

describe('trying the server again', () => {
  it('waits 2, 4, 8, 16, then 30 seconds, and no longer', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 20].map((n) => reconnectDelay(n, 0))).toEqual([2000, 4000, 8000, 16000, 30000, 30000, 30000, 30000]);
  });

  it('adds up to two seconds at random, so browsers cut off together come back spread out', () => {
    expect(reconnectDelay(0, 0.5)).toBe(3000);
    expect(reconnectDelay(4, 0.999)).toBe(31998);
    const spread = new Set(Array.from({ length: 200 }, () => reconnectDelay(0)));
    expect(spread.size).toBeGreaterThan(50);
    for (const d of spread) { expect(d).toBeGreaterThanOrEqual(2000); expect(d).toBeLessThan(4000); }
  });
});
