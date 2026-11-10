import { afterEach, describe, expect, it } from 'vitest';
import { toWorld } from './helpers';
import { straight } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { CARRY_ROUTES, TrafficSim } from '../src/sim/traffic';
import { planBuilding, type Building } from '../src/world/buildings';
import type { Looker } from '../src/sim/unseenTraffic';

/** Houses at one end of an avenue, offices at the other: every commute drives along it. */
function town() {
  const net = new RoadNetwork();
  net.addRoad(straight({ x: 0, y: 0 }, { x: 2400, y: 0 }), 'avenue', 0);
  for (const x of [400, 2000]) net.addRoad(straight({ x, y: -300 }, { x, y: 300 }), 'street', 0);
  const bs: Building[] = [];
  for (let k = 0; k < 40; k++) { const hit = net.nearestSeg({ x: 400, y: k % 2 ? 150 : -150 }, 5)!; bs.push(planBuilding(net, 'house', hit.seg, 0.1 + (k >> 1) * 0.04, k % 4 < 2 ? 1 : -1, k)); }
  for (let k = 0; k < 4; k++) { const hit = net.nearestSeg({ x: 2000, y: k % 2 ? 150 : -150 }, 5)!; bs.push(planBuilding(net, 'office', hit.seg, 0.3 + (k >> 1) * 0.3, k < 2 ? 1 : -1, 100 + k)); }
  return { net, bs };
}

/** Cars on the way to work, then a street across the avenue under them (their routes along it break): how many still drive. */
function edit(lookers: Looker[] | null): { before: number; after: number } {
  const { net, bs } = town(), sim = new TrafficSim();
  sim.walking = false;
  sim.setWorld(toWorld(net, bs));
  sim.gameTime = 86400 + 7.5 * 3600; // (a Tuesday, the rush hour)
  sim.setLookers(lookers);
  const driving = () => sim.state.filter((s) => s === 1).length;
  for (let k = 0; k < 4000 && driving() < 8; k++) sim.step();
  sim.step(); // (the unseen traffic's view of the roads, as it is before the edit)
  const before = driving();
  net.addRoad(straight({ x: 1200, y: -300 }, { x: 1200, y: 300 }), 'street', 0);
  sim.setWorld(toWorld(net, bs));
  return { before, after: driving() };
}

const was = { ...CARRY_ROUTES };
afterEach(() => Object.assign(CARRY_ROUTES, was));
const NEAR: Looker[] = [{ x: 1200, y: 0, r: 3000 }], FAR: Looker[] = [{ x: 1e6, y: 1e6, r: 100 }];

describe('fresh routes after an edit', () => {
  it('keeps the cars driving that it has routes for, and lets the rest arrive', () => {
    CARRY_ROUTES.seen = 0; CARRY_ROUTES.unseen = 0;
    const none = edit(NEAR);
    expect(none.before).toBeGreaterThanOrEqual(8);
    expect(none.after).toBeLessThan(none.before);
    CARRY_ROUTES.seen = 1000;
    const plenty = edit(NEAR);
    expect(plenty.after).toBe(plenty.before);
  });

  it('spends the routes kept for cars near a player on those, not on the cars nobody can see', () => {
    CARRY_ROUTES.seen = 1000; CARRY_ROUTES.unseen = 0;
    const r = edit(FAR);
    expect(r.after).toBeLessThan(r.before);
  });

  it('has the one limit, as before, where nobody has said what they are looking at', () => {
    CARRY_ROUTES.seen = 0; CARRY_ROUTES.unseen = 0;
    const r = edit(null);
    expect(r.after).toBe(r.before);
  });
});
