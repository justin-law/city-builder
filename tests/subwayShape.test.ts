import { describe, expect, it } from 'vitest';
import { toWorld } from './helpers';
import { RoadNetwork } from '../src/net/network';
import { applyCommand, type Command } from '../src/online/commands';
import { lineInfo } from '../src/online/shared';
import { TrafficSim } from '../src/sim/traffic';
import type { SimRoute } from '../src/sim/types';
import { buildRegion } from '../src/world/region';
import { fromSave, parseSave, toSave } from '../src/world/save';
import { lineTrack, loopBackCost, loopLength, openLine, outAndBack, tramPath } from '../src/world/trams';
import { straight } from '../src/net/geometry';
import { World } from '../src/world/world';

/** Three stations in an L: the first and last close together, the middle one far off. */
const L = [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 300 }];

/** The sim's lines for these routes (no roads needed: a subway's stations stand anywhere). */
function lines(routes: SimRoute[]) {
  const d = toWorld(new RoadNetwork(), []);
  d.routes = routes;
  const sim = new TrafficSim();
  sim.walking = false;
  sim.setWorld(d);
  // (private: the timetable a rider plans by)
  const s = sim as unknown as { lines: { length: number; shuttle: boolean }[]; rideTime(l: unknown, a: number, b: number): number };
  return { sim, s };
}

describe('a subway line as a Loop or a Line', () => {
  it('runs a Loop back to its first station, and a Line only end to end', () => {
    expect(lineTrack(L)).toHaveLength(4);
    expect(lineTrack(L)[3]).toEqual(L[0]);
    expect(lineTrack(L, true)).toEqual(L);
    expect(loopLength(L, true)).toBeCloseTo(3300);
    expect(loopLength(L)).toBeCloseTo(3300 + Math.hypot(3000, 300));
    // (no tunnel back to the first station: a Line costs less to dig)
    expect(openLine(L, 'metro', undefined, true).track).toBeLessThan(openLine(L, 'metro').track);
    // (only a subway: a railway or a bus route is still a loop)
    expect(openLine(L, 'rail', undefined, true).track).toBe(openLine(L, 'rail').track);
  });

  it('times a ride on a Line along it, never by the leg from the last station to the first', () => {
    const { s } = lines([{ id: 1, buses: 2, metro: true, stops: L }, { id: 2, buses: 2, metro: true, shuttle: true, stops: L }]);
    const [loop, line] = s.lines;
    expect(loop.shuttle).toBe(false);
    expect(line.shuttle).toBe(true);
    expect(line.length).toBeCloseTo(3300 * 1.05);
    expect(loop.length).toBeCloseTo((3300 + Math.hypot(3000, 300)) * 1.05);
    // First to last: a Loop takes the short way back round; a Line must go past the middle station.
    expect(s.rideTime(line, 0, 2)).toBeGreaterThan(s.rideTime(loop, 0, 2));
    // Either way along a Line takes the same time, and the middle to an end the same as on the loop.
    expect(s.rideTime(line, 2, 0)).toBeCloseTo(s.rideTime(line, 0, 2));
    expect(s.rideTime(line, 0, 1)).toBeCloseTo(s.rideTime(loop, 0, 1));
    expect(s.rideTime(line, 1, 0)).toBeCloseTo(s.rideTime(line, 0, 1));
  });

  it('starts over with fresh lines when a line changes between Loop and Line', () => {
    const d = toWorld(new RoadNetwork(), []);
    const sim = new TrafficSim();
    d.routes = [{ id: 1, buses: 2, metro: true, stops: L }];
    sim.setWorld(d);
    d.routes = [{ id: 1, buses: 2, metro: true, shuttle: true, stops: L }];
    sim.setWorld(d);
    expect((sim as unknown as { lines: { shuttle: boolean }[] }).lines[0].shuttle).toBe(true);
  });

  it('adds a station to a Line between two, or beyond an end, never on a leg it does not have', () => {
    const w = new World();
    const r = w.addRoute(L.map((p) => ({ ...p })), 2, false, true, false, true);
    expect(r.shuttle).toBe(true);
    // (beside the way back from the last station to the first: a loop puts it on that leg, a Line on one it has)
    expect(w.editStop(r, { x: 1500, y: 600 }, true)).toBeNull();
    expect(r.stops[1]).toEqual({ x: 1500, y: 600 });
    const w2 = new World(), loop = w2.addRoute(L.map((p) => ({ ...p })), 2, false, true);
    expect(w2.editStop(loop, { x: 1500, y: 600 }, true)).toBeNull();
    expect(loop.stops[3]).toEqual({ x: 1500, y: 600 });
    // (out past the last station: a new end)
    expect(w.editStop(r, { x: 3000, y: 700 }, true)).toBeNull();
    expect(r.stops[r.stops.length - 1]).toEqual({ x: 3000, y: 700 });
  });

  it('saves and loads the choice, and an old save with no choice loads as a Loop', () => {
    const w = new World();
    w.commit();
    const line = w.addRoute(L.map((p) => ({ ...p })), 2, false, true, false, true);
    const loop = w.addRoute([{ x: 0, y: 900 }, { x: 900, y: 900 }], 2, false, true);
    const text = JSON.stringify(toSave(w, 'blank', 9 * 3600));
    const w2 = new World();
    fromSave(parseSave(text), w2);
    expect(w2.routes.find((r) => r.id === line.id)!.shuttle).toBe(true);
    expect(w2.routes.find((r) => r.id === loop.id)!.shuttle).toBeUndefined();
    expect(w2.simData()
.routes!.map((r) => !!r.shuttle)).toEqual([true, false]);
    // (a save from before there was a choice: its lines have no such field)
    const old = JSON.parse(text);
    for (const r of old.routes) delete r.shuttle;
    const w3 = new World();
    fromSave(parseSave(JSON.stringify(old)), w3);
    expect(w3.routes.every((r) => !r.shuttle)).toBe(true);
    expect(lineTrack(w3.routes[0].stops, w3.routes[0].shuttle)).toHaveLength(4); // (drawn closed, as before)
  });
});

