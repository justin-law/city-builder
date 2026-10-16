import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { EventBus } from '../src/world/events';
import { Field } from '../src/world/field';
import { buildRegion } from '../src/world/region';
import { commandKey, isRoadKey, lockReason, ONLINE_UNLOCKS, tileKey, toolKey, UNLOCKS } from '../src/world/unlocks';
import { ROAD_TYPES } from '../src/net/roadTypes';
import { INTERCHANGES } from '../src/world/interchange';
import { ZONES } from '../src/world/zoning';
import { KINDS } from '../src/world/buildings';
import { TIERS } from '../src/world/goals';
import { fromSave, toSave } from '../src/world/save';
import { World } from '../src/world/world';

function annsTown() {
  const w = new World();
  buildRegion(w);
  const run = (cmd: Command) => { w.plots!.as('ann'); const r = applyCommand(w, cmd); if (r.ok) w.commit(); return r; };
  run({ t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) });
  return { w, run };
}
/** Two streets of houses on Ann's plot (a little over 25 households), the first street zoned for houses. */
function houses(run: (cmd: Command) => unknown) {
  for (const y of [150, 300]) {
    run({ t: 'road', c: straight({ x: -3980, y }, { x: -3520, y }), type: 'street', level: 0, bridge: 'auto' });
    run({ t: 'subdivide', p: { x: -3750, y } });
  }
}

describe('field', () => {
  it('stamps, reads and spreads values over the map', () => {
    const f = new Field(100, 1000); // 20 x 20 cells
    expect(f.n).toBe(20);
    expect(f.index({ x: -1000, y: -1000 })).toBe(0);
    expect(f.index({ x: 1000, y: 0 })).toBe(-1);
    f.stamp({ x: 50, y: 50 }, 1, 300);
    const centre = f.at({ x: 50, y: 50 });
    expect(centre).toBeGreaterThan(0.9);
    expect(f.at({ x: 250, y: 50 })).toBeLessThan(centre);
    expect(f.at({ x: 900, y: 900 })).toBe(0);
    const total = f.data.reduce((a, b) => a + b, 0);
    f.spread(3);
    expect(f.at({ x: 50, y: 50 })).toBeLessThan(centre); // the peak flattens...
    expect(f.at({ x: 450, y: 50 })).toBeGreaterThan(0); // ...outwards
    expect(f.data.reduce((a, b) => a + b, 0)).toBeCloseTo(total, 3); // and nothing is lost away from the edges
  });
});

describe('event bus', () => {
  it('tells every listener, and stops when asked', () => {
    const bus = new EventBus();
    const heard: string[] = [];
    const stop = bus.on('tier', (e) => heard.push(`${e.player}:${e.name}`));
    bus.emit('tier', { player: 'ann', tier: 1, name: 'Hamlet' });
    stop();
    bus.emit('tier', { player: 'ann', tier: 2, name: 'Village' });
    expect(heard).toEqual(['ann:Hamlet']);
  });
});

describe('city stats', () => {
  it("counts a town's homes, zoning and traffic flow, and nobody else's", () => {
    const { w, run } = annsTown();
    houses(run);
    const t = w.stats.town('ann');
    expect(t.households).toBeGreaterThan(25);
    expect(t.built.r).toBeGreaterThan(5);
    expect(t.zoned.r).toBeGreaterThan(400); // subdividing zones the road low-density
    expect(t.flow).toBeNull(); // not measured yet
    expect(w.stats.town('bob')).toMatchObject({ households: 0, plots: 0 });

    // Ann's roads at half speed; a shared avenue (nobody's) jammed solid doesn't count.
    const mine = [...w.net.segs.values()].filter((s) => s.owner === 'ann' || w.plots!.ownerAt(w.net.nodes.get(s.a)!) === 'ann');
    const shared = [...w.net.segs.values()].find((s) => !mine.includes(s))!;
    expect(mine.length).toBeGreaterThan(0);
    w.stats.measureFlow([...mine.map((s) => ({ seg: s.id, ratio: 0.5, cars: 4 })), { seg: shared.id, ratio: 0, cars: 50 }]);
    expect(w.stats.flowOf('ann')).toBe(50);
    // A night of empty roads barely moves it; free-flowing rush hours bring it up.
    w.stats.measureFlow(mine.map((s) => ({ seg: s.id, ratio: 1, cars: 0.01 })));
    expect(w.stats.flowOf('ann')).toBe(50);
    for (let k = 0; k < 6; k++) w.stats.measureFlow(mine.map((s) => ({ seg: s.id, ratio: 1, cars: 4 })));
    expect(w.stats.flowOf('ann')).toBeGreaterThan(90);
    expect(w.stats.town('ann').flow).toBe(w.stats.flowOf('ann'));
  });
});

