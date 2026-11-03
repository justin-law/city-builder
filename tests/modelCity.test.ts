import { describe, expect, it } from 'vitest';
import { measureCity } from '../src/sim/cityReport';

/**
 * Model City is the yardstick for a well laid-out town: after a game day under the simulation's own rules
 * its figures have to stay clearly better than Sprawlville's (measured the same way: npm run compare).
 * Sprawlville, for reference: 3,524 households, desirability 41, traffic at 27% of the speed limit,
 * 8.5-minute trips, $166k left over a day, air 0.25 and noise 0.31 at homes.
 */
describe('Model City', () => {
  it('does clearly better than Sprawlville after a game day', () => {
    const r = measureCity('model', 26);
    expect(r.households).toBeGreaterThan(6000);
    expect(r.jobs).toBeGreaterThan(8000);
    expect(r.desirability).toBeGreaterThan(85);
    // (48, not 50: since carless households near a line ride it, the town grows more in its day, and has more cars)
    expect(r.flowPct).toBeGreaterThan(48);
    expect(r.tripMin).toBeLessThan(5);
    expect(r.dayNet).toBeGreaterThan(300_000);
    expect(r.approval).toBeGreaterThan(70);
    expect(r.airAtHomes).toBeLessThan(0.1);
    expect(r.groundAtHomes).toBeLessThan(0.1);
    expect(r.noiseAtHomes).toBeLessThan(0.1);
  }, 180_000);
});
