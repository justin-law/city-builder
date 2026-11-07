import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { energyCost, MAP_ROAD_GUEST, mayClearBuilding, SHARED_ROUNDABOUT_COST } from '../src/online/shared';
import { buildCategories } from '../src/ui/buildMenu';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/**
 * Roundabouts in the shared world: one tap on a junction, from the Build menu. Every road it changes has to be one
 * the player may change (mayClearRoad: their own, and signed in, a guest's or the map's).
 */
function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  w.plots!.actorGuest = w.plots!.isGuest(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}
const road = (x0: number, y0: number, x1: number, y1: number): Command => ({ t: 'road', c: straight({ x: x0, y: y0 }, { x: x1, y: y1 }), type: 'street', level: 0, bridge: 'auto' });

function sharedWorld(): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  w.plots!.isGuest = (id) => id.startsWith('guest');
  return w;
}

/** A crossroads out in the open country, the two roads built by `a` and `b`. */
function crossroads(w: World, a: string, b: string, x = -3700, y = 200) {
  expect(run(w, a, road(x - 150, y, x + 150, y)).ok).toBe(true);
  expect(run(w, b, road(x, y - 150, x, y + 150)).ok).toBe(true);
  const j = w.junctionAt({ x: x + 1, y: y + 1 });
  expect(j).toBeTruthy();
  return { x, y };
}
const rings = (w: World) => [...w.net.segs.values()].filter((s) => s.type === 'ring');

describe('roundabouts in the shared world', () => {
  it('turns a junction of your own roads into a ring, which is yours', () => {
    const w = sharedWorld();
    const at = crossroads(w, 'ann', 'ann');
    const before = rings(w).length;
    const r = run(w, 'ann', { t: 'roundabout', p: at });
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toMatch(/^Roundabout built/);
    const made = rings(w).slice(before);
    expect(made.length).toBe(4);
    for (const s of made) { expect(s.owner).toBe('ann'); expect(s.made).toBeGreaterThan(0); }
    expect(made.every((s) => s.lanes === 1)).toBe(true);
    // (the roads cut back to it are still ann's, so she may bulldoze or change any of it)
    expect(w.junctionAt({ x: at.x + 1, y: at.y + 1 })).toBeFalsy();
    for (const s of w.net.segs.values()) if (Math.hypot(w.net.pointAt(s, 0.5).x - at.x, w.net.pointAt(s, 0.5).y - at.y) < 150) expect(s.owner).toBe('ann');
  });

  it('builds a large two-lane one, for more energy', () => {
    const w = sharedWorld();
    const at = crossroads(w, 'ann', 'ann');
    const before = rings(w).length;
    const r = run(w, 'ann', { t: 'roundabout', p: at, lanes: 2 });
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toMatch(/^Large roundabout built/);
    expect(rings(w).slice(before).every((s) => s.lanes === 2 && s.owner === 'ann')).toBe(true);
    expect(energyCost({ t: 'roundabout', p: at })).toBe(SHARED_ROUNDABOUT_COST.small);
    expect(energyCost({ t: 'roundabout', p: at, lanes: 2 })).toBe(SHARED_ROUNDABOUT_COST.large);
    expect(SHARED_ROUNDABOUT_COST.large).toBeGreaterThan(SHARED_ROUNDABOUT_COST.small);
  });

  it('leaves a junction alone when one of its roads is someone else\'s', () => {
    const w = sharedWorld();
    const at = crossroads(w, 'ann', 'bob');
    const before = w.net.segs.size;
    for (const who of ['ann', 'bob']) {
      const r = run(w, who, { t: 'roundabout', p: at });
      expect(r.ok).toBe(false);
      expect(r.text).toMatch(/Someone else built one of these roads/);
    }
    expect(w.net.segs.size).toBe(before);
    expect(w.junctionAt({ x: at.x + 1, y: at.y + 1 })).toBeTruthy();
  });

  it('goes through a guest\'s road for a signed-in player, not the other way round', () => {
    const w = sharedWorld();
    const at = crossroads(w, 'ann', 'guest1');
    expect(run(w, 'guest1', { t: 'roundabout', p: at }).text).toMatch(/Someone else built one of these roads/);
    const r = run(w, 'ann', { t: 'roundabout', p: at });
    expect(r.ok, r.text).toBe(true);
  });

  it('changes the roads the map started with for a signed-in player, as bulldozing does, but not for a guest', () => {
    const w = sharedWorld();
    // A junction of the starting roads (none of them has an owner) with room for a ring.
    const js = [...w.net.nodes.values()].filter((n) => {
      const segs = w.net.segsAt(n.id);
      return segs.length >= 3 && segs.every((s) => !s.owner && s.type !== 'highway' && s.type !== 'ramp' && s.type !== 'ring') && typeof w.roundaboutPlan(n.id) !== 'string';
    });
    expect(js.length).toBeGreaterThan(1);
    // The map's own buildings in the way stand: nobody may bulldoze those.
    const kept = js.find((n) => w.roundaboutVictims(n.id).some((b) => !mayClearBuilding(w, b, 'ann')))!;
    expect(run(w, 'ann', { t: 'roundabout', p: { x: kept.x, y: kept.y } }).text).toMatch(/would go through a building someone else made/);
    // With its lots cleared, a signed-in player may build one there; a guest may not.
    const j = js.find((n) => n !== kept);
    for (const b of w.roundaboutVictims(j!.id)) w.removeBuilding(b.id);
    w.commit();
    const p = { x: j!.x, y: j!.y }, before = w.net.segs.size;
    const g = run(w, 'guest1', { t: 'roundabout', p });
    expect(g.ok).toBe(false);
    expect(g.text).toBe(MAP_ROAD_GUEST);
    expect(w.net.segs.size).toBe(before);
    const r = run(w, 'ann', { t: 'roundabout', p });
    expect(r.ok, r.text).toBe(true);
    expect(rings(w).filter((s) => s.owner === 'ann').length).toBeGreaterThanOrEqual(3);
  });

  it('says why when there is no junction, or no room', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', { t: 'roundabout', p: { x: -3700, y: 900 } }).text).toMatch(/Tap a junction/);
    // A tee whose stem is too short for the ring.
    expect(run(w, 'ann', road(-3500, 200, -3200, 200)).ok).toBe(true);
    expect(run(w, 'ann', road(-3350, 200, -3350, 215)).ok).toBe(true);
    expect(run(w, 'ann', road(-3500, 215, -3200, 215)).ok).toBe(true);
    const r = run(w, 'ann', { t: 'roundabout', p: { x: -3350, y: 200 } });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/Roads are too short here for a roundabout: .* meets another road 15 m out\.$/);
  });

  it('is in the Roads part of the Build menu, ready to use', () => {
    const roads = buildCategories().find((c) => c.id === 'roads')!;
    const small = roads.items.find((i) => i.id === 'roundabout'), large = roads.items.find((i) => i.id === 'bigRoundabout');
    expect(small).toMatchObject({ tool: 'roundabout', allowed: true, noDraft: true, cost: String(SHARED_ROUNDABOUT_COST.small) });
    expect(large).toMatchObject({ tool: 'bigRoundabout', allowed: true, noDraft: true, cost: String(SHARED_ROUNDABOUT_COST.large) });
  });
});
