import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { energyCost } from '../src/online/shared';
import { heightLabel, roadLevelAt, stepLevel } from '../src/input/roadHeight';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/** What the server does with a command from a player (see sharedWorld.test.ts). */
function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  w.plots!.actorGuest = w.plots!.isGuest(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}
const road = (x0: number, y0: number, x1: number, y1: number, level = 0, type: 'street' | 'avenue' = 'street'): Command =>
  ({ t: 'road', c: straight({ x: x0, y: y0 }, { x: x1, y: y1 }), type, level, bridge: 'auto' });

function sharedWorld(): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  w.plots!.isGuest = (id) => id.startsWith('guest-');
  return w;
}

describe('overpasses and tunnels in the shared world', () => {
  it('builds a raised road over someone else\'s road, and a tunnel under it, for whoever drew them', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road(-3750, 0, -3750, 300)).ok).toBe(true);
    // Bob's overpass crosses Ann's street without joining it (no junction, her street stays whole).
    const over = run(w, 'bob', road(-3850, 150, -3650, 150, 1));
    expect(over.ok, over.text).toBe(true);
    expect(over.text).toMatch(/overpass/);
    const up = w.net.nearestSeg({ x: -3700, y: 150 }, 4)!.seg;
    expect(up.owner).toBe('bob');
    expect(w.net.levelAt(up, 0.5, false)).toBeCloseTo(1);
    const ground = w.net.nearestSeg({ x: -3750, y: 140 }, 4, (s) => s.owner === 'ann')!.seg;
    expect(w.net.cubic(ground).p0.y).toBeCloseTo(0);
    expect(w.net.cubic(ground).p3.y).toBeCloseTo(300);
    // Gus's tunnel passes under it.
    const under = run(w, 'guest-gus', road(-3850, 60, -3650, 60, -1));
    expect(under.ok, under.text).toBe(true);
    expect(under.text).toMatch(/tunnel/);
    const tun = w.net.nearestSeg({ x: -3700, y: 60 }, 4, (s) => !!s.tunnel)!.seg;
    expect(tun.owner).toBe('guest-gus');
  });

  it('keeps the ownership rules: no bulldozing, running along or building through what others made', () => {
    const w = sharedWorld();
    run(w, 'bob', road(-3850, 150, -3650, 150, 1));
    // Only Bob takes his overpass away; Ann may not draw an avenue along it (that would turn it into hers).
    expect(run(w, 'ann', { t: 'bulldoze', p: { x: -3700, y: 150 } }).text).toMatch(/Someone else built/);
    expect(run(w, 'ann', road(-3850, 150, -3650, 150, 1, 'avenue')).text).toMatch(/runs along a road someone else built/);
    // A raised road through somebody else's building is refused, as on the ground.
    run(w, 'ann', road(-3750, 0, -3750, 300));
    expect(run(w, 'ann', { t: 'place', kind: 'park', p: { x: -3725, y: 250 } }).ok).toBe(true);
    expect(run(w, 'carol', road(-3800, 250, -3650, 250, 1)).text).toMatch(/through a building someone else made/);
    // No higher than the highest level, nothing below a tunnel, and one deck at a time.
    expect(run(w, 'carol', road(-3850, 400, -3650, 400, 5)).ok).toBe(false);
    expect(run(w, 'carol', road(-3850, 400, -3650, 400, -2)).ok).toBe(false);
    expect(run(w, 'carol', { ...road(-3850, 400, -3650, 400, 1), decks: 2 } as Command).text).toMatch(/Stacked roads/);
    // Bob bulldozes his own; undo takes back a raised road too.
    expect(run(w, 'bob', { t: 'bulldoze', p: { x: -3700, y: 150 } }).ok).toBe(true);
    w.plots!.as('dan');
    const r = applyCommand(w, road(-3850, 500, -3650, 500, 2));
    expect(r.ok, r.text).toBe(true);
    expect(r.ok && r.undo!()).toBeNull();
    expect(w.net.nearestSeg({ x: -3700, y: 500 }, 4)).toBeNull();
  });

  it('charges more energy for a raised road or a tunnel', () => {
    const flat = energyCost(road(0, 0, 0, 300))!;
    expect(energyCost(road(0, 0, 0, 300, 1))).toBe(2 * flat);
    expect(energyCost(road(0, 0, 0, 300, -1))).toBe(2 * flat);
  });

  it('picks up the height of a road tapped on', () => {
    const w = sharedWorld();
    run(w, 'ann', road(-3750, 0, -3750, 300));
    run(w, 'bob', road(-3850, 150, -3650, 150, 1));
    run(w, 'bob', road(-3850, 60, -3650, 60, -1));
    expect(roadLevelAt(w, { x: -3750, y: 250 }, false, 1)).toBe(0);
    expect(roadLevelAt(w, { x: -3700, y: 150 }, false, 0)).toBe(1);
    expect(roadLevelAt(w, { x: -3700, y: 60 }, false, 0)).toBe(-1);
    expect(roadLevelAt(w, { x: -3900, y: 900 }, false, 1)).toBeNull();
    // Where the overpass crosses the street: the height in hand wins.
    expect(roadLevelAt(w, { x: -3750, y: 150 }, false, 1)).toBe(1);
    expect(roadLevelAt(w, { x: -3750, y: 150 }, false, 0)).toBe(0);
  });

  it('names the heights, and steps between a tunnel and the highest level', () => {
    expect(heightLabel(-1)).toBe('Tunnel -1');
    expect(heightLabel(0)).toBe('Ground');
    expect(heightLabel(2)).toBe('Raised +2');
    expect(stepLevel(0, -1)).toBe(-1);
    expect(stepLevel(-1, -1)).toBe(-1);
    expect(stepLevel(4, 1)).toBe(4);
  });
});
