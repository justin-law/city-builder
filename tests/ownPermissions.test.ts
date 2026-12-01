import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { Accounts } from '../server/accounts';
import { Energy } from '../server/energy';
import { startFront, type Front } from '../server/front';
import { Photos } from '../server/photos';
import { straight, type V2 } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { cutting, halfOf } from '../src/online/junctions';
import { commandFootprint } from '../src/online/metroFootprint';
import type { FromServer } from '../src/online/protocol';
import { tapCell, routeEdit, TAP_SLACK } from '../src/online/windowEdit';
import { MetroLock, metroRefusal, type MetroRegion } from '../src/world/metroLock';
import { WorkNear, workIn, withoutOwn } from '../src/world/ownWork';
import { cell, cellId, windowAt } from '../src/world/plane';
import { centreOf, lotCorners } from '../src/world/buildings';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/**
 * Justin, 2026-12-01: "For a guest or regular user, you should never see permission issues for things you placed yourself." Each
 * describe here is one of the ways it happened, numbered as in docs/permissions-audit.md.
 */

/** Empty country in the region map (as sharedWorld.test.ts): nothing of the map's within a few hundred metres. */
const X = -3750;
const road = (x0: number, y0: number, x1: number, y1: number, type: 'street' | 'avenue' = 'street'): Command => ({ t: 'road', c: straight({ x: X + x0, y: y0 }, { x: X + x1, y: y1 }), type, level: 0, bridge: 'auto' });
const at = (x: number, y: number): V2 => ({ x: X + x, y });

function sharedWorld(): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  w.plots!.isGuest = (id) => id.startsWith('guest');
  return w;
}
/** What the server does with a player's command. */
function run(w: World, who: string, cmd: Command) {
  w.plots!.as(who);
  w.plots!.actorGuest = w.plots!.isGuest(who);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}
const segAt = (w: World, p: V2, r = 4) => w.net.nearestSeg(p, r)?.seg;
const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));

describe('3. a session in use does not run out', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('is still the same player after 90 days of coming back, so their work is still theirs', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const d = tmp('accounts'), a = new Accounts(path.join(d, 'accounts.json'));
    const g = a.guest('1.2.3.4');
    if (!g.ok) throw new Error(g.error);
    for (let day = 0; day < 200; day += 30) {
      vi.setSystemTime(new Date(Date.parse('2026-01-01T00:00:00Z') + day * 86400_000));
      expect(a.check(g.token)?.id, `day ${day}`).toBe(g.id);
    }
    // (one left alone runs out as ever)
    vi.setSystemTime(new Date(Date.parse('2026-01-01T00:00:00Z') + 400 * 86400_000));
    expect(a.check(g.token)).toBeNull();
    vi.useRealTimers();
    fs.rmSync(d, { recursive: true, force: true });
  });
});

describe('5. a guest\'s photos go with them to their account', () => {
  it('can be taken down by the account', () => {
    const d = tmp('photos'), p = new Photos(d);
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(300, 7), Buffer.from([0xff, 0xd9])]).toString('base64');
    const r = p.add({ id: 'guest-1', name: 'Guest 1', guest: true }, { jpg, cam: { x: 1, y: 2, zoom: 30, yaw: 0, pitch: -0.5 }, w: 10, h: 10 });
    if (typeof r === 'string') throw new Error(r);
    expect(p.moveOwners(new Map([['guest-1', 'ann']]), new Map([['ann', 'Ann']]))).toBe(1);
    expect(p.get(r.photo.id)).toMatchObject({ by: 'ann', name: 'Ann' });
    expect(p.remove(r.photo.id, 'guest-1')).toBe(false);
    expect(p.remove(r.photo.id, 'ann')).toBe(true);
    fs.rmSync(d, { recursive: true, force: true });
  });
});

/** A metro over all the empty country round X, kept for 'owner' (one square region, in the world's own metres). */
function metroOver(owners: string[]): MetroRegion {
  const step = 50, x0 = X - 2000, y0 = -2000, n = 80;
  return { key: 'm', name: 'Ownerville', owners, by: owners.map((o) => o[0].toUpperCase() + o.slice(1)), x0, y0, step, nx: n, ny: n, rows: Array.from({ length: n }, () => [0, n]) } as unknown as MetroRegion;
}

describe('6. own work just over a cell border counts in a metro', () => {
  it('opens the land round it, as the browser (which sees both sides) says', () => {
    const w = sharedWorld();
    w.metroLock = new MetroLock([metroOver(['owner'])]);
    const refusal = metroRefusal(w.metroLock.regions[0]);
    // Bob's street is in the next cell: this one knows of it only from what the front sends along with the edit.
    expect(run(w, 'bob', road(0, 0, 0, 200)).text).toBe(refusal);
    w.borderWork = Array.from({ length: 21 }, (_, k) => ({ x: X - 60, y: k * 10, owner: 'bob' }));
    w.plots!.as('bob');
    w.plots!.actorGuest = false;
    const r = applyCommand(w, road(0, 0, 0, 200));
    w.borderWork = [];
    expect(r.ok, r.text).toBe(true);
  });
});

