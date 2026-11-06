import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Accounts, GUEST_DAYS } from '../server/accounts';
import { straight, tangent } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { buildingOwner, clientRules, mayClear, mayZone } from '../src/online/shared';
import { centreOf } from '../src/world/buildings';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';
import { zoneable, zoneOf } from '../src/world/zoning';

/**
 * The shared world: a signed-in player may clear what a guest made, a guest only their own, and accounts leave each
 * other's work alone. The server decides (w.plots); the browser's previews ask the same question (clientRules).
 */
function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  w.plots!.actorGuest = w.plots!.isGuest(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}
const road = (x0: number, y0: number, x1: number, y1: number): Command => ({ t: 'road', c: straight({ x: x0, y: y0 }, { x: x1, y: y1 }), type: 'street', level: 0, bridge: 'auto' });

function sharedWorld(): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  w.plots!.isGuest = (id) => id.startsWith('guest-');
  return w;
}

/** `who` lays a street at x with a park beside it and zones its far side: where to tap each. */
function builds(w: World, who: string, x: number) {
  expect(run(w, who, road(x, 0, x, 300)).ok).toBe(true);
  expect(run(w, who, { t: 'place', kind: 'park', p: { x: x + 25, y: 150 } }).ok).toBe(true);
  const park = [...w.buildings.values()].find((b) => b.owner === who && Math.abs(b.ox - x) < 120)!;
  expect(run(w, who, { t: 'zone', p: { x: x - 15, y: 150 }, zone: 'res-low' }).ok).toBe(true);
  return { park, parkAt: centreOf(park), roadAt: { x, y: 150 }, zoneAt: { x: x - 15, y: 150 } };
}
/** How many sides of road are zoned along the street at x (zoning splits a street into stretches). */
const zoned = (w: World, x: number) => [...w.net.segs.values()].filter((s) => Math.abs(w.net.pointAt(s, 0.5).x - x) < 1)
  .reduce((n, s) => n + (zoneOf(s, 1) ? 1 : 0) + (zoneOf(s, -1) ? 1 : 0), 0);

describe('clearing a guest\'s work', () => {
  it('lets a signed-in player clear a guest\'s building, zoning and road', () => {
    const w = sharedWorld(), g = builds(w, 'guest-gus', -3750);
    expect(run(w, 'bob', { t: 'bulldoze', p: g.parkAt }).ok).toBe(true);
    expect(w.buildings.has(g.park.id)).toBe(false);
    expect(zoned(w, -3750)).toBeGreaterThan(0);
    expect(run(w, 'bob', { t: 'zone', p: g.zoneAt, zone: null }).ok).toBe(true);
    expect(zoned(w, -3750)).toBe(0);
    expect(run(w, 'bob', { t: 'bulldoze', p: g.roadAt }).ok).toBe(true);
    expect(w.net.nearestSeg(g.roadAt, 4)).toBeFalsy();
  });

  it('lets a signed-in player bulldoze what grew on a map road a guest zoned', () => {
    const w = sharedWorld();
    const empty = (id: number) => ![...w.buildings.values()].some((b) => b.access?.seg === id);
    const s = [...w.net.segs.values()].find((sg) => !sg.owner && zoneable(sg) && !zoneOf(sg, 1) && empty(sg.id) && Math.hypot(w.net.nodes.get(sg.a)!.x - w.net.nodes.get(sg.b)!.x, w.net.nodes.get(sg.a)!.y - w.net.nodes.get(sg.b)!.y) > 80)!;
    const m = w.net.pointAt(s, 0.5), along = tangent(w.net.cubic(s), 0.5), off = w.net.halfWidth(s) + 8;
    expect(run(w, 'guest-gus', { t: 'zone', p: { x: m.x - along.y * off, y: m.y + along.x * off }, zone: 'res-low' }).ok).toBe(true);
    const grown = () => [...w.buildings.values()].find((b) => b.access && w.net.segs.get(b.access.seg)?.zoneBy);
    for (let k = 0; k < 400 && !grown(); k++) w.growth.placeHome();
    const home = grown()!;
    expect(buildingOwner(w, home)).toBe('guest-gus');
    expect(run(w, 'guest-gil', { t: 'bulldoze', p: centreOf(home) }).ok).toBe(false);
    expect(run(w, 'bob', { t: 'bulldoze', p: centreOf(home) }).ok).toBe(true);
    expect(w.buildings.has(home.id)).toBe(false);
  });

  it('keeps a signed-in player\'s work from guests', () => {
    const w = sharedWorld(), a = builds(w, 'ann', -3500);
    for (const guest of ['guest-gus', 'guest-gil']) {
      expect(run(w, guest, { t: 'bulldoze', p: a.parkAt }).ok).toBe(false);
      expect(run(w, guest, { t: 'bulldoze', p: a.roadAt }).ok).toBe(false);
      expect(run(w, guest, { t: 'zone', p: a.zoneAt, zone: null }).ok).toBe(false);
    }
    expect(w.buildings.has(a.park.id)).toBe(true);
    expect(zoned(w, -3500)).toBeGreaterThan(0);
    expect(w.net.nearestSeg(a.roadAt, 4)).toBeTruthy();
  });

  it('lets a guest clear their own work, and no other guest\'s', () => {
    const w = sharedWorld(), g = builds(w, 'guest-gus', -3750);
    expect(run(w, 'guest-gil', { t: 'bulldoze', p: g.parkAt }).ok).toBe(false);
    expect(run(w, 'guest-gus', { t: 'bulldoze', p: g.parkAt }).ok).toBe(true);
    expect(run(w, 'guest-gus', { t: 'zone', p: g.zoneAt, zone: null }).ok).toBe(true);
    expect(run(w, 'guest-gil', { t: 'bulldoze', p: g.roadAt }).ok).toBe(false);
    expect(run(w, 'guest-gus', { t: 'bulldoze', p: g.roadAt }).ok).toBe(true);
  });

  it('leaves one signed-in player\'s work to them, and the map\'s own roads to anyone signed in, as a guest\'s', () => {
    const w = sharedWorld(), a = builds(w, 'ann', -3500);
    expect(run(w, 'bob', { t: 'bulldoze', p: a.parkAt }).ok).toBe(false);
    expect(run(w, 'bob', { t: 'bulldoze', p: a.roadAt }).ok).toBe(false);
    expect(run(w, 'bob', { t: 'zone', p: a.zoneAt, zone: null }).ok).toBe(false);
    expect(run(w, 'ann', { t: 'bulldoze', p: a.parkAt }).ok).toBe(true);
    const guest = run(w, 'guest-gus', { t: 'bulldoze', p: { x: -3300, y: 0 } });
    expect(guest.ok).toBe(false);
    expect(guest.text).toMatch(/came with the map: sign in/);
    expect(run(w, 'bob', { t: 'bulldoze', p: { x: -3300, y: 0 } }).ok).toBe(true);
  });
});

