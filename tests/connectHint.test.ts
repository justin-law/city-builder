import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { World } from '../src/world/world';

describe('nudging players towards Connect', () => {
  it('suggests Connect for a highway built across a road, and a road built up to a highway', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: -400 }, { x: 0, y: 400 }), 'avenue', 0);
    const hw = straight({ x: -800, y: 0 }, { x: 800, y: 0 });
    expect(w.connectHint(hw, 'highway')).toMatch(/Connect/);
    w.addRoad(hw, 'highway', 1);
    // (the hint comes once the road is built: it has to be there for Connect to plan ramps to it)
    const st = straight({ x: 300, y: 600 }, { x: 300, y: 250 });
    w.addRoad(st, 'street', 0);
    expect(w.connectHint(st, 'street')).toMatch(/Connect/);
    // Nothing to join: no nudge.
    expect(w.connectHint(straight({ x: 3000, y: 3000 }, { x: 3600, y: 3000 }), 'highway')).toBe('');
    expect(w.connectHint(straight({ x: 3000, y: 3000 }, { x: 3200, y: 3000 }), 'street')).toBe('');
  });
});