describe('7. a player who builds in any metro is told so', () => {
  it('in the world line\'s welcome, so the browser does not refuse what the server allows', async () => {
    delete process.env.WORLD_MAP;
    const d = tmp('admin');
    const terrain = {
      fetch: (async (input: RequestInfo | URL) => {
        const url = String(input), ring = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
        return new Response(JSON.stringify(/ne_10m/.test(url) ? { features: /lakes/.test(url) ? [] : [{ geometry: { type: 'Polygon', coordinates: [ring] } }] } : { elements: [] }));
      }) as typeof fetch,
      sleep: async () => {},
    };
    const f: Front = await startFront({ port: 0, dataDir: d, energy: new Energy(true), shutdownMs: 15000, idleMs: 60_000, terrain });
    const welcome = async (ip: string) => {
      const g = (await (await fetch(`http://127.0.0.1:${f.port}/api/guest`, { method: 'POST', body: '{}', headers: { 'X-Forwarded-For': ip } })).json()) as { token: string; id: string };
      const ws = new WebSocket(`ws://127.0.0.1:${f.port}/?world`);
      const m = await new Promise<Extract<FromServer, { type: 'welcome' }>>((resolve) => {
        ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', token: g.token })));
        ws.on('message', (data, binary) => { if (binary) return; const x = JSON.parse(String(data)) as FromServer; if (x.type === 'welcome') resolve(x); });
      });
      ws.close();
      return { id: g.id, m };
    };
    const was = process.env.ADMIN_PLAYERS;
    try {
      const plain = await welcome('10.0.9.1');
      expect(plain.m.metroAdmin).toBeUndefined();
      process.env.ADMIN_PLAYERS = `someone,${plain.id}`;
      const again = await welcome('10.0.9.1');
      expect(again.m.metroAdmin).toBeUndefined(); // (another guest: not on the list)
      const g = (await (await fetch(`http://127.0.0.1:${f.port}/api/guest`, { method: 'POST', body: '{}', headers: { 'X-Forwarded-For': '10.0.9.3' } })).json()) as { token: string; id: string };
      process.env.ADMIN_PLAYERS = g.id;
      const ws = new WebSocket(`ws://127.0.0.1:${f.port}/?world`);
      const m = await new Promise<Extract<FromServer, { type: 'welcome' }>>((resolve) => {
        ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', token: g.token })));
        ws.on('message', (data, binary) => { if (binary) return; const x = JSON.parse(String(data)) as FromServer; if (x.type === 'welcome') resolve(x); });
      });
      ws.close();
      expect(m.metroAdmin).toBe(true);
    } finally {
      if (was === undefined) delete process.env.ADMIN_PLAYERS; else process.env.ADMIN_PLAYERS = was;
      await f.shutdown();
      fs.rmSync(d, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('7b. the browser\'s metro check lets a metro admin build', () => {
  it('as the server does', () => {
    const lock = new MetroLock([metroOver(['owner'])], (p) => p, new Set(['admin']));
    expect(lock.barring([at(0, 0)], 'admin')).toBeNull();
    expect(lock.barring([at(0, 0)], 'bob')).not.toBeNull();
  });
});

describe('8. a tap near a border goes to the cell of what was tapped', () => {
  it('names the road\'s cell, and that cell takes a tap a few metres over its border', () => {
    const w = sharedWorld();
    run(w, 'ann', road(0, 0, 0, 300));
    // (the border between two cells at x = X + 20: the road's cell is "west", the tap 25 m east of the road is in "east")
    const nameAt = (p: V2) => (p.x < X + 20 ? 'west' : 'east');
    expect(tapCell(w, { t: 'zone', p: at(25, 150), zone: 'res-low' }, nameAt)).toBe('west');
    expect(tapCell(w, { t: 'zone', p: at(-25, 150), zone: 'res-low' }, nameAt)).toBeUndefined();
    expect(tapCell(w, { t: 'bulldoze', p: at(22, 150) }, nameAt)).toBeUndefined(); // (nothing within reach there)
    expect(tapCell(w, { t: 'bulldoze', p: at(0, 150) }, nameAt)).toBeUndefined(); // (the same cell)

    const c = cell(9, 9), win = windowAt({ x: c.x, y: c.y }), ox = (c.x - win.x) * win.k, oy = (c.y - win.y) * win.k;
    const over = { x: ox + c.half * (win.k / c.k) + 10, y: oy };
    const plain = routeEdit({ t: 'zone', p: over, zone: 'res-low' }, win, null);
    expect('edits' in plain && cellId(plain.edits[0].cell)).toBe(cellId(cell(9, 10)));
    const named = routeEdit({ t: 'zone', p: over, zone: 'res-low' }, win, c);
    expect('edits' in named && cellId(named.edits[0].cell)).toBe(cellId(c));
    // (but not from anywhere: a tap further over than TAP_SLACK, or a command that isn't a tap)
    expect('error' in routeEdit({ t: 'zone', p: { x: over.x + TAP_SLACK * 2, y: oy }, zone: 'res-low' }, win, c)).toBe(true);
    expect('error' in routeEdit({ t: 'place', kind: 'park', p: over }, win, c)).toBe(true);
  });
});

describe('9. one-way on your own street drawn on from someone else\'s', () => {
  it('changes your stretch of it, and leaves theirs', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road(0, 0, 0, 300)).ok).toBe(true);
    expect(run(w, 'bob', road(0, 300, 0, 600)).ok).toBe(true);
    expect(run(w, 'bob', road(-100, 600, 100, 600)).ok).toBe(true); // (a way out at the far end)
    const r = run(w, 'bob', { t: 'oneway', p: at(0, 450) });
    expect(r.ok, r.text).toBe(true);
    expect(segAt(w, at(0, 450))!.oneWay).toBeTruthy();
    expect(segAt(w, at(0, 150))!.oneWay).toBeUndefined();
  });
});

describe('10. clearing your zoning in a metro', () => {
  it('is not looked at as building there', () => {
    expect(commandFootprint({ t: 'zone', p: at(0, 0), zone: null })).toEqual([]);
    expect(commandFootprint({ t: 'zone', p: at(0, 0), zone: 'res-low' })).toEqual([at(0, 0)]);
  });
});

describe('1. in a metro, the side of the map\'s road you zoned is your work', () => {
  it('as are the buildings that grew on it', () => {
    const w = sharedWorld();
    const s = w.net.nearestSeg({ x: -3300, y: 0 }, 6)!.seg;
    expect(s.owner).toBeUndefined();
    expect(workIn(w, null, [w.net.pointAt(s, 0.5)]).some((p) => p.owner === 'ann')).toBe(false);
    s.zoneBy = { r: ['ann', 1] };
    expect(workIn(w, null, [w.net.pointAt(s, 0.5)]).some((p) => p.owner === 'ann')).toBe(true);
    // (a building grown along a road someone zoned, with no owner of its own)
    const b = [...w.buildings.values()].find((o) => !o.owner && o.access && w.net.segs.has(o.access.seg));
    expect(b).toBeDefined();
    const road = w.net.segs.get(b!.access!.seg)!;
    road.zoneBy = { [b!.access!.side === 1 ? 'r' : 'l']: ['carol', 1] };
    const c = { x: b!.ox, y: b!.oy };
    const lot = [...lotCorners(b!), centreOf(b!)];
    const mine = workIn(w, null, [c]).filter((p) => p.owner === 'carol');
    expect(lot.every((q) => mine.some((p) => Math.hypot(p.x - q.x, p.y - q.y) < 1e-6))).toBe(true);
  });
});

describe('11. a short link drawn from the end of the map\'s road', () => {
  it('stays the player\'s, not taken into the map\'s road', () => {
    const w = sharedWorld();
    // (laid straight into the network, as the map's own roads are: no owner, and nothing tidied round them)
    w.net.addRoad(straight(at(0, 0), at(0, 300)), 'street', 0);
    w.net.addRoad(straight(at(-100, 306), at(100, 306)), 'street', 0);
    const r = run(w, 'guest-1', road(0, 300, 0, 306));
    expect(r.ok, r.text).toBe(true);
    const link = segAt(w, at(0, 303), 0.5)!;
    expect(link.owner).toBe('guest-1');
    expect(run(w, 'guest-1', { t: 'bulldoze', p: at(0, 303) }).ok).toBe(true);
  });
});

describe('12. your road where someone else\'s crosses it', () => {
  it('a tap on your road inside the junction picks your road', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road(0, 0, 0, 300)).ok).toBe(true);
    expect(run(w, 'bob', road(-150, 150, 150, 150)).ok).toBe(true);
    // (on both surfaces at once, nearer Ann's middle line: hers, whichever was found first)
    for (const p of [at(0, 152), at(0.5, 148), at(-1, 153)]) expect(w.net.nearestSeg(p, 4)!.seg.owner).toBe('ann');
    expect(w.net.nearestSeg(at(2, 150.2), 4)!.seg.owner).toBe('bob');
  });
  it('an avenue drawn over your own street through it is built', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road(0, 0, 0, 300)).ok).toBe(true);
    expect(run(w, 'bob', road(-150, 150, 150, 150)).ok).toBe(true);
    const r = run(w, 'ann', road(0, 0, 0, 300, 'avenue'));
    expect(r.ok, r.text).toBe(true);
    // (and it is still refused along Bob's)
    expect(run(w, 'ann', road(-150, 150, 150, 150, 'avenue')).text).toMatch(/runs along a road someone else built/);
  });
});

