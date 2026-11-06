import { describe, expect, it } from 'vitest';
import { GROWTH_PULSE, ONLINE_GROWTH } from '../src/config';
import { straight, type V2 } from '../src/net/geometry';
import { applyCommand, type Command, type Result } from '../src/online/commands';
import { buildingOwner, markHandPlaced, stranded } from '../src/online/shared';
import { centreOf, type Building } from '../src/world/buildings';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/**
 * Bulldozing your own road with homes along it: they had been yours only by the road (buildingOwner), so once it
 * went they were nobody's, and nobody could bulldoze them. Now they keep the owner they had.
 */
function run(w: World, player: string, cmd: Command): Result {
  w.plots!.as(player);
  w.plots!.actorGuest = w.plots!.isGuest(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}

/** `who` builds a street on open ground and zones both sides, and homes grow there. */
function grownOnOwnRoad(who: string): { w: World; mid: V2; home: Building; tap: V2 } {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  w.plots!.isGuest = (id) => id.startsWith('guest-');
  w.growth.boom = true;
  const x = -3900, mid = { x, y: 175 };
  const r = run(w, who, { t: 'road', c: straight({ x, y: 0 }, { x, y: 350 }), type: 'street', level: 0, bridge: 'auto' });
  expect(r.ok, r.text).toBe(true);
  for (const side of [8, -8]) expect(run(w, who, { t: 'zone', p: { x: x + side, y: 175 }, zone: 'res-low' }).ok).toBe(true);
  const grown = () => [...w.buildings.values()].find((b) => b.access && w.net.segs.get(b.access.seg)?.owner === who);
  const inp = { drivers: 0, employed: 0, approval: 20, segVolume: new Map<number, number>() };
  for (let t = 0; t < 8 && !grown(); t++) w.growth.pulse(inp, (ONLINE_GROWTH * GROWTH_PULSE) / 3600);
  const home = grown()!;
  expect(home).toBeDefined();
  expect(home.owner).toBeUndefined();
  expect(buildingOwner(w, home)).toBe(who);
  return { w, mid, home, tap: centreOf(home) };
}

/** Bulldoze the whole of that road, a tap at a time. */
function bulldozeRoad(w: World, who: string, road: V2): Result[] {
  const out: Result[] = [];
  for (let k = 0; k < 20; k++) {
    const hit = w.net.nearestSeg(road, 300, (s) => s.owner === who);
    if (!hit) break;
    out.push(run(w, who, { t: 'bulldoze', p: w.net.pointAt(hit.seg, hit.t) }));
  }
  return out;
}

describe('bulldozing a road with homes along it', () => {
  for (const who of ['ann', 'guest-gus']) {
    it(`leaves them ${who}'s, for ${who} to bulldoze`, () => {
      const { w, mid, home, tap } = grownOnOwnRoad(who);
      const rs = bulldozeRoad(w, who, mid);
      expect(rs.length).toBeGreaterThan(0);
      expect(rs.every((r) => r.ok), rs.map((r) => r.text).join(' / ')).toBe(true);
      expect(w.buildings.has(home.id)).toBe(true);
      expect(home.access).toBeNull();
      expect(home.owner).toBe(who);
      expect(home.made).toBeUndefined(); // (grown, not placed)
      expect(rs.some((r) => r.ok && r.resend?.includes(home.id))).toBe(true); // (players hold a copy with no owner)
      markHandPlaced(w);
      expect(home.handPlaced).toBeUndefined();
      expect(run(w, 'bob-other', { t: 'bulldoze', p: tap }).ok).toBe(who.startsWith('guest-') ? true : false);
      if (w.buildings.has(home.id)) expect(run(w, who, { t: 'bulldoze', p: tap }).ok).toBe(true);
      expect(w.buildings.has(home.id)).toBe(false);
    });
  }
});

describe('a building stranded before the fix (no owner, no road)', () => {
  it('can be cleared by anyone signed in, but not by a guest', () => {
    const { w, mid, home, tap } = grownOnOwnRoad('ann');
    bulldozeRoad(w, 'ann', mid);
    delete home.owner; // (as the live world has them)
    expect(stranded(home)).toBe(true);
    expect(buildingOwner(w, home)).toBeUndefined();
    expect(run(w, 'guest-gil', { t: 'bulldoze', p: tap }).ok).toBe(false);
    expect(run(w, 'bob', { t: 'bulldoze', p: tap }).ok).toBe(true);
    expect(w.buildings.has(home.id)).toBe(false);
  });

  it('is not what the map started with: those face the map roads', () => {
    const w = new World();
    buildRegion(w);
    expect([...w.buildings.values()].filter(stranded)).toEqual([]);
  });
});
