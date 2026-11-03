import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { TrafficSim } from '../src/sim/traffic';
import { gateBuildings } from '../src/world/gates';
import { setMap, type MapRecord } from '../src/world/maps';
import { cell } from '../src/world/plane';
import { World } from '../src/world/world';

const c = cell(2, 2);
const map: MapRecord = { id: 'r2_c2', name: 'Cell', origin: { lat: c.lat, lon: c.lon }, onGlobe: true, scale: 1, half: c.half, cell: { row: 2, col: 2 }, downtown: { x: 0, y: 0 }, rings: { core: 300, inner: 800 }, water: 'region', shared: 'none', sea: 'none' };

/** An empty cell with a road in from its east border, ending in open country. */
function cell_(): World {
  setMap(map);
  const w = new World();
  w.net.addRoad(straight({ x: c.half - 1500, y: 0 }, { x: c.half, y: 0 }), 'avenue', 0);
  const end = w.net.nearestNode({ x: c.half, y: 0 }, 1)!;
  end.border = true;
  w.commit();
  return w;
}

describe('a border end', () => {
  it('is a place to come from and go to, and its road\'s far end a place to go', () => {
    const w = cell_(), gates = gateBuildings(w.net);
    expect(gates).toHaveLength(2);
    expect(gates[0].households).toBeGreaterThan(0);
    expect(gates[1].jobs).toBeGreaterThan(0);
    expect(gates[1].households).toBe(0);
    // Only the simulation hears of it.
    expect(w.buildings.size).toBe(0);
    expect(w.simData().buildings).toHaveLength(2);
  });

  it('has none on a road with no border end', () => {
    setMap(map);
    const w = new World();
    w.net.addRoad(straight({ x: 0, y: 0 }, { x: 500, y: 0 }), 'street', 0);
    expect(gateBuildings(w.net)).toEqual([]);
  });

  it('brings cars onto a road across a border, in a cell with nothing else in it', () => {
    const w = cell_(), sim = new TrafficSim();
    sim.setWorld(w.simData());
    expect(sim.n).toBeGreaterThan(0);
    let most = 0;
    const P = new Float32Array(sim.n * 4);
    for (let k = 0; k < 12000; k++) {
      sim.step(0.1);
      if (k % 200) continue;
      sim.writePositions(P);
      let on = 0;
      for (let v = 0; v < sim.n; v++) if (P[v * 4 + 1] > -100 && Math.abs(P[v * 4 + 2]) < 20 && P[v * 4] > c.half - 1400 && P[v * 4] < c.half - 100) on++;
      most = Math.max(most, on);
    }
    expect(most).toBeGreaterThan(1);
  }, 60000);
});
