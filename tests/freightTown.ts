import { toWorld } from './helpers';
import { CLOCK_SCALE, MAP_HALF, SIM_DT } from '../src/config';
import { straight } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { TrafficSim, type WorldData } from '../src/sim/traffic';
import { planBuilding, type Building, type BuildingKind } from '../src/world/buildings';

/**
 * A freight town for measuring trucks: a long avenue with a linked seaport, a rail yard on a line off the map, an
 * airport, factories, warehouses, a mine, a farm, a logging camp and shops along it, and houses on side streets.
 */
export function freightTown() {
  const net = new RoadNetwork();
  net.addRoad(straight({ x: -3000, y: 0 }, { x: 3000, y: 0 }), 'avenue', 0);
  for (const x of [-1500, 0, 1500]) net.addRoad(straight({ x, y: 0 }, { x, y: 600 }), 'street', 0);
  const bs: Building[] = [];
  const add = (kind: BuildingKind, x: number, side: 1 | -1) => {
    const hit = net.nearestSeg({ x, y: 0 }, 5)!;
    const b = planBuilding(net, kind, hit.seg, hit.t, side, bs.length + 3, undefined, 'medium');
    bs.push(b);
    return b;
  };
  const north: [BuildingKind, number][] = [['seaport', -2500], ['factory', -1900], ['warehouse', -1100], ['mine', -600], ['megamart', 400], ['factory', 1000], ['strip', 1900], ['railyard', 2500]];
  const south: [BuildingKind, number][] = [['farm', -2400], ['forestry', -1800], ['warehouse', -800], ['shops', 300], ['shops', 700], ['airport', 1900]];
  for (const [k, x] of north) add(k, x, -1);
  for (const [k, x] of south) add(k, x, 1);
  for (const x of [-1500, 0, 1500]) {
    const side = net.nearestSeg({ x, y: 400 }, 5)!.seg;
    for (let k = 0; k < 16; k++) bs.push(planBuilding(net, 'house', side, 0.1 + (k >> 1) * 0.1, k % 2 ? 1 : -1, 60 + bs.length));
  }
  const w: WorldData = toWorld(net, bs);
  const port = w.buildings.find((b) => b.kind === 'seaport')!, yard = w.buildings.find((b) => b.kind === 'railyard')!;
  port.linked = true;
  w.routes = [{ id: 1, buses: 2, metro: true, rail: true, stops: [{ x: yard.x, y: yard.y + 100 }, { x: MAP_HALF - 300, y: yard.y }] }] as WorldData['routes'];
  w.outside = [{ mode: 'rail', x: MAP_HALF - 60, y: yard.y }];
  return { w, bs };
}

/** Run a freight town for `days` and count, per building, the truck trips its own trucks set out on and their straight-line km. */
export function measureTrucks(days: number) {
  const { w, bs } = freightTown();
  const sim = new TrafficSim();
  sim.walking = false;
  sim.setWorld(w);
  const trips = new Map<number, number>(), km = new Map<number, number>();
  const job = sim.supply.job.bind(sim.supply);
  sim.supply.job = (home: number) => {
    const j = job(home);
    if (j) {
      const id = sim.buildings[home].id, s = sim.buildings.find((b) => b.id === j.src)!, d = sim.buildings.find((b) => b.id === j.dst)!;
      trips.set(id, (trips.get(id) ?? 0) + 1);
      km.set(id, (km.get(id) ?? 0) + (2 * Math.hypot(s.x - d.x, s.y - d.y)) / 1000);
    }
    return j;
  };
  sim.gameTime = 0;
  const steps = (days * 24 * 3600) / CLOCK_SCALE / SIM_DT;
  for (let k = 0; k < steps; k++) sim.step();
  const rows = bs.filter((b) => b.kind !== 'house').map((b) => ({
    id: b.id, kind: b.kind, trucks: b.spaces.filter((s) => s.truck === 2).length,
    tripsPerDay: (trips.get(b.id) ?? 0) / days, kmPerDay: (km.get(b.id) ?? 0) / days,
  }));
  return { rows, freight: sim.stats().freight!, sim };
}
