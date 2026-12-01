import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { Accounts } from '../server/accounts';
import { Energy } from '../server/energy';
import { startFront, type Front } from '../server/front';
import { Registry, savePath, type ShardEntry } from '../server/registry';
import { straight } from '../src/net/geometry';
import { mergeOwners } from '../src/online/mergeOwner';
import type { FromServer } from '../src/online/protocol';
import type { Building } from '../src/world/buildings';
import { foliageStamps, setFoliage } from '../src/world/foliage';
import { nearestCell } from '../src/world/grid';
import type { MapRecord } from '../src/world/maps';
import { World } from '../src/world/world';

/** A guest signing in to an account (or making one) from the menu brings what they built along. */

const dir = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));

describe('a guest joining an account (Accounts.takeGuest)', () => {
  const setUp = () => {
    const f = path.join(dir('merge-accounts'), 'accounts.json'), a = new Accounts(f);
    const g = a.guest('1.1.1.1'), acct = a.signUp('Rosa', 'a long enough password', '1.1.1.2');
    if (!g.ok || !acct.ok) throw new Error('could not set up');
    return { f, a, g, acct };
  };

  it("takes a live guest's token: the guest and its sessions go, and it is written down whose its work is", () => {
    const { f, a, g, acct } = setUp();
    expect(a.takeGuest(g.token, acct.id)).toEqual({ id: g.id, name: g.name });
    expect(a.has(g.id)).toBe(false);
    expect(a.check(g.token)).toBeNull();
    expect(a.merged()).toEqual([[g.id, acct.id]]);
    // (kept across a restart: a world asleep now learns of it when it wakes)
    expect(new Accounts(f).merged()).toEqual([[g.id, acct.id]]);
  });

  it('never merges the same guest twice', () => {
    const { a, g, acct } = setUp();
    expect(a.takeGuest(g.token, acct.id)).not.toBeNull();
    expect(a.takeGuest(g.token, acct.id)).toBeNull();
    expect(a.merged()).toHaveLength(1);
  });

  it('ignores a token that is not a live guest, a banned guest, and an account that is a guest itself', () => {
    const { a, g, acct } = setUp();
    expect(a.takeGuest('nonsense', acct.id)).toBeNull();
    expect(a.takeGuest('f'.repeat(64), acct.id)).toBeNull();
    expect(a.takeGuest(acct.token, acct.id)).toBeNull(); // (an account's own token: not a guest)
    const other = a.guest('1.1.1.3');
    if (!other.ok) throw new Error('no guest');
    expect(a.takeGuest(g.token, other.id)).toBeNull(); // (into a guest)
    expect(a.takeGuest(g.token, g.id)).toBeNull(); // (into itself)
    a.ban(g.id, 'vandal');
    expect(a.takeGuest(g.token, acct.id)).toBeNull();
    expect(a.has(g.id)).toBe(true);
    expect(a.merged()).toEqual([]);
  });

  it("won't let a new account take over a merged guest's id as a browser player's", () => {
    const { a, g, acct } = setUp();
    a.takeGuest(g.token, acct.id);
    const s = a.signUp('Someone', 'a long enough password', '1.1.1.4', g.id, () => true);
    expect(s.ok && s.id).not.toBe(g.id);
  });
});

