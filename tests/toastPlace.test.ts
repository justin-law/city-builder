import { describe, expect, it } from 'vitest';
import { placeToast, TOAST_GAP, type Box } from '../src/ui/toastPlace';

const box = (left: number, top: number, w: number, h: number): Box => ({ left, top, right: left + w, bottom: top + h });
const moved = (b: Box, m: { dx: number; dy: number }): Box => ({ left: b.left + m.dx, top: b.top + m.dy, right: b.right + m.dx, bottom: b.bottom + m.dy });
const hits = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

describe('placeToast', () => {
  const desk = { w: 1440, h: 900 }, phone = { w: 390, h: 844 };

  it('stays where the CSS put it when nothing is in the way', () => {
    expect(placeToast(box(460, 749, 520, 55), [box(16, 128, 360, 524), box(1380, 68, 44, 400)], desk)).toEqual({ dx: 0, dy: 0 });
  });

  it('moves out from under the side menu on a desktop, to its right, at the same height', () => {
    const at = box(460, 749, 520, 55), side = box(0, 0, 580, 900);
    const m = placeToast(at, [side], desk);
    expect(m).toEqual({ dx: 580 + TOAST_GAP - 460, dy: 0 });
    expect(hits(moved(at, m), side)).toBe(false);
  });

  it('goes above the Build sheet on a phone, below the search bar', () => {
    const at = box(8, 701, 322, 47), search = box(16, 12, 358, 48), sheet = box(0, 188, 390, 656);
    const m = placeToast(at, [search, sheet], phone);
    const now = moved(at, m);
    expect(hits(now, sheet)).toBe(false);
    expect(hits(now, search)).toBe(false);
    expect(now.bottom).toBe(sheet.top - TOAST_GAP);
  });

  it('never leaves the screen', () => {
    const at = box(8, 701, 322, 47);
    const now = moved(at, placeToast(at, [box(0, 300, 390, 544)], phone));
    expect(now.left).toBeGreaterThanOrEqual(0);
    expect(now.top).toBeGreaterThanOrEqual(0);
    expect(now.right).toBeLessThanOrEqual(phone.w);
    expect(now.bottom).toBeLessThanOrEqual(phone.h);
  });

  it('with no clear spot, takes the least covered one', () => {
    const at = box(8, 701, 322, 47), drawer = box(0, 0, 342, 844);
    const now = moved(at, placeToast(at, [drawer], phone));
    // (the drawer leaves 48 px on the right: the toast hangs out of it as far as the screen allows)
    expect(now.right).toBe(phone.w - TOAST_GAP);
  });
});