describe('13. drawing past the end of someone else\'s road', () => {
  it('leaves their road as it was, so yours stays yours to move', () => {
    const w = sharedWorld();
    expect(run(w, 'bob', road(0, 0, 0, 300)).ok).toBe(true);
    expect(run(w, 'ann', road(-150, 306, 150, 306)).ok).toBe(true);
    const end = w.net.nearestNode(at(0, 300), 1)!;
    expect(w.net.segsAt(end.id)).toHaveLength(1);
    const r = run(w, 'ann', { t: 'move', p: at(-100, 306), d: { x: 0, y: 60 } });
    expect(r.ok, r.text).toBe(true);
  });
  it('still ties up the ends of your own roads, and a guest\'s for a signed-in player', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road(0, 0, 0, 300)).ok).toBe(true);
    expect(run(w, 'ann', road(-150, 306, 150, 306)).ok).toBe(true);
    expect(w.net.nearestNode(at(0, 300), 1)).toBeNull();
  });
});

describe('14. moving your road onto someone else\'s', () => {
  it('is refused, instead of merging it into theirs', () => {
    const w = sharedWorld();
    expect(run(w, 'bob', road(0, 0, 0, 300)).ok).toBe(true);
    expect(run(w, 'ann', road(60, 100, 60, 400)).ok).toBe(true);
    const r = run(w, 'ann', { t: 'move', p: at(60, 250), d: { x: -60, y: 0 } });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/land along a road someone else built/);
    expect(segAt(w, at(60, 250))!.owner).toBe('ann');
    expect(segAt(w, at(0, 150))!.owner).toBe('bob');
  });
});

