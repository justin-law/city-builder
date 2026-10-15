import { describe, expect, it } from 'vitest';
import { toWorld } from './helpers';
import { straight } from '../src/net/geometry';
import { buildLaneGraph } from '../src/net/lanes';
import { CALM_SPEED } from '../src/net/lanes';
import { TrafficSim } from '../src/sim/traffic';
import { fromSave, toSave } from '../src/world/save';
import { World } from '../src/world/world';

describe('districts', () => {
  const town = () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 1000, y: 0 }), 'avenue', 0);
    w.addRoad(straight({ x: 1000, y: 0 }, { x: 2000, y: 0 }), 'avenue', 0);
    return w;
  };

  it('paints, rubs out and saves districts with their policies', () => {
    const w = town();
    const d = w.districts.create();
    expect(w.paintDistrict({ x: 500, y: 0 }, 100, d.id)).toBeGreaterThan(0);
    expect(w.districts.at(500, 0)?.id).toBe(d.id);
    expect(w.districts.at(1500, 0)).toBeUndefined();
    expect(w.togglePolicy(d.id, 'noHighrise')).toBe(true);
    expect(w.districts.has(510, 20, 'noHighrise')).toBe(true);
    const save = JSON.parse(JSON.stringify(toSave(w, 'blank', 0)));
    const back = new World();
    fromSave(save, back);
    expect(back.districts.at(500, 0)?.name).toBe(d.name);
    expect(back.districts.has(500, 0, 'noHighrise')).toBe(true);
    w.paintDistrict({ x: 500, y: 0 }, 100, null);
    expect(w.districts.at(500, 0)).toBeUndefined();
  });

  it('calms the roads in a district, and tells the simulation which roads trucks keep off', () => {
    const w = town();
    const d = w.districts.create();
    w.paintDistrict({ x: 500, y: 0 }, 600, d.id);
    const v = w.net.version;
    w.togglePolicy(d.id, 'calming');
    expect(w.net.version).toBeGreaterThan(v); // the lane graph has to be rebuilt
    w.togglePolicy(d.id, 'noTrucks');
    const data = w.simData();
    const calm = data.net.segs.filter((s) => s.calm), plain = data.net.segs.filter((s) => !s.calm);
    expect(calm.length).toBeGreaterThan(0);
    expect(plain.length).toBeGreaterThan(0);
    expect(calm.every((s) => s.noTrucks)).toBe(true);
    const g = buildLaneGraph(data.net);
    for (const e of g.edges) expect(e.speed).toBeCloseTo(calm.some((s) => s.id === e.seg) ? CALM_SPEED : 60 / 3.6, 3);
    // (the simulation takes it, and runs)
    const sim = new TrafficSim();
    sim.setWorld(toWorld(w.net, []));
    sim.setWorld(data);
    for (let k = 0; k < 10; k++) sim.step();
  });
});
