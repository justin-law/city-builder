import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Accounts } from '../server/accounts';
import { peopleRules } from '../server/people';
import { straight, type V2 } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { mergeGuests } from '../src/online/planeConnection';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/** Who may knock down whose work: signed in, a guest's; never another signed-in player's; a guest, only their own. */

describe('who counts as a guest in a world', () => {
  it('is anyone but those signed up, with an account or not', () => {
    const p = peopleRules({ signedIn: ['ann'], banned: [] });
    expect(p.isGuest('ann')).toBe(false);
    expect(p.isGuest('guest-1')).toBe(true);
    expect(p.isGuest('an-id-with-no-account-any-more')).toBe(true);
  });
  it('follows a guest becoming an account, and a new account', () => {
    const p = peopleRules({ signedIn: [], banned: [] });
    expect(p.isGuest('g')).toBe(true);
    p.upgraded('g');
    expect(p.isGuest('g')).toBe(false);
    p.person('new', false);
    expect(p.isGuest('new')).toBe(false);
    p.person('other', true);
    expect(p.isGuest('other')).toBe(true);
  });
  it('keeps bans apart', () => {
    const p = peopleRules({ signedIn: ['ann'], banned: ['bob'] });
    expect(p.isBanned('bob')).toBe(true);
    p.person('bob', undefined, false);
    expect(p.isBanned('bob')).toBe(false);
    expect(p.isGuest('ann')).toBe(false);
  });
});

describe('what the accounts file says', () => {
  const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'guests-'));
  it('counts an account with no password as a guest, from before they were marked', () => {
    const f = path.join(dir(), 'accounts.json');
    fs.writeFileSync(f, JSON.stringify({ accounts: [{ id: 'old', name: 'Guest 2077', salt: '', hash: '', created: Date.now(), seen: Date.now() }, { id: 'real', name: 'Real', salt: 's', hash: 'h', created: Date.now() }], sessions: [] }));
    const a = new Accounts(f);
    expect(a.isGuest('old')).toBe(true);
    expect(a.isGuest('real')).toBe(false);
    expect(a.list().filter((x) => !x.guest).map((x) => x.id)).toEqual(['real']);
  });
  describe('an account still called what a guest is called, with a password or not', () => {
    const before = Date.UTC(2026, 9, 16), token = 'a'.repeat(64);
    const file = () => {
      const f = path.join(dir(), 'accounts.json');
      fs.writeFileSync(f, JSON.stringify({
        accounts: [
          { id: 'old', name: 'Guest 2077', salt: 's', hash: 'h', created: before, seen: Date.now() },
          { id: 'named', name: 'Ann', salt: 's', hash: 'h', created: before },
          { id: 'since', name: 'Guest 1234', salt: 's', hash: 'h', created: Date.now() },
          { id: 'nearly', name: 'Guest 12345', salt: 's', hash: 'h', created: before },
        ],
        sessions: [[crypto.createHash('sha256').update(token).digest('hex'), 'old', Date.now() + 86400_000]],
      }));
      return f;
    };
    it('is a guest, and only that', () => {
      const a = new Accounts(file());
      expect(a.isGuest('old')).toBe(true);
      expect(a.isGuest('since')).toBe(true);
      for (const id of ['named', 'nearly']) expect(a.isGuest(id)).toBe(false);
      expect(a.list().filter((x) => !x.guest).map((x) => x.id)).toEqual(['named', 'nearly']);
    });
    it('can still become an account, and stays one', () => {
      const f = file(), a = new Accounts(f);
      expect(a.check(token)?.guest).toBe(true);
      const u = a.upgrade(token, 'Rosa', 'a long enough password', '1.2.3.4');
      if (!u.ok) throw new Error(u.error);
      expect(u.id).toBe('old');
      a.flush();
      expect(new Accounts(f).isGuest('old')).toBe(false);
    });
  });
  it('keeps the form of a guest\'s name for guests', () => {
    const a = new Accounts(path.join(dir(), 'accounts.json'));
    expect(a.signUp('Guest 2077', 'a long enough password', '1.2.3.4').ok).toBe(false);
    expect(a.signUp('Guest Star', 'a long enough password', '1.2.3.5').ok).toBe(true);
    expect(a.guest('1.2.3.6').ok).toBe(true);
  });
  it('counts an id it has never heard of as a guest\'s', () => {
    const a = new Accounts(path.join(dir(), 'none.json'));
    expect(a.isGuest('whoever')).toBe(true);
  });
  it('still knows an account is one, once signed up', () => {
    const a = new Accounts(path.join(dir(), 'accounts.json')), r = a.signUp('Somebody', 'a long enough password', '1.2.3.4');
    if (!r.ok) throw new Error(r.error);
    expect(a.isGuest(r.id)).toBe(false);
  });
});