describe('unlocks', () => {
  it('gives every tool, tile and command the same key', () => {
    expect(commandKey({ t: 'road', c: straight({ x: 0, y: 0 }, { x: 10, y: 0 }), type: 'highway', level: 0, bridge: 'auto' })).toBe('road:highway');
    expect(toolKey('road', { road: 'highway' })).toBe('road:highway');
    expect(tileKey({ road: 'highway' })).toBe('road:highway');
    expect(commandKey({ t: 'interchange', kind: 'stack', p: { x: 0, y: 0 }, flip: false, scale: 1 })).toBe(tileKey({ ix: 'stack' }));
    expect(commandKey({ t: 'place', kind: 'megamart', p: { x: 0, y: 0 } })).toBe(tileKey({ tool: 'megamart' }));
    expect(commandKey({ t: 'subdivide', p: { x: 0, y: 0 } })).toBe(toolKey('subdivide'));
    expect(commandKey({ t: 'zone', p: { x: 0, y: 0 }, zone: 'res-high' })).toBe(tileKey({ zone: 'res-high' }));
    expect(commandKey({ t: 'roundabout', p: { x: 0, y: 0 }, lanes: 2 })).toBe(toolKey('bigRoundabout'));
    expect(commandKey({ t: 'control', p: { x: 0, y: 0 }, control: 'signal' })).toBe(toolKey('signal'));
    expect(commandKey({ t: 'route', stops: [] })).toBe(toolKey('busRoute'));
    // Never locked: land, bulldozing, unzoning, inspecting.
    expect(commandKey({ t: 'claim', plot: 0 })).toBeNull();
    expect(commandKey({ t: 'bulldoze', p: { x: 0, y: 0 } })).toBeNull();
    expect(tileKey({ zone: 'none' })).toBeNull();
    expect(toolKey('inspect')).toBeNull();
    expect(lockReason('road:highway', 0, {})).toBeNull(); // nothing is locked by default
  });

  it('locks real things, at real tiers: a new town has streets, and is told what comes next', () => {
    const exists = (k: string) => {
      const [kind, id = ''] = k.split(':');
      return kind === 'road' ? id in ROAD_TYPES : kind === 'ix' ? id in INTERCHANGES : kind === 'zone' ? id in ZONES : kind === 'place' ? id in KINDS
        : ['junction:signal', 'junction:priority', 'junction:stop', 'junction:roundabout', 'junction:bigRoundabout', 'transit:bus', 'transit:metro', 'connect', 'terrain', 'lanes', 'oneway'].includes(k);
    };
    for (const [k, u] of Object.entries(UNLOCKS)) { expect(exists(k), k).toBe(true); expect(u.tier).toBeGreaterThan(0); expect(u.tier).toBeLessThan(TIERS.length); }
    expect(TIERS.at(-1)!.name).toBe('Metropolis');
    const { w, run } = annsTown();
    const road = (type: 'street' | 'avenue', y: number) => run({ t: 'road', c: straight({ x: -3980, y }, { x: -3520, y }), type, level: 0, bridge: 'auto' });
    expect(road('avenue', 150)).toMatchObject({ ok: false, text: expect.stringMatching(/Village/) });
    expect(road('street', 150).ok).toBe(true);
    expect(w.goals.view('ann').next!.opens).toEqual(Object.keys(UNLOCKS).filter((k) => UNLOCKS[k].tier === 1));
  });

  it('lets towns founded before tools were locked keep every tool', () => {
    const { w } = annsTown();
    const old = JSON.parse(JSON.stringify(toSave(w, 'region', 0)));
    delete old.world.unlocks; // (as saved before tiers locked anything)
    const again = new World();
    fromSave(old, again);
    const run = (who: string, cmd: Command) => { again.plots!.as(who); const r = applyCommand(again, cmd); if (r.ok) again.commit(); return r; };
    const avenue = (y: number) => ({ t: 'road', c: straight({ x: -3980, y }, { x: -3520, y }), type: 'avenue', level: 0, bridge: 'auto' }) as const;
    expect(again.goals.view('ann').veteran).toBe(true);
    expect(run('ann', avenue(150)).ok).toBe(true);
    // A newcomer after the change starts at the bottom, and a save made now doesn't grandfather anyone else.
    expect(run('bob', { t: 'claim', plot: again.plots!.at({ x: -3250, y: 250 }) }).ok).toBe(true);
    expect(again.lockedFor('bob', 'road:avenue')).toMatch(/Village/);
    const later = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(again, 'region', 0))), later);
    expect([later.goals.isVeteran('ann'), later.goals.isVeteran('bob')]).toEqual([true, false]);
  });

  it('City Hall can set a town to any tier: tools follow, the jump pays nothing, and nothing pays twice', () => {
    const { w, run } = annsTown(), g = w.goals;
    const paid: number[] = [];
    const hour = () => g.hour(['ann'], (_p, cash) => paid.push(cash));
    const SUBURB = TIERS.findIndex((t) => t.name === 'Suburb'), HAMLET = 1;
    const avenue = (y: number) => run({ t: 'road', c: straight({ x: -3980, y }, { x: -3520, y }), type: 'avenue', level: 0, bridge: 'auto' });
    expect(avenue(150).ok).toBe(false); // Homestead: no avenues yet
    g.setTier('ann', SUBURB);
    expect(g.view('ann')).toMatchObject({ tier: SUBURB, name: 'Suburb' });
    expect(avenue(150).ok).toBe(true); // the tools follow at once
    hour();
    expect(paid.filter((c) => TIERS.some((t) => t.cash === c))).toEqual([]); // no reward for the jump, nor for the tiers skipped
    // Down again: what was built stays, new avenues are locked, and climbing back to Suburb pays nothing.
    const built = w.buildings.size, roads = w.net.segs.size;
    g.setTier('ann', 0);
    expect(w.buildings.size).toBe(built);
    expect(w.net.segs.size).toBe(roads);
    expect(avenue(300).ok).toBe(false);
    run({ t: 'subdivide', p: { x: -3750, y: 150 } }); // homes along her avenue: enough for Hamlet at least
    hour();
    expect(g.tierOf('ann')).toBeGreaterThanOrEqual(HAMLET);
    expect(paid.filter((c) => TIERS.some((t) => t.cash === c))).toEqual([]); // (Hamlet was paid for by the jump to Suburb)
    // It survives a save; above the highest tier ever set, a town is paid as usual.
    const again = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(w, 'region', 0))), again);
    expect(again.goals.tierOf('ann')).toBe(g.tierOf('ann'));
    g.setTier('ann', TIERS.length + 5);
    expect(g.tierOf('ann')).toBe(TIERS.length - 1); // (clamped to the top)
  });

  it('online, every road is open from Homestead; zoning and buildings still open by tier', () => {
    const { w, run } = annsTown();
    w.unlocks = ONLINE_UNLOCKS; // (as the server sets it)
    expect(Object.keys(ONLINE_UNLOCKS).some(isRoadKey)).toBe(false);
    for (const k of ['road:avenue', 'road:stroad', 'road:highway', 'road:ramp', 'ix:diamond', 'ix:stack', 'connect', 'junction:signal']) expect(w.lockedFor('ann', k), k).toBeNull();
    expect(run({ t: 'road', c: straight({ x: -3980, y: 150 }, { x: -3520, y: 150 }), type: 'avenue', level: 0, bridge: 'auto' }).ok).toBe(true);
    expect(w.lockedFor('ann', 'zone:res-med')).toMatch(/Village/);
    expect(w.lockedFor('ann', 'transit:bus')).toMatch(/Hamlet/);
    // The next tier lists no roads, and every tier above Homestead still opens something.
    expect(w.goals.view('ann').next!.opens).toEqual(['transit:bus']);
    for (let tier = 1; tier < TIERS.length - 1; tier++) expect(Object.values(ONLINE_UNLOCKS).some((u) => u.tier === tier), TIERS[tier].name).toBe(true);
    // Alone, The Region keeps its road unlocks.
    w.unlocks = UNLOCKS;
    expect(w.lockedFor('ann', 'road:highway')).toMatch(/Suburb/);
  });

  it('the server refuses a locked tool until the town reaches its tier', () => {
    const { w, run } = annsTown();
    w.unlocks = { 'road:street': { tier: 1 } };
    const street = (y: number) => ({ t: 'road', c: straight({ x: -3980, y }, { x: -3520, y }), type: 'street', level: 0, bridge: 'auto' }) as const;
    expect(run(street(150))).toMatchObject({ ok: false, text: expect.stringMatching(/Hamlet/) });
    w.economy.unlimited = true; // the sandbox option opens everything
    houses(run);
    w.economy.unlimited = false;
    expect(run(street(450)).ok).toBe(false);
    w.goals.hour(['ann'], () => {});
    expect(w.goals.tierOf('ann')).toBe(1);
    expect(run(street(450)).ok).toBe(true);
  });
});
