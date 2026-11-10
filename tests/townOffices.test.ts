import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { centreOf } from '../src/world/buildings';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

describe('offices in a town short of jobs (shared region)', () => {
  it("a town's shop-and-office street gets offices although downtown keeps the region's office meter at nothing", () => {
    // (the street's shops race the offices for the town's jobs, and which wins is the draw's: a few draws in turn, until offices come)
    let tried = 0;
    while (!town(tried++) && tried < 8);
    expect(tried).toBeLessThan(8);
  }, 60_000);
});

/** Ann's town and its shop-and-office street, then 36 pulses from the draw `seed` picks: whether it got offices (and the news was ann's). */
function town(seed: number): boolean {
  const w = new World();
  buildRegion(w);
  const run = (cmd: Command) => { w.plots!.as('ann'); const r = applyCommand(w, cmd); if (r.ok) w.commit(); return r; };
  expect(run({ t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) }).ok).toBe(true);
  const street = (y: number) => run({ t: 'road', c: straight({ x: -3980, y }, { x: -3520, y }), type: 'street', level: 0, bridge: 'auto' });
  for (const y of [70, 190, 310]) { expect(street(y).ok).toBe(true); expect(run({ t: 'subdivide', p: { x: -3750, y } }).ok).toBe(true); }
  expect(street(430).ok).toBe(true);
  expect(run({ t: 'zone', p: { x: -3750, y: 430 }, zone: 'com-med' })).toMatchObject({ ok: true });
  if (seed) (w.growth as unknown as { rng: number }).rng = seed * 7919;
  const town = () => w.stats.town('ann');
  expect(town().households).toBeGreaterThanOrEqual(50);
  const jobs0 = town().jobs;
  const inp = { drivers: 0, employed: 0, approval: 60, segVolume: new Map<number, number>() };
  w.growth.refreshDemand(0);
  expect(w.growth.demand.o).toBe(0);
  const told: string[] = [];
  for (let k = 0; k < 36; k++) {
    for (const t of w.growth.pulse(inp, 1 / 6)) if (/for the people next door/.test(t)) told.push(w.plots!.ownerAt(w.growth.newsAt.get(t)!) ?? '');
    w.commit();
  }
  const offices = [...w.buildings.values()].filter((b) => b.kind === 'smalloffice' && w.plots!.ownerAt(centreOf(b)) === 'ann');
  if (!offices.length) return false;
  expect(town().jobs).toBeGreaterThan(jobs0);
  // The news of it is for ann: it says where it happened.
  expect(told.length).toBeGreaterThan(0);
  expect(told.every((who) => who === 'ann')).toBe(true);
  return true;
}
