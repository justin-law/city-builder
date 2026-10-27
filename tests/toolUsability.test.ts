import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, handPlacedOnly, laneNote, MIN_ROAD } from '../src/online/commands';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/** Fixes from the tool usability playtest: what the tools say when they refuse, and what they say they did. */
describe('tool messages', () => {
  it('counts lanes the same way everywhere, and says how to get more at the limit', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 300, y: 0 }), 'street', 0);
    const s = w.net.nearestSeg({ x: 150, y: 0 }, 5)!.seg;
    const up = w.laneChange(s.id, 1);
    if ('error' in up) throw new Error(up.error);
    up.apply();
    const again = w.laneChange(w.net.nearestSeg({ x: 150, y: 0 }, 5)!.seg.id, 1);
    expect('error' in again && again.error).toBe('Street already has 2 lanes each way, the most it can take: draw an avenue or a stroad over it for more');
    expect(laneNote('street', 1, false)).toBe('Lane removed: 1 lane each way.');
    expect(laneNote('avenue', 3, true, ' ($9k)')).toMatch(/^One more lane \(\$9k\)! 3 lanes each way now/);
  });

  it('says a road is too short instead of doing nothing', () => {
    const w = new World();
    buildRegion(w);
    w.unlocks = {};
    w.plots!.as('ann');
    const plot = w.plots!.at({ x: -3750, y: 250 });
    expect(applyCommand(w, { t: 'claim', plot }).ok).toBe(true);
    const r = applyCommand(w, { t: 'road', c: straight({ x: -3750, y: 100 }, { x: -3750, y: 103 }), type: 'street', level: 0, bridge: 'auto' });
    expect(r).toEqual({ ok: false, text: `Too short: a road has to be at least ${MIN_ROAD} m long` });
  });

  it('names the land tool by the name on its button', () => {
    const w = new World();
    buildRegion(w);
    w.plots!.as('ann');
    expect(applyCommand(w, { t: 'zone', p: { x: -3750, y: 10 }, zone: 'res-low' }).text).toMatch(/\(Land\)/);
  });

  it('says which road is too short for a roundabout', () => {
    const w = new World();
    w.addRoad(straight({ x: -300, y: 0 }, { x: 300, y: 0 }), 'avenue', 0);
    w.addRoad(straight({ x: 0, y: -300 }, { x: 0, y: 12 }), 'street', 0); // (a stub: it ends 12 m past the avenue)
    w.addRoad(straight({ x: 0, y: 12 }, { x: 0, y: 300 }), 'street', 0);
    w.addRoad(straight({ x: -100, y: 12 }, { x: 100, y: 12 }), 'street', 0); // (a crossing street right beside the junction)
    const j = w.junctionAt({ x: 1, y: 1 })!;
    expect(w.makeRoundabout(j.id)).toMatch(/Roads are too short here for a roundabout: each needs \d+ m to the next junction, but the street meets another road 12 m out/);
  });

  it('only points to Connect when Connect would find ramps', () => {
    const w = new World();
    w.addRoad(straight({ x: -800, y: 0 }, { x: 800, y: 0 }), 'highway', 1);
    // (alongside the highway, nowhere to cross it: Connect has nothing to offer)
    const beside = straight({ x: -100, y: 120 }, { x: -60, y: 120 });
    w.addRoad(beside, 'stroad', 0);
    expect(w.connectHint(beside, 'stroad')).toBe('');
  });

  it('knows which buildings the city places itself', () => {
    expect(handPlacedOnly('police')).toBe(true);
    expect(handPlacedOnly('power')).toBe(true);
    expect(handPlacedOnly('house')).toBe(false);
    expect(handPlacedOnly('shops')).toBe(false);
  });
});