/** A long avenue, and three stops along it: a bus or tram Line runs out to the far one and back. */
function avenue() {
  const net = new RoadNetwork();
  net.addRoad(straight({ x: 0, y: 0 }, { x: 1500, y: 0 }), 'avenue', 0);
  return { net, stops: [{ x: 100, y: 0 }, { x: 700, y: 0 }, { x: 1400, y: 0 }] };
}

describe('a bus route or tram line as a Loop or a Line', () => {
  it('runs a Line out to its last stop and back, calling at those between both ways', () => {
    const { stops } = avenue();
    expect(outAndBack(stops)).toEqual([stops[0], stops[1], stops[2], stops[1]]);
    expect(outAndBack(stops.slice(0, 2))).toEqual(stops.slice(0, 2));
  });

  it('lays tram track once along a Line, with no way back from the last stop to the first', () => {
    const { net, stops } = avenue();
    const one = tramPath(net, stops, true), loop = tramPath(net, stops);
    const len = (p: ReturnType<typeof tramPath>) => p.reduce((m, pc) => m + pc.pts.reduce((a, q, k) => (k ? a + Math.hypot(q.x - pc.pts[k - 1].x, q.y - pc.pts[k - 1].y) : a), 0), 0);
    expect(len(one)).toBeCloseTo(1300, -1);
    // (round the loop a tram goes on past the stops at either end to the dead end 100 m beyond, and turns there: world/trams.ts tramPath)
    expect(len(loop)).toBeCloseTo(2600 + 2 * 2 * 100, -1);
    const line = openLine(stops, 'tram', net, true), round = openLine(stops, 'tram', net);
    expect(line.track).toBeLessThan(round.track);
    expect(line.vehicles).toBe(round.vehicles); // (the trams go there and back: as far round as the loop, here)
    expect(loopBackCost(stops, 'tram', net)).toBeGreaterThan(0);
    expect(loopBackCost(stops, 'bus', net)).toBe(0);
  });

  it('drives the buses of a Line to the far end and back again', () => {
    const { net, stops } = avenue();
    const d = toWorld(net, []);
    d.routes = [{ id: 1, buses: 1, stops, shuttle: true }];
    const sim = new TrafficSim();
    sim.walking = false;
    sim.setWorld(d);
    const s = sim as unknown as { lines: { stops: unknown[] }[]; busStop: Int32Array };
    expect(s.lines[0].stops).toHaveLength(4); // (out to the third stop, and back by the second)
    const seen = new Set<number>();
    for (let k = 0; k < 20000 && seen.size < 4; k++) { sim.step(); seen.add(s.busStop[0]); }
    expect([...seen].sort()).toEqual([0, 1, 2, 3]);
  });

  it('saves a bus Line, and an old bus route with no choice loads as a Loop', () => {
    const w = new World();
    w.commit();
    w.addRoute(avenue().stops, 2, false, false, false, true);
    w.addRoute(avenue().stops, 2, true);
    const text = JSON.stringify(toSave(w, 'blank', 9 * 3600));
    const w2 = new World();
    fromSave(parseSave(text), w2);
    expect(w2.routes.map((r) => !!r.shuttle)).toEqual([true, false]);
    expect(w2.simData().routes!.map((r) => !!r.shuttle)).toEqual([true, false]);
  });
});

