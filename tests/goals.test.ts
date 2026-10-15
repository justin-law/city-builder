import { centreOf } from '../src/world/buildings';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Accounts } from '../server/accounts';
import { Backups } from '../server/backups';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { TIERS } from '../src/world/goals';
import { buildRegion } from '../src/world/region';
import { fromSave, migrate, SAVE_VERSION, toSave, type SaveData } from '../src/world/save';
import { World } from '../src/world/world';

function annsTown() {
  const w = new World();
  buildRegion(w);
  const run = (cmd: Command) => { w.plots!.as('ann'); const r = applyCommand(w, cmd); if (r.ok) w.commit(); return r; };
  run({ t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) });
  return { w, run };
}

describe('goals', () => {
  it('promotes a town as it grows, pays once, and never demotes it', () => {
    const { w, run } = annsTown(), g = w.goals;
    const paid: [number, number][] = [];
    const hour = () => g.hour(['ann'], (_p, cash, influence) => paid.push([cash, influence]), () => 'Ann');
    expect(g.view('ann')).toMatchObject({ tier: 0, name: 'Homestead' });
    expect(g.view('ann').next!.needs[0]).toMatchObject({ label: 'Households', have: 0, want: TIERS[1].households, hint: expect.stringMatching(/homes/) });
    hour();
    expect(g.view('ann').request).toMatchObject({ kind: 'homes', want: 10, have: 0 }); // the first thing anyone asks for
    expect(paid).toEqual([]);

    // Two streets of houses: past 25 households.
    for (const y of [150, 300]) {
      run({ t: 'road', c: straight({ x: -3980, y }, { x: -3520, y }), type: 'street', level: 0, bridge: 'auto' });
      run({ t: 'subdivide', p: { x: -3750, y } });
    }
    expect(g.town('ann').households).toBeGreaterThan(25);
    const news = hour();
    expect(g.view('ann')).toMatchObject({ tier: 1, name: 'Hamlet' });
    expect(news.some((n) => /now a Hamlet/.test(n.text) && n.all === "Ann's town is now a Hamlet.")).toBe(true);
    expect(news.some((n) => /Request met/.test(n.text))).toBe(true);
    expect(paid).toContainEqual([TIERS[1].cash, TIERS[1].influence]);
    expect(g.view('ann').request).not.toBeNull(); // and something new to do
    const n = paid.length;
    hour();
    expect(paid.length).toBe(n); // not paid twice

    // The houses go; the tier stays. Other players' towns don't count as hers.
    for (const b of [...w.buildings.values()]) if (w.plots!.ownerAt(centreOf(b)) === 'ann') w.buildings.delete(b.id);
    hour();
    expect(g.view('ann').tier).toBe(1);
    expect(g.view('bob')).toMatchObject({ tier: 0, request: null });

    // Skipping gives a different request next time; all of it survives a save.
    const was = g.view('ann').request!.kind;
    expect(run({ t: 'skip' }).ok).toBe(true);
    expect(g.view('ann').request).toBeNull();
    const again = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(w, 'region', 0))), again);
    expect(again.goals.view('ann').tier).toBe(1);
    expect(was).toBeTruthy();
  });
});

describe('the safety net', () => {
  it('brings an old save up to date, and refuses one from the future', () => {
    const w = new World();
    buildRegion(w);
    const d = JSON.parse(JSON.stringify(toSave(w, 'region', 100))) as SaveData;
    expect(d.version).toBe(SAVE_VERSION);
    // A version 1 save: no terraforming, no goals, no money per player.
    d.version = 1;
    delete d.world.terrain; delete d.world.goals;
    delete (d.world.plots as { cashes?: unknown }).cashes; delete (d.world.plots as { away?: unknown }).away;
    const again = new World();
    fromSave(d, again);
    expect(d.version).toBe(SAVE_VERSION);
    expect(again.buildings.size).toBe(w.buildings.size);
    expect(again.plots!.cashOf('anyone')).toBeGreaterThan(0);
    expect(() => migrate({ ...d, version: SAVE_VERSION + 1 })).toThrow(/newer version/);
    expect(() => migrate({ ...d, version: 0 })).toThrow(/not a One More Lane save/);
  });

  it('keeps backups of the save files, prunes old ones and restores one', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oml-'));
    const b = new Backups(dir);
    expect(b.take('start')).toBeNull(); // nothing to back up yet
    fs.writeFileSync(path.join(dir, 'region.json'), 'one');
    fs.writeFileSync(path.join(dir, 'accounts.json'), 'accounts');
    const first = b.take('manual')!;
    fs.writeFileSync(path.join(dir, 'region.json'), 'two');
    expect(b.list().map((x) => x.kind)).toEqual(['manual']);
    expect(b.restore('../../etc')).toBe(false);
    expect(b.restore(first)).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'region.json'), 'utf8')).toBe('one');
    for (let k = 0; k < 8; k++) { fs.mkdirSync(path.join(dir, 'backups', `2020-01-0${k + 1}T00-00-00-000Z_start`)); fs.writeFileSync(path.join(dir, 'backups', `2020-01-0${k + 1}T00-00-00-000Z_start`, 'region.json'), 'old'); }
    b.take('start');
    expect(b.list().filter((x) => x.kind === 'start').length).toBe(5);
    expect(b.list().some((x) => x.name === first)).toBe(true); // other kinds are counted separately
  });

  it('resets a password: the old one stops working and sessions end', () => {
    const a = new Accounts(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'oml-')), 'accounts.json'));
    const ann = a.signUp('Ann', 'correct horse', 'ip');
    if (!ann.ok) throw new Error(ann.error);
    const pw = a.resetPassword(ann.id)!;
    expect(pw.length).toBeGreaterThanOrEqual(12);
    expect(a.check(ann.token)).toBeNull();
    expect(a.signIn('Ann', 'correct horse', 'ip2')).toMatchObject({ ok: false });
    expect(a.signIn('Ann', pw, 'ip3')).toMatchObject({ ok: true, id: ann.id });
    expect(a.list()).toMatchObject([{ name: 'Ann', sessions: 1 }]);
    expect(a.remove(ann.id)).toBe(true);
    expect(a.signIn('Ann', pw, 'ip4')).toMatchObject({ ok: false });
  });
});