describe('a browser with several cells in view', () => {
  it('knows the guests of all of them: one cell\'s list doesn\'t replace another\'s', () => {
    const cells = [new Set(['a', 'b']), new Set<string>(['c'])];
    expect(mergeGuests(cells)).toEqual(expect.arrayContaining(['a', 'b', 'c']));
    expect(mergeGuests(cells).length).toBe(3);
    expect(mergeGuests([new Set(['a']), new Set(['a'])])).toEqual(['a']);
  });
});

function sharedWorld(guests: string[]): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  w.plots!.isGuest = (id) => guests.includes(id);
  return w;
}
function run(w: World, player: string, cmd: Command, guest: boolean) {
  w.plots!.as(player);
  w.plots!.actorGuest = guest;
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}
const X = -3400, Y = 900;
const pt = (x: number, y: number): V2 => ({ x, y });
const road = (type: 'avenue' | 'highway', a: V2, b: V2): Command => ({ t: 'road', c: straight(a, b), type, level: 0, bridge: 'auto' });

/** A raised highway and an avenue under it, with parks all along the avenue near the crossing, the avenue and the parks made by `owner`. */
function crossing(owner: string, guests: string[], ownerGuest: boolean) {
  const w = sharedWorld(guests);
  for (let x = X - 800; x < X + 800; x += 400) expect(run(w, 'hwy', { t: 'road', c: straight(pt(x, Y), pt(x + 400, Y)), type: 'highway', level: 1, bridge: 'auto' }, false).ok).toBe(true);
  for (let y = Y - 800; y < Y + 800; y += 400) expect(run(w, owner, road('avenue', pt(X, y), pt(X, y + 400)), ownerGuest).ok).toBe(true);
  for (const side of [1, -1]) for (let d = 70; d <= 420; d += 90) for (const s of [1, -1]) run(w, owner, { t: 'place', kind: 'park', p: pt(X + side * 60, Y + s * d) }, ownerGuest);
  expect([...w.buildings.values()].filter((o) => o.owner === owner).length).toBeGreaterThan(3);
  return w;
}
const connect: Command = { t: 'connect', picks: [pt(X - 400, Y), pt(X, Y + 350)], loops: false, scale: 1, lanes: 1 };
const parks = (w: World, owner: string) => [...w.buildings.values()].filter((o) => o.owner === owner).length;

describe('connecting a highway to an avenue, with buildings in the way', () => {
  it('goes through a guest\'s, for someone signed in', () => {
    const w = crossing('guest-1', ['guest-1'], true), before = parks(w, 'guest-1'), r = run(w, 'ann', connect, false);
    expect(r.ok, r.text).toBe(true);
    expect(parks(w, 'guest-1')).toBeLessThan(before);
  });
  it('goes through those of an id nobody can sign in to any more, for someone signed in', () => {
    const rules = peopleRules({ signedIn: ['ann', 'hwy'], banned: [] }), w = crossing('gone', [], true);
    w.plots!.isGuest = rules.isGuest;
    const before = parks(w, 'gone'), r = run(w, 'ann', connect, false);
    expect(r.ok, r.text).toBe(true);
    expect(parks(w, 'gone')).toBeLessThan(before);
  });
  it('does not go through another signed-in player\'s', () => {
    const w = crossing('bob', [], false), before = parks(w, 'bob'), r = run(w, 'ann', connect, false);
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/signed-in player/);
    expect(parks(w, 'bob')).toBe(before);
  });
  it('does not go through a signed-in player\'s for a guest', () => {
    const w = crossing('bob', ['guest-2'], false), before = parks(w, 'bob'), r = run(w, 'guest-2', connect, true);
    expect(r.ok).toBe(false);
    expect(parks(w, 'bob')).toBe(before);
  });
  it('does not go through another guest\'s for a guest', () => {
    const w = crossing('guest-1', ['guest-1', 'guest-2'], true), before = parks(w, 'guest-1'), r = run(w, 'guest-2', connect, true);
    expect(r.ok).toBe(false);
    expect(parks(w, 'guest-1')).toBe(before);
  });
});

describe('the bulldozer, by the same rule', () => {
  const street = (x: number): Command => ({ t: 'road', c: straight(pt(x, Y), pt(x + 200, Y)), type: 'street', level: 0, bridge: 'auto' });
  it('takes a guest\'s road, signed in; not a signed-in player\'s; a guest takes neither', () => {
    const w = sharedWorld(['guest-1', 'guest-2']);
    expect(run(w, 'guest-1', street(X), true).ok).toBe(true);
    expect(run(w, 'bob', street(X + 400), false).ok).toBe(true);
    const at = (x: number): Command => ({ t: 'bulldoze', p: pt(x + 100, Y) });
    expect(run(w, 'guest-2', at(X), true).ok).toBe(false);
    expect(run(w, 'guest-2', at(X + 400), true).ok).toBe(false);
    expect(run(w, 'ann', at(X + 400), false).ok).toBe(false);
    expect(run(w, 'ann', at(X), false).ok).toBe(true);
  });
});
