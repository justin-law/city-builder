import { afterEach, describe, expect, it } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import { centreOf, isUtility, type BuildingKind, farmScale } from '../src/world/buildings';
import { buildingTax, RATES } from '../src/world/economy';
import { demandWhy } from '../src/world/growth';
import { FARM_GROUND_MAX, harvest, SUPPLY } from '../src/world/living';
import { buildRegion } from '../src/world/region';
import { lockReason } from '../src/world/unlocks';
import { waterDepth } from '../src/world/water';
import { setHills } from '../src/world/hills';
import { World } from '../src/world/world';
import { setZone } from '../src/world/zoning';
import { drySite } from '../scripts/lab/scenarios';

const quiet = { segVolume: new Map<number, number>(), avgTrip: 150 };

/** An avenue on dry land, and a way to put things along it (y > 0 is the north side). */
function town() {
  const o = drySite(1300), w = new World();
  const P = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
  w.addRoad(straight(P(-1200, 0), P(1200, 0)), 'avenue', 0);
  const put = (kind: BuildingKind, x: number, y = 40) => { const plan = w.planAt(kind, P(x, y), 3)!; expect(plan?.ok, kind).toBe(true); w.place(plan.b); return plan.b; };
  return { w, P, put };
}

describe('utilities: more ways to make power and deal with waste, and sewage', () => {
  it('wind, sun and a dam make power; an incinerator takes rubbish and makes some power too', () => {
    const { w, put } = town();
    put('solar', -1050); put('wind', -800); put('incinerator', 600);
    w.living.survey(new Map());
    const U = w.living.utilities;
    expect(U.power.supply).toBe(SUPPLY.wind!.power! + SUPPLY.solar!.power! + SUPPLY.incinerator!.power!);
    expect(U.waste.supply).toBe(SUPPLY.incinerator!.waste);
    for (const k of ['wind', 'solar', 'hydro', 'sewage', 'recycling', 'incinerator'] as BuildingKind[]) expect(isUtility(k), k).toBe(true);
    // Wind and sun are clean; the incinerator is not.
    expect(w.living.pollutionAt(centreOf([...w.buildings.values()].find((b) => b.kind === 'solar')!))).toBe(0);
    expect(w.living.pollutionAt(centreOf([...w.buildings.values()].find((b) => b.kind === 'incinerator')!))).toBeGreaterThan(0.5);
  });

  it('a dam has to back onto water', () => {
    // Find the coast east along y = 0, and a north-south street just inland of it.
    let coast = 0;
    for (let x = 3000; x < 5000; x += 2) if (waterDepth(x, 0) > 0) { coast = x; break; }
    expect(coast).toBeGreaterThan(0);
    let built = false;
    for (let back = 70; back <= 120 && !built; back += 5) {
      const w = new World(), x0 = coast - back;
      w.addRoad(straight({ x: x0, y: -300 }, { x: x0, y: 300 }), 'street', 0);
      const plan = w.planAt('hydro', { x: x0 + 30, y: 0 })!;
      if (plan.ok) built = true;
      else if (back === 70) expect(plan.why ?? 'blocked').not.toBe('');
    }
    expect(built).toBe(true);
    const { w, P } = town();
    const inland = w.planAt('hydro', P(0, 40))!;
    expect(inland.ok).toBe(false);
    expect(inland.why).toMatch(/river or lake/);
  });

  it('in the region, homes without sewers soil the ground round them, until a sewage works is built', () => {
    const w = new World();
    buildRegion(w);
    const L = w.living;
    L.survey(new Map());
    expect(L.coverage('sewage')).toBe(1);
    const home = [...w.buildings.values()].find((b) => b.kind === 'apartments')!;
    const clean = L.groundAt(centreOf(home));
    const before = L.parts(home, quiet, { shops: [], schools: [] });
    const works = [...w.buildings.values()].filter((b) => b.kind === 'sewage');
    for (const b of works) w.buildings.delete(b.id);
    L.survey(new Map());
    expect(L.coverage('sewage')).toBe(0);
    expect(L.coverage()).toBe(1); // (the lights stay on: sewage is a nuisance, not a blackout)
    expect(L.groundAt(centreOf(home))).toBeGreaterThan(clean + 0.2);
    const after = L.parts(home, quiet, { shops: [], schools: [] });
    expect(after.utilities).toBeLessThanOrEqual(before.utilities - 12);
    expect(after.ground).toBeLessThan(before.ground);
    for (const b of works) w.buildings.set(b.id, b);
    L.survey(new Map());
    expect(L.groundAt(centreOf(home))).toBeCloseTo(clean, 5);
  });
});

