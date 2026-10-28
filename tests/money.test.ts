import { centreOf } from '../src/world/buildings';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Accounts } from '../server/accounts';
import { straight } from '../src/net/geometry';
import { applyCommand, placeCost, type Command } from '../src/online/commands';
import { RATES, roadCost } from '../src/world/economy';
import { MONEY, Plots } from '../src/world/plots';
import { buildRegion } from '../src/world/region';
import { perRealHour, Treasury } from '../src/world/treasury';
import { World } from '../src/world/world';

function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}
const undo = (w: World, player: string, r: ReturnType<typeof run>) => { w.plots!.as(player); const e = r.ok && r.undo ? r.undo() : 'no undo'; if (!e) w.commit(); return e; };

/** Ann on a suburban plot beside the shared avenue, with a street and a row of houses. */
function annsTown() {
  const w = new World();
  buildRegion(w);
  w.unlocks = {}; // (every tool open: these tests are about land and money, not tiers)
  run(w, 'ann', { t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) });
  const c = straight({ x: -3750, y: 0 }, { x: -3750, y: 400 });
  const road = run(w, 'ann', { t: 'road', c, type: 'street', level: 0, bridge: 'auto' });
  return { w, c, road };
}

describe('money online', () => {
  it('charges for building, refuses what a player cannot afford, and gives the money back on undo', () => {
    const { w, c, road } = annsTown(), p = w.plots!;
    const street = roadCost(c, 'street', 0);
    expect(road.ok).toBe(true);
    expect(p.cashOf('ann')).toBeCloseTo(MONEY.start - street, 0);
    expect(p.cashOf('bob')).toBe(MONEY.start); // nobody else pays

    // A lane, lights: each has its price.
    const before = p.cashOf('ann');
    expect(run(w, 'ann', { t: 'lanes', p: { x: -3750, y: 200 }, d: 1 }).ok).toBe(true);
    expect(p.cashOf('ann')).toBeLessThan(before);

    // A power station costs its price; a pauper can't have one.
    const cash = p.cashOf('ann');
    const plant = run(w, 'ann', { t: 'place', kind: 'landfill', p: { x: -3680, y: 250 } });
    expect(plant.ok).toBe(true);
    expect(p.cashOf('ann')).toBe(cash - placeCost('landfill'));
    expect(undo(w, 'ann', plant)).toBeNull();
    expect(p.cashOf('ann')).toBe(cash);
    expect([...w.buildings.values()].some((b) => b.kind === 'landfill' && p.ownerAt({ x: b.ox, y: b.oy }) === 'ann')).toBe(false);
    p.as('ann').cash = 1000;
    expect(run(w, 'ann', { t: 'place', kind: 'landfill', p: { x: -3680, y: 250 } }).text).toMatch(/That costs/);
    expect(run(w, 'ann', { t: 'road', c: straight({ x: -3750, y: 200 }, { x: -3600, y: 200 }), type: 'street', level: 0, bridge: 'auto' }).text).toMatch(/That costs/);
    expect(p.cashOf('ann')).toBe(1000);
  });

  it('undoes a road unless something has been built along it', () => {
    const { w, road } = annsTown(), p = w.plots!;
    const segs = w.net.segs.size;
    const second = run(w, 'ann', { t: 'road', c: straight({ x: -3750, y: 200 }, { x: -3600, y: 200 }), type: 'street', level: 0, bridge: 'auto' });
    expect(w.net.segs.size).toBeGreaterThan(segs);
    const cash = p.cashOf('ann');
    expect(undo(w, 'ann', second)).toBeNull();
    expect(p.cashOf('ann')).toBeGreaterThan(cash);
    expect(w.net.nearestSeg({ x: -3650, y: 200 }, 5)).toBeNull();
    // The first street was cut in two by the second, so it is no longer the road that was built.
    expect(undo(w, 'ann', road)).toMatch(/changed since/);

    // Zoning is taken back to what it was; houses along a road pin it down.
    const third = run(w, 'ann', { t: 'road', c: straight({ x: -3900, y: 300 }, { x: -3760, y: 300 }), type: 'street', level: 0, bridge: 'auto' });
    const zoned = run(w, 'ann', { t: 'zone', p: { x: -3850, y: 300 }, zone: 'res-low' });
    expect(zoned.ok).toBe(true);
    expect(undo(w, 'ann', zoned)).toBeNull();
    expect(w.net.nearestSeg({ x: -3850, y: 300 }, 5)!.seg.zones).toBeUndefined();
    const houses = run(w, 'ann', { t: 'subdivide', p: { x: -3850, y: 300 } });
    expect(houses.ok).toBe(true);
    expect(undo(w, 'ann', third)).toMatch(/Buildings have gone up/);
    expect(undo(w, 'ann', houses)).toBeNull();
    expect(undo(w, 'ann', third)).toBeNull();
  });

  it('lets a player place shops where the zoning rules would, open a bus route and build a roundabout', () => {
    const { w } = annsTown(), p = w.plots!;
    // Any business may face a suburban street now (only the distance from downtown limits zones). A burger bar on the avenue frontage of her plot: yes, for a price.
    expect(p.zoneError({ x: -3700, y: 300 }, 'com-med', 'street')).toBeNull();
    const cash = p.cashOf('ann');
    const shop = run(w, 'ann', { t: 'place', kind: 'burger', p: { x: -3600, y: 30 } });
    expect(shop).toMatchObject({ ok: true });
    expect(p.cashOf('ann')).toBe(cash - placeCost('burger'));
    expect(run(w, 'bob', { t: 'place', kind: 'burger', p: { x: -3900, y: 30 } }).text).toMatch(/no land yet/);

    // A bus route from her street into town: hers to run, and nobody else's to cancel.
    const route = run(w, 'ann', { t: 'route', stops: [{ x: -3750, y: 300 }, { x: -3000, y: 0 }, { x: -2500, y: 0 }] });
    expect(route.text).toMatch(/opened/);
    expect(w.routes[0].owner).toBe('ann');
    expect(run(w, 'bob', { t: 'bus', route: w.routes[0].id, act: 'delete' }).text).toMatch(/another player/);
    expect(run(w, 'ann', { t: 'bus', route: w.routes[0].id, act: 'add' }).ok).toBe(true);
    expect(run(w, 'bob', { t: 'route', stops: [{ x: -3000, y: 0 }, { x: -2500, y: 0 }] }).ok).toBe(false);

    // A roundabout where her street meets the avenue; not one on a junction far from her land.
    expect(run(w, 'ann', { t: 'roundabout', p: { x: -500, y: 0 } }).ok).toBe(false);
    run(w, 'ann', { t: 'road', c: straight({ x: -3750, y: 0 }, { x: -3750, y: -120 }), type: 'street', level: 0, bridge: 'auto' }); // (off her land: refused)
    run(w, 'ann', { t: 'road', c: straight({ x: -3900, y: 200 }, { x: -3600, y: 200 }), type: 'street', level: 0, bridge: 'auto' });
    p.as('ann').cash = 500_000;
    const before = p.cashOf('ann');
    expect(run(w, 'ann', { t: 'roundabout', p: { x: -3750, y: 200 } }).text).toMatch(/Roundabout built/);
    expect(p.cashOf('ann')).toBe(before - 150_000);
    expect([...w.net.segs.values()].some((s) => s.type === 'ring')).toBe(true);
  });

  it('pays each player from their own land, and stops fifteen minutes after they leave', () => {
    const { w } = annsTown(), p = w.plots!;
    run(w, 'ann', { t: 'subdivide', p: { x: -3750, y: 200 } });
    const homes = [...w.buildings.values()].filter((b) => p.ownerAt(centreOf(b)) === 'ann').length;
    expect(homes).toBeGreaterThan(10);
    const t = new Treasury(w);
    const start = p.cashOf('ann');
    // One real minute online: fifteen game minutes of taxes, at the online pace.
    t.step(900, 60, new Set(['ann']));
    const f = t.flowOf('ann');
    expect(f.property).toBeCloseTo(homes * RATES.houseTax, 0);
    expect(f.upkeep).toBeGreaterThan(0);
    const minute = p.cashOf('ann') - start;
    expect(minute).toBeCloseTo(((f.property - f.upkeep) * 900 / 86400) * MONEY.pace, 0);
    expect(minute).toBeCloseTo(perRealHour(f.property - f.upkeep) / 60, 0);
    expect(p.cashOf('bob')).toBe(MONEY.start); // no land, no income

    // She leaves. Fourteen more minutes of income, one that is cut short, then nothing.
    const left = p.cashOf('ann');
    for (let k = 0; k < 30; k++) t.step(900, 60, new Set());
    expect(p.cashOf('ann') - left).toBeCloseTo(minute * 15, 0);
    t.step(900 * 600, 60 * 600, new Set()); // ten hours away
    expect(p.cashOf('ann') - left).toBeCloseTo(minute * 15, 0);
    // Back again: told what the town made, and the books run once more.
    expect(t.returned('ann')).toBeCloseTo(minute * 15, 0);
    t.step(900, 60, new Set(['ann']));
    expect(p.cashOf('ann') - left).toBeCloseTo(minute * 16, 0);

    // Sales tax goes to whoever holds the shop's land; money survives a save.
    const shop = run(w, 'ann', { t: 'place', kind: 'burger', p: { x: -3600, y: 30 } });
    expect(shop.ok).toBe(true);
    const burger = [...w.buildings.values()].find((b) => b.kind === 'burger' && p.ownerAt(centreOf(b)) === 'ann')!;
    t.step(900, 60, new Set(['ann']), [[burger.id, 0]]);
    const cash = p.cashOf('ann');
    t.step(1, 0.07, new Set(['ann']), [[burger.id, 10]]);
    expect(p.cashOf('ann') - cash).toBeGreaterThan(10 * RATES.sales.burger * MONEY.pace * 0.9);
    const again = new Plots();
    again.load(JSON.parse(JSON.stringify(p.save())));
    expect(again.cashOf('ann')).toBe(p.cashOf('ann'));
    expect(again.cashOf('nobody')).toBe(MONEY.start);
  });

  it('starts a newcomer with enough to lay out a first plot twice over', () => {
    // Six 500 m streets and an avenue across the plot.
    const plot = 6 * roadCost(straight({ x: 0, y: 0 }, { x: 500, y: 0 }), 'street', 0) + roadCost(straight({ x: 0, y: 0 }, { x: 500, y: 0 }), 'avenue', 0);
    expect(MONEY.start).toBeGreaterThan(plot * 2);
  });
});

