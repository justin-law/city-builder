import { describe, expect, it } from 'vitest';
import { setWaterClimate, WATER_TINT } from '../src/render/water';

describe('water by climate', () => {
  it('temperate water as it was; cold darker, the tropics turquoise, dry lands teal; only a real change reports one', () => {
    setWaterClimate({ dryness: 0.1, warmth: 0.55 });
    const t = WATER_TINT.value;
    expect([t.r, t.g, t.b]).toEqual([1, 1, 1]);
    expect(setWaterClimate({ dryness: 0.1, warmth: 0.55 })).toBe(false);
    expect(setWaterClimate({ dryness: 0.1, warmth: 0.15 })).toBe(true);
    expect(t.r).toBeLessThan(0.8); expect(t.g).toBeLessThan(0.85); // (cold: darker all over)
    setWaterClimate({ dryness: 0.05, warmth: 1 });
    expect(t.r).toBeLessThan(0.5); expect(t.g).toBeGreaterThan(1); // (tropical: turquoise)
    setWaterClimate({ dryness: 0.9, warmth: 0.85 });
    expect(t.r).toBeLessThan(0.7); expect(t.g).toBeCloseTo(1, 1);
    setWaterClimate(null);
    expect([t.r, t.g, t.b]).toEqual([1, 1, 1]);
  });
});
