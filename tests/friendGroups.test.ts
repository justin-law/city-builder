import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { clientRules, mayClearRoad, ownsBuilding, ownWork } from '../src/online/shared';
import { MetroLock, solidRegion, type MetroRegion } from '../src/world/metroLock';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';
import { zoneOf } from '../src/world/zoning';
import { cleanCode, GROUP_CODE, GROUP_MAX, Groups } from '../server/groups';
import { peopleRules } from '../server/people';

/** What the server does with a command from a player (as sharedWorld.test.ts). */
function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  w.plots!.actorGuest = w.plots!.isGuest(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}
const road = (x0: number, y0: number, x1: number, y1: number, type: 'street' | 'avenue' = 'street'): Command => ({ t: 'road', c: straight({ x: x0, y: y0 }, { x: x1, y: y1 }), type, level: 0, bridge: 'auto' });

/** A shared world whose rules know these friend groups (as a city hears of them from the front). */
function sharedWorld(groups: Groups): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  w.plots!.mates = (id) => groups.matesOf(id);
  return w;
}

describe('friend groups: the rules', () => {
  it('lets a groupmate bulldoze and change a friend\'s road and building, and nobody else', () => {
    const g = new Groups();
    const w = sharedWorld(g);
    expect(run(w, 'ann', road(-3750, 0, -3750, 300)).ok).toBe(true);
    const before = new Set(w.buildings.keys());
    expect(run(w, 'ann', { t: 'place', kind: 'park', p: { x: -3725, y: 150 } }).ok).toBe(true);
    const park = [...w.buildings.values()].find((b) => !before.has(b.id))!;
    const parkAt = { x: park.ox + park.vx * park.d / 2, y: park.oy + park.vy * park.d / 2 };

    // Not friends yet: Bob can't touch any of it.
    expect(run(w, 'bob', { t: 'lanes', p: { x: -3750, y: 100 }, d: 1 }).text).toMatch(/Only the player who built/);
    expect(run(w, 'bob', { t: 'bulldoze', p: parkAt }).text).toMatch(/Someone else made that/);

    // Ann starts a group; Bob joins with the code.
    const made = g.create('ann', 'Builders');
    expect(made.ok).toBe(true);
    const code = made.ok ? made.group!.code : '';
    expect(g.join('bob', code.toLowerCase().replace(/(...)/, '$1-')).ok).toBe(true); // (as typed: lower case, a dash)
    expect(ownWork(w, 'ann', 'bob')).toBe(true);
    expect(ownsBuilding(w, park, 'bob')).toBe(true);

    // Bob may now change Ann's street, zone it, and bulldoze her park; what he makes is still his.
    expect(run(w, 'bob', { t: 'lanes', p: { x: -3750, y: 100 }, d: 1 }).ok).toBe(true);
    expect(run(w, 'bob', { t: 'zone', p: { x: -3765, y: 60 }, zone: 'res-low' }).ok).toBe(true);
    const street = w.net.nearestSeg({ x: -3750, y: 60 }, 4)!.seg;
    expect(zoneOf(street, 1) ?? zoneOf(street, -1)).toBe('res-low');
    expect(street.owner).toBe('ann');
    expect(run(w, 'bob', { t: 'bulldoze', p: parkAt }).ok).toBe(true);
    expect(w.buildings.has(park.id)).toBe(false);
    expect(run(w, 'bob', road(-3750, 300, -3600, 300)).ok).toBe(true);
    expect(w.net.nearestSeg({ x: -3650, y: 300 }, 4)!.seg.owner).toBe('bob');

    // Carol, in no group, still may not.
    expect(run(w, 'carol', { t: 'lanes', p: { x: -3750, y: 100 }, d: 1 }).text).toMatch(/Only the player who built/);
    expect(run(w, 'carol', { t: 'bulldoze', p: { x: -3650, y: 300 } }).text).toMatch(/Someone else built that road/);

    // Ann can take Bob's road away, as her own.
    expect(run(w, 'ann', { t: 'bulldoze', p: { x: -3650, y: 300 } }).ok).toBe(true);

    // Leaving revokes it: Bob is back to his own work only.
    expect(g.leave('bob').ok).toBe(true);
    expect(run(w, 'bob', { t: 'lanes', p: { x: -3750, y: 100 }, d: 1 }).text).toMatch(/Only the player who built/);
    expect(run(w, 'bob', { t: 'bulldoze', p: { x: -3750, y: 150 } }).text).toMatch(/Someone else built that road/);
    expect(ownWork(w, 'ann', 'bob')).toBe(false);
  });

  it('answers the browser from its own group (clientRules), for the previews', () => {
    const w = new World(); // (no Plots asked: the browser's rules)
    const plots = w.plots;
    w.plots = undefined as never;
    try {
      expect(mayClearRoad(w, 'ann', 'bob')).toBe(false);
      clientRules.friends = new Set(['ann', 'bob']);
      expect(mayClearRoad(w, 'ann', 'bob')).toBe(true);
      expect(ownWork(w, 'carol', 'bob')).toBe(false);
    } finally {
      clientRules.friends = new Set();
      w.plots = plots;
    }
  });

  it('opens a groupmate\'s metro as their own', () => {
    const r: MetroRegion = { key: 'a', name: 'Annville', owners: ['ann'], by: ['Ann'], ...solidRegion([[0, 0, 1000, 0, 1000, 1000, 0, 1000]])! };
    const g = new Groups();
    const lock = new MetroLock([r], undefined, undefined, (id) => g.matesOf(id));
    expect(lock.barring([{ x: 500, y: 500 }], 'bob')).toBe(r);
    const c = g.create('ann', 'Annville crew');
    g.join('bob', c.ok ? c.group!.code : '');
    expect(lock.barring([{ x: 500, y: 500 }], 'bob')).toBe(null);
    expect(lock.barring([{ x: 500, y: 500 }], 'carol')).toBe(r);
  });
});

