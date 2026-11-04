import { describe, expect, it } from 'vitest';
import { BUILD_ZOOM_MAX, canBuildAt } from '../src/input/buildZoom';
import { SHARED_MAX_ROAD, STROKE_MAX } from '../src/online/shared';

describe('the furthest zoom the build tools work at', () => {
  it('lets the starting zoom build, and not the furthest out', () => {
    expect(canBuildAt(260)).toBe(true); // (render/view.ts: where the map starts)
    expect(canBuildAt(BUILD_ZOOM_MAX)).toBe(true);
    expect(canBuildAt(BUILD_ZOOM_MAX + 1)).toBe(false);
    expect(canBuildAt(5000)).toBe(false);
  });

  it('caps a stroke of road at about what fits across a wide screen there', () => {
    const across = 2 * BUILD_ZOOM_MAX * Math.hypot(1, 16 / 9); // (the diagonal of a 16:9 view, from straight above)
    expect(STROKE_MAX * SHARED_MAX_ROAD).toBeGreaterThanOrEqual(across * 0.9);
    expect(STROKE_MAX * SHARED_MAX_ROAD).toBeLessThan(across * 1.5);
  });
});