describe('15. ramps joined onto someone else\'s ramp', () => {
  it('leave the halves of theirs as theirs', () => {
    const w = sharedWorld();
    const [id] = w.net.addRoad(straight(at(0, 0), at(0, 300)), 'ramp', 0);
    w.net.segs.get(id)!.owner = 'bob';
    const before = new Set(w.net.segs.keys());
    const { halves } = cutting(w.net, () => w.net.splitSeg(id, 0.5));
    const pieces = [...w.net.segs.values()].filter((s) => !before.has(s.id));
    expect(pieces).toHaveLength(2);
    for (const s of pieces) { expect(halfOf(halves, s.id, before)).toBe(true); expect(s.owner).toBe('bob'); }
    const [fresh] = w.net.addRoad(straight(at(50, 0), at(50, 300)), 'ramp', 0);
    expect(halfOf(halves, fresh, before)).toBe(false);
    expect(w.net.halves).toBeNull();
  });
});

describe('16. rebuilding your bridge where someone else\'s road carries on from it', () => {
  it('rebuilds your part of the crossing', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road(0, 0, 0, 300)).ok).toBe(true);
    expect(run(w, 'bob', road(0, 300, 0, 600)).ok).toBe(true);
    const mine = segAt(w, at(0, 150))!, theirs = segAt(w, at(0, 450))!;
    w.net.setBridge(mine.id, 'beam');
    w.net.setBridge(theirs.id, 'beam');
    const r = run(w, 'ann', { t: 'restyle', seg: mine.id, style: 'arch' });
    expect(r.ok, r.text).toBe(true);
    expect(mine.bridge).toBe('arch');
    expect(theirs.bridge).toBe('beam');
    expect(run(w, 'ann', { t: 'restyle', seg: theirs.id, style: 'arch' }).ok).toBe(false);
  });
});

describe('17. the red metro wash and friends', () => {
  it('opens the land round a friend\'s work, as the lock does', () => {
    const w = sharedWorld();
    expect(run(w, 'bob', road(0, 0, 0, 300)).ok).toBe(true);
    const region = metroOver(['owner']), work = new WorkNear(workIn(w));
    const cells = (r: MetroRegion) => r.rows.reduce((m, runs) => { let n = m; for (let k = 0; k + 1 < runs.length; k += 2) n += runs[k + 1] - runs[k]; return n; }, 0);
    const alone = withoutOwn(region, 'ann', work, (p) => p, (q) => q);
    const friends = withoutOwn(region, 'ann', work, (p) => p, (q) => q, new Set(['ann', 'bob']));
    expect(cells(alone)).toBe(cells(region));
    expect(cells(friends)).toBeLessThan(cells(region));
  });
});
