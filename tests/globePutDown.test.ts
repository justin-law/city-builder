import { describe, expect, it } from 'vitest';
import { Tools } from '../src/input/tools';
import type { V2 } from '../src/net/geometry';

/** The tools without a screen: what putDown touches, and the tool changes it reports. */
function tools(tool: string, more: Record<string, unknown> = {}) {
  const changes: string[] = [];
  const t = Object.create(Tools.prototype) as unknown as { putDown(): void; tool: string; pts: V2[]; heldFar: string | null; roadTail: V2 | null; roadDrag: boolean; carried: unknown };
  Object.assign(t, {
    tool, pts: [], farOut: false, heldFar: null, parallelRef: null, roadFrom: null, roadDrag: false, roadTail: null, box: null, carried: null, curve: false, selected: null, locked: null,
    ev: { onMessage: () => {}, onToolChange: () => changes.push(t.tool), onInfo: () => {} },
    refresh: () => {},
    ...more,
  });
  return { t, changes };
}

describe('going up to the globe', () => {
  it('puts the tool in hand down, with the road half drawn', () => {
    const { t, changes } = tools('road', { pts: [{ x: 0, y: 0 }], roadTail: { x: 0, y: 0 }, roadDrag: true });
    t.putDown();
    expect(t.tool).toBe('inspect');
    expect(t.pts).toEqual([]);
    expect(t.roadTail).toBeNull();
    expect(t.roadDrag).toBe(false);
    expect(changes).toContain('inspect'); // (the menu's button for the tool lets go of its highlight)
  });

  it('forgets a tool put away for zooming out, so coming back down does not pick it up again', () => {
    const { t } = tools('inspect', { farOut: true, heldFar: 'zone' });
    t.putDown();
    expect(t.tool).toBe('inspect');
    expect(t.heldFar).toBeNull();
  });
});
