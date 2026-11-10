import { describe, expect, it } from 'vitest';
import { toWorld } from './helpers';
import { CLOCK_SCALE, MAP_HALF, SIM_DT } from '../src/config';
import { straight } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { CROPS, G, ORE, Supply, WARES } from '../src/sim/supply';
import { TrafficSim, type SimBuilding, type WorldData } from '../src/sim/traffic';
import { blocked, planBuilding, siteError, type Building, type BuildingKind } from '../src/world/buildings';
import { coastX, setTerrain, terrainStamps } from '../src/world/water';
import { linksOf, nearestLink, outsideLinks, seaRoute, setOutsideLinks } from '../src/world/outside';
import { World } from '../src/world/world';

/** A straight avenue with buildings along it (x positions, alternating sides), and houses on a side street. */
function strip(kinds: [BuildingKind, number][], houses = 10) {
  const net = new RoadNetwork();
  net.addRoad(straight({ x: -1500, y: 0 }, { x: 1500, y: 0 }), 'avenue', 0);
  net.addRoad(straight({ x: 0, y: 0 }, { x: 0, y: 500 }), 'street', 0);
  const bs: Building[] = [];
  kinds.forEach(([kind, x], k) => {
    const hit = net.nearestSeg({ x, y: 0 }, 5)!;
    bs.push(planBuilding(net, kind, hit.seg, hit.t, k % 2 ? 1 : -1, k + 3));
  });
  const side = net.nearestSeg({ x: 0, y: 300 }, 5)!.seg;
  for (let k = 0; k < houses; k++) bs.push(planBuilding(net, 'house', side, 0.08 + (k >> 1) * (0.88 / Math.ceil(houses / 2)), k % 2 ? 1 : -1, 40 + k));
  return { net, bs };
}

/** Run the simulation for `hours` of game time from `from` o'clock, calling `each` every 20 steps. */
function run(sim: TrafficSim, from: number, hours: number, each?: () => void) {
  sim.gameTime = from * 3600;
  const steps = (hours * 3600) / CLOCK_SCALE / SIM_DT;
  for (let k = 0; k < steps; k++) { sim.step(); if (each && k % 20 === 0) each(); }
}

const at = (sim: TrafficSim, id: number) => sim.buildings.findIndex((b) => b.id === id);
const stock = (sim: TrafficSim, id: number, g: number) => sim.supply.stock[at(sim, id) * G + g];

