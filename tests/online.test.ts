import { centreOf, isShop } from '../src/world/buildings';
import { BUS_FLEET, N_FLEETS } from '../src/sim/fleets';
import { zoneOf } from '../src/world/zoning';
import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { Fleet } from '../src/online/client';
import { packVehicles, unpackVehicles } from '../src/online/protocol';
import { applyCommand, type Command } from '../src/online/commands';
import { INFLUENCE, Plots } from '../src/world/plots';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/** What the server does with a command from a player. */
function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}

describe('online play', () => {
  it('lets two players claim land, and keeps each off the other\'s', () => {
    const w = new World();
    buildRegion(w);
    w.unlocks = {}; // (every tool open: these tests are about land and money, not tiers)
    const p = w.plots!;
    const mine = p.at({ x: -3750, y: 250 }), theirs = p.at({ x: -3250, y: 250 });
    expect(run(w, 'ann', { t: 'claim', plot: mine }).ok).toBe(true);
    expect(run(w, 'bob', { t: 'claim', plot: mine })).toEqual({ ok: false, text: 'Another player holds this plot.' });
    expect(run(w, 'bob', { t: 'claim', plot: theirs }).ok).toBe(true); // bob's first is free too
    expect(p.owner.get(mine)).toBe('ann');
    expect(p.owner.get(theirs)).toBe('bob');

    // Ann builds a street on her plot from the shared avenue; Bob can't build on it, nor bulldoze it.
    const street: Command = { t: 'road', c: straight({ x: -3750, y: 0 }, { x: -3750, y: 400 }), type: 'street', level: 0, bridge: 'auto' };
    expect(run(w, 'bob', street).text).toMatch(/another player holds/);
    const segs = w.net.segs.size;
    expect(run(w, 'ann', street).ok).toBe(true);
    expect(w.net.segs.size).toBeGreaterThan(segs);
    expect(run(w, 'bob', { t: 'bulldoze', p: { x: -3750, y: 200 } }).text).toMatch(/not your land/);
    expect(run(w, 'bob', { t: 'zone', p: { x: -3735, y: 200 }, zone: 'res-low' }).text).toMatch(/not your land/);
    expect(run(w, 'ann', { t: 'zone', p: { x: -3750, y: 200 }, zone: 'res-low' }).ok).toBe(true);
    w.zoningRules = 'classic';
    expect(run(w, 'ann', { t: 'zone', p: { x: -3750, y: 200 }, zone: 'res-high' }).text).toMatch(/single-family/); // (the old rules, kept as 'classic')
    w.zoningRules = 'open';
    expect(run(w, 'ann', { t: 'zone', p: { x: -3750, y: 200 }, zone: 'res-high' }).text).toMatch(/apartments/); // ('open' rules: any zone, any plot)
    expect(run(w, 'ann', { t: 'subdivide', p: { x: -3750, y: 200 } }).text).toMatch(/houses built/);
    // Nobody may remove the shared avenue, but anyone may widen it.
    expect(run(w, 'ann', { t: 'bulldoze', p: { x: -3300, y: 0 } }).text).toMatch(/shared/);
    expect(run(w, 'bob', { t: 'lanes', p: { x: -3300, y: 0 }, d: 1 }).ok).toBe(true);
    // A big store may face her street (no road is too small for any zone); whether it fits is another matter.
    expect(run(w, 'ann', { t: 'place', kind: 'megamart', p: { x: -3750, y: 300 } }).text).not.toMatch(/avenue|stroad|small shops/);
  });

  it('fills zoned land steadily, and says what a zone will get on that road', () => {
    const w = new World();
    buildRegion(w);
    w.unlocks = {}; // (every tool open: these tests are about land and money, not tiers)
    const downtown = new Set(w.buildings.keys()); // (it has terraces and a shop row of its own)
    run(w, 'ann', { t: 'claim', plot: w.plots!.at({ x: -1750, y: 250 }) });
    run(w, 'ann', { t: 'road', c: straight({ x: -1700, y: 0 }, { x: -1700, y: 450 }), type: 'street', level: 0, bridge: 'auto' });
    run(w, 'ann', { t: 'road', c: straight({ x: -1700, y: 250 }, { x: -1540, y: 250 }), type: 'street', level: 0, bridge: 'auto' });
    expect(run(w, 'ann', { t: 'zone', p: { x: -1700, y: 120 }, zone: 'res-low' }).text).toMatch(/Homes go up/);
    expect(run(w, 'ann', { t: 'zone', p: { x: -1700, y: 350 }, zone: 'res-med' }).ok).toBe(true);
    expect(run(w, 'ann', { t: 'zone', p: { x: -1620, y: 250 }, zone: 'com-med' }).text).toMatch(/Shops and small offices open/);
    expect(run(w, 'ann', { t: 'zone', p: { x: -1620, y: 250 }, zone: 'industrial' }).text).toMatch(/Warehouses and factories come/);
    run(w, 'ann', { t: 'zone', p: { x: -1620, y: 250 }, zone: 'com-med' });
    expect(run(w, 'ann', { t: 'zone', p: { x: -1300, y: 20 }, zone: 'com-med' }).ok).toBe(false); // not her land

    // The server's rhythm: a pulse every ten game minutes. Two game hours (eight real minutes) of them.
    let drivers = 0;
    for (const b of w.buildings.values()) drivers += b.households * 1.3;
    const inp = { drivers, employed: drivers * 0.8, speed: 20 / 3.6, approval: 60, segVolume: new Map<number, number>() };
    const homes = () => [...w.buildings.values()].filter((b) => b.kind === 'house' || b.kind === 'rowhouse').length;
    w.growth.hour(8, inp);
    w.growth.pulse(inp, 1 / 6);
    expect(homes()).toBeGreaterThan(0); // something within the first pulse
    for (let k = 0; k < 11; k++) w.growth.pulse(inp, 1 / 6);
    expect(homes()).toBeGreaterThan(8);
    expect([...w.buildings.values()].some((b) => !downtown.has(b.id) && isShop(b.kind))).toBe(true); // (a shop row, or since any zone works on a street, a strip mall or a gas station)
    // All of it on Ann's plot.
    for (const b of w.buildings.values()) if (!downtown.has(b.id) && (b.kind === 'house' || b.kind === 'rowhouse' || isShop(b.kind))) expect(w.plots!.as('ann').owns(centreOf(b))).toBe(true);
  });

  it("leaves the streets to the plot's owner, finds the free frontage in a full town, and can say why a road is idle", () => {
    const w = new World();
    buildRegion(w);
    w.unlocks = {}; // (every tool open: these tests are about land and money, not tiers)
    run(w, 'ann', { t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) });
    // Low-density zoning along the shared avenue: exactly where developers used to lay their own streets.
    expect(run(w, 'ann', { t: 'zone', p: { x: -3750, y: 20 }, zone: 'res-low' }).ok).toBe(true);
    let drivers = 0;
    for (const b of w.buildings.values()) drivers += b.households * 1.3;
    const inp = { drivers, employed: drivers * 0.8, speed: 20 / 3.6, approval: 60, segVolume: new Map<number, number>() };
    const segs = w.net.segs.size;
    const go = (pulses: number) => { for (let k = 0; k < pulses; k++) { if (k % 6 === 0) w.growth.hour(8 + ((k / 6) % 10), inp); w.growth.pulse(inp, 1 / 6); } };
    go(90);
    expect(w.net.segs.size).toBe(segs); // no streets but hers
    const avenue = [...w.net.segs.values()].find((x) => x.type === 'avenue' && (zoneOf(x, 1) === 'res-low' || zoneOf(x, -1) === 'res-low') && Math.abs(w.net.pointAt(x, 0.5).x + 3750) < 250)!; // (the stretch she zoned)
    const north = w.growth.frontageReport(avenue).find((f) => f.zone === 'res-low')!;
    expect(north.note).toMatch(/Full/); // an hour on, the avenue frontage is built out
    expect(w.growth.frontageReport(avenue).find((f) => !f.zone)!.note).toMatch(/Not zoned/);

    // A new street, zoned for homes and (on a street) industry: homes arrive promptly although the rest of town is full.
    run(w, 'ann', { t: 'road', c: straight({ x: -3750, y: 0 }, { x: -3750, y: 420 }), type: 'street', level: 0, bridge: 'auto' });
    run(w, 'ann', { t: 'zone', p: { x: -3742, y: 250 }, zone: 'res-low' });
    const street = w.net.nearestSeg({ x: -3750, y: 250 }, 5)!.seg;
    const homes = () => [...w.buildings.values()].filter((b) => b.access?.seg === street.id).length;
    go(6); // four real minutes
    expect(homes()).toBeGreaterThanOrEqual(4); // (4 to 7, depending on the draw: measured over a dozen)
    expect(w.growth.frontageReport(street).some((f) => /Homes are going up|Full/.test(f.note))).toBe(true);
  });

  it('lets a mayor give a plot up: some influence back, what stands on it stays, and anyone may claim it', () => {
    const w = new World();
    buildRegion(w);
    w.unlocks = {}; // (every tool open: these tests are about land and money, not tiers)
    const plots = w.plots!, first = plots.at({ x: -3750, y: 250 }), second = plots.at({ x: -3750, y: 750 });
    run(w, 'ann', { t: 'claim', plot: first });
    run(w, 'ann', { t: 'claim', plot: second });
    expect(plots.as('ann').influence).toBe(INFLUENCE.start - INFLUENCE.plot);
    run(w, 'ann', { t: 'road', c: straight({ x: -3750, y: 500 }, { x: -3750, y: 900 }), type: 'street', level: 0, bridge: 'auto' });
    expect(run(w, 'ann', { t: 'zone', p: { x: -3742, y: 800 }, zone: 'res-low' }).ok).toBe(true);
    const roads = w.net.segs.size;
    expect(run(w, 'bob', { t: 'unclaim', plot: second }).ok).toBe(false); // not his to give
    const gone = run(w, 'ann', { t: 'unclaim', plot: second });
    expect(gone.ok).toBe(true);
    expect(gone.text).toMatch(/12 influence back/); // half of the 25 it cost
    expect(plots.owner.has(second)).toBe(false);
    expect(plots.as('ann').influence).toBe(INFLUENCE.start - INFLUENCE.plot + 12);
    expect(w.net.segs.size).toBe(roads); // the street is still there
    expect([...w.net.segs.values()].some((s) => s.zones && w.net.pointAt(s, 0.5).y > 760)).toBe(false); // but nobody's land is not zoned
    expect(run(w, 'ann', { t: 'zone', p: { x: -3742, y: 800 }, zone: 'res-low' }).ok).toBe(false); // and she can no longer build there
    // Undo puts it back, unless somebody has taken it.
    expect(gone.ok && gone.undo?.()).toBeNull();
    expect(plots.owner.get(second)).toBe('ann');
    expect(plots.as('ann').influence).toBe(INFLUENCE.start - INFLUENCE.plot);
    const again = run(w, 'ann', { t: 'unclaim', plot: second });
    run(w, 'bob', { t: 'claim', plot: plots.at({ x: -3250, y: 250 }) });
    plots.grant('bob', 100);
    expect(run(w, 'bob', { t: 'claim', plot: plots.at({ x: -3250, y: 750 }) }).ok).toBe(true); // (so that his land touches hers)
    expect(run(w, 'bob', { t: 'claim', plot: second }).ok).toBe(true);
    expect(again.ok && again.undo?.()).toMatch(/claimed/);
    // Her only plot: nothing back, and she may start again somewhere else for free.
    expect(run(w, 'ann', { t: 'unclaim', plot: first }).text).not.toMatch(/back/);
    expect(plots.as('ann').claimCost(plots.at({ x: -3750, y: -250 }))).toBe(0);
  });

  it('keeps influence per player, pays only those playing, and survives a save', () => {
    const p = new Plots();
    p.as('ann').claim(p.at({ x: -3750, y: 250 }));
    p.as('ann').claim(p.at({ x: -3750, y: 750 }));
    expect(p.as('ann').influence).toBe(INFLUENCE.start - INFLUENCE.plot);
    expect(p.as('bob').influence).toBe(INFLUENCE.start);
    p.hour(['bob']);
    expect(p.as('bob').influence).toBe(INFLUENCE.start + INFLUENCE.perHour);
    expect(p.as('ann').influence).toBe(INFLUENCE.start - INFLUENCE.plot);
    const again = new Plots();
    again.load(JSON.parse(JSON.stringify(p.save())));
    expect(again.as('ann').owned.size).toBe(2);
    expect(again.as('bob').owned.size).toBe(0);
    expect(again.as('bob').influence).toBe(INFLUENCE.start + INFLUENCE.perHour);
    // A save from before there were several players still loads.
    const old = new Plots();
    old.load({ owned: [5, 6], influence: 12 });
    expect(old.owned.size).toBe(2);
    expect(old.influence).toBe(12);
  });

  it('keeps each vehicle in the same slot while it stays in view', () => {
    const f = new Fleet();
    const rec = (...v: [number, number][]) => Float32Array.from(v.flatMap(([id, x]) => [id, x, 0, 0, 0]));
    f.apply(rec([7, 10], [9, 20]));
    expect([f.buf[0], f.buf[4]]).toEqual([10, 20]);
    f.apply(rec([9, 21], [7, 11])); // same vehicles, other order
    expect([f.buf[0], f.buf[4]]).toEqual([11, 21]);
    f.apply(rec([9, 22])); // 7 left the view: its slot is parked underground
    expect(f.buf[1]).toBe(-500);
    f.apply(rec([9, 23], [12, 30])); // a newcomer takes the free slot
    expect([f.buf[0], f.buf[4], f.n]).toEqual([30, 23, 2]);
  });

  it('is told about a standing vehicle once, and keeps it until it moves or goes', () => {
    const f = new Fleet();
    const rec = (...v: [number, number][]) => Float32Array.from(v.flatMap(([id, x]) => [id, x, 0, 0, 0]));
    f.apply(rec([1, 10]), rec([2, 50], [3, 60])); // 1 is driving; 2 and 3 are parked
    for (let k = 0; k < 5; k++) f.apply(rec([1, 11 + k])); // the parked ones aren't mentioned again
    expect([f.buf[0], f.buf[4], f.buf[8]]).toEqual([15, 50, 60]);
    f.apply(rec([1, 16], [2, 51])); // 2 pulls out: it is a moving vehicle now
    f.apply(rec([1, 17])); // ...and has driven out of view
    expect(f.buf[4 + 1]).toBe(-500);
    expect(f.buf[8]).toBe(60);
    f.remove(Uint32Array.of(3, 1)); // 3 is gone (into a garage); 1 is moving, so that isn't for it
    expect([f.buf[8 + 1], f.buf[0]]).toEqual([-500, 17]);
    f.clear();
    expect(f.buf[1]).toBe(-500);
  });

  it('packs a vehicle into ten bytes and gets it back within a hand\'s width', () => {
    const cars = [5, -3712.4, 0, 208.33, 1.234, 70000, -3600.02, 6.5, 251.9, -2.5], bus = [9, -3650, 0, 300, 6.2];
    const buf = packVehicles(true, { x: -3700, z: 250 }, [cars, [], [], [], [], [], [], bus], [[], [1234567, -3690.5, -0.4, 180, 0]], [42, 43]); // (a list for each fleet; short ones are padded)
    expect(buf.byteLength).toBe(12 + N_FLEETS * 4 + 4 * 10 + 2 * 4); // against 20 bytes a vehicle before
    const m = unpackVehicles(buf);
    expect(m.reset).toBe(true);
    expect([...m.gone]).toEqual([42, 43]);
    expect(m.moving.map((l) => l.length / 5)).toEqual([2, 0, 0, 0, 0, 0, 0, 1, 0]);
    expect(m.standing.map((l) => l.length / 5)).toEqual([0, 1, 0, 0, 0, 0, 0, 0, 0]);
    const near = (a: ArrayLike<number>, b: number[], k: number) => { for (let i = 0; i < 5; i++) expect(Math.abs(a[k * 5 + i] - b[k * 5 + i])).toBeLessThan(i === 0 ? 1e-9 : i === 4 ? 0.03 : 0.07); };
    near(m.moving[0], [5, -3712.4, 0, 208.33, 1.234, 70000, -3600.02, 6.5, 251.9, -2.5 + Math.PI * 2], 0);
    near(m.moving[0], [5, -3712.4, 0, 208.33, 1.234, 70000, -3600.02, 6.5, 251.9, -2.5 + Math.PI * 2], 1);
    near(m.moving[BUS_FLEET], bus, 0);
    near(m.standing[1], [1234567, -3690.5, -0.4, 180, 0], 0);
  });
});

