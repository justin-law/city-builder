/**
 * The interchange lab: builds every scenario in scripts/lab/scenarios.ts with
 * the Connect tool's planner and says what is wrong with each.
 *
 *   npm run lab            every scenario
 *   npm run lab -- stack   those whose name contains "stack"
 */
import { checkScenario } from './lab/check';
import { drySite, SCENARIOS } from './lab/scenarios';

const only = process.argv[2];
const o = drySite();
let bad = 0;
for (const sc of SCENARIOS) {
  if (only && !sc.name.includes(only)) continue;
  const t0 = Date.now();
  const r = checkScenario(sc, o);
  if (!r.ok) bad++;
  console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${sc.name.padEnd(18)} ${Object.entries(r.info).map(([k, v]) => `${k} ${v}`).join(' · ')}  (${Date.now() - t0} ms)`);
  for (const p of r.problems) console.log(`       - ${p}`);
}
console.log(bad ? `\n${bad} scenario${bad > 1 ? 's' : ''} with problems` : '\nall clear');
