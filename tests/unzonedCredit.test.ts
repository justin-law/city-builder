import { describe, expect, it } from 'vitest';
import { tangent } from '../src/net/geometry';
import { applyCommand, type Command, type Result } from '../src/online/commands';
import { buildingOwner, markHandPlaced } from '../src/online/shared';
import { centreOf, type Building } from '../src/world/buildings';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';
import { zoneable, zoneOf } from '../src/world/zoning';

/** Clearing the zoning on a map road: what grew there stays credited to whoever zoned it, and can still be bulldozed. */
function run(w: World, player: string, cmd: Command): Result {
  w.plots!.as(player);
  w.plots!.actorGuest = w.plots!.isGuest(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}

/** `who` zones an empty side of a road the map started with, and a home grows there. */
function grownHome(who: string): { w: World; home: Building; tap: { x: number; y: number } } {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  w.plots!.isGuest = (id) => id.startsWith('guest-');
  const empty = (id: number) => ![...w.buildings.values()].some((b) => b.access?.seg === id);
  const s = [...w.net.segs.values()].find((sg) => !sg.owner && zoneable(sg) && !zoneOf(sg, 1) && empty(sg.id) && Math.hypot(w.net.nodes.get(sg.a)!.x - w.net.nodes.get(sg.b)!.x, w.net.nodes.get(sg.a)!.y - w.net.nodes.get(sg.b)!.y) > 80)!;
  const m = w.net.pointAt(s, 0.5), along = tangent(w.net.cubic(s), 0.5), off = w.net.halfWidth(s) + 8;
  const z = run(w, who, { t: 'zone', p: { x: m.x - along.y * off, y: m.y + along.x * off }, zone: 'res-low' });
  expect(z.ok, z.text).toBe(true);
  const grown = () => [...w.buildings.values()].find((b) => b.access && w.net.segs.get(b.access.seg)?.zoneBy);
  for (let k = 0; k < 400 && !grown(); k++) w.growth.placeHome();
  const home = grown()!;
  expect(home.owner).toBeUndefined();
  return { w, home, tap: centreOf(home) };
}

describe('unzoning a map road', () => {
  it('leaves what grew there to the guest who zoned it, for them or anyone signed in to bulldoze', () => {
    for (const clearer of ['guest-gus', 'bob']) {
      const { w, home, tap } = grownHome('guest-gus');
      const r = run(w, clearer, { t: 'zone', p: tap, zone: null });
      expect(r.text).toBe('Zoning cleared.');
      expect(r.ok && r.resend).toContain(home.id); // (players hold a copy with no owner: see server/main.ts resend)
      expect(buildingOwner(w, home)).toBe('guest-gus');
      expect(run(w, 'guest-gil', { t: 'bulldoze', p: tap }).ok).toBe(false);
      expect(run(w, clearer, { t: 'bulldoze', p: tap }).ok).toBe(true);
      expect(w.buildings.has(home.id)).toBe(false);
    }
  });

  it('leaves what grew there to the account that zoned it, and to no other', () => {
    const { w, home, tap } = grownHome('ann');
    expect(run(w, 'ann', { t: 'zone', p: tap, zone: null }).ok).toBe(true);
    expect(buildingOwner(w, home)).toBe('ann');
    expect(run(w, 'bob', { t: 'bulldoze', p: tap }).ok).toBe(false);
    expect(run(w, 'guest-gus', { t: 'bulldoze', p: tap }).ok).toBe(false);
    expect(run(w, 'ann', { t: 'bulldoze', p: tap }).ok).toBe(true);
  });

  it('keeps the credit when someone else zones the side next', () => {
    const { w, home, tap } = grownHome('ann');
    run(w, 'ann', { t: 'zone', p: tap, zone: null });
    expect(run(w, 'bob', { t: 'zone', p: tap, zone: 'com-low' }).ok).toBe(true);
    expect(buildingOwner(w, home)).toBe('ann');
    expect(run(w, 'bob', { t: 'bulldoze', p: tap }).ok).toBe(false);
  });

  it('is undone with the zoning', () => {
    const { w, home, tap } = grownHome('guest-gus');
    const r = run(w, 'guest-gus', { t: 'zone', p: tap, zone: null });
    expect(r.ok && r.undo?.()).toBeNull();
    expect(home.owner).toBeUndefined();
    expect(buildingOwner(w, home)).toBe('guest-gus');
  });

  it('does not make what grew there count as placed by hand', () => {
    const { w, home, tap } = grownHome('guest-gus');
    run(w, 'guest-gus', { t: 'zone', p: tap, zone: null });
    markHandPlaced(w);
    expect(home.handPlaced).toBeUndefined();
    expect(home.made).toBeUndefined();
  });
});
