import { afterEach, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { planBuilding, type Block, type Building } from '../src/world/buildings';
import { mass, repairCornerStumps } from '../src/world/cornerRepair';
import { cornerWing } from '../src/world/packing';
import { forceRegion, styleKey } from '../src/world/regions';
import { World } from '../src/world/world';

// Corner buildings left as stumps (24 November, Santo Domingo): cornerWing took away everything raised in front of the outermost
// ground-floor block's back, and the lots already built that way are laid out again on load (cornerRepair.ts).

/** cornerWing as it was until 25 November (kept here to make the stumps it made). */
function oldCornerWing(b: Building, su: 1 | -1): void {
  const standing = (k: Block) => (k.y0 ?? 0) === 0 && k.h >= 2.5 && Math.min(k.w, k.d) >= 1;
  const main = b.blocks.filter(standing);
  const end = main.reduce((a, k) => (su * (k.u + su * k.w / 2) > su * (a.u + su * a.w / 2) ? k : a));
  const front = end.v - end.d / 2, to = 0.3;
  if (front > to + 0.2) {
    const over = (k: Block) => k !== end && Math.abs(k.u - end.u) < (k.w + end.w) / 2 - 0.05 && k.v - k.d / 2 < front + 1.2 && ((k.y0 ?? 0) > 0 || !standing(k));
    b.blocks = b.blocks.filter((k) => !over(k));
    end.d += front - to;
    end.v -= (front - to) / 2;
  }
  const ww = Math.min(9, Math.max(6, b.w * 0.3)), u = su * (b.w / 2 - ww / 2 - 0.1);
  const inWing = (k: { u: number; w: number }) => Math.abs(k.u - u) < (k.w + ww) / 2 - 0.05;
  const v0 = Math.max(...main.filter(inWing).map((k) => k.v + k.d / 2), end.v - end.d / 2), v1 = b.d - 0.1;
  if (v1 - v0 < 4) return;
  b.blocks.push({ u, v: (v0 + v1) / 2, w: ww, d: v1 - v0, h: Math.max(3.2, Math.floor(end.h / 3.2) * 3.2), color: end.color, roof: 'flat' });
}

const w = new World();
w.addRoad(straight({ x: -4800, y: 0 }, { x: -3000, y: 0 }), 'street', 0);
w.commit();
const seg = [...w.net.segs.values()][0];

/** A medium apartment block in this style on the street, at t, and the seed it came from. */
function inStyle(key: string, t: number): Building {
  for (let s = 1; s < 5000; s++) { const b = planBuilding(w.net, 'apartments', seg, t, 1, s * 104729); if (styleKey(b) === key) return b; }
  throw new Error(`no ${key}`);
}

describe('corner buildings left as stumps', () => {
  afterEach(() => { forceRegion(null); w.buildings.clear(); });

  it('a corner wing now leaves the building standing: the slab, the tower, the storeys over the base', () => {
    forceRegion('latinAmerica');
    for (const key of ['pilotisSlab', 'seaCondo', 'stuccoBlock', 'glassFlats', 'midCentury', 'artDeco']) {
      const b = inStyle(key, 0.5), was = mass(b), old = JSON.parse(JSON.stringify(b)) as Building, now = JSON.parse(JSON.stringify(b)) as Building;
      oldCornerWing(old, 1);
      cornerWing(now, 1);
      expect(mass(now), key).toBeGreaterThanOrEqual(was * 0.95);
      if (key !== 'midCentury' && key !== 'artDeco') expect(mass(old), `${key} (as it was)`).toBeLessThan(was * 0.8); // (what went wrong)
    }
  });

  it('the stumps already built are laid out again, in their own style, on their own lot; sound buildings and others are left alone', () => {
    forceRegion('latinAmerica');
    const stumps: Building[] = [];
    ['pilotisSlab', 'seaCondo', 'stuccoBlock'].forEach((key, i) => {
      const b = inStyle(key, 0.2 + i * 0.25);
      oldCornerWing(b, 1);
      b.id = 9000 + i;
      b.households = 77;
      w.buildings.set(b.id, b);
      stumps.push(b);
    });
    const sound = inStyle('latinBlock', 0.95);
    cornerWing(sound, -1);
    sound.id = 9100;
    w.buildings.set(sound.id, sound);
    const soundBlocks = JSON.stringify(sound.blocks);
    const before = stumps.map(mass);
    const styles = stumps.map((b) => b.style);
    expect(repairCornerStumps(w).sort()).toEqual([9000, 9001, 9002]);
    stumps.forEach((b, i) => {
      expect(mass(b)).toBeGreaterThan(before[i] * 1.5);
      expect(b.style).toBe(styles[i]);
      expect(b.households).toBe(77);
    });
    expect(JSON.stringify(sound.blocks)).toBe(soundBlocks);
    // (again: nothing to do)
    const now = JSON.stringify(stumps.map((b) => b.blocks));
    expect(repairCornerStumps(w)).toEqual([]);
    expect(JSON.stringify(stumps.map((b) => b.blocks))).toBe(now);
  }, 60000);
});
