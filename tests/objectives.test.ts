import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { OBJECTIVES, type Town } from '../src/world/goals';
import { periodOf, pick, REWARD, step } from '../src/world/challenges';
import { buildRegion } from '../src/world/region';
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

describe('objectives', () => {
  it('pays each rung met once, waits for a big enough town for traffic, and survives a save', () => {
    const { w, run } = annsTown(), g = w.goals;
    const paid: [number, number][] = [], heard: string[] = [];
    w.events.on('objective', (e) => heard.push(`${e.kind}:${e.want}`));
    const hour = () => g.hour(['ann'], (_p, cash, influence) => paid.push([cash, influence]));
    const objs = () => Object.fromEntries(g.view('ann').objectives.map((o) => [o.kind, o]));
    expect(objs()).toMatchObject({ population: { want: 50, have: 0, rung: 0 }, happiness: { want: 55, households: 20 }, flow: { want: 80, households: 100, have: null } });

    houses(run);
    const hh = w.stats.town('ann').households;
    expect(hh).toBeGreaterThan(50);
    // Every rung the town now meets is paid, in one go: households as built, happiness 70 (as the hourly
    // survey might score quiet new houses), and traffic flowing freely on its streets.
    for (const b of w.buildings.values()) b.desire = 70;
    w.stats.measureFlow([...w.net.segs.values()].filter((s) => w.plots!.ownerAt(w.net.nodes.get(s.a)!) === 'ann').map((s) => ({ seg: s.id, ratio: 1, cars: 3 })));
    const expected = (['population', 'happiness', 'flow'] as const).flatMap((kind) => {
      const have = kind === 'population' ? hh : kind === 'happiness' ? 70 : 100, out: string[] = [];
      for (const r of OBJECTIVES[kind].rungs) { if (hh < r.households || have < r.want) break; out.push(`${kind}:${r.want}`); }
      return out;
    });
    expect(expected).toContain('happiness:55');
    hour();
    expect(heard).toEqual(expected);
    expect(paid).toContainEqual([OBJECTIVES.happiness.rungs[0].cash, OBJECTIVES.happiness.rungs[0].influence]);
    expect(objs().flow).toMatchObject({ have: 100, rung: expected.filter((e) => e.startsWith('flow')).length });
    const n = paid.length;
    hour();
    expect(paid.length).toBe(n); // nothing new met, nothing paid twice

    // Traffic only counts once the town is big enough for it to be hard.
    const flowRung = objs().flow;
    expect(flowRung.households).toBeGreaterThan(hh);

    const again = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(w, 'region', 0))), again);
    const rungs = (x: World) => x.goals.view('ann').objectives.map((o) => `${o.kind}:${o.rung}`);
    expect(rungs(again)).toEqual(rungs(w)); // (traffic flow is measured afresh after a load)
  });
});

describe('achievements', () => {
  it('awards each badge once, tells the region, and keeps it in the save', () => {
    const { w } = annsTown(), g = w.goals;
    const heard: string[] = [];
    w.events.on('achievement', (e) => heard.push(e.id));
    let cash = 0;
    const hour = () => g.hour(['ann'], () => {}, () => 'Ann', () => cash);
    const news = hour();
    expect(heard).toEqual(['founder']);
    expect(news.some((n) => n.all === 'Ann earned Founder.')).toBe(true);
    cash = 12_000_000;
    hour(); hour();
    expect(heard).toEqual(['founder', 'tycoon']); // once each
    cash = 0;
    hour();
    const earned = (x: World) => x.goals.view('ann').badges.filter((b) => b.earned).map((b) => b.id);
    expect(earned(w)).toEqual(['founder', 'tycoon']); // and kept when the money goes
    const again = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(w, 'region', 0))), again);
    expect(earned(again)).toEqual(['founder', 'tycoon']);
  });
});

describe('challenges', () => {
  const DAY = 86_400_000;
  it('sets the same daily challenge for everyone, measures it from the start, pays once, and moves on with the date', () => {
    const t = (o: Partial<Town>): Town => ({ plots: 1, households: 100, jobs: 50, shops: 2, desire: 60, high: 0, routes: 0, flow: 90, zoned: { r: 500, c: 0, o: 0, i: 0 }, built: { r: 10, c: 2, o: 0, i: 0 }, ...o });
    // Two towns, one date: the same kind of challenge (sized to each town).
    const n = periodOf('daily', 20_000 * DAY);
    expect(pick('daily', n, t({}))!.kind).toBe(pick('daily', n, t({ households: 900 }))!.kind);
    // A brand-new town only gets challenges it can do.
    for (let d = 0; d < 7; d++) expect(['homes', 'zoning']).toContain(pick('daily', d, t({ households: 0, shops: 0, jobs: 0 }))!.kind);
    // Flowing hours in a row: a jam starts the count again.
    const c = { period: n, kind: 'flowing' as const, base: 0, want: 3 };
    expect([step(c, t({})), step(c, t({ flow: 40 })), step(c, t({})), step(c, t({})), step(c, t({}))]).toEqual([false, false, false, false, true]);
    expect(step(c, t({}))).toBe(false); // (met once)
    // Weeks run Monday to Sunday: 1970-01-05 was a Monday.
    expect(periodOf('weekly', 4 * DAY - 1)).toBe(periodOf('weekly', 0));
    expect(periodOf('weekly', 4 * DAY)).toBe(periodOf('weekly', 0) + 1);
  });

  it('runs in the goals hour: set, met and paid, then replaced the next day', () => {
    const { w, run } = annsTown(), g = w.goals;
    const paid: number[] = [], heard: string[] = [];
    w.events.on('challenge', (e) => heard.push(`${e.period}:${e.kind}`));
    // A day whose challenge is to add households.
    let day = 0;
    while (pick('daily', day, w.stats.town('ann'))!.kind !== 'homes') day++;
    const now = day * DAY + 1000;
    const hour = (at = now) => g.hour(['ann'], (_p, cash) => paid.push(cash), undefined, undefined, at);
    hour();
    const daily = () => g.view('ann', now).challenges.find((c) => c.period === 'daily')!;
    expect(daily()).toMatchObject({ have: 0, done: false, cash: REWARD.daily.cash });
    expect(daily().ends).toBe((day + 1) * DAY);
    houses(run);
    hour();
    expect(heard).toContain('daily:homes');
    expect(paid).toContain(REWARD.daily.cash);
    expect(daily()).toMatchObject({ done: true });
    const n = heard.length;
    hour();
    expect(heard.length).toBe(n); // paid once
    // The next day brings a new one, measured from the town as it is then.
    hour(now + DAY);
    const next = g.view('ann', now + DAY).challenges.find((c) => c.period === 'daily')!;
    expect(next).toMatchObject({ done: false, have: 0 });
    expect(g.view('ann', now + DAY).challenges.length).toBe(2); // and a weekly one alongside
  });
});
