import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { previewSize, setTowerScale } from '../src/world/buildings';
import { heightOf, sizesOf, type SizeId } from '../src/world/sizes';
import { sizeCaption } from '../src/ui/sizeMenu';
import { World } from '../src/world/world';

describe('homes go with height', () => {
  it('every apartment size holds about the same homes per metre of height, however tall downtown has grown', () => {
    for (const scale of [1, 1.6, 2.2]) {
      setTowerScale(scale);
      for (const size of ['medium', 'large', 'tall'] as SizeId[]) for (const seed of [3, 11, 29, 47, 101]) {
        const b = previewSize('apartments', size, seed), per = b.households / heightOf(b);
        expect(per, `${size} at ${scale}`).toBeGreaterThan(1.2);
        expect(per, `${size} at ${scale}`).toBeLessThan(2.4);
      }
    }
    // (taller downtown, more homes in the same block: before, the homes stayed put while the building grew)
    setTowerScale(1); const low = previewSize('apartments', 'medium', 11);
    setTowerScale(1.6); const high = previewSize('apartments', 'medium', 11);
    expect(high.households / low.households).toBeCloseTo(heightOf(high) / heightOf(low), 1);
    setTowerScale(1);
  });

  it('what the Build menu says (homes and height) is the building placed with that look', () => {
    for (const scale of [1, 1.6]) {
      setTowerScale(scale);
      const w = new World();
      w.addRoad(straight({ x: -800, y: 0 }, { x: 800, y: 0 }), 'avenue', 0);
      w.commit();
      for (const size of ['medium', 'large', 'tall'] as SizeId[]) for (const seed of [5, 17]) {
        const plan = w.planAt('apartments', { x: 0, y: 20 }, seed, true, size)!;
        expect(sizeCaption('apartments', size, seed), `${size} ${seed} at ${scale}`).toBe(`${plan.b.households} homes · ${Math.round(heightOf(plan.b))} m tall`);
      }
    }
    setTowerScale(1);
  });

  it('office captions say how tall they stand too; shops still say only their jobs', () => {
    for (const kind of ['smalloffice', 'office', 'tower'] as const) for (const size of sizesOf(kind)) {
      const b = previewSize(kind, size, 7);
      expect(sizeCaption(kind, size, 7), `${kind} ${size}`).toBe(`${b.jobs} jobs · ${Math.round(heightOf(b))} m tall`);
    }
    expect(sizeCaption('shops', 'medium', 7)).toMatch(/^\d+ jobs$/);
  });
});
