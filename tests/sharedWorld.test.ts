import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { badName, drawingSuspect } from '../src/online/moderation';
import { madeWhere, rollbackArea, undoPlayer } from '../src/online/rollback';
import { ENERGY, energyCost, ownsBuilding, STROKE_MAX, STROKE_TOO_LONG } from '../src/online/shared';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';
import { zoneOf } from '../src/world/zoning';

/** What the server does with a command from a player, at a given time. */
function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  w.plots!.actorGuest = w.plots!.isGuest(player); // (as the server says, from the accounts)
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}
const road = (x0: number, y0: number, x1: number, y1: number, type: 'street' | 'avenue' = 'street'): Command => ({ t: 'road', c: straight({ x: x0, y: y0 }, { x: x1, y: y1 }), type, level: 0, bridge: 'auto' });

function sharedWorld(): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  return w;
}

describe('the shared world', () => {
  it('lets anyone build on empty land, and only the builder take it away', () => {
    const w = sharedWorld();
    // Out in the country, where nothing stands: no plot needed, no money spent.
    const cash = w.plots!.cashOf('ann');
    expect(run(w, 'ann', road(-3750, 0, -3750, 300)).ok).toBe(true);
    expect(w.plots!.cashOf('ann')).toBe(cash);
    const mine = w.net.nearestSeg({ x: -3750, y: 150 }, 4)!.seg;
    expect(mine.owner).toBe('ann');
    expect(mine.made).toBeGreaterThan(0);
    // Bob can't bulldoze it, can join it, and can't draw an avenue along it (that would change it).
    expect(run(w, 'bob', { t: 'bulldoze', p: { x: -3750, y: 150 } }).text).toMatch(/Someone else built/);
    expect(run(w, 'bob', road(-3750, 300, -3750, 0, 'avenue')).text).toMatch(/runs along a road someone else built/);
    expect(run(w, 'bob', road(-3750, 200, -3550, 200)).ok).toBe(true);
    // A road from before the shared world began (the long avenues) goes as a guest's: anyone signed in may remove it. Nobody widens someone else's.
    expect(run(w, 'ann', { t: 'bulldoze', p: { x: -3300, y: 0 } }).ok).toBe(true);
    expect(run(w, 'bob', { t: 'lanes', p: { x: -3750, y: 100 }, d: 1 }).text).toMatch(/Only the player who built/);
    expect(run(w, 'ann', { t: 'lanes', p: { x: -3750, y: 100 }, d: 1 }).ok).toBe(true);
  });

  it('keeps a street\'s zoning to its builder (guests too), and lets anyone zone an empty side of the map\'s own roads', () => {
    const w = sharedWorld();
    run(w, 'guest-ann', road(-3750, 0, -3750, 300));
    // Nobody else may zone Ann's street, either side, empty or not: what grows along it is hers to decide.
    expect(run(w, 'bob', { t: 'zone', p: { x: -3735, y: 150 }, zone: 'res-low' }).text).toMatch(/Someone else built that road/);
    expect(run(w, 'bob', { t: 'zone', p: { x: -3765, y: 150 }, zone: 'industrial' }).ok).toBe(false);
    expect(run(w, 'guest-ann', { t: 'zone', p: { x: -3735, y: 150 }, zone: 'res-low' }).ok).toBe(true);
    expect(run(w, 'bob', { t: 'zone', p: { x: -3735, y: 150 }, zone: null }).ok).toBe(false);
    // The map's own avenue: anyone may zone an empty side, and then only they (nobody else) may change it.
    expect(run(w, 'bob', { t: 'zone', p: { x: -3300, y: 20 }, zone: 'res-low' }).ok).toBe(true);
    const s = w.net.nearestSeg({ x: -3300, y: 0 }, 6)!.seg;
    expect(zoneOf(s, 1) ?? zoneOf(s, -1)).toBe('res-low');
    expect(run(w, 'carol', { t: 'zone', p: { x: -3300, y: 20 }, zone: 'com-low' }).text).toMatch(/Someone else zoned/);
    expect(run(w, 'carol', { t: 'zone', p: { x: -3300, y: 20 }, zone: null }).ok).toBe(false);
    expect(run(w, 'bob', { t: 'zone', p: { x: -3300, y: 20 }, zone: 'com-low' }).ok).toBe(true);
  });

  it('keeps hand-placed buildings and the buildings along a road to their makers', () => {
    const w = sharedWorld();
    run(w, 'ann', road(-3750, 0, -3750, 300));
    expect(run(w, 'ann', { t: 'place', kind: 'castle' as never, p: { x: -3725, y: 150 } }).text).toMatch(/does not place that/);
    const before = new Set(w.buildings.keys());
    expect(run(w, 'bob', { t: 'place', kind: 'park', p: { x: -3725, y: 150 } }).ok).toBe(true);
    const park = [...w.buildings.values()].find((b) => !before.has(b.id))!;
    expect(park.owner).toBe('bob');
    expect(ownsBuilding(w, park, 'ann')).toBe(false);
    expect(run(w, 'ann', { t: 'bulldoze', p: { x: park.ox + park.vx * park.d / 2, y: park.oy + park.vy * park.d / 2 } }).text).toMatch(/Someone else made that/);
    // Ann's street now has Bob's park on it: she can't take the street away from under it.
    expect(run(w, 'ann', { t: 'bulldoze', p: { x: -3750, y: 150 } }).text).toMatch(/built along that road/);
    // A road through somebody else's building is refused.
    expect(run(w, 'carol', road(-3800, 150, -3650, 150)).text).toMatch(/through a building someone else made/);
  });

  it('does only the eight-tool things, and charges energy for them', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', { t: 'claim', plot: 1 }).ok).toBe(false);
    expect(run(w, 'ann', { ...road(-3750, 0, -3750, 300), type: 'ramp' } as Command).text).toMatch(/does not build that kind of road/);
    expect(run(w, 'ann', road(-3750, 0, -3750, 900)).text).toMatch(/Too long/);
    expect(energyCost(road(0, 0, 0, 250))).toBe(3);
    expect(energyCost({ t: 'bulldoze', p: { x: 0, y: 0 } })).toBe(0);
    expect(energyCost({ t: 'claim', plot: 1 })).toBeNull();
    expect(energyCost({ t: 'terrain', p: { x: 0, y: 0 }, r: 10, fill: true })).toBeNull();
    expect(ENERGY.guest).toBeLessThan(ENERGY.account);
  });

  it('refuses a stroke of road longer than can be drawn from the furthest build zoom', () => {
    const w = sharedWorld();
    // 13 pieces of 380 m end to end (4.9 km): one more than a stroke may hold.
    const at = (k: number) => ({ x: -3750, y: -2500 + k * 380 });
    const pieces = Array.from({ length: STROKE_MAX + 1 }, (_, k) => straight(at(k), at(k + 1)));
    const r = run(w, 'ann', { t: 'road', c: pieces[0], type: 'street', level: 0, bridge: 'auto', then: pieces.slice(1) } as Command);
    expect(r.ok).toBe(false);
    expect(r.text).toBe(STROKE_TOO_LONG);
    expect([...w.net.segs.values()].filter((s) => s.owner === 'ann')).toHaveLength(0);
  });

  it('builds a long stroke sent in pieces as one edit, and undoes it in one step', () => {
    const w = sharedWorld();
    // 1 km down the empty country, as three pieces end to end (each under the 400 m a road may be).
    const stroke: Command = { ...road(-3750, 0, -3750, 340), then: [straight({ x: -3750, y: 340 }, { x: -3750, y: 680 }), straight({ x: -3750, y: 680 }, { x: -3750, y: 1000 })] } as Command;
    expect(energyCost(stroke)).toBe(4 + 4 + 4);
    const r = run(w, 'ann', stroke);
    expect(r.ok).toBe(true);
    expect(r.text).toMatch(/1000 m/);
    for (const y of [100, 500, 900]) expect(w.net.nearestSeg({ x: -3750, y }, 4)?.seg.owner).toBe('ann');
    expect(r.ok && r.undo!()).toBeNull();
    w.commit();
    for (const y of [100, 500, 900]) expect(w.net.nearestSeg({ x: -3750, y }, 4)).toBeNull();
    expect([...w.net.segs.values()].filter((s) => s.owner === 'ann')).toHaveLength(0);
    // Still no piece over 400 m; and when one piece can't go, none of them is built.
    expect(run(w, 'ann', { ...stroke, then: [straight({ x: -3750, y: 340 }, { x: -3750, y: 1000 })] } as Command).text).toMatch(/Too long/);
    expect([...w.net.segs.values()].filter((s) => s.owner === 'ann')).toHaveLength(0);
  });

  it('grows on any zoned land, not only on held plots', () => {
    const w = sharedWorld();
    expect(w.plots!.growOk({ x: 3500, y: 3500 })).toBe(true);
    w.plots!.sharedWorld = false;
    expect(w.plots!.growOk({ x: 3500, y: 3500 })).toBe(false);
  });

  it('lets a signed-in player bulldoze a guest\'s builds, and nobody else\'s', () => {
    const w = sharedWorld();
    w.plots!.isGuest = (id) => id.startsWith('guest-');
    run(w, 'guest-gus', road(-3750, 0, -3750, 300));
    run(w, 'guest-gus', { t: 'place', kind: 'park', p: { x: -3725, y: 150 } });
    run(w, 'ann', road(-3500, 0, -3500, 300));
    const park = [...w.buildings.values()].find((b) => b.owner === 'guest-gus')!;
    const at = { x: park.ox + park.vx * park.d / 2, y: park.oy + park.vy * park.d / 2 };
    // Another guest can't touch it; a signed-in player can.
    expect(run(w, 'guest-gil', { t: 'bulldoze', p: at }).ok).toBe(false);
    expect(run(w, 'bob', { t: 'bulldoze', p: at }).ok).toBe(true);
    expect(w.buildings.has(park.id)).toBe(false);
    expect(run(w, 'guest-gil', { t: 'bulldoze', p: { x: -3750, y: 150 } }).ok).toBe(false);
    expect(run(w, 'bob', { t: 'bulldoze', p: { x: -3750, y: 150 } }).ok).toBe(true);
    // A signed-in player's work stays theirs, against guests and other accounts alike.
    expect(run(w, 'guest-gus', { t: 'bulldoze', p: { x: -3500, y: 150 } }).ok).toBe(false);
    expect(run(w, 'bob', { t: 'bulldoze', p: { x: -3500, y: 150 } }).ok).toBe(false);
  });

  it('lets a signed-in player change anything on guest land, and a guest nothing of anyone else\'s', () => {
    const w = sharedWorld();
    w.plots!.isGuest = (id) => id.startsWith('guest-');
    run(w, 'guest-gus', road(-3750, 0, -3750, 300));
    run(w, 'guest-gus', { t: 'zone', p: { x: -3735, y: 150 }, zone: 'res-low' });
    run(w, 'guest-gus', { t: 'place', kind: 'park', p: { x: -3765, y: 100 } });
    run(w, 'ann', road(-3500, 0, -3500, 300));
    run(w, 'ann', { t: 'zone', p: { x: -3485, y: 150 }, zone: 'res-low' });
    // Bob, signed in: rezones the guest's side, zones the other, widens the street, makes it one-way, and draws an avenue along it.
    expect(run(w, 'bob', { t: 'zone', p: { x: -3735, y: 150 }, zone: 'com-low' }).ok).toBe(true);
    expect(run(w, 'bob', { t: 'zone', p: { x: -3765, y: 220 }, zone: 'office' }).ok).toBe(true);
    expect(run(w, 'bob', { t: 'lanes', p: { x: -3750, y: 150 }, d: 1 }).ok).toBe(true);
    expect(run(w, 'bob', road(-3750, 300, -3750, 0, 'avenue')).ok).toBe(true);
    // A road through the guest's park, and a building over where it stood: both his to do.
    const park = [...w.buildings.values()].find((b) => b.owner === 'guest-gus');
    if (park) expect(run(w, 'bob', road(park.ox - 60, park.oy + park.vy * park.d / 2, park.ox + 60, park.oy + park.vy * park.d / 2)).text).not.toMatch(/someone else made/);
    // The signed-in player's street stays hers: no guest and no other account may change it.
    for (const who of ['guest-gus', 'bob']) {
      expect(run(w, who, { t: 'zone', p: { x: -3485, y: 150 }, zone: 'com-low' }).ok).toBe(false);
      expect(run(w, who, { t: 'lanes', p: { x: -3500, y: 150 }, d: 1 }).ok).toBe(false);
      expect(run(w, who, road(-3500, 300, -3500, 0, 'avenue')).ok).toBe(false);
    }
    // And one guest may not change another's.
    run(w, 'guest-gil', road(-3200, 0, -3200, 300));
    expect(run(w, 'guest-gus', { t: 'zone', p: { x: -3185, y: 150 }, zone: 'res-low' }).ok).toBe(false);
  });

  it('places a building over a guest\'s for a signed-in player (they make way), not over another account\'s', () => {
    const w = sharedWorld();
    w.plots!.isGuest = (id) => id.startsWith('guest-');
    // (a stub of a street, about one lot long: nowhere to slide along to)
    run(w, 'guest-gus', road(-3750, 0, -3750, 50));
    run(w, 'guest-gus', { t: 'place', kind: 'park', p: { x: -3725, y: 25 } });
    const park = [...w.buildings.values()].find((b) => b.owner === 'guest-gus')!;
    const at = { x: park.ox + park.vx * park.d / 2, y: park.oy + park.vy * park.d / 2 };
    run(w, 'guest-gil', { t: 'place', kind: 'park', p: at }); // (refused, or slid along the street to an empty lot)
    expect(w.buildings.has(park.id)).toBe(true);
    const r = run(w, 'bob', { t: 'place', kind: 'park', p: at });
    expect(r.ok, r.text).toBe(true);
    expect(w.buildings.has(park.id)).toBe(false);
    const mine = [...w.buildings.values()].find((b) => b.owner === 'bob')!;
    run(w, 'carol', { t: 'place', kind: 'park', p: { x: mine.ox + mine.vx * mine.d / 2, y: mine.oy + mine.vy * mine.d / 2 } });
    expect(w.buildings.has(mine.id)).toBe(true);
  });

  it('undoes everything one account made, and rolls an area back to a time', () => {
    const w = sharedWorld();
    run(w, 'ann', road(-3750, 0, -3750, 300));
    run(w, 'ann', { t: 'zone', p: { x: -3735, y: 150 }, zone: 'res-low' });
    run(w, 'vandal', road(-3750, 200, -3550, 200));
    run(w, 'vandal', road(-3550, 200, -3550, 380));
    run(w, 'vandal', { t: 'zone', p: { x: -3300, y: 20 }, zone: 'industrial' }); // (an empty side of the map's own avenue)
    run(w, 'vandal', { t: 'place', kind: 'park', p: { x: -3535, y: 300 } });
    const r = undoPlayer(w, 'vandal');
    w.commit();
    expect(r.roads).toBeGreaterThanOrEqual(2);
    expect(r.buildings).toBe(1);
    expect(r.zones).toBe(1);
    expect([...w.net.segs.values()].some((s) => s.owner === 'vandal')).toBe(false);
    // Ann's street is still there, and still zoned on her side.
    const s = w.net.nearestSeg({ x: -3750, y: 50 }, 4)!.seg;
    expect(s.owner).toBe('ann');
    expect(zoneOf(s, 1) ?? zoneOf(s, -1)).toBe('res-low');

    // An area rollback takes what anyone made there since the time, and leaves older work.
    const t = Date.now() + 1;
    run(w, 'ann', road(-3750, 300, -3600, 300));
    for (const sg of w.net.segs.values()) if (sg.owner === 'ann' && sg.made && sg.made >= Date.now() - 1000) sg.made = t + 10; // (made after t)
    const segs = [...w.net.segs.values()].filter((sg) => sg.owner === 'ann').length;
    const back = rollbackArea(w, { x0: -3700, x1: -3550, y0: 250, y1: 350 }, t);
    expect(back.roads).toBeGreaterThan(0);
    expect([...w.net.segs.values()].filter((sg) => sg.owner === 'ann').length).toBeLessThan(segs);
    expect(w.net.nearestSeg({ x: -3750, y: 50 }, 4)?.seg.owner).toBe('ann');
  });

  it('says where a player built, square by square, busiest first (search)', () => {
    const w = sharedWorld();
    run(w, 'ann', road(-3750, 0, -3750, 300));
    run(w, 'ann', road(-3750, 300, -3450, 300));
    run(w, 'ann', { t: 'place', kind: 'park', p: { x: -3725, y: 150 } });
    run(w, 'bob', road(3000, 3000, 3200, 3000));
    const where = madeWhere(w, new Set(['ann', 'carol']), 200);
    expect(where.has('carol')).toBe(false); // (built nothing)
    const ann = where.get('ann')!;
    expect(ann.roads).toBeGreaterThanOrEqual(2);
    expect(ann.buildings).toBe(1);
    expect(ann.cells.every((c) => c.x % 200 === 0 && c.y % 200 === 0)).toBe(true);
    expect(ann.cells.every((c) => c.x < -3000)).toBe(true); // (none of Bob's)
    expect(ann.cells[0].n).toBeGreaterThanOrEqual(ann.cells[ann.cells.length - 1].n);
  });

  it('flags a drawing: many short roads with loose ends, close together', () => {
    const w = sharedWorld();
    // A cross with hooked arms, the way a symbol is drawn in roads.
    const X = 3000, Y = 3000, L = 60;
    const lines = [[0, -L, 0, L], [-L, 0, L, 0], [0, L, L, L], [L, 0, L, -L], [0, -L, -L, -L], [-L, 0, -L, L]];
    for (const [a, b, c, d] of lines) run(w, 'vandal', road(X + a, Y + b, X + c, Y + d));
    const box = { x0: X - 250, x1: X + 250, y0: Y - 250, y1: Y + 250 };
    const d = drawingSuspect(w.net, 'vandal', box, Date.now() - 60_000);
    expect(d.deadEnds).toBeGreaterThanOrEqual(4);
    expect(d.suspect).toBe(d.pieces >= 8);
    // An ordinary street with a couple of side streets is not.
    run(w, 'ann', road(-3750, 0, -3750, 300));
    run(w, 'ann', road(-3750, 150, -3600, 150));
    expect(drawingSuspect(w.net, 'ann', { x0: -4000, x1: -3400, y0: -200, y1: 500 }, 0).suspect).toBe(false);
  });

  it('refuses names with slurs, however they are spelled, and lets ordinary names through', () => {
    expect(badName('Guest 4821')).toBe(false);
    expect(badName('Scunthorpe Spice')).toBe(false);
    expect(badName('Mayor Heil')).toBe(true);
    expect(badName('h1tl3r fan')).toBe(true);
    expect(badName('N A Z I')).toBe(true);
    expect(badName('cool1488')).toBe(true);
    expect(badName('K K K')).toBe(true);
    // (real places, and names with a k in them)
    for (const ok of ['New York', 'Brooklyn', 'Hoboken', 'Mark', 'Diablo']) expect(badName(ok)).toBe(false);
  });
});

describe('City Hall', () => {
  it('is locked: the key when one is set, else only from the server itself', async () => {
    const { allowed } = await import('../server/admin');
    const req = (ip: string, headers: Record<string, string> = {}) => ({ socket: { remoteAddress: ip }, headers }) as unknown as import('node:http').IncomingMessage;
    const url = (q = '') => new URL(`http://x/cityhall${q}`);
    expect(allowed(req('127.0.0.1'), url(), '')).toBe(true);
    expect(allowed(req('127.0.0.1', { 'x-forwarded-for': '1.2.3.4' }), url(), '')).toBe(false); // (through a host's proxy)
    expect(allowed(req('10.0.0.5'), url(), '')).toBe(false);
    expect(allowed(req('10.0.0.5'), url('?key=secret'), 'secret')).toBe(true);
    expect(allowed(req('10.0.0.5', { 'x-admin-key': 'secret' }), url(), 'secret')).toBe(true);
    expect(allowed(req('127.0.0.1'), url('?key=wrong'), 'secret')).toBe(false);
  });
});
