import { describe, expect, it } from 'vitest';
import { TOAST_KEEP, ToastQueue, toastMs } from '../src/ui/toastQueue';

describe('toast queue', () => {
  it('keeps only the newest few', () => {
    const q = new ToastQueue();
    for (let i = 0; i < 10; i++) q.push(`news ${i}`);
    expect(q.length).toBe(TOAST_KEEP);
    expect(q.next()).toBe(`news ${10 - TOAST_KEEP}`);
  });

  it('drops a repeat of the line before', () => {
    const q = new ToastQueue();
    q.push('a'); q.push('a'); q.push('b');
    expect(q.length).toBe(2);
  });

  it('clears', () => {
    const q = new ToastQueue();
    q.push('a'); q.push('b'); q.clear();
    expect(q.next()).toBeUndefined();
  });

  it('is shorter on a phone and with a backlog', () => {
    expect(toastMs(false, 0, true)).toBeLessThan(toastMs(false, 0, false));
    expect(toastMs(false, 2, false)).toBeLessThan(toastMs(false, 0, false));
    expect(toastMs(true, 0, false)).toBe(2600);
  });
});