describe('accounts', () => {
  it('signs up, signs in, checks sessions and takes over a browser player once', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'oml-')), 'accounts.json');
    const a = new Accounts(file);
    expect(a.signUp('x', 'longenough', 'ip')).toMatchObject({ ok: false });
    expect(a.signUp('Ann', 'short', 'ip')).toMatchObject({ ok: false });
    const ann = a.signUp('Ann', 'correct horse', 'ip', 'old-browser-id', (id) => id === 'old-browser-id');
    if (!ann.ok) throw new Error(ann.error);
    expect(ann.id).toBe('old-browser-id'); // her plots come with her
    expect(a.signUp('ann', 'another one', 'ip')).toMatchObject({ ok: false, error: 'That name is taken.' });
    const bob = a.signUp('Bob', 'battery staple', 'ip', 'old-browser-id', () => true);
    if (!bob.ok) throw new Error(bob.error);
    expect(bob.id).not.toBe('old-browser-id'); // already taken over
    expect(a.check(ann.token)).toMatchObject({ id: 'old-browser-id', name: 'Ann' });
    expect(a.check('nonsense')).toBeNull();
    expect(a.signIn('ANN', 'wrong password', 'ip')).toMatchObject({ ok: false });
    expect(fs.readFileSync(file, 'utf8')).not.toMatch(/correct horse/); // no passwords on disk
    expect(fs.readFileSync(file, 'utf8')).not.toContain(ann.token); // nor tokens

    // Another start of the server: accounts and sessions are still there.
    const b = new Accounts(file);
    expect(b.check(ann.token)?.name).toBe('Ann');
    const again = b.signIn('ann', 'correct horse', 'ip2');
    if (!again.ok) throw new Error(again.error);
    expect(again.id).toBe('old-browser-id');
    b.signOut(ann.token);
    expect(b.check(ann.token)).toBeNull();
    expect(b.check(again.token)).not.toBeNull();
    // Guessing is slowed down.
    let refused = 0;
    for (let k = 0; k < 15; k++) if (/Too many/.test((b.signIn('ann', 'guess' + k, 'ip3') as { error: string }).error)) refused++;
    expect(refused).toBeGreaterThan(0);
  });

  it('makes guests without a password, forgets unused ones, and bans', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'oml-')), 'accounts.json');
    const a = new Accounts(file);
    const g = a.guest('ip');
    if (!g.ok) throw new Error(g.error);
    expect(g.guest).toBe(true);
    expect(a.check(g.token)).toMatchObject({ id: g.id, guest: true });
    expect(a.signIn(g.name, '', 'ip')).toMatchObject({ ok: false }); // (no password to sign in with: the token is the key)
    expect(a.signUp('Nazi Mayor', 'long enough', 'ip')).toMatchObject({ ok: false, error: 'Pick another name.' });
    // Banned: the session still says who it is, and that they are banned.
    a.ban(g.id, 'Drew a symbol');
    expect(a.check(g.token)?.banned?.why).toBe('Drew a symbol');
    a.ban(g.id, null);
    expect(a.check(g.token)?.banned).toBeUndefined();
    // A guest who becomes an account keeps its id (what it built) and its session.
    const h = a.guest('ip4');
    if (!h.ok) throw new Error(h.error);
    expect(a.upgrade(h.token, 'Hana', 'short', 'ip4')).toMatchObject({ ok: false });
    expect(a.upgrade(h.token, 'Hana', 'long enough', 'ip4')).toMatchObject({ ok: true, id: h.id, name: 'Hana' });
    expect(a.check(h.token)).toMatchObject({ id: h.id, name: 'Hana', guest: false });
    expect(a.signIn('hana', 'long enough', 'ip4')).toMatchObject({ ok: true, id: h.id });
    // A month unused, and the guest is forgotten; an account is not.
    const ann = a.signUp('Ann', 'correct horse', 'ip2');
    expect(a.forgetGuests(Date.now() + 31 * 86400_000)).toBe(1);
    expect(a.check(g.token)).toBeNull();
    if (ann.ok) expect(a.check(ann.token)?.name).toBe('Ann');
    a.flush();
  });
});