/** What the server does with a command from a player. */
function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  w.plots!.actorGuest = false;
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}

describe('Loop or Line in the shared world', () => {
  function sharedWorld(): World {
    const w = new World();
    buildRegion(w);
    w.plots!.sharedWorld = true;
    w.plots!.isGuest = (id) => id.startsWith('guest-');
    return w;
  }
  const stations = [{ x: -3600, y: -2600 }, { x: -3200, y: -2600 }, { x: -3200, y: -2200 }];

  it('opens a subway as a Line, and switches it to a Loop and back, with undo', () => {
    const w = sharedWorld();
    const opened = run(w, 'ann', { t: 'route', stops: stations, metro: true, shuttle: true });
    expect(opened.ok, opened.text).toBe(true);
    const r = w.routes.find((x) => x.owner === 'ann')!;
    expect(r.shuttle).toBe(true);
    expect(lineInfo(w, r, 'ann').shuttle).toBe(true);
    const looped = run(w, 'ann', { t: 'bus', route: r.id, act: 'loop' });
    expect(looped.ok, looped.text).toBe(true);
    expect(r.shuttle).toBeUndefined();
    expect(lineInfo(w, r, 'ann').shuttle).toBeUndefined();
    expect(run(w, 'ann', { t: 'bus', route: r.id, act: 'loop' }).ok).toBe(false); // (a Loop already)
    looped.ok && looped.undo?.();
    expect(r.shuttle).toBe(true);
    // (someone else's line: theirs to change)
    expect(run(w, 'bob', { t: 'bus', route: r.id, act: 'loop' }).ok).toBe(false);
    // (the choice goes out to every player with the line: the routes are sent as they are)
    expect(JSON.parse(JSON.stringify(w.routes)).find((x: { id: number }) => x.id === r.id).shuttle).toBe(true);
  });

  it('opens a bus route as a Line, and switches it, with undo', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', { t: 'road', c: straight({ x: -3750, y: -200 }, { x: -3750, y: 180 }), type: 'street', level: 0, bridge: 'auto' }).ok).toBe(true);
    const opened = run(w, 'ann', { t: 'route', stops: [{ x: -3750, y: -150 }, { x: -3750, y: 0 }, { x: -3750, y: 150 }], shuttle: true });
    expect(opened.ok, opened.text).toBe(true);
    const r = w.routes.find((x) => x.owner === 'ann')!;
    expect(r.shuttle).toBe(true);
    expect(lineInfo(w, r, 'ann').shuttle).toBe(true);
    const looped = run(w, 'ann', { t: 'bus', route: r.id, act: 'loop' });
    expect(looped.ok, looped.text).toBe(true);
    expect(r.shuttle).toBeUndefined();
    looped.ok && looped.undo?.();
    expect(r.shuttle).toBe(true);
  });

  it('keeps a railway as a loop whatever is asked', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', { t: 'route', stops: stations, metro: true, rail: true, shuttle: true }).ok).toBe(true);
    const rail = w.routes.find((x) => x.owner === 'ann')!;
    expect(rail.shuttle).toBeUndefined();
    expect(run(w, 'ann', { t: 'bus', route: rail.id, act: 'shuttle' }).ok).toBe(false);
  });
});