describe('the supply chain', () => {
  it('makes crops on farms, goods in factories, and sells them off the shelves', () => {
    const B: SimBuilding[] = (['farm', 'factory', 'megamart'] as BuildingKind[]).map((kind, k) => ({ id: k + 1, kind, x: k * 500, y: 0, households: 0, jobs: 10, spaces: [], access: null }));
    const s = new Supply();
    s.reset(B, () => true, [], 0);
    expect(s.stock[2 * G + WARES]).toBeGreaterThan(0); // (a new shop opens half stocked)
    s.tick(10, 0);
    expect(s.stock[0 * G + CROPS]).toBeGreaterThan(2);
    expect(s.stock[1 * G + WARES]).toBeGreaterThan(3); // (a factory with nothing coming in gets by on local suppliers)
    // A shop sells until its shelves are bare, then turns customers away.
    let sold = 0;
    for (let k = 0; k < 2000; k++) if (s.sell(2)) sold++;
    expect(sold).toBeGreaterThan(100);
    expect(sold).toBeLessThan(2000);
    expect(s.totals.missed).toBe(2000 - sold);
    expect(s.sell(0)).toBe(true); // (anywhere that isn't a shop doesn't run out of anything)
  });

  it('finds trucks work: a load out from home, or fetched home, booking both ends', () => {
    const B: SimBuilding[] = (['farm', 'factory', 'warehouse', 'megamart'] as BuildingKind[]).map((kind, k) => ({ id: k + 1, kind, x: k * 400, y: 0, households: 0, jobs: 10, spaces: [], access: null }));
    const s = new Supply();
    s.reset(B, () => true, [], 0);
    expect(s.job(0)).toBeNull(); // (nothing grown yet: the farm's truck has nothing to take)
    s.tick(8, 0); // (crops ready on the farm, goods at the factory)
    const crops = s.job(0)!;
    expect(crops).toMatchObject({ src: 1, dst: 2, g: CROPS }); // the farm's truck takes crops to the factory
    const restock = s.job(2)!;
    expect(restock.g).toBe(WARES);
    expect([restock.src, restock.dst]).toContain(3); // the warehouse's truck fetches goods, or stocks the shop
    // Picking up takes it off the farm; dropping off puts it in the factory.
    const before = s.stock[0 * G + CROPS];
    const load = s.pickUp(crops);
    expect(s.stock[0 * G + CROPS]).toBeCloseTo(before - load);
    s.dropOff(crops, load);
    expect(s.stock[1 * G + CROPS]).toBeCloseTo(load);
    expect(s.totals.delivered).toBeCloseTo(load);
  });

  it('brings in what the town is short of, and a baseline cargo besides', () => {
    const B: SimBuilding[] = (['factory', 'seaport'] as BuildingKind[]).map((kind, k) => ({ id: k + 1, kind, x: k * 500, y: 0, households: 0, jobs: 10, spaces: [], access: null, linked: true }));
    const s = new Supply();
    s.reset(B, () => true, [], 0);
    // An empty factory wants raw materials (its room shared between the three); nobody wants goods.
    expect(s.shortage(CROPS)).toBeCloseTo(10 / 3);
    expect(s.shortage(WARES)).toBe(0);
    s.tick(0.01, 12 * 3600); // (a ship calls)
    expect(s.calls.sea).toBe(1);
    // (a ship brings a share of the port's holding, 30% of 60 loads across the four goods, or the shortage if more)
    expect(s.stock[1 * G + CROPS]).toBeCloseTo(4.5);
    expect(s.stock[1 * G + WARES]).toBeCloseTo(4.5); // (nobody wants goods, but some come anyway)
    expect(s.totals.imports).toBeCloseTo(18);
    // Now that it is on the quay, there is no shortage left to bring in.
    expect(s.shortage(ORE)).toBeCloseTo(0);
  });

  it('sends real trucks through the traffic: crops to the factory, goods to the warehouse and on to the shop', () => {
    const { net, bs } = strip([['farm', -1100], ['factory', -500], ['warehouse', 300], ['megamart', 1000]], 20);
    const sim = new TrafficSim();
    sim.walking = false;
    sim.setWorld(toWorld(net, bs));
    const [farm, factory, , mart] = bs.map((b) => b.id);
    const shelf0 = stock(sim, mart, WARES);
    let loaded = 0;
    run(sim, 5, 15, () => { loaded = Math.max(loaded, sim.loaded()); });
    const f = sim.stats().freight!;
    expect(loaded).toBeGreaterThan(0); // trucks were seen on the road with a load on
    expect(f.delivered).toBeGreaterThan(12); // (six trucks here, each making trip after trip)
    expect(stock(sim, factory, CROPS) + stock(sim, factory, WARES)).toBeGreaterThan(0);
    expect(stock(sim, farm, CROPS)).toBeLessThan(6); // (the farm's crops went somewhere)
    expect(stock(sim, mart, WARES)).toBeGreaterThan(shelf0 * 0.8); // the shelves were kept stocked
    expect(f.sold).toBeGreaterThan(0);
  });

  it('keeps what is in stock when the world is rebuilt', () => {
    const { net, bs } = strip([['farm', -1100], ['factory', -500]], 2);
    const sim = new TrafficSim();
    const w = toWorld(net, bs);
    sim.setWorld(w);
    run(sim, 6, 3);
    const crops = stock(sim, bs[0].id, CROPS) + stock(sim, bs[1].id, CROPS);
    sim.setWorld(toWorld(net, bs));
    expect(stock(sim, bs[0].id, CROPS) + stock(sim, bs[1].id, CROPS)).toBeCloseTo(crops);
  });

  it('turns customers away from bare shelves: no sale, no sales tax', () => {
    const { net, bs } = strip([['megamart', 600]], 20);
    const sim = new TrafficSim();
    sim.walking = false;
    sim.setWorld(toWorld(net, bs));
    sim.supply.stock[at(sim, bs[0].id) * G + WARES] = 0; // (and no warehouse to restock it)
    run(sim, 7, 14);
    const f = sim.stats().freight!;
    expect(f.missed).toBeGreaterThan(0);
    expect(f.bare).toBe(1);
    expect(sim.visits[at(sim, bs[0].id)]).toBe(0);
  });
});