describe('friend groups: the groups', () => {
  it('makes codes of letters that cannot be mistaken, and joins by them however typed', () => {
    const g = new Groups();
    const r = g.create('ann', '  The   Builders ');
    expect(r.ok && r.group!.name).toBe('The Builders');
    const code = r.ok ? r.group!.code : '';
    expect(code).toHaveLength(GROUP_CODE.length);
    expect([...code].every((ch) => GROUP_CODE.letters.includes(ch))).toBe(true);
    expect(code).not.toMatch(/[01OI]/);
    expect(cleanCode(` ${code.slice(0, 3).toLowerCase()} - ${code.slice(3)} `)).toBe(code);
    expect(g.join('bob', 'ZZZZZZ').ok).toBe(false);
    expect(g.join('bob', code).ok).toBe(true);
    expect(g.of('bob')?.name).toBe('The Builders');
    expect([...g.matesOf('bob')].sort()).toEqual(['ann', 'bob']);
  });

  it('checks names, and one group at a time', () => {
    const g = new Groups();
    expect(g.create('ann', '   ').ok).toBe(false);
    expect(g.create('ann', 'x'.repeat(25)).ok).toBe(false);
    expect(g.create('ann', 42).ok).toBe(false);
    const a = g.create('ann', 'Ann\'s');
    const b = g.create('bob', 'Bob\'s');
    expect(g.create('ann', 'Another').text).toMatch(/leave it first/);
    expect(g.join('ann', b.ok ? b.group!.code : '').text).toMatch(/leave it first/);
    expect(g.join('carol', a.ok ? a.group!.code : '').ok).toBe(true);
    expect(g.count).toBe(2);
  });

  it('holds up to GROUP_MAX', () => {
    const g = new Groups();
    const r = g.create('p0', 'Big');
    const code = r.ok ? r.group!.code : '';
    for (let k = 1; k < GROUP_MAX; k++) expect(g.join(`p${k}`, code).ok).toBe(true);
    expect(g.of('p0')!.members).toHaveLength(GROUP_MAX);
    const full = g.join('late', code);
    expect(full.ok).toBe(false);
    expect(full.text).toMatch(/full/);
    expect(g.of('late')).toBeUndefined();
  });

  it('lets only the owner remove members and change the code, and passes it on when they leave', () => {
    const g = new Groups();
    const r = g.create('ann', 'Crew');
    const code = r.ok ? r.group!.code : '';
    g.join('bob', code);
    g.join('carol', code);
    expect(g.kick('bob', 'carol').text).toMatch(/Only the group's owner/);
    expect(g.recode('bob').ok).toBe(false);
    expect(g.kick('ann', 'ann').ok).toBe(false);
    const kicked = g.kick('ann', 'carol');
    expect(kicked.ok).toBe(true);
    expect(kicked.ok && kicked.touched.sort()).toEqual(['ann', 'bob', 'carol']);
    expect(g.of('carol')).toBeUndefined();
    expect(g.matesOf('carol').size).toBe(0);
    // A new code: the old one stops working.
    const re = g.recode('ann');
    expect(re.ok).toBe(true);
    expect(g.join('dave', code).ok).toBe(false);
    expect(g.join('dave', re.ok ? re.group!.code : '').ok).toBe(true);
    // The owner leaves: the longest in it (Bob, before Dave) has it now.
    expect(g.leave('ann').ok).toBe(true);
    expect(g.of('bob')!.owner).toBe('bob');
    expect(g.of('bob')!.members).toEqual(['bob', 'dave']);
    // The last to leave ends it.
    g.leave('bob');
    g.leave('dave');
    expect(g.count).toBe(0);
    expect(g.leave('dave').ok).toBe(false);
  });

  it('slows down guessing at codes', () => {
    const g = new Groups();
    const r = g.create('ann', 'Crew');
    for (let k = 0; k < 10; k++) g.join('eve', 'AAAAAA', 1000);
    expect(g.join('eve', r.ok ? r.group!.code : '', 2000).text).toMatch(/Too many tries/);
    expect(g.join('eve', r.ok ? r.group!.code : '', 70_000).ok).toBe(true);
  });

  it('moves a guest\'s place to the account they joined', () => {
    const g = new Groups();
    const r = g.create('guest-1', 'Crew');
    g.join('bob', r.ok ? r.group!.code : '');
    g.merged('guest-1', 'acct-1');
    expect(g.of('acct-1')!.owner).toBe('acct-1');
    expect(g.of('guest-1')).toBeUndefined();
    expect([...g.matesOf('bob')].sort()).toEqual(['acct-1', 'bob']);
  });

  it('keeps the groups across a restart, and a city learns them from the front', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'groups-'));
    const file = path.join(dir, 'groups.json');
    const g = new Groups(file);
    let told = 0;
    g.onChange = () => told++;
    const r = g.create('ann', 'Crew');
    g.join('bob', r.ok ? r.group!.code : '');
    expect(told).toBe(2);
    g.flush();
    const again = new Groups(file);
    expect(again.of('bob')?.name).toBe('Crew');
    expect(again.of('bob')?.code).toBe(r.ok ? r.group!.code : '');
    // (a city: from the front's People, and the 'groups' message)
    const rules = peopleRules({ signedIn: ['ann', 'bob'], banned: [], groups: again.lists() });
    expect(rules.mates('ann').has('bob')).toBe(true);
    expect(rules.mates('carol').size).toBe(0);
    again.leave('bob');
    rules.groups(again.lists());
    expect(rules.mates('ann').has('bob')).toBe(false);
    // (a save from before there were groups: none)
    fs.writeFileSync(file, '{}');
    expect(new Groups(file).count).toBe(0);
  });
});