describe('undoing a road', () => {
  it('takes back the new road only, not the road it joined', () => {
    const w = new World();
    buildRegion(w);
    w.unlocks = {}; // (every tool open: these tests are about land and money, not tiers)
    const p = w.plots!, plot = p.at({ x: -2250, y: 2250 });
    expect(run(w, 'emily', { t: 'claim', plot }).ok).toBe(true);
    p.pay('emily', 50_000_000);
    const highways = () => [...w.net.segs.values()].filter((s) => s.type === 'highway').reduce((n, s) => n + Math.abs(w.net.nodes.get(s.a)!.y - w.net.nodes.get(s.b)!.y), 0);
    const before = highways();
    // A ramp from her land up onto the shared highway's southbound carriageway (which it splits in two).
    const r = run(w, 'emily', { t: 'road', c: straight({ x: -2200, y: 2300 }, { x: -2010, y: 2150 }), type: 'ramp', level: 1, bridge: 'auto' });
    if (!r.ok) throw new Error(r.text);
    expect(r.undo!()).toBeNull();
    expect(highways()).toBeCloseTo(before, 0);
    expect([...w.net.segs.values()].filter((s) => s.type === 'ramp' && Math.abs(w.net.pointAt(s, 0.5).y - 2225) < 100)).toHaveLength(0);
  });

  it('takes back both carriageways of a highway carried on from the end of another', () => {
    const w = new World();
    buildRegion(w);
    w.unlocks = {}; // (every tool open: these tests are about land and money, not tiers)
    const p = w.plots!;
    for (const x of [-3750, -3250]) for (const y of [250, 750]) { p.as('ann'); p.owned.add(p.at({ x, y })); p.owner.set(p.at({ x, y }), 'ann'); }
    p.pay('ann', 50_000_000);
    const count = () => [...w.net.segs.values()].filter((s) => s.type === 'highway').length;
    expect(run(w, 'ann', { t: 'road', c: straight({ x: -3900, y: 400 }, { x: -3500, y: 400 }), type: 'highway', level: 1, bridge: 'auto' }).ok).toBe(true);
    const first = count();
    // On from its end, bending away: each carriageway curves to meet its own end, well off the line drawn.
    const r = run(w, 'ann', { t: 'road', c: straight({ x: -3500, y: 400 }, { x: -3100, y: 600 }), type: 'highway', level: 1, bridge: 'auto' });
    if (!r.ok) throw new Error(r.text);
    expect(count()).toBeGreaterThan(first);
    expect(r.undo!()).toBeNull();
    expect(count()).toBe(first);
  });
});