describe('the browser\'s answer (no Plots there)', () => {
  afterEach(() => { clientRules.actorGuest = false; clientRules.guests.clear(); });

  it('matches the server\'s, from what the server told it', () => {
    const w = new World();
    expect(w.plots).toBeNull();
    clientRules.guests = new Set(['guest-gus']);
    expect(mayClear(w, 'guest-gus', 'bob')).toBe(true);
    expect(mayClear(w, 'ann', 'bob')).toBe(false);
    expect(mayClear(w, undefined, 'bob')).toBe(false);
    clientRules.actorGuest = true;
    expect(mayClear(w, 'guest-gus', 'guest-gil')).toBe(false);
    expect(mayClear(w, 'guest-gil', 'guest-gil')).toBe(true);
    expect(mayClear(w, 'ann', 'guest-gil')).toBe(false);
  });

  it('lets a box of zoning take in a guest\'s street', () => {
    const server = sharedWorld();
    run(server, 'guest-gus', road(-3750, 0, -3750, 300));
    const s = server.net.nearestSeg({ x: -3750, y: 150 }, 4)!.seg, plots = server.plots;
    server.plots = null;
    expect(mayZone(server, s, 1, 'bob', 'res-low')).toBe(false); // (until the server has said who is a guest)
    clientRules.guests = new Set(['guest-gus']);
    expect(mayZone(server, s, 1, 'bob', 'res-low')).toBe(true);
    server.plots = plots;
  });

  it('nobody is a guest in single player', () => {
    expect(mayClear(new World(), 'someone', 'me')).toBe(false);
  });
});

describe('a forgotten guest', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
  const accountsFile = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'guests-')); dirs.push(d); return path.join(d, 'accounts.json'); };

  it('is still a guest, also after a restart, so what they built can be cleared', () => {
    const file = accountsFile(), a = new Accounts(file), g = a.guest('1.1.1.1');
    if (!g.ok) throw new Error(g.error);
    expect(a.forgetGuests(Date.now() + (GUEST_DAYS + 1) * 86400_000)).toBe(1);
    expect(a.has(g.id)).toBe(false);
    expect(a.isGuest(g.id)).toBe(true);
    a.flush();
    expect(new Accounts(file).isGuest(g.id)).toBe(true);
  });

  it('is not a guest once made an account; an id with no account behind it is', () => {
    const a = new Accounts(accountsFile()), g = a.guest('1.1.1.1');
    if (!g.ok) throw new Error(g.error);
    expect(a.isGuest(g.id)).toBe(true);
    expect(a.upgrade(g.token, 'Gus Real', 'long enough pw', '1.1.1.1').ok).toBe(true);
    expect(a.isGuest(g.id)).toBe(false);
    // (nobody can sign in to it: the "Guest 9433"s whose accounts went before forgotten ones were kept. Adopting it, by signing up, makes it an account again)
    expect(a.isGuest('browser-player-from-before-accounts')).toBe(true);
    a.flush();
  });
});
