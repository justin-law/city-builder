import { describe, expect, it } from 'vitest';
import { clampPos, KEEP_VISIBLE, loadPositions, savePosition, type Store } from '../src/ui/windowPos';

const view = { w: 1280, h: 800 };
const win = { w: 270, h: 400 };

/** A store in memory, like localStorage. */
function memory(): Store & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe('window positions: clamping', () => {
  it('leaves a window that is on the screen where it is', () => {
    expect(clampPos({ x: 300, y: 200 }, win, view)).toEqual({ x: 300, y: 200 });
  });

  it('keeps some of the title bar on the screen sideways', () => {
    expect(clampPos({ x: -1000, y: 100 }, win, view)).toEqual({ x: KEEP_VISIBLE - win.w, y: 100 });
    expect(clampPos({ x: 5000, y: 100 }, win, view)).toEqual({ x: view.w - KEEP_VISIBLE, y: 100 });
  });

  it('never lets the title bar go above the top or below the bottom', () => {
    expect(clampPos({ x: 100, y: -50 }, win, view)).toEqual({ x: 100, y: 0 });
    expect(clampPos({ x: 100, y: 5000 }, win, view, 22)).toEqual({ x: 100, y: view.h - 22 });
  });

  it('a window narrower than the margin stays wholly on the screen', () => {
    const small = { w: 60, h: 40 };
    expect(clampPos({ x: -30, y: 10 }, small, view)).toEqual({ x: 0, y: 10 });
    expect(clampPos({ x: 1270, y: 10 }, small, view)).toEqual({ x: view.w - 60, y: 10 });
  });

  it('brings a window left at the edge of a big screen back into a smaller one', () => {
    const p = clampPos({ x: 1800, y: 1000 }, win, { w: 1920, h: 1080 });
    expect(p).toEqual({ x: 1800, y: 1000 });
    expect(clampPos(p, win, view)).toEqual({ x: view.w - KEEP_VISIBLE, y: view.h - 24 });
  });
});

describe('window positions: remembered', () => {
  it('saves, loads and forgets by window id', () => {
    const s = memory();
    savePosition('ledger', { x: 10.4, y: 20.6 }, s);
    savePosition('corner', { x: 500, y: 300 }, s);
    expect(loadPositions(s)).toEqual({ ledger: { x: 10, y: 21 }, corner: { x: 500, y: 300 } });
    savePosition('ledger', null, s);
    expect(loadPositions(s)).toEqual({ corner: { x: 500, y: 300 } });
  });

  it('nothing stored, rubbish stored or no storage at all: no positions, and no error', () => {
    expect(loadPositions(memory())).toEqual({});
    const s = memory();
    s.data.set('oml-windows', '{not json');
    expect(loadPositions(s)).toEqual({});
    s.data.set('oml-windows', JSON.stringify({ a: { x: 'left', y: 3 }, b: null, c: { x: 1, y: 2 } }));
    expect(loadPositions(s)).toEqual({ c: { x: 1, y: 2 } });
    expect(loadPositions(null)).toEqual({});
    expect(() => savePosition('a', { x: 1, y: 1 }, null)).not.toThrow();
  });

  it('a store that throws (private mode, or full) is shrugged off', () => {
    const bad: Store = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); } };
    expect(loadPositions(bad)).toEqual({});
    expect(() => savePosition('a', { x: 1, y: 1 }, bad)).not.toThrow();
  });
});
