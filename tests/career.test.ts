import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { CAREER, Career } from '../src/world/career';
import { buildOldCity } from '../src/world/oldCity';
import { World } from '../src/world/world';

describe('Master Builder career', () => {
  it('builds a dense old city with no highways', () => {
    const w = new World();
    buildOldCity(w);
    const kinds = new Map<string, number>();
    for (const b of w.buildings.values()) kinds.set(b.kind, (kinds.get(b.kind) ?? 0) + 1);
    expect(kinds.get('rowhouse')).toBeGreaterThan(300);
    expect(kinds.get('tower')).toBeGreaterThan(10);
    expect([...w.net.segs.values()].some((s) => s.type === 'highway')).toBe(false);
  });

  it('spends capital to condemn homes and earns it from ribbon cuttings', () => {
    const w = new World();
    buildOldCity(w);
    const c = (w.career = new Career(0));
    const route = straight({ x: -820, y: -455 }, { x: 820, y: -455 });
    const victims = w.roadVictims(route, 'highway');
    const homes = victims.reduce((m, b) => m + b.households, 0);
    expect(homes).toBeGreaterThan(40);
    expect(c.condemn(victims, 0)).toMatch(/capital/); // not enough yet
    c.ribbon(5);
    expect(c.capital).toBeGreaterThan(homes * CAREER.perHousehold);
    expect(c.condemn(victims, 0)).toBeNull();
    expect(c.displaced).toBe(homes);
    // Federal aid: the city pays a fraction of highway construction and buyouts.
    expect(w.constructionShare('highway')).toBeLessThan(0.5);
    expect(w.buyoutCost(victims)).toBeLessThan(victims.reduce((m, b) => m + (b.kind === 'tower' ? 2e6 : 1e5), 0));
  });

  it('sparks protests after mass displacement, which the governor can end', () => {
    const c = new Career(0);
    c.capital = 200;
    const fake = Array.from({ length: 40 }, (_, i) => ({ households: 3, id: i }) as never);
    expect(c.condemn(fake, 0)).toBeNull();
    const news = c.hour(3600, 50);
    expect(news.join(' ')).toMatch(/Protest/);
    expect(c.protesting(3600)).toBe(true);
    expect(c.condemn(fake.slice(0, 1), 3600)).toMatch(/Protesters/);
    expect(c.overrideProtest(3600)).toBeNull();
    expect(c.protesting(3600)).toBe(false);
  });

  it('ends after the career length with a verdict', () => {
    const c = new Career(0);
    c.hour(CAREER.days * 86400 - 3600, 50);
    expect(c.ended).toBe(false);
    expect(c.hour(CAREER.days * 86400, 50).join(' ')).toMatch(/career is over/);
    c.ribbon(CAREER.goalKm * 1.5);
    c.displaced = 600;
    expect(c.verdict(40, 50).title).toBe('The Power Broker');
    expect(new Career(0).verdict(30, 80).title).toBe('Consensus Planner');
  });
});