describe('ground pollution and noise', () => {
  it('soaks into the ground round a landfill, but does not drift downwind like smoke', () => {
    const { w, put } = town();
    const fill = put('landfill', 0), c = centreOf(fill);
    w.living.survey(new Map());
    const at = (dx: number) => w.living.groundAt({ x: c.x + dx, y: c.y });
    expect(at(0)).toBeGreaterThan(0.5);
    expect(at(-350)).toBeGreaterThan(0.01); // (upwind too: soil is not air)
    expect(at(350)).toBeGreaterThan(0.01);
    expect(at(900)).toBeLessThan(0.02);
  });

  it('is loud beside a busy highway, and homes there are marked down for it', () => {
    const { w, P, put } = town();
    const home = put('house', 600, -30);
    w.living.survey(new Map());
    expect(w.living.noiseAt(centreOf(home))).toBe(0);
    w.addRoad(straight(P(500, -200), P(800, -200)), 'highway', 0);
    const hw = [...w.net.segs.values()].find((s) => s.type === 'highway')!;
    w.living.survey(new Map([[hw.id, 12]]));
    expect(w.living.noiseAt(centreOf(home))).toBeGreaterThan(0.2);
    expect(w.living.parts(home, quiet, { shops: [], schools: [] }).noise).toBeLessThan(-3);
  });
});

describe('farms', () => {
  it('open on farmland, but not where the soil is polluted, and sell what they grow', () => {
    const { w, P, put } = town();
    const avenue = [...w.net.segs.values()][0];
    setZone(avenue, -1, 'farm'); // the north side (the left, going east)
    const farm = w.growth.addFarm(0);
    expect(farm?.kind).toBe('farm');
    expect(centreOf(farm!).y).toBeGreaterThan(P(0, 0).y);
    w.living.hour(quiet);
    expect(farm!.harvest).toBe(1);
    expect(buildingTax(farm!)).toBeCloseTo(farm!.jobs * RATES.jobTax + RATES.farm * farmScale(farm!), 5); // (crops scale with the farm's size)
    // A landfill across the road: the farm next to it does badly, and no farmer will take land beside it.
    put('landfill', centreOf(farm!).x - P(0, 0).x, -40);
    w.living.hour(quiet);
    expect(farm!.harvest!).toBeLessThan(0.6);
    expect(buildingTax(farm!)).toBeLessThan(farm!.jobs * RATES.jobTax + RATES.farm * farmScale(farm!) * 0.6);
    for (let k = 0; k < 30; k++) {
      const b = w.growth.addFarm(1000);
      if (b) expect(w.living.groundAt(centreOf(b))).toBeLessThanOrEqual(FARM_GROUND_MAX);
    }
  });

  it('need water, and a harvest falls with ground pollution', () => {
    expect(harvest(1, 0)).toBe(1);
    expect(harvest(0.5, 0)).toBe(0.5);
    expect(harvest(1, 0.3)).toBeCloseTo(0.52, 5);
    expect(harvest(1, 1)).toBe(0);
  });

  it('farmland opens when a town becomes a Village', () => {
    expect(lockReason('zone:farm', 1)).toMatch(/Village/);
    expect(lockReason('zone:farm', 2)).toBeNull();
  });
});

describe('education', () => {
  it('in the region, school places make a better workforce, and offices want one', () => {
    const w = new World();
    buildRegion(w);
    const L = w.living;
    L.survey(new Map());
    const schooled = L.education.workforce;
    expect(L.education.primary).toBe(1);
    expect(L.education.high).toBe(1);
    expect(schooled).toBeCloseTo(0.8, 5);
    for (const b of [...w.buildings.values()]) if (b.kind === 'primary' || b.kind === 'school') w.buildings.delete(b.id);
    L.survey(new Map());
    expect(L.education.workforce).toBeCloseTo(0.3, 5);
    const all = [...w.buildings.values()];
    const drivers = 20_000;
    expect(demandWhy(all, drivers, true, L.education.workforce).demand.o).toBeLessThan(demandWhy(all, drivers, true, schooled).demand.o);
  });

  it('is taken as given outside the region, and schools nearby make a home nicer', () => {
    const { w, put } = town();
    const home = put('house', 0, -30);
    w.living.hour(quiet);
    expect(w.living.education.workforce).toBe(1);
    const before = home.desire!;
    put('primary', 120); put('college', -300);
    w.living.hour(quiet);
    expect(home.desire! - before).toBe(4 + 3);
  });
});

describe('hills', () => {
  afterEach(() => setHills([])); // (the hills are one map for the whole process)

  it('stand in the way of smoke and noise, but not of what soaks into the ground', () => {
    const { w, put } = town();
    const f = put('factory', 0), c = centreOf(f);
    const at = (dx: number) => ({ x: c.x + dx, y: c.y });
    w.living.survey(new Map());
    const air = w.living.pollutionAt(at(380)), noise = w.living.noiseAt(at(190)), soil = w.living.groundAt(at(190)), upwind = w.living.pollutionAt(at(-300));
    expect(air).toBeGreaterThan(0.1);
    expect(noise).toBeGreaterThan(0.02);
    // A ridge 40 m high just east of the factory's yard, running north and south.
    setHills([-150, -100, -50, 0, 50, 100, 150].map((dy) => ({ x: c.x + 110, y: c.y + dy, r: 45, h: 40 })));
    w.living.survey(new Map());
    expect(w.living.pollutionAt(at(380))).toBeLessThan(air * 0.6);
    expect(w.living.noiseAt(at(190))).toBeLessThan(noise * 0.5);
    expect(w.living.groundAt(at(190))).toBeCloseTo(soil, 5);
    expect(w.living.pollutionAt(at(-300))).toBeCloseTo(upwind, 5); // (nothing in the way on the other side)
  });
});