describe('City Hall giving a guest to an account (Accounts.giveGuest)', () => {
  const setUp = () => {
    const f = path.join(dir('give-accounts'), 'accounts.json'), a = new Accounts(f);
    const g = a.guest('1.1.2.1'), acct = a.signUp('Marta', 'a long enough password', '1.1.2.2');
    if (!g.ok || !acct.ok) throw new Error('could not set up');
    return { f, a, g, acct };
  };

  it("needs no token: the guest and its sessions go, and it is written down whose its work is", () => {
    const { f, a, g, acct } = setUp();
    expect(a.giveGuest(g.id, acct.id)).toEqual({ id: g.id, name: g.name });
    expect(a.has(g.id)).toBe(false);
    expect(a.check(g.token)).toBeNull();
    expect(new Accounts(f).merged()).toEqual([[g.id, acct.id]]);
    expect(typeof a.giveGuest(g.id, acct.id)).toBe('string'); // (never twice)
  });

  it('finds the account by name as well as by id', () => {
    const { a, acct } = setUp();
    expect(a.idOf('marta')).toBe(acct.id);
    expect(a.idOf(acct.id)).toBe(acct.id);
    expect(a.idOf('nobody')).toBeUndefined();
  });

  it('takes a guest forgotten after a month unused: its work is still on the map under its id', () => {
    const { f, a, g, acct } = setUp();
    expect(a.forgetGuests(Date.now() + 40 * 86400_000)).toBe(1);
    expect(a.giveGuest(g.id, acct.id)).toMatchObject({ id: g.id });
    expect(new Accounts(f).merged()).toEqual([[g.id, acct.id]]);
  });

  it('refuses an account as the guest, a guest as the account, itself, a banned guest and an unknown id', () => {
    const { a, g, acct } = setUp();
    const other = a.guest('1.1.2.3');
    if (!other.ok) throw new Error('no guest');
    expect(typeof a.giveGuest(acct.id, acct.id)).toBe('string');
    expect(typeof a.giveGuest(acct.id, g.id)).toBe('string');
    expect(typeof a.giveGuest(g.id, other.id)).toBe('string');
    expect(typeof a.giveGuest('no-such-id', acct.id)).toBe('string');
    expect(typeof a.giveGuest(g.id, 'no-such-id')).toBe('string');
    a.ban(g.id, 'vandal');
    expect(typeof a.giveGuest(g.id, acct.id)).toBe('string');
    expect(a.merged()).toEqual([]);
  });
});

describe('moving the ownership in a world (mergeOwners)', () => {
  it("moves every mark of the guest's to the account, and leaves everyone else's alone", () => {
    const w = new World();
    const mine = w.net.addRoad(straight({ x: 0, y: 0 }, { x: 200, y: 0 }), 'street', 1)[0];
    const theirs = w.net.addRoad(straight({ x: 0, y: 300 }, { x: 200, y: 300 }), 'street', 1)[0];
    w.net.segs.get(mine)!.owner = 'guest';
    w.net.segs.get(mine)!.zoneBy = { l: ['guest', 1], r: ['bob', 2] };
    w.net.segs.get(theirs)!.owner = 'bob';
    w.buildings.set(1, { id: 1, owner: 'guest' } as Building);
    w.buildings.set(2, { id: 2, owner: 'acct' } as Building);
    w.routes.push({ id: 1, name: 'Route 1', color: '#000', stops: [], buses: 1, owner: 'guest' });
    w.districts.create('guest');
    setFoliage([{ x: 0, y: 0, r: 10, kind: 'woods', d: 1, by: 'guest' }, { x: 9, y: 9, r: 10, kind: 'woods', d: 1, by: 'bob' }] as Parameters<typeof setFoliage>[0]);
    w.goals.load([['guest', { tier: 3, request: null, done: 5 }], ['acct', { tier: 1, request: null, done: 0 }]]);

    const m = mergeOwners(w, new Map([['guest', 'acct']]));
    expect(m).toMatchObject({ roads: 1, zones: 1, buildings: 1, lines: 1, districts: 1, stamps: 1 });
    expect(w.net.segs.get(mine)!.owner).toBe('acct');
    expect(w.net.segs.get(mine)!.zoneBy).toEqual({ l: ['acct', 1], r: ['bob', 2] });
    expect(w.net.segs.get(theirs)!.owner).toBe('bob');
    expect([...w.buildings.values()].map((b) => b.owner)).toEqual(['acct', 'acct']);
    expect(w.routes[0].owner).toBe('acct');
    expect(w.districts.list[0].owner).toBe('acct');
    expect(foliageStamps().map((s) => s.by)).toEqual(['acct', 'bob']);
    // (the account keeps its own progress: the guest's is dropped)
    expect(w.goals.tierOf('acct')).toBe(1);
    expect(w.goals.save().map(([id]) => id)).toEqual(['acct']);
    // Again: nothing left to move.
    expect(mergeOwners(w, new Map([['guest', 'acct']]))).toMatchObject({ roads: 0, buildings: 0 });
    setFoliage([]);
  });
});

// ---- end to end: a real front, two cities, one awake and one asleep when the guest signs in

