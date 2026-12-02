import { describe, expect, it } from 'vitest';
import { AutoQuality, QUALITY } from '../src/render/detail';

/** Feed `seconds` of frames of a length that may depend on the step. */
function run(a: AutoQuality, seconds: number, ms: (step: number) => number, counts = true, from = 10_000): number {
  let t = from;
  while (t < from + seconds * 1000) { const d = ms(a.step); t += d; a.add(d, t, counts); }
  return t;
}

describe('automatic quality', () => {
  it('leaves a computer that keeps up alone, and one held to a steady 30', () => {
    for (const ms of [7, 16.7, 33.4]) { const a = new AutoQuality(); run(a, 60, () => ms); expect(a.step).toBe(0); }
  });

  it('steps down until the frames are quick enough, and stays there', () => {
    const a = new AutoQuality(), ms = (s: number) => [60, 50, 40, 25, 15][s];
    let t = run(a, 30, ms);
    expect(a.step).toBe(3);
    t = run(a, 120, ms, true, t);
    expect(a.step).toBe(3);
  });

  it('reaches the bottom of a very slow computer within half a minute', () => {
    const a = new AutoQuality();
    run(a, 30, (s) => [400, 300, 200, 150, 90][s]);
    expect(a.step).toBe(QUALITY.length - 1);
  });

  it('tries a step that was too slow again less and less often', () => {
    const a = new AutoQuality();
    let changes = 0, was = 0, t = 0;
    while (t < 240_000) { const d = a.step === 0 ? 45 : 10; t += d; a.add(d, t, true); if (a.step !== was) { changes++; was = a.step; } }
    expect(changes).toBeLessThanOrEqual(5); // (down, then a try at one minute and at two more)
    while (t < 900_000) { const d = 10; t += d; a.add(d, t, true); }
    expect(a.step).toBe(0); // (what slowed it has gone)
  });

  it('gives the detail back when no step helps (a slow processor)', () => {
    const a = new AutoQuality();
    run(a, 60, () => 60);
    expect(a.step).toBe(0);
  });

  it('does not take quick frames with the camera still as power to spare', () => {
    const a = new AutoQuality();
    let t = run(a, 4, () => 60, true);
    expect(a.step).toBeGreaterThan(0);
    const at = a.step;
    t = run(a, 400, () => 10, false, t);
    expect(a.step).toBe(at);
  });

  it('ignores a pause', () => {
    const a = new AutoQuality();
    run(a, 60, () => 5000);
    expect(a.step).toBe(0);
  });
});