describe('the edge of the map', () => {
  it('works out sea lanes from the water, and rail and air links on the dry edges', () => {
    setOutsideLinks(null);
    const sea = linksOf('sea');
    expect(sea.length).toBeGreaterThan(0);
    expect(sea.every((l) => l.x > MAP_HALF - 200)).toBe(true); // (this map's sea is east)
    expect(linksOf('rail').length).toBeGreaterThanOrEqual(3);
    expect(nearestLink('rail', { x: -MAP_HALF, y: 0 })!.x).toBeLessThan(-MAP_HALF + 100);
  });

  it('takes a map\'s own links instead, and keeps them in the save', () => {
    const w = new World();
    setOutsideLinks([{ mode: 'sea', x: 0, y: -MAP_HALF + 60, name: 'the harbour mouth' }, { mode: 'rail', x: -MAP_HALF + 60, y: 100 }]);
    expect(outsideLinks()).toHaveLength(2);
    expect(linksOf('sea')[0].name).toBe('the harbour mouth');
    const saved = w.saveState();
    setOutsideLinks(null);
    expect(outsideLinks().length).toBeGreaterThan(2);
    w.loadState(saved);
    expect(outsideLinks()).toHaveLength(2);
    setOutsideLinks(null);
  });

  it('finds ships a way in from the sea, but not to a lake', () => {
    setOutsideLinks(null);
    const coast = { x: coastX(1000) + 30, y: 1000 };
    const r = seaRoute(coast)!;
    expect(r).not.toBeNull();
    expect(r.length).toBeGreaterThanOrEqual(2);
    expect(seaRoute({ x: -1080, y: -960 })).toBeNull(); // a lake
    expect(seaRoute({ x: -3000, y: 0 })).toBeNull(); // dry land
  });

  it('puts a port on the shore of the sea only', () => {
    setOutsideLinks(null);
    const net = new RoadNetwork();
    // A road running north-south a little inland of the coast at y = 1000, the port behind it towards the sea.
    const y = 1000, x = coastX(y) - 175;
    net.addRoad(straight({ x, y: y - 300 }, { x, y: y + 300 }), 'avenue', 0);
    const hit = net.nearestSeg({ x, y }, 5)!;
    const port = [1, -1].map((side) => planBuilding(net, 'seaport', hit.seg, hit.t, side as 1 | -1, 1)).find((b) => b.vx > 0)!;
    expect(siteError(port)).toBeNull();
    const inland = new RoadNetwork();
    inland.addRoad(straight({ x: -3000, y: 0 }, { x: -3000, y: 600 }), 'avenue', 0);
    const h2 = inland.nearestSeg({ x: -3000, y: 300 }, 5)!;
    expect(siteError(planBuilding(inland, 'seaport', h2.seg, h2.t, 1, 1))).toMatch(/water/);
  });
});

