import { centreOf } from '../../src/world/buildings';
import { Host } from './host';
const host = new Host({ save: process.argv[2] });
host.advance(3 * 3600);
const t = host.sim.homeTrips(), by = new Map<string, [number, number]>();
for (const b of host.world.buildings.values()) { const v = t.get(b.id); if (v === undefined || !b.households) continue; const o = host.plots.ownerAt(centreOf(b)) ?? (host.plots.classOf(host.plots.at(centreOf(b))) === 'core' ? 'downtown' : 'other'); const a = by.get(o) ?? by.set(o, [0, 0]).get(o)!; a[0] += v; a[1]++; }
console.log('region avgTrip', host.sim.stats().avgTrip.toFixed(0), [...by].map(([o, [s, n]]) => `${o}: ${(s / n).toFixed(0)}s over ${n} homes`).join('; '));
