import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, placeCost, type Command } from '../src/online/commands';
import { blocked, centreOf, KINDS, type Building, type BuildingKind } from '../src/world/buildings';
import { RATES, upkeep } from '../src/world/economy';
import { nearOf, perksAt, reachOf, SUPPLY } from '../src/world/living';
import { buildRegion } from '../src/world/region';
import { fromSave, toSave } from '../src/world/save';
import { SIZES, sizesOf, type SizeId } from '../src/world/sizes';
import { BUILD_SECTIONS } from '../src/ui/hudData';
import { World } from '../src/world/world';

const MENU = [...new Set(BUILD_SECTIONS.flatMap((c) => c.kinds))].filter((k): k is BuildingKind => k !== 'subdivide');
/** A world with one long avenue to build along (y = 300, lots on the y > 300 side). */
function avenue(): World {
  const w = new World();
  w.addRoad(straight({ x: -2000, y: 300 }, { x: 600, y: 300 }), 'avenue', 0);
  return w;
}
const plan = (w: World, kind: BuildingKind, size?: SizeId, seed = 7) => w.planAt(kind, { x: -700, y: 330 }, seed, false, size)!;

describe('building sizes', () => {
  it('every building in the Build menu comes in small, medium and large, each a different footprint that fits its lot', () => {
    const w = avenue();
    for (const kind of MENU) {
      expect(sizesOf(kind), kind).toEqual(['small', 'medium', 'large']);
      const std = plan(w, kind).b, areas: number[] = [];
      for (const size of sizesOf(kind)) {
        const p = plan(w, kind, size), b = p.b, s = SIZES[size].span;
        expect(p, `${kind} ${size}`).toBeTruthy();
        expect(blocked(w.net, b, []), `${kind} ${size}`).toBe(false);
        expect(b.w, `${kind} ${size}`).toBeCloseTo(std.w * s, 6);
        expect(b.d, `${kind} ${size}`).toBeCloseTo(std.d * s, 6);
        expect(b.size, `${kind} ${size}`).toBe(size === 'medium' ? undefined : size);
        // Nothing sticks out of the lot any further than on the standard one (the drawing is scaled with it).
        const out = (x: Building) => Math.max(0, ...x.blocks.map((k) => Math.max(Math.abs(k.u) + k.w / 2 - x.w / 2, k.v + k.d / 2 - x.d)));
        expect(out(b), `${kind} ${size}`).toBeLessThanOrEqual(out(std) * Math.max(1, s) + 0.6);
        areas.push(b.w * b.d);
      }
      expect(areas[0], kind).toBeLessThan(areas[1]);
      expect(areas[1], kind).toBeLessThan(areas[2]);
    }
  });

  it('medium is the standard building, exactly as before', () => {
    const w = avenue();
    for (const kind of MENU) {
      const a = plan(w, kind).b, b = plan(w, kind, 'medium').b;
      expect({ ...b, id: 0 }, kind).toEqual({ ...a, id: 0 });
    }
  });

  it('jobs and homes go with the size; a car park is laid out afresh, with more stalls when bigger', () => {
    const w = avenue();
    for (const kind of ['hospital', 'office', 'apartments', 'factory'] as BuildingKind[]) {
      const [s, m, l] = (['small', 'medium', 'large'] as SizeId[]).map((z) => plan(w, kind, z).b);
      const n = (b: Building) => b.jobs + b.households;
      expect(n(s), kind).toBeLessThan(n(m));
      expect(n(l), kind).toBeGreaterThan(n(m));
      expect(n(l), kind).toBe(Math.round(n(m) * SIZES.large.mult));
    }
    for (const kind of ['parking', 'parkinglarge', 'garage'] as BuildingKind[]) {
      const [s, m, l] = (['small', 'medium', 'large'] as SizeId[]).map((z) => plan(w, kind, z).b.spaces.length);
      expect(s, kind).toBeLessThan(m);
      expect(l, kind).toBeGreaterThan(m);
    }
  });

  it('a large plant supplies more and costs more to build and run; a small one less', () => {
    const w = avenue();
    const supply = (size?: SizeId) => {
      const v = new World();
      v.addRoad(straight({ x: -2000, y: 300 }, { x: 600, y: 300 }), 'avenue', 0);
      const b = plan(v, 'power', size).b;
      v.place(b);
      v.living.survey(new Map());
      return (v.living as unknown as { utilities: Record<string, { supply: number }> }).utilities.power.supply;
    };
    expect(supply()).toBe(SUPPLY.power!.power);
    expect(supply('large')).toBeCloseTo(SUPPLY.power!.power! * SIZES.large.mult, 6);
    expect(supply('small')).toBeCloseTo(SUPPLY.power!.power! * SIZES.small.mult, 6);
    expect(upkeep(plan(w, 'power', 'large').b)).toBeCloseTo(RATES.utility.power! * SIZES.large.cost, 6);
    expect(placeCost('power', 'large')).toBe(Math.round(KINDS.power.cost * SIZES.large.cost));
    expect(placeCost('power', 'small')).toBeLessThan(placeCost('power'));
    expect(placeCost('park', 'large')).toBeGreaterThan(placeCost('park'));
  });

  it('a large park reaches homes further away than a small one', () => {
    const w = avenue();
    const park = (size: SizeId) => plan(w, 'park', size).b;
    expect(reachOf('park', 'large')).toBeGreaterThan(reachOf('park')!);
    expect(reachOf('park', 'small')).toBeLessThan(reachOf('park')!);
    const big = park('large'), at = centreOf(big), far = { x: at.x, y: at.y + reachOf('park')! * 0.9 };
    const pts = (b: Building) => perksAt(far, nearOf([b])).leisure;
    expect(pts(big)).toBeGreaterThan(pts(park('medium')));
    expect(pts(park('medium'))).toBeGreaterThan(pts(park('small')));
  });

  it('a building keeps its size through a save', () => {
    const w = avenue();
    const b = plan(w, 'hospital', 'large').b;
    w.place(b);
    const again = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(w, 'sandbox', 0))), again);
    const back = again.buildings.get(b.id)!;
    expect(back.size).toBe('large');
    expect(back.w).toBeCloseTo(b.w, 6);
    expect(back.jobs).toBe(b.jobs);
  });

  it('online: a size is sent with the building, charged for and checked', () => {
    const w = new World();
    buildRegion(w);
    const run = (cmd: Command) => { w.plots!.as('ann'); const r = applyCommand(w, cmd); if (r.ok) w.commit(); return r; };
    run({ t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) });
    expect(run({ t: 'road', c: straight({ x: -3980, y: 150 }, { x: -3520, y: 150 }), type: 'street', level: 0, bridge: 'auto' }).ok).toBe(true);
    w.plots!.cash = 10_000_000;
    expect(run({ t: 'place', kind: 'park', p: { x: -3750, y: 200 }, seed: 1, size: 'huge' as SizeId })).toMatchObject({ ok: false });
    const before = w.plots!.cash, r = run({ t: 'place', kind: 'park', p: { x: -3750, y: 200 }, seed: 1, size: 'large' });
    expect(r, r.text).toMatchObject({ ok: true });
    const park = [...w.buildings.values()].find((b) => b.kind === 'park' && b.size === 'large')!;
    expect(park).toBeTruthy();
    expect(park.w).toBeCloseTo(KINDS.park.w * SIZES.large.span, 6);
    expect(before - w.plots!.cash).toBeGreaterThanOrEqual(placeCost('park', 'large'));
  });
});
