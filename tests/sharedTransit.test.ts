import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { energyCost, lineAt, lineInfo, lineLock, lineVehicles, SHARED_MAX_VEHICLES } from '../src/online/shared';
import { SIM_DT } from '../src/config';
import { TrafficSim } from '../src/sim/traffic';
import { buildRegion } from '../src/world/region';
import { openLine } from '../src/world/trams';
import { World } from '../src/world/world';

/** What the server does with a command from a player (a guest's id starts "guest-"). */
function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  w.plots!.actorGuest = w.plots!.isGuest(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}

function sharedWorld(): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  w.plots!.isGuest = (id) => id.startsWith('guest-');
  return w;
}

/** A street out in the country, and a bus route along it with two stops, opened by `who`. */
function busLine(w: World, who: string) {
  expect(run(w, who, { t: 'road', c: straight({ x: -3750, y: -200 }, { x: -3750, y: 180 }), type: 'street', level: 0, bridge: 'auto' }).ok).toBe(true);
  const r = run(w, who, { t: 'route', stops: [{ x: -3750, y: -150 }, { x: -3750, y: 150 }] });
  expect(r.ok, r.text).toBe(true);
  return w.routes.find((x) => x.owner === who)!;
}

describe('transit lines in the shared world', () => {
  it('opens a line with the vehicles its draft said', () => {
    const w = sharedWorld();
    const line = busLine(w, 'ann');
    // (the draft's count: two stops, two buses, as single player opens it)
    expect(lineVehicles(line.stops, 'bus', w.net)).toBe(2);
    expect(line.buses).toBe(2);
    expect(line.buses).toBe(openLine(line.stops, 'bus', w.net).vehicles);
    // A long line starts with no more than a line may run.
    const far = [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 9000 }];
    expect(lineVehicles(far, 'bus')).toBe(SHARED_MAX_VEHICLES);
  });

  it('adds and takes off vehicles, between one and the most a line runs, and undoes taking one off', () => {
    const w = sharedWorld();
    const line = busLine(w, 'ann');
    while (line.buses < SHARED_MAX_VEHICLES) expect(run(w, 'ann', { t: 'bus', route: line.id, act: 'add' }).ok).toBe(true);
    expect(run(w, 'ann', { t: 'bus', route: line.id, act: 'add' }).text).toMatch(/the most a line runs/);
    while (line.buses > 1) expect(run(w, 'ann', { t: 'bus', route: line.id, act: 'remove' }).ok).toBe(true);
    const last = run(w, 'ann', { t: 'bus', route: line.id, act: 'remove' });
    expect(last.ok).toBe(false);
    expect(last.text).toMatch(/needs at least one bus/);
    expect(run(w, 'ann', { t: 'bus', route: line.id, act: 'add' }).text).toMatch(/2 buses now/);
    const off = run(w, 'ann', { t: 'bus', route: line.id, act: 'remove' });
    expect(off.ok && off.undo?.()).toBe(null);
    expect(line.buses).toBe(2);
    // (the energy: a vehicle or a stop added takes one, taking away is free)
    expect(energyCost({ t: 'bus', route: line.id, act: 'add' })).toBe(1);
    expect(energyCost({ t: 'bus', route: line.id, act: 'delete' })).toBe(0);
    expect(energyCost({ t: 'stop', route: line.id, p: { x: 0, y: 0 }, add: true })).toBe(1);
  });

  it('adds and removes stops, keeping two', () => {
    const w = sharedWorld();
    const line = busLine(w, 'ann');
    expect(run(w, 'ann', { t: 'stop', route: line.id, p: { x: -3750, y: 0 }, add: false }).ok).toBe(false); // (no stop there)
    const add = run(w, 'ann', { t: 'stop', route: line.id, p: { x: -3752, y: 0 }, add: true });
    expect(add.ok, add.text).toBe(true);
    expect(line.stops).toHaveLength(3);
    expect(run(w, 'ann', { t: 'stop', route: line.id, p: { x: -3750, y: 0 }, add: false }).ok).toBe(true);
    expect(run(w, 'ann', { t: 'stop', route: line.id, p: { x: -3750, y: 150 }, add: false }).text).toMatch(/needs two stops/);
  });

  it('discontinues a line, and Undo brings it back', () => {
    const w = sharedWorld();
    const line = busLine(w, 'ann');
    const r = run(w, 'ann', { t: 'bus', route: line.id, act: 'delete' });
    expect(r.ok).toBe(true);
    expect(w.routes).not.toContain(line);
    expect(r.ok && r.undo?.()).toBe(null);
    expect(w.routes).toContain(line);
  });

  it('lets a signed-in player change a guest\'s line, but keeps an account\'s to its owner', () => {
    const w = sharedWorld();
    const guests = busLine(w, 'guest-ann');
    // Another guest may not; a signed-in player may.
    expect(run(w, 'guest-cat', { t: 'bus', route: guests.id, act: 'add' }).text).toMatch(/Sign in to change a guest's line/);
    expect(run(w, 'guest-cat', { t: 'stop', route: guests.id, p: { x: -3752, y: 0 }, add: true }).ok).toBe(false);
    expect(run(w, 'bob', { t: 'bus', route: guests.id, act: 'add' }).ok).toBe(true);
    expect(run(w, 'bob', { t: 'stop', route: guests.id, p: { x: -3752, y: 0 }, add: true }).ok).toBe(true);
    w.plots!.actorGuest = true;
    expect(lineInfo(w, guests, 'guest-cat')).toMatchObject({ edit: false, why: expect.stringMatching(/Sign in/) });
    w.plots!.actorGuest = false;
    expect(lineInfo(w, guests, 'bob')).toMatchObject({ id: guests.id, mode: 'bus', stops: 3, vehicles: 3, edit: true });
    expect(run(w, 'bob', { t: 'bus', route: guests.id, act: 'delete' }).ok).toBe(true);

    // An account's line: nobody else, signed in or not.
    const w2 = sharedWorld();
    const ann = busLine(w2, 'ann');
    for (const who of ['bob', 'guest-cat']) {
      expect(run(w2, who, { t: 'bus', route: ann.id, act: 'remove' }).text).toMatch(/Only the player who opened this line/);
      expect(run(w2, who, { t: 'stop', route: ann.id, p: { x: -3752, y: 0 }, add: true }).ok).toBe(false);
      expect(run(w2, who, { t: 'bus', route: ann.id, act: 'delete' }).ok).toBe(false);
    }
    expect(w2.routes).toContain(ann);
    expect(lineLock(w2, ann, 'ann')).toBe(null);
    // The map's own lines: nobody.
    expect(lineLock(w2, { ...ann, owner: undefined }, 'ann')).toMatch(/from the start/);
  });

  it('finds the line a tap is about: a stop, or a railway\'s track', () => {
    const w = sharedWorld();
    const bus = busLine(w, 'ann');
    expect(lineAt(w, { x: -3740, y: 150 })).toBe(bus);
    expect(lineAt(w, { x: -3750, y: 0 })).toBeUndefined(); // (between the stops: the street, not the line)
    const rail = run(w, 'ann', { t: 'route', stops: [{ x: -3600, y: -170 }, { x: -3600, y: 170 }], rail: true });
    expect(rail.ok, rail.text).toBe(true);
    const line = w.routes.find((r) => r.rail)!;
    expect(lineAt(w, { x: (line.stops[0].x + line.stops[1].x) / 2 + 5, y: (line.stops[0].y + line.stops[1].y) / 2 })).toBe(line);
  });

  it('finds the line of a bus tapped on the map', () => {
    const w = sharedWorld();
    const line = busLine(w, 'ann');
    const sim = new TrafficSim();
    sim.setWorld(w.simData());
    for (let k = 0; k < 600; k++) sim.step(SIM_DT);
    const P = new Float32Array(sim.n * 4);
    sim.writePositions(P);
    // (positions are x, height, z, heading: z is -y)
    const i = sim.nPeople, at = { x: P[i * 4], y: -P[i * 4 + 2] };
    expect(sim.pickLine(at.x + 3, at.y)).toBe(line.id);
    expect(sim.pickLine(at.x + 300, at.y)).toBe(null);
  });
});
