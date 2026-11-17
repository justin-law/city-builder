import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, placeCost, type Command } from '../src/online/commands';
import { blocked, centreOf, KINDS, previewSize, standardFor, type Building, type BuildingKind } from '../src/world/buildings';
import { RATES, upkeep } from '../src/world/economy';
import { LARGE_UTILITY_BONUS, nearOf, perksAt, reachOf, SUPPLY } from '../src/world/living';
import { buildRegion } from '../src/world/region';
import { fromSave, toSave } from '../src/world/save';
import { applyCapacity, capacityMeasure, floorArea, isMass, measureOf, ONE_SIZE_KINDS, SIZES, sizeCost, sizesOf, SKYSCRAPER_KINDS, storeys, TALL_KINDS, type SizeId } from '../src/world/sizes';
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
/** How far the drawing sticks out past the lot (0 = within it). */
const overhang = (b: Building) => Math.max(0, ...b.blocks.map((k) => Math.max(Math.abs(k.u) + k.w / 2 - b.w / 2, k.v + k.d / 2 - b.d, -(k.v - k.d / 2))));
/** A shape of a model, to tell a different building from the same one scaled: each mass's proportions and storeys. */
const shape = (b: Building) => b.blocks.filter(isMass).map((k) => `${(k.w / k.d).toFixed(2)}:${storeys(k)}`).sort().join(' ');

