import { describe, expect, it } from 'vitest';
import { LOOK, setSnow, toonMaterial } from '../src/render/toon';

describe('snow on roofs and tree tops', () => {
  it("takes the window's snow from the ground: on where any lies, off where none does; only materials asking for it draw it", () => {
    const px = 16, snow = new Float32Array(px * px);
    setSnow(snow, px, 5000);
    expect(LOOK.uSnowOn.value).toBe(0);
    snow[px * 3 + 5] = 0.8;
    setSnow(snow, px, 5000);
    expect(LOOK.uSnowOn.value).toBe(1);
    expect(LOOK.uSnowHalf.value).toBe(5000);
    const d = LOOK.tSnow.value.image.data as Uint8Array;
    expect(Math.max(...d)).toBe(204); // (0.8 of 255)
    expect(toonMaterial({ snow: true }).defines.SNOW).toBe('');
    expect(toonMaterial({ paving: 'all' }).defines.SNOW).toBeUndefined();
  });
});
