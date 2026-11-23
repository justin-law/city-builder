import { describe, expect, it } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import { blocked, localPoint, lotCorners, planBuilding, type Building, type BuildingKind } from '../src/world/buildings';
import { footprint } from '../src/world/wedge';
import { World } from '../src/world/world';
import { isMass } from '../src/world/sizes';
import { buildSigns } from '../src/render/buildingMesh';
import { setZone, type ZoneId } from '../src/world/zoning';

/**
 * Wedge lots: where two roads meet at a sharp angle, the land between them is a wedge that no rectangular lot
 * fits near the corner. Buildings there, placed by hand or grown on zoned land, take a lot that narrows to run
 * along the second road (a flatiron, for city buildings).
 */
const J = { x: 2200, y: 3000 };
/** A street along x through J, and a second leaving it at J `deg` degrees from it, into +y. */
function fork(deg: number): World {
  const w = new World();
  w.addRoad(straight({ x: J.x - 400, y: J.y }, { x: J.x + 400, y: J.y }), 'street', 0);
  const r = (deg * Math.PI) / 180;
  w.addRoad(straight(J, { x: J.x + 400 * Math.cos(r), y: J.y + 400 * Math.sin(r) }), 'street', 0);
  w.commit();
  return w;
}

/** A building laid out on the first road, for a shape to start from. */
function plain(kind: BuildingKind): Building {
  const w = fork(60), seg = [...w.net.segs.values()][0];
  return planBuilding(w.net, kind, seg, 0.2, 1, 7);
}

/** Is p inside the convex polygon q (either way round), to within `slack` metres? */
function inside(p: V2, q: V2[], slack = 0.05): boolean {
  let sign = 0;
  for (let i = 0; i < q.length; i++) {
    const a = q[i], b = q[(i + 1) % q.length], len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-6) continue;
    const c = ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / len;
    if (Math.abs(c) <= slack) continue;
    if (sign === 0) sign = Math.sign(c);
    else if (Math.sign(c) !== sign) return false;
  }
  return true;
}

/** Every block of a building (those with ground of their own) stands on its lot. */
function onItsLot(b: Building): boolean {
  const lot = lotCorners(b);
  return b.blocks.filter((k) => k.h >= 0.05 && (k.y0 ?? 0) === 0).every((k) => footprint(k.u, k.v, k.w, k.d, k.taper).every(([u, v]) => inside(localPoint(b, u, v), lot, 0.3)));
}

describe('wedge lots', () => {
  it('fits a hand-placed building into the sharp corner between two roads, narrowing along the second', () => {
    for (const [kind, deg] of [['shops', 30], ['tower', 35], ['house', 30], ['walkup', 25], ['police', 40]] as [BuildingKind, number][]) {
      const w = fork(deg);
      // (in the wedge, just past where the second road leaves: a rectangle here runs into it)
      const r = (deg * Math.PI) / 180, along = 30 / Math.tan(r) + 14;
      const plan = w.planAt(kind, { x: J.x + along, y: J.y + 14 }, 7, true)!;
      expect(plan.ok, kind).toBe(true);
      const b = plan.b;
      expect(b.taper, kind).toBeDefined();
      expect(blocked(w.net, b, w.buildings.values()), kind).toBe(false);
      expect(onItsLot(b), kind).toBe(true);
      expect(b.blocks.some((k) => k.h >= 3), kind).toBe(true);
      if (kind !== 'house' && kind !== 'police') expect(b.blocks.some((k) => k.taper && k.h >= 3), `${kind}: a flatiron`).toBe(true);
      expect(b.households + b.jobs, kind).toBeGreaterThan(0);
    }
  });

  it('never places a building its wedge cut away entirely (Easthollow, 23 November: a sheriff with no walls froze the map)', () => {
    // (a police station on a full triangle: clipToWedge dropped every block, the sign had nothing to hang on, and buildSigns threw each frame)
    let tried = 0;
    for (const deg of [10, 14, 18, 22, 26, 30]) for (const off of [4, 10, 20, 35]) for (const kind of ['police', 'fire', 'school', 'shops'] as BuildingKind[]) {
      const w = fork(deg), r = (deg * Math.PI) / 180;
      const plan = w.planAt(kind, { x: J.x + 30 / Math.tan(r) + off, y: J.y + 14 }, 7, true);
      if (!plan?.ok) continue;
      tried++;
      expect(plan.b.blocks.some(isMass), `${kind} at ${deg}°, +${off} m`).toBe(true);
    }
    expect(tried).toBeGreaterThan(0);
    const hollow = { ...plain('police'), blocks: [], sign: { text: 'COUNTY SHERIFF', bg: '#1f3f7a', fg: '#ffffff' } } as Building;
    expect(() => buildSigns([hollow])).not.toThrow();
  });

  it('never makes an office park into one giant triangle', () => {
    // (built to the lot lines, a 130 m x 120 m campus was a solid triangle of up to 12,000 m², 30 m tall)
    for (const deg of [20, 30, 40]) for (const size of ['medium', 'large'] as const) {
      const w = fork(deg), r = (deg * Math.PI) / 180;
      for (const off of [60, 90, 130]) {
        const plan = w.planAt('office', { x: J.x + off / Math.tan(r) * 0.5 + off, y: J.y + 14 }, 7, true, size);
        if (plan?.ok) expect(plan.b.taper, `${deg}° ${size} ${off}`).toBeUndefined();
      }
    }
  });

  it('keeps a rectangle where one fits, and on a square corner', () => {
    const w = fork(90);
    const plan = w.planAt('shops', { x: J.x + 40, y: J.y + 14 }, 7, true)!;
    expect(plan.ok).toBe(true);
    expect(plan.b.taper).toBeUndefined();
    const far = fork(30).planAt('shops', { x: J.x + 300, y: J.y - 14 }, 7, true)!; // (across the street from the wedge)
    expect(far.ok).toBe(true);
    expect(far.b.taper).toBeUndefined();
  });

  it('is how zoned land grows in the wedge', { timeout: 30_000 }, () => {
    for (const zone of ['com-med', 'res-med', 'com-high'] as ZoneId[]) {
      const w = fork(28);
      for (const s of w.net.segs.values()) for (const side of [1, -1] as const) setZone(s, side, zone);
      w.growth.demand = { r: 1, c: 1, o: 1, i: 0 };
      for (let k = 0; k < 150; k++) {
        if (zone === 'res-med') w.growth.placeHome(); else w.growth.placeCommercial(zone === 'com-high' ? 'tower' : 'shops');
      }
      w.commit();
      const all = [...w.buildings.values()], wedges = all.filter((b) => b.taper);
      expect(wedges.length, zone).toBeGreaterThan(0);
      for (const b of all) {
        expect(blocked(w.net, b, all.filter((o) => o !== b)), `${zone}: ${b.kind} ${b.id}`).toBe(false);
        expect(onItsLot(b), `${zone}: ${b.kind} on its lot`).toBe(true);
      }
    }
  });

  it('survives a save and load as it was', async () => {
    const { toSave, fromSave } = await import('../src/world/save');
    const w = fork(30);
    const plan = w.planAt('shops', { x: J.x + 30 / Math.tan(Math.PI / 6) + 14, y: J.y + 14 }, 7, true)!;
    w.place(plan.b);
    w.commit();
    const back = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(w, 'sandbox', 0))), back);
    const b = back.buildings.get(plan.b.id)!;
    expect(b.taper).toEqual(plan.b.taper);
    expect(b.blocks).toEqual(plan.b.blocks);
  });
});
