import { describe, expect, it } from 'vitest';
import { toWorld } from './helpers';
import { bez, straight, type Cubic } from '../src/net/geometry';
import { laneOffset } from '../src/net/lanes';
import { RoadNetwork } from '../src/net/network';
import { TrafficSim } from '../src/sim/traffic';
import { TRAM_FLEET } from '../src/sim/fleets';
import { outAndBack, tramSegs, tramTrack, type TrackLine } from '../src/world/trams';
import { World } from '../src/world/world';
import { buildModelCity, MODEL_CITY } from '../src/world/modelCity';

/** How far (x, y) is from the nearest stretch of track running the way `a` points (Infinity if none does). */
function offTrack(lines: TrackLine[], x: number, y: number, a: number): number {
  let best = Infinity;
  for (const L of lines) {
    const n = L.x.length;
    for (let k = 0; k < (L.closed ? n : n - 1); k++) {
      const j = (k + 1) % n, sx = L.x[j] - L.x[k], sy = L.y[j] - L.y[k], len = Math.hypot(sx, sy);
      if (len < 1e-6 || (sx * Math.cos(a) + sy * Math.sin(a)) / len < 0.5) continue;
      const f = Math.max(0, Math.min(1, ((x - L.x[k]) * sx + (y - L.y[k]) * sy) / (len * len)));
      best = Math.min(best, Math.hypot(L.x[k] + sx * f - x, L.y[k] + sy * f - y));
    }
  }
  return best;
}

describe('tram track', () => {
  // An avenue (two lanes each way), a street off it at a T, and a street that curves away from its far end.
  const net = new RoadNetwork();
  net.addRoad(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'avenue', 0);
  net.addRoad(straight({ x: 300, y: 0 }, { x: 300, y: 400 }), 'street', 0);
  const curve: Cubic = { p0: { x: 600, y: 0 }, p1: { x: 700, y: 0 }, p2: { x: 780, y: 60 }, p3: { x: 800, y: 200 } };
  net.addRoad(curve, 'street', 0);
  const onCurve = bez(curve, 0.6);
  const stops = [{ x: 303, y: 360 }, { x: 303, y: 180 }, { x: 450, y: 3 }, { x: onCurve.x + 2, y: onCurve.y }];

  it('lays the rails down the middle of the outside lane, as the lane graph lays it', () => {
    const lines = tramTrack(net, stops);
    expect(lines.length).toBeGreaterThan(0);
    // Along the avenue, well clear of the junctions: the outside lane each way, not the kerb.
    const outer = laneOffset({ type: 'avenue', lanes: 2 }, 1);
    for (const L of lines) for (let k = 0; k < L.x.length; k++) {
      if (L.x[k] < 340 || L.x[k] > 560 || Math.abs(L.y[k]) > 10) continue;
      expect(Math.abs(Math.abs(L.y[k]) - outer)).toBeLessThan(0.05);
    }
  });

  it('runs the trams on their rails: along the straight, round the curve and through the junctions', () => {
    const sim = new TrafficSim();
    sim.walking = false;
    const w = toWorld(net, []);
    w.routes = [{ id: 1, buses: 3, stops, tram: true, track: tramSegs(net, stops) }];
    sim.setWorld(w);
    const lines = tramTrack(net, stops);
    sim.gameTime = 10 * 3600;
    const out = new Float32Array(sim.fleetEnds[TRAM_FLEET] * 4 + 64);
    const from = sim.fleetEnds[TRAM_FLEET - 1], to = sim.fleetEnds[TRAM_FLEET];
    expect(to - from).toBe(3);
    const d: number[] = [];
    let onCurveSeen = 0;
    for (let k = 0; k < 9000; k++) {
      sim.step();
      if (k % 5) continue;
      sim.writePositions(out);
      for (let i = from; i < to; i++) {
        if (out[i * 4 + 1] < -100) continue;
        const x = out[i * 4], y = -out[i * 4 + 2], a = out[i * 4 + 3];
        if (x > 620 && y > 20) onCurveSeen++;
        d.push(offTrack(lines, x, y, a));
      }
    }
    d.sort((p, q) => p - q);
    expect(d.length).toBeGreaterThan(1000);
    expect(onCurveSeen).toBeGreaterThan(20);
    // (a tram changes lanes in one step where the rails cross over between lanes, over a few metres: the odd sample in between)
    expect(d[Math.floor(d.length * 0.98)]).toBeLessThan(0.3);
    expect(d[d.length - 1]).toBeLessThan(3.6);
  });

  it('keeps the trams of Model City on their rails, with a line added that turns the corner (changing ends at the end of a line)', () => {
    const w = new World();
    buildModelCity(w);
    const o = MODEL_CITY;
    w.addRoute([{ x: o.x - 300, y: o.y }, { x: o.x, y: o.y + 300 }], 3, true);
    const sim = new TrafficSim();
    sim.setWorld(w.simData());
    sim.gameTime = 10 * 3600;
    const lines = w.routes.filter((r) => r.tram).flatMap((r) => tramTrack(w.net, r.shuttle ? outAndBack(r.stops) : r.stops));
    const out = new Float32Array(sim.fleetEnds[TRAM_FLEET] * 4 + 64);
    const from = sim.fleetEnds[TRAM_FLEET - 1], to = sim.fleetEnds[TRAM_FLEET];
    expect(to - from).toBe(11);
    const d: number[] = [];
    for (let k = 0; k < 6000; k++) {
      sim.step();
      if (k % 10) continue;
      sim.writePositions(out);
      for (let i = from; i < to; i++) if (out[i * 4 + 1] > -100) d.push(offTrack(lines, out[i * 4], -out[i * 4 + 2], out[i * 4 + 3]));
    }
    d.sort((p, q) => p - q);
    expect(d.length).toBeGreaterThan(3000);
    // (the odd moment a tram is changing ends, crossing to the rails on the other side of the road)
    expect(d[Math.floor(d.length * 0.98)]).toBeLessThan(0.3);
  }, 60000);
});