describe('connector roads', () => {
  it('cross unclaimed land for influence, never another player\'s land', async () => {
    const { Plots, INFLUENCE } = await import('../src/world/plots');
    const { straight } = await import('../src/net/geometry');
    const plots = new Plots();
    plots.as('ann');
    const home = plots.at({ x: -2250, y: 2250 });
    plots.claim(home);
    const c = plots.corner(home);
    const inside = straight({ x: c.x + 50, y: c.y + 250 }, { x: c.x + 450, y: c.y + 250 });
    expect(plots.roadPlan(inside, false)).toEqual({ influence: 0 });
    const out = straight({ x: c.x + 450, y: c.y + 250 }, { x: c.x + 900, y: c.y + 250 }); // 400 m across the next plot
    const plan = plots.roadPlan(out, false);
    expect('influence' in plan && plan.influence).toBeGreaterThanOrEqual(Math.floor(3.5 * INFLUENCE.connector));
    const far = straight({ x: c.x + 1200, y: c.y + 250 }, { x: c.x + 1500, y: c.y + 250 });
    expect('error' in plots.roadPlan(far, false)).toBe(true); // touches nothing
    expect('influence' in plots.roadPlan(far, true)).toBe(true); // ...unless it starts from a road
    plots.as('bob');
    plots.claim(plots.at({ x: c.x + 750, y: c.y + 250 }));
    plots.as('ann');
    expect(plots.roadPlan(out, false)).toMatchObject({ error: expect.stringMatching(/another player holds/) });
  });
});
