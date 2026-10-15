import { describe, expect, it } from 'vitest';
import { addMissingServices, buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

describe('a region saved before sewage works and elementary schools', () => {
  it('gets what a new region starts with, once, on land nobody holds', () => {
    const w = new World();
    buildRegion(w);
    expect(addMissingServices(w)).toBe(0); // a new region has them already
    for (const b of [...w.buildings.values()]) if (b.kind === 'sewage' || b.kind === 'primary' || b.kind === 'school') w.buildings.delete(b.id);
    w.living.survey(new Map());
    expect(w.living.coverage('sewage')).toBe(0);
    expect(addMissingServices(w)).toBeGreaterThan(0);
    expect(w.living.coverage('sewage')).toBe(1);
    for (const k of ['sewage', 'primary', 'school']) expect([...w.buildings.values()].some((b) => b.kind === k), k).toBe(true);
    expect(addMissingServices(w)).toBe(0);
  });
});
