/** What a player's homes' desirability is made of. node --import tsx scripts/playtest/desire.mts region.json player */
import { segVolumes } from '../../src/sim/report';
import { centreOf } from '../../src/world/buildings';
import { nearOf } from '../../src/world/living';
import { Host } from './host';
const [file, who] = process.argv.slice(2);
const host = new Host({ save: file });
host.advance(3600);
const w = host.world, all = [...w.buildings.values()], near = nearOf(all), inp = { segVolume: segVolumes(host.sim), avgTrip: host.sim.stats().avgTrip };
const sum: Record<string, number> = {}; let n = 0, hh = 0;
for (const b of all) {
  if (!b.households || host.plots.ownerAt(centreOf(b)) !== who) continue;
  const parts = w.living.parts(b, inp, near) as unknown as Record<string, number>;
  for (const [k, v] of Object.entries(parts)) sum[k] = (sum[k] ?? 0) + v;
  n++; hh += b.households;
}
console.log(`${n} homes, ${hh} households, avgTrip ${inp.avgTrip.toFixed(0)}`);
console.log(Object.entries(sum).map(([k, v]) => `${k} ${(v / n).toFixed(1)}`).join(', '), `= ${(Object.values(sum).reduce((a, b) => a + b, 0) / n).toFixed(1)}`);
let st = 0, sn = 0; for (const b of all) if (b.households && host.plots.ownerAt(centreOf(b)) === who) { st += b.desire ?? 60; sn++; }
console.log(`stored desirability ${(st / sn).toFixed(1)}; town figure ${w.stats.town(who).desire}; utilities ${JSON.stringify(w.living.utilities)}; coverage ${w.living.coverage().toFixed(2)} sewage ${w.living.coverage('sewage').toFixed(2)}`);
for (let h = 0; h < 6; h++) { host.advance(3600); let s2 = 0, n2 = 0; for (const b of w.buildings.values()) if (b.households && host.plots.ownerAt(centreOf(b)) === who) { s2 += b.desire ?? 60; n2++; } console.log(`+${h + 1}h stored ${(s2 / n2).toFixed(1)} coverage ${w.living.coverage().toFixed(2)}/${w.living.coverage('sewage').toFixed(2)} game ${(host.clock / 3600 % 24).toFixed(0)}h`); }