describe('terminals', () => {
  /** A port, an airport or a yard with a supply chain round it, as the simulation sees it. */
  function terminal(kind: BuildingKind, extra: Partial<SimBuilding> = {}, more: [BuildingKind, number][] = [], houses = 30) {
    const { net, bs } = strip([[kind === 'airport' ? 'warehouse' : 'mine', -900], ...more], houses);
    const hit = net.nearestSeg({ x: 900, y: 0 }, 5)!;
    const t = planBuilding(net, kind, hit.seg, hit.t, -1, 9);
    bs.push(t);
    const w: WorldData = toWorld(net, bs);
    Object.assign(w.buildings[w.buildings.length - 1], extra);
    return { w, bs, t };
  }

  it('ships take away what trucks bring a linked port, and bring in what the town lacks', () => {
    const { w, bs, t } = terminal('seaport', { linked: true });
    const sim = new TrafficSim();
    sim.walking = false;
    sim.setWorld(w);
    run(sim, 6, 14);
    const f = sim.stats().freight!;
    expect(f.calls).toBeGreaterThan(0);
    expect(f.exports).toBeGreaterThan(0); // the mine's ore went out by sea
    expect(stock(sim, bs[0].id, ORE)).toBeLessThan(10);
    void t;
  });

  it('an unlinked port does nothing', () => {
    const { w } = terminal('seaport', { linked: false });
    const sim = new TrafficSim();
    sim.setWorld(w);
    run(sim, 6, 12);
    expect(sim.stats().freight!.exports).toBe(0);
  });

  it('planes bring in goods for a town with empty shelves', () => {
    const { w, bs } = terminal('airport', {}, [['megamart', 400]]);
    const sim = new TrafficSim();
    sim.walking = false;
    sim.setWorld(w);
    const wh = at(sim, bs[0].id), mart = at(sim, bs[1].id);
    sim.supply.stock[wh * G + WARES] = 0;
    sim.supply.stock[mart * G + WARES] = 0;
    run(sim, 6, 12);
    const f = sim.stats().freight!;
    expect(f.imports).toBeGreaterThan(0);
    expect(f.delivered).toBeGreaterThan(0);
  });

  it('a rail yard trades through its line: off the map where the line runs out there, else with the other yards', () => {
    const yard = (stops: { x: number; y: number }[], outside: WorldData['outside']) => {
      const { w, bs } = terminal('railyard');
      const y = w.buildings[w.buildings.length - 1];
      w.routes = [{ id: 1, buses: 2, metro: true, rail: true, stops: [{ x: y.x, y: y.y + 100 }, ...stops] }];
      w.outside = outside;
      const sim = new TrafficSim();
      sim.walking = false;
      sim.setWorld(w);
      run(sim, 6, 14);
      return { f: sim.stats().freight!, sim, bs };
    };
    const edge = [{ mode: 'rail', x: -MAP_HALF + 60, y: 0 }];
    const linked = yard([{ x: -MAP_HALF + 300, y: 0 }], edge);
    expect(linked.f.exports).toBeGreaterThan(0);
    expect(linked.f.rail).toBeGreaterThan(0);
    const nowhere = yard([{ x: 2000, y: 2000 }], edge); // (a line that goes nowhere: no exports)
    expect(nowhere.f.exports).toBe(0);
  });

  it('people drive to the airport to fly away', () => {
    const { w } = terminal('airport', {}, [], 60);
    const sim = new TrafficSim();
    sim.walking = false;
    sim.setWorld(w);
    let travellers = 0;
    for (let day = 0; day < 4; day++) { run(sim, day * 24, 24); travellers = sim.stats().freight!.travellers; }
    expect(travellers).toBeGreaterThan(0);
  });
});

describe('railways', () => {
  it('are subway lines above ground: stations anywhere, cheaper track, the same trains, kept in the save', async () => {
    const { openLine, modeOf, MODES } = await import('../src/world/trams');
    const { toSave, fromSave } = await import('../src/world/save');
    const w = new World();
    const r = w.addRoute([{ x: 0, y: 0 }, { x: 3000, y: 0 }], 2, false, true, true);
    expect(r).toMatchObject({ metro: true, rail: true });
    expect(r.name).toMatch(/Railway/);
    expect(modeOf(r)).toBe('rail');
    expect(MODES.rail.stop).toBe('station');
    const stops = [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 3000 }];
    expect(openLine(stops, 'rail').track).toBeLessThan(openLine(stops, 'metro').track);
    expect(w.simData().routes![0]).toMatchObject({ metro: true, rail: true });
    const back = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(w, 'sandbox', 6 * 3600))), back);
    expect(back.routes[0]).toMatchObject({ metro: true, rail: true, name: r.name });
  });

  it('can be opened online, through a command', async () => {
    const { applyCommand } = await import('../src/online/commands');
    const { buildRegion } = await import('../src/world/region');
    const w = new World();
    buildRegion(w);
    w.unlocks = {};
    const p = w.plots!.as('ann');
    w.plots!.claim(p.at({ x: -3750, y: 250 }));
    w.plots!.cash = 1e9;
    const r = applyCommand(w, { t: 'route', stops: [{ x: -3750, y: 300 }, { x: -4800, y: 0 }], metro: true, rail: true });
    expect(r.ok).toBe(true);
    expect(r.text).toMatch(/Railway/);
    expect(w.routes.at(-1)).toMatchObject({ rail: true, metro: true, owner: 'ann' });
  });
});

