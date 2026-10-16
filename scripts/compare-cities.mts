/**
 * How good is a city? Builds one of the starting maps, runs it through a
 * game day the way the server does (traffic, the books once a second, living
 * conditions and growth once an hour), and prints the figures a city is
 * judged by: households, jobs, desirability, traffic flow, trip time, the
 * day's budget and the pollution at people's homes.
 *
 *   npm run compare                       Sprawlville and Model City, a day each
 *   npm run compare -- model 30           Model City alone, 30 game hours
 *   npm run compare -- sandbox,model 30 nogrowth   ...with the city's own growth switched off
 */
import { measureCity, type CityReport } from '../src/sim/cityReport';

const which = (process.argv[2] ?? 'sandbox,model').split(',');
const hours = Number(process.argv[3] ?? 30);
const growth = process.argv[4] !== 'nogrowth';
const rows: [string, CityReport][] = [];
for (const mode of which) {
  const t0 = Date.now();
  const r = measureCity(mode, hours, growth);
  rows.push([mode, r]);
  console.log(`${mode}: measured in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
const keys = Object.keys(rows[0][1]) as (keyof CityReport)[];
console.log(`\n${'figure'.padEnd(26)}${rows.map(([m]) => m.padStart(14)).join('')}`);
for (const k of keys) console.log(`${k.padEnd(26)}${rows.map(([, r]) => String(r[k]).padStart(14)).join('')}`);