describe('building sizes', () => {
  it('every building in the Build menu comes in small, medium and large (the services tall too; the city-sized utilities one size), each on its own lot and within it', () => {
    const w = avenue();
    for (const kind of MENU) {
      expect(sizesOf(kind), kind).toEqual(ONE_SIZE_KINDS.includes(kind) ? ['medium'] : TALL_KINDS.includes(kind) || SKYSCRAPER_KINDS.includes(kind) ? ['small', 'medium', 'large', 'tall'] : ['small', 'medium', 'large']);
      const std = plan(w, kind).b;
      for (const size of sizesOf(kind)) {
        const b = plan(w, kind, size).b, s = SIZES[size].span;
        expect(blocked(w.net, b, []), `${kind} ${size}`).toBe(false);
        expect(b.w, `${kind} ${size}`).toBeCloseTo(std.w * s, 6);
        expect(b.d, `${kind} ${size}`).toBeCloseTo(std.d * s, 6);
        expect(b.size, `${kind} ${size}`).toBe(size === 'medium' ? undefined : size);
        expect(overhang(b), `${kind} ${size}`).toBeLessThanOrEqual(overhang(std) * s + 0.6);
      }
    }
  });

  it('medium is the standard building, exactly as before', () => {
    const w = avenue();
    for (const kind of MENU) {
      const a = plan(w, kind).b, b = plan(w, kind, 'medium').b;
      expect({ ...b, id: 0 }, kind).toEqual({ ...a, id: 0 });
    }
  });

  it('small, large and tall are buildings of their own, not the standard one scaled', () => {
    for (const kind of MENU) {
      if (measureOf(kind) === 'land') continue; // (a park is the same kind of thing on more ground)
      for (const seed of [1, 7]) {
        const m = previewSize(kind, 'medium', seed);
        for (const size of sizesOf(kind).filter((z) => z !== 'medium')) expect(shape(previewSize(kind, size, seed)), `${kind} ${size} seed ${seed}`).not.toBe(shape(m));
      }
    }
  });

  it('what a building holds follows the floor area it was drawn with, not its lot', () => {
    const lot = (w: number, d: number, masses: [number, number, number][]): Building => ({
      id: 0, kind: 'office', ox: 0, oy: 0, ux: 1, uy: 0, vx: 0, vy: 1, w, d, access: null, spaces: [], paved: [], households: 0, jobs: KINDS.office.jobs,
      blocks: masses.map(([bw, bd, h]) => ({ u: 0, v: d / 2, w: bw, d: bd, h, color: '#fff' })),
    });
    const standard = lot(130, 120, [[60, 40, 14]]); // 4 storeys of 2,400 m²
    const sprawl = lot(176, 162, [[90, 40, 3.5]]); // a bigger lot, one storey of 3,600 m²
    const tower = lot(98, 90, [[30, 30, 70]]); // a smaller lot, 20 storeys of 900 m²
    const std = { measure: floorArea(standard), jobs: standard.jobs, households: 0, w: standard.w, d: standard.d };
    applyCapacity(sprawl, std);
    applyCapacity(tower, std);
    expect(floorArea(sprawl)).toBeLessThan(floorArea(standard));
    expect(sprawl.jobs).toBe(Math.round(KINDS.office.jobs * 3600 / 9600));
    expect(tower.jobs).toBe(Math.round(KINDS.office.jobs * 18000 / 9600));
    expect(sprawl.jobs).toBeLessThan(standard.jobs);
    expect(tower.jobs).toBeGreaterThan(standard.jobs);
    // And so it is for the real models: each holds its kind's density (its standard buildings' on average) times its own floors.
    for (const kind of MENU) for (const size of sizesOf(kind).filter((z) => z !== 'medium')) {
      const b = previewSize(kind, size, 7), m = standardFor(kind), s = capacityMeasure(b) / m.measure;
      expect(b.scale, `${kind} ${size}`).toBeCloseTo(s, 2);
      if (m.jobs) expect(b.jobs, `${kind} ${size}`).toBe(Math.max(1, Math.round(m.jobs * s)));
      if (m.households) expect(b.households, `${kind} ${size}`).toBe(Math.max(1, Math.round(m.households * s)));
    }
  });

  it('a car park is laid out for its lot: more stalls when bigger', () => {
    const w = avenue();
    for (const kind of ['parking', 'parkinglarge', 'garage'] as BuildingKind[]) {
      const [s, m, l] = (['small', 'medium', 'large'] as SizeId[]).map((z) => plan(w, kind, z).b.spaces.length);
      expect(s, kind).toBeLessThan(m);
      expect(l, kind).toBeGreaterThan(m);
    }
  });

  it('a plant supplies what its model holds, and costs to build and run with it', () => {
    const supply = (size?: SizeId) => {
      const v = avenue(), b = plan(v, 'power', size).b;
      v.place(b);
      v.living.survey(new Map());
      return { b, power: (v.living as unknown as { utilities: Record<string, { supply: number }> }).utilities.power.supply };
    };
    const m = supply(), l = supply('large'), s = supply('small');
    expect(m.power).toBe(SUPPLY.power!.power);
    expect(l.power).toBeCloseTo(SUPPLY.power!.power! * l.b.scale! * LARGE_UTILITY_BONUS, 6); // (a large plant's economies of scale)
    expect(s.power).toBeCloseTo(SUPPLY.power!.power! * s.b.scale!, 6);
    expect(upkeep(l.b)).toBeCloseTo(RATES.utility.power! * sizeCost(l.b), 6);
    expect(placeCost('power', l.b.scale)).toBe(Math.round(KINDS.power.cost * l.b.scale! ** 0.9));
    expect(placeCost('power')).toBe(KINDS.power.cost);
  });

  it('a bigger park reaches homes further away than a smaller one', () => {
    const w = avenue();
    const park = (size: SizeId) => plan(w, 'park', size).b;
    const big = park('large'), small = park('small');
    expect(reachOf('park', big.scale)).toBeGreaterThan(reachOf('park')!);
    expect(reachOf('park', small.scale)).toBeLessThan(reachOf('park')!);
    const at = centreOf(big), far = { x: at.x, y: at.y + reachOf('park')! * 0.9 };
    const pts = (b: Building) => perksAt(far, nearOf([b])).leisure;
    expect(pts(big)).toBeGreaterThan(pts(park('medium')));
  });

  it('a building keeps its size and what it holds through a save', () => {
    const w = avenue();
    const b = plan(w, 'hospital', 'large').b;
    w.place(b);
    const again = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(w, 'sandbox', 0))), again);
    const back = again.buildings.get(b.id)!;
    expect(back.size).toBe('large');
    expect(back.scale).toBe(b.scale);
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
    expect(before - w.plots!.cash).toBeGreaterThanOrEqual(placeCost('park', park.scale));
  });
});
