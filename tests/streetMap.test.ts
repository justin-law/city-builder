import { describe, expect, it } from 'vitest';
import { baseReach, clampInset, clampSplit, coneWidth, dragInset, dragSplit, easePan, firstScale, INSET_DESK, INSET_MIN, insetFirst, isDrag, isTap, mapDpr, mapLayout, mapRotation, mapScale, mapToWorld, PAN_MAX, panBy, SPLIT_FIRST, SPLIT_MAX, TAP_MOVE, TAP_MS, worldToMap, type MapFrame } from '../src/ui/streetMapMath';

const frame = (rot: number): MapFrame => ({ x: 100, y: -50, rot, scale: 2, w: 200, h: 100 });
const N = 0, E = Math.PI / 2, S = Math.PI, W = -Math.PI / 2;

describe("Street View's map", () => {
  it('puts the player in the middle, whichever way it is turned', () => {
    for (const rot of [N, E, 1.234]) {
      const m = worldToMap(frame(rot), { x: 100, y: -50 });
      expect(m.x).toBeCloseTo(100);
      expect(m.y).toBeCloseTo(50);
    }
  });

  it('north-up: north is up and east is right', () => {
    const f = frame(mapRotation(false, 1.1));
    expect(f.rot).toBe(0);
    const north = worldToMap(f, { x: 100, y: -40 }), east = worldToMap(f, { x: 110, y: -50 });
    expect(north.x).toBeCloseTo(100);
    expect(north.y).toBeCloseTo(30);
    expect(east.x).toBeCloseTo(120);
    expect(east.y).toBeCloseTo(50);
  });

  it('heading-up: the way you look is straight up the map, whichever way that is', () => {
    for (const h of [N, E, S, W, 0.7, 2.9]) {
      const f = frame(mapRotation(true, h));
      const ahead = worldToMap(f, { x: 100 + Math.sin(h) * 10, y: -50 + Math.cos(h) * 10 });
      expect(ahead.x).toBeCloseTo(100);
      expect(ahead.y).toBeCloseTo(30);
    }
  });

  it('heading-up: what is on your right is on the right of the map', () => {
    // Facing east, south is on the right and north on the left.
    const f = frame(mapRotation(true, E));
    const south = worldToMap(f, { x: 100, y: -60 }), north = worldToMap(f, { x: 100, y: -40 });
    expect(south.x).toBeCloseTo(120);
    expect(south.y).toBeCloseTo(50);
    expect(north.x).toBeCloseTo(80);
    expect(north.y).toBeCloseTo(50);
  });

  it('a tap on the map finds the same point on the ground, however the map is turned', () => {
    for (const rot of [N, E, S, 0.4, -2.2]) {
      const f = frame(rot), p = { x: 137.5, y: -12.25 };
      const back = mapToWorld(f, worldToMap(f, p));
      expect(back.x).toBeCloseTo(p.x);
      expect(back.y).toBeCloseTo(p.y);
    }
  });

  it('a tap at the top of a heading-up map is ahead of you', () => {
    const p = mapToWorld(frame(E), { x: 100, y: 30 });
    expect(p.x).toBeCloseTo(110); // (facing east: ten metres east)
    expect(p.y).toBeCloseTo(-50);
  });

  it('shows about 300 to 400 metres across, on a square corner and a phone strip alike', () => {
    expect(180 / mapScale(180, 180)).toBeCloseTo(350);
    const s = mapScale(390, 211), across = Math.sqrt((390 / s) * (211 / s));
    expect(across).toBeCloseTo(350);
  });

  it('the cone is as wide as the picture sees', () => {
    expect(coneWidth(90, 1)).toBeCloseTo(Math.PI / 2);
    expect(coneWidth(70, 2)).toBeGreaterThan(coneWidth(70, 1));
  });

  it('splits the screen only on a phone held upright, and not when put away', () => {
    expect(mapLayout(390, 844, false)).toBe('split');
    expect(mapLayout(844, 390, false)).toBe('inset');
    expect(mapLayout(1440, 900, false)).toBe('inset');
    expect(mapLayout(1000, 1400, false)).toBe('inset');
    expect(mapLayout(390, 844, true)).toBe('closed');
    expect(mapLayout(1440, 900, true)).toBe('closed');
  });

  it('the base picture covers the corners of the map wherever you walk within the margin', () => {
    const reach = baseReach(390, 211, 1, 100);
    expect(reach - 100).toBeCloseTo(Math.hypot(195, 105.5));
  });

  describe('a tap or a drag', () => {
    it('a short press that stays put is a tap', () => {
      expect(isTap(0, 80)).toBe(true);
      expect(isTap(TAP_MOVE - 0.5, TAP_MS - 1)).toBe(true);
    });
    it('straying or holding on is not', () => {
      expect(isTap(TAP_MOVE, 80)).toBe(false);
      expect(isTap(0, TAP_MS)).toBe(false);
    });
    it('moving far enough is a drag, and only then', () => {
      expect(isDrag(TAP_MOVE - 0.5)).toBe(false);
      expect(isDrag(TAP_MOVE)).toBe(true);
    });
  });

  describe('its size', () => {
    it('starts the size it always was', () => {
      expect(insetFirst(1440, 900, false)).toBe(INSET_DESK);
      expect(insetFirst(390, 844, true)).toBe(INSET_MIN); // (22% of 390 is less than the least)
      expect(insetFirst(800, 1200, true)).toBeCloseTo(176);
      expect(clampInset(NaN, 1440, 900, false)).toBe(INSET_DESK);
      expect(clampSplit(NaN, 844)).toBe(SPLIT_FIRST);
    });
    it('the corner map stays between the least and six tenths of the short side', () => {
      expect(clampInset(10, 1440, 900, false)).toBe(INSET_MIN);
      expect(clampInset(5000, 1440, 900, false)).toBe(540);
      expect(clampInset(5000, 844, 390, true)).toBe(234);
    });
    it('the screen is never too small for its first size', () => {
      expect(clampInset(5000, 200, 150, true)).toBe(INSET_MIN);
    });
    it('the corner map grows out to the right or up, whichever way went further', () => {
      expect(dragInset(180, 50, 0, 1440, 900, false)).toBe(230);
      expect(dragInset(180, 0, -50, 1440, 900, false)).toBe(230);
      expect(dragInset(180, -50, 10, 1440, 900, false)).toBe(130);
      expect(dragInset(180, 5, 60, 1440, 900, false)).toBe(120);
      expect(dragInset(180, 9999, 0, 1440, 900, false)).toBe(540);
    });
    it('the strip grows as its handle goes up, and leaves the picture at least half', () => {
      expect(dragSplit(0.25, -84.4, 844)).toBeCloseTo(0.35);
      expect(dragSplit(0.25, 42.2, 844)).toBeCloseTo(0.2);
      expect(dragSplit(0.25, -9999, 844)).toBe(SPLIT_MAX);
    });
    it('the strip keeps room for its buttons, even on a short screen', () => {
      expect(dragSplit(0.25, 9999, 844)).toBeCloseTo(0.15);
      expect(dragSplit(0.25, 9999, 480)).toBeCloseTo(110 / 480);
    });
    it('a bigger map shows more ground, at the scale of its first size', () => {
      expect(firstScale('inset', 1440, 900, false)).toBeCloseTo(mapScale(180, 180));
      expect(firstScale('split', 390, 844, true)).toBeCloseTo(mapScale(390, 211));
    });
    it('on a phone a bigger map gives up sharpness, not frame rate', () => {
      expect(mapDpr(390, 211, 3, true)).toBe(2); // (the first size is as sharp as ever)
      const d = mapDpr(390, 422, 3, true);
      expect(d).toBeLessThan(2);
      expect(390 * 422 * d * d).toBeCloseTo(420_000);
      expect(mapDpr(540, 540, 3, false)).toBe(2);
      expect(mapDpr(180, 180, 1, false)).toBe(1);
    });
  });

  describe('dragging it', () => {
    it('keeps the point under the hand there, however the map is turned', () => {
      for (const rot of [N, E, S, 0.4, -2.2]) {
        const pan = { x: 20, y: -30 }, at = (): MapFrame => ({ x: 100 + pan.x, y: -50 + pan.y, rot, scale: 2, w: 200, h: 100 });
        const hand = { x: 60, y: 40 }, ground = mapToWorld(at(), hand);
        panBy(pan, 35, -12, rot, 2);
        const m = worldToMap(at(), ground);
        expect(m.x).toBeCloseTo(hand.x + 35);
        expect(m.y).toBeCloseTo(hand.y - 12);
      }
    });
    it('dragged right on a north-up map, it looks to the west', () => {
      const pan = { x: 0, y: 0 };
      panBy(pan, 20, 0, 0, 2);
      expect(pan.x).toBeCloseTo(-10);
      expect(pan.y).toBeCloseTo(0);
    });
    it('a tap on a dragged map finds the ground it shows', () => {
      const f: MapFrame = { x: 300, y: 400, rot: 0, scale: 2, w: 200, h: 100 };
      const p = mapToWorld(f, { x: 100, y: 50 });
      expect(p.x).toBeCloseTo(300);
      expect(p.y).toBeCloseTo(400);
    });
    it('goes no further than PAN_MAX from you', () => {
      const pan = { x: 0, y: 0 };
      panBy(pan, -1e6, 0, 0, 1);
      panBy(pan, 0, 1e6, 0, 1);
      expect(Math.hypot(pan.x, pan.y)).toBeCloseTo(PAN_MAX);
    });
    it('eases back to you and stops there', () => {
      const pan = { x: 300, y: -400 };
      expect(easePan(pan, 0.016)).toBe(true);
      expect(Math.hypot(pan.x, pan.y)).toBeLessThan(500);
      let steps = 0;
      while (easePan(pan, 0.016)) steps++;
      expect(steps).toBeLessThan(60);
      expect(pan).toEqual({ x: 0, y: 0 });
    });
  });
});