describe('placing a port', () => {
  it('fills in its ground on a road right along the shore, and says how far in the road may be when it is too far', () => {
    setOutsideLinks(null);
    const at = (D: number) => {
      const net = new RoadNetwork(), y = 1000, x = coastX(y) - D;
      net.addRoad(straight({ x, y: y - 300 }, { x, y: y + 300 }), 'avenue', 0);
      const w = new World();
      (w as unknown as { net: RoadNetwork }).net = net;
      return w.planAt('seaport', { x: x + 60, y })!;
    };
    setTerrain([]);
    const shore = at(10);
    expect(shore.ok).toBe(true);
    expect(shore.fill!.stamps.length).toBeGreaterThan(0);
    expect(shore.fill!.cost).toBeGreaterThan(500_000);
    expect(siteError(shore.b)).not.toBeNull(); // (as the ground is now: its yard would be in the water)
    const w = new World();
    w.place(shore.b, shore.fill);
    expect(terrainStamps().length).toBe(shore.fill!.stamps.length);
    expect(siteError(shore.b)).toBeNull(); // filled in: dry yard, quay on the water, ships can reach it
    expect(blocked(w.net, shore.b, [])).toBe(false);
    setTerrain([]);
    expect(at(150).ok).toBe(true);
    expect(at(150).fill).toBeUndefined(); // (far enough in: nothing to fill)
    expect(at(260).why).toMatch(/back onto the water.*110-190 m/);
  });

  it('fills in for every size, on a road anywhere from the water\'s edge to 60 m in', () => {
    setOutsideLinks(null);
    for (const size of ['small', 'medium', 'large'] as const) for (let D = 0; D <= 60; D += 10) {
      setTerrain([]);
      const net = new RoadNetwork(), y = 1000, x = coastX(y) - D;
      net.addRoad(straight({ x, y: y - 400 }, { x, y: y + 400 }), 'avenue', 0);
      const w = new World();
      (w as unknown as { net: RoadNetwork }).net = net;
      const plan = w.planAt('seaport', { x: x + 60, y }, undefined, true, size)!;
      expect(plan.ok, `${size} port, road ${D} m in: ${plan.why}`).toBe(true);
      w.place(plan.b, plan.fill);
      expect(siteError(plan.b), `${size}, ${D} m`).toBeNull();
      expect(blocked(w.net, plan.b, [])).toBe(false);
    }
    setTerrain([]);
  });

  it('says what is really wrong where filling in can\'t help: a road in the way, or water ships can\'t reach', () => {
    setOutsideLinks(null);
    setTerrain([]);
    const y = 1000, x = coastX(y) - 10, net = new RoadNetwork();
    net.addRoad(straight({ x, y: y - 400 }, { x, y: y + 400 }), 'avenue', 0);
    net.addRoad(straight({ x: x + 110, y: y - 30 }, { x: x + 110, y: y + 30 }), 'street', 0); // (out on the water, across the yard)
    const w = new World();
    (w as unknown as { net: RoadNetwork }).net = net;
    const plan = w.planAt('seaport', { x: x + 40, y })!;
    expect(plan.ok).toBe(false);
    expect(plan.why).toBeUndefined(); // (not "too close to the water": the road is in the way)
    // On the shore of a lake: no road further in would do.
    const lake = { x: -1080, y: -960, r: 175 }, lx = lake.x - lake.r - 10, inland = new RoadNetwork();
    inland.addRoad(straight({ x: lx, y: lake.y - 300 }, { x: lx, y: lake.y + 300 }), 'avenue', 0);
    const l = new World();
    (l as unknown as { net: RoadNetwork }).net = inland;
    expect(l.planAt('seaport', { x: lx + 60, y: lake.y })!.why).toMatch(/Ships can't reach/);
  });
});

describe('a map that names no sea entries', () => {
  it('takes them from where the open sea runs off its edge, so a coast port is reachable and a lake still isn\'t (Darwin, online)', async () => {
    const { MAPS, setMap } = await import('../src/world/maps');
    setOutsideLinks(null);
    setTerrain([]);
    // (the region's water, as a map made from a real place has it: sea: 'none')
    setMap({ ...MAPS.region, id: 'no-entries', sea: 'none' });
    try {
      const seas = linksOf('sea');
      expect(seas.length).toBeGreaterThan(0);
      for (const l of seas) expect(l.x).toBeGreaterThan(coastX(l.y)); // all in the sea: not the river where it leaves the map in the north
      expect(seaRoute({ x: coastX(1000) + 80, y: 1000 })).not.toBeNull();
      expect(seaRoute({ x: -1080, y: -960 })).toBeNull(); // (a lake)
    } finally {
      setMap('region');
    }
  });
});