const map = (id: string, lat: number, lon: number): MapRecord => ({ id, name: id.toUpperCase(), origin: nearestCell({ lat, lon }), onGlobe: true, scale: 1, half: 25000, downtown: { x: 0, y: 0 }, rings: { core: 300, inner: 800 }, water: `${id}-water`, shared: 'none', sea: 'none' });
const A = map('mergea', 10, 10), B = map('mergeb', -20, 40);

class Browser {
  got: FromServer[] = [];
  ws: WebSocket;
  closed: Promise<void>;
  constructor(port: number, token: string, shard: string) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/?shard=${shard}`);
    this.closed = new Promise((r) => this.ws.on('close', () => r()));
    this.ws.on('open', () => this.ws.send(JSON.stringify({ type: 'hello', token })));
    this.ws.on('error', () => {});
    this.ws.on('message', (data, binary) => { if (!binary) this.got.push(JSON.parse(String(data)) as FromServer); });
  }
  async until<T extends FromServer['type']>(type: T, from = 0): Promise<Extract<FromServer, { type: T }>> {
    for (let k = 0; k < 400; k++) {
      const m = this.got.slice(from).find((x) => x.type === type);
      if (m) return m as Extract<FromServer, { type: T }>;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`no ${type}`);
  }
  async command(cmd: object): Promise<{ ok: boolean; text: string }> {
    const n = this.got.length;
    this.ws.send(JSON.stringify({ type: 'cmd', cmd }));
    return this.until('result', n);
  }
}
const road = (x: number, y: number) => ({ t: 'road', type: 'street', level: 0, bridge: 'auto', c: { p0: { x, y }, p1: { x: x + 60, y }, p2: { x: x + 120, y }, p3: { x: x + 180, y } } });

describe('signing in from a guest, on a real server', () => {
  let d: string, front: Front, api: string;
  const open: Browser[] = [];
  const post = async (what: string, body: object, from: string) => (await (await fetch(`${api}/api/${what}`, { method: 'POST', headers: { 'X-Forwarded-For': from }, body: JSON.stringify(body) })).json()) as { ok: boolean; token: string; id: string; error?: string; merged?: { roads: number; buildings: number; lines: number; places: number } };
  const owners = async (shard: string) => {
    const s = JSON.parse(await front.shards.get(shard)!.call<string>('saveFile')) as { save: { net: { segs: { owner?: string }[] } } };
    return s.save.net.segs.map((g) => g.owner);
  };
  const until = async (ok: () => boolean) => { for (let k = 0; k < 600 && !ok(); k++) await new Promise((r) => setTimeout(r, 50)); expect(ok()).toBe(true); };

  beforeAll(async () => {
    d = dir('merge-front');
    const r = new Registry(d);
    for (const m of [A, B]) {
      const e: ShardEntry = { id: m.id, name: m.name, map: m, save: savePath(m.id), terrain: `shards/${m.id}/terrain.json` };
      fs.mkdirSync(path.join(d, 'shards', m.id), { recursive: true });
      const dd = 0.4, o = m.origin;
      fs.writeFileSync(path.join(d, e.terrain!), JSON.stringify({ map: m, outlines: { land: [[[o.lon - dd, o.lat - dd], [o.lon + dd, o.lat - dd], [o.lon + dd, o.lat + dd], [o.lon - dd, o.lat + dd]]], lakes: [] }, sea: false }));
      r.add(e);
    }
    front = await startFront({ port: 0, dataDir: d, energy: new Energy(true), shutdownMs: 15000, awake: true });
    api = `http://127.0.0.1:${front.port}`;
    for (const s of front.shards.values()) await until(() => s.state === 'ready');
  }, 60000);

  afterAll(async () => {
    for (const b of open) b.ws.terminate();
    await front.shutdown();
    fs.rmSync(d, { recursive: true, force: true });
  }, 30000);

  it("moves the guest's roads to the account, in a city awake and in one asleep, once", async () => {
    const acct = await post('signup', { name: 'Builder', password: 'a long enough password' }, '10.9.0.1');
    expect(acct.ok).toBe(true);
    const g = await post('guest', {}, '10.9.0.2');
    // The guest builds in both cities; then the second goes to sleep.
    const inA = new Browser(front.port, g.token, A.id), inB = new Browser(front.port, g.token, B.id);
    open.push(inA, inB);
    await inA.until('world'); await inB.until('world');
    expect((await inA.command(road(100, 100))).ok).toBe(true);
    expect((await inB.command(road(100, 100))).ok).toBe(true);
    inB.ws.close();
    await front.shards.get(B.id)!.sleep(15000);
    expect(front.shards.get(B.id)!.state).toBe('asleep');

    // A wrong password moves nothing, and the guest stays.
    expect((await post('signin', { name: 'Builder', password: 'not the password', guest: g.token }, '10.9.0.3')).ok).toBe(false);
    expect(await owners(A.id)).toContain(g.id);

    const r = await post('signin', { name: 'Builder', password: 'a long enough password', guest: g.token }, '10.9.0.3');
    expect(r.ok).toBe(true);
    expect(r.id).toBe(acct.id);
    expect(r.merged?.roads).toBeGreaterThan(0);
    await inA.closed; // (the guest is put off the server)
    const a = await owners(A.id);
    expect(a).not.toContain(g.id);
    expect(a).toContain(acct.id);

    // The city asleep moves them as it wakes.
    const b = front.shards.get(B.id)!;
    b.wake();
    await until(() => b.state === 'ready');
    const bOwners = await owners(B.id);
    expect(bOwners).not.toContain(g.id);
    expect(bOwners).toContain(acct.id);

    // The same guest token again: nothing to move, and the sign-in goes ahead as ever.
    const again = await post('signin', { name: 'Builder', password: 'a long enough password', guest: g.token }, '10.9.0.4');
    expect(again.ok).toBe(true);
    expect(again.merged).toBeUndefined();
  }, 60000);

  it('makes a new account with the guest\'s work, and never merges an account into another', async () => {
    const g = await post('guest', {}, '10.9.1.1');
    const inA = new Browser(front.port, g.token, A.id);
    open.push(inA);
    await inA.until('world');
    expect((await inA.command(road(100, 600))).ok).toBe(true);
    const made = await post('signup', { name: 'Newcomer', password: 'a long enough password', guest: g.token }, '10.9.1.2');
    expect(made.ok).toBe(true);
    expect(made.merged?.roads).toBeGreaterThan(0);
    expect(await owners(A.id)).not.toContain(g.id);
    // (an account's own token sent as a guest's: ignored)
    const other = await post('signin', { name: 'Builder', password: 'a long enough password', guest: made.token }, '10.9.1.3');
    expect(other.ok).toBe(true);
    expect(other.merged).toBeUndefined();
    expect(await owners(A.id)).toContain(made.id);
    // The city awake was told the new account is signed in, not a guest: another signed-in player may not clear its work away
    // (docs/permissions-audit.md 4: a sign-up bringing a guest's work never said so, and the new account went on being a guest there).
    const builder = new Browser(front.port, other.token, A.id);
    open.push(builder);
    await builder.until('world');
    const cleared = await builder.command({ t: 'bulldoze', p: { x: 190, y: 600 } });
    expect(cleared.ok).toBe(false);
    expect(await owners(A.id)).toContain(made.id);
  }, 60000);

  it("gives a guest whose browser is gone to an account, from City Hall", async () => {
    const acct = await post('signup', { name: 'Owner', password: 'a long enough password' }, '10.9.2.1');
    const g = await post('guest', {}, '10.9.2.2');
    const inA = new Browser(front.port, g.token, A.id);
    open.push(inA);
    await inA.until('world');
    expect((await inA.command(road(100, 1100))).ok).toBe(true);
    const act = async (body: object) => (await (await fetch(`${api}/api/admin/do`, { method: 'POST', body: JSON.stringify(body) })).json()) as { ok: boolean; text: string };
    // (an account is not a guest to give away)
    expect((await act({ act: 'merge-player', id: acct.id, to: 'Builder' })).ok).toBe(false);
    const r = await act({ act: 'merge-player', id: g.id, value: 'owner' });
    expect(r.ok).toBe(true);
    expect(r.text).toContain("is Owner's now");
    await inA.closed; // (the guest is put off the server)
    const a = await owners(A.id);
    expect(a).not.toContain(g.id);
    expect(a).toContain(acct.id);
    expect((await act({ act: 'merge-player', id: g.id, to: acct.id })).ok).toBe(false); // (once)
  }, 60000);
});
