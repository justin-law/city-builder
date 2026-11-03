import { describe, expect, it } from 'vitest';
import { tangent } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { buildingOwner, ownsBuilding } from '../src/online/shared';
import { centreOf } from '../src/world/buildings';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';
import { zoneable, zoneOf } from '../src/world/zoning';

/**
 * In the shared world, what grows on a side of a street somebody zoned is theirs: credited to them on its card,
 * and theirs to bulldoze (a guest's too). Only what the map started with is "here from the start", nobody's.
 */
function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}

function sharedWorld(): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  w.plots!.isGuest = (id) => id.startsWith('guest-');
  return w;
}

describe('buildings grown on land a player zoned', () => {
  it('are that player\'s: credited to them, and theirs (a guest\'s too) to bulldoze', () => {
    const w = sharedWorld();
    // A road the map started with, nobody's, with an empty unzoned side and nothing along it yet.
    const empty = (sg: { id: number }, side: 1 | -1) => ![...w.buildings.values()].some((b) => b.access?.seg === sg.id && b.access.side === side);
    const s = [...w.net.segs.values()].find((sg) => !sg.owner && zoneable(sg) && !zoneOf(sg, 1) && empty(sg, 1) && w.net.cubic(sg) && Math.hypot(w.net.nodes.get(sg.a)!.x - w.net.nodes.get(sg.b)!.x, w.net.nodes.get(sg.a)!.y - w.net.nodes.get(sg.b)!.y) > 80)!;
    expect(s).toBeDefined();
    // (a tap on its right-hand side: see shared.ts 'zone')
    const m = w.net.pointAt(s, 0.5), along = tangent(w.net.cubic(s), 0.5), off = w.net.halfWidth(s) + 8;
    const at = { x: m.x - along.y * off, y: m.y + along.x * off };
    const z = run(w, 'guest-gus', { t: 'zone', p: at, zone: 'res-low' });
    expect(z.ok, z.text).toBe(true);
    const grown = () => [...w.buildings.values()].find((b) => b.access?.seg === s.id || (b.access && w.net.segs.get(b.access.seg)?.zoneBy));
    for (let k = 0; k < 400 && !grown(); k++) w.growth.placeHome();
    const home = grown()!;
    expect(home).toBeDefined();
    expect(home.owner).toBeUndefined(); // (grown, not placed)
    expect(buildingOwner(w, home)).toBe('guest-gus');
    expect(ownsBuilding(w, home, 'guest-gus')).toBe(true);
    // Another guest may not; the guest who zoned it may.
    w.plots!.actorGuest = true;
    expect(run(w, 'guest-gil', { t: 'bulldoze', p: centreOf(home) }).ok).toBe(false);
    const r = run(w, 'guest-gus', { t: 'bulldoze', p: centreOf(home) });
    w.plots!.actorGuest = false;
    expect(r.ok, r.text).toBe(true);
    expect(w.buildings.has(home.id)).toBe(false);
  }, 60_000);

  it('a guest bulldozes what they placed themselves', () => {
    const w = sharedWorld();
    const road: Command = { t: 'road', c: { p0: { x: -3750, y: 0 }, p1: { x: -3750, y: 100 }, p2: { x: -3750, y: 200 }, p3: { x: -3750, y: 300 } }, type: 'street', level: 0, bridge: 'auto' };
    w.plots!.actorGuest = true;
    expect(run(w, 'guest-gus', road).ok).toBe(true);
    expect(run(w, 'guest-gus', { t: 'place', kind: 'park', p: { x: -3725, y: 150 } }).ok).toBe(true);
    const park = [...w.buildings.values()].find((b) => b.owner === 'guest-gus')!;
    const r = run(w, 'guest-gus', { t: 'bulldoze', p: centreOf(park) });
    expect(r.ok, r.text).toBe(true);
    expect(w.buildings.has(park.id)).toBe(false);
  }, 30_000);

  it('what the map started with stays nobody\'s', () => {
    const w = sharedWorld();
    const old = [...w.buildings.values()].find((b) => !b.owner && b.access && !w.net.segs.get(b.access.seg)?.owner && !w.net.segs.get(b.access.seg)?.zoneBy)!;
    expect(old).toBeDefined();
    expect(buildingOwner(w, old)).toBeUndefined();
    expect(run(w, 'ann', { t: 'bulldoze', p: centreOf(old) }).ok).toBe(false);
  }, 30_000);
});
