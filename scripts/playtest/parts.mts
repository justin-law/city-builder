/** One persona alone, printing what its homes' desirability is made of every game hour. node --import tsx scripts/playtest/parts.mts commuter 1 */
import { segVolumes } from '../../src/sim/report';
import { centreOf } from '../../src/world/buildings';
import { nearOf } from '../../src/world/living';
import { Bot, personas } from './bots';
import { Host } from './host';
const [who = 'commuter', days = '1'] = process.argv.slice(2);
const host = new Host({ startHour: 8 });
const spec = personas(() => 0, Number(days)).find((b) => b.id === who)!;
const bot = new Bot(spec, host, 1001 + personas(() => 0, 1).findIndex((b) => b.id === who));
host.onHour = () => {
  const w = host.world, all = [...w.buildings.values()], near = nearOf(all), inp = { segVolume: segVolumes(host.sim), avgTrip: host.sim.stats().avgTrip };
  const sum: Record<string, number> = {}; let n = 0, st = 0;
  for (const b of all) {
    if (!b.households || host.plots.ownerAt(centreOf(b)) !== who) continue;
    for (const [k, v] of Object.entries(w.living.parts(b, inp, near))) sum[k] = (sum[k] ?? 0) + v;
    st += b.desire ?? 60; n++;
  }
  if (!n) return;
  const u = w.living.utilities;
  console.log(`d${(host.real / 86400).toFixed(2)} stored ${(st / n).toFixed(0)} parts ${Object.entries(sum).filter(([, v]) => Math.abs(v / n) >= 0.5).map(([k, v]) => `${k} ${(v / n).toFixed(0)}`).join(' ')} | power ${u.power.supply}/${Math.round(u.power.demand)} water ${u.water.supply}/${Math.round(u.water.demand)} sewage ${u.sewage.supply}/${Math.round(u.sewage.demand)} cash ${Math.round(host.plots.cashOf(who) / 1000)}k`);
};
while (host.real < Number(days) * 86400) {
  const realH = host.real / 3600, on = spec.sessions.some((s) => realH >= s.at && realH < s.at + s.minutes / 60);
  if (on && !host.online.has(who)) host.join(who, spec.persona);
  if (!on && host.online.has(who)) host.leave(who);
  if (on) bot.act();
  host.advance(600);
}
