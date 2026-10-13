import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { Fleet } from '../src/online/client';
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
    const p = w.plots!;
    const mine = p.at({ x: -3750, y: 250 }), theirs = p.at({ x: -3250, y: 250 });
    expect(run(w, 'ann', { t: 'claim', plot: mine }).ok).toBe(true);
    expect(run(w, 'bob', { t: 'claim', plot: mine })).toEqual({ ok: false, text: 'Another player holds this plot.' });
    expect(run(w, 'bob', { t: 'claim', plot: theirs }).ok).toBe(true); // bob's first is free too
    expect(p.owner.get(mine)).toBe('ann');
    expect(p.owner.get(theirs)).toBe('bob');

    // Ann builds a street on her plot from the shared avenue; Bob can't build on it, nor bulldoze it.
    const street: Command = { t: 'road', c: straight({ x: -3750, y: 0 }, { x: -3750, y: 400 }), type: 'street', level: 0, bridge: 'auto' };
    expect(run(w, 'bob', street).text).toMatch(/leaves your land/);
    const segs = w.net.segs.size;
    expect(run(w, 'ann', street).ok).toBe(true);
    expect(w.net.segs.size).toBeGreaterThan(segs);
    expect(run(w, 'bob', { t: 'bulldoze', p: { x: -3750, y: 200 } }).text).toMatch(/not your land/);
    expect(run(w, 'bob', { t: 'zone', p: { x: -3735, y: 200 }, zone: 'res-low' }).text).toMatch(/not your land/);
    expect(run(w, 'ann', { t: 'zone', p: { x: -3750, y: 200 }, zone: 'res-low' }).ok).toBe(true);
    expect(run(w, 'ann', { t: 'zone', p: { x: -3750, y: 200 }, zone: 'res-high' }).text).toMatch(/single-family/);
    expect(run(w, 'ann', { t: 'subdivide', p: { x: -3750, y: 200 } }).text).toMatch(/houses built/);
    // Nobody may remove the shared avenue, but anyone may widen it.
    expect(run(w, 'ann', { t: 'bulldoze', p: { x: -3300, y: 0 } }).text).toMatch(/shared/);
    expect(run(w, 'bob', { t: 'lanes', p: { x: -3300, y: 0 }, d: 1 }).ok).toBe(true);
    // Only utilities can be placed by hand.
    expect(run(w, 'ann', { t: 'place', kind: 'megamart', p: { x: -3750, y: 300 } }).ok).toBe(false);
  });

  it('fills zoned land steadily, and says what a zone will get on that road', () => {
    const w = new World();
    buildRegion(w);
    run(w, 'ann', { t: 'claim', plot: w.plots!.at({ x: -1750, y: 250 }) });
    run(w, 'ann', { t: 'road', c: straight({ x: -1700, y: 0 }, { x: -1700, y: 450 }), type: 'street', level: 0, bridge: 'auto' });
    run(w, 'ann', { t: 'road', c: straight({ x: -1700, y: 250 }, { x: -1540, y: 250 }), type: 'street', level: 0, bridge: 'auto' });
    expect(run(w, 'ann', { t: 'zone', p: { x: -1700, y: 120 }, zone: 'res-low' }).text).toMatch(/Homes go up/);
    expect(run(w, 'ann', { t: 'zone', p: { x: -1700, y: 350 }, zone: 'res-med' }).ok).toBe(true);
    expect(run(w, 'ann', { t: 'zone', p: { x: -1620, y: 250 }, zone: 'commercial' }).text).toMatch(/only small shop rows/);
    expect(run(w, 'ann', { t: 'zone', p: { x: -1620, y: 250 }, zone: 'industrial' }).text).toMatch(/nothing will build on a street/);
    run(w, 'ann', { t: 'zone', p: { x: -1620, y: 250 }, zone: 'commercial' });
    expect(run(w, 'ann', { t: 'zone', p: { x: -1300, y: 20 }, zone: 'commercial' }).ok).toBe(false); // not her land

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
    expect([...w.buildings.values()].some((b) => b.kind === 'shops')).toBe(true);
    // All of it on Ann's plot.
    for (const b of w.buildings.values()) if (b.kind === 'house' || b.kind === 'rowhouse' || b.kind === 'shops') expect(w.plots!.as('ann').owns({ x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2 })).toBe(true);
  });

  it("leaves the streets to the plot's owner, finds the free frontage in a full town, and can say why a road is idle", () => {
    const w = new World();
    buildRegion(w);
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
    const avenue = w.net.nearestSeg({ x: -3750, y: 0 }, 5)!.seg;
    const north = w.growth.frontageReport(avenue).find((f) => f.zone === 'res-low')!;
    expect(north.note).toMatch(/Full/); // an hour on, the avenue frontage is built out
    expect(w.growth.frontageReport(avenue).find((f) => !f.zone)!.note).toMatch(/Not zoned/);

    // A new street, zoned for homes and (on a street) industry: homes arrive promptly although the rest of town is full.
    run(w, 'ann', { t: 'road', c: straight({ x: -3750, y: 0 }, { x: -3750, y: 420 }), type: 'street', level: 0, bridge: 'auto' });
    run(w, 'ann', { t: 'zone', p: { x: -3742, y: 250 }, zone: 'res-low' });
    const street = w.net.nearestSeg({ x: -3750, y: 250 }, 5)!.seg;
    const homes = () => [...w.buildings.values()].filter((b) => b.access?.seg === street.id).length;
    go(6); // four real minutes
    expect(homes()).toBeGreaterThan(5);
    expect(w.growth.frontageReport(street).some((f) => /Homes are going up|Full/.test(f.note))).toBe(true);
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
    f.apply(rec([7, 10], [9, 20]), 0, 2);
    expect([f.buf[0], f.buf[4]]).toEqual([10, 20]);
    f.apply(rec([9, 21], [7, 11]), 0, 2); // same vehicles, other order
    expect([f.buf[0], f.buf[4]]).toEqual([11, 21]);
    f.apply(rec([9, 22]), 0, 1); // 7 left the view: its slot is parked underground
    expect(f.buf[1]).toBe(-500);
    f.apply(rec([9, 23], [12, 30]), 0, 2); // a newcomer takes the free slot
    expect([f.buf[0], f.buf[4], f.n]).toEqual([30, 23, 2]);
  });
});