describe('highways across other land', () => {
  it('a highway may cross another player\'s plot for influence, and its builder may remove it', () => {
    const w = new World();
    buildRegion(w);
    w.unlocks = {}; // (every tool open: these tests are about land and money, not tiers)
    const p = w.plots!;
    expect(run(w, 'ann', { t: 'claim', plot: p.at({ x: -3750, y: 250 }) }).ok).toBe(true);
    expect(run(w, 'bob', { t: 'claim', plot: p.at({ x: -3250, y: 250 }) }).ok).toBe(true);
    p.pay('ann', 50_000_000); p.grant('ann', 500, true);
    const across = straight({ x: -3900, y: 250 }, { x: -3100, y: 250 }); // from Ann's plot right through Bob's
    expect(run(w, 'ann', { t: 'road', c: across, type: 'avenue', level: 0, bridge: 'auto' }).text).toMatch(/another player holds/);
    const before = p.influenceOf('ann');
    const built = run(w, 'ann', { t: 'road', c: across, type: 'highway', level: 1, bridge: 'auto' });
    expect(built.ok, built.text).toBe(true);
    expect(before - p.influenceOf('ann')).toBeGreaterThanOrEqual(20); // 400 m over Bob's plot at 6 per 100 m
    // Bob cannot remove it (it is not his, though it is over his land... it is Ann's highway); Ann can, even there.
    const overBob = { x: -3250, y: 260 };
    expect(w.net.nearestSeg(overBob, 4)?.seg.owner).toBe('ann');
    expect(run(w, 'ann', { t: 'bulldoze', p: overBob }).ok).toBe(true);
    expect(w.net.nearestSeg(overBob, 4)).toBeNull();
  });
});

describe('ramps off your own land', () => {
  it('an interchange on land you do not hold costs influence, and its ramps are yours', () => {
    const w = new World();
    buildRegion(w);
    w.unlocks = {}; // (every tool open: these tests are about land and money, not tiers)
    const p = w.plots!;
    expect(run(w, 'ann', { t: 'claim', plot: p.at({ x: -3750, y: 250 }) }).ok).toBe(true);
    p.pay('ann', 50_000_000);
    const diamond: Command = { t: 'interchange', kind: 'diamond', p: { x: -2000, y: 0 }, flip: false, scale: 1 };
    p.grant('ann', 5, true);
    expect(run(w, 'ann', diamond).text).toMatch(/take influence/);
    p.grant('ann', 500, true);
    const r = run(w, 'ann', diamond);
    expect(r.ok, r.text).toBe(true);
    expect(p.influenceOf('ann')).toBeLessThan(480);
    expect([...w.net.segs.values()].filter((s) => s.type === 'ramp' && s.owner === 'ann').length).toBeGreaterThanOrEqual(4);
  });
});
