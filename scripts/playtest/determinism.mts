/**
 * Same seed, same game: play a few game hours with the normal cast twice and
 * compare the saves. A difference means some outcome depends on something
 * other than the commands (timing, iteration order, randomness), and then no
 * bug the bots find can be replayed exactly.
 *
 *   node --import tsx scripts/playtest/determinism.mts [game hours]
 */
// (the maps first: reached through plots.ts instead, maps.ts runs before plots.ts has its shared roads, and fails)
import '../../src/world/maps';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { Bot, personas } from './bots';
import { Host } from './host';

const hours = Number(process.argv[2] ?? 12);
function play(): { hash: string; save: string } {
  const host = new Host({ startHour: 8 });
  const bots = personas(() => 0, 1).filter((b) => !b.chaos).map((spec, i) => new Bot({ ...spec, sessions: [{ at: 0, minutes: 24 * 60 }] }, host, 1000 + i));
  for (const b of bots) host.join(b.id, b.spec.persona);
  for (let w = 0; w < hours * 6; w++) { for (const b of bots) b.act(); host.advance(600); }
  const save = JSON.stringify({ ...host.save(), savedAt: 0 });
  return { hash: createHash('sha256').update(save).digest('hex').slice(0, 16), save };
}
// --once: play once and print the save's hash (run twice in fresh processes to rule out state left in modules).
if (process.argv.includes('--once')) { const r = play(); fs.writeFileSync(`playtest-out/determinism-${process.pid}.json`, r.save); console.log(r.hash); process.exit(0); }
// Two fresh processes: ids come from counters kept in modules, so two games in one process never match.
const once = () => { const r = spawnSync(process.execPath, ['--import', 'tsx', process.argv[1], String(hours), '--once'], { encoding: 'utf8' }); const hash = r.stdout.trim().split('\n').pop()!, pid = r.pid; return { hash, save: fs.readFileSync(`playtest-out/determinism-${pid}.json`, 'utf8') }; };
const a = once(), b = once();
if (a.hash === b.hash) console.log(`deterministic over ${hours} game hours (${a.hash})`);
else {
  let i = 0; while (i < a.save.length && a.save[i] === b.save[i]) i++;
  console.log(`NOT deterministic: saves differ at char ${i}\n  …${a.save.slice(Math.max(0, i - 100), i + 80)}\n  …${b.save.slice(Math.max(0, i - 100), i + 80)}`);
  process.exitCode = 1;
}
