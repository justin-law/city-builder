import { describe, expect, it } from 'vitest';
import { Daylight, noonElevation, sunAt } from '../src/render/daylight';

describe('the sun by latitude, the haze by climate', () => {
  it("the midday sun stands as high as the latitude and the month put it, low in a northern winter, high in the tropics", () => {
    expect(noonElevation(0, 2)).toBeGreaterThan(80); // (the equator at the equinox)
    expect(noonElevation(60, 11)).toBeLessThan(10); // (Helsinki in December)
    expect(noonElevation(60, 5)).toBeGreaterThan(50); // (and in June)
    expect(noonElevation(-34, 0)).toBeGreaterThan(75); // (Sydney in January)
    expect(noonElevation(80, 11)).toBe(8); // (never under the horizon at noon: a low sun)
    expect(sunAt(13, 20).elevation).toBeLessThan(sunAt(13).elevation);
  });

  it('a made-up map keeps the light as designed; a change of place redraws, the same place does not', () => {
    const d = new Daylight();
    expect(d.setPlace(null, 6, null)).toBe(false);
    expect(d.setPlace(60, 11, { dryness: 0.1, warmth: 0.3 })).toBe(true);
    expect(d.setPlace(60, 11, { dryness: 0.1, warmth: 0.3 })).toBe(false);
    expect(d.setPlace(60, 11, { dryness: 0.9, warmth: 0.9 })).toBe(true);
  });
});
